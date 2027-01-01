// Delete/disable/remove race regression tests (written by Muse).
//
// Red-team finding: checking `enabled` only when work STARTS left
// four resurrection windows —
//   1. a card queued while enabled posted after disable/delete
//      (the queue never re-checked at dequeue);
//   2. a queue-overflow summary never checked disable at all;
//   3. /veranth setup saved unconditionally after its privacy
//      await, resurrecting a guild deleted/disabled meanwhile;
//   4. a recheck scheduled after its join card post raced a
//      deletion, resurrecting recheck cards for a guild that is off.
// Fix under test: a per-guild generation (epoch) captured when work
// starts and re-checked immediately before its visible effect
// (setup save, card dequeue/POST, overflow summary, burst summary,
// recheck schedule/run/summary). disable, delete-data, GUILD_DELETE
// and every successful setup bump the epoch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createBot, createGuildEpochs, createJoinTracker, handleInteraction,
  postToAdminChannel, resetCardPostState, cardOverflowPendingCount
} from '../bot/index.js';
import { createGuildStore } from '../bot/guild-store.js';

const TOKEN = 'x'.repeat(60);
const GUILD = '223456789012345678';
const GUILD_B = '323456789012345678';
const CHAN = '123456789012345678';
const CHAN_B = '423456789012345678';
const ADMIN = '623456789012345678';
const BOT_ID = '823456789012345678';
const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);
const silent = { log: () => {}, errorLog: () => {} };

let seq = 0;
const nextId = prefix => String(BigInt(prefix) + BigInt(++seq));
const settle = async (rounds = 15) => {
  for (let i = 0; i < rounds; i++) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
};
const deferred = () => {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
};
const member = (guildId, username) => ({
  guild_id: guildId,
  pending: false,
  user: {
    id: nextId('723456789012345678'), username,
    global_name: username, avatar: 'abc',
    bot: false, public_flags: 64, discriminator: '0'
  }
});
const json = (status, data) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: () => null }, json: async () => data,
  clone() { return { json: async () => data }; }
});
/** Privacy GETs answer "private admin channel"; POSTs go to handler. */
const privateFetch = (guildId, postHandler) => async (url, opts = {}) => {
  const method = opts.method ?? 'GET';
  if (method === 'POST') return postHandler(url, opts);
  const channelMatch = String(url).match(/\/channels\/(\d+)\/?$/);
  if (channelMatch) {
    return json(200, {
      id: channelMatch[1], guild_id: guildId, name: 'admin', type: 0,
      permission_overwrites: [
        { id: guildId, type: 0, allow: '0', deny: '1024' }]
    });
  }
  if (String(url).endsWith('/roles')) {
    return json(200, [{ id: guildId, name: '@everyone', permissions: '0' }]);
  }
  if (String(url).includes(`/guilds/${guildId}`)) {
    return json(200, { id: guildId, name: 'server' });
  }
  return json(404, {});
};
const postConfig = channelId => ({ token: TOKEN, channelId, guildId: GUILD });
const guardFor = (epochs, guildId, epoch) => ({
  key: `${guildId}:${epoch}`,
  isCurrent: () => epochs.isCurrent(guildId, epoch)
});
const cardWithCallbacks = (title, callbacks) => {
  const card = { embeds: [{ title }] };
  Object.defineProperty(card, '__veranthOnPosted', {
    value: callbacks.onPosted, enumerable: false
  });
  Object.defineProperty(card, '__veranthOnFailed', {
    value: callbacks.onFailed, enumerable: false
  });
  return card;
};

// --- epoch registry -------------------------------------------------

test('epochs: bump invalidates captures; eviction never resurrects', () => {
  const epochs = createGuildEpochs({ maxGuilds: 2 });
  const first = epochs.capture(GUILD);
  assert.equal(epochs.capture(GUILD), first, 'capture is stable');
  assert.equal(epochs.isCurrent(GUILD, first), true);
  epochs.bump(GUILD);
  assert.equal(epochs.isCurrent(GUILD, first), false, 'bump invalidates');
  const second = epochs.capture(GUILD);
  assert.notEqual(second, first);
  // Other guilds are unaffected.
  const other = epochs.capture(GUILD_B);
  epochs.bump(GUILD);
  assert.equal(epochs.isCurrent(GUILD_B, other), true);
  // Evict GUILD (cap 2): a captured epoch must stay stale, and a
  // later bump must not reuse the captured value.
  const captured = epochs.capture(GUILD);
  epochs.capture('111111111111111111');
  epochs.capture('222222222222222222');
  assert.equal(epochs.isCurrent(GUILD, captured), false, 'evicted = stale');
  epochs.bump(GUILD);
  assert.equal(epochs.isCurrent(GUILD, captured), false, 'no value reuse');
  assert.equal(epochs.capture(''), null);
  assert.equal(epochs.isCurrent(GUILD, null), false);
});

// --- setup vs disable/delete/newer setup ----------------------------

function commandHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-epoch-'));
  const guildStore = createGuildStore({
    filePath: join(dir, 'guilds.json'), ...silent
  });
  const guildEpochs = createGuildEpochs();
  const replies = [];
  let privacyHolds = 0;
  let privacyGate = null;
  const fetchImpl = async (url, opts = {}) => {
    if (String(url).includes('/interactions/')) {
      replies.push(JSON.parse(opts.body));
      return json(200, {});
    }
    if (privacyHolds > 0 && /\/channels\/\d+$/.test(String(url))) {
      privacyHolds--;
      await privacyGate.promise;
    }
    return privateFetch(GUILD, async () => json(200, {}))(url, opts);
  };
  const ctx = {
    token: TOKEN, guildStore, trackers: {}, locale: 'en',
    deps: { fetchImpl, now: () => NOW, ...silent },
    guildEpochs
  };
  const command = (sub, options = []) => handleInteraction({
    id: nextId('923456789012345678'), token: 'a'.repeat(40), type: 2,
    guild_id: GUILD,
    member: { user: { id: ADMIN }, permissions: '40' },
    data: { name: 'veranth', options: [{ name: sub, type: 1, options }] }
  }, ctx);
  const setup = channelId => command('setup', [
    { name: 'channel', type: 7, value: channelId },
    { name: 'locale', type: 3, value: 'en' }
  ]);
  return {
    guildStore, replies, command, setup,
    holdNextPrivacyCheck() {
      privacyGate = deferred();
      privacyHolds = 1;
      return privacyGate;
    }
  };
}

test('setup racing delete-data does not resurrect the guild', async () => {
  const h = commandHarness();
  const gate = h.holdNextPrivacyCheck();
  const setupPromise = h.setup(CHAN); // privacy check in flight
  await settle(3);
  const deleted = await h.command('delete-data');
  assert.equal(deleted.reason, 'delete-data');
  gate.release();
  const setup = await setupPromise;
  assert.equal(setup.reason, 'setup-superseded');
  assert.match(h.replies.at(-1).data.content, /Not saved/);
  assert.equal(h.guildStore.getGuild(GUILD), null,
    'deleted guild stays deleted');
  // A fresh setup after the deletion works normally.
  const fresh = await h.setup(CHAN);
  assert.equal(fresh.reason, 'setup');
  assert.equal(h.guildStore.getGuild(GUILD).enabled, true);
});

test('setup racing disable (even unconfigured) does not turn back on', async () => {
  const h = commandHarness();
  const gate = h.holdNextPrivacyCheck();
  const setupPromise = h.setup(CHAN);
  await settle(3);
  const disabled = await h.command('disable');
  assert.equal(disabled.reason, 'disable-unconfigured');
  gate.release();
  const setup = await setupPromise;
  assert.equal(setup.reason, 'setup-superseded');
  assert.equal(h.guildStore.getGuild(GUILD), null,
    'disable wins over the older in-flight setup');
});

test('older concurrent setup cannot overwrite a newer setup', async () => {
  const h = commandHarness();
  const gate = h.holdNextPrivacyCheck();
  const olderPromise = h.setup(CHAN); // held in privacy check
  await settle(3);
  const newer = await h.setup(CHAN_B); // completes first
  assert.equal(newer.reason, 'setup');
  gate.release();
  const older = await olderPromise;
  assert.equal(older.reason, 'setup-superseded');
  assert.equal(h.guildStore.getGuild(GUILD).channelId, CHAN_B,
    'newer setup channel survives');
});

// --- card queue: dequeue and retry re-checks ------------------------

test('queued card is dropped at dequeue after disable/delete', async () => {
  resetCardPostState();
  const epochs = createGuildEpochs();
  const epoch = epochs.capture(GUILD);
  const gate = deferred();
  let posts = 0;
  const deps = {
    fetchImpl: privateFetch(GUILD, async () => {
      posts++;
      if (posts === 1) await gate.promise; // first card occupies queue
      return json(200, { id: nextId('923456789012345678') });
    }),
    sleep: async () => {}, ...silent,
    postGuard: guardFor(epochs, GUILD, epoch)
  };
  const first = postToAdminChannel(
    postConfig(CHAN), { embeds: [{ title: 'one' }] }, deps);
  const second = postToAdminChannel(
    postConfig(CHAN), { embeds: [{ title: 'two' }] }, deps);
  await settle();
  assert.equal(posts, 1, 'second card still queued');
  epochs.bump(GUILD); // disable/delete lands while card two waits
  gate.release();
  assert.equal((await first).ok, true, 'already-sent request lands');
  const secondResult = await second;
  assert.equal(secondResult.ok, false);
  assert.equal(secondResult.reason, 'guild-epoch-stale');
  assert.equal(posts, 1, 'queued card never POSTed after disable');
});

test('POST retry re-checks the epoch after backoff', async () => {
  resetCardPostState();
  const epochs = createGuildEpochs();
  const epoch = epochs.capture(GUILD);
  let posts = 0;
  const deps = {
    fetchImpl: privateFetch(GUILD, async () => {
      posts++;
      return json(500, {}); // retryable
    }),
    // Disable lands during the retry backoff.
    sleep: async () => { epochs.bump(GUILD); },
    ...silent,
    postGuard: guardFor(epochs, GUILD, epoch)
  };
  const result = await postToAdminChannel(
    postConfig(CHAN), { embeds: [{ title: 'retry' }] }, deps);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'guild-epoch-stale');
  assert.equal(posts, 1, 'retry never POSTed after disable');
});

test('overflow summary checks disable; generations never merge', async () => {
  resetCardPostState();
  const epochs = createGuildEpochs();
  const oldEpoch = epochs.capture(GUILD);
  const gate = deferred();
  let posts = 0;
  const fetchImpl = privateFetch(GUILD, async () => {
    posts++;
    if (posts === 1) await gate.promise;
    return json(200, { id: nextId('923456789012345678') });
  });
  const baseDeps = { fetchImpl, sleep: async () => {}, maxQueue: 1, ...silent };
  const oldDeps = { ...baseDeps, postGuard: guardFor(epochs, GUILD, oldEpoch) };
  const first = postToAdminChannel(
    postConfig(CHAN), { embeds: [{ title: 'occupying' }] }, oldDeps);
  await settle();
  assert.equal(posts, 1);
  // Queue full: this card aggregates into the old generation's
  // overflow bucket.
  let oldPosted = 0;
  let oldFailed = 0;
  const aggregated = await postToAdminChannel(postConfig(CHAN),
    cardWithCallbacks('old-overflow', {
      onPosted: () => { oldPosted++; },
      onFailed: () => { oldFailed++; }
    }), oldDeps);
  assert.equal(aggregated.aggregated, true);
  // Disable + re-setup: new generation, same channel.
  epochs.bump(GUILD);
  const newEpoch = epochs.capture(GUILD);
  const newDeps = { ...baseDeps, postGuard: guardFor(epochs, GUILD, newEpoch) };
  let newPosted = 0;
  let newFailed = 0;
  const aggregatedNew = await postToAdminChannel(postConfig(CHAN),
    cardWithCallbacks('new-overflow', {
      onPosted: () => { newPosted++; },
      onFailed: () => { newFailed++; }
    }), newDeps);
  assert.equal(aggregatedNew.aggregated, true);
  assert.equal(cardOverflowPendingCount(), 2);
  gate.release();
  assert.equal((await first).ok, true);
  await settle();
  // Old summary dropped (proof released), new summary posted.
  assert.equal(posts, 2, 'only the new generation summary POSTed');
  assert.equal(oldPosted, 0);
  assert.equal(oldFailed, 1, 'old proof released, not committed');
  assert.equal(newPosted, 1);
  assert.equal(newFailed, 0);
  assert.equal(cardOverflowPendingCount(), 0);
});

// --- tracker: recheck and burst resurrection ------------------------

const trackerWithEpochs = (epochs, extra = {}) => createJoinTracker({
  ...silent, locale: 'en', guildEpochs: epochs,
  assessBatch: accounts => ({
    assessments: accounts.map(a => ({
      accountId: a.id, recommendedAction: 'allow', trustScore: 80,
      automationRisk: 0, coordinationRisk: 5, confidence: 80,
      clusterSize: 1, reasons: []
    }))
  }),
  setTimeoutImpl: () => ({ unref() {} }),
  clearTimeoutImpl: () => {},
  nowImpl: () => NOW,
  ...extra
});

test('recheck is not scheduled when deletion races the card post', async () => {
  const epochs = createGuildEpochs();
  const tracker = trackerWithEpochs(epochs);
  const gate = deferred();
  const cards = [];
  const postCard = async card => {
    cards.push(card);
    await gate.promise; // card post in flight
    return { ok: true };
  };
  const handling = tracker.handle(member(GUILD, 'joiner'), postCard, NOW);
  await settle(3);
  tracker.deleteGuild(GUILD); // delete-data / GUILD_DELETE lands
  gate.release();
  await handling;
  assert.equal(cards.length, 1, 'already-sent card landed');
  assert.equal(tracker.recheckPendingCount(), 0,
    'no recheck resurrected after deletion');
  assert.equal(tracker.size(GUILD), 0, 'join memory stays deleted');
  await tracker.runDueRechecks(NOW + 24 * 60 * 60 * 1000);
  await tracker.flushRecheckSummaries();
  assert.equal(cards.length, 1, 'no recheck/summary card afterwards');
});

test('pending recheck does not post under a newer setup generation', async () => {
  const epochs = createGuildEpochs();
  const tracker = trackerWithEpochs(epochs);
  const cards = [];
  const postCard = async card => { cards.push(card); return { ok: true }; };
  await tracker.handle(member(GUILD, 'joiner'), postCard, NOW);
  assert.equal(tracker.recheckPendingCount(), 1);
  epochs.bump(GUILD); // disable
  epochs.bump(GUILD); // re-setup (new generation, no cancellation)
  const results = await tracker.runDueRechecks(NOW + 10 * 60 * 1000);
  assert.equal(results[0].result.outcome, 'dropped-stale-epoch');
  await tracker.flushRecheckSummaries();
  assert.equal(cards.length, 1, 'only the original join card');
});

test('burst summary is dropped after the generation moves', async () => {
  const epochs = createGuildEpochs();
  const tracker = trackerWithEpochs(epochs, {
    burstThresholdJoins: 2, burstBatchSize: 100
  });
  const cards = [];
  const postCard = async card => { cards.push(card); return { ok: true }; };
  await tracker.handle(member(GUILD, 'first'), postCard, NOW);
  await tracker.handle(member(GUILD, 'second'), postCard, NOW);
  assert.equal(cards.length, 1, 'second join aggregated');
  assert.equal(tracker.burstPendingCount(), 1);
  epochs.bump(GUILD); // disable/delete before the summary flushes
  const results = await tracker.flushBurst(postCard, NOW);
  assert.equal(results[0].dropped, true);
  assert.equal(results[0].reason, 'guild-epoch-stale');
  assert.equal(cards.length, 1, 'burst summary never posted');
  assert.equal(tracker.burstPendingCount(), 0);
});

// --- integration: createBot wiring ----------------------------------

test('official bot: queued card dropped on disable and on removal', async () => {
  resetCardPostState();
  const sockets = [];
  const calls = { callbacks: [], messages: [] };
  let holdMessages = false;
  let messageGate = null;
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
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method ?? 'GET';
    if (String(url).includes('/applications/')) return json(200, []);
    if (String(url).includes('/interactions/')) {
      calls.callbacks.push(JSON.parse(opts.body));
      return json(200, {});
    }
    if (method === 'POST' && /\/channels\/\d+\/messages$/.test(String(url))) {
      calls.messages.push(JSON.parse(opts.body));
      if (holdMessages) await messageGate.promise;
      return json(200, { id: nextId('923456789012345678') });
    }
    return privateFetch(GUILD, async () => json(200, {}))(url, opts);
  };
  const dir = mkdtempSync(join(tmpdir(), 'veranth-epoch-bot-'));
  const bot = createBot({
    mode: 'official', token: TOKEN,
    guildStoreFile: join(dir, 'guilds.json')
  }, {
    WebSocketImpl: FakeWS, fetchImpl,
    guildEpochs: createGuildEpochs(),
    setTimeoutImpl: () => ({ unref() {} }),
    clearTimeoutImpl: () => {},
    setIntervalImpl: () => ({ unref() {} }),
    clearIntervalImpl: () => {},
    random: () => 0, ...silent, exit: () => {}
  });
  bot.start();
  const socket = sockets[0];
  socket.message({ op: 10, d: { heartbeat_interval: 41250 } });
  socket.message({
    op: 0, t: 'READY', s: 1,
    d: {
      session_id: 'sess-epoch',
      resume_gateway_url: 'wss://resume.example',
      user: { id: BOT_ID, username: 'veranth' }
    }
  });
  await settle();
  const command = async (sub, options = []) => {
    socket.message({
      op: 0, t: 'INTERACTION_CREATE',
      d: {
        id: nextId('923456789012345678'), application_id: BOT_ID, type: 2,
        token: 'interaction-token-abc123', guild_id: GUILD,
        member: { user: { id: ADMIN, username: 'admin' }, permissions: '32' },
        data: { name: 'veranth', options: [{ name: sub, type: 1, options }] }
      }
    });
    await settle();
  };
  const joinGuild = async username => {
    socket.message({
      op: 0, t: 'GUILD_MEMBER_ADD', d: member(GUILD, username)
    });
    await settle();
  };
  const setupOptions = [
    { name: 'channel', type: 7, value: CHAN },
    { name: 'locale', type: 3, value: 'en' }
  ];
  await command('setup', setupOptions);

  // Join one occupies the queue (POST held); join two waits behind it.
  holdMessages = true;
  messageGate = deferred();
  await joinGuild('first');
  assert.equal(calls.messages.length, 1);
  await joinGuild('second');
  assert.equal(calls.messages.length, 1, 'second card queued');
  await command('disable');
  holdMessages = false;
  messageGate.release();
  await settle();
  assert.equal(calls.messages.length, 1,
    'queued card dropped at dequeue after disable');

  // Re-setup: new joins post again under the new generation.
  await command('setup', setupOptions);
  await joinGuild('third');
  assert.equal(calls.messages.length, 2, 'new generation posts');

  // Removal (GUILD_DELETE) while a card is queued: same protection.
  holdMessages = true;
  messageGate = deferred();
  await joinGuild('fourth');
  assert.equal(calls.messages.length, 3);
  await joinGuild('fifth');
  socket.message({ op: 0, t: 'GUILD_DELETE', d: { id: GUILD } });
  await settle();
  holdMessages = false;
  messageGate.release();
  await settle();
  assert.equal(calls.messages.length, 3,
    'queued card dropped at dequeue after bot removal');
  await joinGuild('ghost');
  assert.equal(calls.messages.length, 3, 'no card after removal');
  bot.stop();
});
