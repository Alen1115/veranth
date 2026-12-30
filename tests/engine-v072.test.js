// v0.7.1 second-audit regression tests (part C: engine/parsers/
// schemas/feedback). Each test names the bug it pins down.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createVeranthClient, createAgentIssuer, agentFromVerification,
  validateAccount, validateEvent, validateFeedbackRecord,
  aggregateEvents, parseEventsCsv, parseEventsJson, summarizeFeedback,
  feedbackToEvents, createFeedbackStore, verifyAgentAuthorization,
  VeranthValidationError, POLICY_NAMES, SIGNAL_FIELDS, UNIT_FIELDS,
  COUNT_FIELDS, EVENT_TYPES, ACTION_LABEL, FEEDBACK_SOURCES,
  HUMAN_LABELS, APPEAL_OUTCOMES
} from '../src/index.js';
import {
  assessBatchSafeCore, VERIFICATION_SCORE, VERIFICATION_LABEL,
  AGENT_STATUS_LABEL, EDGE_TYPES, DEFAULT_THRESHOLDS, POLICY_PRESETS,
  CORE_SIGNAL_FIELDS, ADVANCED_SIGNAL_FIELDS
} from '../src/engine.js';
import { EVENT_CSV_COLUMNS } from '../src/signals.js';
import { GROUP_FIELDS } from '../src/validate.js';

const schema = name => JSON.parse(readFileSync(
  new URL(`../schemas/${name}.schema.json`, import.meta.url), 'utf8'));

// Minimal JSON-Schema check covering the keywords our schemas use
// (type/additionalProperties/required/properties/enum/pattern/length
// and numeric bounds/items/$ref to account-signals), enough to prove
// normalized output conforms to the schema we ship.
function checkSchema(value, sch, path = '$') {
  const errors = [];
  if (sch.$ref) {
    assert.equal(sch.$ref, 'urn:veranth:schema:account-signals');
    return checkSchema(value, schema('account-signals'), path);
  }
  if (sch.anyOf) {
    if (!sch.anyOf.some(sub => checkSchema(value, sub, path).length === 0)) {
      errors.push(`${path}: no anyOf branch matched`);
    }
    return errors;
  }
  if (sch.enum && !sch.enum.includes(value)) {
    errors.push(`${path}: ${JSON.stringify(value)} not in enum`);
  }
  if (sch.const !== undefined && value !== sch.const) {
    errors.push(`${path}: not const ${sch.const}`);
  }
  const types = sch.type ? [].concat(sch.type) : null;
  if (types) {
    const actual = value === null ? 'null'
      : Array.isArray(value) ? 'array'
      : Number.isInteger(value) ? 'integer' : typeof value;
    const ok = types.some(t => t === actual ||
      (t === 'number' && actual === 'integer'));
    if (!ok) { errors.push(`${path}: type ${actual} not in ${types}`); return errors; }
  }
  if (typeof value === 'string') {
    if (sch.minLength !== undefined && value.length < sch.minLength) {
      errors.push(`${path}: shorter than minLength`);
    }
    if (sch.maxLength !== undefined && value.length > sch.maxLength) {
      errors.push(`${path}: longer than maxLength`);
    }
    if (sch.pattern && !new RegExp(sch.pattern).test(value)) {
      errors.push(`${path}: pattern mismatch`);
    }
  }
  if (typeof value === 'number') {
    if (sch.minimum !== undefined && value < sch.minimum) errors.push(`${path}: below minimum`);
    if (sch.maximum !== undefined && value > sch.maximum) errors.push(`${path}: above maximum`);
  }
  if (Array.isArray(value)) {
    if (sch.maxItems !== undefined && value.length > sch.maxItems) errors.push(`${path}: too many items`);
    if (sch.minItems !== undefined && value.length < sch.minItems) errors.push(`${path}: too few items`);
    if (sch.uniqueItems && new Set(value.map(v => JSON.stringify(v))).size !== value.length) {
      errors.push(`${path}: items not unique`);
    }
    if (sch.items) value.forEach((v, i) => errors.push(...checkSchema(v, sch.items, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of sch.required ?? []) {
      if (!(key in value)) errors.push(`${path}: missing required ${key}`);
    }
    if (sch.maxProperties !== undefined &&
        Object.keys(value).length > sch.maxProperties) {
      errors.push(`${path}: too many properties`);
    }
    for (const [key, v] of Object.entries(value)) {
      const sub = sch.properties?.[key];
      if (!sub) {
        if (sch.additionalProperties === false) {
          errors.push(`${path}: additional property ${key}`);
        }
      } else {
        errors.push(...checkSchema(v, sub, `${path}.${key}`));
      }
    }
  }
  return errors;
}

// --- 16: CSV parser fully validates events ---
test('16 CSV rejects formula-leading metadata (=,+,-,@,|,%, tab-prefixed)', () => {
  for (const bad of ['=cmd', '+cmd', '-cmd', '@cmd', '|cmd', '%cmd', '"\t=cmd"']) {
    assert.throws(() => parseEventsCsv(
      'type,accountId,timestamp,templateId\n' +
      `content.posted,u1,2026-01-01T00:00:00Z,${bad}`),
      VeranthValidationError, bad);
  }
});

test('16 CSV rejects control chars, fake dates, bad verificationLevel', () => {
  assert.throws(() => parseEventsCsv(
    'type,accountId,timestamp,templateId\n' +
    'content.posted,u1,2026-01-01T00:00:00Z,"ab"'), VeranthValidationError);
  for (const ts of ['2026-02-31T00:00:00Z', '2026-02-31', '2023-02-29T00:00:00Z',
      '2026-13-01T00:00:00Z', '2026-01-01T24:00:00Z', 'Jan 1 2026']) {
    assert.throws(() => parseEventsCsv(
      `type,accountId,timestamp\ncontent.posted,u1,${ts}`),
      VeranthValidationError, ts);
  }
  assert.throws(() => parseEventsCsv(
    'type,accountId,timestamp,verificationLevel\n' +
    'content.posted,u1,2026-01-01T00:00:00Z,super'), VeranthValidationError);
  // A real leap day still parses, normalized to canonical ISO.
  const [ev] = parseEventsCsv(
    'type,accountId,timestamp\ncontent.posted,u1,2024-02-29T00:00:00Z');
  assert.equal(ev.timestamp, '2024-02-29T00:00:00.000Z');
});

// --- 16: JSON parser allowlist + type validation ---
test('16 JSON drops unknown metadata incl rawIp, validates known types', () => {
  const [ev] = parseEventsJson(JSON.stringify([{
    type: 'content.posted', accountId: 'u1',
    timestamp: '2026-01-01T00:00:00Z',
    metadata: { rawIp: '1.2.3.4', rawEmail: 'a@b.c', templateId: 't1' }
  }]));
  assert.deepEqual(ev.metadata, { templateId: 't1' });
  for (const metadata of [{ inScope: 'yes' }, { templateId: 42 },
      { verificationLevel: 'super' }, { templateId: '=cmd' }]) {
    assert.throws(() => parseEventsJson(JSON.stringify([{
      type: 'content.posted', accountId: 'u1',
      timestamp: '2026-01-01T00:00:00Z', metadata
    }])), VeranthValidationError, JSON.stringify(metadata));
  }
  assert.throws(() => parseEventsJson(JSON.stringify([{
    type: 'content.posted', accountId: 'u1',
    timestamp: '2026-02-31T00:00:00Z', metadata: {}
  }])), VeranthValidationError);
});

test('LOW duplicate JSON keys are rejected (top, nested, escaped)', () => {
  for (const text of [
    '[{"type":"content.posted","accountId":"a","accountId":"b","timestamp":"2026-01-01T00:00:00Z"}]',
    '[{"type":"content.posted","accountId":"a","timestamp":"2026-01-01T00:00:00Z","metadata":{"templateId":"x","templateId":"y"}}]',
    '[{"type":"content.posted","accountId":"a","account\\u0049d":"b","timestamp":"2026-01-01T00:00:00Z"}]'
  ]) {
    assert.throws(() => parseEventsJson(text), VeranthValidationError, text);
  }
  // Braces/commas inside string values are not keys.
  const [ev] = parseEventsJson(
    '[{"type":"content.posted","accountId":"a","timestamp":"2026-01-01T00:00:00Z","metadata":{"templateId":"x,{y}"}}]');
  assert.equal(ev.metadata.templateId, 'x,{y}');
  // Excessive nesting is rejected, not a stack overflow.
  assert.throws(() => parseEventsJson('['.repeat(500) + ']'.repeat(500)),
    VeranthValidationError);
});

// --- 17: schema / output alignment ---
test('17 normalized account conforms to account.schema.json (requestedScope)', () => {
  const plain = validateAccount({ id: 'u1', signals: { accountAgeDays: 10 } });
  assert.equal(plain.ok, true);
  assert.equal(plain.value.requestedScope, null);
  assert.deepEqual(checkSchema(plain.value, schema('account')), []);

  const issuer = createAgentIssuer();
  const cred = issuer.issue({
    principalId: 'p1', agentId: 'agent-1', scopes: ['reply'],
    expiresAt: new Date(Date.now() + 86400000).toISOString()
  });
  const agent = agentFromVerification(
    issuer.verify(cred, { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' }));
  const withAgent = validateAccount({
    id: 'agent-1', declaredType: 'agent', agent, signals: {}
  });
  assert.equal(withAgent.ok, true, JSON.stringify(withAgent.errors));
  assert.equal(withAgent.value.requestedScope, 'reply');
  assert.deepEqual(checkSchema(withAgent.value, schema('account')), []);
  // And the normalized shape re-validates (round-trip).
  assert.equal(validateAccount(withAgent.value).ok, true);
});

test('17 feedback id:null round-trips through validate/summarize/store', () => {
  const rec = { accountId: 'u1', recommendedAction: 'review',
    humanLabel: 'confirmed-legit' };
  const normalized = validateFeedbackRecord(rec).value;
  assert.equal(normalized.id, null);
  assert.deepEqual(checkSchema(normalized, schema('feedback')), []);
  assert.equal(validateFeedbackRecord(normalized).ok, true);
  assert.equal(summarizeFeedback([normalized]).total, 1);
  assert.equal(summarizeFeedback([{ ...rec, id: null }]).total, 1);
  const store = createFeedbackStore();
  const stored = store.record(normalized);
  assert.equal(typeof stored.id, 'string');
  assert.equal(store.summarize().total, 1);
  assert.deepEqual(feedbackToEvents([{
    ...normalized, appealOutcome: 'approved',
    decidedAt: '2026-01-01T00:00:00.000Z'
  }]).length, 1);
});

test('17 summarizeFeedback tolerates partial records with null optionals', () => {
  const summary = summarizeFeedback([
    { id: null, accountId: 'u1', recommendedAction: 'review',
      humanLabel: 'confirmed-legit', clusterId: null, decidedAt: null,
      source: null, appealOutcome: null },
    { accountId: 'u2', recommendedAction: 'allow',
      humanLabel: 'confirmed-abuse' }
  ]);
  assert.equal(summary.total, 2);
  assert.equal(summary.fp, 1);
  assert.equal(summary.fn, 1);
});

// --- LOW: assessBatchSafe summary / Proxy ---
test('LOW assessBatchSafe summary counts never negative; Proxy safe-fails', () => {
  const client = createVeranthClient({ mode: 'enforce' });
  for (const input of [null, undefined, 'nope', new Array(100001)]) {
    const r = client.assessBatchSafe(input);
    assert.ok(r.summary.assessedCount >= 0, JSON.stringify(r.summary));
    assert.ok(r.summary.total >= 0 && r.summary.errorCount >= 1);
  }
  const proxy = new Proxy([{ id: 'u1', signals: {} }], {
    get(t, prop, recv) {
      if (prop === 'length') throw new Error('boom');
      return Reflect.get(t, prop, recv);
    }
  });
  const r = client.assessBatchSafe(proxy); // must not throw
  assert.equal(r.assessments.length, 0);
  assert.equal(r.errors.length, 1);
  assert.ok(r.summary.assessedCount >= 0);
  // Engine core variant also safe-fails on a length-throwing Proxy.
  const core = assessBatchSafeCore(proxy);
  assert.equal(core.assessments[0].recommendedAction, 'review');
  assert.equal(core.summary.review, 1);
  // assessBatch (throwing variant) raises a validation error, not boom.
  assert.throws(() => client.assessBatch(proxy), VeranthValidationError);
});

test('19 huge batches are rejected by cheap length guard', () => {
  const client = createVeranthClient();
  const r = client.assessBatchSafe(new Array(100001));
  assert.equal(r.assessments.length, 0);
  assert.equal(r.errors.length, 1);
  assert.throws(() => client.assessBatch(new Array(1001)),
    VeranthValidationError);
  assert.throws(() => assessBatchSafeCore(new Array(10001)), RangeError);
});

// --- LOW: feedback auto-ID collision-proof ---
test('LOW feedback auto-IDs never collide with caller ids or after clear', () => {
  const store = createFeedbackStore();
  const rec = id => ({ ...(id ? { id } : {}), accountId: 'u1',
    recommendedAction: 'review', humanLabel: 'confirmed-legit' });
  store.record(rec('fb-1'));
  const auto1 = store.record(rec()); // used to throw duplicate fb-1
  assert.notEqual(auto1.id, 'fb-1');
  store.clear();
  const auto2 = store.record(rec());
  assert.notEqual(auto2.id, auto1.id);
  const ids = new Set([auto1.id, auto2.id]);
  for (let i = 0; i < 50; i++) ids.add(store.record(rec()).id);
  assert.equal(ids.size, 52);
});

// --- LOW: cluster ID stable regardless of input order ---
test('LOW cluster ids and member order are input-order independent', () => {
  const client = createVeranthClient({ mode: 'enforce' });
  const mk = (prefix, g) => [1, 2, 3, 4].map(i => ({
    id: prefix + i, hashGroup: g, contentGroup: g + 'c',
    syncGroup: g + 's', goalGroup: g + 'g',
    signals: { accountAgeDays: 1, activeDays: 1, cadenceRegularity: 0.95,
      contentSimilarity: 0.95, sharedHashClusterSize: 10,
      networkClustering: 0.9, verificationLevel: 'none',
      behaviorEntropy: 0.1, syncScore: 0.95, goalCoordinationScore: 0.9,
      longWindowCoordination: 0.9, dataFreshness: 1 }
  }));
  const ab = client.assessBatch([...mk('a', 'ga'), ...mk('b', 'gb')]);
  const ba = client.assessBatch([...mk('b', 'gb'), ...mk('a', 'ga')]);
  const byMembers = r => Object.fromEntries(
    r.clusters.map(c => [c.memberIds.join(','), c.id]));
  assert.deepEqual(byMembers(ab), byMembers(ba));
  for (const c of ab.clusters) {
    assert.deepEqual(c.memberIds, [...c.memberIds].sort());
    assert.match(c.id, /^cluster-[0-9a-f]{32}$/);
  }
  const idOf = (r, accountId) =>
    r.assessments.find(a => a.accountId === accountId).clusterId;
  assert.equal(idOf(ab, 'a1'), idOf(ba, 'a1'));
});

// --- LOW: frozen public constants ---
test('LOW exported public constants are frozen', () => {
  for (const c of [POLICY_NAMES, SIGNAL_FIELDS, UNIT_FIELDS, COUNT_FIELDS,
      EVENT_TYPES, ACTION_LABEL, FEEDBACK_SOURCES, HUMAN_LABELS,
      APPEAL_OUTCOMES, EVENT_CSV_COLUMNS, GROUP_FIELDS,
      VERIFICATION_SCORE, VERIFICATION_LABEL, AGENT_STATUS_LABEL,
      EDGE_TYPES, DEFAULT_THRESHOLDS, POLICY_PRESETS,
      CORE_SIGNAL_FIELDS, ADVANCED_SIGNAL_FIELDS]) {
    assert.ok(Object.isFrozen(c), 'constant must be frozen');
  }
  assert.ok(Object.isFrozen(EDGE_TYPES[0]));
  assert.ok(Object.isFrozen(POLICY_PRESETS.balanced));
  assert.ok(Object.isFrozen(POLICY_PRESETS.balanced.thresholds));
});

// --- LOW: nested private-key detection ---
test('LOW nested privateKey fields are rejected, never echoed', () => {
  // Red-team M2: validateAccount reads known fields only, so secret
  // material buried inside an unknown nested object is never read,
  // stored, or echoed (deep-scanning unknown objects was the
  // million-key enumeration DoS). A private-key-shaped field at the
  // top level of account/signals/agent/groups still errors loudly
  // (see tests/audit-m2-sdk-low.test.js).
  const buried = validateAccount({ id: 'u1', signals: {},
    extra: { deep: { deeper: { privateKey: 'SECRET' } } } });
  assert.equal(buried.ok, true);
  assert.ok(!JSON.stringify(buried).includes('SECRET'));
  const buriedAgent = validateAccount({ id: 'u1', signals: {},
    agent: { principalId: 'p', scopes: ['post'],
      nested: { private_key: 'SECRET' } } });
  assert.equal(buriedAgent.ok, true);
  assert.ok(!JSON.stringify(buriedAgent).includes('SECRET'));
  assert.equal(validateAccount({ id: 'u1', signals: {},
    privateKey: 'SECRET' }).ok, false);
  // M2 residual: event/metadata, feedback records, and declared
  // credential payloads follow the same known-fields-only bound —
  // secret material buried in an unknown nested object is never
  // read, stored, or echoed; a private-key-shaped field at the
  // top level still errors loudly.
  const ev = validateEvent({ type: 'content.posted', accountId: 'u1',
    timestamp: '2026-01-01T00:00:00Z',
    metadata: { x: { deep: { privateKey: 'SECRET' } } } });
  assert.equal(ev.ok, true);
  assert.ok(!JSON.stringify(ev).includes('SECRET'));
  assert.equal(validateEvent({ type: 'content.posted', accountId: 'u1',
    timestamp: '2026-01-01T00:00:00Z',
    metadata: { privateKey: 'SECRET' } }).ok, false);
  const fb = validateFeedbackRecord({ accountId: 'u1',
    recommendedAction: 'review', humanLabel: 'confirmed-legit',
    note: { privateKey: 'SECRET' } });
  assert.equal(fb.ok, true);
  assert.ok(!JSON.stringify(fb).includes('SECRET'));
  assert.equal(validateFeedbackRecord({ accountId: 'u1',
    recommendedAction: 'review', humanLabel: 'confirmed-legit',
    privateKey: 'SECRET' }).ok, false);
  const declared = verifyAgentAuthorization(
    { proofLevel: 'self-declared',
      payload: { agentId: 'a1', nested: { privateKey: 'SECRET' } } },
    { revocations: [], scope: 'post', expectedAgentId: 'a1' });
  assert.equal(declared.status, 'declared');
  assert.ok(!JSON.stringify(declared).includes('SECRET'));
  assert.equal(verifyAgentAuthorization(
    { proofLevel: 'self-declared',
      payload: { agentId: 'a1', privateKey: 'SECRET' } },
    { revocations: [], scope: 'post', expectedAgentId: 'a1' }).status, 'invalid');
  const issuer = createAgentIssuer();
  assert.throws(() => issuer.issue({
    principalId: 'p', agentId: 'a1', scopes: ['post'],
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    extra: { privateKey: 'SECRET' }
  }), TypeError);
});

// --- strict dates on adjacent paths ---
test('fake calendar dates rejected on now/decidedAt/expiresAt paths', () => {
  assert.throws(() => aggregateEvents(
    [{ type: 'account.created', accountId: 'u1',
       timestamp: '2026-01-01T00:00:00Z' }],
    { now: '2026-02-31T00:00:00Z' }), VeranthValidationError);
  assert.equal(validateFeedbackRecord({ accountId: 'u1',
    recommendedAction: 'review', humanLabel: 'confirmed-legit',
    decidedAt: '2026-02-31T00:00:00Z' }).ok, false);
  assert.equal(validateAccount({ id: 'u1', signals: {},
    agent: { principalId: 'p', scopes: ['post'],
      expiresAt: '2026-02-31T00:00:00Z' } }).ok, false);
});
