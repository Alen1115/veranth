// Audit 2027-01-01 core-engine regression tests (written by Muse).
// Covers findings 1 (monotonicity), 5 (cluster dilution / cell and
// single-family group boundaries), 6 (autoclear mimicry / sparse
// clean), 7 (stolen-account graded takeover), 10 (event aggregation
// + feedback dilution), 11 (join-only measured-zero block cap), and
// 12-part (assessBatchSafe caps / enumerating snapshots), plus
// false-positive guards for legit cohorts. Synthetic fixtures only;
// these are not real-world accuracy measurements.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVeranthClient, aggregateEvents, summarizeFeedback,
  feedbackToEvents, applyAppealOutcome } from '../src/index.js';
import { assessBatchSafeCore } from '../src/engine.js';
import { farmSignals, normalSignals } from './fixtures.js';

const client = createVeranthClient(
  { policy: 'balanced', mode: 'enforce', failMode: 'closed' });
const RANK = { allow: 0, challenge: 1, review: 2, block: 3 };
const one = (signals, id = 'x') => client.assessAccount({ id, signals });
const batch = accounts => client.assessBatch(accounts).assessments;

/* ---------- Finding 1: monotonicity ---------- */

test('audit2027-1: farm conflict/goal repros never soften', () => {
  // goal=long .84 -> .85 -> .95 with conflict .65 used to go
  // review -> challenge -> challenge.
  const actions = [0.84, 0.85, 0.95].map(g => one({
    ...farmSignals, signalConflictScore: 0.65,
    goalCoordinationScore: g, longWindowCoordination: g
  }).recommendedAction);
  for (let i = 1; i < actions.length; i++) {
    assert.ok(RANK[actions[i]] >= RANK[actions[i - 1]],
      `goal increase softened ${actions[i - 1]} -> ${actions[i]}`);
  }
  assert.ok(RANK[actions[0]] >= RANK.review);
  // Farm + signalConflict .65 used to veto block down to challenge.
  const farm = one({ ...farmSignals, signalConflictScore: 0 });
  const conflicted = one({ ...farmSignals, signalConflictScore: 0.65 });
  const moreConflicted = one({ ...farmSignals, signalConflictScore: 0.95 });
  assert.equal(farm.recommendedAction, 'block');
  assert.ok(RANK[conflicted.recommendedAction] >= RANK.review,
    'conflict must not veto block below review');
  assert.ok(RANK[moreConflicted.recommendedAction] >=
    RANK[conflicted.recommendedAction],
    'increasing conflict must not lower action rank');
});

test('audit2027-1: monotonicity fuzz — increasing one risk signal never lowers rank', () => {
  // Seeded RNG so failures reproduce exactly.
  let seed = 20270101;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const unitFields = ['cadenceRegularity', 'contentSimilarity',
    'networkClustering', 'syncScore', 'signalConflictScore',
    'behaviorChangeScore', 'scopeViolationScore',
    'goalCoordinationScore', 'longWindowCoordination',
    'beneficiaryConcentration', 'templateFamilyScore',
    'lifecycleSyncScore'];
  const verifs = ['none', 'email', 'phone', 'oauth', 'community'];
  let checked = 0;
  for (let n = 0; n < 600; n++) {
    const ageDays = Math.floor(rand() * 2000);
    const signals = {
      accountAgeDays: ageDays,
      activeDays: Math.min(ageDays + 1, Math.floor(rand() * 400)),
      sharedHashClusterSize: 1 + Math.floor(rand() * 30),
      verificationLevel: verifs[Math.floor(rand() * verifs.length)],
      behaviorEntropy: rand(),
      reportsUpheld: Math.floor(rand() * 4),
      appealsApproved: Math.floor(rand() * 3),
      appealsRejected: Math.floor(rand() * 3),
      dataFreshness: 0.3 + rand() * 0.7
    };
    for (const f of unitFields) signals[f] = rand();
    const base = one(signals, `fuzz-${n}`);
    const bumps = [
      ...unitFields.map(f => [f, Math.min(1, signals[f] + 0.2)]),
      ['behaviorEntropy', Math.max(0, signals.behaviorEntropy - 0.2)],
      ['reportsUpheld', signals.reportsUpheld + 2],
      ['sharedHashClusterSize', signals.sharedHashClusterSize + 10]
    ];
    for (const [field, value] of bumps) {
      if (value === signals[field]) continue;
      const bumped = one({ ...signals, [field]: value }, `fuzz-${n}`);
      checked += 1;
      assert.ok(
        RANK[bumped.recommendedAction] >= RANK[base.recommendedAction],
        `${field} increase softened ${base.recommendedAction} -> ` +
        `${bumped.recommendedAction} for ${JSON.stringify(signals)}`);
    }
  }
  assert.ok(checked > 3000, `fuzz checked ${checked} bumps`);
});

/* ---------- Finding 5: cluster dilution + boundaries ---------- */

const moderateSignals = {
  accountAgeDays: 60, activeDays: 30, cadenceRegularity: 0.5,
  contentSimilarity: 0.4, sharedHashClusterSize: 12,
  networkClustering: 0.5, verificationLevel: 'email',
  behaviorEntropy: 0.5, syncScore: 0.5, reportsUpheld: 0,
  dataFreshness: 0.95, goalCoordinationScore: 0.4,
  longWindowCoordination: 0.4, beneficiaryConcentration: 0.4,
  templateFamilyScore: 0.3, lifecycleSyncScore: 0.4,
  signalConflictScore: 0.1, behaviorChangeScore: 0, scopeViolationScore: 0
};
const suspiciousSignals = {
  ...moderateSignals, contentSimilarity: 0.7, goalCoordinationScore: 0.7,
  longWindowCoordination: 0.7, beneficiaryConcentration: 0.7,
  templateFamilyScore: 0.7, lifecycleSyncScore: 0.7, syncScore: 0.7,
  networkClustering: 0.7
};
const legitSignals = {
  ...normalSignals, sharedHashClusterSize: 18,
  goalCoordinationScore: 0.05, longWindowCoordination: 0.05,
  beneficiaryConcentration: 0.05, templateFamilyScore: 0.05,
  lifecycleSyncScore: 0.05, signalConflictScore: 0.05,
  behaviorChangeScore: 0, scopeViolationScore: 0
};
const allGroups = { hashGroup: 'h', contentGroup: 'c', syncGroup: 'sy',
  goalGroup: 'g', longWindowGroup: 'l' };

test('audit2027-5: adding legit accounts does not erase peer evidence', () => {
  const mk = nLegit => batch([
    { id: 'target', ...allGroups, signals: moderateSignals },
    ...Array.from({ length: 11 }, (_, i) => (
      { id: `p${i}`, ...allGroups, signals: suspiciousSignals })),
    ...Array.from({ length: nLegit }, (_, i) => (
      { id: `l${i}`, ...allGroups, signals: legitSignals }))
  ]);
  const undiluted = mk(0)[0];
  assert.equal(undiluted.clusterPeerEvidence, true);
  for (const nLegit of [6, 20]) {
    const results = mk(nLegit);
    const target = results[0];
    assert.equal(target.clusterPeerEvidence, true,
      `${nLegit} legit accounts erased peer evidence`);
    assert.ok(RANK[target.recommendedAction] >= RANK.challenge);
    assert.ok(target.clusterRisk >= undiluted.clusterRisk - 1,
      'densest-subcluster risk must survive dilution');
    // Legit accounts mixed into the same groups stay allowed:
    // dilution protects them, it just no longer protects the farm.
    for (const legit of results.slice(12)) {
      assert.equal(legit.recommendedAction, 'allow', legit.accountId);
    }
  }
});

test('audit2027-5: cell-of-4 template .39 boundary and single-family groups', () => {
  const cellSignals = {
    ...moderateSignals, sharedHashClusterSize: 1,
    cadenceRegularity: 0.45, contentSimilarity: 0.45,
    networkClustering: 0.45, syncScore: 0.45, behaviorEntropy: 0.55,
    goalCoordinationScore: 0.45, longWindowCoordination: 0.45,
    beneficiaryConcentration: 0.45, templateFamilyScore: 0.45,
    lifecycleSyncScore: 0.45
  };
  const cell = (n, extra = {}, groups = allGroups) => batch(
    Array.from({ length: n }, (_, i) => (
      { id: `c${i}`, ...groups, signals: { ...cellSignals, ...extra } })));
  // Cell of 3 still evades (known floor); cell of 4 challenges even
  // with templateFamily a hair under the line (.39).
  assert.ok(cell(3).every(a => a.recommendedAction === 'allow'));
  assert.ok(cell(4).every(a => a.recommendedAction === 'challenge'));
  assert.ok(cell(4, { templateFamilyScore: 0.39 })
    .every(a => a.recommendedAction === 'challenge'),
    'templateFamily .39 must not erase joint evidence');
  // Single-family groups (goal-only / longWindow-only, no component
  // forms) with all signals jointly moderate corroborate.
  for (const groups of [{ goalGroup: 'g' }, { longWindowGroup: 'l' }]) {
    const results = cell(6, {}, groups);
    assert.equal(results[0].clusterSize, 0);
    assert.ok(results.every(a => a.recommendedAction === 'challenge'),
      `single-family group ${JSON.stringify(groups)} evaded`);
  }
});

/* ---------- Finding 6: autoclear mimicry / sparse-clean ---------- */

test('audit2027-6: resident mimicry batch does not autoclear', () => {
  const mimic = {
    accountAgeDays: 1000, activeDays: 500, cadenceRegularity: 0.4,
    contentSimilarity: 0.55, sharedHashClusterSize: 20,
    networkClustering: 0.5, verificationLevel: 'community',
    behaviorEntropy: 0.55, syncScore: 0.4, reportsUpheld: 0,
    dataFreshness: 0.95, goalCoordinationScore: 0.50,
    longWindowCoordination: 0.55, beneficiaryConcentration: 0.55,
    templateFamilyScore: 0.35, lifecycleSyncScore: 0.4,
    signalConflictScore: 0.1, behaviorChangeScore: 0, scopeViolationScore: 0
  };
  const results = batch(Array.from({ length: 10 }, (_, i) => (
    { id: `m${i}`, hashGroup: 'h', goalGroup: 'g', longWindowGroup: 'l',
      signals: mimic })));
  for (const a of results) {
    assert.equal(a.residentShared, false, a.accountId);
    assert.ok(RANK[a.recommendedAction] >= RANK.challenge, a.accountId);
  }
});

test('audit2027-6: sparse-clean extreme automation is not safer than measured', () => {
  const sparse = {
    accountAgeDays: 5, verificationLevel: 'email',
    cadenceRegularity: 1.0, behaviorEntropy: 0,
    goalCoordinationScore: 0, longWindowCoordination: 0
  };
  const sparseResult = one(sparse);
  assert.equal(sparseResult.sparseClean, false);
  assert.ok(RANK[sparseResult.recommendedAction] >= RANK.challenge);
  const measured = one({
    ...sparse, contentSimilarity: 0.1, networkClustering: 0.1,
    syncScore: 0.05, sharedHashClusterSize: 1, activeDays: 3,
    reportsUpheld: 0, dataFreshness: 0.95, behaviorChangeScore: 0,
    scopeViolationScore: 0, signalConflictScore: 0.05,
    beneficiaryConcentration: 0, templateFamilyScore: 0,
    lifecycleSyncScore: 0
  });
  assert.ok(RANK[sparseResult.recommendedAction] >=
    RANK[measured.recommendedAction],
    'sparse must not be safer than measured-benign');
  // Genuinely sparse-but-benign new user still autoclears.
  const benign = one({
    accountAgeDays: 5, verificationLevel: 'email',
    cadenceRegularity: 0.45, contentSimilarity: 0.35,
    goalCoordinationScore: 0.05, longWindowCoordination: 0.05,
    signalConflictScore: 0.6
  });
  assert.equal(benign.sparseClean, true);
  assert.equal(benign.recommendedAction, 'allow');
});

/* ---------- Finding 7: stolen-account graded takeover ---------- */

const established = {
  accountAgeDays: 2000, activeDays: 900, cadenceRegularity: 0.4,
  contentSimilarity: 0.3, sharedHashClusterSize: 1,
  networkClustering: 0.2, verificationLevel: 'oauth',
  behaviorEntropy: 0.7, syncScore: 0.2, reportsUpheld: 0,
  dataFreshness: 0.95, goalCoordinationScore: 0.05,
  longWindowCoordination: 0.05, scopeViolationScore: 0,
  signalConflictScore: 0.1
};

test('audit2027-7: near-threshold anomaly stacking routes to challenge', () => {
  const cases = [
    ['bc .39 + conflict .9',
      { behaviorChangeScore: 0.39, signalConflictScore: 0.9 }],
    ['bc .45 no corroboration', { behaviorChangeScore: 0.45 }],
    ['bc .54 sub-threshold anomalies',
      { behaviorChangeScore: 0.54, signalConflictScore: 0.44,
        scopeViolationScore: 0.14, cadenceRegularity: 0.69,
        behaviorEntropy: 0.51 }]
  ];
  for (const [label, extra] of cases) {
    const a = one({ ...established, ...extra });
    assert.ok(RANK[a.recommendedAction] >= RANK.challenge,
      `${label} allowed outright`);
    assert.ok(RANK[a.recommendedAction] <= RANK.review, label);
  }
  // Returning user protection: bc .40 + conflict .5 is challenge,
  // never review/block.
  const returning = one({ ...established,
    behaviorChangeScore: 0.40, signalConflictScore: 0.5 });
  assert.equal(returning.recommendedAction, 'challenge');
  // Young account, wholesale behavior replacement: review.
  const young = one({ ...established, accountAgeDays: 30, activeDays: 20,
    verificationLevel: 'none', behaviorChangeScore: 0.90,
    signalConflictScore: 0.3 });
  assert.ok(RANK[young.recommendedAction] >= RANK.review,
    'young bc .90 must reach review/recovery');
});

/* ---------- Finding 10: event aggregation / feedback dilution ---------- */

const BASE = Date.parse('2026-01-01T00:00:00Z');
const ev = (i, metadata = {}, type = 'content.posted') => ({
  type, accountId: 'u',
  timestamp: new Date(BASE + i * 60000).toISOString(), metadata
});

test('audit2027-10: benign volume does not erase concentrated evidence', () => {
  const concentrated = Array.from({ length: 10 }, (_, i) => ev(i,
    { templateId: 't', targetId: 'x', beneficiaryId: 'b' }));
  for (const own of [false, true]) {
    const benign = Array.from({ length: 100 }, (_, i) => ev(10 + i,
      own ? { templateId: `own${i}`, targetId: `own${i}`,
        beneficiaryId: `own${i}` } : {}));
    const agg = aggregateEvents([...concentrated, ...benign]);
    assert.ok(agg.signals.contentSimilarity >= 0.4,
      `own=${own} contentSimilarity ${agg.signals.contentSimilarity}`);
    assert.ok(agg.signals.goalCoordinationScore >= 0.4);
    assert.ok(agg.signals.beneficiaryConcentration >= 0.4);
    assert.equal(agg.groups.contentGroup, 'template:t');
  }
  // Truly sparse metadata still omits instead of inventing 1.0.
  const sparse = aggregateEvents(Array.from({ length: 10000 }, (_, i) =>
    ev(i, i < 3 ? { templateId: 'tpl' } : {})));
  assert.equal(sparse.signals.contentSimilarity, undefined);
  assert.equal(sparse.groups.contentGroup, null);
});

test('audit2027-10: harm counts, scope, verification provenance', () => {
  // 5 upheld reports survive 9990 benign posts (lifetime count).
  const reports = aggregateEvents([
    ...Array.from({ length: 5 }, (_, i) =>
      ev(i, { reportUpheld: true }, 'report.filed')),
    ...Array.from({ length: 9990 }, (_, i) => ev(5 + i, {}))
  ]);
  assert.equal(reports.signals.reportsUpheld, 5);
  // No report observation: omitted, not a pipeline-filled zero.
  const noReports = aggregateEvents([ev(0, {}), ev(1, {})]);
  assert.equal(noReports.signals.reportsUpheld, undefined);
  assert.ok(noReports.missingSignals.includes('reportsUpheld'));
  // Report events with none upheld: measured zero is emitted.
  const measuredZero = aggregateEvents(
    [ev(0, { reportUpheld: false }, 'report.filed'), ev(1, {})]);
  assert.equal(measuredZero.signals.reportsUpheld, 0);
  // 1 out-of-scope among 99 in-scope is not diluted to nothing.
  const scope = aggregateEvents([
    ev(0, { inScope: false }, 'agent.action'),
    ...Array.from({ length: 99 }, (_, i) =>
      ev(i + 1, { inScope: true }, 'agent.action'))
  ]);
  assert.ok(scope.signals.scopeViolationScore >= 0.1,
    `scope ${scope.signals.scopeViolationScore}`);
  assert.ok(scope.signals.scopeViolationScore < 0.42,
    'single scope mistake must not reach challenge threshold alone');
  // verificationLevel: one final event cannot upgrade; two can.
  const single = aggregateEvents([
    ev(0, { verificationLevel: 'email' }, 'account.created'),
    ev(1, { verificationLevel: 'community' })
  ]);
  assert.equal(single.signals.verificationLevel, 'email');
  const corroborated = aggregateEvents([
    ev(0, { verificationLevel: 'email' }, 'account.created'),
    ev(1, { verificationLevel: 'community' }),
    ev(2, { verificationLevel: 'community' })
  ]);
  assert.equal(corroborated.signals.verificationLevel, 'community');
});

test('audit2027-10: feedback dedupe and per-account influence cap', () => {
  const rec = { accountId: 'raid1', recommendedAction: 'review',
    humanLabel: 'confirmed-legit' };
  const summary = summarizeFeedback(
    Array.from({ length: 100 }, (_, i) => ({ ...rec, id: `f${i}` })));
  assert.equal(summary.fp, 1, '100 identical records must not read FP=100');
  assert.equal(summary.duplicatesRemoved, 99);
  assert.equal(summary.rawTotal, 100);
  // Distinct-id appeal replays dedupe in summary and events.
  const appeals = Array.from({ length: 50 }, (_, i) => ({
    id: `a${i}`, accountId: 'x', recommendedAction: 'review',
    appealOutcome: 'approved', decidedAt: '2026-12-01T00:00:00Z'
  }));
  assert.equal(summarizeFeedback(appeals).appeals.approved, 1);
  assert.equal(feedbackToEvents(appeals).length, 1);
  // Distinct accounts still count individually.
  const distinct = summarizeFeedback(Array.from({ length: 10 }, (_, i) => (
    { accountId: `u${i}`, recommendedAction: 'review',
      humanLabel: 'confirmed-legit' })));
  assert.equal(distinct.fp, 10);
});

/* ---------- Finding 11: join-only measured-zero cap ---------- */

test('audit2027-11: measured zero does not unlock block', () => {
  const joinSignals = {
    accountAgeDays: 0, activeDays: 1, cadenceRegularity: 0.95,
    contentSimilarity: 0.95, networkClustering: 0.9,
    verificationLevel: 'none', behaviorEntropy: 0.05, syncScore: 0.95,
    dataFreshness: 0.95, goalCoordinationScore: 0.95,
    longWindowCoordination: 0.95, templateFamilyScore: 0.95,
    lifecycleSyncScore: 0.95
  };
  const mk = extra => batch(Array.from({ length: 20 }, (_, i) => (
    { id: `j${i}`, ...allGroups, signals: { ...joinSignals, ...extra } })));
  for (const extra of [{}, { reportsUpheld: 0 },
      { reportsUpheld: 0, scopeViolationScore: 0, behaviorChangeScore: 0,
        beneficiaryConcentration: 0, sharedHashClusterSize: 1 }]) {
    const results = mk(extra);
    assert.ok(results.every(a => a.recommendedAction !== 'block'),
      `zero-valued fields unlocked block: ${JSON.stringify(extra)}`);
    assert.ok(results.every(a => a.joinOnlyEvidence));
    assert.ok(results.some(a => a.recommendedAction === 'review'));
  }
  // Positive harm still unlocks block.
  const harm = mk({ reportsUpheld: 4, scopeViolationScore: 0.9 });
  assert.ok(harm.some(a => a.recommendedAction === 'block'));
  // Fuller beyond-join evidence (positive axes) still blocks.
  const fuller = mk({ reportsUpheld: 1, scopeViolationScore: 0.1,
    behaviorChangeScore: 0.1, beneficiaryConcentration: 0.9,
    sharedHashClusterSize: 8 });
  assert.ok(fuller.some(a => a.recommendedAction === 'block'));
  assert.equal(fuller[0].joinOnlyEvidence, false);
});

/* ---------- Finding 12-part: batch caps / snapshots ---------- */

test('audit2027-12: assessBatchSafeCore cap and hostile items', () => {
  assert.throws(() => assessBatchSafeCore(new Array(10001)), RangeError);
  const r = assessBatchSafeCore([
    { id: 'a', signals: {} }, { id: 'a', signals: {} }, null,
    { id: 'b', signals: normalSignals }
  ]);
  assert.equal(r.summary.total, 4);
  assert.equal(r.assessments[1].recommendedAction, 'review');
  assert.equal(r.assessments[2].recommendedAction, 'review');
  assert.equal(r.assessments[3].recommendedAction, 'allow');
});

test('audit2027-12: applyAppealOutcome does not enumerate assessment', () => {
  let ownKeysCalls = 0;
  const huge = new Proxy(
    { recommendedAction: 'review', reasons: [] }, {
      ownKeys(target) { ownKeysCalls += 1; return Reflect.ownKeys(target); }
    });
  const out = applyAppealOutcome(huge, 'approved');
  assert.equal(out.finalAction, 'allow');
  assert.equal(ownKeysCalls, 0);
});

/* ---------- False-positive guards: legit cohorts ---------- */

test('audit2027-fp: school class and fan event challenge at most', () => {
  const klass = {
    accountAgeDays: 30, activeDays: 20, cadenceRegularity: 0.45,
    contentSimilarity: 0.7, sharedHashClusterSize: 30,
    networkClustering: 0.45, verificationLevel: 'email',
    behaviorEntropy: 0.6, syncScore: 0.75, reportsUpheld: 0,
    dataFreshness: 0.95, goalCoordinationScore: 0.5,
    longWindowCoordination: 0.25, beneficiaryConcentration: 0.25,
    templateFamilyScore: 0.7, lifecycleSyncScore: 0.4,
    signalConflictScore: 0.1, behaviorChangeScore: 0, scopeViolationScore: 0
  };
  const classResults = batch(Array.from({ length: 30 }, (_, i) => (
    { id: `k${i}`, hashGroup: 'school', contentGroup: 'class-template',
      syncGroup: 'class-sync', goalGroup: 'class-goal', signals: klass })));
  for (const a of classResults) {
    assert.ok(RANK[a.recommendedAction] <= RANK.challenge,
      `class member ${a.recommendedAction}`);
  }
  const fan = {
    accountAgeDays: 900, activeDays: 300, cadenceRegularity: 0.35,
    contentSimilarity: 0.85, sharedHashClusterSize: 1,
    networkClustering: 0.4, verificationLevel: 'oauth',
    behaviorEntropy: 0.7, syncScore: 0.6, reportsUpheld: 0,
    dataFreshness: 0.95, goalCoordinationScore: 0.5,
    longWindowCoordination: 0.2, beneficiaryConcentration: 0.2,
    templateFamilyScore: 0.85, lifecycleSyncScore: 0.3,
    signalConflictScore: 0.1, behaviorChangeScore: 0, scopeViolationScore: 0
  };
  const fanResults = batch(Array.from({ length: 30 }, (_, i) => (
    { id: `f${i}`, contentGroup: 'fan-template', syncGroup: 'fan-sync',
      goalGroup: 'fan-goal', signals: fan })));
  for (const a of fanResults) {
    assert.ok(RANK[a.recommendedAction] <= RANK.challenge,
      `fan member ${a.recommendedAction}`);
  }
});

test('audit2027-fp: dorm NAT shared hash and aged residents stay allow', () => {
  const dorm = {
    accountAgeDays: 800, activeDays: 300, cadenceRegularity: 0.3,
    contentSimilarity: 0.2, sharedHashClusterSize: 30,
    networkClustering: 0.4, verificationLevel: 'oauth',
    behaviorEntropy: 0.8, syncScore: 0.2, reportsUpheld: 0,
    dataFreshness: 0.95, goalCoordinationScore: 0.1,
    longWindowCoordination: 0.1, beneficiaryConcentration: 0.1,
    templateFamilyScore: 0.1, lifecycleSyncScore: 0.1,
    signalConflictScore: 0.1, behaviorChangeScore: 0, scopeViolationScore: 0
  };
  const aged = batch(Array.from({ length: 30 }, (_, i) => (
    { id: `d${i}`, hashGroup: 'dorm', signals: dorm })));
  assert.ok(aged.every(a => a.recommendedAction === 'allow'));
  const newStudents = batch(Array.from({ length: 30 }, (_, i) => (
    { id: `dn${i}`, hashGroup: 'dorm',
      signals: { ...dorm, accountAgeDays: 20, activeDays: 10,
        verificationLevel: 'email' } })));
  assert.ok(newStudents.every(a => a.recommendedAction === 'allow'),
    'dorm NAT new students must stay allow');
});
