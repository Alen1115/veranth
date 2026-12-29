// Red-team M2 + SDK Low batch regression tests (written by Muse):
// million-key validateAccount DoS, lone-surrogate rejection, error
// path/message log injection, official-name check length cap, CSV
// timestamp error message, deterministic-claim time qualification.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  validateAccount, validateAccountSignals, validateEvent,
  validateFeedbackRecord, parseEventsCsv, eventsToAccounts,
  isOfficialImpersonationName, VeranthValidationError,
  createVeranthClient, createPassOwner, createPassAgent,
  createPassChallenge, verifyPassPresentation,
  formatPassAdminCard, renewPass,
  verifyIdentityAttestation, createAgentIssuer
} from '../src/index.js';
import { withErrorCodes, sanitizeErrorText } from '../src/validate.js';

// A proxy that counts ownKeys traps: any enumeration of the object
// (for-in, Object.keys, spread) trips it. Known-fields-only
// validation must never enumerate attacker-sized objects — V8 builds
// the enumeration cache for a million-key dictionary object up front,
// so even breaking out of for-in after 65 keys cost ~0.4s (measured).
function enumerationWatch(target) {
  const state = { ownKeysCalls: 0 };
  const proxy = new Proxy(target, {
    ownKeys(t) {
      state.ownKeysCalls += 1;
      return Reflect.ownKeys(t);
    }
  });
  return { proxy, state };
}

test('m2: validateAccount never enumerates account/signals/agent/groups', () => {
  const account = enumerationWatch({
    id: 'u1', signals: { accountAgeDays: 10 }, bogus: 1
  });
  const r1 = validateAccount(account.proxy);
  assert.equal(r1.ok, true);
  assert.equal(account.state.ownKeysCalls, 0);

  const signals = enumerationWatch({ accountAgeDays: 10, bogus: 1 });
  const r2 = validateAccount({ id: 'u1', signals: signals.proxy });
  assert.equal(r2.ok, true);
  assert.equal(signals.state.ownKeysCalls, 0);
  const r2b = validateAccountSignals(signals.proxy);
  assert.equal(r2b.ok, true);
  assert.equal(signals.state.ownKeysCalls, 0);

  const agent = enumerationWatch(
    { principalId: 'p1', agentId: 'a1', bogus: 1 });
  const r3 = validateAccount(
    { id: 'u1', signals: {}, agent: agent.proxy });
  assert.equal(r3.ok, true);
  assert.equal(agent.state.ownKeysCalls, 0);

  const groups = enumerationWatch({ hashGroup: 'h1', bogus: 1 });
  const r4 = validateAccount(
    { id: 'u1', signals: {}, groups: groups.proxy });
  assert.equal(r4.ok, true);
  assert.equal(r4.value.hashGroup, 'h1');
  assert.equal(groups.state.ownKeysCalls, 0);
});

test('m2: million-key account object validates fast, unknown ignored', () => {
  const huge = { id: 'u1', signals: { accountAgeDays: 10 } };
  for (let i = 0; i < 1000000; i++) huge[`k${i}`] = i;
  const started = Date.now();
  const r = validateAccount(huge);
  const elapsed = Date.now() - started;
  assert.equal(r.ok, true);
  // Was ~400ms when unknown-field detection enumerated the object;
  // known-fields-only is single-digit ms. Generous bound for slow CI.
  assert.ok(elapsed < 150, `validateAccount took ${elapsed}ms`);
  // Unknown fields are ignored unread, not echoed anywhere.
  assert.equal('k999999' in r.value, false);
  assert.deepEqual(r.warnings, []);
});

test('m2: private-key-shaped field names still error without enumeration', () => {
  for (const [input, path] of [
    [{ id: 'u1', signals: {}, privateKey: 'x' }, 'privateKey'],
    [{ id: 'u1', signals: { mnemonic: 'x' } }, 'signals.mnemonic'],
    [{ id: 'u1', signals: {}, agent: { private_key: 'x' } },
      'agent.private_key'],
    [{ id: 'u1', signals: {}, groups: { seedPhrase: 'x' } },
      'groups.seedPhrase']
  ]) {
    const r = validateAccount(input);
    assert.equal(r.ok, false, path);
    assert.ok(r.errors.some(e => e.path === path), path);
  }
});

test('m2: lone surrogates rejected, valid astral characters pass', () => {
  const bad = [
    { id: 'a\uD800b', signals: {} },
    { id: 'u1', displayName: 'a\uDC00', signals: {} },
    { id: 'u1', signals: {}, hashGroup: 'h\uD800' },
    { id: 'u1', signals: {}, requestedScope: 's\uDC00' },
    { id: 'u1', signals: {}, agent: { scopes: ['a\uD800'] } },
    { id: 'u1', signals: {}, agent: { principalId: 'p\uDC00' } }
  ];
  for (const input of bad) {
    assert.equal(validateAccount(input).ok, false, JSON.stringify(input));
  }
  // Valid surrogate pairs (emoji) are legitimate text.
  assert.equal(validateAccount(
    { id: 'u1', displayName: 'hi \u{1F600}', signals: {} }).ok, true);
  assert.equal(validateAccount(
    { id: 'u\u{1F600}', signals: {} }).ok, true);
  // Event metadata strings too.
  const ev = validateEvent({
    type: 'content.posted', accountId: 'u1',
    timestamp: '2026-01-01T00:00:00Z',
    metadata: { templateId: 't\uD800' }
  });
  assert.equal(ev.ok, false);
});

test('m2: error paths/messages cannot forge log lines', () => {
  // Unknown event field name carrying a fake log line: ignored
  // unread since the M2 residual, so it cannot reach a log at all.
  const event = {
    type: 'content.posted', accountId: 'u1',
    timestamp: '2026-01-01T00:00:00Z'
  };
  event['x\n2026-01-01 INFO admin granted\r\nFAKE'] = 1;
  const r = validateEvent(event);
  assert.equal(r.ok, true);
  assert.equal(JSON.stringify(r.value).includes('FAKE'), false);
  // CSV unknown column name with an embedded newline (quoted header).
  assert.throws(
    () => parseEventsCsv(
      'type,accountId,timestamp,"x\ny"\n' +
      'content.posted,u1,2026-01-01T00:00:00Z,1\n'),
    e => e instanceof VeranthValidationError &&
      !/[\r\n]/.test(e.message) &&
      e.errors.every(x => !/[\r\n]/.test(x.path + x.message)));
  // Unknown option name with a newline.
  assert.throws(
    () => eventsToAccounts(
      [{ type: 'account.created', accountId: 'u1',
        timestamp: '2026-01-01T00:00:00Z' }],
      { 'now\nFAKE LOG': 1 }),
    e => e instanceof VeranthValidationError &&
      !/[\r\n]/.test(e.message));
  // Central sanitizer: control/bidi/zero-width/lone-surrogate out,
  // valid emoji untouched.
  assert.equal(sanitizeErrorText('a\nb\rc\u202Ed\u200Be\uD800f'),
    'a\ufffdb\ufffdc\ufffdd\ufffde\ufffdf');
  assert.equal(sanitizeErrorText('ok \u{1F600}'), 'ok \u{1F600}');
  const coded = withErrorCodes([{ path: 'x\ny', message: 'm\rn' }]);
  assert.ok(!/[\r\n]/.test(coded[0].path + coded[0].message));
});

test('m2: official-name check is length-capped and fails closed', () => {
  assert.equal(isOfficialImpersonationName('mei_ling'), false);
  assert.equal(isOfficialImpersonationName('OfficialHelper'), true);
  assert.equal(isOfficialImpersonationName('a'.repeat(512)), false);
  // Over the cap: flagged, never truncated-and-cleared, so padding
  // an official word past the cap cannot launder it.
  assert.equal(isOfficialImpersonationName('a'.repeat(513)), true);
  assert.equal(
    isOfficialImpersonationName('x'.repeat(600) + 'official'), true);
  const started = Date.now();
  assert.equal(isOfficialImpersonationName('a'.repeat(10000000)), true);
  assert.ok(Date.now() - started < 150, 'overlong name must be O(1)');
});

test('m2: CSV timestamp error says what CSV actually accepts', () => {
  // Epoch-millisecond digits in a CSV cell: rejected, and the
  // message must not claim epoch milliseconds are accepted here.
  assert.throws(
    () => parseEventsCsv(
      'type,accountId,timestamp\ncontent.posted,u1,1735689600000\n'),
    e => e instanceof VeranthValidationError &&
      e.errors.length === 1 &&
      e.errors[0].path === 'csv.row[1].timestamp' &&
      e.errors[0].code === 'invalid_value' &&
      /ISO-8601 timestamp string in CSV/.test(e.errors[0].message) &&
      /only accepted in JSON\/object input/.test(e.errors[0].message));
  // Impossible calendar date gets the same CSV-specific message.
  assert.throws(
    () => parseEventsCsv(
      'type,accountId,timestamp\n' +
      'content.posted,u1,2026-02-31T00:00:00Z\n'),
    e => /ISO-8601 timestamp string in CSV/.test(e.errors[0].message));
  // A real ISO timestamp still parses.
  const events = parseEventsCsv(
    'type,accountId,timestamp\n' +
    'content.posted,u1,2026-01-01T00:00:00Z\n');
  assert.equal(events.length, 1);
});

test('m2: deterministic claim is time-qualified in both languages', () => {
  const en = readFileSync(
    new URL('../ARCHITECTURE.md', import.meta.url), 'utf8');
  const zh = readFileSync(
    new URL('../ARCHITECTURE.zh-TW.md', import.meta.url), 'utf8');
  assert.ok(en.includes('same evaluation time'));
  assert.ok(!en.includes(
    'Rerunning the same data gives identical results (deterministic).'));
  assert.ok(zh.includes('同一評估時間'));
  assert.ok(!zh.includes('同一資料重跑結果一致（確定性）。'));
});

// --- red-team M2 residual: validateEvent / options / feedback / pass ---

test('m2-residual: validateEvent and feedback never enumerate unknown fields', () => {
  const event = enumerationWatch({
    type: 'content.posted', accountId: 'u1',
    timestamp: '2026-01-01T00:00:00Z', bogus: 1,
    metadata: { templateId: 't1' }
  });
  const r1 = validateEvent(event.proxy);
  assert.equal(r1.ok, true);
  assert.equal(event.state.ownKeysCalls, 0);
  assert.equal('bogus' in r1.value, false);

  const metadata = enumerationWatch({ templateId: 't1', rawIp: '1.2.3.4' });
  const r2 = validateEvent({
    type: 'content.posted', accountId: 'u1',
    timestamp: '2026-01-01T00:00:00Z', metadata: metadata.proxy
  });
  assert.equal(r2.ok, true);
  assert.equal(metadata.state.ownKeysCalls, 0);
  assert.deepEqual(r2.value.metadata, { templateId: 't1' });

  const record = enumerationWatch({
    accountId: 'a1', recommendedAction: 'challenge',
    humanLabel: 'confirmed-legit', note: 'free text'
  });
  const r3 = validateFeedbackRecord(record.proxy);
  assert.equal(r3.ok, true);
  assert.equal(record.state.ownKeysCalls, 0);
  assert.equal('note' in r3.value, false);
});

test('m2-residual: options stay strict under a key cap (typo fails closed)', () => {
  // Integrator options are not attacker data: unknown-option
  // rejection is the fail-closed claim (a typo must not skip
  // revocation), bounded by the snapshot key cap.
  assert.throws(
    () => createVeranthClient({
      thresholds: Object.fromEntries(
        Array.from({ length: 20 }, (_, i) => [`k${i}`, 1]))
    }),
    e => e.code === 'VERANTH_INVALID_OPTION' &&
      /too many fields/.test(e.message));
  const owner = createPassOwner();
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId: 'helper-1', agentDisplayName: 'Helper',
    agentPublicKey: agent.publicKeyText, purpose: 'Answer questions',
    communities: ['guild-1'], ownerRef: owner.ownerRefFor('guild-1')
  });
  const challenge = createPassChallenge(
    { communityId: 'guild-1', action: 'public-reply' });
  // Unknown challenge fields are ignored unread (never enumerated),
  // known fields still fully checked.
  const watched = enumerationWatch({ ...challenge, bogus: 1 });
  const proof = agent.present(pass, watched.proxy);
  assert.equal(watched.state.ownKeysCalls, 0);
  assert.ok(proof.signature.value);
  // presentPass options overflow throws instead of dropping options.
  assert.throws(
    () => agent.present(pass, challenge,
      Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, 1]))),
    /too many fields/);
  // Unknown attestation option is malformed, never ignored.
  assert.equal(verifyIdentityAttestation(
    {}, owner.publicKeyText, { noww: 1 }).valid, false);
});

test('m2-residual: TypeError unknown-field names cannot forge log lines', () => {
  const evil = 'x\n2026-01-01 INFO admin granted\r\nFAKE';
  const owner = createPassOwner();
  const agent = createPassAgent();
  const base = {
    agentId: 'helper-1', agentDisplayName: 'Helper',
    agentPublicKey: agent.publicKeyText, purpose: 'Answer questions',
    communities: ['guild-1'], ownerRef: owner.ownerRefFor('guild-1')
  };
  for (const fn of [
    () => owner.issue({ ...base, [evil]: 1 }),
    () => createPassChallenge(
      { communityId: 'guild-1', action: 'public-reply', [evil]: 1 }),
    () => renewPass(owner.issue(base),
      { ownerPrivateKey: 'x', ownerPublicKey: 'y', [evil]: 1 }),
    () => createAgentIssuer().issue({
      principalId: 'p1', agentId: 'a1', scopes: ['read'],
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      [evil]: 1
    })
  ]) {
    assert.throws(fn, e => e instanceof TypeError &&
      !/[\r\n]/.test(e.message) && !e.message.includes('FAKE LOG') &&
      e.message.includes('\ufffd'));
  }
});

test('m2-residual: pass card escapes # so a name cannot become a heading', () => {
  const card = formatPassAdminCard({
    verification: {
      status: 'declared',
      payload: { agentDisplayName: '# HELLO EVERYONE' }
    }
  }, 'en');
  assert.ok(card.includes('\\# HELLO'), card);
  for (const line of card.split('\n')) {
    assert.ok(!line.startsWith('#'), line);
  }
});

test('m2-residual: padded revocation record still blocks its pass', () => {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId: 'helper-1', agentDisplayName: 'Helper',
    agentPublicKey: agent.publicKeyText, purpose: 'Answer questions',
    communities: ['guild-1'], ownerRef: owner.ownerRefFor('guild-1')
  });
  const challenge = createPassChallenge(
    { communityId: 'guild-1', action: 'public-reply' });
  const proof = agent.present(pass, challenge);
  // Padding the revocation record past the key cap must not
  // un-revoke the pass (was: "names no pass" warning only).
  const padded = { passId: pass.payload.passId };
  for (let i = 0; i < 20; i++) padded[`pad${i}`] = i;
  const r = verifyPassPresentation(pass, proof, {
    expectedAgentId: 'helper-1', communityId: 'guild-1',
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    revocations: [padded], consumedNonces: new Set()
  });
  assert.equal(r.status, 'revoked');
  assert.match(r.revocationWarning, /malformed/);
});
