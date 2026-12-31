// Known-rules attacker scenarios (IMPROVEMENTS #20).
//
// Open source means the thresholds are public: a farm operator can read
// the engine and tune signals to sit just below every line. These tests
// measure that floor honestly instead of assuming secrecy:
// - evasion tricks that must NOT work (empty signals, forged
//   completeness, appeal washing, aged identity, dorm mimicry, agent
//   claim forgery, omitting advanced signals);
// - the measured evasion boundary (moderate coordination diluted to
//   ~0.38 in a grouped batch currently passes; ~0.40 is challenged via
//   joint-coordination evidence; cells of <=3 accounts at ~0.45 also
//   pass, cells of >=4 are challenged). That boundary is asserted
//   as-is so a future regression — or
//   an improvement — is visible, and so nobody markets past it.
// Invariant throughout: evasion pressure never turns into blocking
// low-confidence accounts; the failure mode is challenge/review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVeranthClient } from '../src/index.js';

const client = createVeranthClient({ mode: 'enforce' });
const FULL = {
  accountAgeDays: 400, activeDays: 200, verificationLevel: 'phone',
  dataFreshness: 0.95, reportsUpheld: 0, appealsApproved: 0,
  appealsRejected: 0, behaviorChangeScore: 0.05, scopeViolationScore: 0,
  signalConflictScore: 0.1, beneficiaryConcentration: 0.5,
  templateFamilyScore: 0.5, lifecycleSyncScore: 0.5
};
const GROUPS = { hashGroup: 'h', contentGroup: 'c', syncGroup: 's',
  goalGroup: 'g', longWindowGroup: 'l' };

function batch(signals, n = 12, groups = true) {
  return client.assessBatch(Array.from({ length: n }, (_, i) => ({
    id: `atk-${i}`, signals: { ...signals }, ...(groups ? GROUPS : {})
  })));
}
const flagged = r => r.assessments.filter(a => a.recommendedAction !== 'allow').length;

test('just below every reason threshold still flags as a batch', () => {
  // cadence/content/sync/network/goal/longWindow each tuned under the
  // individual reason lines; cumulative + cluster evidence must catch it.
  const r = batch({ ...FULL, cadenceRegularity: 0.74, contentSimilarity: 0.69,
    sharedHashClusterSize: 3, networkClustering: 0.64, behaviorEntropy: 0.31,
    syncScore: 0.69, goalCoordinationScore: 0.54, longWindowCoordination: 0.59 });
  assert.equal(flagged(r), 12);
  assert.equal(r.summary.block, 0); // flagged softly, not hard-blocked
});

test('empty-signal farm: challenge for all, allow for none, block for none', () => {
  const r = batch({}, 12, false);
  assert.equal(r.summary.challenge, 12);
  assert.equal(r.summary.allow, 0);
  assert.equal(r.summary.block, 0);
});

test('forged completeness and omitted advanced signals do not help', () => {
  const forged = client.assessAccount({
    id: 'forged', signals: { dataCompleteness: 1, accountAgeDays: 900 }
  });
  assert.ok(forged.dataCompleteness < 0.25);
  assert.equal(forged.recommendedAction, 'challenge');
  // Core-only farm (goal/longWindow/beneficiary/template/lifecycle omitted)
  const r = batch({
    accountAgeDays: 5, activeDays: 5, cadenceRegularity: 0.9,
    contentSimilarity: 0.9, sharedHashClusterSize: 12,
    networkClustering: 0.85, verificationLevel: 'none',
    behaviorEntropy: 0.15, syncScore: 0.9, reportsUpheld: 0,
    dataFreshness: 0.95
  });
  assert.equal(flagged(r), 12);
});

test('appeal washing cannot erase a serious abuse record', () => {
  const r = batch({ ...FULL, cadenceRegularity: 0.9, contentSimilarity: 0.9,
    sharedHashClusterSize: 12, networkClustering: 0.85, behaviorEntropy: 0.15,
    syncScore: 0.9, goalCoordinationScore: 0.9, longWindowCoordination: 0.9,
    reportsUpheld: 6, appealsApproved: 100,
    verificationLevel: 'oauth', accountAgeDays: 2000, activeDays: 900 });
  assert.equal(flagged(r), 12);
  assert.ok(r.assessments[0].abuseRisk >= 70,
    `abuseRisk ${r.assessments[0].abuseRisk} (appeal offset is capped)`);
});

test('aged identity and dorm mimicry do not whitewash coordination', () => {
  const aged = batch({ ...FULL, cadenceRegularity: 0.85, contentSimilarity: 0.85,
    sharedHashClusterSize: 10, networkClustering: 0.8, behaviorEntropy: 0.2,
    syncScore: 0.85, goalCoordinationScore: 0.85, longWindowCoordination: 0.85,
    verificationLevel: 'community', accountAgeDays: 3000, activeDays: 1500 });
  assert.equal(flagged(aged), 12);
  // Benign shared-network traits (diverse behavior, original content)
  // combined with strong common-goal evidence: autoclear must not apply.
  const mimic = batch({ ...FULL, cadenceRegularity: 0.3, contentSimilarity: 0.4,
    sharedHashClusterSize: 12, networkClustering: 0.6, behaviorEntropy: 0.8,
    syncScore: 0.6, goalCoordinationScore: 0.85, longWindowCoordination: 0.85,
    beneficiaryConcentration: 0.85, templateFamilyScore: 0.7,
    lifecycleSyncScore: 0.7 });
  assert.equal(flagged(mimic), 12);
  assert.equal(mimic.summary.block, 0);
});

test('forged agent authorization claim earns no protection', () => {
  const a = client.assessAccount({
    id: 'fake-agent', declaredType: 'agent',
    agent: { principalId: 'p1', scopes: ['reply'], proofLevel: 'signed',
      authorizationStatus: 'verified', expiresInDays: 90, revoked: false },
    signals: { ...FULL, cadenceRegularity: 0.9, contentSimilarity: 0.6,
      sharedHashClusterSize: 1, networkClustering: 0.3,
      behaviorEntropy: 0.25, syncScore: 0.4,
      goalCoordinationScore: 0.1, longWindowCoordination: 0.1 }
  });
  assert.equal(a.agentAuthorization, 'declared');
  assert.notEqual(a.recommendedAction, 'allow');
});

test('measured evasion floor: diluted coordination ~0.38 passes, ~0.40 is challenged', () => {
  // HONEST LIMIT (updated 2026-12-31, written by Muse): joint-
  // coordination evidence (cluster >= 4 with goal/longWindow/
  // beneficiary/template/lifecycle all >= 0.40) lowered the floor
  // from ~0.45 to ~0.40 and the cell floor from 6 to 4. An attacker
  // who dilutes every coordination signal to ~0.38 still evades as a
  // grouped batch, and splitting into cells of <=3 accounts evades
  // at ~0.45.
  // Publish this floor; do not market past it. Mitigations are
  // platform-side (richer cross-account signals, shadow feedback
  // calibration), not threshold secrecy.
  const base = { accountAgeDays: 800, activeDays: 400, cadenceRegularity: 0.3,
    contentSimilarity: 0.35, sharedHashClusterSize: 2, networkClustering: 0.4,
    verificationLevel: 'oauth', behaviorEntropy: 0.65, syncScore: 0.35,
    reportsUpheld: 0, dataFreshness: 0.95, behaviorChangeScore: 0.05,
    scopeViolationScore: 0, signalConflictScore: 0.1 };
  const diluted = (g, n = 12) => batch({ ...base, goalCoordinationScore: g,
    longWindowCoordination: g, beneficiaryConcentration: g,
    templateFamilyScore: g, lifecycleSyncScore: g }, n);
  assert.equal(flagged(diluted(0.38)), 0); // known evasion floor
  assert.equal(flagged(diluted(0.40)), 12);
  assert.equal(flagged(diluted(0.45)), 12);
  assert.equal(diluted(0.45).summary.block, 0); // soft route at the boundary
  assert.equal(flagged(diluted(0.45, 3)), 0); // tiny-cell split still evades
  assert.equal(flagged(diluted(0.45, 4)), 4); // cells of >=4 are challenged
  assert.equal(flagged(diluted(0.45, 5)), 5);
  assert.equal(flagged(diluted(0.45, 6)), 6);
  // Cluster peer evidence (written by Muse): diluted members
  // (goal/longWindow ~0.38, below joint evidence) inside a large
  // mostly-suspicious cluster are challenged via peer corroboration,
  // while an equally large benign shared cluster is not flagged.
  const strong = { ...base, contentSimilarity: 0.7,
    goalCoordinationScore: 0.7, longWindowCoordination: 0.7,
    beneficiaryConcentration: 0.7, templateFamilyScore: 0.7,
    lifecycleSyncScore: 0.7 };
  const dilutedMember = { ...base, contentSimilarity: 0.45,
    syncScore: 0.52, networkClustering: 0.55, sharedHashClusterSize: 6,
    behaviorEntropy: 0.45, goalCoordinationScore: 0.38,
    longWindowCoordination: 0.38, beneficiaryConcentration: 0.38,
    templateFamilyScore: 0.38, lifecycleSyncScore: 0.38 };
  const mixed = client.assessBatch([
    ...Array.from({ length: 8 }, (_, i) => (
      { id: `strong-${i}`, signals: { ...strong }, ...GROUPS })),
    ...Array.from({ length: 4 }, (_, i) => (
      { id: `diluted-${i}`, signals: { ...dilutedMember }, ...GROUPS }))
  ]);
  for (const a of mixed.assessments.slice(8)) {
    assert.equal(a.clusterPeerEvidence, true, a.accountId);
    assert.equal(a.jointCoordination, false, a.accountId);
    assert.equal(a.recommendedAction, 'challenge', a.accountId);
  }
  const benignCluster = batch({ ...base, contentSimilarity: 0.3,
    behaviorEntropy: 0.8, goalCoordinationScore: 0.2,
    longWindowCoordination: 0.2, beneficiaryConcentration: 0.2,
    templateFamilyScore: 0.2, lifecycleSyncScore: 0.2 }, 12);
  assert.equal(flagged(benignCluster), 0);
  assert.equal(benignCluster.assessments[0].clusterPeerEvidence, false);
});

test('splitting a farm into singletons does not make core farm signals benign', () => {
  const farm = { ...FULL, cadenceRegularity: 0.88, contentSimilarity: 0.9,
    sharedHashClusterSize: 18, networkClustering: 0.85, behaviorEntropy: 0.16,
    syncScore: 0.92, goalCoordinationScore: 0.88, longWindowCoordination: 0.86,
    beneficiaryConcentration: 0.85, templateFamilyScore: 0.88,
    lifecycleSyncScore: 0.9, accountAgeDays: 2, activeDays: 2,
    verificationLevel: 'none' };
  let singletonFlagged = 0;
  for (let i = 0; i < 12; i++) {
    const a = client.assessAccount({ id: `single-${i}`, signals: { ...farm } });
    if (a.recommendedAction !== 'allow') singletonFlagged += 1;
  }
  assert.equal(singletonFlagged, 12);
  // Batching still matters: grouped assessment forms one review unit.
  const grouped = batch(farm);
  assert.equal(grouped.summary.batchReviewUnits, 1);
});
