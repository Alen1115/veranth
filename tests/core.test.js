import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createVeranthClient, explain, hashIdentifier, VeranthValidationError,
  createAgentIssuer, agentFromVerification
} from '../src/index.js';
import {
  normalSignals, newUserSignals, farmSignals, slowFarmSignals,
  sharedNetworkSignals, aiAssistedSignals, agentSignals, compromisedSignals, farmBatch
} from './fixtures.js';

const shadow = createVeranthClient();
const enforce = createVeranthClient({ mode: 'enforce' });

test('normal user is allowed with reasons', () => {
  const a = shadow.assessAccount({ id: 'u1', signals: normalSignals });
  assert.equal(a.recommendedAction, 'allow');
  assert.ok(a.reasons.length > 0);
  assert.ok(explain(a).join('\n').includes('allow'));
});

test('new legitimate user is not blocked', () => {
  const a = enforce.assessAccount({ id: 'u2', signals: newUserSignals });
  assert.notEqual(a.effectiveAction, 'block');
  assert.notEqual(a.effectiveAction, 'review');
});

test('shadow mode records recommendation but enforces nothing', () => {
  const a = shadow.assessAccount({ id: 'f1', signals: farmSignals,
    hashGroup: 'h', contentGroup: 'c', syncGroup: 's', goalGroup: 'g', longWindowGroup: 'l' });
  assert.equal(a.shadow, true);
  assert.equal(a.effectiveAction, 'allow');
  assert.notEqual(a.recommendedAction, 'allow');
});

test('enforce mode applies the recommendation', () => {
  const batch = enforce.assessBatch(farmBatch(8));
  assert.ok(batch.summary.block + batch.summary.review > 0);
  for (const a of batch.assessments) assert.equal(a.effectiveAction, a.recommendedAction);
});

test('farm batch forms one cluster and one batch review unit', () => {
  const batch = shadow.assessBatch(farmBatch(12));
  assert.equal(batch.clusters.length, 1);
  assert.equal(batch.clusters[0].size, 12);
  assert.ok(batch.clusters[0].evidence.length >= 3);
  assert.equal(batch.summary.batchReviewUnits, 1);
  assert.equal(batch.reviewQueue[0].unitType, 'cluster');
});

test('slow / human-operated farm is flagged via cumulative evidence', () => {
  const batch = shadow.assessBatch(farmBatch(10, slowFarmSignals, 'slow'));
  const flagged = batch.assessments.filter(a => a.recommendedAction !== 'allow');
  assert.ok(flagged.length >= 8, `flagged ${flagged.length}/10`);
  assert.ok(batch.assessments.some(a =>
    a.reasons.some(r => r.code.startsWith('cumulative'))));
});

test('shared-network real users are not blocked en masse', () => {
  const dorm = [1, 2, 3].map(i => ({
    id: `dorm-${i}`, hashGroup: 'h_dorm-exit', signals: { ...sharedNetworkSignals }
  }));
  const batch = enforce.assessBatch([...farmBatch(10), ...dorm]);
  for (const a of batch.assessments.filter(x => x.accountId.startsWith('dorm-'))) {
    assert.notEqual(a.effectiveAction, 'block', a.accountId);
    assert.notEqual(a.effectiveAction, 'review', a.accountId);
  }
});

test('AI-assisted real user is not treated as farm for automation alone', () => {
  const a = enforce.assessAccount({ id: 'ai-real', signals: aiAssistedSignals });
  assert.equal(a.effectiveAction, 'allow');
});

test('authorized in-scope agent is allowed despite automation', () => {
  // Verified status only comes from real credential verification (H1);
  // a self-filled proofLevel no longer counts (see audit-regression tests).
  const issuer = createAgentIssuer();
  const credential = issuer.issue({
    principalId: 'p1', agentId: 'agent-1', scopes: ['reply'],
    expiresAt: new Date(Date.now() + 90 * 86400000).toISOString()
  });
  const a = enforce.assessAccount({
    id: 'agent-1', declaredType: 'agent',
    agent: agentFromVerification(issuer.verify(credential, { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' })),
    signals: agentSignals
  });
  assert.equal(a.agentAuthorization, 'verified');
  assert.equal(a.effectiveAction, 'allow');
});

test('out-of-scope agent behavior is flagged', () => {
  const issuer = createAgentIssuer();
  const credential = issuer.issue({
    principalId: 'p1', agentId: 'agent-2', scopes: ['reply'],
    expiresAt: new Date(Date.now() + 90 * 86400000).toISOString()
  });
  const a = shadow.assessAccount({
    id: 'agent-2', declaredType: 'agent',
    agent: agentFromVerification(issuer.verify(credential, { revocations: [], scope: 'transfer-funds', expectedAgentId: 'agent-2' })),
    signals: { ...agentSignals, scopeViolationScore: 0.9 }
  });
  assert.equal(a.agentAuthorization, 'out-of-scope');
  assert.notEqual(a.recommendedAction, 'allow');
});

test('declared-only / expired / revoked agents get no protection', () => {
  for (const agent of [
    { principalId: 'p1', scopes: ['reply'], proofLevel: 'self-declared', expiresInDays: 90 },
    { principalId: 'p1', scopes: ['reply'], proofLevel: 'signed', expiresInDays: -1 },
    { principalId: 'p1', scopes: ['reply'], proofLevel: 'signed', expiresInDays: 90, revoked: true }
  ]) {
    const a = shadow.assessAccount({
      id: 'agent-x', declaredType: 'agent', agent, signals: agentSignals
    });
    assert.notEqual(a.agentAuthorization, 'verified');
    assert.notEqual(a.recommendedAction, 'allow');
  }
});

test('compromised old account is flagged, age does not whitewash', () => {
  const a = shadow.assessAccount({ id: 'old-1', signals: compromisedSignals });
  assert.notEqual(a.recommendedAction, 'allow');
  assert.ok(a.reasons.some(r => r.code === 'behavior-change'));
});

test('shared-network resident is allowed despite conflict noise; mimicry is not', () => {
  const resident = {
    accountAgeDays: 1722, activeDays: 254, cadenceRegularity: 0.496,
    contentSimilarity: 0.455, sharedHashClusterSize: 10, networkClustering: 0.503,
    verificationLevel: 'email', behaviorEntropy: 0.486, syncScore: 0.598,
    reportsUpheld: 0, dataFreshness: 0.532, behaviorChangeScore: 0.175,
    scopeViolationScore: 0, signalConflictScore: 0.944,
    goalCoordinationScore: 0.42, longWindowCoordination: 0.523
  };
  const a = enforce.assessAccount({ id: 'resident-1', signals: resident });
  assert.equal(a.residentShared, true);
  assert.equal(a.recommendedAction, 'allow');
  // Same resident shape plus strong beneficiary/template evidence:
  // autoclear must not apply (anti-mimicry).
  const mimic = enforce.assessAccount({ id: 'resident-2', signals: {
    ...resident, goalCoordinationScore: 0.5, longWindowCoordination: 0.55,
    beneficiaryConcentration: 0.85, templateFamilyScore: 0.7, lifecycleSyncScore: 0.7
  } });
  assert.equal(mimic.residentShared, false);
});

test('sparse but clean new user is allowed; empty or unverified-new is challenged', () => {
  const sparse = {
    accountAgeDays: 5, verificationLevel: 'email', cadenceRegularity: 0.45,
    contentSimilarity: 0.35, goalCoordinationScore: 0.05,
    longWindowCoordination: 0.05, signalConflictScore: 0.6
  };
  const a = enforce.assessAccount({ id: 'sparse-1', signals: sparse });
  assert.equal(a.sparseClean, true);
  assert.equal(a.recommendedAction, 'allow');
  const empty = enforce.assessAccount({ id: 'sparse-2', signals: {} });
  assert.equal(empty.recommendedAction, 'challenge');
  const unverified = enforce.assessAccount({ id: 'sparse-3', signals: {
    ...sparse, accountAgeDays: 0, verificationLevel: 'none' } });
  assert.equal(unverified.sparseClean, false);
  assert.equal(unverified.recommendedAction, 'challenge');
});

test('verified agent with low scope violation plus behavior anomaly is challenged', () => {
  const issuer = createAgentIssuer();
  const mk = (id, signals) => enforce.assessAccount({
    id, declaredType: 'agent',
    agent: agentFromVerification(issuer.verify(issuer.issue({
      principalId: 'p1', agentId: id, scopes: ['reply'],
      expiresAt: new Date(Date.now() + 90 * 86400000).toISOString()
    }), { revocations: [], scope: 'reply', expectedAgentId: id })),
    signals
  });
  const anomalous = mk('agent-anom', { ...agentSignals, scopeViolationScore: 0.35,
    behaviorChangeScore: 0.5, signalConflictScore: 0.6 });
  assert.equal(anomalous.agentAuthorization, 'verified');
  assert.equal(anomalous.recommendedAction, 'challenge');
  const clean = mk('agent-clean', { ...agentSignals, scopeViolationScore: 0.35,
    behaviorChangeScore: 0.05, signalConflictScore: 0.1 });
  assert.equal(clean.recommendedAction, 'allow');
});

test('established account with sudden behavior change goes to recovery review', () => {
  const old = enforce.assessAccount({ id: 'old-2', signals: {
    accountAgeDays: 2000, activeDays: 900, cadenceRegularity: 0.65,
    contentSimilarity: 0.5, sharedHashClusterSize: 3, networkClustering: 0.35,
    verificationLevel: 'oauth', behaviorEntropy: 0.35, syncScore: 0.45,
    reportsUpheld: 1, dataFreshness: 0.85, behaviorChangeScore: 0.7,
    signalConflictScore: 0.5, goalCoordinationScore: 0.08,
    longWindowCoordination: 0.1, scopeViolationScore: 0.2 } });
  assert.equal(old.takeoverRecovery, true);
  assert.equal(old.recommendedAction, 'review');
  // Same behavior change on a young, unverified account: challenge only,
  // behavior change alone does not consume human review.
  const young = enforce.assessAccount({ id: 'young-1', signals: {
    accountAgeDays: 30, activeDays: 20, cadenceRegularity: 0.5,
    contentSimilarity: 0.4, sharedHashClusterSize: 1, networkClustering: 0.3,
    verificationLevel: 'none', behaviorEntropy: 0.5, syncScore: 0.3,
    reportsUpheld: 0, dataFreshness: 0.9, behaviorChangeScore: 0.7,
    signalConflictScore: 0.3, goalCoordinationScore: 0.05,
    longWindowCoordination: 0.05, scopeViolationScore: 0 } });
  assert.equal(young.takeoverRecovery, false);
  assert.equal(young.recommendedAction, 'challenge');
  // Moderate change (0.40-0.55) on an established account: soft
  // challenge (re-verify identity), never review/block. Audit 2027:
  // uncorroborated bc .45 is also a soft challenge — requiring
  // corroboration was the stolen-account evasion path.
  const moderateBase = {
    accountAgeDays: 2000, activeDays: 900, cadenceRegularity: 0.4,
    contentSimilarity: 0.3, sharedHashClusterSize: 1, networkClustering: 0.2,
    verificationLevel: 'oauth', behaviorEntropy: 0.7, syncScore: 0.2,
    reportsUpheld: 0, dataFreshness: 0.95, behaviorChangeScore: 0.45,
    goalCoordinationScore: 0.05, longWindowCoordination: 0.05,
    scopeViolationScore: 0, signalConflictScore: 0.1 };
  const moderateClean = enforce.assessAccount(
    { id: 'old-3', signals: moderateBase });
  assert.equal(moderateClean.takeoverSuspect, true);
  assert.equal(moderateClean.recommendedAction, 'challenge');
  const moderateCorr = enforce.assessAccount({ id: 'old-4', signals: {
    ...moderateBase, scopeViolationScore: 0.2, signalConflictScore: 0.5 } });
  assert.equal(moderateCorr.takeoverSuspect, true);
  assert.equal(moderateCorr.takeoverRecovery, false);
  assert.equal(moderateCorr.recommendedAction, 'challenge');
  assert.ok(moderateCorr.reasons.some(
    r => r.code === 'takeover-suspect-challenge'));
});

test('low confidence never blocks; single signal never blocks', () => {
  const sparse = shadow.assessAccount({
    id: 'sparse', signals: { cadenceRegularity: 0.99, dataCompleteness: 0.1,
      signalConflictScore: 0.9, dataFreshness: 0.3 }
  });
  assert.notEqual(sparse.recommendedAction, 'block');
  const single = shadow.assessAccount({
    id: 'single', signals: { ...normalSignals, sharedHashClusterSize: 50 }
  });
  assert.notEqual(single.recommendedAction, 'block');
});

test('invalid input throws with clear errors; safe variant applies failMode', () => {
  assert.throws(
    () => shadow.assessAccount({ id: 'bad', signals: { cadenceRegularity: 7 } }),
    err => err instanceof VeranthValidationError &&
      err.errors.some(e => e.path.includes('cadenceRegularity')));
  assert.throws(() => shadow.assessAccount({ signals: {} }), VeranthValidationError);
  assert.throws(() => shadow.assessBatch([
    { id: 'dup', signals: normalSignals }, { id: 'dup', signals: normalSignals }
  ]), VeranthValidationError);

  const open = createVeranthClient({ mode: 'enforce', failMode: 'open' })
    .assessAccountSafe({ id: 'bad', signals: { cadenceRegularity: 7 } });
  assert.equal(open.effectiveAction, 'review'); // validation errors never fail-open
  assert.ok(open.error);

  const closed = createVeranthClient({ mode: 'enforce', failMode: 'closed' })
    .assessAccountSafe({ id: 'bad', signals: { cadenceRegularity: 7 } });
  assert.equal(closed.effectiveAction, 'review'); // never block on failure
});

test('policy presets are accepted and deterministic', () => {
  for (const policy of ['conservative', 'balanced', 'high-recall']) {
    const client = createVeranthClient({ policy });
    const first = client.assessBatch(farmBatch(6));
    const second = client.assessBatch(farmBatch(6));
    assert.deepEqual(
      first.assessments.map(a => [a.trustScore, a.recommendedAction]),
      second.assessments.map(a => [a.trustScore, a.recommendedAction]));
  }
  assert.throws(() => createVeranthClient({ policy: 'nope' }), TypeError);
  assert.throws(() => createVeranthClient({ mode: 'nope' }), TypeError);
});

test('hashIdentifier is salted, stable, and rejects weak salt', () => {
  const salt = 'test-salt-at-least-16-chars';
  assert.equal(hashIdentifier('203.0.113.10', { salt }),
               hashIdentifier('203.0.113.10', { salt }));
  assert.notEqual(hashIdentifier('203.0.113.10', { salt }),
                  hashIdentifier('203.0.113.11', { salt }));
  assert.ok(!hashIdentifier('203.0.113.10', { salt }).includes('203'));
  assert.throws(() => hashIdentifier('x', { salt: 'short' }), TypeError);
});
