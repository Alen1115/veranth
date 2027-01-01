// Audit 2027-01-01 bot-surface regressions (written by Muse).
// Cohort dilution/dressing/drip, store byte budgets, Manage
// Server vs Administrator boundary, DoS caps, disabled-guild
// pass list/revoke, scam-name variants, activity roster
// stealing, and the small-correctness bundle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, readFileSync, statSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  batchCoordinationFlag, cohortStats, memberToAccount,
  membersToAccounts, scamNameFlag, toJoinRecord, usernameFeatures
} from '../bot/signals.js';
import { createGuildStore } from '../bot/guild-store.js';
import { createFeedbackStore } from '../bot/feedback-store.js';
import { createBatchContext } from '../bot/batch-context.js';
import {
  assessActivityBatch, createActivityWindow, matchActivityJoin
} from '../bot/activity-mode.js';
import { handleInteraction } from '../bot/official.js';
import { createRecheckScheduler } from '../bot/recheck.js';
import {
  channelPrivacyCacheSizes, checkAdminChannelPrivacy,
  resetChannelPrivacyCache, PRIVACY_MAP_CAP
} from '../bot/channel-privacy.js';
import { validateConfig } from '../bot/config.js';
import {
  writePassJsonAtomic, parsePassRegistry, evaluateJoinPass,
  emptyPassState, recordIssuedChallenge, stampFirstSeen
} from '../bot/pass-registry.js';
import {
  createPassOwner, createPassAgent, createPassChallenge
} from '../src/pass.js';
import { runPassCli } from '../bot/pass-cli.js';
import { createJoinTracker } from '../bot/index.js';
import { createVeranthClient } from '../src/index.js';

const BASE = Date.now();
let seq = 0;
const snowflake = daysAgo => String(
  (BigInt(Math.floor(BASE - daysAgo * 86400000 - 1420070400000)) << 22n)
  | BigInt(++seq));
const GUILD = '111111111111111111';
const member = (username, daysAgo, opts = {}) => ({
  guild_id: GUILD,
  pending: opts.pending ?? false,
  ...(opts.nick ? { nick: opts.nick } : {}),
  user: {
    id: opts.id ?? snowflake(daysAgo), username,
    global_name: opts.global === undefined ? username : opts.global,
    avatar: opts.avatar === undefined
      ? `avatarhash${seq}xyz` : opts.avatar,
    bot: Boolean(opts.bot), public_flags: opts.flags ?? 64,
    discriminator: '0'
  }
});
const silent = { log: () => {}, errorLog: () => {} };
const tmp = name => join(
  mkdtempSync(join(tmpdir(), 'veranth-audit2027-')), name);

/** Run joins through engine + batch guard like the bot does. */
function runJoins(joins) {
  const client = createVeranthClient({ locale: 'en' });
  return joins.map((join, i) => {
    const now = BASE + join.at;
    const entries = joins.slice(0, i + 1)
      .map(j => ({ member: j.m, joinedAtMs: BASE + j.at }));
    const accounts = membersToAccounts(entries, now);
    const { assessments } = client.assessBatch(
      accounts.map(({ _meta, ...clean }) => clean));
    const flag = batchCoordinationFlag(
      join.m, entries.slice(0, -1), now);
    const rank = { allow: 0, challenge: 1, review: 2, block: 3 };
    const engine = assessments.at(-1)?.recommendedAction ?? 'allow';
    const final = flag && rank[flag.floorAction] > rank[engine]
      ? flag.floorAction : engine;
    return { engine, flag, final };
  });
}

// --- Finding 2: cohort dilution / dressing / drip -----------------

test('cohort: 10 raid + 10 legit still reviews raid, legit unaffected', () => {
  const legitNames = ['alice_w', 'bob_smith', 'carol_x', 'dave_y',
    'erin_z', 'frank_q', 'grace_h', 'henry_j', 'irene_k', 'jack_l'];
  const joins = [];
  // Legit first (worst dilution), then the raid.
  legitNames.forEach((n, i) => joins.push({
    m: member(n, 900 + i * 137), at: i * 1000, legit: true
  }));
  for (let i = 0; i < 10; i++) joins.push({
    m: member(`freegift${1001 + i}`, 0.5,
      { avatar: null, global: null, pending: true, flags: 0 }),
    at: 10000 + i * 1000
  });
  const results = runJoins(joins);
  const raid = results.slice(10);
  assert.ok(raid.slice(4).every(r => r.final === 'review'),
    `raid must review despite dilution: ${raid.map(r => r.final)}`);
  assert.ok(results.slice(0, 10).every(r => r.final === 'allow'),
    'legit joins must not inherit the raid evidence');
  assert.ok(raid.some(r => r.flag?.crossing),
    'crossing retro-alert fires');
  const crossing = raid.find(r => r.flag?.crossing);
  assert.ok(crossing.flag.earlierIds.length >= 4,
    'retro alert names earlier raid joins');
});

test('cohort: dressed diverse new drip 5m accumulates to challenge/review', () => {
  const names = ['nova_r', 'kaito_m', 'luna_p', 'rex_t', 'mia_s',
    'leo_w', 'ivy_c', 'omar_d', 'zoe_f', 'eli_g', 'ana_h', 'sam_j'];
  const results = runJoins(names.map((n, i) => ({
    m: member(n, 0.5), at: i * 5 * 60000
  })));
  assert.ok(results.slice(0, 5).every(r => r.final === 'allow'));
  assert.ok(results.some(r => r.final === 'challenge'));
  assert.equal(results.at(-1).final, 'review');
  assert.ok(results.some(r => r.flag?.crossing));
  // Ages spread over weeks (orientation shape) stays allow.
  const spread = runJoins(names.map((n, i) => ({
    m: member(n, i * 3), at: i * 5 * 60000
  })));
  assert.ok(spread.every(r => r.final === 'allow'),
    'age-spread legit drip must not flag');
});

test('cohort: template drip 7m/10m accumulates; aged fan template does not review', () => {
  for (const gap of [7, 10]) {
    const results = runJoins(Array.from({ length: 12 }, (_, i) => ({
      m: member(`nova${1990 + i}`, 0.5), at: i * gap * 60000
    })));
    assert.ok(results.some(r => r.final === 'challenge'), `gap ${gap}`);
    assert.equal(results.at(-1).final, 'review', `gap ${gap}`);
  }
  const fan = runJoins(Array.from({ length: 12 }, (_, i) => ({
    m: member(`fanclub${100 + i}`, 800 + i * 10), at: i * 5000
  })));
  assert.ok(fan.every(r => r.final !== 'review'),
    'aged fan template must not reach review');
});

test('cohort: diverse new no-avatar drip accumulates; orientation stays allow', () => {
  const names = ['nova_r', 'kaito_m', 'luna_p', 'rex_t', 'mia_s',
    'leo_w', 'ivy_c', 'omar_d', 'zoe_f', 'eli_g', 'ana_h', 'sam_j'];
  const drip = runJoins(names.map((n, i) => ({
    m: member(n, 0.5, { avatar: null, global: null, flags: 0 }),
    at: i * 5 * 60000
  })));
  assert.equal(drip.at(-1).final, 'review');
  const orientation = runJoins(
    [...names, 'tom_a', 'uma_b', 'vic_c', 'wes_d'].map((n, i) => ({
      m: member(n, i % 20,
        { avatar: i % 2 ? undefined : null, flags: i % 3 ? 64 : 0 }),
      at: i * 40000 + (i % 3) * 7000
    })));
  assert.ok(orientation.every(r => r.final === 'allow'),
    'orientation crowd must stay allow');
});

// --- Finding 15: scam-name variants -------------------------------

test('scam names: separator/repeat/reversed variants flag with digit tail', () => {
  for (const name of ['free_gift1001', 'free-gift1001', 'giftfree1001',
    'winprize1001', 'claimnow1001', 'discordgift1001',
    'freeeegift1001', 'f.r.e.e.g.i.f.t1001']) {
    assert.equal(usernameFeatures(name).hasKeyword, true, name);
    assert.ok(scamNameFlag(member(name, 0.5), BASE), name);
  }
  for (const name of ['gifted_anna', 'winter', 'freedom_rider',
    'mei_ling', 'gift_shop_owner', 'winnie98', 'kevin1998']) {
    assert.equal(usernameFeatures(name).hasKeyword, false, name);
    assert.equal(scamNameFlag(member(name, 900), BASE), null, name);
  }
  // Clean username + strong lure phrase display name, no digit tail.
  const phrase = scamNameFlag(
    member('clean_user', 900, { global: 'Free Nitro Gift' }), BASE);
  assert.ok(phrase);
  assert.equal(phrase.floorAction, 'challenge');
});

// --- Finding 8/18: store byte budgets, dup keys, future pass ------

test('guild store: byte budget refuses before bricking; dup keys rejected', () => {
  const path = tmp('guilds.json');
  const store = createGuildStore({
    filePath: path, maxFileBytes: 450, ...silent
  });
  store.setGuild(GUILD, {
    channelId: '222222222222222222', locale: 'en',
    enabled: true, configuredBy: '333333333333333333'
  }, BASE);
  assert.ok(statSync(path).size <= 450);
  assert.throws(() => store.setGuild('444444444444444444', {
    channelId: '222222222222222222', locale: 'en',
    enabled: true, configuredBy: '333333333333333333'
  }, BASE), /byte budget|位元組上限/);
  assert.equal(store.getGuild('444444444444444444'), null,
    'refused guild rolled back');
  // File still loads.
  const reloaded = createGuildStore({
    filePath: path, maxFileBytes: 450, ...silent
  });
  assert.ok(reloaded.getGuild(GUILD));
  // Compact JSON (single line).
  assert.equal(readFileSync(path, 'utf8').trim().includes('\n'), false);
  // Duplicate JSON keys fail closed.
  writeFileSync(path,
    '{"version":1,"version":1,"guilds":{}}');
  assert.throws(() => createGuildStore({ filePath: path, ...silent }),
    /corrupted|損壞/);
});

test('guild store: future issuedAt pass is not active', () => {
  const path = tmp('guilds.json');
  const store = createGuildStore({ filePath: path, ...silent });
  store.setGuild(GUILD, {
    channelId: '222222222222222222', locale: 'en',
    enabled: true, configuredBy: '333333333333333333'
  }, BASE);
  const data = JSON.parse(readFileSync(path, 'utf8'));
  data.guilds[GUILD].simplePasses = [{
    botId: '555555555555555555',
    responsibleAdminId: '333333333333333333',
    permissionPack: 'public-qa',
    issuedAt: new Date(BASE + 86400000).toISOString(),
    expiresAt: new Date(BASE + 2 * 86400000).toISOString()
  }];
  writeFileSync(path, JSON.stringify(data));
  const reloaded = createGuildStore({ filePath: path, ...silent });
  assert.equal(reloaded.listSimplePasses(GUILD, BASE).length, 0);
  assert.equal(
    reloaded.getSimplePass(GUILD, '555555555555555555', BASE), null);
  assert.equal(
    reloaded.listSimplePasses(GUILD, BASE + 90000000).length, 1);
});

test('feedback store: byte budget, dup keys, coalesced sample flush', () => {
  const path = tmp('feedback.json');
  const store = createFeedbackStore({
    filePath: path, maxFileBytes: 900, auditRate: 1,
    rng: () => 0, ...silent
  });
  const acct = i => `77777777777777777${i}`;
  store.recordLabel({
    guildId: GUILD, accountId: acct(1), label: 'unsure',
    reviewerId: '333333333333333333', decidedAtMs: BASE
  });
  let refused = false;
  for (let i = 2; i < 9 && !refused; i++) {
    try {
      store.recordLabel({
        guildId: GUILD, accountId: acct(i), label: 'unsure',
        reviewerId: '333333333333333333', decidedAtMs: BASE
      });
    } catch (err) {
      assert.match(err.message, /byte budget|位元組上限/);
      refused = true;
    }
  }
  assert.ok(refused, 'budget eventually refuses');
  assert.ok(statSync(path).size <= 900);
  assert.ok(createFeedbackStore({
    filePath: path, maxFileBytes: 900, ...silent
  }).size() >= 1, 'file still loads');
  writeFileSync(path, '{"version":1,"version":1,"guildId":null,"records":[]}');
  assert.throws(
    () => createFeedbackStore({ filePath: path, ...silent }),
    /corrupted|損壞/);
  // Audit sample coalesces; flush persists it.
  const path2 = tmp('feedback2.json');
  const store2 = createFeedbackStore({
    filePath: path2, auditRate: 1, rng: () => 0, ...silent
  });
  const sampled = store2.maybeSampleForAudit({
    guildId: GUILD, accountId: acct(1),
    recommendedAction: 'allow', nowMs: BASE
  });
  assert.equal(sampled.sampled, true);
  store2.flush();
  assert.equal(createFeedbackStore({
    filePath: path2, ...silent
  }).pendingAudits(GUILD, BASE).length, 1);
});

test('batch context: activity byte budget pre-check; baseline trims to fit', () => {
  const activityFile = tmp('activity.json');
  const ctx = createBatchContext({
    activityFile, maxFileBytes: 1200, ...silent
  });
  assert.throws(() => ctx.declareActivity(GUILD, {
    startsAtMs: BASE, endsAtMs: BASE + 3600000,
    roster: Array.from({ length: 50 }, (_, i) => `student${i}`),
    rosterKind: 'name'
  }), /byte budget|位元組上限/);
  assert.equal(ctx.listActivity(GUILD, BASE).length, 0);
  const declared = ctx.declareActivity(GUILD, {
    startsAtMs: BASE, endsAtMs: BASE + 3600000,
    roster: ['A-01'], rosterKind: 'seat'
  });
  assert.equal(declared.rosterCount, 1);
  assert.ok(statSync(activityFile).size <= 1200);
  assert.equal(readFileSync(activityFile, 'utf8')
    .trim().includes('\n'), false, 'compact JSON');
});

test('pass registry write: byte budget refused before writing', () => {
  const path = tmp('registry.json');
  assert.throws(() => writePassJsonAtomic(path,
    { entries: Array.from({ length: 100 }, () => ({ x: 'y'.repeat(50) })) },
    { compact: true, maxBytes: 500 }), /byte budget/);
});

// --- Finding 9/13: permission boundary + disabled guild -----------

const ADMIN = '423456789012345678';
const ADMIN2 = '433456789012345678';
const BOT = '523456789012345678';
const APP = '723456789012345678';
const CHANNEL = '323456789012345678';
const CHANNEL2 = '333456789012345678';
const NOW = Date.UTC(2026, 11, 31, 12, 0, 0);
function officialStore() {
  const path = tmp('guilds.json');
  const store = createGuildStore({ filePath: path, ...silent });
  store.setGuild(GUILD, {
    channelId: CHANNEL, locale: 'en', enabled: true,
    configuredBy: ADMIN
  }, NOW);
  return store;
}
function interaction(sub, options = [], opts = {}) {
  return {
    id: '823456789012345678',
    ...(opts.noAppId ? {} : { application_id: APP }),
    type: 2, token: 'test-token-1234567890',
    guild_id: GUILD,
    member: {
      user: { id: opts.userId ?? ADMIN, username: 'admin' },
      permissions: opts.permissions ?? '32' // Manage Server
    },
    data: {
      name: 'veranth',
      options: [{ name: sub, type: 1, options }],
      resolved: { users: opts.resolved ?? {
        [BOT]: { id: BOT, username: 'helper', bot: true },
        [APP]: { id: APP, username: 'veranth', bot: true }
      } }
    }
  };
}
function ctxFor(store, extra = {}) {
  const replies = [];
  return {
    replies,
    ctx: {
      token: 'a'.repeat(50), guildStore: store, locale: 'en', ...extra,
      deps: {
        ...silent, now: () => NOW,
        fetchImpl: async (url, options) => {
          if (url.includes('/callback')) {
            replies.push(JSON.parse(options.body).data.content);
            return { ok: true, status: 200,
              headers: { get: () => null }, json: async () => ({}) };
          }
          // Privacy check GETs: private channel in this guild.
          const channelId = url.includes(CHANNEL2) ? CHANNEL2 : CHANNEL;
          const data = url.includes('/channels/')
            ? { id: channelId, guild_id: GUILD, name: 'admin',
                type: 0, permission_overwrites: [
                  { id: GUILD, type: 0, allow: '0',
                    deny: String(1 << 10) }] }
            : url.includes('/roles')
              ? [{ id: GUILD, name: '@everyone', permissions: '0' }]
              : { id: GUILD, name: 'Guild' };
          return { ok: true, status: 200,
            headers: { get: () => null }, json: async () => data };
        }
      }
    }
  };
}

test('official: delete-data and channel redirect need Administrator', async () => {
  const store = officialStore();
  let { ctx, replies } = ctxFor(store);
  let result = await handleInteraction(
    interaction('delete-data'), ctx);
  assert.equal(result.reason, 'needs-administrator');
  assert.match(replies.join(' '), /Administrator/);
  assert.ok(store.getGuild(GUILD), 'nothing deleted');
  result = await handleInteraction(interaction('setup', [
    { name: 'channel', type: 7, value: CHANNEL2 }
  ]), ctx);
  assert.equal(result.reason, 'needs-administrator');
  assert.equal(store.getGuild(GUILD).channelId, CHANNEL);
  // Same-channel setup stays Manage Server.
  result = await handleInteraction(interaction('setup', [
    { name: 'channel', type: 7, value: CHANNEL }
  ]), ctx);
  assert.equal(result.reason, 'setup');
  // Administrator can delete.
  ({ ctx, replies } = ctxFor(store));
  result = await handleInteraction(
    interaction('delete-data', [], { permissions: '8' }), ctx);
  assert.equal(result.reason, 'delete-data');
  assert.equal(store.getGuild(GUILD), null);
});

test('official: official pack revoke/downgrade/responsible change need Administrator', async () => {
  const store = officialStore();
  store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'official-announcements'
  }, NOW);
  let { ctx } = ctxFor(store);
  // Manage Server downgrade refused.
  let result = await handleInteraction(interaction('pass', [
    { name: 'bot', type: 6, value: BOT },
    { name: 'permission', type: 3, value: 'public-qa' }
  ]), ctx);
  assert.equal(result.reason, 'needs-administrator');
  // Manage Server revoke refused.
  result = await handleInteraction(interaction('pass-revoke', [
    { name: 'bot', type: 6, value: BOT }
  ]), ctx);
  assert.equal(result.reason, 'needs-administrator');
  assert.ok(store.getSimplePass(GUILD, BOT, NOW));
  // Another Manage admin renewing official (responsible change) refused.
  result = await handleInteraction(interaction('pass', [
    { name: 'bot', type: 6, value: BOT },
    { name: 'permission', type: 3, value: 'official-announcements' }
  ], { userId: ADMIN2 }), ctx);
  assert.equal(result.reason, 'needs-administrator');
  // Administrator revoke works.
  result = await handleInteraction(interaction('pass-revoke', [
    { name: 'bot', type: 6, value: BOT }
  ], { permissions: '8' }), ctx);
  assert.equal(result.revoked, true);
  // Non-official pass issue/revoke stay Manage Server.
  result = await handleInteraction(interaction('pass', [
    { name: 'bot', type: 6, value: BOT },
    { name: 'permission', type: 3, value: 'public-qa' }
  ]), ctx);
  assert.equal(result.reason, 'simple-pass-issued');
  result = await handleInteraction(interaction('pass-revoke', [
    { name: 'bot', type: 6, value: BOT }
  ]), ctx);
  assert.equal(result.revoked, true);
});

test('official: disabled guild can list/revoke passes, not issue', async () => {
  const store = officialStore();
  store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa'
  }, NOW);
  store.updateGuild(GUILD, { enabled: false }, NOW);
  const { ctx } = ctxFor(store);
  let result = await handleInteraction(
    interaction('pass-list'), ctx);
  assert.equal(result.reason, 'simple-pass-list');
  assert.equal(result.passes.length, 1);
  result = await handleInteraction(interaction('pass', [
    { name: 'bot', type: 6, value: BOT },
    { name: 'permission', type: 3, value: 'community-helper' }
  ]), ctx);
  assert.equal(result.reason, 'guild-disabled');
  result = await handleInteraction(interaction('pass-revoke', [
    { name: 'bot', type: 6, value: BOT }
  ]), ctx);
  assert.equal(result.revoked, true);
});

test('official: self-pass fails closed without application_id', async () => {
  const store = officialStore();
  const options = [
    { name: 'bot', type: 6, value: APP },
    { name: 'permission', type: 3, value: 'public-qa' }
  ];
  // No application_id, bot id from client context: self refused.
  let { ctx } = ctxFor(store, { botUserId: APP });
  let result = await handleInteraction(
    interaction('pass', options, { noAppId: true }), ctx);
  assert.equal(result.reason, 'simple-pass-self');
  // No id anywhere: fail closed.
  ({ ctx } = ctxFor(store));
  result = await handleInteraction(interaction('pass', [
    { name: 'bot', type: 6, value: BOT },
    { name: 'permission', type: 3, value: 'public-qa' }
  ], { noAppId: true }), ctx);
  assert.equal(result.reason, 'simple-pass-self-unknown');
  assert.equal(store.listSimplePasses(GUILD, NOW).length, 0);
});

// --- Finding 12: DoS caps ------------------------------------------

test('recheck: heap scheduling, high-risk protected from flood eviction', async () => {
  const due = [];
  const scheduler = createRecheckScheduler({
    maxRecords: 3, stagesMs: [60000],
    setTimeoutImpl: () => ({ unref() {} }),
    clearTimeoutImpl: () => {},
    now: () => BASE,
    onDue: async record => { due.push(record.key); }
  });
  const low = key => ({
    key, guildId: GUILD, joinedAtMs: BASE,
    initial: { action: 'allow', coordinationRisk: 0 }
  });
  const high = key => ({
    key, guildId: GUILD, joinedAtMs: BASE,
    initial: { action: 'review', coordinationRisk: 90, cluster: true }
  });
  assert.equal(scheduler.schedule(high('h1')), true);
  assert.equal(scheduler.schedule(high('h2')), true);
  assert.equal(scheduler.schedule(high('h3')), true);
  // Low-risk flood cannot evict high-risk rechecks.
  assert.equal(scheduler.schedule(low('l1')), false);
  assert.equal(scheduler.pendingCount(), 3);
  assert.equal(scheduler.nextDueMs(), BASE + 60000);
  await scheduler.runDue(BASE + 60000);
  assert.deepEqual(due.sort(), ['h1', 'h2', 'h3']);
  // Many schedules stay fast (heap, not O(n) scan per schedule).
  const big = createRecheckScheduler({
    maxRecords: 5000, stagesMs: [60000, 3600000],
    setTimeoutImpl: () => ({ unref() {} }),
    clearTimeoutImpl: () => {}, now: () => BASE, onDue: async () => {}
  });
  const started = Date.now();
  for (let i = 0; i < 20000; i++) {
    big.schedule({
      key: `k${i}`, guildId: GUILD, joinedAtMs: BASE + i,
      initial: { action: 'allow', coordinationRisk: 0 }
    });
  }
  assert.ok(Date.now() - started < 2000,
    `20k schedules took ${Date.now() - started}ms`);
  assert.equal(big.pendingCount(), 5000);
});

test('cohortStats and activity batch are capped', () => {
  const records = Array.from({ length: 5000 }, (_, i) =>
    toJoinRecord({
      member: member(`user${i}`, 900), joinedAtMs: BASE
    }, BASE));
  const stats = cohortStats(records, BASE);
  assert.ok(stats.n <= 1000);
  const windowState = createActivityWindow({
    guildId: GUILD, startsAtMs: BASE - 1000,
    endsAtMs: BASE + 3600000, roster: ['A-01'], rosterKind: 'seat'
  });
  const joins = Array.from({ length: 5000 }, () => ({
    guildId: GUILD, joinedAtMs: BASE, name: 'x_a01'
  }));
  const batch = assessActivityBatch(
    windowState, joins, { nowMs: BASE });
  assert.equal(batch.total, 1000);
  assert.equal(batch.truncated, 4000);
  assert.equal(batch.inputTotal, 5000);
});

test('channel-privacy maps are capped', async () => {
  resetChannelPrivacyCache();
  const fetchImpl = async url => {
    const guildId = url.match(/guilds\/(\d+)/)?.[1]
      ?? url.match(/channels\/(\d+)/)?.[1];
    const data = url.includes('/channels/')
      ? { id: guildId, guild_id: guildId, name: 'admin', type: 0,
          permission_overwrites: [
            { id: guildId, type: 0, allow: '0', deny: String(1 << 10) }] }
      : url.includes('/roles')
        ? [{ id: guildId, name: '@everyone', permissions: '0' }]
        : { id: guildId, name: 'Guild' };
    return { ok: true, status: 200, headers: { get: () => null },
      json: async () => data };
  };
  // Directly exercise many keys via distinct guild/channel ids.
  const total = PRIVACY_MAP_CAP + 50;
  for (let i = 0; i < total; i++) {
    const id = String(100000000000000000n + BigInt(i));
    await checkAdminChannelPrivacy({
      mode: 'self-hosted', token: 't'.repeat(50),
      guildId: id, channelId: id, locale: 'en'
    }, { fetchImpl, now: BASE });
  }
  const sizes = channelPrivacyCacheSizes();
  assert.ok(sizes.cache <= PRIVACY_MAP_CAP, JSON.stringify(sizes));
  assert.ok(sizes.latestSequence <= PRIVACY_MAP_CAP);
  resetChannelPrivacyCache();
});

// --- Finding 16: activity roster stealing --------------------------

test('activity: seat match warns; suspicious claim does not deny real member', () => {
  const ctx = createBatchContext({ ...silent });
  ctx.declareActivity(GUILD, {
    startsAtMs: BASE - 1000, endsAtMs: BASE + 3600000,
    roster: ['A-01'], rosterKind: 'seat'
  });
  const attacker = member('x_a01', 0.5, { avatar: null, global: null });
  const first = ctx.assessJoin({
    guildId: GUILD, member: attacker, joins: [], nowMs: BASE
  });
  assert.equal(first.activity.matched, true);
  assert.ok(first.activity.warnings.includes('seat-name-claim'));
  // Real student (aged, avatar) presenting the same seat: allowed
  // with contested warning, not permanently denied.
  const student = member('mei_a01', 900);
  const second = ctx.assessJoin({
    guildId: GUILD, member: student, joins: [], nowMs: BASE + 60000
  });
  assert.equal(second.activity.matched, true);
  assert.equal(second.activity.rosterContested, true);
  assert.ok(second.activity.warnings.includes('roster-entry-contested'));
  // Third claim denied with alert-visible reused reason.
  const third = ctx.assessJoin({
    guildId: GUILD, member: member('other_a01', 900),
    joins: [], nowMs: BASE + 120000
  });
  assert.equal(third.activity.matched, false);
  assert.equal(third.activity.rosterReused, true);
  // Admin reset lets the member match again.
  assert.equal(ctx.resetActivityRoster(GUILD), 1);
  const afterReset = ctx.assessJoin({
    guildId: GUILD, member: member('mei_a01', 900),
    joins: [], nowMs: BASE + 180000
  });
  assert.equal(afterReset.activity.matched, true);
  // Account-id roster match carries no seat-claim warning.
  const windowState = createActivityWindow({
    guildId: GUILD, startsAtMs: BASE - 1000,
    endsAtMs: BASE + 3600000,
    roster: ['888888888888888888'], rosterKind: 'account'
  });
  const byId = matchActivityJoin(windowState, {
    guildId: GUILD, joinedAtMs: BASE,
    accountId: '888888888888888888', name: 'whoever'
  }, { nowMs: BASE });
  assert.equal(byId.matched, true);
  assert.deepEqual(byId.warnings, []);
});

// --- Finding 18: config same path, pass-cli size/mode --------------

test('config: same file for multiple stores refused', () => {
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: 'a'.repeat(50),
    VERANTH_ADMIN_CHANNEL_ID: '111111111111111111',
    VERANTH_GUILD_ID: '222222222222222222',
    VERANTH_BASELINE_FILE: './same.json',
    VERANTH_FEEDBACK_FILE: './same.json'
  }), /same file|同一個檔案/);
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: 'a'.repeat(50),
    VERANTH_MODE: 'official',
    VERANTH_GUILD_STORE_FILE: './same.json',
    VERANTH_ACTIVITY_FILE: './same.json'
  }), /same file|同一個檔案/);
});

test('pass-cli: output file mode 0600; huge JSON refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-audit2027-cli-'));
  const out = join(dir, 'pass.json');
  const logs = [];
  const code = runPassCli([
    'challenge', '--community', GUILD,
    '--agent-id', '111111111111111111', '--out', out
  ], { log: m => logs.push(m), errorLog: m => logs.push(m) });
  assert.equal(code, 0, logs.join('\n'));
  if (process.platform !== 'win32') {
    assert.equal(statSync(out).mode & 0o777, 0o600);
  }
  // Oversized JSON input refused by stat before parse.
  const huge = join(dir, 'huge.json');
  writeFileSync(huge, `{"x":"${'y'.repeat(17 * 1024 * 1024)}"}`);
  const errors = [];
  const code2 = runPassCli([
    'present', '--pass', huge, '--challenge', huge,
    '--agent-key', join(dir, 'agent.private.pem')
  ], { log: () => {}, errorLog: m => errors.push(m) });
  assert.equal(code2, 1);
  assert.match(errors.join(' '), /too large|太大/);
});

test('memberToAccount: long-window drip peer evidence in _meta', () => {
  const names = ['nova_r', 'kaito_m', 'luna_p', 'rex_t', 'mia_s',
    'leo_w', 'ivy_c', 'omar_d'];
  const joins = names.map((n, i) => ({
    member: member(n, 0.5), joinedAtMs: BASE + i * 5 * 60000
  }));
  const account = memberToAccount(
    joins.at(-1).member, joins, BASE + 35 * 60000);
  assert.equal(account._meta.subcohort.kind, 'same-day-new');
  assert.equal(account._meta.subcohort.floorAction, 'challenge');
});

test('pass registry: community-issued bound proof verifies (not unbound)', () => {
  const agentId = '123456789012345678';
  const owner = createPassOwner();
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId, agentDisplayName: 'Helper',
    agentPublicKey: agent.publicKeyText, purpose: 'answer questions',
    tier: 2, permissionPack: 'community-helper', communities: [GUILD],
    ownerRef: owner.ownerRefFor(GUILD),
    issuedAt: Date.now() - 14 * 86400000
  });
  const challenge = createPassChallenge({
    communityId: GUILD, action: 'public-reply'
  });
  const proof = agent.present(pass, challenge);
  const entry = {
    agentId,
    ownerPublicKey: owner.publicKey.export(
      { type: 'spki', format: 'der' }).toString('base64url'),
    pass, proof, cleanRecord: true,
    cleanRecordAt: new Date().toISOString()
  };
  const registry = parsePassRegistry({ version: 1, entries: [entry] });
  const state = emptyPassState();
  // Unbound recording (no agentId) is refused outright now.
  assert.equal(recordIssuedChallenge(state, {
    nonce: challenge.nonce, communityId: GUILD,
    action: 'public-reply',
    issuedAtMs: Date.parse(challenge.issuedAt),
    expiresAtMs: Date.parse(challenge.expiresAt)
  }), false);
  assert.equal(recordIssuedChallenge(state, {
    nonce: challenge.nonce, communityId: GUILD,
    action: 'public-reply', agentId,
    issuedAtMs: Date.parse(challenge.issuedAt),
    expiresAtMs: Date.parse(challenge.expiresAt)
  }), true);
  stampFirstSeen(state, {
    agentId, passId: pass.payload.passId,
    ownerFingerprint: registry.entries.get(agentId).ownerFingerprint,
    now: Date.now() - 14 * 86400000, verifiedProof: true,
    communityId: GUILD, agentPublicKey: pass.payload.agentPublicKey
  });
  const result = evaluateJoinPass(registry, {
    agentId, guildId: GUILD, now: Date.now(), state, isBot: true
  });
  assert.equal(result.status, 'verified', JSON.stringify(result.reasons));
  assert.equal(result.recommendation, 'allow');
  // Same proof with the issued record stripped fails closed.
  const stripped = evaluateJoinPass(registry, {
    agentId, guildId: GUILD, now: Date.now(),
    state: emptyPassState(), isBot: true
  });
  assert.notEqual(stripped.status, 'verified');
});

test('batch context: baseline file trims LRU guilds to byte budget', () => {
  const baselineFile = tmp('baseline.json');
  const ctx = createBatchContext({
    baselineFile, maxFileBytes: 900, ...silent
  });
  for (let i = 0; i < 12; i++) {
    const gid = String(211111111111111111n + BigInt(i));
    ctx.assessJoin({
      guildId: gid, member: member(`user_${i}`, 900),
      joins: [], nowMs: BASE + i * 1000
    });
  }
  ctx.flush(BASE + 60000);
  assert.ok(statSync(baselineFile).size <= 900,
    `baseline file ${statSync(baselineFile).size} > 900`);
  // Reloadable: trimmed file never bricks startup.
  assert.ok(createBatchContext({
    baselineFile, maxFileBytes: 900, ...silent
  }));
});

test('official-name check includes server nick at join', async () => {
  const tracker = createJoinTracker({ locale: 'en', log: () => {} });
  const cards = [];
  const result = await tracker.handle(
    member('quiet_friend', 900, { nick: 'Discord Official Support' }),
    async card => { cards.push(card); }, BASE);
  assert.notEqual(result.recommendedAction, 'allow',
    'official-looking nick alone must warn');
  const plain = createJoinTracker({ locale: 'en', log: () => {} });
  const ok = await plain.handle(
    member('quiet_friend', 900, { nick: 'friend' }),
    async () => {}, BASE);
  assert.equal(ok.recommendedAction, 'allow');
});
