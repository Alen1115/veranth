// Third-audit bot/engine regressions (written by Muse).
// Items: 3 human-vs-bot Pass applicability, 5 fake proof + fake
// official name, 6 owner-independent batch coordination, 8 privacy
// cache/retry window, 10 CSV memory amplification, custom logger
// bypass, degraded-pass card text, name cultural bias.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createPassOwner, createPassAgent, createPassChallenge
} from '../src/pass.js';
import {
  createJoinTracker, createBot, postToAdminChannel, resetCardPostState
} from '../bot/index.js';
import {
  checkAdminChannelPrivacy, resetChannelPrivacyCache, VIEW_CHANNEL
} from '../bot/channel-privacy.js';
import { buildCard, isOfficialImpersonationName } from '../bot/card.js';
import { usernameFeatures, cohortStats, toJoinRecord, batchCoordinationFlag }
  from '../bot/signals.js';
import { createMemoryStore } from '../bot/memory.js';
import {
  createBotPassRegistry, passOwnerFingerprint
} from '../bot/pass-registry.js';
import { parseEventsCsv } from '../src/signals.js';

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
  guild_id: GUILD, roles: [], pending: opts.pending ?? false,
  user: {
    id: opts.id ?? snowflake(daysAgo), username,
    global_name: opts.global === undefined ? username : opts.global,
    avatar: opts.avatar === undefined ? 'abc' : opts.avatar,
    bot: Boolean(opts.bot), public_flags: opts.flags ?? 64,
    discriminator: '0'
  }
});
const pubText = key =>
  key.export({ type: 'spki', format: 'der' }).toString('base64url');
let passSeq = 0;
function makeEntry({ owner = createPassOwner(), withProof = true } = {}) {
  const agent = createPassAgent();
  const agentId = String(300000000000000000n + BigInt(++passSeq));
  const pass = owner.issue({
    agentId, agentDisplayName: '攻略小幫手',
    agentPublicKey: agent.publicKeyText, purpose: '公開回答攻略問題',
    tier: 2, ownerRef: owner.ownerRefFor(GUILD),
    issuerType: 'community-bound', communities: [GUILD],
    issuedAt: NOW - 10 * 86400000, expiresAt: NOW + 20 * 86400000,
    appealRoute: 'community-admin'
  });
  const proof = withProof
    ? agent.present(pass, createPassChallenge({
      communityId: GUILD, action: 'public-reply', now: NOW
    }), { now: NOW })
    : undefined;
  return {
    agentId, ownerPublicKey: pubText(owner.publicKey), pass,
    ...(proof ? { proof } : {}),
    cleanRecord: true, cleanRecordAt: new Date(NOW).toISOString()
  };
}
const seededState = entries => ({
  version: 1, consumedNonces: [], recentJoins: [],
  // Audit round 4 (written by Muse): proofs answer recorded
  // community challenges; self-minted proofs no longer verify.
  issuedChallenges: entries.filter(e => e.proof).map(entry => ({
    nonce: entry.proof.nonce, communityId: entry.proof.communityId,
    action: entry.proof.action, agentId: entry.agentId,
    issuedAtMs: Date.parse(entry.proof.challengeIssuedAt),
    expiresAtMs: Date.parse(entry.proof.challengeExpiresAt)
  })),
  firstSeen: entries.map(entry => ({
    agentId: entry.agentId,
    passId: entry.pass.payload.passId,
    ownerFingerprint: passOwnerFingerprint(entry.ownerPublicKey),
    firstSeenAtMs: NOW - 10 * 86400000,
    communityId: entry.pass.payload.communities[0],
    agentPublicKey: entry.pass.payload.agentPublicKey,
    permissionPack: entry.pass.payload.permissionPack,
    agentDisplayName: entry.pass.payload.agentDisplayName
  }))
});
const trackerWith = (entries, logs = []) => createJoinTracker({ locale: 'zh-TW',
  log: m => logs.push(String(m)),
  passRegistry: createBotPassRegistry({
    data: { version: 1, entries }, stateData: seededState(entries)
  })
});
const cardText = card => JSON.stringify(card.embeds[0]);
const field = (card, name) =>
  card.embeds[0].fields.find(f => f.name.includes(name));

// ---------- item 3: human vs bot account ----------
test('audit3-3: human account gets no Pass section and the card/log say so', async () => {
  const entry = makeEntry();
  const logs = [];
  const tracker = trackerWith([entry], logs);
  const cards = [];
  const human = member('helper-bot', 900, { id: entry.agentId, bot: false });
  const assessment = await tracker.handle(
    human, async c => cards.push(c), NOW);
  assert.equal(assessment.pass, undefined); // design: no Pass card
  assert.equal(assessment.passNotice.code, 'human-no-pass');
  assert.equal(field(cards[0], 'VERANTH Pass'), undefined);
  assert.match(field(cards[0], '帳號類型提醒').value,
    /一般帳號.*Pass 只給.*bot 帳號/);
  assert.match(field(cards[0], '帳號類型提醒').value,
    /不代表他是授權 AI/);
  assert.ok(logs.some(l => l.includes('一般帳號不走 Pass')), logs.join('\n'));
});

test('audit3-3: unregistered bot account is stated, not silently pass-less', async () => {
  const entry = makeEntry();
  const tracker = trackerWith([entry]);
  const cards = [];
  const assessment = await tracker.handle(
    member('some-bot', 900, { bot: true }),
    async c => cards.push(c), NOW);
  assert.equal(assessment.pass, undefined);
  assert.equal(assessment.passNotice.code, 'bot-unregistered');
  assert.match(field(cards[0], '帳號類型提醒').value, /查不到它的 Pass/);
});

// ---------- item 5: fake proof + fake official name ----------
test('audit3-5: official-looking name without proof warns, labels, never allows', async () => {
  const entry = makeEntry({ withProof: false });
  const tracker = trackerWith([entry]);
  const cards = [];
  const fake = member('official-helper', 900, {
    id: entry.agentId, bot: true, global: '官方公告小幫手'
  });
  const assessment = await tracker.handle(
    fake, async c => cards.push(c), NOW);
  assert.equal(assessment.recommendedAction, 'review');
  assert.equal(assessment.pass.officialNameWarning, true);
  assert.match(assessment.pass.memberLabelZh, /名字像官方/);
  assert.doesNotMatch(assessment.pass.memberLabelZh, /^授權 AI/);
  assert.match(cardText(cards[0]), /警告：名字像官方/);
  assert.match(cards[0].embeds[0].title, /管理員親自看/);
  assert.doesNotMatch(cards[0].embeds[0].title, /建議放行/);
});

test('audit3-5: unverified allow from a registry is floored to review', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW',
    log: () => {},
    passRegistry: {
      evaluateJoin: () => ({
        status: 'invalid', recommendation: 'allow',
        coordinatedCount: 0, proofExpired: false,
        cardTextZh: '建議：放行。最後由管理員決定。\n' +
          '建議動作（文字，管理員在 Discord 自行操作，bot 不會執行）：放行',
        cardTextEn: 'Recommendation: Allow. The admin makes the final call.',
        memberLabelZh: '授權 AI，由一位社群成員負責',
        memberLabelEn: 'Authorized AI',
        ownerMemberId: null, retroactiveAlert: null, degraded: false
      }),
      commitProof: () => ({ ok: true })
    }
  });
  const cards = [];
  const assessment = await tracker.handle(
    member('official-helper', 900, { bot: true, global: '官方支援' }),
    async c => cards.push(c), NOW);
  assert.equal(assessment.recommendedAction, 'review');
  assert.equal(assessment.pass.recommendation, 'review');
  assert.doesNotMatch(assessment.pass.cardTextZh, /建議：放行/);
  assert.doesNotMatch(assessment.pass.cardTextEn, /Recommendation: Allow/);
  assert.match(assessment.pass.memberLabelZh, /名字像官方/);
  assert.doesNotMatch(cardText(cards[0]), /建議標籤.*授權 AI，由一位/);
});

test('audit3-5: official-name detector spares disclaimers and ordinary words', () => {
  assert.equal(isOfficialImpersonationName('官方公告'), true);
  assert.equal(isOfficialImpersonationName('【官方】支援'), true);
  assert.equal(isOfficialImpersonationName('OfficialHelper'), true);
  assert.equal(isOfficialImpersonationName('非官方粉絲站'), false);
  assert.equal(isOfficialImpersonationName('unofficial fan'), false);
  assert.equal(isOfficialImpersonationName('badminton_fan'), false);
  assert.equal(isOfficialImpersonationName('mei_ling'), false);
});

// ---------- item 6: owner-independent batch coordination ----------
test('audit3-6: multi-owner verified bots joining together flag review + alert', async () => {
  const entries = [makeEntry(), makeEntry(), makeEntry()]; // 3 owners
  const tracker = trackerWith(entries);
  const cards = [];
  let last = null;
  for (let i = 0; i < entries.length; i++) {
    last = await tracker.handle(
      member(`helper${i}`, 900, { id: entries[i].agentId, bot: true }),
      async c => cards.push(c), NOW + i * 1000);
  }
  assert.equal(last.pass.status, 'verified');
  assert.equal(last.batchCoordination.flagged, true);
  assert.equal(last.batchCoordination.passVerifiedCount, 3);
  assert.equal(last.recommendedAction, 'review'); // never allow, cap review
  const alert = cards.find(c => c.embeds[0].title.includes('同批加入警示'));
  assert.ok(alert, 'crossing alert posted');
  assert.ok(cardText(alert).includes(entries[0].agentId));
  assert.ok(cardText(alert).includes(entries[1].agentId));
});

test('audit3-6: bot-account batch flags without any pass/owner identity', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  const cards = [];
  const results = [];
  for (let i = 0; i < 6; i++) {
    results.push(await tracker.handle(
      member(`diverse-bot-${i}`, 900 + i, { bot: true }),
      async c => cards.push(c), NOW + i * 1000));
  }
  assert.equal(results[2].batchCoordination.flagged, true);
  assert.notEqual(results[2].recommendedAction, 'allow');
  assert.equal(results[5].recommendedAction, 'review');
  assert.ok(cards.some(c => c.embeds[0].title.includes('同批加入警示')));
});

test('audit3-6: trait cluster flags; slow drip below rate does not (documented limit)', () => {
  const farm = Array.from({ length: 4 }, (_, i) => ({
    member: member(`freegift${7001 + i}`, 0.5,
      { avatar: null, global: null, pending: true, flags: 0 }),
    joinedAtMs: NOW + i * 1000
  }));
  const flag = batchCoordinationFlag(
    farm[3].member, farm, NOW + 3000, { selfPassVerified: false });
  assert.equal(flag.flagged, true);
  assert.equal(flag.floorAction, 'review');
  // Two old, diverse, avatar-bearing accounts 11 minutes apart:
  // indistinguishable from legitimate onboarding at join time.
  const drip = [
    { member: member('alice', 1200), joinedAtMs: NOW },
    { member: member('bob', 900), joinedAtMs: NOW + 11 * 60000 }
  ];
  assert.equal(batchCoordinationFlag(
    drip[1].member, drip, NOW + 11 * 60000,
    { selfPassVerified: false }), null);
});

// ---------- item 8: privacy cache + retry window ----------
const privateChannel = () => ({
  id: CHANNEL, guild_id: GUILD, name: 'veranth-建議', type: 0,
  permission_overwrites: [
    { id: GUILD, type: 0, allow: '0', deny: String(VIEW_CHANNEL) }]
});
const publicChannel = () => ({
  id: CHANNEL, guild_id: GUILD, name: 'veranth-建議', type: 0,
  permission_overwrites: []
});
const respond = (data, status = 200) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: () => null },
  json: async () => data, clone() { return { json: async () => data }; }
});
function privacyHarness() {
  const state = { isPublic: false, posts: 0, postStatus: 200 };
  const fetchImpl = async (url, opts = {}) => {
    if ((opts.method ?? 'GET') === 'POST') {
      state.posts++;
      return respond({ id: '1', retry_after: 0.01 }, state.postStatus);
    }
    if (url.includes(`/channels/${CHANNEL}`)) {
      return respond(state.isPublic ? publicChannel() : privateChannel());
    }
    if (url.endsWith('/roles')) {
      return respond([{ id: GUILD, name: '@everyone', permissions: '0' }]);
    }
    return respond({ id: GUILD, name: '我的伺服器' });
  };
  return { state, fetchImpl };
}

test('audit3-8: retry after channel turns public is blocked by fresh re-check', async () => {
  resetCardPostState();
  const { state, fetchImpl } = privacyHarness();
  state.postStatus = 429; // first POST rate-limited, retry would follow
  const result = await postToAdminChannel(cfg, { embeds: [{ title: 't' }] }, {
    fetchImpl, errorLog: () => {},
    sleep: async () => { state.isPublic = true; state.postStatus = 200; }
  });
  assert.equal(result.ok, false);
  assert.equal(result.blocked, true);
  assert.equal(result.reason, 'public');
  assert.equal(result.attempts, 1);
  assert.equal(state.posts, 1); // retry never reached Discord
});

test('audit3-8: posting cache is seconds, not a minute', async () => {
  resetCardPostState();
  const { state, fetchImpl } = privacyHarness();
  let now = 1000000;
  const deps = {
    fetchImpl, errorLog: () => {}, sleep: async () => {}, now: () => now
  };
  assert.equal((await postToAdminChannel(
    cfg, { embeds: [{ title: 't' }] }, deps)).ok, true);
  now += 3000; // past the 2s posting cache
  state.isPublic = true;
  const blocked = await postToAdminChannel(
    cfg, { embeds: [{ title: 't' }] }, deps);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'public');
  assert.equal(state.posts, 1);
});

test('audit3-8: stale private verdict resolving late is void', async () => {
  resetChannelPrivacyCache();
  let channelCalls = 0;
  let releaseFirst;
  const gate = new Promise(r => { releaseFirst = r; });
  const fetchImpl = async (url, opts = {}) => {
    if (url.includes(`/channels/${CHANNEL}`)) {
      channelCalls++;
      if (channelCalls === 1) {
        await gate;
        return respond(privateChannel());
      }
      return respond(publicChannel());
    }
    if (url.endsWith('/roles')) {
      return respond([{ id: GUILD, name: '@everyone', permissions: '0' }]);
    }
    return respond({ id: GUILD, name: '我的伺服器' });
  };
  const slow = checkAdminChannelPrivacy(cfg,
    { fetchImpl, forcePrivacyCheck: true });
  const fast = await checkAdminChannelPrivacy(cfg,
    { fetchImpl, forcePrivacyCheck: true });
  assert.equal(fast.ok, false);
  releaseFirst();
  const stale = await slow;
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'superseded');
});

// ---------- item 10: CSV amplification + logger + degraded + names ----------
test('audit3-10: CSV comma/field amplification hits hard caps during scan', () => {
  const header = 'type,accountId,timestamp\n';
  assert.throws(
    () => parseEventsCsv(header + ','.repeat(1000000)),
    e => e.errors?.some(x => x.code === 'too_large'));
  assert.throws(
    () => parseEventsCsv(
      header + `content.posted,${'x'.repeat(100000)},2026-12-01T00:00:00Z`),
    e => e.errors?.some(x => x.code === 'too_large'));
  // Blank-line flood is skipped streaming, valid row still parses.
  const events = parseEventsCsv(
    '\n'.repeat(200000) + header +
    'content.posted,u1,2026-12-01T00:00:00Z\n');
  assert.equal(events.length, 1);
  // Event cap fires at the excess row.
  const row = 'content.posted,u1,2026-12-01T00:00:00Z\n';
  assert.throws(() => parseEventsCsv(header + row.repeat(50001)),
    /at most 50000 event rows/);
  assert.equal(parseEventsCsv(header + row.repeat(50000)).length, 50000);
});

test('audit3-10: custom logger is respected; log:null silences', async () => {
  const logs = [];
  const tracker = createJoinTracker({ locale: 'zh-TW', log: m => logs.push(String(m)) });
  await tracker.handle(member('routed-name'), async () => {}, NOW);
  assert.ok(logs.some(l => l.includes('routed-name')));
  const original = console.log;
  let consoleCalls = 0;
  console.log = () => { consoleCalls++; };
  try {
    const silent = createJoinTracker({ locale: 'zh-TW', log: null });
    await silent.handle(member('silent-name'), async () => {}, NOW);
  } finally {
    console.log = original;
  }
  assert.equal(consoleCalls, 0);
});

test('audit3-10: createBot join logs go to deps.log, not the default tracker', async () => {
  resetCardPostState();
  const { state, fetchImpl } = privacyHarness();
  const logs = [];
  const sockets = [];
  class FakeWS {
    constructor() {
      this.readyState = 1; this.listeners = new Map(); sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, event) {
      for (const fn of this.listeners.get(type) ?? []) fn(event);
    }
    send() {}
    close() { this.readyState = 3; this.emit('close', { code: 1000 }); }
    message(payload) {
      this.emit('message', { data: JSON.stringify(payload) });
    }
  }
  const bot = createBot(cfg, {
    WebSocketImpl: FakeWS, fetchImpl,
    log: m => logs.push(String(m)), errorLog: () => {},
    setTimeoutImpl: (fn, ms) => ({ fn, ms }),
    clearTimeoutImpl: () => {},
    setIntervalImpl: (fn, ms) => ({ fn, ms }),
    clearIntervalImpl: () => {},
    random: () => 0, exit: () => {}
  });
  bot.start();
  sockets[0].message({ op: 10, d: { heartbeat_interval: 41250 } });
  sockets[0].message({ op: 0, t: 'READY', s: 1, d: {
    session_id: 's1', resume_gateway_url: 'wss://gateway.discord.gg',
    user: { id: '623456789012345678', username: 'veranth' } } });
  sockets[0].message({ op: 0, t: 'GUILD_MEMBER_ADD', s: 2, d: {
    guild_id: GUILD, roles: [], pending: false,
    joined_at: new Date().toISOString(),
    user: { id: snowflake(900), username: 'routed-joiner',
      global_name: 'routed-joiner', avatar: 'abc', bot: false,
      public_flags: 64, discriminator: '0' } } });
  for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r));
  bot.stop();
  assert.equal(state.posts, 1);
  assert.ok(logs.some(l => l.includes('routed-joiner →')),
    logs.join('\n'));
});

test('audit3-10: degraded review card text never says Allow, label suppressed', async () => {
  const tracker = createJoinTracker({ locale: 'zh-TW',
    log: () => {},
    passRegistry: {
      evaluateJoin: () => ({
        status: 'verified', recommendation: 'allow',
        coordinatedCount: 1, proofExpired: false, degraded: true,
        reloadError: 'registry unreadable',
        cardTextZh: '攻略小幫手是授權 AI。\n建議：放行。最後由管理員決定。\n' +
          '建議動作（文字，管理員在 Discord 自行操作，bot 不會執行）：放行',
        cardTextEn: 'Recommendation: Allow. The admin makes the final call.\n' +
          'Suggested action (text only; an admin acts manually in Discord, the bot does nothing): Allow',
        memberLabelZh: '授權 AI，由一位社群成員負責',
        memberLabelEn: 'Authorized AI, accountable to a community member',
        ownerMemberId: null, retroactiveAlert: null
      }),
      commitProof: () => ({ ok: true })
    }
  });
  const cards = [];
  const assessment = await tracker.handle(
    member('helper-bot', 900, { bot: true }),
    async c => cards.push(c), NOW);
  assert.equal(assessment.recommendedAction, 'review');
  assert.equal(assessment.pass.recommendation, 'review');
  assert.doesNotMatch(assessment.pass.cardTextZh, /建議：放行/);
  assert.match(assessment.pass.cardTextZh, /建議：管理員審核/);
  assert.doesNotMatch(assessment.pass.cardTextEn, /Recommendation: Allow/);
  assert.match(assessment.pass.cardTextEn, /Recommendation: Admin review/);
  assert.equal(assessment.pass.memberLabelZh, 'AI（授權未證明）');
  assert.doesNotMatch(cardText(cards[0]), /建議標籤.*授權 AI，由一位/);
  assert.match(cards[0].embeds[0].title, /管理員親自看/);
  // Defensive render: even a hand-built degraded allow card floors.
  const direct = buildCard(
    member('helper-bot', 900, { bot: true }),
    { displayName: 'helper-bot', _meta: { isBot: true } },
    { recommendedAction: 'allow', trustScore: 90, automationRisk: 10,
      coordinationRisk: 0, confidence: 60, reasons: [],
      pass: { status: 'verified', recommendation: 'allow', degraded: true,
        cardTextZh: '建議：放行。', memberLabelZh: '授權 AI' } },
    NOW, null, 'zh-TW');
  assert.match(direct.embeds[0].title, /管理員親自看/);
  assert.doesNotMatch(cardText(direct), /建議：放行/);
});

test('audit3-10: birth-year tails and Winnie are not scam signals; real scam words stay', () => {
  for (const name of ['kevin1998', 'mei_ling2007', 'winnie98', 'winnie1998']) {
    const f = usernameFeatures(name);
    assert.equal(f.birthYearTail, true, name);
    assert.ok(f.patternRisk < 0.2, `${name} risk=${f.patternRisk}`);
  }
  assert.equal(usernameFeatures('winnie').hasWeakKeyword, false);
  assert.equal(usernameFeatures('winter').hasWeakKeyword, false);
  assert.equal(usernameFeatures('freedom').hasWeakKeyword, false);
  assert.equal(usernameFeatures('win_prize123').hasKeyword, true); // audit 2027: separator compound is strong
  assert.equal(usernameFeatures('free-gift99').hasKeyword, true);
  const scam = usernameFeatures('freegift1998');
  assert.equal(scam.hasKeyword, true);
  assert.equal(scam.birthYearTail, false);
  assert.ok(scam.patternRisk >= 0.7);
  assert.ok(usernameFeatures('user1998').patternRisk >= 0.35);
  assert.ok(usernameFeatures('abc1234').patternRisk >= 0.35);
  // Cohort digit-tail share ignores birth years (template still groups).
  const records = ['kevin1998', 'mei2007', 'sara1995', 'kenji2001']
    .map((username, i) => toJoinRecord(
      { member: member(username, 900), joinedAtMs: NOW + i * 1000 }, NOW));
  assert.equal(cohortStats(records, NOW + 4000).digitTailShare, 0);
});

test('audit3-10: birth-year trait survives the memory file round-trip', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-audit3-'));
  const store = createMemoryStore({ locale: 'zh-TW',
    filePath: join(dir, 'memory.json'), guildId: GUILD,
    log: null, errorLog: null
  });
  const m = member('kevin1998', 900);
  assert.equal(store.save([{
    id: m.user.id, joinedAtMs: NOW, cardState: 'posted', member: m
  }], NOW), true);
  const [restored] = store.load(NOW);
  assert.equal(restored.restoredTraits.name.birthYearTail, true);
});
