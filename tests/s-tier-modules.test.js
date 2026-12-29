// S-tier modules 3/4/5 (written by Muse): per-server baseline,
// admin feedback label store with random audit, activity-mode roster
// matching. Covers cold-start conservatism, poisoning resistance,
// privacy (aggregates / hashes only, no plaintext), dedup, atomic
// 0600 persistence, corrupt-file fail-closed, and the rule that a
// matched activity join is never auto-allowed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createBaselineState, observeJoin, observeJoins, assessBaseline,
  summarizeBaseline, serializeBaselineState, parseBaselineState,
  baselineLabel
} from '../bot/baseline.js';
import {
  createFeedbackStore, feedbackLabel, FEEDBACK_LABELS
} from '../bot/feedback-store.js';
import {
  createActivityWindow, addRosterEntries, matchActivityJoin,
  assessActivityBatch, serializeActivityWindow, parseActivityWindow,
  hashActivityEntry, normalizeActivityEntry, activityLabel,
  seatCandidatesFromName
} from '../bot/activity-mode.js';
import { createGuildStore } from '../bot/guild-store.js';

const GUILD = '123456789012345678';
const OTHER_GUILD = '987654321098765432';
const DAY = 86400000;
const HOUR = 3600000;
const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);
const silent = { log: () => {}, errorLog: () => {} };
const acct = n => String(100000000000000000n + BigInt(n));

// ------------------------------------------------------------------
// 3. Per-server baseline
// ------------------------------------------------------------------

/** History: `days` days, `perDay` joins/day spread over hours. */
function history({ days = 14, perDay = 20, ageDays = 400, avatar = true } = {}) {
  let state = createBaselineState({ guildId: GUILD });
  const joins = [];
  for (let d = days; d >= 1; d--) {
    for (let i = 0; i < perDay; i++) {
      joins.push({
        joinedAtMs: NOW - d * DAY + (i % 10) * HOUR,
        accountAgeDays: ageDays,
        hasAvatar: avatar,
        username: 'should-never-be-stored'
      });
    }
  }
  state = observeJoins(state, joins, NOW);
  return state;
}

const burst = (n, ageDays, avatar) => Array.from({ length: n }, () => ({
  joinedAtMs: NOW, accountAgeDays: ageDays, hasAvatar: avatar
}));

test('baseline: cold start never adjusts, in either direction', () => {
  const empty = createBaselineState({ guildId: GUILD });
  const raid = assessBaseline(empty, burst(50, 0, false), { nowMs: NOW });
  assert.equal(raid.status, 'cold-start');
  assert.equal(raid.anomalyFactor, 1);
  assert.equal(raid.adjustment, 'none');
  assert.ok(raid.reasons.some(r => r.code === 'cold-start'));

  // A few joins of history is still cold.
  const thin = history({ days: 1, perDay: 10 });
  const thinResult = assessBaseline(thin, burst(50, 0, false), { nowMs: NOW });
  assert.equal(thinResult.status, 'cold-start');
  assert.equal(thinResult.anomalyFactor, 1);
});

test('baseline: warming up may only raise, never lower', () => {
  // 40 joins over 2 days: warming (>=30 joins, >=1 day span, not ready).
  const state = history({ days: 2, perDay: 20 });
  const raid = assessBaseline(state, burst(30, 0, false), { nowMs: NOW });
  assert.equal(raid.status, 'warming');
  assert.ok(raid.anomalyFactor > 1 && raid.anomalyFactor <= 1.5);
  assert.equal(raid.adjustment, 'raise-only');
  // A calm window must not be dampened on thin history.
  const calm = assessBaseline(state, burst(1, 900, true), { nowMs: NOW });
  assert.equal(calm.anomalyFactor, 1);
});

test('baseline: ready baseline flags a raid-like window for a quiet server', () => {
  const state = history({ days: 14, perDay: 20 });
  const result = assessBaseline(state, burst(40, 0, false), { nowMs: NOW });
  assert.equal(result.status, 'ready');
  assert.ok(result.anomalyFactor > 1.5, `factor ${result.anomalyFactor}`);
  assert.ok(result.anomalyFactor <= 3);
  const codes = result.reasons.map(r => r.code);
  assert.ok(codes.includes('volume-above-baseline'));
  assert.ok(codes.includes('new-share-above-baseline'));
  assert.ok(codes.includes('no-avatar-above-baseline'));
  assert.equal(result.baseline.newAccountShare, 0);
  assert.equal(result.current.newAccountShare, 1);
});

test('baseline: a server that normally gets new no-avatar accounts is not flagged for it', () => {
  // Fan-server normal: every join is a new account without avatar.
  const state = history({ days: 14, perDay: 20, ageDays: 2, avatar: false });
  const normal = assessBaseline(state, burst(3, 2, false), { nowMs: NOW });
  assert.equal(normal.status, 'ready');
  assert.ok(normal.anomalyFactor <= 1.05, `factor ${normal.anomalyFactor}`);
  assert.ok(normal.reasons.some(r => r.code === 'within-baseline'));
});

test('baseline: one recorded raid day does not redefine normal (median of days)', () => {
  let state = history({ days: 14, perDay: 20 });
  // Poison attempt: a huge new-account no-avatar day enters history.
  const raidDay = Array.from({ length: 500 }, (_, i) => ({
    joinedAtMs: NOW - DAY + (i % 10) * HOUR,
    accountAgeDays: 0, hasAvatar: false
  }));
  state = observeJoins(state, raidDay, NOW);
  const summary = summarizeBaseline(state, { nowMs: NOW });
  assert.equal(summary.shareMethod, 'median-of-days');
  assert.equal(summary.newAccountShare, 0);
  assert.equal(summary.noAvatarShare, 0);
  const again = assessBaseline(state, burst(40, 0, false), { nowMs: NOW });
  assert.ok(again.anomalyFactor > 1.5);
});

test('baseline: pure functions, serializable, aggregates only', () => {
  const state = history({ days: 3, perDay: 5 });
  const before = JSON.stringify(state);
  const next = observeJoin(state,
    { joinedAtMs: NOW, accountAgeDays: 10, hasAvatar: true }, NOW);
  assert.equal(JSON.stringify(state), before); // input untouched
  assert.notEqual(JSON.stringify(next), before);

  const serialized = serializeBaselineState(next);
  const text = JSON.stringify(serialized);
  assert.ok(!text.includes('should-never-be-stored'));
  assert.deepEqual(parseBaselineState(text), serialized);
  assert.throws(() => parseBaselineState('{"version":1}'), /corrupted|損壞/);
  assert.throws(() => parseBaselineState('not json'), /corrupted|損壞/);
  // Tampered counts (age buckets do not sum to joins) are refused.
  const tampered = JSON.parse(text);
  tampered.buckets[0].joins += 1;
  assert.throws(() => parseBaselineState(tampered));
});

test('baseline: other guilds, future joins and bad input never contaminate', () => {
  const state = createBaselineState({ guildId: GUILD });
  const after = observeJoins(state, [
    { guildId: OTHER_GUILD, joinedAtMs: NOW, accountAgeDays: 0 },
    { joinedAtMs: NOW + DAY, accountAgeDays: 0 },
    null, 'junk', { joinedAtMs: 'soon' }
  ], NOW);
  assert.equal(summarizeBaseline(after, { nowMs: NOW }).joins, 0);
  assert.throws(() => createBaselineState({ guildId: '__proto__' }));
});

test('baseline: age distribution and snowflake-derived age', () => {
  let state = createBaselineState({ guildId: GUILD });
  // Snowflake created ~400 days before NOW.
  const createdMs = NOW - 400 * DAY;
  const id = String((BigInt(createdMs - 1420070400000) << 22n) | 7n);
  state = observeJoin(state,
    { id, joinedAtMs: NOW, hasAvatar: true, username: 'someone' }, NOW);
  state = observeJoin(state,
    { joinedAtMs: NOW, accountAgeDays: 0.5, hasAvatar: false }, NOW);
  state = observeJoin(state, { joinedAtMs: NOW }, NOW); // age unknown
  const summary = summarizeBaseline(state, {
    nowMs: NOW + HOUR, excludeFromMs: NOW + HOUR
  });
  assert.equal(summary.joins, 3);
  const byCode = Object.fromEntries(
    summary.ageDistribution.map(e => [e.code, e.count]));
  assert.equal(byCode['gt-365d'], 1);
  assert.equal(byCode['lt-1d'], 1);
  assert.equal(byCode.unknown, 1);
  assert.equal(baselineLabel('lt-1d', 'zh-TW'), '未滿 1 天');
  assert.match(baselineLabel('cold-start', 'en'), /Not enough history/);
});

// ------------------------------------------------------------------
// 4. Admin feedback label store + random audit
// ------------------------------------------------------------------

const tmpFile = name => join(
  mkdtempSync(join(tmpdir(), 'veranth-feedback-')), name);
const memStore = (extra = {}) => createFeedbackStore({ ...silent, ...extra });

test('feedback: labels record only, dedup per guild+account, re-label updates', () => {
  const store = memStore();
  const first = store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'confirmed-problem',
    reviewerId: acct(99), recommendedAction: 'review', riskScore: 0.8,
    decidedAtMs: NOW
  });
  assert.equal(first.duplicate, false);
  assert.equal(first.record.label, 'confirmed-problem');
  assert.equal('action' in first.record, false); // no disposition field

  const again = store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'confirmed-problem',
    reviewerId: acct(99), decidedAtMs: NOW + 1000
  });
  assert.equal(again.duplicate, true);
  assert.equal(store.size(), 1);

  const changed = store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'confirmed-human',
    reviewerId: acct(99), decidedAtMs: NOW + 2000
  });
  assert.equal(changed.updated, true);
  assert.equal(changed.record.revision, 2);
  assert.equal(changed.record.recommendedAction, 'review'); // snapshot kept
  assert.equal(store.stats().byLabel['confirmed-human'], 1);
  assert.equal(store.stats().byLabel['confirmed-problem'], 0);

  // Same account in another guild is a different record.
  store.recordLabel({
    guildId: OTHER_GUILD, accountId: acct(1), label: 'unsure'
  });
  assert.equal(store.size(), 2);
  assert.equal(store.stats({ guildId: GUILD }).total, 1);
});

test('feedback: invalid input throws and saves nothing; unknown fields ignored', () => {
  const store = memStore();
  assert.throws(() => store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'ban-them'
  }));
  assert.throws(() => store.recordLabel({
    guildId: '__proto__', accountId: acct(1), label: 'unsure'
  }));
  assert.throws(() => store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'unsure', riskScore: 2
  }));
  assert.equal(store.size(), 0);
  const { record } = store.recordLabel({
    guildId: GUILD, accountId: acct(2), label: 'unsure',
    username: 'secret-name', note: 'free text must not be stored'
  });
  assert.ok(!JSON.stringify(record).includes('secret-name'));
  assert.ok(!JSON.stringify(record).includes('free text'));
  assert.deepEqual([...FEEDBACK_LABELS],
    ['confirmed-problem', 'confirmed-human', 'unsure']);
  assert.equal(feedbackLabel('confirmed-problem', 'zh-TW'), '確認有問題');
  assert.equal(feedbackLabel('confirmed-human', 'zh-TW'), '真人');
  assert.equal(feedbackLabel('unsure', 'zh-TW'), '不確定');
});

test('feedback: random audit samples only allowed accounts, injectable RNG, dedup', () => {
  let draws = 0;
  const store = memStore({
    auditRate: 0.5, rng: () => { draws += 1; return 0.1; }
  });
  const sampled = store.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(1), recommendedAction: 'allow',
    riskScore: 0.1, nowMs: NOW
  });
  assert.equal(sampled.sampled, true);
  assert.equal(sampled.record.status, 'pending-audit');
  assert.equal(store.pendingAudits(GUILD, NOW).length, 1);

  // Dedup: never sampled twice, and no RNG draw is consumed.
  const drawsBefore = draws;
  const repeat = store.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(1), recommendedAction: 'allow', nowMs: NOW
  });
  assert.equal(repeat.sampled, false);
  assert.equal(repeat.reason, 'already-sampled');
  assert.equal(draws, drawsBefore);

  // Non-allowed accounts are never audit-sampled.
  for (const action of ['challenge', 'review', 'block']) {
    const r = store.maybeSampleForAudit({
      guildId: GUILD, accountId: acct(2), recommendedAction: action, nowMs: NOW
    });
    assert.equal(r.sampled, false);
    assert.equal(r.reason, 'not-allowed');
  }

  // Labelling the pending sample completes the audit; afterwards the
  // account is never sampled again.
  const done = store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'confirmed-human',
    reviewerId: acct(99), decidedAtMs: NOW + HOUR
  });
  assert.equal(done.record.source, 'audit');
  assert.equal(done.record.sampledForAudit, true);
  assert.equal(store.pendingAudits(GUILD, NOW).length, 0);
  const afterLabel = store.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(1), recommendedAction: 'allow', nowMs: NOW
  });
  assert.equal(afterLabel.reason, 'already-labelled');
});

test('feedback: audit rate 0 disables, rate 1 samples all, rate is configurable', () => {
  const off = memStore({ auditRate: 0, rng: () => 0 });
  assert.equal(off.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(1), recommendedAction: 'allow'
  }).reason, 'audit-disabled');

  const all = memStore({ auditRate: 1, rng: () => 0.999 });
  assert.equal(all.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(1), recommendedAction: 'allow'
  }).sampled, true);

  const never = memStore({ auditRate: 0.05, rng: () => 0.99 });
  assert.equal(never.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(1), recommendedAction: 'allow'
  }).reason, 'not-sampled');
  never.setAuditRate(1);
  assert.equal(never.auditRate(), 1);
  assert.throws(() => never.setAuditRate(1.5));
  assert.throws(() => memStore({ auditRate: -0.1 }));
});

test('feedback: expired pending audit may be re-sampled; stats count it', () => {
  const store = memStore({ auditRate: 1, rng: () => 0, auditTtlDays: 30 });
  store.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(1), recommendedAction: 'allow', nowMs: NOW
  });
  const later = NOW + 31 * DAY;
  assert.equal(store.pendingAudits(GUILD, later).length, 0);
  assert.equal(store.stats({ nowMs: later }).audit.expiredPending, 1);
  const resampled = store.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(1), recommendedAction: 'allow', nowMs: later
  });
  assert.equal(resampled.sampled, true);
  assert.equal(store.size(), 1); // same record refreshed, not duplicated
});

test('feedback: calibration stats aggregate by label, action and score band', () => {
  const store = memStore({ auditRate: 1, rng: () => 0 });
  const label = (n, action, lab, score) => store.recordLabel({
    guildId: GUILD, accountId: acct(n), label: lab,
    recommendedAction: action, riskScore: score, decidedAtMs: NOW
  });
  label(1, 'review', 'confirmed-problem', 0.9);
  label(2, 'block', 'confirmed-problem', 0.95);
  label(3, 'review', 'confirmed-human', 0.6);
  label(4, 'review', 'unsure', 0.55);
  // One allowed account found by audit to be a problem.
  store.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(5), recommendedAction: 'allow',
    riskScore: 0.1, nowMs: NOW
  });
  label(5, 'allow', 'confirmed-problem', 0.1);
  label(6, 'allow', 'confirmed-human', 0.05);

  const stats = store.stats({ guildId: GUILD, nowMs: NOW });
  assert.equal(stats.labelled, 6);
  assert.equal(stats.byLabel['confirmed-problem'], 3);
  assert.equal(stats.byAction.review.total, 3);
  assert.equal(stats.byScoreBand['0.75-1']['confirmed-problem'], 2);
  // Flagged decisive: 2 problem / 1 human. Allowed decisive: 1 / 1.
  assert.equal(stats.calibration.flaggedPrecision, 0.667);
  assert.equal(stats.calibration.flaggedHumanRate, 0.333);
  assert.equal(stats.calibration.allowedProblemRate, 0.5);
  assert.equal(stats.calibration.insufficientData, true);
  assert.equal(stats.audit.sampled, 1);
  assert.equal(stats.audit.completed, 1);
  assert.equal(stats.audit.completionRate, 1);
});

test('feedback: file persistence is atomic 0600 and survives reload', () => {
  const file = tmpFile('feedback.json');
  const store = createFeedbackStore({ ...silent, filePath: file });
  store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'confirmed-human',
    reviewerId: acct(99), recommendedAction: 'allow', decidedAtMs: NOW
  });
  assert.ok(existsSync(file));
  if (process.platform !== 'win32') {
    assert.equal(statSync(file).mode & 0o777, 0o600);
  }
  const reloaded = createFeedbackStore({ ...silent, filePath: file });
  assert.equal(reloaded.size(), 1);
  assert.equal(reloaded.getRecord(GUILD, acct(1)).label, 'confirmed-human');
  // Delete persists too.
  assert.equal(reloaded.deleteAccount(GUILD, acct(1)), true);
  assert.equal(createFeedbackStore({ ...silent, filePath: file }).size(), 0);
});

test('feedback: corrupt file fails closed and is never overwritten', () => {
  const file = tmpFile('feedback.json');
  writeFileSync(file, '{"version":1,"records":"junk"}');
  assert.throws(
    () => createFeedbackStore({ ...silent, filePath: file }),
    /corrupted|損壞/);
  assert.equal(readFileSync(file, 'utf8'), '{"version":1,"records":"junk"}');

  writeFileSync(file, 'not json at all');
  assert.throws(() => createFeedbackStore({ ...silent, filePath: file }));

  // A record with an unknown field (not our shape) is corrupt.
  writeFileSync(file, JSON.stringify({
    version: 1, guildId: null,
    records: [{
      guildId: GUILD, accountId: acct(1), label: 'unsure',
      status: 'labelled', reviewerId: null, recommendedAction: null,
      riskScore: null, sampledForAudit: false, source: 'admin',
      sampledAtMs: null, decidedAtMs: NOW, firstSeenAtMs: NOW,
      updatedAtMs: NOW, revision: 1, username: 'smuggled'
    }]
  }));
  assert.throws(() => createFeedbackStore({ ...silent, filePath: file }));
});

test('feedback: guild binding, cap, and write-failure rollback', () => {
  const bound = memStore({ guildId: GUILD });
  assert.throws(() => bound.recordLabel({
    guildId: OTHER_GUILD, accountId: acct(1), label: 'unsure'
  }));
  assert.equal(bound.size(), 0);

  const capped = memStore({ maxRecords: 1 });
  capped.recordLabel({ guildId: GUILD, accountId: acct(1), label: 'unsure' });
  assert.throws(() => capped.recordLabel({
    guildId: GUILD, accountId: acct(2), label: 'unsure'
  }), /full|已滿/);

  // filePath under a regular file: the write cannot succeed, the
  // label must roll back and throw instead of pretending to save.
  const blocker = tmpFile('blocker');
  writeFileSync(blocker, 'x');
  const broken = createFeedbackStore({
    ...silent, filePath: join(blocker, 'feedback.json')
  });
  assert.throws(() => broken.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'unsure'
  }), /could not be written|寫不進去/);
  assert.equal(broken.size(), 0);
});

// ------------------------------------------------------------------
// 5. Activity mode roster matching
// ------------------------------------------------------------------

const windowOpts = (extra = {}) => ({
  id: 'orientation-2026',
  guildId: GUILD,
  startsAtMs: NOW,
  endsAtMs: NOW + 4 * HOUR,
  roster: ['A-01', 'A-02', 'B-15'],
  rosterKind: 'seat',
  expectedSources: ['ClassInvite42'],
  joinProvidesSource: true,
  ...extra
});

test('activity: matched join dampens batch only, never auto-allows', () => {
  const state = createActivityWindow(windowOpts());
  const matched = matchActivityJoin(state, {
    guildId: GUILD, joinedAtMs: NOW + HOUR, seat: 'a 01',
    inviteCode: 'ClassInvite42'
  }, { nowMs: NOW + HOUR });
  assert.equal(matched.matched, true);
  assert.equal(matched.effect, 'dampen-batch');
  assert.ok(matched.batchFactor >= 0.6 && matched.batchFactor < 1);
  assert.equal(matched.disposition, 'normal-judgement');
  assert.ok(matched.matchedBy.includes('roster:seat'));
  assert.ok(matched.matchedBy.includes('source'));
});

test('activity: unmatched, wrong source, outside window all judge normally', () => {
  const state = createActivityWindow(windowOpts());
  const cases = [
    { seat: 'Z-99', inviteCode: 'ClassInvite42' }, // not on roster
    { seat: 'A-01', inviteCode: 'SomeOtherInvite' }, // wrong source
    { seat: 'A-01' } // no source presented
  ];
  for (const join of cases) {
    const r = matchActivityJoin(state,
      { guildId: GUILD, joinedAtMs: NOW + HOUR, ...join },
      { nowMs: NOW + HOUR });
    assert.equal(r.matched, false);
    assert.equal(r.batchFactor, 1);
    assert.equal(r.disposition, 'normal-judgement');
  }
  const early = matchActivityJoin(state, {
    guildId: GUILD, joinedAtMs: NOW - HOUR, seat: 'A-01',
    inviteCode: 'ClassInvite42'
  }, { nowMs: NOW - HOUR });
  assert.equal(early.matched, false);
  assert.ok(early.reasons.some(r => r.code === 'outside-window'));

  const otherGuild = matchActivityJoin(state, {
    guildId: OTHER_GUILD, joinedAtMs: NOW + HOUR, seat: 'A-01',
    inviteCode: 'ClassInvite42'
  }, { nowMs: NOW + HOUR });
  assert.equal(otherGuild.matched, false);
  assert.ok(otherGuild.reasons.some(r => r.code === 'guild-mismatch'));
});

test('activity: roster and invite plaintext never enter state', () => {
  const state = createActivityWindow(windowOpts({
    roster: [{ kind: 'name', value: 'Wang Xiao-Ming' }, 'A-01'],
    rosterKind: 'seat'
  }));
  const text = JSON.stringify(serializeActivityWindow(state));
  assert.ok(!text.includes('Wang'));
  assert.ok(!text.includes('Xiao-Ming'));
  assert.ok(!text.includes('A-01'));
  assert.ok(!text.includes('ClassInvite42'));
  assert.deepEqual(parseActivityWindow(text), serializeActivityWindow(state));
  assert.throws(() => parseActivityWindow('{"version":1}'), /corrupted|損壞/);
  const tampered = JSON.parse(text);
  tampered.rosterHashes[0] = 'A-01';
  assert.throws(() => parseActivityWindow(tampered));
});

test('activity: bare time window refused; factor floored; kinds normalize', () => {
  assert.throws(() => createActivityWindow({
    guildId: GUILD, startsAtMs: NOW, endsAtMs: NOW + HOUR
  }), /bare time window|只有時間窗/);
  assert.throws(() => createActivityWindow(windowOpts({
    endsAtMs: NOW - HOUR
  })));
  const floored = createActivityWindow(windowOpts({ batchFactor: 0 }));
  assert.equal(floored.batchFactor, 0.6);
  assert.equal(normalizeActivityEntry('seat', ' a-01 '), 'A01');
  assert.equal(normalizeActivityEntry('invite', ' AbC '), 'AbC'); // case kept
  assert.equal(normalizeActivityEntry('name', '  Wang   Xiao-Ming '),
    'wang xiao-ming');
  assert.equal(normalizeActivityEntry('account', 'not-an-id'), '');
  assert.equal(hashActivityEntry('seat', ''), null);
  assert.equal(activityLabel('seat', 'zh-TW'), '座號');
  assert.match(activityLabel('batch-dampened', 'zh-TW'), /不是自動放行/);
});

test('activity: source-only declaration dampens less than roster match', () => {
  const sourceOnly = createActivityWindow({
    guildId: GUILD, startsAtMs: NOW, endsAtMs: NOW + 4 * HOUR,
    expectedSources: ['ClassInvite42'], joinProvidesSource: true
  });
  const r = matchActivityJoin(sourceOnly, {
    guildId: GUILD, joinedAtMs: NOW + HOUR, inviteCode: 'ClassInvite42'
  }, { nowMs: NOW + HOUR });
  assert.equal(r.matched, true);
  assert.equal(r.rosterMatched, null);
  assert.ok(r.batchFactor > 0.65 && r.batchFactor < 1);
  // Invite codes are case-sensitive.
  const wrongCase = matchActivityJoin(sourceOnly, {
    guildId: GUILD, joinedAtMs: NOW + HOUR, inviteCode: 'classinvite42'
  }, { nowMs: NOW + HOUR });
  assert.equal(wrongCase.matched, false);
});

test('activity: batch factor is share-weighted, reuse loses dampening', () => {
  const state = createActivityWindow(windowOpts());
  const joins = [
    { guildId: GUILD, joinedAtMs: NOW + HOUR, seat: 'A-01', inviteCode: 'ClassInvite42' },
    { guildId: GUILD, joinedAtMs: NOW + HOUR + 1000, seat: 'A-02', inviteCode: 'ClassInvite42' },
    // Same seat again: repeat use, no dampening.
    { guildId: GUILD, joinedAtMs: NOW + HOUR + 2000, seat: 'A-01', inviteCode: 'ClassInvite42' },
    // Raid hiding inside the event: not on the roster.
    { guildId: GUILD, joinedAtMs: NOW + HOUR + 3000, seat: 'X-66', inviteCode: 'ClassInvite42' }
  ];
  const batch = assessActivityBatch(state, joins, { nowMs: NOW + HOUR });
  assert.equal(batch.total, 4);
  assert.equal(batch.matched, 2);
  assert.equal(batch.unmatched, 2);
  assert.equal(batch.reusedRosterEntries, 1);
  assert.equal(batch.matchedShare, 0.5);
  // Half matched at 0.65, half at 1 -> 0.825, never a wave-through.
  assert.equal(batch.batchFactor, 0.825);
  assert.equal(batch.disposition, 'normal-judgement');
  assert.ok(batch.results.every(r => r.disposition === 'normal-judgement'));
  assert.equal(batch.results[2].batchFactor, 1);
  assert.ok(batch.results[2].reasons
    .some(r => r.code === 'roster-entry-reused'));

  const empty = assessActivityBatch(state, [], { nowMs: NOW });
  assert.equal(empty.batchFactor, 1);
  assert.equal(empty.matchedShare, 0);
});

test('activity: keyed roster requires the operator key, fails closed', () => {
  const state = createActivityWindow(windowOpts({ rosterKey: 'operator-secret' }));
  assert.equal(state.keyed, true);
  assert.ok(!JSON.stringify(state).includes('operator-secret'));
  const join = {
    guildId: GUILD, joinedAtMs: NOW + HOUR, seat: 'A-01',
    inviteCode: 'ClassInvite42'
  };
  const noKey = matchActivityJoin(state, join, { nowMs: NOW + HOUR });
  assert.equal(noKey.matched, false);
  assert.equal(noKey.batchFactor, 1);
  assert.ok(noKey.reasons.some(r => r.code === 'key-required'));
  const wrongKey = matchActivityJoin(state, join,
    { nowMs: NOW + HOUR, rosterKey: 'wrong' });
  assert.equal(wrongKey.matched, false);
  const rightKey = matchActivityJoin(state, join,
    { nowMs: NOW + HOUR, rosterKey: 'operator-secret' });
  assert.equal(rightKey.matched, true);
  assert.throws(() => addRosterEntries(state, ['C-01']));
  const grown = addRosterEntries(state, ['C-01'],
    { rosterKey: 'operator-secret' });
  assert.equal(grown.rosterHashes.length, state.rosterHashes.length + 1);
});

test('activity: addRosterEntries is pure and dedups', () => {
  const state = createActivityWindow(windowOpts());
  const before = JSON.stringify(state);
  const grown = addRosterEntries(state, ['A-01', 'C-01', 'c 01']);
  assert.equal(JSON.stringify(state), before);
  assert.equal(grown.rosterHashes.length, state.rosterHashes.length + 1);
  const r = matchActivityJoin(grown, {
    guildId: GUILD, joinedAtMs: NOW + HOUR, seat: 'C-01',
    inviteCode: 'ClassInvite42'
  }, { nowMs: NOW + HOUR });
  assert.equal(r.matched, true);
});


// ------------------------------------------------------------------
// Red-team High fixes (written by Muse): real Discord join shape,
// delete-data tombstone, delete persistence failure, fair quota.
// ------------------------------------------------------------------

test('activity: invite/source declaration refused for Discord joins', () => {
  // GUILD_MEMBER_ADD carries no invite code: declaring an invite
  // gate must fail loudly at declaration, not silently never match.
  assert.throws(() => createActivityWindow({
    guildId: GUILD, startsAtMs: NOW, endsAtMs: NOW + HOUR,
    expectedSources: ['ClassInvite42']
  }), /do not say which invite|不會說用了哪個邀請碼/);
  assert.throws(() => createActivityWindow({
    guildId: GUILD, startsAtMs: NOW, endsAtMs: NOW + HOUR,
    roster: ['A-01'], rosterKind: 'seat',
    expectedSources: ['ClassInvite42']
  }), /do not say which invite|不會說用了哪個邀請碼/);
  assert.throws(() => createActivityWindow({
    guildId: GUILD, startsAtMs: NOW, endsAtMs: NOW + HOUR,
    roster: [{ kind: 'invite', value: 'ClassInvite42' }]
  }), /do not say which invite|不會說用了哪個邀請碼/);
  const seatOnly = createActivityWindow({
    guildId: GUILD, startsAtMs: NOW, endsAtMs: NOW + HOUR,
    roster: ['A-01'], rosterKind: 'seat'
  });
  assert.throws(() => addRosterEntries(seatOnly,
    [{ kind: 'invite', value: 'ClassInvite42' }]),
  /do not say which invite|不會說用了哪個邀請碼/);
});

test('activity: real Discord join shape matches seat via presented name', () => {
  const state = createActivityWindow({
    guildId: GUILD, startsAtMs: NOW, endsAtMs: NOW + 4 * HOUR,
    roster: ['A-01', 'A-02'], rosterKind: 'seat'
  });
  // Exactly what bot/batch-context.js passes for a real join:
  // accountId + username, no seat, no inviteCode.
  for (const name of ['a_01', 'class-a01', 'a-01-student']) {
    const r = matchActivityJoin(state, {
      guildId: GUILD, joinedAtMs: NOW + HOUR,
      accountId: acct(7), name
    }, { nowMs: NOW + HOUR });
    assert.equal(r.matched, true, `username ${name} presents seat A-01`);
    assert.ok(r.matchedBy.includes('roster:seat'));
    assert.ok(r.matchedBy.includes('seat-presented-name'));
    assert.equal(r.disposition, 'normal-judgement');
  }
  const stranger = matchActivityJoin(state, {
    guildId: GUILD, joinedAtMs: NOW + HOUR,
    accountId: acct(8), name: 'random-person'
  }, { nowMs: NOW + HOUR });
  assert.equal(stranger.matched, false);
  assert.equal(stranger.batchFactor, 1);
  assert.deepEqual(seatCandidatesFromName('a_01').includes('A01'), true);
  // Name roster matches global/display names when supplied.
  const byName = createActivityWindow({
    guildId: GUILD, startsAtMs: NOW, endsAtMs: NOW + HOUR,
    roster: ['Wang Xiao-Ming'], rosterKind: 'name'
  });
  const named = matchActivityJoin(byName, {
    guildId: GUILD, joinedAtMs: NOW + 1000, accountId: acct(9),
    name: 'wxm123', globalName: 'Wang Xiao-Ming'
  }, { nowMs: NOW + 1000 });
  assert.equal(named.matched, true);
});

test('activity: legacy source window, no source presented, no dampening', () => {
  const state = createActivityWindow(windowOpts());
  const r = matchActivityJoin(state, {
    guildId: GUILD, joinedAtMs: NOW + HOUR,
    accountId: acct(7), name: 'a_01' // seat presented, invite absent
  }, { nowMs: NOW + HOUR });
  assert.equal(r.matched, false,
    'declared source gate is not silently dropped');
  assert.equal(r.batchFactor, 1);
  assert.ok(r.reasons.some(x => x.code === 'source-not-presented'));
});

test('feedback: per-guild quota, one guild cannot starve another', () => {
  // Total 20 -> per-guild quota 2 by default in multi-guild mode.
  const store = memStore({ maxRecords: 20, auditRate: 1, rng: () => 0 });
  assert.equal(store.maxRecordsPerGuild, 2);
  store.recordLabel({ guildId: GUILD, accountId: acct(1), label: 'unsure' });
  store.recordLabel({ guildId: GUILD, accountId: acct(2), label: 'unsure' });
  assert.throws(() => store.recordLabel({
    guildId: GUILD, accountId: acct(3), label: 'unsure'
  }), /quota is full|配額已滿/);
  // Re-labelling an existing record still works at quota.
  store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'confirmed-human'
  });
  // The other guild is unaffected: label + audit sample both work.
  store.recordLabel({
    guildId: OTHER_GUILD, accountId: acct(1), label: 'unsure'
  });
  const sampled = store.maybeSampleForAudit({
    guildId: OTHER_GUILD, accountId: acct(2),
    recommendedAction: 'allow', nowMs: NOW
  });
  assert.equal(sampled.sampled, true);
  // Quota-full guild: sampling reports, never throws into join path.
  const refused = store.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(9),
    recommendedAction: 'allow', nowMs: NOW
  });
  assert.equal(refused.sampled, false);
  assert.equal(refused.reason, 'guild-quota-full');
  // Explicit quota and single-bound-guild quota.
  assert.equal(memStore({ maxRecords: 20, maxRecordsPerGuild: 5 })
    .maxRecordsPerGuild, 5);
  assert.equal(memStore({ maxRecords: 20, guildId: GUILD })
    .maxRecordsPerGuild, 20);
});

test('feedback: delete-data tombstone blocks old buttons until re-setup', () => {
  const file = tmpFile('feedback.json');
  const store = createFeedbackStore({
    ...silent, filePath: file, auditRate: 1, rng: () => 0
  });
  store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'confirmed-human'
  });
  assert.equal(store.deleteGuild(GUILD, NOW), 1);
  assert.equal(store.size(), 0);
  assert.equal(store.isGuildDeleted(GUILD), true);
  // Old button click after deletion: refused, nothing recreated.
  assert.throws(() => store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'confirmed-problem'
  }), /deleted its VERANTH data|已刪除 VERANTH 資料/);
  assert.equal(store.size(), 0);
  assert.equal(store.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(2),
    recommendedAction: 'allow', nowMs: NOW
  }).reason, 'guild-deleted');
  // Other guild unaffected; tombstone survives reload, no plaintext.
  store.recordLabel({
    guildId: OTHER_GUILD, accountId: acct(1), label: 'unsure'
  });
  assert.ok(!readFileSync(file, 'utf8').includes(GUILD),
    'tombstone stores a hash, not the guild id');
  const reloaded = createFeedbackStore({ ...silent, filePath: file });
  assert.equal(reloaded.isGuildDeleted(GUILD), true);
  assert.throws(() => reloaded.recordLabel({
    guildId: GUILD, accountId: acct(3), label: 'unsure'
  }));
  // Fresh setup clears it; feedback works again.
  assert.equal(reloaded.clearGuildDeletion(GUILD), true);
  reloaded.recordLabel({
    guildId: GUILD, accountId: acct(3), label: 'unsure'
  });
  assert.equal(reloaded.getRecord(GUILD, acct(3)).label, 'unsure');
  // Tombstone is written even with zero labels (old cards may exist).
  const empty = memStore({});
  assert.equal(empty.deleteGuild(GUILD, NOW), 0);
  assert.equal(empty.isGuildDeleted(GUILD), true);
});

test('feedback: delete write failure throws, retry persists', () => {
  const file = tmpFile('feedback.json');
  const store = createFeedbackStore({ ...silent, filePath: file });
  store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'confirmed-human'
  });
  // Replace the file with a directory: rename onto it must fail.
  rmSync(file);
  mkdirSync(file);
  assert.throws(() => store.deleteGuild(GUILD, NOW),
    /Deletion is NOT complete|刪除尚未完成/);
  assert.equal(store.size(), 0, 'in-memory deletion stands');
  assert.equal(store.isDirty(), true);
  assert.equal(store.isGuildDeleted(GUILD), true);
  // Retry after fixing the path: writes land, reload sees deletion.
  rmSync(file, { recursive: true });
  assert.equal(store.deleteGuild(GUILD, NOW), 0);
  assert.equal(store.isDirty(), false);
  const reloaded = createFeedbackStore({ ...silent, filePath: file });
  assert.equal(reloaded.size(), 0);
  assert.equal(reloaded.isGuildDeleted(GUILD), true);
  // deleteAccount has the same honest-failure contract.
  const file2 = tmpFile('feedback2.json');
  const store2 = createFeedbackStore({ ...silent, filePath: file2 });
  store2.recordLabel({ guildId: GUILD, accountId: acct(1), label: 'unsure' });
  rmSync(file2);
  mkdirSync(file2);
  assert.throws(() => store2.deleteAccount(GUILD, acct(1)),
    /Deletion is NOT complete|刪除尚未完成/);
  rmSync(file2, { recursive: true });
  assert.equal(store2.deleteAccount(GUILD, acct(1)), false,
    'retry persists even though record already gone from memory');
  assert.equal(createFeedbackStore({ ...silent, filePath: file2 }).size(), 0);
});

test('guild-store: delete write failure throws, never fake success', () => {
  const file = tmpFile('guilds.json');
  const store = createGuildStore({ filePath: file, ...silent });
  store.setGuild(GUILD, {
    channelId: acct(50), locale: 'en', enabled: true,
    configuredBy: acct(51)
  }, NOW);
  rmSync(file);
  mkdirSync(file);
  assert.throws(() => store.deleteGuild(GUILD),
    /Deletion is NOT complete|刪除尚未完成/);
  assert.equal(store.getGuild(GUILD), null, 'in-memory deletion stands');
  assert.equal(store.isDirty(), true);
  rmSync(file, { recursive: true });
  assert.equal(store.deleteGuild(GUILD), false,
    'retry persists; record was already gone from memory');
  assert.equal(store.isDirty(), false);
  assert.equal(createGuildStore({ filePath: file, ...silent })
    .getGuild(GUILD), null);
});
