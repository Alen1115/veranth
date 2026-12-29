import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  snowflakeCreatedMs, memberToAccount, usernameFeatures, cohortStats, toJoinRecord
} from '../bot/signals.js';
import { buildCard, sanitize } from '../bot/card.js';
import {
  handleMemberAdd, createJoinTracker, createBot, resetRecentJoins, INTENTS
} from '../bot/index.js';
import { parseEnvText, validateConfig, loadConfig } from '../bot/config.js';
import {
  reconnectDelayMs, classifyCloseCode, isRetryableStatus, retryAfterMs,
  postJsonWithRetry, pruneJoins, shouldHandleMember, MAX_RECENT_JOINS
} from '../bot/reliability.js';

let seq = 0;
const BASE = Date.now();
function snowflake(daysAgo) {
  const ms = BigInt(Math.floor(BASE - daysAgo * 86400000 - 1420070400000));
  return String((ms << 22n) | BigInt(++seq));
}
const member = (username, daysAgo, opts = {}) => ({
  guild_id: opts.guildId ?? '111', roles: [], pending: opts.pending ?? false,
  user: {
    id: snowflake(daysAgo), username,
    global_name: opts.global === undefined ? username : opts.global,
    avatar: opts.avatar === undefined ? 'abc' : opts.avatar,
    bot: Boolean(opts.bot), public_flags: opts.flags ?? 64, discriminator: '0'
  }
});
const raidMember = i => member(`freegift${1001 + i}`, 0.5,
  { avatar: null, global: null, pending: true, flags: 0 });
async function runScenario(joins) {
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  const cards = [];
  const actions = [];
  let last = null;
  for (const { m, atMs } of joins) {
    last = await tracker.handle(m, async c => { cards.push(c); }, BASE + atMs);
    actions.push(last.recommendedAction);
  }
  return { last, actions, cards, tracker };
}

test('snowflake gives account age', () => {
  const created = snowflakeCreatedMs(snowflake(365));
  assert.ok(Math.abs(Date.now() - created - 365 * 86400000) < 5000);
  assert.equal(snowflakeCreatedMs('not-a-number'), null);
  assert.equal(snowflakeCreatedMs('0'), null);
});

test('member signals: old account calm, burst raises sync', () => {
  const now = Date.now();
  const old = memberToAccount(member('friend', 1000), [], now);
  assert.equal(old.signals.accountAgeDays, 1000);
  assert.equal(old.signals.syncScore, 0);
  const joins = Array.from({ length: 7 }, (_, i) => ({
    id: String(i), username: `raid${i}`, joinedAtMs: now
  }));
  const raid = memberToAccount(member('freegift1234', 1, { avatar: null }), joins, now);
  assert.ok(raid.signals.syncScore > 0.8);
  assert.ok(raid.signals.contentSimilarity > 0.2);
  assert.equal(raid.agent, null); // bot flag never becomes authorization
});

test('username features: template, digit tail, keyword, entropy', () => {
  const a = usernameFeatures('freegift1001');
  const b = usernameFeatures('freegift9876');
  assert.equal(a.templateKey, b.templateKey);
  assert.equal(a.digitTail, 4);
  assert.equal(a.hasKeyword, true);
  assert.ok(a.patternRisk >= 0.8);
  const legit = usernameFeatures('mei_ling');
  assert.equal(legit.hasKeyword, false);
  assert.ok(legit.patternRisk < 0.2);
  assert.ok(usernameFeatures('aaaaaaaa').entropy < usernameFeatures('mei_ling').entropy);
  // 'winter' must not trip the keyword list via 'win'
  assert.equal(usernameFeatures('winter').hasKeyword, false);
});

test('cohort stats: raid traits high, friend traits low, unknown stays null', () => {
  const raidRecords = Array.from({ length: 8 }, (_, i) =>
    toJoinRecord({ member: raidMember(i), joinedAtMs: BASE + i * 60000 }, BASE));
  const raid = cohortStats(raidRecords, BASE + 7 * 60000);
  assert.equal(raid.new1dShare, 1);
  assert.equal(raid.noAvatarShare, 1);
  assert.equal(raid.noGlobalNameShare, 1);
  assert.equal(raid.pendingShare, 1);
  assert.equal(raid.templateShare, 1);
  assert.equal(raid.sameDayCreatedShare, 1);
  assert.ok(raid.suspicion >= 0.95);

  const friendRecords = ['xiaoming', 'ah_jie', 'mei_ling', 'kenji.t']
    .map((name, i) => toJoinRecord(
      { member: member(name, 900 + i * 300), joinedAtMs: BASE + i * 60000 }, BASE));
  const friends = cohortStats(friendRecords, BASE + 3 * 60000);
  assert.equal(friends.new7dShare, 0);
  assert.equal(friends.noAvatarShare, 0);
  assert.ok(friends.suspicion < 0.1);

  // pending unknown for everyone -> null, never invented as 0 or 1
  const unknown = cohortStats([toJoinRecord({ id: snowflake(10), username: 'x', joinedAtMs: BASE }, BASE)], BASE);
  assert.equal(unknown.pendingShare, null);
  assert.equal(unknown.suspicion, 0); // one join is not a cohort
});

test('raid fills goal/long/content groups; unmeasurable signals omitted', () => {
  const joins = Array.from({ length: 8 }, (_, i) =>
    ({ member: raidMember(i), joinedAtMs: BASE + i * 60000 }));
  const account = memberToAccount(joins[7].member, joins, BASE + 7 * 60000);
  assert.ok(account.syncGroup);
  assert.ok(account.contentGroup);
  assert.ok(account.goalGroup);
  assert.ok(account.longWindowGroup);
  assert.equal(account.hashGroup, null);
  for (const omitted of ['beneficiaryConcentration', 'sharedHashClusterSize',
    'reportsUpheld', 'activeDays', 'behaviorChangeScore', 'scopeViolationScore']) {
    assert.equal(account.signals[omitted], undefined, `${omitted} must be omitted, not invented`);
  }
  assert.ok(account.signals.goalCoordinationScore >= 0.9);
  assert.ok(account.signals.longWindowCoordination >= 0.8);
  assert.equal(account._meta.joins10m, 8);
  assert.equal(account._meta.cohort.new1dShare, 1);
});

test('scenario: single old friend is allow', async () => {
  const { last } = await runScenario([{ m: member('xiaoming', 1200), atMs: 0 }]);
  assert.equal(last.recommendedAction, 'allow');
});

test('scenario: group of old friends together is never review/block', async () => {
  const names = ['xiaoming', 'ah_jie', 'mei_ling', 'kenji.t', 'sara_w', 'david99', 'yuki_moon', 'tom_h'];
  const ages = [1200, 800, 2000, 450, 1500, 900, 3000, 600];
  const offsets = [0, 40000, 150000, 210000, 330000, 390000, 480000, 540000];
  const { actions, last } = await runScenario(names.map((name, i) => ({
    m: member(name, ages[i], { global: `${name} 朋友` }), atMs: offsets[i]
  })));
  for (const action of actions) assert.ok(['allow', 'challenge'].includes(action), action);
  assert.equal(last.recommendedAction, 'allow');
  // even all in the same second
  const sameSecond = await runScenario(names.map((name, i) => ({
    m: member(name, ages[i], { global: `${name} 朋友` }), atMs: 0
  })));
  assert.ok(['allow', 'challenge'].includes(sameSecond.last.recommendedAction));
});

test('scenario: extreme raid escalates to review, capped there on join traits', async () => {
  const { actions, last } = await runScenario(
    Array.from({ length: 8 }, (_, i) => ({ m: raidMember(i), atMs: i * 60000 })));
  assert.equal(actions[4], 'review'); // 5th join
  // Audit #4: join traits alone cap at review; block needs harm evidence.
  assert.equal(last.recommendedAction, 'review'); // 8th join
  assert.equal(last.joinOnlyEvidence, true);
  assert.equal(last.harmEvidence, false);
  assert.ok(last.confidence >= 60);
  assert.ok(last.coordinationRisk >= 70);
  assert.equal(last.effectiveAction, 'allow'); // shadow: suggestion only
});

test('scenario: moderate raid reviews; raid with avatars does not block', async () => {
  const five = await runScenario(
    Array.from({ length: 5 }, (_, i) => ({ m: raidMember(i), atMs: i * 30000 })));
  assert.equal(five.last.recommendedAction, 'review');
  const withAvatars = await runScenario(Array.from({ length: 8 }, (_, i) => ({
    m: member(`freegift${1001 + i}`, 2), atMs: i * 60000
  })));
  assert.notEqual(withAvatars.last.recommendedAction, 'block');
  assert.equal(withAvatars.last.recommendedAction, 'review');
});

test('scenario: single brand-new account is not review/block', async () => {
  const { last } = await runScenario([
    { m: member('newcomer_lee', 0, { avatar: null, global: null, flags: 0 }), atMs: 0 }
  ]);
  assert.ok(['allow', 'challenge'].includes(last.recommendedAction));
});

test('card is shadow-only advice with scores and reasons, no pings', async () => {
  resetRecentJoins();
  const cards = [];
  const a = await handleMemberAdd(member('@everyone', 900), async c => cards.push(c));
  assert.equal(cards.length, 1);
  const embed = cards[0].embeds[0];
  assert.match(embed.title, /VERANTH suggestion/); // default locale is English (v0.8.0)
  assert.match(embed.description, /no kicks|never kicks|does not kick/i);
  assert.deepEqual(cards[0].allowed_mentions, { parse: [] });
  assert.ok(!embed.description.includes('@everyone'));
  assert.ok(['allow', 'challenge', 'review', 'block'].includes(a.recommendedAction));
  assert.equal(sanitize('@everyone'), '@\u200beveryone');
});

test('raid card shows cohort context, plain reasons and honest limits', async () => {
  const { cards } = await runScenario(
    Array.from({ length: 8 }, (_, i) => ({ m: raidMember(i), atMs: i * 60000 })));
  const embed = cards[cards.length - 1].embeds[0];
  const field = name => embed.fields.find(f => f.name.includes(name))?.value ?? '';
  assert.match(field('這波加入'), /10 分鐘 8 人/);
  assert.match(field('這波加入'), /1 天內新帳號 100%/);
  assert.match(field('這波加入'), /沒頭像 100%/);
  assert.match(field('理由'), /模板/);
  assert.match(field('誠實限制'), /量不到誰受益/);
  assert.match(field('誠實限制'), /看不到訊息內容/);
  assert.match(embed.description, /不會封鎖/);
  for (const f of embed.fields) assert.ok(f.value.length <= 1024, f.name);
});

test('tracker dedupes duplicate joins, caps memory, isolates guilds', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  const cards = [];
  const post = async c => { cards.push(c); };
  const m = member('xiaoming', 1200);
  const first = await tracker.handle(m, post, BASE);
  const dup = await tracker.handle(m, post, BASE + 5000); // replay within 60s
  assert.ok(first);
  assert.equal(dup, null);
  assert.equal(cards.length, 1);
  const rejoin = await tracker.handle(m, post, BASE + 120000); // real rejoin later
  assert.ok(rejoin);
  assert.equal(cards.length, 2);
  assert.equal(tracker.size('111'), 1); // replaced, not duplicated

  await tracker.handle(member('other_guild_friend', 900, { guildId: '222' }), post, BASE);
  assert.equal(tracker.size('111'), 1);
  assert.equal(tracker.size('222'), 1);

  const joins = Array.from({ length: MAX_RECENT_JOINS + 50 },
    (_, i) => ({ id: String(i), joinedAtMs: BASE + i }));
  pruneJoins(joins, BASE + MAX_RECENT_JOINS + 50);
  assert.equal(joins.length, MAX_RECENT_JOINS);
  const stale = [{ id: 'a', joinedAtMs: BASE }, { id: 'b', joinedAtMs: BASE + 31 * 60000 }];
  pruneJoins(stale, BASE + 31 * 60000);
  assert.deepEqual(stale.map(j => j.id), ['b']);
});

test('config validation: trim, snowflake format, plain errors, no token echo', () => {
  const token = 'a'.repeat(60);
  const ok = validateConfig({
    DISCORD_BOT_TOKEN: `  "${token}"  `,
    VERANTH_ADMIN_CHANNEL_ID: ' 123456789012345678 ',
    VERANTH_GUILD_ID: ' 223456789012345678 '
  });
  assert.equal(ok.token, token);
  assert.equal(ok.channelId, '123456789012345678');
  assert.equal(ok.guildId, '223456789012345678');
  // guild id is required: the bot is bound to exactly one guild
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: token, VERANTH_ADMIN_CHANNEL_ID: '123456789012345678',
    VERANTH_GUILD_ID: ''
  }), /還沒填伺服器 ID（必填）/);
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: token, VERANTH_ADMIN_CHANNEL_ID: '123456789012345678'
  }), /還沒填伺服器 ID（必填）/);
  assert.throws(() => validateConfig({ DISCORD_BOT_TOKEN: 'short', VERANTH_ADMIN_CHANNEL_ID: '123456789012345678' }), /太短/);
  assert.throws(() => validateConfig({ DISCORD_BOT_TOKEN: `${token} extra`, VERANTH_ADMIN_CHANNEL_ID: '123456789012345678' }), /空格/);
  assert.throws(() => validateConfig({ DISCORD_BOT_TOKEN: token, VERANTH_ADMIN_CHANNEL_ID: 'veranth-建議' }), /17～20 位數字/);
  assert.throws(() => validateConfig({ DISCORD_BOT_TOKEN: token, VERANTH_ADMIN_CHANNEL_ID: '123456789012345678', VERANTH_GUILD_ID: 'abc' }), /伺服器 ID/);
  try {
    validateConfig({ DISCORD_BOT_TOKEN: token, VERANTH_ADMIN_CHANNEL_ID: 'nope' });
    assert.fail('should throw');
  } catch (err) {
    assert.ok(!err.message.includes(token));
  }
});

test('config parsing: env file, export, comments, empty env falls back', () => {
  const parsed = parseEnvText('﻿export A=1 # comment\r\nB=" 2 "\n# ignored\nC=3\n');
  assert.deepEqual(parsed, { A: '1', B: '2', C: '3' });
  const token = 'b'.repeat(60);
  const dir = mkdtempSync(join(tmpdir(), 'veranth-bot-test-'));
  const envPath = join(dir, '.env');
  writeFileSync(envPath,
    `DISCORD_BOT_TOKEN=${token}\nVERANTH_ADMIN_CHANNEL_ID=123456789012345678\nVERANTH_GUILD_ID=223456789012345678\n`);
  // empty/whitespace env vars count as unset and fall back to the file
  const cfg = loadConfig(
    { DISCORD_BOT_TOKEN: '   ', VERANTH_ADMIN_CHANNEL_ID: '', VERANTH_GUILD_ID: '' }, envPath);
  assert.equal(cfg.token, token);
  assert.equal(cfg.channelId, '123456789012345678');
  assert.equal(cfg.guildId, '223456789012345678');
  // a real env value wins over the file
  const envToken = 'c'.repeat(60);
  assert.equal(loadConfig({ DISCORD_BOT_TOKEN: envToken }, envPath).token, envToken);
  assert.throws(() => loadConfig({}, join(dir, 'missing.env')), /還沒填鑰匙/);
});

test('reliability: backoff grows with jitter and caps', () => {
  assert.equal(reconnectDelayMs(0, { random: () => 1 }), 1000);
  assert.equal(reconnectDelayMs(1, { random: () => 1 }), 2000);
  assert.equal(reconnectDelayMs(2, { random: () => 1 }), 4000);
  assert.equal(reconnectDelayMs(30, { random: () => 1 }), 60000);
  assert.equal(reconnectDelayMs(0, { random: () => 0 }), 500);
  assert.ok(reconnectDelayMs(3, { random: () => 0.5 }) < reconnectDelayMs(3, { random: () => 1 }));
});

test('reliability: close codes fatal vs resume vs re-identify', () => {
  assert.equal(classifyCloseCode(4004).action, 'fatal');
  assert.match(classifyCloseCode(4004, 'zh-TW').message, /鑰匙/);
  assert.equal(classifyCloseCode(4014).action, 'fatal');
  assert.match(classifyCloseCode(4014, 'zh-TW').message, /SERVER MEMBERS INTENT/);
  assert.deepEqual(
    (({ action, resume }) => ({ action, resume }))(classifyCloseCode(1006)),
    { action: 'reconnect', resume: true });
  assert.equal(classifyCloseCode(4007).resume, false);
});

test('reliability: REST retry honors 429, retries 5xx/network, never 403', async () => {
  assert.equal(isRetryableStatus(429), true);
  assert.equal(isRetryableStatus(503), true);
  assert.equal(isRetryableStatus(403), false);
  assert.equal(retryAfterMs({ bodyRetryAfterSec: 2.5 }), 2500);
  assert.equal(retryAfterMs({ headerRetryAfter: '3' }), 3000);
  assert.equal(retryAfterMs({ bodyRetryAfterSec: 9999 }), 30000);

  const sleeps = [];
  const sleep = async ms => { sleeps.push(ms); };
  let calls = 0;
  const flaky = async () => {
    calls++;
    if (calls === 1) {
      return { ok: false, status: 429, headers: { get: () => null },
        clone() { return { json: async () => ({ retry_after: 1.5 }) }; } };
    }
    if (calls === 2) throw new Error('socket reset');
    return { ok: true, status: 200, headers: { get: () => null } };
  };
  const ok = await postJsonWithRetry({ fetchImpl: flaky, url: 'x', token: 't', body: {}, sleep, random: () => 0 });
  assert.equal(ok.ok, true);
  assert.equal(ok.attempts, 3);
  assert.equal(sleeps[0], 1500);

  let forbiddenCalls = 0;
  const forbidden = async () => {
    forbiddenCalls++;
    return { ok: false, status: 403, headers: { get: () => null }, json: async () => ({}) };
  };
  const no = await postJsonWithRetry({ fetchImpl: forbidden, url: 'x', token: 't', body: {}, sleep, locale: 'zh-TW' });
  assert.equal(no.ok, false);
  assert.equal(forbiddenCalls, 1);
  assert.match(no.message, /發訊息權限/);

  const down = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) });
  const exhausted = await postJsonWithRetry({ fetchImpl: down, url: 'x', token: 't', body: {}, sleep, maxRetries: 2, random: () => 0 });
  assert.equal(exhausted.ok, false);
  assert.equal(exhausted.attempts, 3);
});

test('guild filter: wrong guild, self and malformed are skipped', () => {
  const good = member('friend', 900);
  assert.equal(shouldHandleMember(good, { guildId: '111' }).ok, true);
  assert.equal(shouldHandleMember(good, { guildId: '999' }).reason, 'other-guild');
  assert.equal(shouldHandleMember(good, { selfId: good.user.id }).reason, 'self');
  assert.equal(shouldHandleMember({ user: {} }, {}).reason, 'malformed');
  assert.equal(shouldHandleMember(null, {}).reason, 'malformed');
});

// --- gateway client with a fake WebSocket + fake timers ---
function fakeGateway() {
  const sockets = [];
  const timers = [];
  const intervals = [];
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.sent = [];
      this.listeners = new Map();
      sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, event) { for (const fn of this.listeners.get(type) ?? []) fn(event); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close(code) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.emit('close', { code });
    }
    message(payload) { this.emit('message', { data: JSON.stringify(payload) }); }
  }
  const deps = {
    WebSocketImpl: FakeWS,
    setTimeoutImpl: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeoutImpl: t => { if (t) t.cleared = true; },
    setIntervalImpl: (fn, ms) => { const t = { fn, ms, cleared: false }; intervals.push(t); return t; },
    clearIntervalImpl: t => { if (t) t.cleared = true; },
    random: () => 0,
    // startup/periodic privacy guard: mock a private admin channel in
    // the bound guild (@everyone explicitly denied View Channel)
    fetchImpl: async url => {
      const data = url.includes('/channels/')
        ? { id: '123456789012345678', guild_id: '223456789012345678',
            name: 'veranth-建議', type: 0,
            permission_overwrites: [
              { id: '223456789012345678', type: 0, allow: '0', deny: '1024' }] }
        : url.endsWith('/roles')
          ? [{ id: '223456789012345678', name: '@everyone', permissions: '0' }]
          : { id: '223456789012345678', name: '測試伺服器' };
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => data };
    },
    log: () => {}, errorLog: () => {},
    exit: code => { deps.exitCode = code; },
    tracker: createJoinTracker({ locale: 'zh-TW', log: () => {} })
  };
  const runTimers = () => {
    for (const t of timers.splice(0)) if (!t.cleared) t.fn();
  };
  return { sockets, timers, intervals, deps, runTimers };
}
const botConfig = { token: 'x'.repeat(60), channelId: '123456789012345678', guildId: '223456789012345678', locale: 'zh-TW' };
const hello = { op: 10, d: { heartbeat_interval: 41250 } };
const ready = {
  op: 0, t: 'READY', s: 1,
  d: { session_id: 'sess-1', resume_gateway_url: 'wss://resume.example', user: { id: '999', username: 'veranth' } }
};

test('gateway: identify uses minimal intents, op7 resumes with op6', async () => {
  const { sockets, deps, runTimers } = fakeGateway();
  const bot = createBot(botConfig, deps);
  bot.start();
  sockets[0].message(hello);
  const identify = sockets[0].sent.find(p => p.op === 2);
  assert.equal(identify.d.intents, INTENTS);
  assert.equal(INTENTS & 32768, 0); // message-content intent never requested
  sockets[0].message(ready);
  sockets[0].message({ op: 7 });
  runTimers(); // reconnect timer
  assert.equal(sockets.length, 2);
  assert.match(sockets[1].url, /resume\.example/);
  sockets[1].message(hello);
  const resume = sockets[1].sent.find(p => p.op === 6);
  assert.equal(resume.d.session_id, 'sess-1');
  bot.stop();
});

test('gateway: op9 invalid session re-identifies after a wait', async () => {
  const { sockets, timers, deps, runTimers } = fakeGateway();
  const bot = createBot(botConfig, deps);
  bot.start();
  sockets[0].message(hello);
  sockets[0].message(ready);
  timers.length = 0;
  sockets[0].message({ op: 9, d: false });
  assert.equal(timers.length, 1);
  assert.ok(timers[0].ms >= 1000 && timers[0].ms <= 5000);
  runTimers();
  sockets[1].message(hello);
  assert.ok(sockets[1].sent.some(p => p.op === 2));
  assert.ok(!sockets[1].sent.some(p => p.op === 6));
  bot.stop();
});

test('gateway: heartbeat ACK missing -> zombie reconnect', async () => {
  const { sockets, timers, intervals, deps, runTimers } = fakeGateway();
  const bot = createBot(botConfig, deps);
  bot.start();
  sockets[0].message({ op: 10, d: { heartbeat_interval: 100 } });
  sockets[0].message(ready);
  runTimers(); // first beat (jitter 0 with random () => 0)
  assert.ok(sockets[0].sent.some(p => p.op === 1));
  assert.equal(bot.getState().awaitingAck, true);
  intervals[intervals.length - 1].fn(); // next tick, still no ACK
  assert.equal(sockets[0].readyState, 3); // closed as zombie
  runTimers();
  assert.equal(sockets.length, 2);
  bot.stop();
});

test('gateway: heartbeat ACK clears zombie state; fatal code exits', async () => {
  const { sockets, deps, runTimers } = fakeGateway();
  const bot = createBot(botConfig, deps);
  bot.start();
  sockets[0].message(hello);
  runTimers();
  sockets[0].message({ op: 11 });
  assert.equal(bot.getState().awaitingAck, false);
  sockets[0].close(4014);
  assert.equal(deps.exitCode, 1);
  runTimers();
  assert.equal(sockets.length, 1); // no reconnect after fatal
});

test('gateway: reconnect delay backs off instead of fixed 5s', async () => {
  const { sockets, timers, deps, runTimers } = fakeGateway();
  deps.random = () => 1;
  const bot = createBot(botConfig, deps);
  bot.start();
  sockets[0].close(1006);
  const firstDelay = timers[timers.length - 1].ms;
  runTimers();
  sockets[1].close(1006);
  const secondDelay = timers[timers.length - 1].ms;
  assert.equal(firstDelay, 1000);
  assert.equal(secondDelay, 2000);
  bot.stop();
});

test('bot source contains no moderation API calls', () => {
  for (const file of ['index.js', 'signals.js', 'card.js', 'config.js', 'reliability.js', 'channel-privacy.js', 'mock-test.js']) {
    const src = readFileSync(new URL(`../bot/${file}`, import.meta.url), 'utf8');
    for (const banned of ['/bans', '/kick', 'communication_disabled', '/roles/', "method: 'DELETE'", "method: 'PUT'", "method: 'PATCH'"]) {
      assert.ok(!src.includes(banned), `${file} must not contain ${banned}`);
    }
  }
});

test('launch page and start scripts exist, offline, with copyable commands', () => {
  const launchPath = new URL('../launch.html', import.meta.url);
  assert.ok(existsSync(launchPath));
  const launch = readFileSync(launchPath, 'utf8');
  // og:/twitter: meta URLs are read by share-preview scrapers only; the
  // page itself never fetches them, so offline use is unaffected. They are
  // the ONLY external URLs allowed anywhere in the file.
  const launchNoMeta = launch.replace(/<meta (?:property="og:|name="twitter:)[^>]*>/g, '');
  assert.ok(!/https?:\/\//.test(launchNoMeta), 'launch.html must work offline: no external URLs outside og/twitter meta');
  assert.match(launch, /node bot\\index\.js/);
  assert.match(launch, /cd \/d/);
  assert.match(launch, /無法辨識/);
  assert.match(launch, /SERVER MEMBERS INTENT/);
  for (const script of ['start.bat', 'start.sh']) {
    const path = new URL(`../bot/${script}`, import.meta.url);
    assert.ok(existsSync(path), script);
    assert.match(readFileSync(path, 'utf8'), /bot[\\/]index\.js/);
  }
});
