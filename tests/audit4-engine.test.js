// Audit round 4 regression tests (written by Muse): credential reuse
// across accounts, authorizationStatus:'none' guard bypass, event
// aggregation calendar-age / dilution / group-share, sparseClean in
// large clusters, join-only cap semantics, feedback dedupe/appeal,
// pipeline windowing, nested-metadata private keys, huge-array caps,
// CSV formula leading characters, duplicate scopes, fallback shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  createVeranthClient, createAgentIssuer, agentFromVerification,
  verifyAgentAuthorization, aggregateEvents, eventsToAccounts,
  validateAccount, validateAccountSignals, validateEvent,
  applyAppealOutcome, summarizeFeedback, feedbackToEvents,
  createFeedbackStore, VERANTH_REASON_CODES
} from '../src/index.js';
import { fallbackAssessment } from '../src/engine.js';
import { snapshotObject } from '../src/validate.js';

const client = createVeranthClient({ mode: 'enforce' });
// Automation ~94: machine-regular, low entropy, similar content.
const automationSignals = {
  accountAgeDays: 300, activeDays: 250, cadenceRegularity: 0.95,
  contentSimilarity: 0.9, sharedHashClusterSize: 1,
  networkClustering: 0.2, verificationLevel: 'oauth',
  behaviorEntropy: 0.05, syncScore: 0.2, reportsUpheld: 0,
  dataFreshness: 0.95, scopeViolationScore: 0
};

function verifiedAgent(agentId = 'agent-1') {
  const issuer = createAgentIssuer();
  const credential = issuer.issue({
    principalId: 'p1', agentId, scopes: ['reply'],
    expiresAt: new Date(Date.now() + 30 * 86400000).toISOString()
  });
  return agentFromVerification(
    issuer.verify(credential, { revocations: [], scope: 'reply', expectedAgentId: agentId }));
}

test('audit4-1: one verified credential protects only one account per batch', () => {
  const agent = verifiedAgent();
  const accounts = Array.from({ length: 100 }, (_, i) => ({
    id: i === 0 ? 'agent-1' : `acct-${i}`, declaredType: 'agent',
    agent, requestedScope: 'reply', signals: automationSignals
  }));
  const { assessments, summary } = client.assessBatch(accounts);
  assert.equal(summary.allow, 1);
  assert.equal(assessments[0].agentAuthorization, 'verified');
  for (const a of assessments.slice(1)) {
    assert.equal(a.agentAuthorization, 'declared', a.accountId);
    assert.equal(a.recommendedAction, 'challenge', a.accountId);
    assert.ok(a.reasons.some(r => r.code === 'agent-credential-shared'),
      a.accountId);
  }
  assert.ok(VERANTH_REASON_CODES.includes('agent-credential-shared'));
});

test('audit4-1: owner is the id==agentId account, else the first user', () => {
  const agent = verifiedAgent();
  // Owner second in the batch still keeps protection.
  const [other, owner] = client.assessBatch([
    { id: 'zzz', declaredType: 'agent', agent, requestedScope: 'reply',
      signals: automationSignals },
    { id: 'agent-1', declaredType: 'agent', agent, requestedScope: 'reply',
      signals: automationSignals }
  ]).assessments;
  assert.equal(owner.agentAuthorization, 'verified');
  assert.equal(owner.recommendedAction, 'allow');
  assert.equal(other.agentAuthorization, 'declared');
  // Different id namespace (account.id != agentId) still works for
  // a single account: equality is not required.
  const [solo] = client.assessBatch([
    { id: 'platform-user-9', declaredType: 'agent', agent,
      requestedScope: 'reply', signals: automationSignals }
  ]).assessments;
  assert.equal(solo.agentAuthorization, 'verified');
  assert.equal(solo.recommendedAction, 'allow');
});

test('audit4-2: authorizationStatus none / declaredType agent cannot bypass guard', () => {
  const withNone = client.assessAccount({
    id: 'x1', declaredType: 'agent',
    agent: { principalId: 'p', agentId: 'x1', scopes: ['reply'],
      authorizationStatus: 'none' },
    signals: automationSignals
  });
  assert.ok(withNone.automationRisk >= 55);
  assert.equal(withNone.agentAuthorization, 'declared');
  assert.equal(withNone.recommendedAction, 'challenge');
  assert.ok(withNone.reasons.some(r => r.code === 'agent-unverified-action'));

  const declaredOnly = client.assessAccount({
    id: 'x2', declaredType: 'agent', signals: automationSignals
  });
  assert.equal(declaredOnly.agentAuthorization, 'declared');
  assert.equal(declaredOnly.recommendedAction, 'challenge');

  // Normalization agrees: agent object + 'none' becomes 'declared'.
  const normalized = validateAccount({
    id: 'x3', agent: { authorizationStatus: 'none' }, signals: {}
  });
  assert.equal(normalized.ok, true);
  assert.equal(normalized.value.agent.authorizationStatus, 'declared');
});

test('audit4-3: aggregate output always passes validateAccountSignals', () => {
  const agg = aggregateEvents([
    { type: 'account.created', accountId: 'u',
      timestamp: '2026-01-01T23:59:00Z' },
    { type: 'content.posted', accountId: 'u',
      timestamp: '2026-01-02T00:01:00Z' },
    { type: 'content.posted', accountId: 'u',
      timestamp: '2026-01-03T00:01:00Z' }
  ], { now: '2026-01-03T00:02:00Z' });
  assert.equal(agg.signals.accountAgeDays, 2); // calendar days
  assert.equal(agg.signals.activeDays, 3);
  assert.equal(validateAccountSignals(agg.signals).ok, true);
  // Sweep boundary shapes: age/active invariant holds throughout.
  for (const createdHour of [0, 6, 12, 23]) {
    for (const spanHours of [1, 23, 25, 49, 100]) {
      const base = Date.UTC(2026, 0, 1, createdHour, 59);
      const events = [0, spanHours].map(h => ({
        type: h === 0 ? 'account.created' : 'content.posted',
        accountId: 'u',
        timestamp: new Date(base + h * 3600000).toISOString()
      }));
      const out = aggregateEvents(events,
        { now: new Date(base + spanHours * 3600000).toISOString() });
      assert.ok(out.signals.activeDays <= out.signals.accountAgeDays + 1,
        JSON.stringify(out.signals));
      assert.equal(validateAccountSignals(out.signals).ok, true);
    }
  }
});

test('audit4-4: sparse metadata does not dilute into 1.0 shares', () => {
  const base = Date.parse('2026-01-01T00:00:00Z');
  const events = Array.from({ length: 10000 }, (_, i) => ({
    type: 'content.posted', accountId: 'u',
    timestamp: new Date(base + i * 60000).toISOString(),
    metadata: i < 3
      ? { templateId: 'tpl', targetId: 't', beneficiaryId: 'b' } : {}
  }));
  const agg = aggregateEvents(events);
  // Coverage 3/10000 < 10%: omitted, not 1.0.
  assert.equal(agg.signals.contentSimilarity, undefined);
  assert.equal(agg.signals.goalCoordinationScore, undefined);
  assert.equal(agg.signals.beneficiaryConcentration, undefined);
  assert.ok(agg.missingSignals.includes('contentSimilarity'));
  assert.equal(agg.groups.contentGroup, null);

  // Relevant-event denominator: 10 modal templates among 20 posts
  // (other 10 posts carry distinct templates) reads 0.5, not 1.0.
  const mixed = aggregateEvents(Array.from({ length: 20 }, (_, i) => ({
    type: 'content.posted', accountId: 'u',
    timestamp: new Date(base + i * 3600000).toISOString(),
    metadata: { templateId: i < 10 ? 'tpl-a' : `tpl-${i}` }
  })));
  assert.equal(mixed.signals.contentSimilarity, 0.5);
});

test('audit4-4: group assignment requires a minimum share', () => {
  const base = Date.parse('2026-01-01T00:00:00Z');
  const mk = (i, metadata) => ({
    type: 'content.posted', accountId: 'u',
    timestamp: new Date(base + i * 3600000).toISOString(), metadata
  });
  // 1 sync-group event among 100: no group.
  const stray = aggregateEvents(Array.from({ length: 100 },
    (_, i) => mk(i, i === 0 ? { syncGroupId: 'raid' } : {})));
  assert.equal(stray.groups.syncGroup, null);
  // Majority of hash observations: 1 farm hash among 9 own = no group;
  // a single signup hash observation still assigns (identity attr).
  const minorityHash = aggregateEvents(Array.from({ length: 10 },
    (_, i) => mk(i, { hashedNetworkId: i === 0 ? 'h_farm' : 'h_home' })));
  assert.equal(minorityHash.groups.hashGroup, 'h_home');
  const signupHash = aggregateEvents([
    { type: 'account.created', accountId: 'u',
      timestamp: new Date(base).toISOString(),
      metadata: { hashedNetworkId: 'h_signup' } },
    ...Array.from({ length: 99 }, (_, i) => mk(i + 1, {}))
  ]);
  assert.equal(signupHash.groups.hashGroup, 'h_signup');
});

test('audit4-5: sparseClean does not apply inside a large cluster', () => {
  const sparse = {
    accountAgeDays: 10, activeDays: 5, verificationLevel: 'email',
    dataFreshness: 0.95, sharedHashClusterSize: 1000
  };
  const batch = client.assessBatch(Array.from({ length: 30 }, (_, i) => ({
    id: `s${i}`, hashGroup: 'h_big', signals: sparse
  })));
  for (const a of batch.assessments) {
    assert.equal(a.sparseClean, false, a.accountId);
    assert.equal(a.recommendedAction, 'challenge', a.accountId);
    assert.ok(a.reasons.some(r => r.code === 'sparse-large-cluster'));
  }
  assert.ok(VERANTH_REASON_CODES.includes('sparse-large-cluster'));
  // Small / no cluster: sparse new user still allowed.
  const solo = client.assessAccount({
    id: 'solo', signals: { ...sparse, sharedHashClusterSize: 1 }
  });
  assert.equal(solo.sparseClean, true);
  assert.equal(solo.recommendedAction, 'allow');
  // Hash-size signal alone (>=20, no group) also disables it.
  const hashOnly = client.assessAccount({ id: 'hash-only', signals: sparse });
  assert.equal(hashOnly.sparseClean, false);
  assert.equal(hashOnly.recommendedAction, 'challenge');
});

test('audit4-6: join-only cap semantics pinned (measured 0 does NOT unlock)', () => {
  // Join traits only: extreme coordination caps at review.
  const joinSignals = {
    accountAgeDays: 0, activeDays: 1, cadenceRegularity: 0.95,
    contentSimilarity: 0.95, networkClustering: 0.9,
    verificationLevel: 'none', behaviorEntropy: 0.05, syncScore: 0.95,
    dataFreshness: 0.95, goalCoordinationScore: 0.95,
    longWindowCoordination: 0.95, templateFamilyScore: 0.95,
    lifecycleSyncScore: 0.95
  };
  const mkBatch = extra => client.assessBatch(
    Array.from({ length: 8 }, (_, i) => ({
      id: `j${i}`, hashGroup: 'h', contentGroup: 'c', syncGroup: 's',
      goalGroup: 'g', longWindowGroup: 'l',
      signals: { ...joinSignals, ...extra }
    }))).assessments;
  const joinOnly = mkBatch({});
  assert.ok(joinOnly.every(a => a.joinOnlyEvidence));
  assert.ok(joinOnly.every(a => a.recommendedAction !== 'block'));
  // Audit 2027 reversal: a measured zero is not harm evidence and
  // must not unlock block; joinOnlyEvidence stays on and the cap
  // holds. Positive harm is what unlocks (covered elsewhere).
  const measured = mkBatch({ reportsUpheld: 0 });
  assert.ok(measured.every(a => a.joinOnlyEvidence));
  assert.ok(measured.every(a => a.recommendedAction !== 'block'));
});

test('audit4-7: no-id decided appeals dedupe; appeal outcome syncs effectiveAction', () => {
  const record = {
    accountId: 'a1', recommendedAction: 'review',
    appealOutcome: 'approved', decidedAt: '2026-12-01T00:00:00Z'
  };
  assert.throws(() => summarizeFeedback([record, { ...record }]),
    /duplicate feedback/);
  assert.throws(() => feedbackToEvents([record, { ...record }]),
    /duplicate feedback/);
  // Audit 2027 reversal: distinct caller ids replaying the same
  // decision (account+outcome+day) dedupe to one approval.
  assert.equal(summarizeFeedback([
    { ...record, id: 'f1' }, { ...record, id: 'f2' }
  ]).appeals.approved, 1);
  // Store: replaying the same no-id appeal cannot mint a fresh id.
  const store = createFeedbackStore();
  store.record(record);
  assert.throws(() => store.record({ ...record }),
    e => e.code === 'VERANTH_DUPLICATE_FEEDBACK');
  store.clear();
  store.record(record); // clear resets dedupe state
  assert.equal(store.size, 1);

  const assessment = {
    recommendedAction: 'review', effectiveAction: 'review',
    reasons: [{ code: 'x', direction: 'risk', strength: 0.5, text: 't' }]
  };
  const approved = applyAppealOutcome(assessment, 'approved');
  assert.equal(approved.finalAction, 'allow');
  assert.equal(approved.effectiveAction, 'allow');
  const rejected = applyAppealOutcome(assessment, 'rejected');
  assert.equal(rejected.finalAction, 'review');
  assert.equal(rejected.effectiveAction, 'review');
  // reasons: non-array rejected, length cap enforced.
  assert.throws(() => applyAppealOutcome(
    { recommendedAction: 'review', reasons: 'nope' }, 'approved'),
    /reasons/);
  assert.throws(() => applyAppealOutcome(
    { recommendedAction: 'review', reasons: new Array(101).fill({}) },
    'rejected'), /reasons/);
});

test('audit4-9: eventsToAccounts windows accounts over 10000 events', () => {
  const base = Date.parse('2026-01-01T00:00:00Z');
  const events = [
    { type: 'account.created', accountId: 'big',
      timestamp: new Date(base).toISOString(),
      metadata: { hashedNetworkId: 'h_big' } },
    ...Array.from({ length: 12000 }, (_, i) => ({
      type: 'content.posted', accountId: 'big',
      timestamp: new Date(base + (i + 1) * 60000).toISOString(),
      metadata: {}
    }))
  ];
  const { accounts, report, notes } = eventsToAccounts(events);
  assert.equal(accounts.length, 1);
  assert.equal(report[0].windowed, true);
  assert.equal(report[0].originalEventCount, 12001);
  assert.ok(report[0].eventCount <= 10000);
  assert.equal(accounts[0].hashGroup, 'h_big'); // created preserved
  assert.ok(notes.some(n => n.includes('windowed')));
});

test('audit4-10: unknown metadata is ignored unread, never stored (M2 residual)', () => {
  // Superseded by the red-team M2 residual: enumerating metadata
  // to depth-check unknown values cost O(keys) on an
  // attacker-sized object. Unknown metadata is now never read at
  // all — a private key nested inside an unknown object cannot
  // ride into storage/logs because nothing unknown is stored or
  // echoed. A private-key-SHAPED field name at the metadata top
  // level still errors loudly via the fixed-name probe.
  let nested = { privateKey: 'secret' };
  for (let i = 0; i < 12; i++) nested = { wrap: nested };
  const r = validateEvent({
    type: 'content.posted', accountId: 'u',
    timestamp: '2026-01-01T00:00:00Z',
    metadata: { templateId: 't1', extra: nested }
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value.metadata, { templateId: 't1' });
  // Oversized unknown scalar metadata is likewise unread.
  const big = validateEvent({
    type: 'content.posted', accountId: 'u',
    timestamp: '2026-01-01T00:00:00Z',
    metadata: { note: 'x'.repeat(300) }
  });
  assert.equal(big.ok, true);
  assert.deepEqual(big.value.metadata, {});
  // Private-key-shaped metadata field name: loud error.
  const pk = validateEvent({
    type: 'content.posted', accountId: 'u',
    timestamp: '2026-01-01T00:00:00Z',
    metadata: { templateId: 't1', privateKey: 'secret' }
  });
  assert.equal(pk.ok, false);
  assert.ok(pk.errors.some(e => e.path === 'metadata.privateKey'));
  // Small scalar unknown metadata strips quietly (unchanged).
  const ok = validateEvent({
    type: 'content.posted', accountId: 'u',
    timestamp: '2026-01-01T00:00:00Z',
    metadata: { templateId: 't1', rawIp: '1.2.3.4' }
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.metadata.rawIp, undefined);
});

test('audit4-11: huge arrays/objects are capped before enumeration', () => {
  assert.equal(snapshotObject(new Array(1000000), 64), null);
  const huge = {};
  for (let i = 0; i < 100000; i++) huge[`k${i}`] = i;
  assert.equal(snapshotObject(huge, 64), null);
  // Huge scopes array: rejected on length, not filtered first.
  const r = validateAccount({
    id: 'u1', signals: {},
    agent: { scopes: new Array(1000000).fill('reply') }
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.path === 'agent.scopes'));
});

test('audit4-12: formula-leading displayName/scope rejected incl. space prefix', () => {
  for (const displayName of ['=cmd', ' =cmd', '+cmd', '  @SUM(A1)', '|cmd',
      '%cmd', '-cmd']) {
    const r = validateAccount({ id: 'u1', displayName, signals: {} });
    assert.equal(r.ok, false, JSON.stringify(displayName));
    assert.ok(r.errors.some(e => e.path === 'displayName'));
  }
  for (const scopes of [['=reply'], ['@reply'], ['-reply']]) {
    const r = validateAccount({ id: 'u1', signals: {}, agent: { scopes } });
    assert.equal(r.ok, false, JSON.stringify(scopes));
  }
  const badScope = validateAccount({
    id: 'u1', signals: {}, requestedScope: '=reply'
  });
  assert.equal(badScope.ok, false);
  // Ordinary names/scopes still pass; empty displayName falls back to id.
  const ok = validateAccount({
    id: 'u1', displayName: '', signals: {},
    agent: { scopes: ['reply'] }, requestedScope: 'reply'
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.displayName, 'u1');
});

test('audit4-13: duplicate scopes rejected in account and signed credential', () => {
  const r = validateAccount({
    id: 'u1', signals: {}, agent: { scopes: ['reply', 'reply'] }
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.path === 'agent.scopes'));

  // Hand-crafted, correctly signed credential with duplicate scopes.
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const payload = {
    credentialId: 'cred-dup', principalId: 'p1', agentId: 'agent-1',
    scopes: ['reply', 'reply'],
    issuedAt: new Date(Date.now() - 60000).toISOString(),
    expiresAt: new Date(Date.now() + 86400000).toISOString()
  };
  const canonical = '{' + Object.keys(payload).sort()
    .map(k => JSON.stringify(k) + ':' + JSON.stringify(payload[k]))
    .join(',') + '}';
  const signature = cryptoSign(null,
    Buffer.from('veranth.agent-authorization.v1\n' + canonical),
    privateKey).toString('base64url');
  const credential = {
    type: 'veranth.agent-authorization', version: 1,
    proofLevel: 'cryptographically-signed', payload,
    signature: { alg: 'Ed25519', value: signature }
  };
  const result = verifyAgentAuthorization(credential, { revocations: [],
    scope: 'reply', expectedAgentId: 'agent-1', publicKey
  });
  assert.equal(result.status, 'invalid');
  assert.equal(result.protected, false);
});

test('audit4-14: engine fallback matches assessment schema required fields', () => {
  const schema = JSON.parse(readFileSync(
    new URL('../schemas/assessment.schema.json', import.meta.url), 'utf8'));
  const fb = fallbackAssessment('u1',
    Object.assign(new Error('boom'), {
      name: 'VeranthValidationError',
      errors: [{ path: 'x'.repeat(300), message: 'y'.repeat(600) }]
    }),
    { mode: 'enforce', policy: 'balanced', failMode: 'closed' });
  for (const key of schema.required) assert.ok(key in fb, key);
  for (const key of Object.keys(fb)) {
    assert.ok(key in schema.properties, `unexpected field ${key}`);
  }
  assert.equal(fb.dataCompleteness, null);
  assert.ok(fb.error.errors[0].path.length <= 256);
  assert.ok(fb.error.errors[0].message.length <= 500);
  assert.equal(typeof fb.error.errors[0].code, 'string');
});
