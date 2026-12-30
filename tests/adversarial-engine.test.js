// Adversarial regression tests (2026-12-27 deep-dig): hostile inputs,
// getter TOCTOU, prototype keys, NaN fail-open, credential tampering,
// identifier injection, schema/type drift. Each test names the bug it
// reproduces; fixes live in src/*.js + schemas/*.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createVeranthClient, createAgentIssuer, agentFromVerification,
  validateAccount, validateEvent, validateFeedbackRecord, aggregateEvents,
  hashIdentifier, explain, parseEventsCsv, parseEventsJson, eventsToAccounts,
  summarizeFeedback, feedbackToEvents, createFeedbackStore,
  VeranthValidationError
} from '../src/index.js';
import {
  assessAll, buildGraph, scoreAccount, recommendAction,
  computeDataCompleteness, agentAuthorizationStatus, CORE_SIGNAL_FIELDS
} from '../src/engine.js';
import { prevalenceAdjustedPrecision } from '../src/benchmark.js';

const enforce = createVeranthClient({ mode: 'enforce' });
const good = {
  accountAgeDays: 900, activeDays: 300, cadenceRegularity: 0.3,
  contentSimilarity: 0.1, sharedHashClusterSize: 1, networkClustering: 0.1,
  verificationLevel: 'oauth', behaviorEntropy: 0.8, syncScore: 0.1,
  reportsUpheld: 0, appealsApproved: 0, appealsRejected: 0, dataFreshness: 1,
  behaviorChangeScore: 0, scopeViolationScore: 0, signalConflictScore: 0,
  goalCoordinationScore: 0, longWindowCoordination: 0,
  beneficiaryConcentration: 0, templateFamilyScore: 0, lifecycleSyncScore: 0
};
const finiteScores = a => ['trustScore', 'coordinationRisk', 'identityAssurance',
  'confidence', 'reviewPriority'].every(f => Number.isFinite(a[f]));

// --- B1: prototype keys / NaN must never fail open in the raw engine ---
test('B1 verificationLevel prototype keys do not NaN into allow', () => {
  for (const v of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const a = assessAll([{ id: 'x', signals: { ...good, verificationLevel: v } }])
      .assessments.get('x');
    assert.ok(finiteScores(a), `${v}: scores must be finite`);
    assert.equal(a.identityAssurance < 60, true, `${v}: no phantom verification`);
  }
});

test('B1 completeness counts only valid signal values', () => {
  const nanSig = {};
  for (const f of CORE_SIGNAL_FIELDS) nanSig[f] = NaN;
  nanSig.verificationLevel = 'oauth';
  assert.ok(computeDataCompleteness(nanSig) <= 0.1);
  const strSig = {};
  for (const f of CORE_SIGNAL_FIELDS) strSig[f] = 'x';
  strSig.verificationLevel = 'constructor';
  assert.equal(computeDataCompleteness(strSig), 0);
  const a = assessAll([{ id: 'x', signals: nanSig }]).assessments.get('x');
  assert.notEqual(a.recommendedAction, 'allow');
  assert.ok(finiteScores(a));
});

test('B1 out-of-range graph signals are clamped, clusterRisk finite', () => {
  const bad = [1, 2, 3].map(i => ({
    id: String(i), hashGroup: 'g',
    signals: { ...good, goalCoordinationScore: 999, longWindowCoordination: 999,
      verificationLevel: 'constructor' }
  }));
  const { clusters } = buildGraph(bad);
  assert.equal(clusters.length, 1);
  assert.ok(Number.isFinite(clusters[0].clusterRisk));
  assert.ok(clusters[0].avgGoal <= 1 && clusters[0].avgLongWindow <= 1);
  for (const a of assessAll(bad).assessments.values()) {
    assert.ok(finiteScores(a));
    assert.notEqual(a.recommendedAction, 'allow');
  }
});

test('B1 recommendAction/scoreAccount tolerate NaN cluster info', () => {
  const a = scoreAccount({ id: 'x', signals: good },
    { clusterRisk: NaN, size: 10, beneficiaryShare: NaN, templateShare: Infinity });
  assert.ok(finiteScores(a));
  const action = recommendAction({
    trustScore: NaN, coordinationRisk: NaN, effectiveAutomation: NaN,
    confidence: NaN, strongEvidence: 0, agentAuthorization: 'none',
    dataCompleteness: 1, signalConflict: 0, cumulativeEvidence: 0,
    clusterRisk: 0, abuseRisk: 0, takeoverRisk: 0, scopeViolationRisk: 0,
    identityAssurance: 50
  });
  assert.notEqual(action, 'allow');
  assert.notEqual(action, 'block');
});

test('B1 edge key cannot collide via | in account ids', () => {
  const mk = (id, g) => ({ id, signals: good, hashGroup: g });
  const { edges } = buildGraph(
    [mk('a|b', 'g1'), mk('c', 'g1'), mk('a', 'g2'), mk('b|c', 'g2')]);
  assert.equal(edges.length, 2);
});

// --- B2: branded credential expiry is authoritative ---
test('B2 mutating agent.expiresAt cannot revive an expired credential', () => {
  const issuer = createAgentIssuer();
  const cred = issuer.issue({
    principalId: 'p1', agentId: 'a1', scopes: ['post'],
    issuedAt: new Date(Date.now() - 7200e3).toISOString(),
    expiresAt: new Date(Date.now() - 3600e3).toISOString()
  });
  const agent = agentFromVerification(
    issuer.verify(cred, { revocations: [], scope: 'post', expectedAgentId: 'a1', now: Date.now() - 5400e3 }));
  assert.equal(agentAuthorizationStatus({ agent }), 'expired');
  agent.expiresAt = new Date(Date.now() + 86400e3).toISOString();
  delete agent.expiresInDays;
  assert.equal(agentAuthorizationStatus({ agent }), 'expired');
  const a = enforce.assessAccount({ id: 'ag', signals: good, agent });
  assert.equal(a.agentAuthorization, 'expired');
});

test('B2 getter-swapped agent cannot bypass validation via reference restore', () => {
  let calls = 0;
  const input = { id: 'g1', signals: good };
  Object.defineProperty(input, 'agent', {
    get() {
      calls += 1;
      return calls <= 8
        ? { principalId: 'p', agentId: 'a', scopes: ['post'],
            revoked: true, authorizationStatus: 'revoked' }
        : { principalId: 'X'.repeat(5000), agentId: 'a', scopes: ['post'],
            revoked: false, authorizationStatus: 'declared' };
    }
  });
  const a = enforce.assessAccount(input);
  assert.equal(a.agentAuthorization, 'revoked');
  assert.ok(Math.max(...a.reasons.map(r => r.text.length)) <= 1000);
});

// --- B3: credential verification snapshot / strict shape ---
test('B3 getter scopes cannot expand verified scope (TOCTOU)', () => {
  const issuer = createAgentIssuer();
  const cred = issuer.issue({
    principalId: 'p', agentId: 'a', scopes: ['read'],
    expiresAt: new Date(Date.now() + 3600e3).toISOString()
  });
  let calls = 0;
  const payload = { ...cred.payload };
  Object.defineProperty(payload, 'scopes', {
    get() { calls += 1; return calls <= 2 ? ['read'] : ['read', 'admin']; }
  });
  const result = issuer.verify({ ...cred, payload }, { revocations: [], scope: 'admin', expectedAgentId: 'a' });
  assert.notEqual(result.status, 'verified');
  assert.equal(result.protected, false);
  assert.deepEqual(agentFromVerification(result).scopes.includes('admin'), false);
});

test('B3 extra/deep/circular payload fields are invalid, never crash', () => {
  const issuer = createAgentIssuer();
  const cred = issuer.issue({
    principalId: 'p', agentId: 'a', scopes: ['read'],
    expiresAt: new Date(Date.now() + 3600e3).toISOString()
  });
  const circ = { ...cred.payload }; circ.self = circ;
  assert.equal(issuer.verify({ ...cred, payload: circ }, { revocations: [], scope: 'read', expectedAgentId: 'a' }).status, 'invalid');
  let deep = {}; let cur = deep;
  for (let i = 0; i < 5000; i++) { cur.next = {}; cur = cur.next; }
  assert.equal(
    issuer.verify({ ...cred, payload: { ...cred.payload, deep } }, { revocations: [], scope: 'read', expectedAgentId: 'a' }).status,
    'invalid');
  assert.equal(
    issuer.verify({ ...cred, extra: 1 }, { revocations: [], scope: 'read', expectedAgentId: 'a' }).status, 'invalid');
  // Non-ISO timestamp strings and whitespace-padded scopes are malformed.
  assert.equal(issuer.verify(
    { ...cred, payload: { ...cred.payload, expiresAt: 'Jan 1 2099' } },
    { revocations: [], scope: 'read', expectedAgentId: 'a' }).status, 'invalid');
  assert.throws(() => issuer.issue({
    principalId: ' p ', agentId: 'a', scopes: [' post '],
    expiresAt: new Date(Date.now() + 3600e3).toISOString()
  }), TypeError);
  assert.throws(() => issuer.issue({
    principalId: 'p', agentId: 'a', scopes: ['post'], admin: true,
    expiresAt: new Date(Date.now() + 3600e3).toISOString()
  }), TypeError);
});

test('B3 unknown verify/client options fail closed (typo cannot skip revocation)', () => {
  const issuer = createAgentIssuer();
  const cred = issuer.issue({
    principalId: 'p', agentId: 'a', scopes: ['post'],
    expiresAt: new Date(Date.now() + 3600e3).toISOString()
  });
  assert.equal(issuer.verify(cred,
    { scope: 'post', expectedAgentId: 'a', revocation: [cred.payload.credentialId] }).status, 'invalid');
  assert.equal(issuer.verify(cred,
    { scope: 'post', expectedAgentId: 'a', revocations: [cred.payload.credentialId] }).status, 'revoked');
  assert.throws(() => createVeranthClient({ failmode: 'closed' }), TypeError);
  assert.throws(() => createFeedbackStore({ maxRecord: 5 }), VeranthValidationError);
  assert.throws(() => hashIdentifier('x',
    { salt: '0123456789abcdefXYZ!', pepper: 'y' }), TypeError);
});

// --- B4: Safe variants never throw and never fail open on hostile objects ---
test('B4 assessAccountSafe/BatchSafe survive throwing getters and proxies', () => {
  const thrower = {};
  Object.defineProperty(thrower, 'id', { get() { throw new Error('boom'); } });
  const a = enforce.assessAccountSafe(thrower);
  assert.equal(a.recommendedAction, 'review');
  assert.equal(a.accountId, 'unknown');
  const batch = enforce.assessBatchSafe([thrower, { id: 'ok', signals: good }]);
  assert.equal(batch.assessments[0].recommendedAction, 'review');
  assert.equal(batch.assessments[1].accountId, 'ok');
  const proxy = new Proxy({ id: 'x', signals: good }, {
    ownKeys() { throw new Error('ownKeys boom'); },
    getOwnPropertyDescriptor() { throw new Error('gopd boom'); }
  });
  // Red-team M2: validateAccount reads known fields only and never
  // enumerates the object, so a throwing ownKeys trap is never
  // triggered; the known fields it does read are valid, so this
  // assesses normally instead of falling back to review.
  assert.equal(enforce.assessAccountSafe(proxy).recommendedAction, 'allow');
  // Validation entry points return errors instead of throwing on getters.
  assert.equal(validateAccount(thrower).ok, false);
  assert.equal(validateEvent(thrower).ok, false);
  assert.equal(validateFeedbackRecord(thrower).ok, false);
});

test('B4 feedback apiVersion evil toString is a validation error, not a throw', () => {
  const r = validateFeedbackRecord({
    accountId: 'x', recommendedAction: 'allow', humanLabel: 'confirmed-legit',
    apiVersion: { toString() { throw new Error('evil'); } }
  });
  assert.equal(r.ok, false);
});

// --- B5: sparse-clean autoclear vs contradictory/stale signals ---
test('B5 sparse-clean does not allow maximally conflicting stale data', () => {
  const a = enforce.assessAccount({
    id: 's',
    signals: { accountAgeDays: 10, activeDays: 5, verificationLevel: 'email',
      signalConflictScore: 1, dataFreshness: 0 }
  });
  assert.equal(a.sparseClean, false);
  assert.notEqual(a.recommendedAction, 'allow');
});

// --- B6: identifier injection / normalization ---
test('B6 control, bidi, whitespace-padded and formula ids are rejected', () => {
  for (const id of [' a ', 'a\nb', 'a\u0000b', '\u202Eevil', 'a\u200Bb',
    '=2+5', '+2+5', '-2+5', '@SUM(A1)', '|calc']) {
    assert.equal(validateAccount({ id, signals: good }).ok, false, JSON.stringify(id));
  }
  assert.equal(validateAccount({ id: 'ok-1', signals: good,
    hashGroup: 'g\nx' }).ok, false);
  assert.equal(validateAccount({ id: 'ok-1', signals: good,
    agent: { principalId: 'p\nFAKE LOG', scopes: ['post'] } }).ok, false);
  assert.equal(validateEvent({ type: 'content.posted', accountId: '=cmd',
    timestamp: '2026-01-01T00:00:00.000Z' }).ok, false);
  // Legitimate unicode ids still work.
  assert.equal(validateAccount({ id: '使用者-1', signals: good }).ok, true);
});

test('B6 NFC-equivalent ids count as duplicates in one batch', () => {
  assert.throws(() => enforce.assessBatch([
    { id: 'a\u0301', signals: good }, { id: '\u00e1', signals: good }
  ]), VeranthValidationError);
  const safe = enforce.assessBatchSafe([
    { id: 'a\u0301', signals: good }, { id: '\u00e1', signals: good }]);
  assert.equal(safe.assessments[1].recommendedAction, 'review');
  assert.equal(safe.errors.length, 1);
});

test('B6 conflicting group aliases are an error, not silent precedence', () => {
  assert.equal(validateAccount({ id: 'x', signals: good,
    hashGroup: 'h1', groups: { hash: 'h2' } }).ok, false);
  assert.equal(validateAccount({ id: 'x', signals: good,
    hashGroup: 'h1', groups: { hash: 'h1' } }).ok, true);
});

// --- B7: schema / type-definition drift ---
test('B7 assessment schema covers every emitted field', () => {
  const schema = JSON.parse(readFileSync(
    new URL('../schemas/assessment.schema.json', import.meta.url), 'utf8'));
  const out = enforce.assessAccount({ id: 'z', signals: good });
  for (const key of Object.keys(out)) {
    assert.ok(key in schema.properties, `schema missing ${key}`);
    assert.ok(schema.required.includes(key), `schema required missing ${key}`);
  }
  const fallback = enforce.assessAccountSafe({ id: 'z', signals: { bad: 1 } });
  for (const key of Object.keys(fallback)) {
    assert.ok(key in schema.properties, `schema missing fallback ${key}`);
  }
});

test('B7 feedback schema matches validator (id, decidedAt)', () => {
  const schema = JSON.parse(readFileSync(
    new URL('../schemas/feedback.schema.json', import.meta.url), 'utf8'));
  // id: null is the normalized no-id value; it must round-trip.
  assert.deepEqual(schema.properties.id.type, ['string', 'null']);
  assert.ok(JSON.stringify(schema.properties.decidedAt).includes('number'));
  assert.equal(validateFeedbackRecord({ id: null, accountId: 'x',
    recommendedAction: 'allow', humanLabel: 'confirmed-legit' }).ok, true);
  assert.equal(validateFeedbackRecord({ accountId: ' ',
    recommendedAction: 'allow', humanLabel: 'confirmed-legit' }).ok, false);
});

test('B7 index.d.ts does not promise a privateKey or optional scope', () => {
  const dts = readFileSync(new URL('../src/index.d.ts', import.meta.url), 'utf8');
  assert.ok(!/privateKey: KeyObject;\n  issue/.test(dts));
  assert.ok(/scope: string;/.test(dts));
  assert.ok(dts.includes('apiVersion?: string'));
});

// --- B8/B9: bounds ---
test('B9 assessBatchSafe has a total cap; feedback summaries are capped', () => {
  const huge = Array.from({ length: 100001 }, (_, i) => ({ id: 'u' + i, signals: good }));
  const r = enforce.assessBatchSafe(huge);
  assert.equal(r.assessments.length, 0);
  assert.equal(r.errors.length, 1);
  assert.throws(() => summarizeFeedback(Array.from({ length: 100001 }, () => ({
    accountId: 'x', recommendedAction: 'allow', humanLabel: 'confirmed-legit'
  }))), VeranthValidationError);
});

test('B9 duplicate feedback ids cannot double-count calibration', () => {
  const rec = { id: 'd1', accountId: 'x', recommendedAction: 'allow',
    humanLabel: 'confirmed-legit' };
  assert.throws(() => summarizeFeedback([rec, rec]), VeranthValidationError);
  assert.throws(() => feedbackToEvents([
    { ...rec, appealOutcome: 'approved', decidedAt: '2026-01-01T00:00:00.000Z' },
    { ...rec, appealOutcome: 'approved', decidedAt: '2026-01-01T00:00:00.000Z' }
  ]), VeranthValidationError);
});

// --- B10: event time travel / duplicates ---
test('B10 future events and pre-creation events are rejected', () => {
  const ev = (type, ts, md = {}) => ({ type, accountId: 'u', timestamp: ts, metadata: md });
  assert.throws(() => aggregateEvents([
    ev('account.created', '2099-01-01T00:00:00.000Z'),
    ev('content.posted', '2099-01-02T00:00:00.000Z')
  ], { now: '2026-01-01T00:00:00.000Z' }), VeranthValidationError);
  assert.throws(() => aggregateEvents([
    ev('content.posted', '2020-01-01T00:00:00.000Z'),
    ev('account.created', '2026-01-01T00:00:00.000Z')
  ], { now: '2026-01-02T00:00:00.000Z' }), VeranthValidationError);
  assert.throws(() => aggregateEvents(
    [ev('account.created', '2026-01-01T00:00:00.000Z')], { noww: '2026-01-02' }),
    VeranthValidationError);
});

test('B10 exact duplicate events do not inflate appeal counts', () => {
  const ev = (type, ts, md = {}) => ({ type, accountId: 'u', timestamp: ts, metadata: md });
  const dup = Array.from({ length: 20 }, () =>
    ev('appeal.submitted', '2026-01-02T00:00:00.000Z', { appealApproved: true }));
  const agg = aggregateEvents(
    [ev('account.created', '2026-01-01T00:00:00.000Z'), ...dup]);
  assert.equal(agg.signals.appealsApproved, 1);
  assert.equal(agg.eventCount, 2);
});

// --- B11: CSV/JSON pipeline ---
test('B11 CSV duplicate headers and formula ids are rejected; quoted fields parse', () => {
  assert.throws(() => parseEventsCsv(
    'type,type,accountId,timestamp\ncontent.posted,agent.action,u1,2026-01-01T00:00:00.000Z'),
    VeranthValidationError);
  assert.throws(() => parseEventsCsv(
    'type,accountId,timestamp\ncontent.posted,=cmd|calc,2026-01-01T00:00:00.000Z'),
    VeranthValidationError);
  const events = parseEventsCsv(
    'type,accountId,timestamp,templateId\n' +
    'content.posted,u1,2026-01-01T00:00:00.000Z,"tpl,1"');
  assert.equal(events.length, 1);
  assert.equal(events[0].metadata.templateId, 'tpl,1');
  // Control characters inside a quoted field are rejected, not stored.
  assert.throws(() => parseEventsCsv(
    'type,accountId,timestamp,templateId\n' +
    'content.posted,u1,2026-01-01T00:00:00.000Z,"line1\nline2"'),
    VeranthValidationError);
});

test('B11 parseEventsJson validates events instead of passing raw data through', () => {
  assert.throws(() => parseEventsJson(JSON.stringify([
    { type: 'content.posted', accountId: '=cmd', timestamp: '2026-01-01T00:00:00.000Z' }
  ])), VeranthValidationError);
  assert.throws(() => parseEventsJson('x'.repeat(33 * 1024 * 1024)),
    VeranthValidationError);
});

// --- B12/B13: hash + reason/explain injection ---
test('B12 hashIdentifier unifies NFC/NFD and rejects invisible characters', () => {
  const salt = '0123456789abcdefXYZ!';
  assert.equal(hashIdentifier('caf\u00e9', { salt }),
    hashIdentifier('cafe\u0301', { salt }));
  assert.throws(() => hashIdentifier('a\u200bb', { salt }), TypeError);
  assert.throws(() => hashIdentifier('a\nb', { salt }), TypeError);
  assert.throws(() => hashIdentifier('x', { salt: 'a'.repeat(5000) + '0123456789' }),
    TypeError);
  assert.notEqual(hashIdentifier('device-1', { salt, purpose: 'ip' }),
    hashIdentifier('device-1', { salt, purpose: 'device' }));
});

test('B13 reason text stays within schema bound with many long scopes', () => {
  const issuer = createAgentIssuer();
  const scopes = Array.from({ length: 32 }, (_, i) => ('scope' + i).padEnd(64, 'x'));
  const cred = issuer.issue({
    principalId: 'p'.repeat(128), agentId: 'a', scopes,
    expiresAt: new Date(Date.now() + 3600e3).toISOString()
  });
  const agent = agentFromVerification(issuer.verify(cred, { revocations: [], scope: scopes[0], expectedAgentId: 'a' }));
  const a = enforce.assessAccount({ id: 'm', signals: good, agent });
  assert.ok(Math.max(...a.reasons.map(r => r.text.length)) <= 1000);
});

test('B13 explain strips bidi/zero-width spoofing characters', () => {
  const lines = explain({ recommendedAction: 'allow', reasons: [
    { code: 'x', direction: 'risk', text: 'hi\u202Eevil\u200B' }] });
  assert.ok(!lines.join('\n').includes('\u202E'));
  assert.ok(!lines.join('\n').includes('\u200B'));
  const evil = {};
  Object.defineProperty(evil, 'recommendedAction',
    { get() { throw new Error('boom'); } });
  assert.throws(() => explain(evil), TypeError);
});

// --- misc strictness ---
test('unknown event fields are ignored unread (red-team M2 residual)', () => {
  // Same enumeration-DoS bound as validateAccount: unknown event
  // fields are never read, stored, or echoed. Strict typo
  // rejection is available via schemas/event.schema.json
  // (additionalProperties:false) at the integrator boundary.
  const r = validateEvent({ type: 'content.posted', accountId: 'u',
    timestamp: '2026-01-01T00:00:00.000Z', rawEmail: 'a@b.c' });
  assert.equal(r.ok, true);
  assert.equal('rawEmail' in r.value, false);
  // A private-key-shaped field name still errors loudly.
  assert.equal(validateEvent({ type: 'content.posted', accountId: 'u',
    timestamp: '2026-01-01T00:00:00.000Z', privateKey: 'x' }).ok, false);
});

test('unknown account/agent fields are ignored unread (red-team M2)', () => {
  // Detecting unknown fields requires enumerating every key, which
  // costs O(keys) in V8 even with an early stop — a million-key
  // account object was a ~0.4s CPU amplifier. validateAccount now
  // reads known fields only; unknown fields are ignored (never
  // stored/echoed). See tests/audit-m2-sdk-low.test.js.
  const r = validateAccount({ id: 'x', signals: {}, bogus: 1 });
  assert.equal(r.ok, true);
  assert.equal('bogus' in r.value, false);
  const core = validateAccount({ id: 'x', signals: good, agent: { bogus: 1 } });
  assert.equal(core.ok, true);
});

test('prevalenceAdjustedPrecision rejects NaN/out-of-range inputs', () => {
  assert.equal(prevalenceAdjustedPrecision(NaN, 0.1, 0.01), null);
  assert.equal(prevalenceAdjustedPrecision(0.9, 2, 0.01), null);
  assert.equal(prevalenceAdjustedPrecision(0.9, 0.1, -1), null);
  assert.ok(prevalenceAdjustedPrecision(0.9, 0.1, 0.01) > 0);
});

test('eventsToAccounts rejects unknown options', () => {
  assert.throws(() => eventsToAccounts([
    { type: 'account.created', accountId: 'u', timestamp: '2026-01-01T00:00:00.000Z' }
  ], { noww: '2026-01-02' }), VeranthValidationError);
});

// --- Improvements: fuzz invariants, DX, coverage ---
import {
  VERANTH_REASON_CODES, AGENT_REASON_CODES, createFeedbackStore as mkStore
} from '../src/index.js';

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('fuzz: random valid signals always yield bounded finite assessments', () => {
  const rand = mulberry32(20261227);
  const unit = () => Math.round(rand() * 1000) / 1000;
  const accounts = Array.from({ length: 300 }, (_, i) => ({
    id: 'fz-' + i,
    signals: {
      accountAgeDays: Math.floor(rand() * 3000),
      activeDays: Math.floor(rand() * 300),
      cadenceRegularity: unit(), contentSimilarity: unit(),
      sharedHashClusterSize: 1 + Math.floor(rand() * 30),
      networkClustering: unit(),
      verificationLevel: ['none', 'email', 'phone', 'oauth', 'community'][i % 5],
      behaviorEntropy: unit(), syncScore: unit(),
      reportsUpheld: Math.floor(rand() * 5),
      appealsApproved: Math.floor(rand() * 3),
      appealsRejected: Math.floor(rand() * 3),
      dataFreshness: unit(), behaviorChangeScore: unit(),
      scopeViolationScore: unit(), signalConflictScore: unit(),
      goalCoordinationScore: unit(), longWindowCoordination: unit(),
      beneficiaryConcentration: unit(), templateFamilyScore: unit(),
      lifecycleSyncScore: unit()
    },
    hashGroup: 'h' + (i % 7), goalGroup: 'g' + (i % 5)
  }));
  // activeDays may exceed age+1 for young accounts; clamp to valid input
  for (const a of accounts) {
    a.signals.activeDays = Math.min(a.signals.activeDays, a.signals.accountAgeDays + 1);
  }
  const { assessments, summary } = enforce.assessBatchSafe(accounts);
  assert.equal(summary.total, 300);
  assert.equal(summary.allow + summary.challenge + summary.review + summary.block, 300);
  for (const a of assessments) {
    for (const f of ['trustScore', 'riskScore', 'automationRisk',
      'coordinationRisk', 'identityAssurance', 'confidence', 'reviewPriority']) {
      assert.ok(Number.isFinite(a[f]) && a[f] >= 0 && a[f] <= 100, `${f}=${a[f]}`);
    }
    assert.ok(['allow', 'challenge', 'review', 'block'].includes(a.recommendedAction));
    assert.ok(a.reasons.length >= 1);
    for (const r of a.reasons) {
      assert.ok(VERANTH_REASON_CODES.includes(r.code), `unknown reason code ${r.code}`);
      assert.ok(r.strength >= 0 && r.strength <= 1);
      assert.ok(r.text.length <= 1000);
    }
    if (a.recommendedAction === 'block') assert.ok(a.confidence >= 50);
  }
});

test('fuzz: malformed inputs never throw in Safe variants and never allow', () => {
  const rand = mulberry32(42);
  const junk = [null, undefined, 0, 'x', [], {}, { id: 1 }, { id: 'ok' },
    { id: 'ok2', signals: 'no' }, { id: '=cmd', signals: {} },
    { id: 'ok3', signals: { cadenceRegularity: NaN } },
    { id: 'ok4', signals: { cadenceRegularity: 2 } }];
  const inputs = Array.from({ length: 120 },
    () => junk[Math.floor(rand() * junk.length)]);
  const { assessments, summary } = enforce.assessBatchSafe(inputs);
  assert.equal(summary.total, 120);
  for (const a of assessments) {
    if (a.error) assert.equal(a.recommendedAction, 'review');
  }
});

test('determinism and batch/single consistency without groups', () => {
  const input = { id: 'det-1', signals: { ...good, goalCoordinationScore: 0.5 } };
  const a = enforce.assessAccount(input);
  const b = enforce.assessAccount(structuredClone(input));
  assert.deepEqual(a, b);
  const batch = enforce.assessBatch([input, { id: 'det-2', signals: good }]);
  assert.equal(batch.assessments[0].trustScore, a.trustScore);
  assert.equal(batch.assessments[0].recommendedAction, a.recommendedAction);
});

test('monotonicity: more goal+long-window coordination never raises trust', () => {
  let prev = Infinity;
  for (const v of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
    const a = enforce.assessAccount({ id: 'mono', signals: {
      ...good, goalCoordinationScore: v, longWindowCoordination: v,
      beneficiaryConcentration: v, templateFamilyScore: v,
      lifecycleSyncScore: v } });
    assert.ok(a.trustScore <= prev + 0.001, `${v}: ${a.trustScore} > ${prev}`);
    prev = a.trustScore;
  }
});

test('DX: validation and option errors carry plain-language hints', () => {
  try {
    enforce.assessAccount({ id: 'x', signals: { cadenceRegularity: 2 } });
    assert.fail('should throw');
  } catch (e) {
    assert.ok(e instanceof VeranthValidationError);
    assert.match(e.hint, /輸入資料有問題/);
    assert.equal(e.errors[0].code, 'out_of_range');
    assert.match(e.errors[0].message, /0\.\.1 scores/);
  }
  try {
    createVeranthClient({ failmode: 'closed' });
    assert.fail('should throw');
  } catch (e) {
    assert.equal(e.code, 'VERANTH_INVALID_OPTION');
    assert.match(e.hint, /拼字錯誤/);
    assert.match(e.message, /failMode/);
  }
});

test('DX: agent verification reason codes are all in the exported list', () => {
  const issuer = createAgentIssuer();
  const cred = issuer.issue({ principalId: 'p', agentId: 'a', scopes: ['read'],
    expiresAt: new Date(Date.now() + 3600e3).toISOString() });
  const results = [
    issuer.verify(cred, { revocations: [], scope: 'read', expectedAgentId: 'a' }),
    issuer.verify(cred, { revocations: [], scope: 'admin', expectedAgentId: 'a' }),
    issuer.verify(null, { revocations: [], scope: 'read', expectedAgentId: 'a' }),
    issuer.verify({ proofLevel: 'self-declared' }, { revocations: [], scope: 'read', expectedAgentId: 'a' }),
    issuer.verify(cred, { scope: 'read', expectedAgentId: 'a', revocations: [cred.payload.credentialId] })
  ];
  for (const r of results) {
    for (const reason of r.reasons) {
      assert.ok(AGENT_REASON_CODES.includes(reason.code), reason.code);
    }
  }
});

test('coverage: feedback store full, empty summary, CSV BOM/CRLF', () => {
  const store = mkStore({ maxRecords: 1 });
  store.record({ accountId: 'a', recommendedAction: 'allow',
    humanLabel: 'confirmed-legit' });
  assert.throws(() => store.record({ accountId: 'b',
    recommendedAction: 'allow', humanLabel: 'confirmed-legit' }),
    e => e.code === 'VERANTH_FEEDBACK_STORE_FULL');
  const empty = summarizeFeedback([]);
  assert.equal(empty.total, 0);
  assert.equal(empty.observedPrecision, null);
  const events = parseEventsCsv(
    '\uFEFFtype,accountId,timestamp\r\ncontent.posted,u1,2026-01-01T00:00:00.000Z\r\n');
  assert.equal(events.length, 1);
  assert.equal(events[0].accountId, 'u1');
});
