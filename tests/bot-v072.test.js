// v0.7.2 second-audit bot regressions (written by Muse).
// Items: 1 privacy race, 4 burst/overflow summary, 8 firstSeen,
// 9 coordination pollution, 14 memory pending repost, 15 expired
// proof + mock exit code, 18 config typos/paths, 19 raid CPU cap,
// LOW honest wording / invite residue / truncation warnings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, readFileSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  createPassOwner, createPassAgent, createPassChallenge
} from '../src/pass.js';
import {
  createJoinTracker, postToAdminChannel, resetCardPostState,
  BURST_THRESHOLD_JOINS
} from '../bot/index.js';
import {
  checkAdminChannelPrivacy, evaluateChannelPrivacy,
  resetChannelPrivacyCache, VIEW_CHANNEL
} from '../bot/channel-privacy.js';
import { buildCard, sanitize } from '../bot/card.js';
import { validateConfig, validateBotConfig, loadConfig } from '../bot/config.js';
import { createMemoryStore } from '../bot/memory.js';
import {
  createBotPassRegistry, passOwnerFingerprint, passStateFilePath,
  loadPassStateFile, savePassStateFile, recordIssuedChallenge,
  lookupFirstSeen, stampFirstSeen, emptyPassState
} from '../bot/pass-registry.js';

const GUILD = '123456789012345678';
const CHANNEL = '223456789012345678';
const TOKEN = 'x'.repeat(60);
const cfg = { token: TOKEN, channelId: CHANNEL, guildId: GUILD, locale: 'zh-TW' };
const NOW = Date.now();
let seq = 0;
const snowflake = daysAgo => String(
  (BigInt(Math.floor(NOW - daysAgo * 86400000 - 1420070400000)) << 22n)
  | BigInt(++seq));
const member = (username, daysAgo = 900, opts = {}) => ({
  guild_id: opts.guildId ?? GUILD, roles: [], pending: opts.pending ?? false,
  joined_at: opts.joinedAt,
  user: {
    id: opts.id ?? snowflake(daysAgo), username,
    global_name: opts.global === undefined ? username : opts.global,
    avatar: opts.avatar === undefined ? 'abc' : opts.avatar,
    bot: Boolean(opts.bot), public_flags: opts.flags ?? 64,
    discriminator: '0'
  }
});
const raidMember = i => member(`freegift${5001 + i}`, 0.5,
  { avatar: null, global: null, pending: true, flags: 0 });

// ---------- item 1: privacy race ----------
const privateChannel = () => ({
  id: CHANNEL, guild_id: GUILD, name: 'veranth-建議', type: 0,
  permission_overwrites: [
    { id: GUILD, type: 0, allow: '0', deny: String(VIEW_CHANNEL) }]
});
const publicChannel = () => ({
  id: CHANNEL, guild_id: GUILD, name: 'veranth-建議', type: 0,
  permission_overwrites: []
});
const respond = data => ({
  ok: true, status: 200, headers: { get: () => null },
  json: async () => data, clone() { return { json: async () => data }; }
});
function privacyFetch(channelImpl) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method ?? 'GET', body: opts.body });
    if ((opts.method ?? 'GET') === 'POST') return respond({ id: '1' });
    if (url.includes(`/channels/${CHANNEL}`)) return channelImpl();
    if (url.endsWith('/roles')) {
      return respond([{ id: GUILD, name: '@everyone', permissions: '0' }]);
    }
    return respond({ id: GUILD, name: '我的伺服器' });
  };
  return { fetchImpl, calls, posts: () => calls.filter(c => c.method === 'POST') };
}

test('v072-1: stale private result never overwrites newer public result', async () => {
  resetChannelPrivacyCache();
  let channelCalls = 0;
  let releaseFirst;
  const firstGate = new Promise(r => { releaseFirst = r; });
  const { fetchImpl, calls } = privacyFetch(async () => {
    channelCalls++;
    if (channelCalls === 1) {
      await firstGate; // slow earlier check: channel was private then
      return respond(privateChannel());
    }
    return respond(publicChannel()); // newer check: now public
  });
  const slowPrivate = checkAdminChannelPrivacy(cfg,
    { fetchImpl, forcePrivacyCheck: true });
  const fastPublic = await checkAdminChannelPrivacy(cfg,
    { fetchImpl, forcePrivacyCheck: true });
  assert.equal(fastPublic.ok, false);
  assert.equal(fastPublic.reason, 'public');
  releaseFirst();
  const stale = await slowPrivate;
  // Fail closed: the superseded private verdict is not actionable.
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'superseded');
  assert.equal(stale.superseded, true);
  // Cache still holds the NEWER public verdict: no new fetch needed.
  const callsBefore = calls.length;
  const cached = await checkAdminChannelPrivacy(cfg, { fetchImpl });
  assert.equal(cached.ok, false);
  assert.equal(cached.reason, 'public');
  assert.equal(calls.length, callsBefore);
});

test('v072-1: posting re-verifies — waits for newer in-flight verdict', async () => {
  resetCardPostState();
  let channelCalls = 0;
  let releaseSecond;
  const secondGate = new Promise(r => { releaseSecond = r; });
  const mock = privacyFetch(async () => {
    channelCalls++;
    if (channelCalls === 1) return respond(privateChannel());
    await secondGate; // periodic re-check discovers public, slowly
    return respond(publicChannel());
  });
  const first = await checkAdminChannelPrivacy(cfg,
    { fetchImpl: mock.fetchImpl });
  assert.equal(first.ok, true); // cached private
  const periodic = checkAdminChannelPrivacy(cfg,
    { fetchImpl: mock.fetchImpl, forcePrivacyCheck: true });
  const posting = postToAdminChannel(cfg, { embeds: [{ title: 't' }] },
    { fetchImpl: mock.fetchImpl, errorLog: () => {}, sleep: async () => {} });
  // Let the post reach the privacy check, then release the verdict.
  await new Promise(r => setImmediate(r));
  releaseSecond();
  assert.equal((await periodic).ok, false);
  const result = await posting;
  assert.equal(result.ok, false);
  assert.equal(result.blocked, true);
  assert.equal(result.reason, 'public');
  assert.equal(mock.posts().length, 0); // card never posted on stale private
});

test('v072-LOW: privacy success wording cannot prove only reviewers see it', () => {
  const result = evaluateChannelPrivacy({
    channel: privateChannel(),
    guild: { id: GUILD, name: '我的伺服器' },
    roles: [{ id: GUILD, name: '@everyone', permissions: '0' }]
  }, cfg);
  assert.equal(result.ok, true);
  assert.match(result.message, /無法證明只有審核人員看得到/);
});

// ---------- items 4 + 19: burst summary, overflow, CPU cap ----------
test('v072-4: burst joins aggregate into summary; single join unchanged', async () => {
  const single = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  const singleCards = [];
  await single.handle(member('friend'), async c => singleCards.push(c), NOW);
  assert.equal(singleCards.length, 1);
  assert.match(singleCards[0].embeds[0].title, /VERANTH 建議/);
  assert.doesNotMatch(singleCards[0].embeds[0].title, /摘要/);

  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  const cards = [];
  for (let i = 0; i < 30; i++) {
    await tracker.handle(raidMember(i), async c => cards.push(c), NOW + i * 1000);
  }
  await tracker.flushBurst(async c => cards.push(c), NOW + 40000);
  const summaries = cards.filter(c => c.embeds[0].title.includes('爆量摘要'));
  assert.equal(summaries.length, 1);
  assert.equal(cards.length, BURST_THRESHOLD_JOINS); // 11 individual + 1 summary
  const embed = summaries[0].embeds[0];
  const field = name => embed.fields.find(f => f.name.includes(name))?.value ?? '';
  assert.match(embed.title, /19 人/);
  assert.match(field('依建議分類'), /建議管理員親自看 19 人/);
  assert.match(field('一起行動'), /有：/);
  const samples = field('名字範例').split('\n');
  assert.ok(samples.length <= 10, 'sample names capped at 10');
  assert.match(field('下一步'), /不要整群連坐/);
  assert.deepEqual(summaries[0].allowed_mentions, { parse: [] });
});

test('v072-19: 300-join burst caps full assessments, summarizes', async () => {
  let assessCalls = 0;
  const tracker = createJoinTracker({ locale: 'zh-TW',
    log: () => {},
    assessBatch: accounts => {
      assessCalls++;
      return {
        assessments: accounts.map(a => ({
          accountId: a.id, recommendedAction: 'review', trustScore: 10,
          automationRisk: 90, coordinationRisk: 90, confidence: 50,
          reasons: []
        }))
      };
    }
  });
  const cards = [];
  let last = null;
  for (let i = 0; i < 300; i++) {
    last = await tracker.handle(raidMember(i),
      async c => cards.push(c), NOW + i * 100);
  }
  await tracker.flushBurst(async c => cards.push(c), NOW + 40000);
  assert.equal(last.recommendedAction, 'review');
  assert.equal(tracker.stats().fullAssessments, assessCalls);
  // 11 individual + one batch per 25 aggregated (289 -> 12 summaries)
  assert.ok(assessCalls <= 25, `full assessments capped, got ${assessCalls}`);
  assert.ok(cards.length <= 25, `cards capped, got ${cards.length}`);
  assert.ok(cards.filter(c => c.embeds[0].title.includes('爆量摘要')).length >= 10);
  assert.equal(tracker.stats().aggregatedJoins, 289);
});

test('v072-19: saturated queue cheap-prechecks into aggregation', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW',
    log: () => {}, getQueueDepth: () => 100
  });
  const cards = [];
  const result = await tracker.handle(member('friend'),
    async c => cards.push(c), NOW);
  assert.equal(result.burstAggregated, true);
  assert.equal(tracker.stats().fullAssessments, 0); // no full assessment yet
  assert.equal(cards.length, 0);
  await tracker.flushBurst(async c => cards.push(c), NOW + 1000);
  assert.equal(cards.length, 1);
  assert.match(cards[0].embeds[0].title, /爆量摘要/);
  assert.equal(tracker.stats().fullAssessments, 1); // one batch for summary
});

test('v072-4: queue overflow produces a summary, never silent drops', async () => {
  resetCardPostState();
  let release;
  const gate = new Promise(r => { release = r; });
  const bodies = [];
  let calls = 0;
  const mock = privacyFetch(async () => respond(privateChannel()));
  const fetchImpl = async (url, opts = {}) => {
    if ((opts.method ?? 'GET') === 'POST') {
      calls++;
      bodies.push(JSON.parse(opts.body));
      await gate;
      return respond({ id: '1' });
    }
    return mock.fetchImpl(url, opts);
  };
  const deps = { fetchImpl, errorLog: () => {}, sleep: async () => {}, maxQueue: 2 };
  const p1 = postToAdminChannel(cfg, { embeds: [{ title: 'card-1' }] }, deps);
  const p2 = postToAdminChannel(cfg, { embeds: [{ title: 'card-2' }] }, deps);
  const o1 = await postToAdminChannel(cfg, { embeds: [{ title: 'card-3' }] }, deps);
  const o2 = await postToAdminChannel(cfg, { embeds: [{ title: 'card-4' }] }, deps);
  assert.equal(o1.aggregated, true);
  assert.equal(o1.dropped, false);
  assert.equal(o2.aggregated, true);
  release();
  assert.equal((await p1).ok, true);
  assert.equal((await p2).ok, true);
  for (let i = 0; i < 50 && calls < 3; i++) {
    await new Promise(r => setImmediate(r));
  }
  assert.equal(calls, 3); // 2 cards + 1 overflow summary
  const summary = bodies[2].embeds[0];
  assert.match(summary.title, /溢出.*2 張/);
  assert.match(JSON.stringify(summary), /沒有被默默丟掉/);
});

// ---------- pass helpers ----------
const pubText = key =>
  key.export({ type: 'spki', format: 'der' }).toString('base64url');
let passSeq = 0;
function makePassEntry({ owner = createPassOwner(), withProof = true,
  proofNow = NOW, tier = 2 } = {}) {
  const agent = createPassAgent();
  const agentId = String(300000000000000000n + BigInt(++passSeq));
  const pass = owner.issue({
    agentId, agentDisplayName: '攻略小幫手',
    agentPublicKey: agent.publicKeyText, purpose: '公開回答攻略問題',
    tier, ownerRef: owner.ownerRefFor(GUILD),
    issuerType: tier === 1 ? 'self' : 'community-bound',
    permissionPack: tier >= 2 ? 'community-helper' : 'public-qa',
    communities: [GUILD],
    issuedAt: NOW - 10 * 86400000, expiresAt: NOW + 30 * 86400000,
    appealRoute: 'community-admin'
  });
  return {
    owner, agent, pass,
    entry: {
      agentId, ownerPublicKey: pubText(owner.publicKey), pass,
      ...(withProof ? {
        proof: agent.present(pass, createPassChallenge({
          communityId: GUILD, action: 'public-reply', now: proofNow
        }), { now: proofNow })
      } : {}),
      cleanRecord: true,
      cleanRecordAt: new Date(NOW).toISOString()
    }
  };
}
// Bound observation + recorded community-issued challenges (v0.7.3):
// self-minted proofs restrict and never stamp observation.
const seededFirstSeen = entries => ({
  version: 1, consumedNonces: [], recentJoins: [],
  firstSeen: entries.map(entry => ({
    agentId: entry.agentId, passId: entry.pass.payload.passId,
    ownerFingerprint: passOwnerFingerprint(entry.ownerPublicKey),
    firstSeenAtMs: NOW - 10 * 86400000,
    communityId: GUILD,
    agentPublicKey: entry.pass.payload.agentPublicKey
  })),
  issuedChallenges: entries.filter(e => e.proof).map(entry => ({
    nonce: entry.proof.nonce, communityId: GUILD,
    action: entry.proof.action, agentId: entry.agentId,
    issuedAtMs: Date.parse(entry.proof.challengeIssuedAt),
    expiresAtMs: Date.parse(entry.proof.challengeExpiresAt)
  }))
});

// ---------- item 8: firstSeen ----------
test('v072-8: firstSeen exact triple, stamp only on verified proof', () => {
  const state = emptyPassState();
  const fp = 'a'.repeat(64);
  const base = { agentId: '111', passId: 'pass-1', ownerFingerprint: fp, now: NOW };
  // Register/load style stamp (no verified proof): no-op.
  assert.equal(stampFirstSeen(state, base), false);
  assert.equal(state.firstSeen.length, 0);
  assert.equal(stampFirstSeen(state, { ...base, verifiedProof: true }), true);
  assert.equal(lookupFirstSeen(state, base), NOW);
  // Different passId / agentId / owner: no inheritance.
  assert.equal(lookupFirstSeen(state, { ...base, passId: 'pass-2' }), null);
  assert.equal(lookupFirstSeen(state, { ...base, agentId: '222' }), null);
  assert.equal(lookupFirstSeen(state,
    { ...base, ownerFingerprint: 'b'.repeat(64) }), null);
});

test('v072-8: early register + wait does not skip observation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-v072-'));
  const file = join(dir, 'veranth-passes.json');
  const made = makePassEntry({ withProof: false });
  writeFileSync(file, JSON.stringify({ version: 1, entries: [made.entry] }));
  // Registered/loaded at NOW, proof-pending join: no firstSeen stamp.
  const first = createBotPassRegistry({ filePath: file, errorLog: () => {} });
  const pending = first.evaluateJoin({
    agentId: made.entry.agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(pending.recommendation, 'restrict');
  assert.equal(loadPassStateFile(passStateFilePath(file)).firstSeen.length, 0);
  // Eight days later, first verified presentation: still a new pass.
  const later = NOW + 8 * 86400000;
  const challenge = createPassChallenge({
    communityId: GUILD, action: 'public-reply', now: later
  });
  made.entry.proof = made.agent.present(made.pass, challenge,
    { now: later });
  // Admin issued + recorded this challenge (challenge --registry);
  // without that record the proof would restrict and not stamp.
  const issuedState = loadPassStateFile(passStateFilePath(file));
  assert.equal(recordIssuedChallenge(issuedState, {
    nonce: challenge.nonce, communityId: GUILD,
    action: 'public-reply', agentId: made.entry.agentId,
    issuedAtMs: Date.parse(challenge.issuedAt),
    expiresAtMs: Date.parse(challenge.expiresAt)
  }), true);
  savePassStateFile(passStateFilePath(file), issuedState);
  made.entry.cleanRecordAt = new Date(later).toISOString();
  writeFileSync(file, JSON.stringify({ version: 1, entries: [made.entry] }));
  const second = createBotPassRegistry({ filePath: file, errorLog: () => {} });
  const verified = second.evaluateJoin({
    agentId: made.entry.agentId, guildId: GUILD, now: later, isBot: true
  });
  assert.equal(verified.status, 'verified');
  assert.equal(verified.isNewPass, true);
  assert.notEqual(verified.recommendation, 'allow');
  const state = loadPassStateFile(passStateFilePath(file));
  assert.equal(state.firstSeen.length, 1);
  assert.equal(state.firstSeen[0].firstSeenAtMs, later);
});

// ---------- item 9: coordination pollution ----------
test('v072-9: proof-pending joins do not pollute coordination', () => {
  const owner = createPassOwner();
  const pendingA = makePassEntry({ owner, withProof: false });
  const pendingB = makePassEntry({ owner, withProof: false });
  const verified = makePassEntry({ owner });
  const entries = [pendingA.entry, pendingB.entry, verified.entry];
  const registry = createBotPassRegistry({
    data: { version: 1, entries },
    stateData: seededFirstSeen(entries), errorLog: () => {}
  });
  for (const made of [pendingA, pendingB]) {
    const r = registry.evaluateJoin({
      agentId: made.entry.agentId, guildId: GUILD, now: NOW, isBot: true
    });
    assert.equal(r.recommendation, 'restrict'); // proof pending itself
    assert.equal(r.retroactiveAlert, null);
  }
  const result = registry.evaluateJoin({
    agentId: verified.entry.agentId, guildId: GUILD,
    now: NOW + 1000, isBot: true
  });
  assert.equal(result.status, 'verified');
  assert.equal(result.coordinatedCount, 1); // pending joins never counted
  assert.equal(result.retroactiveAlert, null);
  assert.equal(result.recommendation, 'allow');
});

// ---------- item 14: memory pending repost ----------
test('v072-14: card-post failure persists pending, reposted after restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-v072-mem-'));
  const file = join(dir, 'memory.json');
  const store = () => createMemoryStore({ locale: 'zh-TW',
    filePath: file, guildId: GUILD, log: () => {}, errorLog: () => {}
  });
  const m = member('friend');
  const first = createJoinTracker({ locale: 'zh-TW', log: () => {}, memoryStore: store() });
  await first.handle(m, async () => ({ ok: false, status: 500 }), NOW);
  first.flushMemory(NOW);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.joins.length, 1);
  assert.equal(saved.joins[0].cardState, 'pending'); // not 'posted'

  // Restart: pending card is known and reposted with a postCard.
  const second = createJoinTracker({ locale: 'zh-TW', log: () => {}, memoryStore: store() });
  assert.equal(second.pendingCount(), 1);
  assert.equal(second.joins(GUILD)[0].cardState, 'pending');
  const cards = [];
  const repost = await second.repostPending(
    async c => { cards.push(c); return { ok: true }; }, NOW + 60000);
  assert.equal(repost.reposted, 1);
  assert.equal(cards.length, 1);
  assert.match(JSON.stringify(cards[0]), /重啟後補貼/);
  assert.ok(JSON.stringify(cards[0]).includes(m.user.id));
  second.flushMemory(NOW + 60000);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).joins[0].cardState,
    'posted');
  const third = createJoinTracker({ locale: 'zh-TW', log: () => {}, memoryStore: store() });
  assert.equal(third.pendingCount(), 0);
});

// ---------- item 15: expired proof + mock exit ----------
test('v072-15: expired proof warns loudly at load and on the card', () => {
  const made = makePassEntry({ proofNow: NOW - 10 * 60000 });
  const warnings = [];
  const registry = createBotPassRegistry({
    data: { version: 1, entries: [made.entry] },
    stateData: seededFirstSeen([made.entry]),
    errorLog: m => warnings.push(String(m)), now: NOW
  });
  assert.ok(warnings.some(w => /即時證明已過期/.test(w)
    && /expired pass proof/i.test(w)), warnings.join('\n'));
  const result = registry.evaluateJoin({
    agentId: made.entry.agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(result.proofExpired, true);
  assert.notEqual(result.recommendation, 'allow');
  assert.match(result.cardTextZh, /即時證明已過期/);
  assert.ok(result.reasons.some(r =>
    r.code === 'pass-proof-expired' || r.code === 'pass-challenge-expired'));
});

test('v072-15: bot mock exits zero on success, failures set exitCode', () => {
  const src = readFileSync(new URL('../bot/mock-test.js', import.meta.url), 'utf8');
  assert.match(src, /process\.exitCode = 1/);
  const out = execFileSync(process.execPath, ['bot/mock-test.js'], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 60000
  });
  assert.match(out, /爆量摘要/);
});

// ---------- item 18: config ----------
test('v072-18: unknown/typo optional env is a loud startup error', () => {
  const base = {
    DISCORD_BOT_TOKEN: TOKEN,
    VERANTH_ADMIN_CHANNEL_ID: CHANNEL, VERANTH_GUILD_ID: GUILD
  };
  assert.throws(() => validateConfig(
    { ...base, VERANTH_PASS_REGISTY: './veranth-passes.json' }),
    /不認識的設定 VERANTH_PASS_REGISTY.*EN:/s);
  assert.throws(() => validateConfig(
    { ...base, VERANTH_MEMORY: 'on' }), /不認識的設定/);
  for (const value of ['off', 'false', 'on', 'true', 'none']) {
    assert.throws(() => validateConfig(
      { ...base, VERANTH_PASS_REGISTRY: value }), /VERANTH_PASS_REGISTRY/);
    assert.throws(() => validateConfig(
      { ...base, VERANTH_MEMORY_FILE: value }), /VERANTH_MEMORY_FILE/);
  }
  assert.throws(() => validateConfig(
    { ...base, VERANTH_PASS_PRESET: 'generl' }), /VERANTH_PASS_PRESET/);
  assert.throws(() => validateConfig(
    { ...base, VERANTH_MEMORY_DAYS: 'seven' }), /VERANTH_MEMORY_DAYS/);
  assert.throws(() => validateBotConfig(
    { token: TOKEN, channelId: CHANNEL, guildId: GUILD, passRegistery: './x.json' }),
    /不認識的 bot 設定欄位/);
  // Empty still means off, unchanged.
  const off = validateConfig(base);
  assert.equal(off.passRegistryFile, null);
  assert.equal(off.memoryFile, null);
});

test('v072-18: memory and registry relative paths share the .env base', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-v072-env-'));
  const envPath = join(dir, '.env');
  writeFileSync(envPath, [
    `DISCORD_BOT_TOKEN=${TOKEN}`,
    `VERANTH_ADMIN_CHANNEL_ID=${CHANNEL}`,
    `VERANTH_GUILD_ID=${GUILD}`,
    'VERANTH_MEMORY_FILE=./veranth-memory.json',
    'VERANTH_PASS_REGISTRY=./veranth-passes.json',
    ''
  ].join('\n'));
  const loaded = loadConfig({}, envPath);
  assert.equal(loaded.memoryFile, join(dir, 'veranth-memory.json'));
  assert.equal(loaded.passRegistryFile, join(dir, 'veranth-passes.json'));
  // Unknown VERANTH_* in the process env is loud too.
  assert.throws(() => loadConfig({ VERANTH_PASS_REGISTY: './x.json' }, envPath),
    /不認識的設定/);
});

// ---------- LOW: invite residue + truncation ----------
test('v072-LOW: invite-name residue is broken in sanitize', () => {
  for (const name of [
    'discord.gg/abc123', 'discord . gg / abc123',
    'discord.com/invite/abc123', 'dsc.gg/abc123',
    'https://discord.gg/abc123', 'www.discord.gg/abc123'
  ]) {
    const cleaned = sanitize(name);
    assert.ok(!cleaned.includes('discord.gg'), `${name} -> ${cleaned}`);
    assert.ok(!cleaned.includes('discord.com/invite'), `${name} -> ${cleaned}`);
    assert.ok(!cleaned.includes('dsc.gg'), `${name} -> ${cleaned}`);
  }
});

test('v072-LOW: card truncation preserves the warning line', () => {
  const longLines = Array.from({ length: 20 },
    (_, i) => `第 ${i} 行很長的通行證說明文字，用來把卡片欄位塞滿塞滿塞滿。`);
  const card = buildCard(
    member('helper', 900, { bot: true }),
    { displayName: 'helper', _meta: {} },
    { recommendedAction: 'review', trustScore: 50, automationRisk: 50,
      coordinationRisk: 50, confidence: 50, reasons: [] },
    NOW,
    {
      recommendation: 'review',
      cardTextZh: longLines.join('\n'),
      degraded: true
    }, 'zh-TW');
  const field = card.embeds[0].fields.find(f => f.name.includes('VERANTH Pass'));
  assert.ok(field.value.length <= 1000);
  assert.match(field.value, /注意：Pass 登記檔目前讀不到/);
});
