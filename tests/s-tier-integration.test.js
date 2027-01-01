// S-tier integration (written by Muse): delayed recheck wiring,
// baseline/activity batch-factor wiring, feedback buttons/commands
// with permission checks, random audit of allowed accounts, opt-in
// storage config, and per-guild isolation / deletion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createJoinTracker, createBatchContext, applyBatchFactor,
  createFeedbackStore, classifyRecheck, createRecheckScheduler,
  handleComponentInteraction, handleInteraction
} from '../bot/index.js';
import { validateConfig } from '../bot/config.js';
import { buildRecheckUpdateCard } from '../bot/card.js';
import { createGuildStore } from '../bot/guild-store.js';

const GUILD = '123456789012345678';
const GUILD_B = '987654321098765432';
const CHANNEL = '234567890123456789';
const ADMIN = '345678901234567890';
const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);
const silent = { log: () => {}, errorLog: () => {} };
let seq = 0;
function snowflake(daysAgo, base = NOW) {
  const ms = BigInt(Math.floor(base - daysAgo * 86400000 - 1420070400000));
  return String((ms << 22n) | BigInt(++seq));
}
const member = (username, daysAgo = 400, opts = {}) => ({
  guild_id: opts.guildId ?? GUILD,
  pending: false,
  user: {
    id: opts.id ?? snowflake(daysAgo),
    username,
    global_name: username,
    avatar: 'abc',
    bot: false,
    public_flags: 64,
    discriminator: '0'
  }
});
const assessment = (accountId, action, coordinationRisk, extra = {}) => ({
  accountId, recommendedAction: action, trustScore: 60,
  automationRisk: 10, coordinationRisk, confidence: 50,
  clusterSize: 1, reasons: [], ...extra
});
const cardText = card => JSON.stringify(card);

test('recheck: provisional card, injectable timer, unchanged summary deduped', async () => {
  const timers = [];
  let current = assessment(null, 'allow', 10);
  const tracker = createJoinTracker({
    ...silent, locale: 'en',
    assessBatch: accounts => ({
      assessments: accounts.map(a => ({ ...current, accountId: a.id }))
    }),
    setTimeoutImpl: (fn, ms) => {
      const timer = { fn, ms, cleared: false, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeoutImpl: timer => { if (timer) timer.cleared = true; },
    nowImpl: () => NOW,
    recheckSummaryDelayMs: 1000
  });
  const cards = [];
  const postCard = async card => { cards.push(card); return { ok: true }; };
  const joined = member('calm-person');
  const result = await tracker.handle(joined, postCard, NOW);
  assert.equal(result.recommendedAction, 'allow');
  assert.match(cardText(cards[0]), /provisional/);
  assert.match(cardText(cards[0]), /10 minutes, 1 hour and 24 hours/);
  assert.equal(tracker.recheckPendingCount(), 1);
  // One scheduler timer for the first stage (10 minutes), not per join.
  assert.ok(timers.some(timer => timer.ms === 10 * 60 * 1000));

  await tracker.runDueRechecks(NOW + 10 * 60 * 1000);
  assert.equal(cards.length, 1, 'unchanged recheck posts no card yet');
  await tracker.flushRecheckSummaries();
  assert.equal(cards.length, 2);
  assert.match(cardText(cards[1]), /recheck summary \(rechecked\)/i);
  assert.match(cardText(cards[1]), /Unchanged: 1/);
  // Flushing again cannot repost the same summary (dedupe/no flood).
  await tracker.flushRecheckSummaries();
  assert.equal(cards.length, 2);
  tracker.reset();
});

test('recheck: cluster forming after provisional card posts cluster update', async () => {
  let phase = 0;
  const tracker = createJoinTracker({
    ...silent, locale: 'zh-TW',
    assessBatch: accounts => ({
      assessments: accounts.map(a => phase === 0
        ? assessment(a.id, 'allow', 10)
        : assessment(a.id, 'review', 78, { clusterSize: 6 }))
    }),
    nowImpl: () => NOW
  });
  const cards = [];
  const postCard = async card => { cards.push(card); return { ok: true }; };
  await tracker.handle(member('early-one'), postCard, NOW);
  assert.match(cardText(cards[0]), /暫定/);
  phase = 1;
  const results = await tracker.runDueRechecks(NOW + 10 * 60 * 1000);
  assert.equal(results[0].result.outcome, 'cluster-formed');
  assert.equal(cards.length, 2);
  assert.match(cardText(cards[1]), /群集更新（已複評）/);
  tracker.reset();
});

test('recheck: human group downgrade/withdraw classification and card', async () => {
  assert.equal(classifyRecheck(
    { action: 'review', coordinationRisk: 75, cluster: true },
    { action: 'allow', coordinationRisk: 12, cluster: false }
  ).outcome, 'withdraw');
  assert.equal(classifyRecheck(
    { action: 'review', coordinationRisk: 75, cluster: true },
    { action: 'challenge', coordinationRisk: 40, cluster: false }
  ).outcome, 'downgrade');
  const card = buildRecheckUpdateCard({
    outcome: 'withdraw', stageLabel: '24 小時',
    accountId: '123456789012345679', displayName: 'student',
    actionFrom: 'review', actionTo: 'allow',
    coordinationFrom: 75, coordinationTo: 12
  }, NOW, 'zh-TW');
  assert.match(cardText(card), /先前警示撤回/);
  assert.match(cardText(card), /請解除/);

  // Tracker wiring: flagged at join, calm at the 10-minute recheck,
  // while the original cohort is still inside its 30-minute window
  // and can actually be re-measured. (Written by Muse: this used
  // to run at 24h, where the cohort has expired out of the input —
  // withdrawing there was the cohort-expiry bug, see the regression
  // test below.)
  let phase = 0;
  const tracker = createJoinTracker({
    ...silent, locale: 'en',
    assessBatch: accounts => ({
      assessments: accounts.map(a => phase === 0
        ? assessment(a.id, 'review', 75, { clusterSize: 5 })
        : assessment(a.id, 'allow', 10))
    }),
    nowImpl: () => NOW
  });
  const cards = [];
  const postCard = async c => { cards.push(c); return { ok: true }; };
  await tracker.handle(member('class-student', 2), postCard, NOW);
  phase = 1;
  await tracker.runDueRechecks(NOW + 10 * 60 * 1000);
  assert.ok(cards.some(c => /earlier warning withdrawn/.test(cardText(c))));
  tracker.reset();
});

test('recheck scheduler: stages advance once, guild cancel isolates', async () => {
  const seen = [];
  const scheduler = createRecheckScheduler({
    stagesMs: [1000, 2000],
    setTimeoutImpl: () => ({ unref() {} }),
    clearTimeoutImpl: () => {},
    now: () => 0,
    onDue: async (record, stageMs) => { seen.push([record.key, stageMs]); }
  });
  scheduler.schedule({ key: 'a', guildId: GUILD, joinedAtMs: 0 });
  scheduler.schedule({ key: 'b', guildId: GUILD_B, joinedAtMs: 0 });
  assert.equal(scheduler.cancelGuild(GUILD_B), 1);
  await scheduler.runDue(1000);
  await scheduler.runDue(1000);
  assert.deepEqual(seen, [['a', 1000]], 'stage runs exactly once');
  await scheduler.runDue(2000);
  assert.deepEqual(seen, [['a', 1000], ['a', 2000]]);
  assert.equal(scheduler.pendingCount(), 0);
});

test('batch factor: only coordination moves, never block, never auto-allow', () => {
  const raised = applyBatchFactor(
    assessment('x', 'allow', 40, { trustScore: 88 }), 3);
  assert.equal(raised.assessment.coordinationRisk, 100);
  assert.equal(raised.assessment.recommendedAction, 'review');
  assert.equal(raised.assessment.trustScore, 88);
  const lowered = applyBatchFactor(
    assessment('x', 'review', 80), 0.65);
  assert.equal(lowered.assessment.coordinationRisk, 52);
  assert.equal(lowered.assessment.recommendedAction, 'challenge');
  const flagged = applyBatchFactor(
    assessment('x', 'challenge', 60), 0.5);
  assert.equal(flagged.assessment.recommendedAction, 'challenge',
    'dampening never creates an allow');
  const blocked = applyBatchFactor(
    assessment('x', 'block', 90), 0.5);
  assert.equal(blocked.assessment.recommendedAction, 'block');
});

test('baseline wiring: cold start adjusts nothing, assess before observe', async () => {
  const batchContext = createBatchContext({ locale: 'en', ...silent });
  const tracker = createJoinTracker({
    ...silent, locale: 'en', batchContext,
    assessBatch: accounts => ({
      assessments: accounts.map(a => assessment(a.id, 'challenge', 60))
    }),
    nowImpl: () => NOW
  });
  const cards = [];
  const result = await tracker.handle(
    member('first-join'), async c => { cards.push(c); }, NOW);
  assert.equal(result.coordinationRisk, 60, 'cold start: factor exactly 1');
  assert.equal(result.batchContext.baseline.status, 'cold-start');
  assert.match(cardText(cards[0]), /cold start never adjusts/);
  assert.equal(batchContext.baselineStatus(GUILD).joins, 1,
    'join observed into baseline after assessment');
  tracker.reset();
});

test('activity wiring: roster match dampens batch only, unmatched normal', async () => {
  const batchContext = createBatchContext({ locale: 'en', ...silent });
  const matched = member('student-seat', 1);
  batchContext.declareActivity(GUILD, {
    startsAtMs: NOW - 1000, endsAtMs: NOW + 3600000,
    roster: [{ kind: 'account', value: matched.user.id }]
  });
  const tracker = createJoinTracker({
    ...silent, locale: 'en', batchContext,
    assessBatch: accounts => ({
      assessments: accounts.map(a => assessment(a.id, 'review', 80))
    }),
    nowImpl: () => NOW
  });
  const cards = [];
  const postCard = async c => { cards.push(c); return { ok: true }; };
  const hit = await tracker.handle(matched, postCard, NOW);
  assert.equal(hit.coordinationRisk, 52);
  assert.equal(hit.recommendedAction, 'challenge',
    'matched roster lowers review to challenge, never allow');
  assert.match(cardText(cards[0]), /not an automatic allow/);
  const miss = await tracker.handle(
    member('stranger', 1), postCard, NOW + 1000);
  assert.equal(miss.coordinationRisk, 80);
  assert.equal(miss.recommendedAction, 'review');
  tracker.reset();
});

test('feedback buttons: permission, guild binding, record only', async () => {
  const feedbackStore = createFeedbackStore({ ...silent });
  const replies = [];
  const deps = {
    fetchImpl: async (url, opts) => {
      replies.push(JSON.parse(opts.body));
      return { ok: true, status: 200 };
    },
    now: () => NOW, ...silent
  };
  const accountId = snowflake(10);
  const interaction = permissions => ({
    id: '456789012345678901', token: 'a'.repeat(40), type: 3,
    guild_id: GUILD, channel_id: CHANNEL,
    member: { user: { id: ADMIN }, permissions },
    data: {
      custom_id: `veranth:fb:v1:confirmed-human:${GUILD}:` +
        `${accountId}:review:700`
    }
  });
  const denied = await handleComponentInteraction(interaction('0'), {
    feedbackStore, locale: 'en', guildId: GUILD,
    channelId: CHANNEL, deps
  });
  assert.equal(denied.reason, 'no-permission');
  assert.equal(feedbackStore.size(), 0);
  const recorded = await handleComponentInteraction(
    interaction(String(1n << 5n)), {
      feedbackStore, locale: 'en', guildId: GUILD,
      channelId: CHANNEL, deps
    });
  assert.equal(recorded.reason, 'feedback');
  assert.equal(feedbackStore.getRecord(GUILD, accountId).label,
    'confirmed-human');
  assert.match(replies.at(-1).data.content, /Record only/);
  assert.equal(replies.at(-1).data.flags, 64, 'ephemeral reply');
  // Wrong channel binding (self-hosted) records nothing new.
  const wrong = interaction(String(1n << 3n));
  wrong.channel_id = '999999999999999999';
  wrong.data.custom_id = wrong.data.custom_id.replace(
    'confirmed-human', 'confirmed-problem');
  const refused = await handleComponentInteraction(wrong, {
    feedbackStore, locale: 'en', guildId: GUILD,
    channelId: CHANNEL, deps
  });
  assert.equal(refused.reason, 'guild-mismatch');
  assert.equal(feedbackStore.getRecord(GUILD, accountId).label,
    'confirmed-human');
});

test('audit: sampled allowed account gets audit card with buttons', async () => {
  const feedbackStore = createFeedbackStore({
    auditRate: 1, rng: () => 0, ...silent
  });
  const tracker = createJoinTracker({
    ...silent, locale: 'en', feedbackStore,
    assessBatch: accounts => ({
      assessments: accounts.map(a => assessment(a.id, 'allow', 5,
        { trustScore: 95 }))
    }),
    nowImpl: () => NOW
  });
  const cards = [];
  const joined = member('allowed-person');
  await tracker.handle(
    joined, async c => { cards.push(c); return { ok: true }; }, NOW);
  assert.equal(cards.length, 2, 'join card + audit card');
  assert.match(cardText(cards[0]), /Confirmed problem/);
  assert.ok(cards[0].components?.[0]?.components?.length === 3);
  assert.match(cardText(cards[1]), /random audit/i);
  assert.equal(feedbackStore.pendingAudits(GUILD, NOW).length, 1);
  tracker.reset();
});

test('official commands: feedback, stats, activity declare/clear', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-s-tier-'));
  const guildStore = createGuildStore({
    filePath: join(dir, 'guilds.json'), ...silent
  });
  guildStore.setGuild(GUILD, {
    channelId: CHANNEL, locale: 'en', enabled: true,
    configuredBy: ADMIN
  }, NOW);
  const feedbackStore = createFeedbackStore({ ...silent });
  const batchContext = createBatchContext({ locale: 'en', ...silent });
  const replies = [];
  const deps = {
    fetchImpl: async (url, opts) => {
      replies.push(JSON.parse(opts.body));
      return { ok: true, status: 200 };
    },
    now: () => NOW, ...silent
  };
  const command = (sub, options = []) => ({
    id: '456789012345678901', token: 'a'.repeat(40), type: 2,
    guild_id: GUILD,
    member: { user: { id: ADMIN }, permissions: String(1n << 5n) },
    data: { name: 'veranth', options: [{ name: sub, type: 1, options }] }
  });
  const ctx = {
    token: 'x'.repeat(50), guildStore, trackers: {},
    locale: 'en', deps, feedbackStore, batchContext, recheck: true
  };
  const accountId = snowflake(30);
  const fb = await handleInteraction(command('feedback', [
    { name: 'user', value: accountId },
    { name: 'label', value: 'confirmed-problem' }
  ]), ctx);
  assert.equal(fb.reason, 'feedback');
  assert.match(replies.at(-1).data.content, /Record only/);
  const stats = await handleInteraction(command('feedback-stats'), ctx);
  assert.equal(stats.reason, 'feedback-stats');
  assert.match(replies.at(-1).data.content, /confirmed problem 1/);
  const act = await handleInteraction(command('activity', [
    { name: 'hours', value: 2 },
    { name: 'roster', value: 'A-01,A-02' },
    { name: 'roster-kind', value: 'seat' }
  ]), ctx);
  assert.equal(act.reason, 'activity');
  assert.equal(batchContext.listActivity(GUILD, NOW).length, 1);
  assert.match(replies.at(-1).data.content, /never an automatic allow/);
  const cleared = await handleInteraction(command('activity-clear'), ctx);
  assert.equal(cleared.removed, 1);
  // Non-admin cannot label.
  const noPerm = command('feedback', [
    { name: 'user', value: accountId },
    { name: 'label', value: 'confirmed-human' }
  ]);
  noPerm.member.permissions = '0';
  const denied = await handleInteraction(noPerm, ctx);
  assert.equal(denied.reason, 'no-permission');
  assert.equal(feedbackStore.getRecord(GUILD, accountId).label,
    'confirmed-problem');
});

test('config: new storage opt-in off by default, official per-guild allowed', () => {
  const base = {
    DISCORD_BOT_TOKEN: 'x'.repeat(50),
    VERANTH_ADMIN_CHANNEL_ID: CHANNEL, VERANTH_GUILD_ID: GUILD
  };
  const cfg = validateConfig(base);
  assert.equal(cfg.recheck, true);
  assert.equal(cfg.baselineFile, null);
  assert.equal(cfg.feedbackFile, null);
  assert.equal(cfg.activityFile, null);
  assert.equal(validateConfig({ ...base, VERANTH_RECHECK: 'off' }).recheck,
    false);
  assert.throws(() => validateConfig({
    ...base, VERANTH_FEEDBACK_AUDIT_RATE: '0.5'
  }), /VERANTH_FEEDBACK_FILE/);
  const official = validateConfig({
    DISCORD_BOT_TOKEN: 'x'.repeat(50), VERANTH_MODE: 'official',
    VERANTH_GUILD_STORE_FILE: './guilds.json',
    VERANTH_BASELINE_FILE: './baseline.json',
    VERANTH_FEEDBACK_FILE: './feedback.json',
    VERANTH_ACTIVITY_FILE: './activity.json'
  });
  assert.match(official.baselineFile, /baseline\.json$/);
  assert.match(official.feedbackFile, /feedback\.json$/);
});

test('persistence: per-guild isolation, reload, delete one guild only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-s-tier-'));
  const baselineFile = join(dir, 'baseline.json');
  const activityFile = join(dir, 'activity.json');
  const ctx = createBatchContext({
    baselineFile, activityFile, locale: 'en', ...silent
  });
  // Reload pruning uses the real clock, so this persistence case
  // must use a current window instead of the fixed NOW fixture.
  const persistNow = Date.now();
  for (const guildId of [GUILD, GUILD_B]) {
    ctx.assessJoin({
      guildId, member: member('someone', 400, { guildId }),
      joins: [], nowMs: persistNow
    });
    ctx.declareActivity(guildId, {
      startsAtMs: persistNow, endsAtMs: persistNow + 3600000,
      roster: ['A-01'], rosterKind: 'seat'
    });
  }
  ctx.flush(persistNow);
  const activityText = readFileSync(activityFile, 'utf8');
  assert.doesNotMatch(activityText, /A-01/, 'roster plaintext never stored');
  const reloaded = createBatchContext({
    baselineFile, activityFile, locale: 'en', ...silent
  });
  assert.equal(reloaded.baselineStatus(GUILD).joins, 1);
  assert.equal(reloaded.listActivity(GUILD_B, persistNow).length, 1);
  reloaded.deleteGuild(GUILD);
  assert.equal(reloaded.baselineStatus(GUILD), null);
  assert.equal(reloaded.listActivity(GUILD, persistNow).length, 0);
  assert.equal(reloaded.baselineStatus(GUILD_B).joins, 1,
    'other guild untouched');
});

// Regression (written by Muse, red-team High): cohort expiry must
// not auto-withdraw a warning. Past the 30-minute cohort window
// the original batch is out of the assessment input, so a calm
// recheck score is insufficient data, not exoneration.
test('recheck regression: expired cohort holds warning, labels summary', async () => {
  // Unit classification: softening blocked, escalation still allowed.
  const held = classifyRecheck(
    { action: 'review', coordinationRisk: 75, cluster: true },
    { action: 'allow', coordinationRisk: 10, cluster: false,
      cohortExpired: true, dataSufficient: false });
  assert.equal(held.outcome, 'insufficient-data');
  assert.equal(held.actionTo, 'review', 'warning maintained');
  assert.equal(held.measuredActionTo, 'allow');
  assert.equal(held.coordinationTo, 75);
  assert.equal(held.heldDueToInsufficientData, true);
  assert.equal(held.material, false, 'summary only, no per-join flood');
  assert.deepEqual(held.effectiveCurrent,
    { action: 'review', coordinationRisk: 75, cluster: true });
  const downgradeHeld = classifyRecheck(
    { action: 'block', coordinationRisk: 90, cluster: true },
    { action: 'challenge', coordinationRisk: 30, cluster: false,
      dataSufficient: false });
  assert.equal(downgradeHeld.outcome, 'insufficient-data');
  assert.equal(downgradeHeld.actionTo, 'block');
  const escalated = classifyRecheck(
    { action: 'challenge', coordinationRisk: 55, cluster: false },
    { action: 'review', coordinationRisk: 80, cluster: true,
      cohortExpired: true, dataSufficient: false });
  assert.equal(escalated.outcome, 'cluster-formed',
    'positive new evidence still escalates on insufficient data');
  assert.equal(escalated.dataSufficient, false);
  // Sufficient data still withdraws (human-group softening intact).
  assert.equal(classifyRecheck(
    { action: 'review', coordinationRisk: 75, cluster: true },
    { action: 'allow', coordinationRisk: 10, cluster: false,
      dataSufficient: true }).outcome, 'withdraw');

  // Tracker wiring: flagged at join, calm mock afterwards; stages
  // past the cohort window must hold the warning and label it.
  let phase = 0;
  const tracker2 = createJoinTracker({
    ...silent, locale: 'zh-TW',
    assessBatch: accounts => ({
      assessments: accounts.map(a => phase === 0
        ? assessment(a.id, 'review', 75, { clusterSize: 5 })
        : assessment(a.id, 'allow', 10))
    }),
    nowImpl: () => NOW,
    recheckStagesMs: [3600000, 24 * 3600000],
    recheckSummaryDelayMs: 1000
  });
  const cards2 = [];
  await tracker2.handle(member('raid-account-2', 1),
    async c => { cards2.push(c); return { ok: true }; }, NOW);
  phase = 1;
  const heldResults = await tracker2.runDueRechecks(NOW + 24 * 3600000);
  assert.deepEqual(heldResults.map(r => r.result.outcome),
    ['insufficient-data', 'insufficient-data'],
    'both expiry stages hold against the original warning');
  assert.ok(heldResults.every(r => r.result.actionTo === 'review'));
  await tracker2.flushRecheckSummaries();
  const summaryText = cards2.map(cardText).join('\n');
  assert.match(summaryText, /複評資料不足 — 警示維持/);
  assert.match(summaryText, /沒有被降級或撤回/);
  assert.doesNotMatch(summaryText, /先前警示撤回/);
  tracker2.reset();
});

// Regression (written by Muse, red-team High): a sub-1 baseline /
// activity factor must not downgrade a harm-driven review; only
// batch/cohort-driven reviews may be dampened.
test('batch factor regression: harm-driven review is never dampened', () => {
  const harmCases = [
    { harmEvidence: true },
    { abuseRisk: 72 },
    { abuseRisk: 36 },
    { scopeViolationRisk: 62 },
    { behaviorChange: 70 },
    { takeoverRisk: 82 },
    { beneficiaryConcentration: 70, joinOnlyEvidence: false },
    { reasons: [{ code: 'reports-upheld', direction: 'risk' }] },
    { reasons: [{ code: 'beneficiary-concentration', direction: 'risk' }],
      joinOnlyEvidence: false }
  ];
  for (const extra of harmCases) {
    const applied = applyBatchFactor(
      assessment('x', 'review', 80, extra), 0.5);
    assert.equal(applied.assessment.recommendedAction, 'review',
      `harm case ${JSON.stringify(extra)} stays review`);
    assert.equal(applied.harmDriven, true);
    assert.equal(applied.dampeningHeld, 'harm-evidence');
  }
  // Derived beneficiary on join-only evidence is cohort evidence,
  // so a batch-driven review may still be dampened.
  const derived = applyBatchFactor(
    assessment('x', 'review', 80,
      { beneficiaryConcentration: 70, joinOnlyEvidence: true }), 0.5);
  assert.equal(derived.assessment.recommendedAction, 'challenge');
  assert.equal(derived.dampeningHeld, null);
  // Batch-only review still dampens (activity/baseline purpose).
  const batchOnly = applyBatchFactor(assessment('x', 'review', 80), 0.65);
  assert.equal(batchOnly.assessment.recommendedAction, 'challenge');
  assert.equal(batchOnly.batchDriven, true);
  // Cluster-path review (coordination below 68) is cohort-driven.
  const clusterPath = applyBatchFactor(
    assessment('x', 'review', 60,
      { clusterRisk: 80, cumulativeEvidence: 75 }), 0.5);
  assert.equal(clusterPath.assessment.recommendedAction, 'challenge');
  // Review with no batch evidence behind it is not dampened either.
  const notBatch = applyBatchFactor(assessment('x', 'review', 50), 0.5);
  assert.equal(notBatch.assessment.recommendedAction, 'review');
  assert.equal(notBatch.dampeningHeld, 'not-batch-driven');
});

test('activity regression: roster match cannot dampen harm review', async () => {
  const batchContext = createBatchContext({ locale: 'en', ...silent });
  const matched = member('roster-but-harm', 1);
  batchContext.declareActivity(GUILD, {
    startsAtMs: NOW - 1000, endsAtMs: NOW + 3600000,
    roster: [{ kind: 'account', value: matched.user.id }]
  });
  const tracker = createJoinTracker({
    ...silent, locale: 'en', batchContext,
    assessBatch: accounts => ({
      assessments: accounts.map(a => assessment(a.id, 'review', 80,
        { harmEvidence: true, abuseRisk: 72 }))
    }),
    nowImpl: () => NOW
  });
  const result = await tracker.handle(
    matched, async () => ({ ok: true }), NOW);
  assert.equal(result.recommendedAction, 'review',
    'declared activity explains the batch, not the harm evidence');
  tracker.reset();
});


// Red-team High fixes (written by Muse): old buttons after
// delete-data, invite declaration refusal, seat via presented name,
// delete persistence failure surfaced instead of fake success.
test('red-team: old feedback button after delete-data cannot resurrect', async () => {
  const feedbackStore = createFeedbackStore({ ...silent });
  const replies = [];
  const deps = {
    fetchImpl: async (url, opts) => {
      replies.push(JSON.parse(opts.body));
      return { ok: true, status: 200 };
    },
    now: () => NOW, ...silent
  };
  const accountId = snowflake(10);
  const button = () => ({
    id: '456789012345678901', token: 'a'.repeat(40), type: 3,
    guild_id: GUILD, channel_id: CHANNEL,
    member: { user: { id: ADMIN }, permissions: String(1n << 5n) },
    data: {
      custom_id: `veranth:fb:v1:confirmed-human:${GUILD}:` +
        `${accountId}:review:700`
    }
  });
  const ctx = {
    feedbackStore, locale: 'en', guildId: GUILD,
    channelId: CHANNEL, deps
  };
  assert.equal((await handleComponentInteraction(button(), ctx)).reason,
    'feedback');
  assert.equal(feedbackStore.size(), 1);
  feedbackStore.deleteGuild(GUILD, NOW);
  assert.equal(feedbackStore.size(), 0);
  const stale = await handleComponentInteraction(button(), ctx);
  assert.equal(stale.reason, 'error',
    'old button after delete-data records nothing');
  assert.equal(feedbackStore.size(), 0, 'label not resurrected');
  assert.match(replies.at(-1).data.content,
    /deleted its VERANTH data|已刪除/);
  // Fresh setup clears the tombstone; new feedback works again.
  feedbackStore.clearGuildDeletion(GUILD);
  assert.equal((await handleComponentInteraction(button(), ctx)).reason,
    'feedback');
});

test('red-team: activity invite refused, seat matches real join name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-s-tier-'));
  const guildStore = createGuildStore({
    filePath: join(dir, 'guilds.json'), ...silent
  });
  guildStore.setGuild(GUILD, {
    channelId: CHANNEL, locale: 'en', enabled: true,
    configuredBy: ADMIN
  }, NOW);
  const batchContext = createBatchContext({ locale: 'en', ...silent });
  const replies = [];
  const deps = {
    fetchImpl: async (url, opts) => {
      replies.push(JSON.parse(opts.body));
      return { ok: true, status: 200 };
    },
    now: () => NOW, ...silent
  };
  const command = (sub, options = []) => ({
    id: '456789012345678901', token: 'a'.repeat(40), type: 2,
    guild_id: GUILD,
    member: { user: { id: ADMIN }, permissions: String(1n << 5n) },
    data: { name: 'veranth', options: [{ name: sub, type: 1, options }] }
  });
  const ctx = {
    token: 'test-token', guildStore, trackers: {},
    locale: 'en', deps, feedbackStore: null, batchContext,
    recheck: true
  };
  // Invite-only declaration: Discord joins carry no invite code, so
  // this is refused with an explanation instead of never matching.
  const invite = await handleInteraction(command('activity', [
    { name: 'hours', value: 2 },
    { name: 'invite', value: 'ClassInvite42' }
  ]), ctx);
  assert.equal(invite.reason, 'bad-activity'); // invite option removed: honest refusal (Muse)
  assert.match(replies.at(-1).data.content,
    /do not say which invite|不會說用了哪個邀請碼/);
  assert.equal(batchContext.listActivity(GUILD, NOW).length, 0,
    'nothing declared');
  // Seat roster declares, and a real join (username only, no seat
  // field) matches when the student presents the seat in the name.
  const seat = await handleInteraction(command('activity', [
    { name: 'hours', value: 2 },
    { name: 'roster', value: 'A-01,A-02' },
    { name: 'roster-kind', value: 'seat' }
  ]), ctx);
  assert.equal(seat.reason, 'activity');
  const joined = member('a_01', 1);
  const assessed = batchContext.assessJoin({
    guildId: GUILD, member: joined, joins: [], nowMs: NOW + 1000
  });
  assert.equal(assessed.activity.matched, true,
    'seat matched from presented username on the real join path');
  assert.ok(assessed.activityFactor < 1);
  const stranger = batchContext.assessJoin({
    guildId: GUILD, member: member('someone-else', 1),
    joins: [], nowMs: NOW + 2000
  });
  assert.equal(stranger.activity.matched, false);
  assert.equal(stranger.activityFactor, 1);
});

test('red-team: delete-data write failure replies failure, not deleted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-s-tier-'));
  const guildFile = join(dir, 'guilds.json');
  const guildStore = createGuildStore({ filePath: guildFile, ...silent });
  guildStore.setGuild(GUILD, {
    channelId: CHANNEL, locale: 'en', enabled: true,
    configuredBy: ADMIN
  }, NOW);
  const replies = [];
  const deps = {
    fetchImpl: async (url, opts) => {
      replies.push(JSON.parse(opts.body));
      return { ok: true, status: 200 };
    },
    now: () => NOW, ...silent
  };
  const command = sub => ({
    id: '456789012345678901', token: 'a'.repeat(40), type: 2,
    guild_id: GUILD,
    member: { user: { id: ADMIN }, permissions: String((1n << 5n) | (1n << 3n)) }, // Manage Server + Administrator (delete-data requires Administrator since v0.14.0)
    data: { name: 'veranth', options: [{ name: sub, type: 1, options: [] }] }
  });
  const ctx = {
    token: 'test-token', guildStore, trackers: {},
    locale: 'en', deps, feedbackStore: null,
    batchContext: null, recheck: true
  };
  rmSync(guildFile);
  mkdirSync(guildFile); // persist rename onto a directory fails
  const failed = await handleInteraction(command('delete-data'), ctx);
  assert.equal(failed.reason, 'error');
  assert.match(replies.at(-1).data.content,
    /Deletion is NOT complete|刪除尚未完成/);
  assert.doesNotMatch(replies.at(-1).data.content, /🗑️ Deleted/);
  // Retry after fixing the path completes the deletion.
  rmSync(guildFile, { recursive: true });
  const retried = await handleInteraction(command('delete-data'), ctx);
  assert.equal(retried.reason, 'delete-data');
  assert.equal(guildStore.isDirty(), false);
});
