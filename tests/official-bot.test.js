// Official multi-guild bot mode — adversarial tests (written by Muse).
// Claims under attack: only Manage Server / Administrator can
// configure a guild; a public channel is never saved or posted to;
// unconfigured/disabled guilds get no cards; guilds are isolated
// (channel, language, join memory); GUILD_DELETE and delete-data
// really delete; commands are rate-limited; official mode refuses
// Pass/memory/single-guild settings; a corrupt guild store fails
// closed; crafted keys cannot pollute prototypes. Self-hosted
// regression is covered by the existing suite (bot.test.js etc.).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createBot, createJoinTracker, resetCardPostState, INTENTS
} from '../bot/index.js';
import { validateConfig, validateBotConfig } from '../bot/config.js';
import { createGuildStore } from '../bot/guild-store.js';

const TOKEN = 'x'.repeat(60);
const GUILD_A = '223456789012345678';
const GUILD_B = '323456789012345678';
const CHAN_A = '123456789012345678';
const CHAN_B = '423456789012345678';
const CHAN_PUBLIC = '523456789012345678';
const ADMIN = '623456789012345678';
const ADMIN2 = '633456789012345678';
const BOT_ID = '823456789012345678';

let idCounter = 0;
const nextId = prefix =>
  String(BigInt(prefix) + BigInt(++idCounter));
const member = (guildId, username = 'newcomer', opts = {}) => ({
  guild_id: guildId,
  pending: false,
  user: {
    id: nextId('723456789012345678'), username,
    global_name: username, avatar: 'abc',
    bot: Boolean(opts.bot), public_flags: 64, discriminator: '0'
  }
});
const settle = async () => {
  for (let i = 0; i < 12; i++) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
};
const tmpStorePath = () =>
  join(mkdtempSync(join(tmpdir(), 'veranth-official-')), 'guilds.json');

// --- config: mode selection and loud refusals ----------------------

test('official config: token + guild store file is enough', () => {
  const cfg = validateConfig({
    DISCORD_BOT_TOKEN: TOKEN,
    VERANTH_MODE: 'official',
    VERANTH_GUILD_STORE_FILE: './veranth-guilds.json'
  });
  assert.equal(cfg.mode, 'official');
  assert.equal(cfg.channelId, null);
  assert.equal(cfg.guildId, null);
  assert.equal(cfg.passRegistryFile, null);
  assert.equal(cfg.memoryFile, null);
  assert.match(cfg.guildStoreFile, /veranth-guilds\.json$/);
  // A validated official config round-trips through shaped config
  // (createBot(loadConfig()) path) without tripping its own rules.
  const shaped = validateBotConfig(cfg);
  assert.equal(shaped.mode, 'official');
  assert.equal(shaped.guildStoreFile, cfg.guildStoreFile);
});

test('config: self-hosted stays the default and unchanged', () => {
  const cfg = validateConfig({
    DISCORD_BOT_TOKEN: TOKEN,
    VERANTH_ADMIN_CHANNEL_ID: CHAN_A,
    VERANTH_GUILD_ID: GUILD_A
  });
  assert.equal(cfg.mode, 'self-hosted');
  assert.equal(cfg.guildStoreFile, null);
  assert.equal(cfg.channelId, CHAN_A);
  assert.equal(cfg.locale, 'en');
});

test('official config refuses Pass, memory, and single-guild settings', () => {
  const base = {
    DISCORD_BOT_TOKEN: TOKEN,
    VERANTH_MODE: 'official',
    VERANTH_GUILD_STORE_FILE: './veranth-guilds.json'
  };
  for (const [key, value] of [
    ['VERANTH_ADMIN_CHANNEL_ID', CHAN_A],
    ['VERANTH_GUILD_ID', GUILD_A],
    ['VERANTH_PASS_REGISTRY', './veranth-passes.json'],
    ['VERANTH_PASS_PRESET', 'strict'],
    ['VERANTH_MEMORY_FILE', './veranth-memory.json'],
    ['VERANTH_MEMORY_DAYS', '7'],
    ['VERANTH_MEMORY_MAX_ENTRIES', '1000']
  ]) {
    assert.throws(
      () => validateConfig({ ...base, [key]: value }),
      new RegExp(key), `${key} must be refused in official mode`);
  }
  // Shaped config follows the same rule.
  for (const extra of [
    { channelId: CHAN_A }, { guildId: GUILD_A },
    { passRegistryFile: './p.json' }, { passPreset: 'open' },
    { memoryFile: './m.json' }, { memoryDays: 7 }
  ]) {
    assert.throws(() => validateBotConfig({
      mode: 'official', token: TOKEN,
      guildStoreFile: './veranth-guilds.json', ...extra
    }), /official/, JSON.stringify(extra));
  }
});

test('config: mode/store mismatches and typos are loud errors', () => {
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: TOKEN, VERANTH_MODE: 'official'
  }), /VERANTH_GUILD_STORE_FILE/);
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: TOKEN,
    VERANTH_ADMIN_CHANNEL_ID: CHAN_A, VERANTH_GUILD_ID: GUILD_A,
    VERANTH_GUILD_STORE_FILE: './veranth-guilds.json'
  }), /VERANTH_GUILD_STORE_FILE/);
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: TOKEN, VERANTH_MODE: 'multi',
    VERANTH_ADMIN_CHANNEL_ID: CHAN_A, VERANTH_GUILD_ID: GUILD_A
  }), /VERANTH_MODE/);
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: TOKEN, VERANTH_MODE: 'official',
    VERANTH_GUILD_STORE_FILE: './g.json', VERANTH_GUILD_STORE: './g.json'
  }), /VERANTH_GUILD_STORE/);
  assert.throws(() => validateBotConfig({
    mode: 'official', token: TOKEN, guildStoreFile: './g.json',
    guildStore: './g.json'
  }), /guildStore/);
  assert.throws(() => validateConfig({
    DISCORD_BOT_TOKEN: TOKEN, VERANTH_MODE: 'official',
    VERANTH_GUILD_STORE_FILE: 'off'
  }), /VERANTH_GUILD_STORE_FILE/);
});

// --- guild store ----------------------------------------------------

test('guild store: set/get/update/delete with persistence', () => {
  const path = tmpStorePath();
  const store = createGuildStore({ filePath: path, log: () => {} });
  assert.equal(store.getGuild(GUILD_A), null);
  const saved = store.setGuild(GUILD_A, {
    channelId: CHAN_A, locale: 'zh-TW', enabled: true, configuredBy: ADMIN
  }, 1700000000000);
  assert.equal(saved.createdAt, saved.updatedAt);
  // Returned records are copies: mutating one cannot rewrite state.
  saved.channelId = CHAN_PUBLIC;
  assert.equal(store.getGuild(GUILD_A).channelId, CHAN_A);
  const updated = store.updateGuild(GUILD_A, { enabled: false }, 1700000060000);
  assert.equal(updated.enabled, false);
  assert.equal(updated.createdAt, saved.createdAt);
  assert.notEqual(updated.updatedAt, saved.updatedAt);
  // Reload from disk: same record.
  const reloaded = createGuildStore({ filePath: path, log: () => {} });
  assert.deepEqual(reloaded.getGuild(GUILD_A), store.getGuild(GUILD_A));
  assert.equal(reloaded.deleteGuild(GUILD_A), true);
  assert.equal(reloaded.deleteGuild(GUILD_A), false);
  assert.equal(createGuildStore({ filePath: path, log: () => {} }).size(), 0);
});

test('guild store: invalid input and guild cap are refused', () => {
  const store = createGuildStore({
    filePath: tmpStorePath(), maxGuilds: 1, log: () => {}
  });
  const good = {
    channelId: CHAN_A, locale: 'en', enabled: true, configuredBy: ADMIN
  };
  assert.throws(() => store.setGuild('__proto__', good));
  assert.throws(() => store.setGuild(GUILD_A, { ...good, channelId: 'x' }));
  assert.throws(() => store.setGuild(GUILD_A, { ...good, locale: 'fr' }));
  assert.throws(() => store.setGuild(GUILD_A, { ...good, configuredBy: '1' }));
  assert.equal({}.polluted, undefined);
  store.setGuild(GUILD_A, good);
  assert.throws(() => store.setGuild(GUILD_B, good), /limit|上限/);
  // Updating the existing guild still works at the cap.
  assert.equal(store.updateGuild(GUILD_A, { locale: 'zh-TW' }).locale, 'zh-TW');
});

test('guild store: corrupt file fails closed and is left untouched', () => {
  const cases = [
    'not json{{{',
    '',
    JSON.stringify({ version: 2, guilds: {} }),
    JSON.stringify({ version: 1, guilds: [] }),
    // Prototype-pollution attempt as a guild key.
    '{"version":1,"guilds":{"__proto__":{"polluted":true}}}',
    JSON.stringify({ version: 1, guilds: { [GUILD_A]: {
      channelId: CHAN_A, locale: 'en', enabled: true,
      configuredBy: ADMIN, createdAt: 'x', updatedAt: 'y' } } }),
    JSON.stringify({ version: 1, guilds: { [GUILD_A]: {
      channelId: CHAN_A, locale: 'en', enabled: true,
      configuredBy: ADMIN, createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), backdoor: true } } })
  ];
  for (const text of cases) {
    const path = tmpStorePath();
    writeFileSync(path, text);
    assert.throws(
      () => createGuildStore({ filePath: path, log: () => {} }),
      /corrupted|損壞/, text.slice(0, 40));
    assert.equal(readFileSync(path, 'utf8'), text, 'file untouched');
  }
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
});

test('guild store: failed write rolls back setup, delete stays deleted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-official-'));
  const blocker = join(dir, 'blocker');
  writeFileSync(blocker, 'a file, not a directory');
  const store = createGuildStore({
    filePath: join(blocker, 'guilds.json'), log: () => {}, errorLog: () => {}
  });
  assert.throws(() => store.setGuild(GUILD_A, {
    channelId: CHAN_A, locale: 'en', enabled: true, configuredBy: ADMIN
  }), /could not be written|寫不進去/);
  assert.equal(store.getGuild(GUILD_A), null, 'rollback: nothing saved');

  const path = tmpStorePath();
  const store2 = createGuildStore({ filePath: path, log: () => {}, errorLog: () => {} });
  store2.setGuild(GUILD_A, {
    channelId: CHAN_A, locale: 'en', enabled: true, configuredBy: ADMIN
  });
  // Replace the directory with a file so the delete cannot persist.
  const parent = join(path, '..');
  rmSync(parent, { recursive: true, force: true });
  writeFileSync(parent, 'blocker');
  assert.throws(() => store2.deleteGuild(GUILD_A), /Deletion is NOT complete/); // Written by Muse: write failure must not fake success
  assert.equal(store2.getGuild(GUILD_A), null, 'deletion stands in memory');
  assert.equal(store2.isDirty(), true);
});

// --- gateway harness ------------------------------------------------

function officialHarness({ registerStatus = 200 } = {}) {
  resetCardPostState();
  const sockets = [];
  const timers = [];
  const calls = { register: [], callbacks: [], messages: [], gets: [] };
  // channelId -> { guildId, isPrivate }
  const channels = new Map([
    [CHAN_A, { guildId: GUILD_A, isPrivate: true }],
    [CHAN_B, { guildId: GUILD_B, isPrivate: true }],
    [CHAN_PUBLIC, { guildId: GUILD_A, isPrivate: false }]
  ]);
  let nowValue = Date.now();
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
  const json = (status, data) => ({
    ok: status >= 200 && status < 300, status,
    headers: { get: () => null }, json: async () => data
  });
  const fetchImpl = async (url, options = {}) => {
    const method = options.method ?? 'GET';
    if (url.includes('/applications/') && url.endsWith('/commands')) {
      calls.register.push({ url, method, body: JSON.parse(options.body) });
      return json(registerStatus, []);
    }
    if (url.includes('/interactions/')) {
      calls.callbacks.push({ url, body: JSON.parse(options.body) });
      return json(200, {});
    }
    const channelMatch = url.match(/\/channels\/(\d+)$/);
    if (method === 'GET' && channelMatch) {
      calls.gets.push(url);
      const ch = channels.get(channelMatch[1]);
      if (!ch) return json(404, {});
      return json(200, {
        id: channelMatch[1], guild_id: ch.guildId, name: 'admin', type: 0,
        permission_overwrites: ch.isPrivate
          ? [{ id: ch.guildId, type: 0, allow: '0', deny: '1024' }]
          : [{ id: ch.guildId, type: 0, allow: '1024', deny: '0' }]
      });
    }
    const postMatch = url.match(/\/channels\/(\d+)\/messages$/);
    if (method === 'POST' && postMatch) {
      calls.messages.push({
        channelId: postMatch[1], body: JSON.parse(options.body)
      });
      return json(200, { id: nextId('923456789012345678') });
    }
    const rolesMatch = url.match(/\/guilds\/(\d+)\/roles$/);
    if (rolesMatch) {
      return json(200, [{ id: rolesMatch[1], name: '@everyone', permissions: '0' }]);
    }
    const guildMatch = url.match(/\/guilds\/(\d+)$/);
    if (guildMatch) return json(200, { id: guildMatch[1], name: 'server' });
    return json(404, {});
  };
  const storePath = tmpStorePath();
  const guildStore = createGuildStore({ filePath: storePath, log: () => {} });
  const simplePassLookup = (guildId, botId, now) =>
    guildStore.getSimplePass(guildId, botId, now);
  const trackers = {
    en: createJoinTracker({
      log: () => {}, locale: 'en', simplePassLookup,
      setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl: () => {}
    }),
    'zh-TW': createJoinTracker({
      log: () => {}, locale: 'zh-TW', simplePassLookup,
      setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl: () => {}
    })
  };
  const deps = {
    WebSocketImpl: FakeWS, fetchImpl, trackers, guildStore,
    setTimeoutImpl: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeoutImpl: t => { if (t) t.cleared = true; },
    setIntervalImpl: (fn, ms) => ({ fn, ms, cleared: false }),
    clearIntervalImpl: () => {},
    random: () => 0,
    now: () => nowValue,
    log: () => {}, errorLog: () => {}, exit: () => {}
  };
  const bot = createBot({
    mode: 'official', token: TOKEN, guildStoreFile: storePath
  }, deps);
  const store = () => createGuildStore({ filePath: storePath, log: () => {} });
  async function start() {
    bot.start();
    sockets[0].message({ op: 10, d: { heartbeat_interval: 41250 } });
    sockets[0].message({
      op: 0, t: 'READY', s: 1,
      d: {
        session_id: 'sess-1', resume_gateway_url: 'wss://resume.example',
        user: { id: BOT_ID, username: 'veranth' }
      }
    });
    await settle();
    return sockets[0];
  }
  async function command(socket, opts = {}) {
    // Explicit undefined must survive (malformed-payload tests), so
    // defaults apply only when the key is absent entirely.
    const guildId = 'guildId' in opts ? opts.guildId : GUILD_A;
    const userId = opts.userId ?? ADMIN;
    const permissions = 'permissions' in opts ? opts.permissions : '40';
    const sub = opts.sub ?? 'status';
    const options = opts.options ?? [];
    const before = calls.callbacks.length;
    socket.message({
      op: 0, t: 'INTERACTION_CREATE',
      d: {
        id: nextId('923456789012345678'), application_id: BOT_ID, type: 2,
        token: 'interaction-token-abc123', guild_id: guildId,
        member: { user: { id: userId, username: 'admin' }, permissions },
        data: { name: 'veranth', options: [{ name: sub, type: 1, options }] }
      }
    });
    await settle();
    return calls.callbacks[before]?.body ?? null;
  }
  const setup = (socket, guildId, channelId, locale, extra = {}) =>
    command(socket, {
      guildId, sub: 'setup',
      options: [
        { name: 'channel', type: 7, value: channelId },
        ...(locale ? [{ name: 'locale', type: 3, value: locale }] : [])
      ],
      ...extra
    });
  async function joinGuild(socket, guildId, username, opts) {
    socket.message({
      op: 0, t: 'GUILD_MEMBER_ADD', d: member(guildId, username, opts)
    });
    await settle();
  }
  return {
    bot, sockets, calls, channels, trackers, deps, store, start,
    command, setup, joinGuild,
    advanceNow: ms => { nowValue += ms; }
  };
}

// --- commands: permission, privacy, ephemeral -----------------------

test('READY registers /veranth once; identify keeps minimal intents', async () => {
  const h = officialHarness();
  const socket = await h.start();
  const identify = socket.sent.find(p => p.op === 2);
  assert.equal(identify.d.intents, INTENTS);
  assert.equal(INTENTS & 32768, 0, 'no message-content intent');
  assert.equal(h.calls.register.length, 1);
  assert.equal(h.calls.register[0].method, 'PUT');
  assert.match(h.calls.register[0].url, new RegExp(`/applications/${BOT_ID}/commands$`));
  const [cmd] = h.calls.register[0].body;
  assert.equal(cmd.name, 'veranth');
  assert.equal(cmd.dm_permission, false);
  // No default_member_permissions: /veranth help stays visible to
  // every member; admin subcommands are gated at runtime.
  assert.equal(cmd.default_member_permissions, undefined);
  assert.deepEqual(cmd.options.map(o => o.name),
    ['help', 'setup', 'status', 'disable', 'delete-data',
      'feedback', 'feedback-stats', 'activity', 'activity-clear',
      'pass', 'pass-list', 'pass-revoke']);
  assert.equal(h.bot.getState().mode, 'official');
  assert.equal(h.bot.getState().commandsRegistered, true);
  h.bot.stop();
});

test('registration failure logs and never blocks join cards', async () => {
  const h = officialHarness({ registerStatus: 500 });
  const socket = await h.start();
  assert.equal(h.bot.getState().commandsRegistered, false);
  await h.setup(socket, GUILD_A, CHAN_A, 'en');
  await h.joinGuild(socket, GUILD_A, 'friend');
  assert.equal(h.calls.messages.length, 1);
  h.bot.stop();
});

test('setup without Manage Server/Administrator is refused, nothing saved', async () => {
  const h = officialHarness();
  const socket = await h.start();
  for (const permissions of ['0', '1024', 'not-a-number', undefined]) {
    const reply = await h.setup(socket, GUILD_A, CHAN_A, 'en', { permissions });
    assert.equal(reply.data.flags, 64, 'ephemeral');
    assert.match(reply.data.content, /Manage Server|管理伺服器/);
  }
  assert.equal(h.store().size(), 0);
  // Administrator (8) and ManageGuild (32) both pass.
  await h.setup(socket, GUILD_A, CHAN_A, 'en', { permissions: '8' });
  await h.setup(socket, GUILD_B, CHAN_B, 'en', { permissions: '32' });
  assert.equal(h.store().size(), 2);
  h.bot.stop();
});

test('setup refuses a public or wrong-guild channel and stores nothing', async () => {
  const h = officialHarness();
  const socket = await h.start();
  const pub = await h.setup(socket, GUILD_A, CHAN_PUBLIC, 'en');
  assert.equal(pub.data.flags, 64);
  assert.match(pub.data.content, /Not saved/);
  assert.equal(h.store().getGuild(GUILD_A), null);
  // Channel belongs to guild B, setup attempted in guild A.
  const wrong = await h.setup(socket, GUILD_A, CHAN_B, 'en');
  assert.match(wrong.data.content, /Not saved/);
  assert.equal(h.store().getGuild(GUILD_A), null);
  const ok = await h.setup(socket, GUILD_A, CHAN_A, 'zh-TW');
  assert.match(ok.data.content, /設定完成/);
  assert.equal(h.store().getGuild(GUILD_A).locale, 'zh-TW');
  h.bot.stop();
});

test('DM and unknown subcommand get ephemeral refusals', async () => {
  const h = officialHarness();
  const socket = await h.start();
  const dm = await h.command(socket, { guildId: undefined });
  assert.match(dm.data.content, /inside a server|伺服器裡/);
  const unknown = await h.command(socket, { sub: 'kick-everyone' });
  assert.match(unknown.data.content, /Unknown|不認識/);
  h.bot.stop();
});

// --- join routing, isolation, language ------------------------------

test('unconfigured and disabled guilds get no card; setup re-enables', async () => {
  const h = officialHarness();
  const socket = await h.start();
  await h.joinGuild(socket, GUILD_A, 'early');
  assert.equal(h.calls.messages.length, 0, 'unconfigured: no card');
  assert.equal(h.trackers.en.size(GUILD_A), 0, 'unconfigured: no memory');
  await h.setup(socket, GUILD_A, CHAN_A, 'en');
  await h.joinGuild(socket, GUILD_A, 'friend');
  assert.equal(h.calls.messages.length, 1);
  assert.equal(h.calls.messages[0].channelId, CHAN_A);
  const status = await h.command(socket, { sub: 'status' });
  assert.match(status.data.content, /is on/);
  await h.command(socket, { sub: 'disable' });
  await h.joinGuild(socket, GUILD_A, 'later');
  assert.equal(h.calls.messages.length, 1, 'disabled: no new card');
  await h.setup(socket, GUILD_A, CHAN_A, 'en');
  await h.joinGuild(socket, GUILD_A, 'back');
  assert.equal(h.calls.messages.length, 2, 're-setup re-enables');
  h.bot.stop();
});

test('guilds are isolated: channel, language, and join memory', async () => {
  const h = officialHarness();
  const socket = await h.start();
  await h.setup(socket, GUILD_A, CHAN_A, 'en');
  await h.setup(socket, GUILD_B, CHAN_B, 'zh-TW');
  await h.joinGuild(socket, GUILD_A, 'alice');
  await h.joinGuild(socket, GUILD_B, 'bob');
  assert.equal(h.calls.messages.length, 2);
  const [a, b] = h.calls.messages;
  assert.equal(a.channelId, CHAN_A);
  assert.equal(b.channelId, CHAN_B);
  assert.doesNotMatch(JSON.stringify(a.body), /[一-鿿]/, 'A card is English');
  assert.match(JSON.stringify(b.body), /[一-鿿]/, 'B card is Traditional Chinese');
  assert.equal(h.trackers.en.size(GUILD_A), 1);
  assert.equal(h.trackers.en.size(GUILD_B), 0);
  assert.equal(h.trackers['zh-TW'].size(GUILD_B), 1);
  assert.equal(h.trackers['zh-TW'].size(GUILD_A), 0);
  // Disabling A does not affect B, and drops A's join memory.
  await h.command(socket, { guildId: GUILD_A, sub: 'disable' });
  assert.equal(h.trackers.en.size(GUILD_A), 0, 'disable clears join memory');
  assert.equal(h.trackers['zh-TW'].size(GUILD_B), 1, 'B memory untouched');
  await h.joinGuild(socket, GUILD_A, 'carol');
  await h.joinGuild(socket, GUILD_B, 'dave');
  assert.equal(h.calls.messages.length, 3);
  assert.equal(h.calls.messages[2].channelId, CHAN_B);
  h.bot.stop();
});

test('channel turned public after setup stops cards (privacy re-check)', async () => {
  const h = officialHarness();
  const socket = await h.start();
  await h.setup(socket, GUILD_A, CHAN_A, 'en');
  await h.joinGuild(socket, GUILD_A, 'friend');
  assert.equal(h.calls.messages.length, 1);
  h.channels.get(CHAN_A).isPrivate = false;
  await h.joinGuild(socket, GUILD_A, 'sneaky');
  assert.equal(h.calls.messages.length, 1, 'public channel: no card posted');
  h.bot.stop();
});

test('official mode: unissued bot is labelled no active Pass', async () => {
  const h = officialHarness();
  const socket = await h.start();
  await h.setup(socket, GUILD_A, CHAN_A, 'en');
  await h.joinGuild(socket, GUILD_A, 'somebot', { bot: true });
  assert.equal(h.calls.messages.length, 1);
  assert.match(JSON.stringify(h.calls.messages[0].body),
    /no active Pass/);
  assert.equal(h.bot.getState().passRegistryEnabled, false);
  assert.equal(h.bot.getState().memoryEnabled, false);
  h.bot.stop();
});

test('burst joins aggregate into one summary in official mode', async () => {
  const h = officialHarness();
  const socket = await h.start();
  await h.setup(socket, GUILD_A, CHAN_A, 'en');
  for (let i = 0; i < 30; i++) {
    await h.joinGuild(socket, GUILD_A, `raid${1000 + i}`);
  }
  // First 11 joins get individual cards; from the 12th in 60s the
  // tracker aggregates instead of posting per join.
  assert.equal(h.calls.messages.length, 11);
  assert.ok(h.calls.messages.every(m => m.channelId === CHAN_A));
  h.bot.stop(); // flushes the pending burst summary per guild
  await settle();
  assert.equal(h.calls.messages.length, 12, 'one summary card, not 19 cards');
  assert.equal(h.calls.messages[11].channelId, CHAN_A);
});

// --- deletion --------------------------------------------------------

test('GUILD_DELETE deletes settings and memory; outage does not', async () => {
  const h = officialHarness();
  const socket = await h.start();
  await h.setup(socket, GUILD_A, CHAN_A, 'en');
  await h.joinGuild(socket, GUILD_A, 'friend');
  assert.equal(h.trackers.en.size(GUILD_A), 1);
  socket.message({
    op: 0, t: 'GUILD_DELETE', d: { id: GUILD_A, unavailable: true }
  });
  await settle();
  assert.ok(h.store().getGuild(GUILD_A), 'outage keeps settings');
  assert.equal(h.trackers.en.size(GUILD_A), 1, 'outage keeps memory');
  socket.message({ op: 0, t: 'GUILD_DELETE', d: { id: GUILD_A } });
  await settle();
  assert.equal(h.store().getGuild(GUILD_A), null, 'removal deletes settings');
  assert.equal(h.trackers.en.size(GUILD_A), 0, 'removal deletes memory');
  await h.joinGuild(socket, GUILD_A, 'ghost');
  assert.equal(h.calls.messages.length, 1, 'no card after deletion');
  h.bot.stop();
});

test('delete-data deletes settings and join memory', async () => {
  const h = officialHarness();
  const socket = await h.start();
  await h.setup(socket, GUILD_B, CHAN_B, 'zh-TW');
  await h.joinGuild(socket, GUILD_B, 'bob');
  assert.equal(h.trackers['zh-TW'].size(GUILD_B), 1);
  const reply = await h.command(socket, { guildId: GUILD_B, sub: 'delete-data' });
  assert.equal(reply.data.flags, 64);
  assert.match(reply.data.content, /已刪除/);
  assert.equal(h.store().getGuild(GUILD_B), null);
  assert.equal(h.trackers['zh-TW'].size(GUILD_B), 0);
  await h.joinGuild(socket, GUILD_B, 'ghost');
  assert.equal(h.calls.messages.length, 1);
  h.bot.stop();
});

// --- rate limiting ----------------------------------------------------

test('commands are rate-limited per guild+user', async () => {
  const h = officialHarness();
  const socket = await h.start();
  for (let i = 0; i < 5; i++) {
    const reply = await h.command(socket, { sub: 'status' });
    assert.doesNotMatch(reply.data.content, /Too many/);
  }
  const limited = await h.command(socket, { sub: 'status' });
  assert.match(limited.data.content, /Too many/);
  assert.equal(limited.data.flags, 64);
  // A different admin in the same guild is unaffected.
  const other = await h.command(socket, { sub: 'status', userId: ADMIN2 });
  assert.doesNotMatch(other.data.content, /Too many/);
  // The same admin in another guild is unaffected.
  const otherGuild = await h.command(socket, { guildId: GUILD_B, sub: 'status' });
  assert.doesNotMatch(otherGuild.data.content, /Too many/);
  // After the window, commands work again.
  h.advanceNow(61000);
  const later = await h.command(socket, { sub: 'status' });
  assert.doesNotMatch(later.data.content, /Too many/);
  h.bot.stop();
});

// --- source-level guarantees ------------------------------------------

test('official sources contain no moderation API calls', () => {
  for (const file of ['official.js', 'guild-store.js']) {
    const src = readFileSync(new URL(`../bot/${file}`, import.meta.url), 'utf8');
    for (const banned of ['/bans', '/kick', 'communication_disabled',
      "method: 'DELETE'", "method: 'PATCH'"]) {
      assert.ok(!src.includes(banned), `${file} must not contain ${banned}`);
    }
    // The one PUT is command registration, nothing else.
    for (const match of src.matchAll(/method: 'PUT'/g)) {
      const around = src.slice(Math.max(0, match.index - 300), match.index);
      assert.match(around, /\/applications\/\$\{applicationId\}\/commands/);
    }
  }
});
