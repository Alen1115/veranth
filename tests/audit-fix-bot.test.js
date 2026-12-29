// Audit fixes 1+2: admin-channel privacy guard (fail closed) and a
// required VERANTH_GUILD_ID binding the bot to exactly one guild.
// All Discord REST traffic is mocked fetch; no network, no real token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateConfig, validateBotConfig } from '../bot/config.js';
import {
  evaluateChannelPrivacy, checkAdminChannelPrivacy,
  resetChannelPrivacyCache, VIEW_CHANNEL
} from '../bot/channel-privacy.js';
import {
  createBot, createJoinTracker, postToAdminChannel, resetCardPostState
} from '../bot/index.js';

const GUILD_ID = '123456789012345678';
const CHANNEL_ID = '223456789012345678';
const MOD_ROLE_ID = '323456789012345678';
const ADMIN_ROLE_ID = '423456789012345678';
const MEMBER_ID = '523456789012345678';
const TOKEN = 'x'.repeat(60);
const cfg = { token: TOKEN, channelId: CHANNEL_ID, guildId: GUILD_ID, locale: 'zh-TW' };

const privateChannel = (overrides = {}) => ({
  id: CHANNEL_ID, guild_id: GUILD_ID, name: 'veranth-建議', type: 0,
  permission_overwrites: [
    { id: GUILD_ID, type: 0, allow: '0', deny: String(VIEW_CHANNEL) },
    { id: MOD_ROLE_ID, type: 0, allow: String(VIEW_CHANNEL), deny: '0' },
    { id: MEMBER_ID, type: 1, allow: String(VIEW_CHANNEL), deny: '0' }
  ],
  ...overrides
});
const guild = (overrides = {}) => ({ id: GUILD_ID, name: '我的伺服器', ...overrides });
const roles = (overrides = {}) => [
  { id: GUILD_ID, name: '@everyone', permissions: overrides.everyonePermissions ?? '0' },
  { id: MOD_ROLE_ID, name: '審核人員', permissions: '0' },
  { id: ADMIN_ROLE_ID, name: '管理員', permissions: '8' } // Administrator
];

/** Mock Discord REST. Records calls; routes channel/guild/roles/post. */
function mockDiscord({ channel = privateChannel(), guildData = guild(),
  rolesData = roles(), fail = {} } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method ?? 'GET';
    calls.push({ url, method, auth: opts.headers?.Authorization });
    const respond = data => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => data, clone() { return { json: async () => data }; }
    });
    const failWith = spec => {
      if (spec === 'throw') throw new Error('socket reset');
      if (spec === 'bad-json') {
        return { ok: true, status: 200, headers: { get: () => null },
          json: async () => { throw new Error('not json'); } };
      }
      return { ok: false, status: spec, headers: { get: () => null },
        json: async () => ({}) };
    };
    if (method === 'POST') return fail.post ? failWith(fail.post) : respond({ id: '1' });
    if (url.includes(`/channels/${CHANNEL_ID}`)) {
      return fail.channel ? failWith(fail.channel) : respond(channel);
    }
    if (url.endsWith('/roles')) return fail.roles ? failWith(fail.roles) : respond(rolesData);
    if (url.includes(`/guilds/${GUILD_ID}`)) {
      return fail.guild ? failWith(fail.guild) : respond(guildData);
    }
    return failWith(404);
  };
  return { fetchImpl, calls, posts: () => calls.filter(c => c.method === 'POST') };
}

test('audit2: VERANTH_GUILD_ID is required and must be a snowflake', () => {
  const base = { DISCORD_BOT_TOKEN: TOKEN, VERANTH_ADMIN_CHANNEL_ID: CHANNEL_ID };
  assert.throws(() => validateConfig({ ...base }), /還沒填伺服器 ID（必填）/);
  assert.throws(() => validateConfig({ ...base, VERANTH_GUILD_ID: '' }), /必填/);
  assert.throws(() => validateConfig({ ...base, VERANTH_GUILD_ID: '在這裡貼上伺服器ID' }), /必填/);
  assert.throws(() => validateConfig({ ...base, VERANTH_GUILD_ID: 'abc' }), /17～20 位數字/);
  assert.throws(() => validateConfig({ ...base, VERANTH_GUILD_ID: '123' }), /17～20 位數字/);
  assert.equal(validateConfig({ ...base, VERANTH_GUILD_ID: GUILD_ID }).guildId, GUILD_ID);

  assert.throws(() => validateBotConfig({ token: TOKEN, channelId: CHANNEL_ID }), /必填/);
  assert.throws(() => validateBotConfig({ ...cfg, guildId: '' }), /必填/);
  assert.throws(() => validateBotConfig({ ...cfg, guildId: '111' }), /17～20 位數字/);
  assert.throws(() => validateBotConfig({ ...cfg, guildId: '../../users/@me' }), /17～20 位數字/);
  assert.equal(validateBotConfig(cfg).guildId, GUILD_ID);
});

test('audit1: private channel passes and lists who can see it', async () => {
  resetChannelPrivacyCache();
  const { fetchImpl, calls } = mockDiscord();
  const result = await checkAdminChannelPrivacy(cfg, { fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.reason, 'private');
  assert.equal(result.guildName, '我的伺服器');
  assert.equal(result.channelName, 'veranth-建議');
  assert.deepEqual(result.allowedRoles, [{ id: MOD_ROLE_ID, name: '審核人員' }]);
  assert.deepEqual(result.adminRoles, [{ id: ADMIN_ROLE_ID, name: '管理員' }]);
  assert.deepEqual(result.allowedMemberIds, [MEMBER_ID]);
  assert.match(result.message, /我的伺服器/);
  assert.match(result.message, /#veranth-建議/);
  assert.match(result.message, /審核人員/);
  assert.match(result.message, /管理員.*本來就能看所有頻道/);
  assert.ok(!result.message.includes(TOKEN));
  // read-only GETs only, token only in the Authorization header
  assert.ok(calls.every(c => c.method === 'GET'));
  assert.ok(calls.every(c => c.auth === `Bot ${TOKEN}` && !c.url.includes(TOKEN)));
});

test('audit1: public channel is refused (no overwrite / allow / deny=0)', async () => {
  const variants = [
    privateChannel({ permission_overwrites: [] }),
    privateChannel({ permission_overwrites: [
      { id: GUILD_ID, type: 0, allow: String(VIEW_CHANNEL), deny: '0' }] }),
    privateChannel({ permission_overwrites: [
      { id: GUILD_ID, type: 0, allow: '0', deny: '0' }] }),
    // deny of some other permission is not a View Channel deny
    privateChannel({ permission_overwrites: [
      { id: GUILD_ID, type: 0, allow: '0', deny: '2048' }] }),
    // allow and deny both set is ambiguous: refuse
    privateChannel({ permission_overwrites: [
      { id: GUILD_ID, type: 0, allow: String(VIEW_CHANNEL), deny: String(VIEW_CHANNEL) }] })
  ];
  for (const channel of variants) {
    resetChannelPrivacyCache();
    const { fetchImpl } = mockDiscord({ channel });
    const result = await checkAdminChannelPrivacy(cfg, { fetchImpl });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'public');
    assert.match(result.message, /拒絕貼卡/);
    assert.match(result.message, /@everyone/);
  }
});

test('audit1: unverifiable or malformed data is refused (fail closed)', async () => {
  const cases = [
    [{ fail: { channel: 'throw' } }, 'unverified'],
    [{ fail: { channel: 403 } }, 'unverified'],
    [{ fail: { channel: 404 } }, 'unverified'],
    [{ fail: { channel: 'bad-json' } }, 'unverified'],
    [{ fail: { guild: 500 } }, 'unverified'],
    [{ fail: { roles: 'throw' } }, 'unverified'],
    [{ channel: privateChannel({ permission_overwrites: null }) }, 'malformed'],
    [{ channel: privateChannel({ permission_overwrites: [
      { id: GUILD_ID, type: 0, allow: 'abc', deny: '1024' }] }) }, 'malformed'],
    [{ channel: privateChannel({ id: '999456789012345678' }) }, 'malformed'],
    [{ channel: privateChannel({ type: 2 }) }, 'malformed'],
    [{ guildData: guild({ id: '999456789012345678' }) }, 'unverified'],
    [{ rolesData: 'not-an-array' }, 'unverified'],
    // allowed role that cannot be named: cannot confirm who sees cards
    [{ rolesData: [{ id: GUILD_ID, name: '@everyone', permissions: '0' }] }, 'unverified']
  ];
  for (const [opts, reason] of cases) {
    resetChannelPrivacyCache();
    const { fetchImpl } = mockDiscord(opts);
    const result = await checkAdminChannelPrivacy(cfg, { fetchImpl });
    assert.equal(result.ok, false, JSON.stringify(opts));
    assert.equal(result.reason, reason, JSON.stringify(opts));
    assert.match(result.message, /拒絕貼卡/);
  }
  // no usable fetch: still fail closed, never throw
  resetChannelPrivacyCache();
  const noFetch = await checkAdminChannelPrivacy(cfg, { fetchImpl: 'not-a-function' });
  assert.equal(noFetch.ok, false);
  assert.equal(noFetch.reason, 'unverified');
  const badCfg = await checkAdminChannelPrivacy({ token: TOKEN }, { fetchImpl: async () => {} });
  assert.equal(badCfg.ok, false);
});

test('audit1: channel in another guild and @everyone-admin are refused', async () => {
  resetChannelPrivacyCache();
  const wrong = mockDiscord({
    channel: privateChannel({ guild_id: '999456789012345678' }) });
  const wrongResult = await checkAdminChannelPrivacy(cfg, { fetchImpl: wrong.fetchImpl });
  assert.equal(wrongResult.ok, false);
  assert.equal(wrongResult.reason, 'wrong-guild');

  resetChannelPrivacyCache();
  const dm = mockDiscord({ channel: privateChannel({ guild_id: undefined }) });
  assert.equal((await checkAdminChannelPrivacy(cfg, { fetchImpl: dm.fetchImpl })).ok, false);

  // @everyone with Administrator bypasses channel overwrites entirely
  const everyoneAdmin = evaluateChannelPrivacy(
    { channel: privateChannel(), guild: guild(),
      roles: roles({ everyonePermissions: '8' }) }, cfg);
  assert.equal(everyoneAdmin.ok, false);
  assert.equal(everyoneAdmin.reason, 'everyone-admin');
});

test('audit1: result is cached for 60s, then re-checked; force bypasses', async () => {
  resetChannelPrivacyCache();
  const { fetchImpl, calls } = mockDiscord();
  let now = 1000000;
  const deps = { fetchImpl, now: () => now };
  await checkAdminChannelPrivacy(cfg, deps);
  assert.equal(calls.length, 3);
  now += 30000;
  const cached = await checkAdminChannelPrivacy(cfg, deps);
  assert.equal(cached.cached, true);
  assert.equal(calls.length, 3); // no new API calls inside the TTL
  now += 31000; // 61s after the first check
  await checkAdminChannelPrivacy(cfg, deps);
  assert.equal(calls.length, 6);
  await checkAdminChannelPrivacy(cfg, { ...deps, forcePrivacyCheck: true });
  assert.equal(calls.length, 9);
});

test('audit1: postToAdminChannel posts only when private, never when public', async () => {
  resetCardPostState();
  const priv = mockDiscord();
  const okRes = await postToAdminChannel(cfg, { embeds: [{ title: 't' }] },
    { fetchImpl: priv.fetchImpl, errorLog: () => {}, sleep: async () => {} });
  assert.equal(okRes.ok, true);
  assert.equal(priv.posts().length, 1);
  assert.match(priv.posts()[0].url, new RegExp(`/channels/${CHANNEL_ID}/messages$`));
  // Audit round 4 (written by Muse): posting always re-checks
  // privacy fresh (TTL 0), so the second card fetches again.
  const getsBefore = priv.calls.filter(c => c.method === 'GET').length;
  await postToAdminChannel(cfg, { embeds: [{ title: 't' }] },
    { fetchImpl: priv.fetchImpl, errorLog: () => {}, sleep: async () => {} });
  assert.ok(priv.calls.filter(c => c.method === 'GET').length > getsBefore);
  assert.equal(priv.posts().length, 2);

  resetCardPostState();
  const pub = mockDiscord({ channel: privateChannel({ permission_overwrites: [] }) });
  const errors = [];
  const blocked = await postToAdminChannel(cfg, { embeds: [{ title: 't' }] },
    { fetchImpl: pub.fetchImpl, errorLog: m => errors.push(m), sleep: async () => {} });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.reason, 'public');
  assert.equal(pub.posts().length, 0); // the card never reached Discord
  assert.ok(errors.some(m => /拒絕貼卡/.test(m)));

  resetCardPostState();
  const down = mockDiscord({ fail: { channel: 'throw' } });
  const unverified = await postToAdminChannel(cfg, { embeds: [{ title: 't' }] },
    { fetchImpl: down.fetchImpl, errorLog: () => {}, sleep: async () => {} });
  assert.equal(unverified.ok, false);
  assert.equal(down.posts().length, 0);
});

// --- createBot integration: startup log, periodic check, guild filter ---
function fakeBotHarness(mockOpts) {
  const sockets = [];
  const intervals = [];
  const logs = [];
  const errors = [];
  class FakeWS {
    constructor(url) {
      this.url = url; this.readyState = 1; this.sent = [];
      this.listeners = new Map(); sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, event) { for (const fn of this.listeners.get(type) ?? []) fn(event); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close(code) {
      if (this.readyState === 3) return;
      this.readyState = 3; this.emit('close', { code });
    }
    message(payload) { this.emit('message', { data: JSON.stringify(payload) }); }
  }
  const mock = mockDiscord(mockOpts);
  const deps = {
    WebSocketImpl: FakeWS,
    setTimeoutImpl: (fn, ms) => ({ fn, ms, cleared: false }),
    clearTimeoutImpl: t => { if (t) t.cleared = true; },
    setIntervalImpl: (fn, ms) => {
      const t = { fn, ms, cleared: false }; intervals.push(t); return t;
    },
    clearIntervalImpl: t => { if (t) t.cleared = true; },
    random: () => 0,
    fetchImpl: mock.fetchImpl,
    log: m => logs.push(String(m)),
    errorLog: m => errors.push(String(m)),
    exit: () => {},
    tracker: createJoinTracker({ locale: 'zh-TW', log: () => {} })
  };
  return { sockets, intervals, logs, errors, deps, mock };
}
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
const hello = { op: 10, d: { heartbeat_interval: 41250 } };
const ready = { op: 0, t: 'READY', s: 1, d: {
  session_id: 'sess-1', resume_gateway_url: 'wss://resume.example',
  user: { id: '623456789012345678', username: 'veranth' } } };
const joinEvent = guildId => ({ op: 0, t: 'GUILD_MEMBER_ADD', s: 2, d: {
  guild_id: guildId, roles: [], pending: false,
  joined_at: new Date().toISOString(),
  user: { id: '723456789012345678', username: 'newfriend', global_name: '新朋友',
    avatar: 'abc', bot: false, public_flags: 64, discriminator: '0' } } });

test('audit1+2: startup logs guild/channel/roles; bound-guild join posts, other guild ignored', async () => {
  resetCardPostState();
  const h = fakeBotHarness();
  const bot = createBot(cfg, h.deps);
  bot.start();
  await flush();
  const allLogs = [...h.logs, ...h.errors].join('\n');
  assert.match(allLogs, /我的伺服器/);
  assert.match(allLogs, /#veranth-建議/);
  assert.match(allLogs, /審核人員/);
  assert.ok(!allLogs.includes(TOKEN), 'startup log must never contain the token');
  assert.equal(bot.getState().channelPrivacy.ok, true);
  // a periodic re-check timer is armed (5 minutes by default)
  assert.ok(h.intervals.some(t => t.ms === 300000 && !t.cleared));

  h.sockets[0].message(hello);
  h.sockets[0].message(ready);
  h.sockets[0].message(joinEvent('999456789012345678')); // other guild
  await flush();
  assert.equal(h.mock.posts().length, 0);
  h.sockets[0].message(joinEvent(GUILD_ID)); // bound guild
  await flush();
  assert.equal(h.mock.posts().length, 1);
  bot.stop();
  assert.ok(h.intervals.every(t => t.cleared || t.ms !== 300000));
});

test('audit1: public channel at startup warns and no card is posted', async () => {
  resetCardPostState();
  const h = fakeBotHarness({ channel: privateChannel({ permission_overwrites: [] }) });
  const bot = createBot(cfg, h.deps);
  bot.start();
  await flush();
  assert.ok(h.errors.some(m => /拒絕貼卡/.test(m)));
  assert.equal(bot.getState().channelPrivacy.ok, false);
  h.sockets[0].message(hello);
  h.sockets[0].message(ready);
  h.sockets[0].message(joinEvent(GUILD_ID));
  await flush();
  assert.equal(h.mock.posts().length, 0);
  bot.stop();
});

test('audit1+2: render.yaml prompts for guild id; guides cover Public Bot off', () => {
  const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const render = read('../render.yaml');
  assert.match(render, /VERANTH_GUILD_ID\s*\n\s*sync: false/);
  for (const rel of ['../bot/SETUP.md', '../bot/SETUP.zh-TW.md',
    '../bot/README.md', '../bot/README.zh-TW.md',
    '../docs/CLOUD_DEPLOY.md', '../docs/CLOUD_DEPLOY.zh-TW.md']) {
    const text = read(rel);
    assert.match(text, /Public Bot/, rel);
    assert.doesNotMatch(text, /VERANTH_GUILD_ID[^\n]*(optional|選填|leave blank|留空)/i, rel);
  }
  const envExample = read('../bot/.env.example');
  assert.match(envExample, /VERANTH_GUILD_ID=.*必填/);
});

test('audit1: privacy guard source has no moderation API calls', () => {
  const src = readFileSync(new URL('../bot/channel-privacy.js', import.meta.url), 'utf8');
  for (const banned of ['/bans', '/kick', 'communication_disabled',
    "method: 'DELETE'", "method: 'PUT'", "method: 'PATCH'", "method: 'POST'"]) {
    assert.ok(!src.includes(banned), `channel-privacy.js must not contain ${banned}`);
  }
});
