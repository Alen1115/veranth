// Adversarial regression tests for the VERANTH Discord bot.
// Every test here reproduces a concrete failure mode first found by
// probing the bot with malformed / hostile / unlucky inputs:
// reconnect storms, stale sockets, resume loops, hanging REST calls,
// duplicate cards, clock drift, memory growth, injection in names,
// malformed config and gateway payloads. Mock only: no network,
// no real Discord, no keys. Shadow-only boundary is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  snowflakeCreatedMs, memberToAccount, cohortStats, toJoinRecord
} from '../bot/signals.js';
import { buildCard, sanitize } from '../bot/card.js';
import {
  handleMemberAdd, createJoinTracker, createBot, postToAdminChannel, resetRecentJoins
} from '../bot/index.js';
import { parseEnvText, validateConfig, loadConfig } from '../bot/config.js';
import {
  reconnectDelayMs, classifyCloseCode, retryAfterMs,
  postJsonWithRetry, pruneJoins, shouldHandleMember
} from '../bot/reliability.js';

let seq = 0;
const GUILD_ID = '111111111111111111';
const privateFetch = postHandler => async (url, opts = {}) => {
  const method = opts.method ?? 'GET';
  if (method === 'POST') return postHandler(url, opts);
  const respond = data => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => data, clone() { return { json: async () => data }; } });
  const channelMatch = String(url).match(/\/channels\/(\d+)\/?$/);
  if (channelMatch) return respond({ id: channelMatch[1], guild_id: GUILD_ID, name: 'veranth-admin', type: 0, permission_overwrites: [{ id: GUILD_ID, type: 0, allow: '0', deny: '1024' }] });
  if (String(url).endsWith('/roles')) return respond([{ id: GUILD_ID, name: '@everyone', permissions: '0' }]);
  if (String(url).includes(`/guilds/${GUILD_ID}`)) return respond({ id: GUILD_ID, name: 'test guild' });
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
};
const BASE = Date.now();
function snowflake(daysAgo) {
  const ms = BigInt(Math.floor(BASE - daysAgo * 86400000 - 1420070400000));
  return String((ms << 22n) | BigInt(++seq));
}
const member = (username, daysAgo, opts = {}) => ({
  guild_id: opts.guildId ?? GUILD_ID, roles: opts.roles ?? [], pending: opts.pending ?? false,
  ...(opts.joinedAt ? { joined_at: opts.joinedAt } : {}),
  user: {
    id: opts.id ?? snowflake(daysAgo), username,
    global_name: opts.global === undefined ? username : opts.global,
    avatar: opts.avatar === undefined ? 'abc' : opts.avatar,
    bot: Boolean(opts.bot), public_flags: opts.flags ?? 64, discriminator: '0'
  }
});
const withTimeout = (promise, ms = 1000) => Promise.race([
  promise, new Promise(resolve => setTimeout(() => resolve('__timeout__'), ms))
]);

// ---------- reliability helpers: malformed numbers must not storm ----------
test('adv: close code 4009 is a dead session (re-identify), 4008 backs off longer', () => {
  assert.equal(classifyCloseCode(4009).resume, false);
  assert.ok((classifyCloseCode(4008).minDelayMs ?? 0) >= 5000);
  assert.equal(classifyCloseCode('4004').action, 'fatal'); // string code still fatal
  assert.ok(!classifyCloseCode({ evil: 1 }).message.includes('[object'));
  assert.ok(!classifyCloseCode('x\ny').message.includes('\n'));
});

test('adv: backoff never returns NaN/negative for malformed inputs', () => {
  for (const delay of [
    reconnectDelayMs(NaN, { random: () => 1 }),
    reconnectDelayMs(-5, { random: () => 1 }),
    reconnectDelayMs(Infinity, { random: () => 1 }),
    reconnectDelayMs(0, { baseMs: NaN, random: () => 1 }),
    reconnectDelayMs(0, { baseMs: -100, capMs: -1, random: () => 1 }),
    reconnectDelayMs(3, { random: () => { throw new Error('rng broke'); } }),
    reconnectDelayMs(3, { random: () => NaN })
  ]) {
    assert.ok(Number.isFinite(delay) && delay >= 0 && delay <= 60000, `delay=${delay}`);
  }
  assert.ok(retryAfterMs({ bodyRetryAfterSec: 0 }) >= 100); // no instant retry storm
  const dateHeader = new Date(Date.now() + 3000).toUTCString();
  const fromDate = retryAfterMs({ headerRetryAfter: dateHeader });
  assert.ok(fromDate > 1000 && fromDate <= 3000, `fromDate=${fromDate}`);
});

test('adv: pruneJoins drops stale/malformed even when unsorted or future-dated', () => {
  const now = BASE;
  const joins = [
    { id: 'future', joinedAtMs: now + 86400000 },
    { id: 'old', joinedAtMs: now - 3600000 },
    { id: 'bad', joinedAtMs: NaN },
    null,
    { id: 'fresh', joinedAtMs: now - 1000 },
    { id: 'slight-future', joinedAtMs: now + 30000 }
  ];
  pruneJoins(joins, now);
  assert.deepEqual(joins.map(j => j.id), ['fresh', 'slight-future']);
  const many = Array.from({ length: 400 }, (_, i) => ({ id: String(i), joinedAtMs: now }));
  pruneJoins(many, now, { maxEntries: NaN }); // malformed cap must not uncap memory
  assert.equal(many.length, 300);
});

test('adv: shouldHandleMember rejects absurd user ids', () => {
  assert.equal(shouldHandleMember({ user: { id: '1'.repeat(100000) } }, {}).ok, false);
  assert.equal(shouldHandleMember({ user: { id: '1234567890' } }, {}).ok, false); // 10 digits: not a real snowflake
  assert.equal(shouldHandleMember({ user: { id: '1'.repeat(21) } }, {}).ok, false);
  assert.equal(shouldHandleMember(member('friend', 900), {}).ok, true);
});

// ---------- REST: hangs, retry storms, duplicate cards ----------
test('adv: postJsonWithRetry caps malformed maxRetries', async () => {
  let calls = 0;
  const down = async () => { calls++; return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) }; };
  const res = await postJsonWithRetry({
    fetchImpl: down, url: 'x', token: 't', body: {}, sleep: async () => {}, maxRetries: 1000, random: () => 0
  });
  assert.equal(res.ok, false);
  assert.ok(calls <= 6, `calls=${calls}`);
  const nan = await postJsonWithRetry({
    fetchImpl: down, url: 'x', token: 't', body: {}, sleep: async () => {}, maxRetries: NaN, random: () => 0
  });
  assert.ok(Number.isFinite(nan.attempts));
});

test('adv: hanging fetch times out instead of piling up forever', async () => {
  let sawSignal = false;
  const hang = (url, opts) => { sawSignal = opts?.signal instanceof AbortSignal; return new Promise(() => {}); };
  const res = await withTimeout(postJsonWithRetry({
    fetchImpl: hang, url: 'x', token: 't', body: {}, sleep: async () => {},
    maxRetries: 1, timeoutMs: 50, random: () => 0
  }), 2000);
  assert.notEqual(res, '__timeout__');
  assert.equal(res.ok, false);
  assert.equal(res.attempts, 2);
  assert.equal(sawSignal, true);
});

test('adv: hanging 429 body read does not hang the retry', async () => {
  let calls = 0;
  const flaky = async () => {
    calls++;
    if (calls === 1) {
      return {
        ok: false, status: 429, headers: { get: () => '1' },
        clone() { return { json: () => new Promise(() => {}) }; },
        json: () => new Promise(() => {})
      };
    }
    return { ok: true, status: 200, headers: { get: () => null } };
  };
  const res = await withTimeout(postJsonWithRetry({
    fetchImpl: flaky, url: 'x', token: 't', body: {}, sleep: async () => {}, timeoutMs: 50
  }), 2000);
  assert.notEqual(res, '__timeout__');
  assert.equal(res.ok, true);
});

test('adv: sleep failure stops retrying instead of storming', async () => {
  let calls = 0;
  const down = async () => { calls++; return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) }; };
  const res = await postJsonWithRetry({
    fetchImpl: down, url: 'x', token: 't', body: {},
    sleep: async () => { throw new Error('timer broke'); }, maxRetries: 3
  });
  assert.equal(res.ok, false);
  assert.equal(calls, 1);
});

test('adv: circular card body fails fast without retrying', async () => {
  let calls = 0;
  const body = { embeds: [] };
  body.self = body;
  const res = await postJsonWithRetry({
    fetchImpl: async () => { calls++; return { ok: true, status: 200 }; },
    url: 'x', token: 't', body, sleep: async () => {}
  });
  assert.equal(res.ok, false);
  assert.equal(calls, 0);
});

// ---------- card: injection, malformed assessment, clock ----------
test('adv: sanitize breaks links, mentions, bidi spoofing and lone surrogates', () => {
  const out = sanitize('[click](https://evil.example) <@123456> <@&789> @everyone https://evil.example www.evil.example');
  assert.ok(!out.includes('](https'), out);
  assert.ok(!out.includes('https://'), out);
  assert.ok(!out.includes('www.'), out);
  assert.ok(!out.includes('<@'), out);
  assert.ok(!out.includes('@everyone'), out);
  assert.ok(!sanitize('a\u202eb\u2066c\u200bd').includes('\u202e'));
  const emojiName = 'x'.repeat(99) + '😀😀😀';
  const sliced = sanitize(emojiName, 100);
  assert.doesNotThrow(() => encodeURIComponent(sliced)); // no lone surrogate
});

test('adv: buildCard survives nulls, prototype actions, NaN time, huge reasons', () => {
  const card = buildCard(null, null, null, NaN);
  assert.equal(card.allowed_mentions.parse.length, 0);
  assert.ok(!Number.isNaN(Date.parse(card.embeds[0].timestamp)));
  const proto = buildCard({ user: { username: 'x' } }, { displayName: 'x', _meta: {} },
    { reasons: [], recommendedAction: '__proto__', trustScore: Infinity }, BASE);
  assert.ok(!proto.embeds[0].title.includes('[object'));
  assert.ok(!JSON.stringify(proto).includes('Infinity'));
  let accesses = 0;
  const reasons = new Proxy(new Array(100000), {
    get(target, prop, receiver) {
      if (/^\d+$/.test(String(prop))) accesses++;
      return Reflect.get(target, prop, receiver);
    }
  });
  buildCard({ user: { username: 'x' } }, { displayName: 'x', _meta: { joins10m: Infinity, accountAgeDays: 1e20 } },
    { reasons, recommendedAction: 'allow' }, BASE);
  assert.ok(accesses < 1000, `reason accesses=${accesses}`);
});

// ---------- signals: malformed types and snowflakes ----------
test('adv: snowflake rejects hex, future, huge and too-short ids', () => {
  assert.equal(snowflakeCreatedMs('0x10'), null);
  assert.equal(snowflakeCreatedMs('1234567890'), null);
  assert.equal(snowflakeCreatedMs('9'.repeat(100000)), null);
  const future = String((BigInt(BASE + 10 * 365 * 86400000 - 1420070400000) << 22n) | 1n);
  assert.equal(snowflakeCreatedMs(future), null); // future != brand-new account
  assert.ok(snowflakeCreatedMs(snowflake(30)) > 0);
});

test('adv: toJoinRecord strict types (bot "false" is not a bot)', () => {
  const rec = toJoinRecord({
    member: {
      guild_id: GUILD_ID,
      user: {
        id: snowflake(100), username: { evil: 1 }, global_name: { a: 1 },
        avatar: {}, bot: 'false', public_flags: 64.9, discriminator: {}
      }
    },
    joinedAtMs: BASE
  }, BASE);
  assert.equal(rec.isBot, false);
  assert.equal(rec.hasAvatar, false);
  assert.equal(rec.globalName, null);
  assert.equal(rec.username, '');
  assert.equal(rec.publicFlags, null);
  assert.equal(rec.discriminator, null);
});

test('adv: future-dated joins do not inflate the cohort; huge cohort is capped', () => {
  const futureJoins = Array.from({ length: 10 }, (_, i) => ({
    member: member(`future${i}`, 0.5, { avatar: null, global: null }),
    joinedAtMs: BASE + 7200001
  }));
  const account = memberToAccount(member('friend', 900), futureJoins, BASE);
  assert.equal(account._meta.joins10m, 1);
  assert.equal(account.signals.syncScore, 0);
  const huge = Array.from({ length: 5000 }, (_, i) => ({
    id: snowflake(10), username: `u${i}`, joinedAtMs: BASE
  }));
  const capped = memberToAccount(member('friend2', 900), huge, BASE);
  assert.ok(capped._meta.joins30m <= 1000, `joins30m=${capped._meta.joins30m}`);
  const stats = cohortStats([null, undefined, {}, { name: null }], NaN);
  assert.ok(Number.isFinite(stats.suspicion));
});

// ---------- config: malformed values ----------
test('adv: config rejects control-char / huge tokens and leading-zero ids', () => {
  const channel = '123456789012345678';
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: 'a'.repeat(59) + '\u0000', VERANTH_ADMIN_CHANNEL_ID: channel
  }));
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: 'a'.repeat(5000), VERANTH_ADMIN_CHANNEL_ID: channel
  }));
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: 'a'.repeat(60), VERANTH_ADMIN_CHANNEL_ID: '012345678901234567'
  }), /17～20/);
  assert.deepEqual(parseEnvText('A="123" # comment\nB=\'456\' # comment\n'), { A: '123', B: '456' });
});

test('adv: oversized .env file is rejected instead of loaded into memory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-adv-'));
  const envPath = join(dir, '.env');
  writeFileSync(envPath, `DISCORD_BOT_TOKEN=${'a'.repeat(200000)}\nVERANTH_ADMIN_CHANNEL_ID=123456789012345678\n`);
  assert.throws(() => loadConfig({}, envPath), /太長|過大|太大/);
});

// ---------- tracker: dedupe, rejoin, failed cards, memory, clock ----------
test('adv: tracker ignores malformed members without posting', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  let cards = 0;
  const post = async () => { cards++; };
  assert.equal(await tracker.handle(null, post, BASE), null);
  assert.equal(await tracker.handle({ user: { id: '123' } }, post, BASE), null);
  assert.equal(await tracker.handle(member('x', 10, { id: '9'.repeat(5000) }), post, BASE), null);
  assert.equal(cards, 0);
});

test('adv: replayed join (same joined_at) never duplicates, real rejoin does post', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  let cards = 0;
  const post = async () => { cards++; };
  const m = member('friend', 900, { joinedAt: new Date(BASE).toISOString() });
  await tracker.handle(m, post, BASE);
  await tracker.handle(m, post, BASE + 61000); // gateway replay after resume
  await tracker.handle(m, post, BASE + 10 * 60000);
  assert.equal(cards, 1);
  const rejoined = { ...m, joined_at: new Date(BASE + 30000).toISOString() };
  const tracker2 = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  cards = 0;
  await tracker2.handle(m, post, BASE);
  await tracker2.handle(rejoined, post, BASE + 30000); // left + rejoined within 60s
  assert.equal(cards, 2);
});

test('adv: failed card post can be retried by a duplicate event', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  const m = member('friend', 900, { joinedAt: new Date(BASE).toISOString() });
  let attempts = 0;
  await assert.rejects(tracker.handle(m, async () => { attempts++; throw new Error('rest down'); }, BASE));
  const ok = await tracker.handle(m, async () => { attempts++; }, BASE + 5000);
  assert.ok(ok);
  assert.equal(attempts, 2);
  // { ok:false } result (real postToAdminChannel shape) also marks failure
  const tracker2 = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  attempts = 0;
  await tracker2.handle(m, async () => { attempts++; return { ok: false, status: 403 }; }, BASE);
  await tracker2.handle(m, async () => { attempts++; return { ok: true, status: 200 }; }, BASE + 5000);
  assert.equal(attempts, 2);
  // and once posted, duplicates stay suppressed
  await tracker2.handle(m, async () => { attempts++; return { ok: true }; }, BASE + 6000);
  assert.equal(attempts, 2);
});

test('adv: guild memory is swept after the window and capped across guilds', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  const post = async () => {};
  for (let i = 0; i < 50; i++) {
    await tracker.handle(member(`u${i}`, 900, { guildId: String(1000 + i) }), post, BASE);
  }
  await tracker.handle(member('later', 900, { guildId: '1000' }), post, BASE + 7200001); // audit 2027: 2h retention
  assert.equal(tracker.size('1049'), 0); // stale guild evicted, not retained forever
  const capped = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  for (let i = 0; i < 205; i++) {
    await capped.handle(member(`g${i}`, 900, { guildId: String(2000 + i) }), post, BASE + i);
  }
  assert.equal(capped.size('2000'), 0); // oldest guild evicted at the cap
  assert.equal(capped.size('2204'), 1);
});

test('adv: tracker stores a trimmed member copy, not the raw payload', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  const m = member('x'.repeat(5000), 900, { roles: Array.from({ length: 10000 }, (_, i) => String(i)) });
  m.user.global_name = 'y'.repeat(5000);
  await tracker.handle(m, async () => {}, BASE);
  const stored = tracker.joins(GUILD_ID)[0];
  assert.equal(stored.member.roles, undefined);
  assert.ok(JSON.stringify(stored.member).length < 1000);
});

test('adv: clock drift backwards does not break dedupe or prune the cohort', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  let cards = 0;
  const post = async () => { cards++; };
  const a = member('alpha', 900, { joinedAt: new Date(BASE).toISOString() });
  const b = member('bravo', 900);
  await tracker.handle(a, post, BASE);
  await tracker.handle(b, post, BASE - 60000); // small NTP step backwards
  assert.equal(tracker.size(GUILD_ID), 2);
  assert.ok(tracker.joins(GUILD_ID)[1].joinedAtMs >= tracker.joins(GUILD_ID)[0].joinedAtMs);
  assert.equal(await tracker.handle(a, post, BASE - 30000), null); // still deduped
  const tracker2 = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  await tracker2.handle(a, post, BASE);
  await tracker2.handle(b, post, BASE - 3600000); // big step backwards: cohort rebased, kept
  assert.equal(tracker2.size(GUILD_ID), 2);
  const nanTracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  const assessed = await nanTracker.handle(member('charlie', 900), post, NaN);
  assert.ok(assessed);
});

test('adv: raid of 200 joins stays fast enough to keep heartbeating', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  const cards = [];
  const started = performance.now();
  let last = null;
  for (let i = 0; i < 200; i++) {
    last = await tracker.handle(
      member(`freegift${1001 + i}`, 0.5, { avatar: null, global: null, pending: true, flags: 0 }),
      async card => { cards.push(card); }, BASE + i * 1000);
  }
  await tracker.flushBurst(async card => { cards.push(card); }, BASE + 200000);
  const elapsed = performance.now() - started;
  // Burst aggregation: 11 individual cards + summaries, not 200 cards,
  // and full assessments are capped far below one per join.
  assert.ok(cards.length < 25, `expected summary cards, got ${cards.length}`);
  assert.ok(cards.some(c => c.embeds[0].title.includes('爆量摘要')));
  assert.ok(tracker.stats().fullAssessments < 25,
    `full assessments ${tracker.stats().fullAssessments}`);
  // Audit #4: even a 200-join raid caps at review on join traits alone.
  assert.equal(last.recommendedAction, 'review');
  assert.ok(elapsed < 5000, `200 joins took ${Math.round(elapsed)}ms (heartbeat would starve)`);
});

// ---------- postToAdminChannel: injection, nonce, breaker, queue ----------
const postConfig = channelId => ({ token: 'x'.repeat(60), channelId, guildId: GUILD_ID });

test('adv: channel id path injection never reaches fetch', async () => {
  let fetched = null;
  const res = await postToAdminChannel(
    { token: 'x'.repeat(60), channelId: '../../users/@me/channels' },
    { embeds: [] },
    { fetchImpl: async url => { fetched = url; return { ok: true, status: 200 }; }, errorLog: () => {} });
  assert.equal(res.ok, false);
  assert.equal(fetched, null);
});

test('adv: card post carries a stable nonce so REST retries cannot duplicate', async () => {
  const bodies = [];
  let calls = 0;
  const fetchImpl = privateFetch(async (url, opts) => {
    calls++;
    bodies.push(JSON.parse(opts.body));
    if (calls === 1) return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}) };
    return { ok: true, status: 200, headers: { get: () => null } };
  });
  const res = await postToAdminChannel(postConfig('123456789012345678'), { embeds: [{ title: 't' }] },
    { fetchImpl, sleep: async () => {}, errorLog: () => {} });
  assert.equal(res.ok, true);
  assert.equal(bodies.length, 2);
  assert.ok(typeof bodies[0].nonce === 'string' && bodies[0].nonce.length <= 25);
  assert.equal(bodies[0].nonce, bodies[1].nonce);
  assert.equal(bodies[0].enforce_nonce, true);
});

test('adv: 403 channel trips a breaker instead of spamming every join', async () => {
  let calls = 0;
  let now = BASE;
  const logs = [];
  const deps = {
    fetchImpl: privateFetch(async () => { calls++; return { ok: false, status: 403, headers: { get: () => null }, json: async () => ({}) }; }),
    sleep: async () => {}, errorLog: m => logs.push(m), now: () => now
  };
  const cfg = postConfig('223456789012345678');
  const first = await postToAdminChannel(cfg, { embeds: [] }, deps);
  const second = await postToAdminChannel(cfg, { embeds: [] }, deps);
  assert.equal(first.ok, false);
  assert.equal(second.ok, false);
  assert.equal(calls, 1); // suppressed during cooldown, no fetch, no extra log
  assert.equal(logs.length, 1);
  now += 61000; // cooldown over: try again (admin may have fixed permissions)
  await postToAdminChannel(cfg, { embeds: [] }, deps);
  assert.equal(calls, 2);
});

test('adv: card posts are serialized and the queue is bounded', async () => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const deps = {
    fetchImpl: privateFetch(async () => { calls++; await gate; return { ok: true, status: 200, headers: { get: () => null } }; }),
    sleep: async () => {}, errorLog: () => {}, maxQueue: 2
  };
  const cfg = postConfig('323456789012345678');
  const p1 = postToAdminChannel(cfg, { embeds: [] }, deps);
  const p2 = postToAdminChannel(cfg, { embeds: [] }, deps);
  const third = await withTimeout(postToAdminChannel(cfg, { embeds: [] }, deps), 1000);
  assert.notEqual(third, '__timeout__');
  // Queue full: aggregated into an overflow summary, never dropped.
  assert.equal(third.ok, false);
  assert.equal(third.aggregated, true);
  assert.equal(third.dropped, false);
  for (let i = 0; i < 20 && calls === 0; i++) await new Promise(r => setImmediate(r));
  assert.equal(calls, 1); // serialized: second post has not hit the network yet
  release();
  assert.equal((await p1).ok, true);
  assert.equal((await p2).ok, true);
  // The overflow summary posts once the queue drains.
  for (let i = 0; i < 50 && calls < 3; i++) {
    await new Promise(r => setImmediate(r));
  }
  assert.equal(calls, 3);
});

// ---------- gateway client ----------
function fakeGateway() {
  const sockets = [];
  const timers = [];
  const intervals = [];
  let now = BASE;
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.sent = [];
      this.listeners = new Map();
      this.sendThrows = false;
      sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, event) { for (const fn of this.listeners.get(type) ?? []) fn(event); }
    send(data) {
      if (this.sendThrows) throw new Error('socket exploded');
      this.sent.push(JSON.parse(data));
    }
    close(code) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.emit('close', { code });
    }
    message(payload) {
      this.emit('message', { data: typeof payload === 'string' ? payload : JSON.stringify(payload) });
    }
  }
  const deps = {
    WebSocketImpl: FakeWS,
    setTimeoutImpl: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeoutImpl: t => { if (t) t.cleared = true; },
    setIntervalImpl: (fn, ms) => { const t = { fn, ms, cleared: false }; intervals.push(t); return t; },
    clearIntervalImpl: t => { if (t) t.cleared = true; },
    random: () => 1,
    now: () => now,
    log: () => {}, errorLog: () => {},
    exit: code => { deps.exitCode = code; },
    tracker: createJoinTracker({ locale: 'zh-TW', log: () => {} }),
    fetchImpl: privateFetch(async () => ({ ok: true, status: 200, headers: { get: () => null } }))
  };
  const runTimers = () => { for (const t of timers.splice(0)) if (!t.cleared) t.fn(); };
  return {
    sockets, timers, intervals, deps, runTimers,
    advanceNow: ms => { now += ms; }
  };
}
const botConfig = { token: 'x'.repeat(60), channelId: '123456789012345678', guildId: GUILD_ID };
const hello = { op: 10, d: { heartbeat_interval: 41250 } };
const ready = {
  op: 0, t: 'READY', s: 1,
  d: { session_id: 'sess-1', resume_gateway_url: 'wss://gateway.discord.gg', user: { id: '999999999999999999', username: 'veranth' } }
};

test('adv: double start opens one socket; stale socket cannot kill the new one', () => {
  const f = fakeGateway();
  const bot = createBot(botConfig, f.deps);
  bot.start();
  bot.start();
  assert.equal(f.sockets.length, 1);
  f.sockets[0].message(hello);
  f.sockets[0].message(ready);
  f.sockets[0].close(1006);
  f.runTimers();
  assert.equal(f.sockets.length, 2);
  f.sockets[0].message({ op: 7 }); // stale event from the dead socket
  f.sockets[0].emit('close', { code: 4014 }); // stale fatal must not exit
  assert.equal(f.sockets[1].readyState, 1);
  assert.equal(f.deps.exitCode, undefined);
  bot.stop();
  bot.start(); // restart after stop still works, exactly one new socket
  assert.equal(f.sockets.length, 3);
  bot.stop();
});

test('adv: duplicate hello identifies once; malformed payloads are ignored quietly', async () => {
  const f = fakeGateway();
  const errors = [];
  f.deps.errorLog = (...a) => errors.push(a.join(' '));
  const bot = createBot(botConfig, f.deps);
  bot.start();
  f.sockets[0].message('null');
  f.sockets[0].message('[1,2,3]');
  f.sockets[0].message('"hello"');
  f.sockets[0].message({ op: '10', d: {} });
  f.sockets[0].message('x'.repeat(2000000)); // oversized: never parsed
  f.sockets[0].message(hello);
  f.sockets[0].message(hello);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(f.sockets[0].sent.filter(p => p.op === 2).length, 1);
  assert.deepEqual(errors, []);
  bot.stop();
});

test('adv: garbage/backwards seq never poisons resume', () => {
  const f = fakeGateway();
  const bot = createBot(botConfig, f.deps);
  bot.start();
  f.sockets[0].message(hello);
  f.sockets[0].message(ready); // s=1
  f.sockets[0].message({ op: 0, t: 'GUILD_CREATE', s: 5, d: {} });
  f.sockets[0].message({ op: 0, t: 'GUILD_CREATE', s: 'garbage', d: {} });
  f.sockets[0].message({ op: 0, t: 'GUILD_CREATE', s: 2, d: {} }); // backwards
  f.sockets[0].message({ op: 0, t: 'GUILD_CREATE', s: -1, d: {} });
  f.sockets[0].message({ op: 7 });
  f.runTimers();
  f.sockets[1].message(hello);
  const resume = f.sockets[1].sent.find(p => p.op === 6);
  assert.equal(resume.d.seq, 5);
  bot.stop();
});

test('adv: resume url allowlist — token never sent to a foreign host', () => {
  const f = fakeGateway();
  const bot = createBot(botConfig, f.deps);
  bot.start();
  f.sockets[0].message(hello);
  f.sockets[0].message({
    op: 0, t: 'READY', s: 1,
    d: { session_id: 'sess-1', resume_gateway_url: 'wss://evil.example', user: { id: '999999999999999999', username: 'v' } }
  });
  f.sockets[0].message({ op: 7 });
  f.runTimers();
  assert.match(f.sockets[1].url, /^wss:\/\/gateway\.discord\.gg\//);
  bot.stop();
  // absurd session id: fall back to fresh identify, never resume with it
  const f2 = fakeGateway();
  const bot2 = createBot(botConfig, f2.deps);
  bot2.start();
  f2.sockets[0].message(hello);
  f2.sockets[0].message({
    op: 0, t: 'READY', s: 1,
    d: { session_id: 'x'.repeat(100000), resume_gateway_url: 'wss://gateway.discord.gg', user: { id: '999999999999999999', username: 'v' } }
  });
  f2.sockets[0].message({ op: 7 });
  f2.runTimers();
  f2.sockets[1].message(hello);
  assert.ok(f2.sockets[1].sent.some(p => p.op === 2));
  assert.ok(!f2.sockets[1].sent.some(p => p.op === 6));
  bot2.stop();
});

test('adv: READY/op7 and op9 loops back off instead of storming', () => {
  const f = fakeGateway();
  const bot = createBot(botConfig, f.deps);
  bot.start();
  const delays = [];
  for (let i = 0; i < 4; i++) {
    const s = f.sockets[f.sockets.length - 1];
    s.message(hello);
    s.message(i === 0 ? ready : { op: 0, t: 'RESUMED', s: i + 1, d: {} });
    s.message({ op: 7 });
    delays.push(f.timers[f.timers.length - 1].ms);
    f.runTimers();
  }
  assert.deepEqual(delays, [1000, 2000, 4000, 8000]);
  bot.stop();

  const f2 = fakeGateway();
  const bot2 = createBot(botConfig, f2.deps);
  bot2.start();
  const delays2 = [];
  for (let i = 0; i < 5; i++) {
    const s = f2.sockets[f2.sockets.length - 1];
    s.message(hello);
    s.message({ op: 9, d: false });
    delays2.push(f2.timers[f2.timers.length - 1].ms);
    f2.runTimers();
  }
  assert.ok(delays2[4] > 5000, `op9 delays=${delays2}`); // eventually beyond the 1-5s window
  bot2.stop();
});

test('adv: heartbeat interval clamp and op1 spam cannot storm', () => {
  const f = fakeGateway();
  const bot = createBot(botConfig, f.deps);
  bot.start();
  f.sockets[0].message({ op: 10, d: { heartbeat_interval: 99999999999 } });
  const firstBeat = f.timers[f.timers.length - 1];
  assert.ok(firstBeat.ms <= 120000, `first beat delay=${firstBeat.ms}`);
  f.runTimers();
  assert.ok(f.intervals[f.intervals.length - 1].ms <= 120000);
  f.sockets[0].message(ready);
  const beatsBefore = f.sockets[0].sent.filter(p => p.op === 1).length;
  for (let i = 0; i < 20; i++) f.sockets[0].message({ op: 1 });
  const beatsAfter = f.sockets[0].sent.filter(p => p.op === 1).length;
  assert.ok(beatsAfter - beatsBefore <= 1, `op1 spam sent ${beatsAfter - beatsBefore} beats`);
  bot.stop();
});

test('adv: op1-requested beat does not cause a false zombie kill', () => {
  const f = fakeGateway();
  const bot = createBot(botConfig, f.deps);
  bot.start();
  f.sockets[0].message({ op: 10, d: { heartbeat_interval: 100 } });
  f.sockets[0].message(ready);
  f.runTimers(); // first interval beat
  f.sockets[0].message({ op: 11 }); // ack
  f.advanceNow(2000);
  f.sockets[0].message({ op: 1 }); // server asks for a beat now
  f.intervals[f.intervals.length - 1].fn(); // interval tick right after: not a zombie yet
  assert.equal(f.sockets[0].readyState, 1);
  f.intervals[f.intervals.length - 1].fn(); // still no ack after a full interval beat: zombie
  assert.equal(f.sockets[0].readyState, 3);
  bot.stop();
});

test('adv: send() throwing closes and reconnects instead of crashing', () => {
  const f = fakeGateway();
  const bot = createBot(botConfig, f.deps);
  bot.start();
  f.sockets[0].message({ op: 10, d: { heartbeat_interval: 100 } });
  f.sockets[0].message(ready);
  f.sockets[0].sendThrows = true;
  assert.doesNotThrow(() => f.runTimers()); // first heartbeat tick
  assert.equal(f.sockets[0].readyState, 3);
  bot.stop();
});

test('adv: socket that never says hello is recycled', () => {
  const f = fakeGateway();
  const bot = createBot(botConfig, f.deps);
  bot.start();
  const helloTimer = f.timers.find(t => t.ms === 30000);
  assert.ok(helloTimer, 'expected a hello deadline timer');
  helloTimer.fn();
  assert.equal(f.sockets[0].readyState, 3);
  f.runTimers(); // reconnect timer
  assert.equal(f.sockets.length, 2);
  bot.stop();
});

test('adv: identify that never becomes READY is recycled with fresh identify', () => {
  const f = fakeGateway();
  const bot = createBot(botConfig, f.deps);
  bot.start();
  f.sockets[0].message(hello); // identify sent, then silence (acks still flow)
  f.advanceNow(46000);
  f.runTimers(); // heartbeat tick notices the auth deadline
  assert.equal(f.sockets[0].readyState, 3);
  f.runTimers();
  assert.equal(f.sockets.length, 2);
  f.sockets[1].message(hello);
  assert.ok(f.sockets[1].sent.some(p => p.op === 2));
  bot.stop();
});

test('adv: throwing log function cannot break reconnect', () => {
  const f = fakeGateway();
  f.deps.log = () => { throw new Error('log broke'); };
  f.deps.errorLog = () => { throw new Error('log broke'); };
  const bot = createBot(botConfig, f.deps);
  bot.start();
  assert.doesNotThrow(() => {
    f.sockets[0].message(hello);
    f.sockets[0].message(ready);
    f.sockets[0].close(1006);
  });
  f.runTimers();
  assert.equal(f.sockets.length, 2);
  bot.stop();
});

test('adv: duplicate READY cannot overwrite the session; pre-hello joins ignored', async () => {
  const f = fakeGateway();
  let handled = 0;
  f.deps.tracker = { handle: async () => { handled++; } };
  const bot = createBot(botConfig, f.deps);
  bot.start();
  const join = { op: 0, t: 'GUILD_MEMBER_ADD', s: 1, d: member('friend', 900) };
  f.sockets[0].message(join); // before hello: ignore
  f.sockets[0].message(hello);
  f.sockets[0].message(ready);
  f.sockets[0].message({
    op: 0, t: 'READY', s: 2,
    d: { session_id: 'sess-evil', resume_gateway_url: 'wss://gateway.discord.gg', user: { id: '111111111111111111', username: 'x' } }
  });
  f.sockets[0].message({ ...join, s: 3 });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(handled, 1);
  f.sockets[0].message({ op: 7 });
  f.runTimers();
  f.sockets[1].message(hello);
  assert.equal(f.sockets[1].sent.find(p => p.op === 6).d.session_id, 'sess-1');
  bot.stop();
});

test('adv: duplicate close events schedule exactly one reconnect', () => {
  const f = fakeGateway();
  const bot = createBot(botConfig, f.deps);
  bot.start();
  f.sockets[0].message(hello);
  f.sockets[0].message(ready);
  const before = f.timers.length;
  f.sockets[0].close(1006);
  f.sockets[0].emit('close', { code: 1006 });
  f.sockets[0].emit('close', { code: 1006 });
  const reconnectTimers = f.timers.slice(before).filter(t => !t.cleared);
  assert.equal(reconnectTimers.length, 1);
  f.runTimers();
  assert.equal(f.sockets.length, 2);
  bot.stop();
});

test('adv: shadow boundary still holds through the gateway path', async () => {
  resetRecentJoins();
  const cards = [];
  const a = await handleMemberAdd(
    member('@everyone [click](https://evil.example)', 900),
    async c => { cards.push(c); return { ok: true }; });
  assert.ok(a);
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0].allowed_mentions, { parse: [] });
  assert.ok(!cards[0].embeds[0].description.includes('](https'));
  assert.ok(!cards[0].embeds[0].description.includes('@everyone'));
});
