// Audit #3/#4 regression tests: bot signal-scope honesty + join-only cap.
//
// #3: engine-wide synthetic recall (full signal set) must not be read as
// bot recall. The bot sees only public join-time traits; an aged-account
// farm with avatars and diverse names may all be allowed. The bot join
// benchmark (src/benchmark.js runBotJoinBenchmark) measures that limit.
// #4: join traits alone cap at review/challenge — a legitimate class /
// orientation / fan crowd joining at once looks like a raid on join
// traits. Block requires measured harm evidence (upheld reports, scope
// violation, abuse) or fuller beyond-join signals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBotJoinBenchmark } from '../src/benchmark.js';
import { membersToAccounts } from '../bot/signals.js';
import { createVeranthClient } from '../src/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(join(root, rel), 'utf8');
const scenario = id => runBotJoinBenchmark().scenarios.find(s => s.id === id);

test('audit3: aged-account farm batch/drip may all be allowed (documented bot limit)', () => {
  for (const id of ['aged-batch', 'aged-drip']) {
    const s = scenario(id);
    assert.equal(s.counts.allow, s.joins, `${id}: aged diverse accounts are indistinguishable from old friends on join traits`);
    assert.equal(s.joinOnlyEvidence, true);
    assert.equal(s.harmEvidence, false);
  }
  const bench = runBotJoinBenchmark();
  assert.match(bench.disclaimer, /Aged-account farms/);
  assert.match(bench.disclaimer, /not bot accuracy/);
  assert.match(bench.signalScope, /join-time/);
});

test('audit4: legitimate collectives are never block-recommended on join traits', () => {
  const seatClass = scenario('seat-number-class');
  assert.equal(seatClass.counts.block, 0, 'seat-number class must not block');
  assert.ok(seatClass.counts.review > 0, 'extreme seat-number burst still reaches human review');
  assert.equal(seatClass.finalAction, 'review');
  for (const id of ['orientation', 'fan-event']) {
    const s = scenario(id);
    assert.equal(s.counts.block, 0, id);
    assert.equal(s.counts.review, 0, `${id}: diverse legit crowd should not need review`);
    assert.equal(s.counts.allow, s.joins, id);
  }
});

test('audit4: template raid caps at review with join-only reason; drip accumulates to review', () => {
  const raid = scenario('template-raid');
  assert.equal(raid.counts.block, 0);
  assert.equal(raid.finalAction, 'review');
  assert.equal(raid.joinOnlyEvidence, true);
  // 30-minute cohort accumulation (written by Muse): a 1-per-5-min
  // template drip no longer plateaus at challenge — accumulated
  // template/goal/lifecycle evidence reaches review (never block)
  // by join #7, while orientation/fan-event above stay all-allow.
  const drip = scenario('new-drip');
  assert.equal(drip.counts.block, 0);
  assert.ok(drip.counts.review > 0, 'drip cohort evidence must accumulate');
  assert.equal(drip.firstReviewAtJoin, 6); // audit 2027: stronger joint/peer evidence
  assert.ok(drip.counts.challenge > 0);
});

test('audit4: measured harm evidence unlocks block for the same raid', () => {
  const s = scenario('template-raid-plus-harm');
  assert.ok(s.counts.block > 0, 'upheld reports + scope violation must still block');
  assert.equal(s.finalAction, 'block');
  assert.equal(s.joinOnlyEvidence, false);
  assert.equal(s.harmEvidence, true);
});

// Direct engine-level check, independent of the bot scenario fixtures:
// extreme coordination/automation with only join-trait fields present.
function extremeAccounts(extraSignals = {}) {
  return Array.from({ length: 8 }, (_, i) => ({
    id: `extreme-${i}`,
    platform: 'discord',
    declaredType: 'human',
    signals: {
      accountAgeDays: 0, cadenceRegularity: 0.95, contentSimilarity: 0.95,
      networkClustering: 0.95, verificationLevel: 'oauth',
      behaviorEntropy: 0.2, syncScore: 0.95, dataFreshness: 1,
      signalConflictScore: 0, goalCoordinationScore: 0.95,
      longWindowCoordination: 0.9, templateFamilyScore: 0.95,
      lifecycleSyncScore: 0.9, ...extraSignals
    },
    hashGroup: null,
    contentGroup: 'name-template:freegift#',
    syncGroup: 'join-burst:111:1',
    goalGroup: 'join-goal:111:1',
    longWindowGroup: 'join-long:111:1'
  }));
}

test('audit4: engine caps join-only extreme coordination at review, harm unlocks block', () => {
  const client = createVeranthClient({ policy: 'balanced', mode: 'enforce', failMode: 'closed' });
  const joinOnly = client.assessBatch(extremeAccounts());
  for (const a of joinOnly.assessments) {
    assert.notEqual(a.recommendedAction, 'block', a.accountId);
    assert.equal(a.joinOnlyEvidence, true);
    assert.equal(a.harmEvidence, false);
  }
  assert.ok(joinOnly.assessments.some(a => a.recommendedAction === 'review'));
  assert.ok(joinOnly.assessments[0].reasons
    .some(r => r.code === 'join-only-evidence-cap'));

  const withHarm = client.assessBatch(extremeAccounts(
    { reportsUpheld: 4, scopeViolationScore: 0.9 }));
  assert.ok(withHarm.assessments.some(a => a.recommendedAction === 'block'),
    'measured harm must preserve block capability');
  assert.equal(withHarm.assessments[0].harmEvidence, true);

  // Fuller beyond-join signals (measured beneficiary + shared hash +
  // report system) keep normal policy: coordinated farm can block.
  const fuller = client.assessBatch(extremeAccounts({
    accountAgeDays: 30, reportsUpheld: 1, scopeViolationScore: 0.1,
    behaviorChangeScore: 0.1, beneficiaryConcentration: 0.9,
    sharedHashClusterSize: 8, activeDays: 20
  }).map(a => ({ ...a, hashGroup: 'hash-farm' })));
  assert.ok(fuller.assessments.some(a => a.recommendedAction === 'block'),
    'full-signal coordinated farm must still block');
  assert.equal(fuller.assessments[0].joinOnlyEvidence, false);
});

test('audit4: bot signals mark join-only evidence and omit harm fields', () => {
  const now = Date.UTC(2026, 0, 1);
  const entries = Array.from({ length: 8 }, (_, i) => ({
    member: {
      guild_id: '111', pending: true,
      user: {
        id: String(((BigInt(now - 43200000 - 1420070400000)) << 22n) | BigInt(i + 1)),
        username: `freegift${1001 + i}`, global_name: null, avatar: null,
        bot: false, public_flags: 0, discriminator: '0'
      }
    },
    joinedAtMs: now + i * 60000
  }));
  const accounts = membersToAccounts(entries, now + 7 * 60000);
  for (const a of accounts) {
    assert.equal(a._meta.joinOnlyEvidence, true);
    assert.equal(a._meta.harmEvidence, false);
    for (const omitted of ['reportsUpheld', 'scopeViolationScore',
      'beneficiaryConcentration', 'sharedHashClusterSize', 'behaviorChangeScore']) {
      assert.equal(a.signals[omitted], undefined, `${omitted} must stay unmeasured`);
    }
  }
});

test('audit3/4: docs label number scope, aged-farm limit, cap, and event mode', () => {
  const readme = read('README.md');
  assert.match(readme, /join-time public signals only/);
  assert.match(readme, /aged-account farm/i);
  assert.match(readme, /cap(s|ped)? at review/);
  assert.match(readme, /event mode/i);
  const readmeZh = read('README.zh-TW.md');
  assert.match(readmeZh, /加入當下公開訊號/);
  assert.match(readmeZh, /老帳號農場/);
  assert.match(readmeZh, /活動模式/);
  for (const doc of ['BENCHMARK.md', 'BENCHMARK.zh-TW.md']) {
    assert.match(read(doc), /aged-batch/, doc);
    assert.match(read(doc), /seat-number-class/, doc);
  }
  assert.match(read('docs/FAQ.md'), /event mode/i);
  assert.match(read('docs/FAQ.zh-TW.md'), /活動模式/);
});
