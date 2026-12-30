// Red-team route 1 regression tests (written by Muse):
// official-mode denial-of-service / fairness findings.
//
//  1. Activity windows had only per-guild caps (20 windows x
//     10,000 hashes in one guild, unbounded guilds) — a 256 MB
//     free host could be OOMed by declarations alone; matching
//     re-validated + re-sorted every roster hash on every join;
//     expiry pruning scanned every guild on every join; used-entry
//     hashes leaked on activity-clear and were keyed by activity
//     id alone, so guilds sharing an id shared seats.
//  2. /veranth feedback, feedback-stats, activity and
//     activity-clear ran without setup: a guild that never opted
//     in (or disabled / deleted its data) could still store
//     feedback labels and activity rosters.
//  3. One guild could starve the rest: burst summaries retried
//     forever (full assessment each retry), rechecks evicted
//     other guilds' records at the global cap, tracker eviction
//     dropped a victim's whole cohort for one-join churn guilds,
//     and one channel could fill the whole card-post queue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createBatchContext, createFeedbackStore, createJoinTracker,
  handleComponentInteraction, handleInteraction,
  postToAdminChannel, resetCardPostState,
  ACTIVITY_MAX_HASHES_PER_GUILD, ACTIVITY_MAX_WINDOWS_TOTAL,
  BURST_SUMMARY_MAX_RETRIES, RECHECK_MAX_PER_GUILD,
  MAX_QUEUED_CARDS_PER_CHANNEL
} from '../bot/index.js';
import { createActivityWindow, matchActivityJoin }
  from '../bot/activity-mode.js';
import { createGuildStore } from '../bot/guild-store.js';

const TOKEN = 'x'.repeat(60);
const GUILD = '223456789012345678';
const GUILD_B = '323456789012345678';
const CHAN = '123456789012345678';
const CHAN_B = '423456789012345678';
const ADMIN = '623456789012345678';
const silent = { log: () => {}, errorLog: () => {} };
let seq = 0;
const nextId = prefix => String(BigInt(prefix) + BigInt(++seq));
const guildId = n => String(200000000000000000n + BigInt(n));
const member = (gid, username = 'newcomer') => ({
  guild_id: gid,
  pending: false,
  user: {
    id: nextId('723456789012345678'), username,
    global_name: username, avatar: 'abc',
    bot: false, public_flags: 64, discriminator: '0'
  }
});
const stubAssess = accounts => ({
  assessments: accounts.map(a => ({
    accountId: a.id, recommendedAction: 'allow', trustScore: 90,
    automationRisk: 0, coordinationRisk: 0, confidence: 50,
    reasons: []
  }))
});

// --- 1. activity global budget --------------------------------------

test('route1: per-guild activity hash quota refuses whole, stores nothing extra', () => {
  const ctx = createBatchContext({ locale: 'en', ...silent });
  const now = Date.now();
  const roster = Array.from(
    { length: ACTIVITY_MAX_HASHES_PER_GUILD + 1 },
    (_, i) => `student-${i}`);
  assert.throws(() => ctx.declareActivity(GUILD, {
    startsAtMs: now, endsAtMs: now + 3600000, roster
  }), /per server|每個伺服器/);
  assert.equal(ctx.stats().activityWindows, 0, 'nothing stored');
  ctx.declareActivity(GUILD, {
    startsAtMs: now, endsAtMs: now + 3600000,
    roster: roster.slice(0, ACTIVITY_MAX_HASHES_PER_GUILD)
  });
  assert.equal(ctx.stats().activityHashes, ACTIVITY_MAX_HASHES_PER_GUILD);
  assert.throws(() => ctx.declareActivity(GUILD, {
    startsAtMs: now, endsAtMs: now + 3600000, roster: ['one-more']
  }), /per server|每個伺服器/, 'second window past quota refused');
  assert.equal(ctx.stats().activityWindows, 1);
  // Another guild still has its own fair share.
  ctx.declareActivity(GUILD_B, {
    startsAtMs: now, endsAtMs: now + 3600000, roster: ['b-01']
  });
  assert.equal(ctx.stats().activityWindows, 2);
});

test('route1: global activity window cap refuses without evicting others', () => {
  const ctx = createBatchContext({ locale: 'en', ...silent });
  const now = Date.now();
  const guildsNeeded = ACTIVITY_MAX_WINDOWS_TOTAL / 20;
  for (let g = 0; g < guildsNeeded; g++) {
    for (let w = 0; w < 20; w++) {
      ctx.declareActivity(guildId(g), {
        startsAtMs: now, endsAtMs: now + 3600000, roster: [`s-${w}`]
      });
    }
  }
  assert.equal(ctx.stats().activityWindows, ACTIVITY_MAX_WINDOWS_TOTAL);
  assert.throws(() => ctx.declareActivity(GUILD, {
    startsAtMs: now, endsAtMs: now + 3600000, roster: ['late']
  }), /capacity is full|容量已滿/);
  assert.equal(ctx.stats().activityWindows, ACTIVITY_MAX_WINDOWS_TOTAL,
    'existing windows were not evicted for the newcomer');
  assert.equal(ctx.listActivity(guildId(0), now).length, 20);
});

test('route1: expired windows prune hashes + used entries; clear does not leak', () => {
  const ctx = createBatchContext({ locale: 'en', ...silent });
  const now = Date.now();
  ctx.declareActivity(GUILD, {
    id: 'class-1', startsAtMs: now, endsAtMs: now + 1000,
    roster: ['A-01'], rosterKind: 'seat'
  });
  const joinAt = at => ctx.assessJoin({
    guildId: GUILD, member: member(GUILD, 'a_01'), joins: [], nowMs: at
  });
  assert.equal(joinAt(now).activity.matched, true);
  assert.equal(ctx.stats().activityUsedHashes, 1);
  assert.equal(ctx.pruneExpiredActivity(now + 1001), 1);
  assert.equal(ctx.stats().activityHashes, 0);
  assert.equal(ctx.stats().activityUsedHashes, 0, 'used hashes pruned too');

  // activity-clear must also forget used entries: redeclaring the
  // same id/roster matches again instead of "already used".
  ctx.declareActivity(GUILD, {
    id: 'class-2', startsAtMs: now, endsAtMs: now + 3600000,
    roster: ['A-01'], rosterKind: 'seat'
  });
  assert.equal(joinAt(now).activity.matched, true);
  assert.equal(ctx.clearActivity(GUILD), 1);
  assert.equal(ctx.stats().activityUsedHashes, 0);
  ctx.declareActivity(GUILD, {
    id: 'class-2', startsAtMs: now, endsAtMs: now + 3600000,
    roster: ['A-01'], rosterKind: 'seat'
  });
  assert.equal(joinAt(now).activity.matched, true,
    'redeclared window is not pre-consumed by the cleared one');
});

test('route1: same activity id in two guilds does not share used seats', () => {
  const ctx = createBatchContext({ locale: 'en', ...silent });
  const now = Date.now();
  for (const gid of [GUILD, GUILD_B]) {
    ctx.declareActivity(gid, {
      id: 'shared-id', startsAtMs: now, endsAtMs: now + 3600000,
      roster: ['A-01'], rosterKind: 'seat'
    });
  }
  const joinGuild = gid => ctx.assessJoin({
    guildId: gid, member: member(gid, 'a_01'), joins: [], nowMs: now
  });
  assert.equal(joinGuild(GUILD).activity.matched, true);
  assert.equal(joinGuild(GUILD_B).activity.matched, true,
    'guild B seat was not consumed by guild A');
  // Deleting guild A must not reset guild B used entries.
  ctx.deleteGuild(GUILD);
  assert.equal(joinGuild(GUILD_B).activity.matched, false,
    'guild B repeat still counts as reused after A deletion');
});

test('route1: declaring a future window does not prune active windows', () => {
  const ctx = createBatchContext({ locale: 'en', ...silent });
  const now = Date.now();
  ctx.declareActivity(GUILD, {
    startsAtMs: now, endsAtMs: now + 3600000, roster: ['today']
  });
  ctx.declareActivity(GUILD, {
    startsAtMs: now + 7 * 86400000,
    endsAtMs: now + 7 * 86400000 + 3600000, roster: ['next-week']
  });
  assert.equal(ctx.listActivity(GUILD, now).length, 2);
});

test('route1: match reuses validated Set cache (no per-join roster sort)', () => {
  const now = Date.now();
  const windowState = createActivityWindow({
    guildId: GUILD, startsAtMs: now, endsAtMs: now + 3600000,
    roster: Array.from({ length: 10000 }, (_, i) => `seat-${i}`),
    rosterKind: 'seat'
  });
  const started = Date.now();
  for (let i = 0; i < 500; i++) {
    const result = matchActivityJoin(windowState, {
      guildId: GUILD, name: 'seat-9999', joinedAtMs: now
    }, { nowMs: now, candidateKinds: ['seat'] });
    assert.equal(result.matched, true);
  }
  assert.ok(Date.now() - started < 2000,
    '500 matches against a 10k roster stay fast');
});

// --- 2. official commands require enabled setup ----------------------

function commandHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-route1-'));
  const guildStore = createGuildStore({
    filePath: join(dir, 'guilds.json'), ...silent
  });
  const feedbackStore = createFeedbackStore({ ...silent });
  const batchContext = createBatchContext({ locale: 'en', ...silent });
  const replies = [];
  const deps = {
    fetchImpl: async (url, opts) => {
      replies.push(JSON.parse(opts.body));
      return { ok: true, status: 200 };
    },
    now: () => Date.now(), ...silent
  };
  const ctx = {
    token: TOKEN, guildStore, trackers: {}, rateLimiter: null,
    locale: 'en', deps, feedbackStore, batchContext
  };
  const command = (sub, options = []) => handleInteraction({
    id: nextId('923456789012345678'), token: 'a'.repeat(40), type: 2,
    guild_id: GUILD,
    member: { user: { id: ADMIN }, permissions: '32' },
    data: { name: 'veranth', options: [{ name: sub, type: 1, options }] }
  }, ctx);
  return { guildStore, feedbackStore, batchContext, command, replies };
}
const feedbackOptions = () => [
  { name: 'user', type: 6, value: '723456789012345678' },
  { name: 'label', type: 3, value: 'confirmed-human' }
];
const activityOptions = () => [
  { name: 'hours', type: 10, value: 2 },
  { name: 'roster', type: 3, value: 'A-01,A-02' },
  { name: 'roster-kind', type: 3, value: 'seat' }
];

test('route1: data commands store nothing before setup / while disabled / after delete', async () => {
  const h = commandHarness();
  // Never set up.
  for (const [sub, options] of [
    ['feedback', feedbackOptions()],
    ['feedback-stats', []],
    ['activity', activityOptions()],
    ['activity-clear', []]
  ]) {
    const result = await h.command(sub, options);
    assert.equal(result.reason, 'not-setup', `${sub} before setup`);
  }
  assert.equal(h.feedbackStore.size(), 0, 'no label stored');
  assert.equal(h.batchContext.stats().activityWindows, 0,
    'no activity window stored');
  // Exempt commands still work without setup.
  assert.equal((await h.command('status')).reason, 'status-unconfigured');
  assert.equal((await h.command('disable')).reason, 'disable-unconfigured');

  // Set up + enabled: data commands work.
  h.guildStore.setGuild(GUILD, {
    channelId: CHAN, locale: 'en', enabled: true, configuredBy: ADMIN
  }, Date.now());
  assert.equal((await h.command('feedback', feedbackOptions())).reason,
    'feedback');
  assert.equal((await h.command('activity', activityOptions())).reason,
    'activity');
  assert.equal(h.feedbackStore.size(), 1);
  assert.equal(h.batchContext.stats().activityWindows, 1);

  // Disabled: nothing new stored or read, existing data kept.
  assert.equal((await h.command('disable')).reason, 'disabled');
  for (const [sub, options] of [
    ['feedback', feedbackOptions()],
    ['feedback-stats', []],
    ['activity', activityOptions()],
    ['activity-clear', []]
  ]) {
    const result = await h.command(sub, options);
    assert.equal(result.reason, 'guild-disabled', `${sub} while disabled`);
  }
  assert.equal(h.feedbackStore.size(), 1, 'labels kept, none added');
  assert.equal(h.batchContext.stats().activityWindows, 1,
    'windows kept while paused, clear refused');

  // Deleted: back to not-setup, stores empty, still nothing stored.
  assert.equal((await h.command('delete-data')).reason, 'delete-data');
  h.feedbackStore.deleteGuild(GUILD);
  h.batchContext.deleteGuild(GUILD);
  assert.equal((await h.command('feedback', feedbackOptions())).reason,
    'not-setup');
  assert.equal((await h.command('activity', activityOptions())).reason,
    'not-setup');
  assert.equal(h.feedbackStore.size(), 0);
  assert.equal(h.batchContext.stats().activityWindows, 0);
});

test('route1: feedback button records nothing when guild not enabled', async () => {
  const h = commandHarness();
  const accountId = '723456789012345678';
  const interaction = () => ({
    id: nextId('923456789012345678'), token: 'a'.repeat(40), type: 3,
    guild_id: GUILD, channel_id: CHAN,
    member: { user: { id: ADMIN }, permissions: '32' },
    data: {
      custom_id:
        `veranth:fb:v1:confirmed-human:${GUILD}:${accountId}:allow:500`
    }
  });
  const ctx = {
    feedbackStore: h.feedbackStore, guildStore: h.guildStore,
    locale: 'en',
    deps: {
      fetchImpl: async () => ({ ok: true, status: 200 }),
      now: () => Date.now(), ...silent
    }
  };
  assert.equal((await handleComponentInteraction(interaction(), ctx)).reason,
    'guild-disabled', 'no setup: old button records nothing');
  assert.equal(h.feedbackStore.size(), 0);
  h.guildStore.setGuild(GUILD, {
    channelId: CHAN, locale: 'en', enabled: true, configuredBy: ADMIN
  }, Date.now());
  assert.equal((await handleComponentInteraction(interaction(), ctx)).reason,
    'feedback');
  assert.equal(h.feedbackStore.size(), 1);
});

// --- 3. fairness: retries, rechecks, tracker, post queue -------------

test('route1: burst summary retries are capped with backoff, then dropped loudly', async () => {
  const delays = [];
  const logs = [];
  const tracker = createJoinTracker({
    log: m => logs.push(m), locale: 'en',
    assessBatch: stubAssess,
    getQueueDepth: () => 100, // force burst aggregation
    setTimeoutImpl: (fn, ms) => {
      delays.push(ms);
      return { unref() {} };
    },
    clearTimeoutImpl: () => {}
  });
  const now = Date.now();
  await tracker.handle(member(GUILD, 'raider'),
    async () => ({ ok: true }), now);
  assert.equal(tracker.burstPendingCount(), 1);
  const failingPost = async () => ({ ok: false, status: 403 });
  let result = null;
  for (let i = 0; i < BURST_SUMMARY_MAX_RETRIES + 2; i++) {
    result = await tracker.flushBurst(failingPost, now + i * 1000)
      .then(results => results[0]);
    if (result?.dropped) break;
  }
  assert.equal(result.dropped, true, 'batch dropped after retry cap');
  assert.equal(result.reason, 'burst-summary-retries-exhausted');
  assert.equal(tracker.burstPendingCount(), 0, 'no infinite retry state');
  assert.ok(logs.some(m => /dropped instead of retrying forever|不再無限重試/
    .test(m)), 'drop is loud, not silent');
  // Burst backoff delays appear in growing order (a recheck
  // scheduler timer is captured too, so check the subsequence).
  assert.ok(delays.includes(20000) && delays.includes(40000)
    && delays.indexOf(20000) < delays.indexOf(40000),
    'backoff grows between retries');
  tracker.reset();
});

test('route1: recheck fair share — one guild cannot evict other guilds', async () => {
  const tracker = createJoinTracker({
    ...silent, locale: 'en', assessBatch: stubAssess,
    // Burst aggregation keeps 525 joins cheap; rechecks are
    // scheduled on the burst path exactly as on the card path.
    getQueueDepth: () => 100,
    nowImpl: () => Date.now()
  });
  const now = Date.now();
  const postCard = async () => ({ ok: true });
  for (let i = 0; i < RECHECK_MAX_PER_GUILD + 25; i++) {
    await tracker.handle(member(GUILD, `joiner-${i}`), postCard, now + i);
  }
  assert.equal(tracker.recheckPendingCount(), RECHECK_MAX_PER_GUILD,
    'guild capped at its fair share');
  await tracker.handle(member(GUILD_B, 'other-guild'), postCard, now);
  assert.equal(tracker.recheckPendingCount(), RECHECK_MAX_PER_GUILD + 1,
    'another guild still schedules rechecks');
  tracker.reset();
});

test('route1: tracker eviction drops one-join churn, not the victim cohort', async () => {
  const tracker = createJoinTracker({
    ...silent, locale: 'en', assessBatch: stubAssess,
    recheckEnabled: false, nowImpl: () => Date.now()
  });
  const now = Date.now();
  const postCard = async () => ({ ok: true });
  for (let i = 0; i < 5; i++) {
    await tracker.handle(member(GUILD, `victim-${i}`), postCard, now + i);
  }
  // Fill the 200-guild tracker with one-join churn guilds.
  for (let g = 0; g < 199; g++) {
    await tracker.handle(member(guildId(g), 'churn'), postCard, now + g);
  }
  assert.equal(tracker.guildCount(), 200);
  await tracker.handle(member(GUILD_B, 'newcomer'), postCard, now);
  assert.equal(tracker.guildCount(), 200);
  assert.equal(tracker.size(GUILD), 5,
    'victim cohort survived churn eviction');
  tracker.reset();
});

test('route1: card queue per-channel quota leaves room for other guilds', async () => {
  resetCardPostState();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const guildByChannel = { [CHAN]: GUILD, [CHAN_B]: GUILD_B };
  let posts = 0;
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method ?? 'GET';
    const channelMatch = String(url).match(/\/channels\/(\d+)/);
    if (method === 'POST') {
      posts++;
      await gate;
      return {
        ok: true, status: 200, headers: { get: () => null },
        json: async () => ({}),
        clone() { return { json: async () => ({}) }; }
      };
    }
    const json = data => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => data,
      clone() { return { json: async () => data }; }
    });
    if (channelMatch) {
      const gid = guildByChannel[channelMatch[1]];
      return json({
        id: channelMatch[1], guild_id: gid, name: 'admin', type: 0,
        permission_overwrites: [
          { id: gid, type: 0, allow: '0', deny: '1024' }]
      });
    }
    const rolesMatch = String(url).match(/\/guilds\/(\d+)\/roles$/);
    if (rolesMatch) {
      return json([{ id: rolesMatch[1], name: '@everyone', permissions: '0' }]);
    }
    const guildMatch = String(url).match(/\/guilds\/(\d+)$/);
    if (guildMatch) return json({ id: guildMatch[1], name: 'server' });
    return json([]);
  };
  const deps = { fetchImpl, errorLog: () => {}, sleep: async () => {} };
  const cfgA = { token: TOKEN, channelId: CHAN, guildId: GUILD };
  const cfgB = { token: TOKEN, channelId: CHAN_B, guildId: GUILD_B };
  const pending = [];
  for (let i = 0; i < MAX_QUEUED_CARDS_PER_CHANNEL; i++) {
    pending.push(postToAdminChannel(cfgA, { embeds: [{ title: `a${i}` }] }, deps));
  }
  const excess = await postToAdminChannel(
    cfgA, { embeds: [{ title: 'a-excess' }] }, deps);
  assert.equal(excess.aggregated, true,
    'channel A excess aggregates into its own summary');
  let bSettled = false;
  const bCard = postToAdminChannel(
    cfgB, { embeds: [{ title: 'b1' }] }, deps)
    .then(result => { bSettled = true; return result; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(bSettled, false,
    'guild B card queued normally instead of aggregating behind A');
  release();
  const results = await Promise.all([...pending, bCard]);
  assert.ok(results.every(r => r.ok), 'all queued cards posted');
  // 10 A cards + 1 B card + 1 overflow summary for A excess.
  for (let i = 0; i < 50 && posts < MAX_QUEUED_CARDS_PER_CHANNEL + 2; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(posts, MAX_QUEUED_CARDS_PER_CHANNEL + 2);
  resetCardPostState();
});
