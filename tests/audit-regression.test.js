// Regression tests for the 2026-12-27 audit fixes (engine / security
// block): H1 H2 H4 M3 M4 M5 M16 M17 L3 L4 L7. See AUDIT.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import {
  createVeranthClient, createAgentIssuer, agentFromVerification,
  verifyAgentAuthorization, issueAgentCredential, aggregateEvents,
  validateAccount, validateAccountSignals, validateEvent, hashIdentifier
} from '../src/index.js';
import {
  assessAll, assessBatchSafeCore, fallbackAssessment, explainAssessment,
  computeDataCompleteness, MAX_BATCH_ACCOUNTS
} from '../src/engine.js';
import { validateAccount as validateAccountCore } from '../src/validate.js';
import { agentSignals, farmSignals, normalSignals } from './fixtures.js';

const enforce = createVeranthClient({ mode: 'enforce' });
const DAY = 86400000;
function issue(issuer, overrides = {}) {
  return issuer.issue({
    principalId: 'principal-alice', agentId: 'agent-1', scopes: ['reply'],
    expiresAt: new Date(Date.now() + 90 * DAY).toISOString(), ...overrides
  });
}

/* ---------- H1: self-declared authorization is never verified ---------- */

test('H1: self-filled verified/signed claims earn no protection', () => {
  const claims = [
    { principalId: 'p', scopes: ['reply'], authorizationStatus: 'verified' },
    { principalId: 'p', scopes: ['reply'], proofLevel: 'signed' },
    { principalId: 'p', scopes: ['reply'], proofLevel: 'platform-verified' },
    { principalId: 'p', scopes: ['reply'], proofLevel: 'cryptographically-signed',
      authorizationStatus: 'verified', expiresInDays: 90 }
  ];
  for (const agent of claims) {
    const a = enforce.assessAccount({
      id: 'agent-claim', declaredType: 'agent', agent, signals: agentSignals
    });
    assert.equal(a.agentAuthorization, 'declared', JSON.stringify(agent));
    assert.notEqual(a.effectiveAction, 'allow');
    assert.ok(a.reasons.some(r => r.code === 'agent-claim-untrusted'));
  }
  // Farm signals + one claim line must not become allow either.
  const farm = enforce.assessAccount({
    id: 'farm-claim', declaredType: 'agent',
    agent: { principalId: 'p', scopes: ['reply'], authorizationStatus: 'verified' },
    signals: farmSignals, hashGroup: 'h', contentGroup: 'c', syncGroup: 's'
  });
  assert.notEqual(farm.agentAuthorization, 'verified');
  assert.notEqual(farm.effectiveAction, 'allow');
});

test('H1: brand does not survive clone/JSON; forged results earn nothing', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const verifiedAgent = agentFromVerification(issuer.verify(credential, { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' }));
  const ok = enforce.assessAccount({
    id: 'agent-1', declaredType: 'agent', agent: verifiedAgent, signals: agentSignals
  });
  assert.equal(ok.agentAuthorization, 'verified');
  assert.equal(ok.effectiveAction, 'allow');

  for (const copy of [{ ...verifiedAgent }, JSON.parse(JSON.stringify(verifiedAgent))]) {
    const a = enforce.assessAccount({
      id: 'agent-1', declaredType: 'agent', agent: copy, signals: agentSignals
    });
    assert.equal(a.agentAuthorization, 'declared');
    assert.notEqual(a.effectiveAction, 'allow');
  }
  // Forged verification result object laundered through agentFromVerification.
  const forged = agentFromVerification({
    status: 'verified', protected: true,
    payload: { principalId: 'p', agentId: 'agent-1', scopes: ['reply'],
      expiresAt: new Date(Date.now() + 90 * DAY).toISOString() }
  });
  const a = enforce.assessAccount({
    id: 'agent-1', declaredType: 'agent', agent: forged, signals: agentSignals
  });
  assert.equal(a.agentAuthorization, 'declared');
  assert.notEqual(a.effectiveAction, 'allow');
});

test('H1: mutating payload/agent after verification cannot widen scopes', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const result = issuer.verify(credential, { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' });
  result.payload.scopes.push('transfer-funds');
  result.payload.principalId = 'mallory';
  const agent = agentFromVerification(result);
  assert.deepEqual(agent.scopes, ['reply']);
  assert.equal(agent.principalId, 'principal-alice');
  agent.scopes.push('transfer-funds'); // post-brand mutation: snapshot wins
  const a = enforce.assessAccount({
    id: 'agent-1', declaredType: 'agent', agent, signals: agentSignals
  });
  assert.equal(a.agentAuthorization, 'verified');
  assert.ok(!a.reasons.some(r => r.text.includes('transfer-funds')));
  assert.ok(!a.reasons.some(r => r.text.includes('mallory')));
});

/* ---------- H2: out-of-scope is never allowed, reason is truthful ---------- */

test('H2: out-of-scope without raised scopeViolationScore still not allowed', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const a = enforce.assessAccount({
    id: 'agent-1', declaredType: 'agent',
    agent: agentFromVerification(issuer.verify(credential, { revocations: [], scope: 'transfer-funds', expectedAgentId: 'agent-1' })),
    signals: { ...agentSignals, scopeViolationScore: 0.05 } // caller forgot to raise it
  });
  assert.equal(a.agentAuthorization, 'out-of-scope');
  assert.equal(a.effectiveAction, 'challenge');
  assert.ok(a.reasons.some(r => r.code === 'agent-out-of-scope'));
  assert.ok(!a.reasons.some(r => r.code === 'agent-verified'));

  const severe = enforce.assessAccount({
    id: 'agent-1', declaredType: 'agent',
    agent: agentFromVerification(issuer.verify(credential, { revocations: [], scope: 'transfer-funds', expectedAgentId: 'agent-1' })),
    signals: { ...agentSignals, scopeViolationScore: 0.9 }
  });
  assert.equal(severe.effectiveAction, 'review');
});

/* ---------- H4: O(n) peer stats + batch cap ---------- */

test('H4: 10k same-group batch is fast; over-cap batch errors clearly', () => {
  const batch = Array.from({ length: MAX_BATCH_ACCOUNTS }, (_, i) => ({
    id: `f-${i}`, hashGroup: 'h', contentGroup: 'c', syncGroup: 's',
    goalGroup: 'g', longWindowGroup: 'l', signals: { ...farmSignals }
  }));
  const started = Date.now();
  const { graph, assessments } = assessAll(batch);
  const elapsed = Date.now() - started;
  assert.equal(assessments.size, MAX_BATCH_ACCOUNTS);
  assert.equal(graph.clusters[0].size, MAX_BATCH_ACCOUNTS);
  assert.ok(elapsed < 5000, `10k same-group batch took ${elapsed}ms (was ~16s at 6k pre-fix)`);

  assert.throws(
    () => assessAll([...batch, { id: 'one-more', signals: { ...farmSignals } }]),
    err => err instanceof RangeError && /split/i.test(err.message));
});

/* ---------- M3: credential options fail closed ---------- */

test('M3: malformed revocations / now / missing scope are invalid, never verified', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const badOptions = [
    { scope: 'reply', expectedAgentId: 'agent-1', revocations: new Set([credential.payload.credentialId]) },
    { scope: 'reply', expectedAgentId: 'agent-1', revocations: credential.payload.credentialId },
    { scope: 'reply', expectedAgentId: 'agent-1', revocations: [42] },
    { scope: 'reply', expectedAgentId: 'agent-1', revocations: [{}] },
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1', now: 'not-a-date' },
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1', now: NaN },
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1', now: new Date('nope') },
    { scope: 'reply', expectedAgentId: 'agent-1', now: {} },
    {}, { scope: '' }, { scope: 42 }, { revocations: [] }
  ];
  for (const options of badOptions) {
    const r = issuer.verify(credential, options);
    assert.equal(r.status, 'invalid', JSON.stringify(options));
    assert.equal(r.protected, false);
  }
  assert.equal(verifyAgentAuthorization(credential, null).status, 'invalid');
  // Expired credential + invalid now must not flip back to verified.
  const expired = issue(issuer, {
    issuedAt: new Date(Date.now() - 10 * DAY).toISOString(),
    expiresAt: new Date(Date.now() - DAY).toISOString()
  });
  assert.equal(issuer.verify(expired, { revocations: [], scope: 'reply', expectedAgentId: 'agent-1', now: 'garbage' }).status, 'invalid');
  assert.equal(issuer.verify(expired, { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' }).status, 'expired');
});

/* ---------- M4: credential lifecycle + domain separation + key closure ---------- */

test('M4: issuance rejects empty fields, future issuedAt, absurd lifetimes', () => {
  const issuer = createAgentIssuer();
  const base = {
    principalId: 'p', agentId: 'a', scopes: ['reply'],
    expiresAt: new Date(Date.now() + 90 * DAY).toISOString()
  };
  for (const bad of [
    { ...base, principalId: '' }, { ...base, agentId: '  ' },
    { ...base, scopes: [''] }, { ...base, scopes: [] },
    { ...base, credentialId: { id: 1 } }, { ...base, credentialId: '' },
    { ...base, issuedAt: new Date(Date.now() + 365 * DAY).toISOString(),
      expiresAt: new Date(Date.now() + 400 * DAY).toISOString() },
    { ...base, issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() - DAY).toISOString() },
    { ...base, expiresAt: new Date(Date.now() + 1000 * DAY).toISOString() },
    { ...base, expiresAt: '2999-01-01T00:00:00Z' }
  ]) {
    assert.throws(() => issuer.issue(bad), TypeError, JSON.stringify(bad));
  }
});

test('M4: verify rejects malformed payloads and legacy (non-domain-separated) signatures', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const canonical = v => (v === null || typeof v !== 'object')
    ? JSON.stringify(v)
    : Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']'
    : '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  const craft = (payload, domain) => ({
    type: 'veranth.agent-authorization', version: 1,
    proofLevel: 'cryptographically-signed', payload,
    signature: { alg: 'Ed25519',
      value: cryptoSign(null, Buffer.from(domain + canonical(payload)), privateKey)
        .toString('base64url') }
  });
  const goodPayload = {
    credentialId: 'cred-1', principalId: 'p', agentId: 'a', scopes: ['reply'],
    issuedAt: new Date(Date.now() - DAY).toISOString(),
    expiresAt: new Date(Date.now() + 90 * DAY).toISOString()
  };
  const domain = 'veranth.agent-authorization.v1\n';
  assert.equal(verifyAgentAuthorization(craft(goodPayload, domain),
    { revocations: [], scope: 'reply', expectedAgentId: 'a', publicKey }).status, 'verified');
  // Legacy signature over bare canonical payload: no longer accepted.
  assert.equal(verifyAgentAuthorization(craft(goodPayload, ''),
    { revocations: [], scope: 'reply', expectedAgentId: 'a', publicKey }).status, 'invalid');
  for (const payload of [
    { ...goodPayload, credentialId: { id: 1 } },
    { ...goodPayload, principalId: '' },
    { ...goodPayload, scopes: [''] },
    { ...goodPayload, issuedAt: new Date(Date.now() + 30 * DAY).toISOString(),
      expiresAt: new Date(Date.now() + 60 * DAY).toISOString() },
    { ...goodPayload, expiresAt: new Date(Date.now() + 1000 * DAY).toISOString() }
  ]) {
    assert.equal(verifyAgentAuthorization(craft(payload, domain),
      { revocations: [], scope: 'reply', expectedAgentId: 'a', publicKey }).status, 'invalid', JSON.stringify(payload));
  }
});

test('M4: issuer private key is not exposed on the issuer object', () => {
  const issuer = createAgentIssuer();
  assert.ok(!('privateKey' in issuer));
  assert.ok(!JSON.stringify(issuer).includes('PRIVATE'));
  assert.equal(typeof issuer.issue, 'function');
  assert.throws(() => issueAgentCredential(
    { principalId: 'p', agentId: 'a', scopes: ['reply'],
      expiresAt: new Date(Date.now() + DAY).toISOString() }, null), TypeError);
});

/* ---------- M5: completeness computed; empty signals are not "good" ---------- */

test('M5: empty / completeness-only signals are challenged with low trust', () => {
  for (const signals of [{}, { dataCompleteness: 1 }]) {
    const a = enforce.assessAccount({ id: 'empty', signals });
    assert.equal(a.dataCompleteness, 0);
    assert.ok(a.trustScore <= 50, `trust ${a.trustScore}`);
    assert.ok(a.confidence <= 10, `confidence ${a.confidence}`);
    assert.equal(a.effectiveAction, 'challenge'); // not allow, not block
    assert.ok(a.reasons.some(r => r.code === 'insufficient-data'));
  }
  // Self-reported completeness can only lower the computed value.
  const v = validateAccountSignals({ ...normalSignals, dataCompleteness: 1 });
  assert.equal(v.ok, true);
  assert.ok(v.value.dataCompleteness < 1);
  assert.equal(v.value.dataCompleteness, computeDataCompleteness(normalSignals));
  const lowered = validateAccountSignals({ ...normalSignals, dataCompleteness: 0.2 });
  assert.equal(lowered.value.dataCompleteness, 0.2);
  assert.equal(computeDataCompleteness({}), 0);
  assert.equal(computeDataCompleteness({ dataCompleteness: 1 }), 0);
});

/* ---------- M16: safe batch / fallback / explain (engine helpers) ---------- */

test('M16: assessBatchSafeCore isolates bad items; validation never fails open', () => {
  const result = assessBatchSafeCore([
    { id: 'ok-1', signals: normalSignals },
    { id: 'bad', signals: { cadenceRegularity: 7 } },
    { id: 'ok-1', signals: normalSignals }, // duplicate
    { signals: normalSignals }               // missing id
  ], { validateAccount: validateAccountCore, mode: 'enforce', failMode: 'open' });
  assert.equal(result.assessments.length, 4);
  assert.equal(result.assessments[0].recommendedAction, 'allow');
  for (const i of [1, 2, 3]) {
    assert.equal(result.assessments[i].recommendedAction, 'review', `index ${i}`);
    assert.equal(typeof result.assessments[i].accountId, 'string');
  }
  assert.equal(result.errors.length, 3);
  assert.equal(result.summary.total, 4);
});

test('M16: fallback id is always a string; explain tolerates malformed input', () => {
  const validationError = { name: 'VeranthValidationError', message: 'x', errors: [] };
  assert.equal(fallbackAssessment({ evil: 1 }, validationError,
    { mode: 'enforce', failMode: 'open' }).accountId, 'unknown');
  assert.equal(fallbackAssessment(42, validationError,
    { mode: 'enforce', failMode: 'open' }).accountId, '42');
  assert.equal(fallbackAssessment('u1', validationError,
    { mode: 'enforce', failMode: 'open' }).recommendedAction, 'review');
  assert.equal(fallbackAssessment('u1', new Error('boom'),
    { mode: 'enforce', failMode: 'open' }).recommendedAction, 'allow');
  assert.equal(fallbackAssessment('u1', new Error('boom'),
    { mode: 'enforce', failMode: 'closed' }).recommendedAction, 'review');

  const lines = explainAssessment({
    recommendedAction: 'bogus', trustScore: NaN, reasons: 'nope'
  });
  assert.ok(lines[0].includes('未知'));
  const lines2 = explainAssessment({
    recommendedAction: 'challenge', shadow: true, trustScore: 50,
    automationRisk: 10, coordinationRisk: 10, identityAssurance: 10, confidence: 10,
    reasons: [null, { direction: 'risk', code: 'x', text: 'line1\nline2' }, { text: 42 }]
  });
  assert.equal(lines2.length, 3);
  assert.ok(!lines2[2].includes('\n'));
  assert.throws(() => explainAssessment(null), TypeError);
});

/* ---------- M17: event aggregation does not invent benign signals ---------- */

test('M17: missing evidence is omitted, groups use mode, entropy needs data', () => {
  const single = aggregateEvents([
    { type: 'account.created', accountId: 'u1', timestamp: '2026-12-01T00:00:00Z' }
  ]);
  assert.equal(single.signals.behaviorEntropy, undefined);
  assert.equal(single.signals.contentSimilarity, undefined);
  assert.equal(single.signals.sharedHashClusterSize, undefined);
  assert.equal(single.signals.networkClustering, undefined);
  assert.equal(single.signals.syncScore, undefined);
  assert.equal(single.signals.dataFreshness, undefined); // no `now` supplied
  assert.ok(single.missingSignals.includes('behaviorEntropy'));
  assert.ok(single.signals.dataCompleteness < 0.2);

  const events = [
    { type: 'account.created', accountId: 'u1', timestamp: '2026-11-01T00:00:00Z',
      metadata: { verificationLevel: 'email' } },
    // First template is the minority; the mode must win for contentGroup.
    { type: 'content.posted', accountId: 'u1', timestamp: '2026-12-20T00:00:00Z',
      metadata: { templateId: 'rare', targetId: 'reward:x' } },
    ...Array.from({ length: 4 }, (_, i) => ({
      type: 'content.posted', accountId: 'u1',
      timestamp: new Date(Date.parse('2026-12-20T01:00:00Z') + i * 3600000).toISOString(),
      metadata: { templateId: 'promo-a', targetId: 'reward:x' }
    }))
  ];
  const agg = aggregateEvents(events, { now: '2026-12-27T00:00:00Z' });
  assert.equal(agg.groups.contentGroup, 'template:promo-a');
  assert.ok(agg.signals.contentSimilarity >= 0.7);
  assert.ok(agg.signals.goalCoordinationScore >= 0.9);
  // targetId alone must not double-count as beneficiary concentration.
  assert.equal(agg.signals.beneficiaryConcentration, undefined);
  assert.ok(typeof agg.signals.dataFreshness === 'number');
  assert.equal(validateAccountSignals(agg.signals).ok, true);
});

test('M17: invalid now / verificationLevel are validation errors', () => {
  const events = [
    { type: 'account.created', accountId: 'u1', timestamp: '2026-12-01T00:00:00Z' }
  ];
  assert.throws(() => aggregateEvents(events, { now: 'garbage' }));
  assert.throws(() => aggregateEvents([
    { type: 'account.created', accountId: 'u1', timestamp: '2026-12-01T00:00:00Z',
      metadata: { verificationLevel: 'super-verified' } }
  ]));
  assert.equal(validateEvent({
    type: 'account.created', accountId: 'u1', timestamp: 1e20
  }).ok, false);
});

/* ---------- L3 / L4 / L7 ---------- */

test('L3: fractional counts, impossible ages, bad agent field types rejected', () => {
  assert.equal(validateAccountSignals({ reportsUpheld: 1.5 }).ok, false);
  assert.equal(validateAccountSignals({ accountAgeDays: 1000000000 }).ok, false);
  assert.equal(validateAccountSignals({ accountAgeDays: 10, activeDays: 50 }).ok, false);
  assert.equal(validateAccountSignals({ accountAgeDays: 0, activeDays: 1 }).ok, true);
  assert.equal(validateAccountSignals({ sharedHashClusterSize: 0 }).ok, false);
  assert.equal(validateAccount({
    id: 'a', signals: {}, agent: { principalId: 'p', revoked: 'yes' }
  }).ok, false);
  assert.equal(validateAccount({
    id: 'a', signals: {}, agent: { principalId: 'p', expiresAt: 'not-a-date' }
  }).ok, false);
  assert.equal(validateAccount({
    id: 'a', signals: {}, agent: { principalId: '', scopes: ['reply'] }
  }).ok, false);
  assert.equal(validateAccount({
    id: 'a', signals: {}, agent: { principalId: 'p', authorizationStatus: 'super' }
  }).ok, false);
});

test('L4: approved appeals cannot wash abuse risk to zero', () => {
  const a = enforce.assessAccount({
    id: 'appeals', signals: { ...normalSignals, reportsUpheld: 6, appealsApproved: 100 }
  });
  assert.equal(a.abuseRisk, 78); // 6*18 - capped 30 offset
});

test('L7: hashIdentifier is HMAC-based, normalized, rejects weak salt', () => {
  const salt = 'test-salt-at-least-16-chars';
  assert.equal(
    hashIdentifier('  User@Example.COM ', { salt }),
    hashIdentifier('user@example.com', { salt }));
  assert.notEqual(
    hashIdentifier('user@example.com', { salt }),
    hashIdentifier('user@example.com', { salt: 'other-salt-at-least-16-chars' }));
  assert.throws(() => hashIdentifier('x', { salt: 'aaaaaaaaaaaaaaaa' }), TypeError);
  assert.throws(() => hashIdentifier('x', { salt: 'short' }), TypeError);
});
