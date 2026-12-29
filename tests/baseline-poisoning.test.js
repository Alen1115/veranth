// Baseline poisoning regression tests (written by Muse).
//
// Red-team High: joins recorded during a raid were learned into the
// per-server baseline, so a later identical raid looked normal and
// its anomaly factor dropped (median-of-days flips once raid days
// are the majority; the p75 hourly volume lifts once raid hours
// pass a quarter of the span; a plain pooled share is dominated by
// one huge day on a sparse server). These tests simulate poisoning
// campaigns and assert the next raid is still anomalous, plus the
// guard rails that keep legitimate servers (fan server whose normal
// really is new no-avatar accounts, sparse server, gradual genuine
// change) from being quarantined into uselessness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createBaselineState, observeJoins, assessBaseline, summarizeBaseline
} from '../bot/baseline.js';

const GUILD = '123456789012345678';
const DAY = 86400000;
const HOUR = 3600000;
// Day-aligned "now" (UTC noon) so each simulated day lands in one
// calendar day bucket.
const TODAY = Date.UTC(2026, 11, 30);
const NOW = TODAY + 12 * HOUR;

/**
 * Add `perDay` joins on each of `days` consecutive days ending
 * `endDaysAgo` days before today, spread over `hours` hours.
 */
function addDays(state, {
  endDaysAgo = 1, days = 1, perDay, ageDays = 400, avatar = true,
  hours = 10
}) {
  const joins = [];
  for (let d = endDaysAgo + days - 1; d >= endDaysAgo; d--) {
    for (let i = 0; i < perDay; i++) {
      joins.push({
        joinedAtMs: TODAY - d * DAY + (i % hours) * HOUR,
        accountAgeDays: ageDays,
        hasAvatar: avatar
      });
    }
  }
  return observeJoins(state, joins, NOW);
}

/** Quiet study server: 14 days, 20 old-account joins a day. */
function quietServer() {
  return addDays(createBaselineState({ guildId: GUILD }),
    { endDaysAgo: 1, days: 14, perDay: 20 });
}

const raidBurst = (n = 40) => Array.from({ length: n }, () => ({
  joinedAtMs: NOW, accountAgeDays: 0, hasAvatar: false
}));

test('poisoning: majority raid days cannot redefine normal', () => {
  // 7 normal days, then 8 full raid days (40/hour around the
  // clock, all new no-avatar accounts). Before the guard this
  // flipped the median share to 1 and p75 volume to 40, and the
  // next raid assessed as within-baseline with factor 1.
  let state = addDays(createBaselineState({ guildId: GUILD }),
    { endDaysAgo: 9, days: 7, perDay: 20 });
  state = addDays(state, {
    endDaysAgo: 1, days: 8, perDay: 960, ageDays: 0, avatar: false,
    hours: 24
  });
  const summary = summarizeBaseline(state, { nowMs: NOW });
  assert.equal(summary.quarantinedDays, 8);
  assert.equal(summary.newAccountShare, 0);
  assert.equal(summary.noAvatarShare, 0);
  assert.equal(summary.p75HourlyJoins, 2);
  const again = assessBaseline(state, raidBurst(), { nowMs: NOW });
  assert.equal(again.status, 'ready');
  assert.ok(again.anomalyFactor > 1.5, `factor ${again.anomalyFactor}`);
  const codes = again.reasons.map(r => r.code);
  assert.ok(codes.includes('volume-above-baseline'));
  assert.ok(codes.includes('new-share-above-baseline'));
  assert.ok(codes.includes('anomalous-days-quarantined'));
});

test('poisoning: slow-drip trait poisoning at normal volume is quarantined', () => {
  // No volume anomaly at all: raid joins arrive at the server's
  // usual rate, just all new/no-avatar, for more days than the
  // legitimate history. Volume-only guards would learn this.
  let state = addDays(createBaselineState({ guildId: GUILD }),
    { endDaysAgo: 9, days: 7, perDay: 20 });
  state = addDays(state, {
    endDaysAgo: 1, days: 8, perDay: 20, ageDays: 0, avatar: false
  });
  const summary = summarizeBaseline(state, { nowMs: NOW });
  assert.equal(summary.quarantinedDays, 8);
  assert.equal(summary.newAccountShare, 0);
  const again = assessBaseline(state, raidBurst(), { nowMs: NOW });
  assert.ok(again.anomalyFactor > 1.5, `factor ${again.anomalyFactor}`);
});

test('poisoning: volume-only poisoning with old accounts is quarantined', () => {
  // Attacker uses aged accounts with avatars, so only volume is
  // anomalous; sustained, it used to lift p75 to the raid rate.
  let state = addDays(createBaselineState({ guildId: GUILD }),
    { endDaysAgo: 9, days: 7, perDay: 20 });
  state = addDays(state, {
    endDaysAgo: 1, days: 8, perDay: 960, ageDays: 400, avatar: true,
    hours: 24
  });
  const summary = summarizeBaseline(state, { nowMs: NOW });
  assert.equal(summary.quarantinedDays, 8);
  assert.equal(summary.p75HourlyJoins, 2);
  const volumeBurst = Array.from({ length: 40 }, () => ({
    joinedAtMs: NOW, accountAgeDays: 400, hasAvatar: true
  }));
  const again = assessBaseline(state, volumeBurst, { nowMs: NOW });
  assert.ok(again.anomalyFactor > 1.5, `factor ${again.anomalyFactor}`);
  assert.ok(again.reasons.some(r => r.code === 'volume-above-baseline'));
});

test('poisoning: raid interleaved into legitimate days is quarantined', () => {
  // Legitimate joins keep arriving every day; the raid hides
  // inside the same days for 15 of 28 days.
  let state = addDays(createBaselineState({ guildId: GUILD }),
    { endDaysAgo: 1, days: 28, perDay: 20 });
  state = addDays(state, {
    endDaysAgo: 1, days: 15, perDay: 400, ageDays: 0, avatar: false
  });
  const summary = summarizeBaseline(state, { nowMs: NOW });
  assert.equal(summary.quarantinedDays, 15);
  assert.equal(summary.newAccountShare, 0);
  const again = assessBaseline(state, raidBurst(), { nowMs: NOW });
  assert.ok(again.anomalyFactor > 1.5, `factor ${again.anomalyFactor}`);
});

test('poisoning: gradual share ramp does not creep the baseline to raid-like', () => {
  // Each day a slightly larger share of new/no-avatar joins at
  // normal volume, 0% -> 100% across the whole retention window.
  let state = createBaselineState({ guildId: GUILD });
  for (let d = 28; d >= 1; d--) {
    const newCount = Math.round(20 * (28 - d) / 27);
    state = addDays(state,
      { endDaysAgo: d, days: 1, perDay: 20 - newCount });
    if (newCount > 0) {
      state = addDays(state, {
        endDaysAgo: d, days: 1, perDay: newCount,
        ageDays: 0, avatar: false
      });
    }
  }
  const summary = summarizeBaseline(state, { nowMs: NOW });
  assert.ok(summary.quarantinedDays > 0);
  assert.ok(summary.newAccountShare <= 0.35,
    `baseline new share ${summary.newAccountShare}`);
  const again = assessBaseline(state, raidBurst(), { nowMs: NOW });
  assert.ok(again.anomalyFactor > 1.5, `factor ${again.anomalyFactor}`);
});

test('poisoning: one huge day cannot dominate a sparse server pooled share', () => {
  // Sparse server: 4 joins/day, so no day reaches the median
  // threshold and shares fall back to pooled. One 80-join raid
  // day (below the volume-quarantine slack for a tiny server)
  // used to make the pooled new-account share ~43%.
  let state = addDays(createBaselineState({ guildId: GUILD }),
    { endDaysAgo: 1, days: 28, perDay: 4 });
  state = addDays(state, {
    endDaysAgo: 1, days: 1, perDay: 80, ageDays: 0, avatar: false
  });
  const summary = summarizeBaseline(state, { nowMs: NOW });
  assert.equal(summary.shareMethod, 'pooled');
  assert.ok(summary.newAccountShare <= 0.2,
    `pooled new share ${summary.newAccountShare}`);
  const again = assessBaseline(state, raidBurst(), { nowMs: NOW });
  assert.ok(again.anomalyFactor > 1.5, `factor ${again.anomalyFactor}`);
});

test('poisoning: raid volume does not count toward baseline readiness', () => {
  // One legitimate day plus one huge raid day: readiness must
  // rest on the retained day only (cold start), not be bought
  // with raid joins, and the factor must never drop below 1.
  let state = addDays(createBaselineState({ guildId: GUILD }),
    { endDaysAgo: 2, days: 1, perDay: 20 });
  state = addDays(state, {
    endDaysAgo: 1, days: 1, perDay: 500, ageDays: 0, avatar: false
  });
  const summary = summarizeBaseline(state, { nowMs: NOW });
  assert.equal(summary.quarantinedDays, 1);
  assert.equal(summary.joins, 20);
  assert.equal(summary.newAccountShare, 0);
  const again = assessBaseline(state, raidBurst(), { nowMs: NOW });
  assert.equal(again.status, 'cold-start');
  assert.equal(again.anomalyFactor, 1);
});

test('guard rail: fan server whose normal is new no-avatar accounts is untouched', () => {
  // Quarantine is relative to the server's own lower quartile,
  // never an absolute trait judgement: a server that always
  // looks like this quarantines nothing and is not flagged.
  const state = addDays(createBaselineState({ guildId: GUILD }), {
    endDaysAgo: 1, days: 14, perDay: 20, ageDays: 2, avatar: false
  });
  const summary = summarizeBaseline(state, { nowMs: NOW });
  assert.equal(summary.quarantinedDays, 0);
  assert.equal(summary.newAccountShare, 1);
  const normal = assessBaseline(state, Array.from({ length: 3 }, () => ({
    joinedAtMs: NOW, accountAgeDays: 2, hasAvatar: false
  })), { nowMs: NOW });
  assert.ok(normal.anomalyFactor <= 1.05, `factor ${normal.anomalyFactor}`);
  assert.ok(!normal.reasons.some(
    r => r.code === 'anomalous-days-quarantined'));
});

test('guard rail: clean history quarantines nothing and labels are bilingual', () => {
  const state = quietServer();
  const summary = summarizeBaseline(state, { nowMs: NOW });
  assert.equal(summary.quarantinedDays, 0);
  assert.equal(summary.quarantinedJoins, 0);
  assert.equal(summary.joins, 280);

  let poisoned = addDays(createBaselineState({ guildId: GUILD }),
    { endDaysAgo: 9, days: 7, perDay: 20 });
  poisoned = addDays(poisoned, {
    endDaysAgo: 1, days: 8, perDay: 20, ageDays: 0, avatar: false
  });
  const zh = assessBaseline(poisoned, raidBurst(),
    { nowMs: NOW, locale: 'zh-TW' });
  const reason = zh.reasons.find(
    r => r.code === 'anomalous-days-quarantined');
  assert.ok(reason);
  assert.match(reason.label, /基準線/);
});
