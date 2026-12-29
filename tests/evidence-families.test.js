// Evidence-family dedupe + confidence recalibration (written by Muse).
//
// Signals are grouped into evidence families (automation / timing /
// content / goal / network / harm / change / identity). Within a
// family, extra signals add only a diminishing margin; across
// families, corroboration is what raises cumulative/coordination
// scores. strongEvidence counts independent strong families, not
// reason lines, and confidence reflects how many families were
// actually measured and how concentrated the strong evidence is.
// Join-only evidence still caps at review: stacking join traits
// (one burst, one name template, re-expressed many ways) must never
// manufacture block-grade certainty.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVeranthClient } from '../src/index.js';
import {
  scoreAccount, evidenceFamilyScore, familyCorroboration
} from '../src/engine.js';
import { normalSignals, farmBatch, slowFarmSignals } from './fixtures.js';

const client = createVeranthClient({ mode: 'enforce' });

test('family score: same-family signals stack with diminishing margin', () => {
  assert.equal(evidenceFamilyScore([0.9]), 0.9);
  const two = evidenceFamilyScore([0.9, 0.9]);
  const three = evidenceFamilyScore([0.9, 0.9, 0.9]);
  assert.ok(two > 0.9 && two < 0.95, `two ${two}`);
  // The third re-expression of the same observation adds almost
  // nothing compared with the second.
  assert.ok(three - two < (two - 0.9) / 5, `three ${three}`);
  assert.ok(three <= 1);
  assert.equal(evidenceFamilyScore([0.5, 0.5]), 0.575);
  assert.equal(evidenceFamilyScore([]), 0);
  assert.equal(evidenceFamilyScore([Number.NaN, 'x']), 0);
  assert.equal(evidenceFamilyScore([2]), 1);
});

test('corroboration: one strong family corroborates nothing', () => {
  assert.equal(familyCorroboration([0.95]), 0);
  assert.equal(familyCorroboration([0.95, 0.1, 0.1, 0.1]), 0);
  // Moderate-everywhere (shared dorm exit, AI-assisted user) gains
  // no corroboration points.
  assert.equal(familyCorroboration([0.3, 0.3, 0.3]), 0);
  const allStrong = familyCorroboration([0.9, 0.9, 0.9]);
  assert.ok(allStrong > 0.8, `allStrong ${allStrong}`);
  // One weak/unmeasured axis does not zero the term.
  const oneWeak = familyCorroboration([0.9, 0.9, 0.9, 0.1]);
  assert.ok(oneWeak > 0 && oneWeak < allStrong, `oneWeak ${oneWeak}`);
});

test('cumulative evidence: same-family extreme caps, cross-family lifts', () => {
  // Goal family at maximum, everything else quiet: beneficiary is
  // derived from goal, so this is one observation, not two proofs.
  const sameFamily = client.assessAccount({ id: 'same', signals: {
    ...normalSignals, goalCoordinationScore: 1,
    beneficiaryConcentration: 1, longWindowCoordination: 0,
    templateFamilyScore: 0, lifecycleSyncScore: 0,
    contentSimilarity: 0.05, syncScore: 0.05, networkClustering: 0.05
  } });
  assert.ok(sameFamily.cumulativeEvidence < 45,
    `sameFamily cum ${sameFamily.cumulativeEvidence}`);
  assert.equal(sameFamily.strongEvidence, 1);
  // The same total signal mass spread across goal/timing/content/
  // network families corroborates and scores far higher.
  const crossFamily = client.assessAccount({ id: 'cross', signals: {
    ...normalSignals, goalCoordinationScore: 0.8,
    beneficiaryConcentration: 0.8, longWindowCoordination: 0.8,
    templateFamilyScore: 0.8, lifecycleSyncScore: 0.8,
    contentSimilarity: 0.8, syncScore: 0.8, networkClustering: 0.8
  } });
  assert.ok(crossFamily.cumulativeEvidence
    > sameFamily.cumulativeEvidence + 30,
    `cross cum ${crossFamily.cumulativeEvidence}`);
  assert.ok(crossFamily.strongEvidence >= 3);
});

test('coordination: timing-only extreme loses to balanced families', () => {
  const timingOnly = client.assessAccount({ id: 'timing', signals: {
    ...normalSignals, syncScore: 1, longWindowCoordination: 1,
    lifecycleSyncScore: 1, contentSimilarity: 0.1,
    templateFamilyScore: 0, goalCoordinationScore: 0,
    beneficiaryConcentration: 0, networkClustering: 0.1
  } });
  const balanced = client.assessAccount({ id: 'balanced', signals: {
    ...normalSignals, syncScore: 0.7, longWindowCoordination: 0.7,
    lifecycleSyncScore: 0, contentSimilarity: 0.7,
    templateFamilyScore: 0, goalCoordinationScore: 0.7,
    beneficiaryConcentration: 0, networkClustering: 0.7
  } });
  assert.ok(balanced.coordinationRisk > timingOnly.coordinationRisk + 15,
    `timing ${timingOnly.coordinationRisk} balanced ${balanced.coordinationRisk}`);
});

test('strongEvidence counts families, not reason lines', () => {
  // Two risk reasons (content-similar + template-family) but one
  // underlying family.
  const contentOnly = client.assessAccount({ id: 'content', signals: {
    ...normalSignals, contentSimilarity: 1, templateFamilyScore: 1,
    goalCoordinationScore: 0, longWindowCoordination: 0,
    lifecycleSyncScore: 0, beneficiaryConcentration: 0,
    syncScore: 0.05, networkClustering: 0.05,
    cadenceRegularity: 0.2, behaviorEntropy: 0.9
  } });
  const riskReasons = contentOnly.reasons
    .filter(r => r.direction === 'risk' && r.strength >= 0.55);
  assert.ok(riskReasons.length >= 2, 'fixture must produce 2+ strong reasons');
  assert.equal(contentOnly.strongEvidence, 1);
  // Content alone is weak automation evidence (discounted weight):
  // a copy-paste announcement account is not a bot by itself.
  assert.ok(contentOnly.automationRisk < 30,
    `automation ${contentOnly.automationRisk}`);
  // A real farm corroborates across families and still blocks.
  const farm = client.assessBatch(farmBatch(12));
  assert.ok(farm.assessments[0].strongEvidence >= 3);
  assert.ok(farm.assessments[0].strongEvidence <= 7);
  assert.equal(farm.assessments[0].recommendedAction, 'block');
});

test('derived beneficiary/template/lifecycle are discounted vs measured', () => {
  // Same reported beneficiaryConcentration (93): derived from a
  // cluster share it re-expresses cluster membership and must
  // contribute less cumulative evidence than a platform-measured
  // input value.
  const clusterInfo = {
    size: 8, clusterRisk: 80, suspiciousShare: 1,
    beneficiaryShare: 1, templateShare: 1, lifecycleShare: 1,
    benignShare: 0, evidenceScore: 0.9, evidence: ['x'], peer: {}
  };
  const base = {
    ...normalSignals, goalCoordinationScore: 0.58,
    longWindowCoordination: 0.34, contentSimilarity: 1,
    syncScore: 0.6, networkClustering: 0.54
  };
  const derived = scoreAccount({ id: 'x', signals: base }, clusterInfo, 'en');
  const measured = scoreAccount({ id: 'x', signals: {
    ...base, beneficiaryConcentration: 0.93,
    templateFamilyScore: 1, lifecycleSyncScore: 0.95
  } }, clusterInfo, 'en');
  assert.equal(derived.beneficiaryConcentration, 93);
  assert.ok(measured.cumulativeEvidence > derived.cumulativeEvidence + 5,
    `derived ${derived.cumulativeEvidence} measured ${measured.cumulativeEvidence}`);
});

test('confidence reflects measured-family breadth and concentration', () => {
  // Two families measured, strong evidence in one: low confidence
  // even though the one signal is extreme.
  const sparse = client.assessAccount({ id: 'sparse', signals: {
    contentSimilarity: 0.95, templateFamilyScore: 0.95,
    accountAgeDays: 10, verificationLevel: 'none',
    dataFreshness: 1, signalConflictScore: 0
  } });
  assert.equal(sparse.strongEvidence, 1);
  assert.ok(sparse.confidence < 30, `sparse conf ${sparse.confidence}`);
  // Full measurement, everything clean vs only the content family
  // strong: same completeness, but single-family strong evidence
  // earns less confidence than a clean multi-family read.
  const fullBase = {
    ...normalSignals, goalCoordinationScore: 0,
    longWindowCoordination: 0, beneficiaryConcentration: 0,
    templateFamilyScore: 0, lifecycleSyncScore: 0,
    behaviorChangeScore: 0, scopeViolationScore: 0,
    signalConflictScore: 0, dataFreshness: 1,
    appealsApproved: 0, appealsRejected: 0
  };
  const clean = client.assessAccount({ id: 'clean', signals: fullBase });
  const contentStrong = client.assessAccount({ id: 'cs', signals: {
    ...fullBase, contentSimilarity: 0.95, templateFamilyScore: 0.95
  } });
  assert.equal(clean.strongEvidence, 0);
  assert.equal(contentStrong.strongEvidence, 1);
  assert.equal(clean.dataCompleteness, contentStrong.dataCompleteness);
  assert.ok(contentStrong.confidence < clean.confidence - 3,
    `clean ${clean.confidence} contentStrong ${contentStrong.confidence}`);
});

test('join-only evidence: confidence ceiling and review cap hold', () => {
  // Bot-shaped join traits: six families measured, harm/change
  // unmeasured. Strong families corroborate, but confidence keeps
  // its completeness ceiling (no corroboration bonus) and the
  // action never reaches block.
  const joinSignals = {
    accountAgeDays: 0, cadenceRegularity: 0.667, contentSimilarity: 1,
    networkClustering: 0.667, verificationLevel: 'oauth',
    behaviorEntropy: 0.366, syncScore: 0.667, dataFreshness: 1,
    signalConflictScore: 0, goalCoordinationScore: 0.667,
    longWindowCoordination: 0.587, templateFamilyScore: 0.875,
    lifecycleSyncScore: 0.667
  };
  const join = client.assessAccount({ id: 'join', signals: joinSignals });
  assert.equal(join.joinOnlyEvidence, true);
  assert.ok(join.strongEvidence >= 3);
  assert.ok(join.confidence <= 62, `join conf ${join.confidence}`);
  assert.notEqual(join.recommendedAction, 'block');
  // Extreme stacked join traits in a batch still cap at review.
  const raidSignals = {
    ...joinSignals, cadenceRegularity: 1, syncScore: 1,
    networkClustering: 1, goalCoordinationScore: 1,
    longWindowCoordination: 0.88, templateFamilyScore: 1,
    lifecycleSyncScore: 1
  };
  const raid = client.assessBatch(Array.from({ length: 8 }, (_, i) => ({
    id: 'raid-' + i, signals: { ...raidSignals },
    contentGroup: 'tpl', syncGroup: 'burst',
    goalGroup: 'goal', longWindowGroup: 'long'
  })));
  assert.ok(raid.assessments.every(a => a.joinOnlyEvidence));
  assert.ok(raid.assessments.every(a => a.recommendedAction !== 'block'));
  assert.ok(raid.assessments.some(a => a.recommendedAction === 'review'));
});

test('slow human-operated farm is still flagged after dedupe', () => {
  // Human cadence, weak short-window signals: detection rests on
  // goal/timing/content families corroborating over a long window,
  // not on derived values stacking.
  const slow = client.assessBatch(farmBatch(10, slowFarmSignals, 'slow'));
  const flagged = slow.assessments
    .filter(a => a.recommendedAction !== 'allow').length;
  assert.ok(flagged >= 8, `slow flagged ${flagged}/10`);
  assert.ok(slow.assessments.every(a => a.recommendedAction !== 'block'));
});
