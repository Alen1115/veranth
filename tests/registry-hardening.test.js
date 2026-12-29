// v0.7.6 registry/bot regressions (Built with Muse).
// Items 1,2,3,6,7,9,10,14-partial: owner-swap trust resurrection,
// state self-overflow, per-join full re-read, observation binding,
// state merge completeness, revocation whitespace, persisted
// multi-owner coordination, 429 cooldown + overflow callback cap.
// No network, no real Discord.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, readFileSync, writeFileSync, statSync, utimesSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createPassOwner, createPassAgent, createPassChallenge
} from '../src/pass.js';
import {
  createBotPassRegistry, parsePassRegistry, passOwnerFingerprint,
  passStateFilePath, loadPassStateFile, savePassStateFile,
  emptyPassState, lookupFirstSeen, stampFirstSeen
} from '../bot/pass-registry.js';
import {
  createJoinTracker, postToAdminChannel, resetCardPostState,
  cardOverflowCallbackCount, cardOverflowPendingCount,
  MAX_OVERFLOW_CALLBACKS
} from '../bot/index.js';
import {
  checkAdminChannelPrivacy, resetChannelPrivacyCache, VIEW_CHANNEL
} from '../bot/channel-privacy.js';

const GUILD = '987654321098765432';
const CHANNEL = '223456789012345678';
const NOW = Date.now();
const DAY = 86400000;
let seq = 0;
const nextId = () => String(100000000000000000n + BigInt(++seq));
const tmp = () => mkdtempSync(join(tmpdir(), 'veranth-v076-'));

function makeEntry({
  agentId = nextId(), owner = createPassOwner(),
  agent = createPassAgent(), tier = 2, pack = 'community-helper',
  purpose = '公開回答攻略問題', name = '攻略小幫手',
  trust = false, passId
} = {}) {
  const pass = owner.issue({
    ...(passId ? { passId } : {}),
    agentId, agentDisplayName: name,
    agentPublicKey: agent.publicKeyText,
    purpose, tier,
    ownerRef: owner.ownerRefFor(GUILD),
    issuerType: tier === 1 ? 'self'
      : tier === 2 ? 'community-bound' : 'attested-identity',
    ...(tier === 3
      ? { displayName: '公開負責人', identityVerified: false } : {}),
    permissionPack: pack, communities: [GUILD],
    issuedAt: NOW - 10 * DAY, expiresAt: NOW + 20 * DAY,
    appealRoute: 'community-admin'
  });
  const proof = agent.present(pass, createPassChallenge({
    communityId: GUILD, action: 'public-reply', now: NOW
  }), { now: NOW });
  return {
    entry: {
      agentId, ownerPublicKey: owner.publicKeyText, pass, proof,
      ...(trust ? {
        cleanRecord: true,
        cleanRecordAt: new Date(NOW).toISOString(),
        ownerMemberId: '333333333333333333',
        communityApprovedOfficial: true
      } : {})
    },
    pass, owner, agent
  };
}
const issuedFor = entry => [{
  nonce: entry.proof.nonce, communityId: GUILD,
  action: 'public-reply', agentId: entry.agentId,
  issuedAtMs: Date.parse(entry.proof.challengeIssuedAt),
  expiresAtMs: Date.parse(entry.proof.challengeExpiresAt)
}];
const seededState = entries => ({
  version: 1, consumedNonces: [], recentJoins: [],
  firstSeen: entries.map(entry => ({
    agentId: entry.agentId,
    passId: entry.pass.payload.passId,
    ownerFingerprint: passOwnerFingerprint(entry.ownerPublicKey),
    firstSeenAtMs: NOW - 10 * DAY,
    communityId: GUILD,
    agentPublicKey: entry.pass.payload.agentPublicKey,
    permissionPack: entry.pass.payload.permissionPack,
    agentDisplayName: entry.pass.payload.agentDisplayName
  })),
  issuedChallenges: entries.flatMap(issuedFor)
});
const evaluate = (registry, agentId, now = NOW) => registry.evaluateJoin({
  agentId, guildId: GUILD, now, recentJoins: [], isBot: true
});
/** Fresh proof for an entry, recorded as community-issued in state. */
function refreshProof(file, made, now = NOW) {
  const challenge = createPassChallenge({
    communityId: GUILD, action: 'public-reply', now
  });
  made.entry.proof = made.agent.present(made.pass, challenge, { now });
  const state = loadPassStateFile(passStateFilePath(file));
  state.issuedChallenges.push(...issuedFor(made.entry));
  savePassStateFile(passStateFilePath(file), state, { now });
}
const writeRegistry = (file, entries, extra = {}) =>
  writeFileSync(file, JSON.stringify({ version: 1, entries, ...extra }));

// --- item 1: owner swap trust never resurrects ----------------------
test('v076-1: owner swap strips trust across unrelated edit + restart', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  const agentId = nextId();
  const agent = createPassAgent();
  const v1 = makeEntry({ agentId, agent, trust: true });
  writeRegistry(file, [v1.entry]);
  writeFileSync(passStateFilePath(file),
    JSON.stringify(seededState([v1.entry])));
  const registry = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  const before = evaluate(registry, agentId);
  assert.equal(before.recommendation, 'allow');
  assert.equal(before.ownerMemberId, '333333333333333333');

  // Swap owner (new pass/proof), trust fields carried over verbatim.
  const v2 = makeEntry({ agentId, agent, trust: true });
  refreshProof(file, v2, NOW + 1000);
  writeRegistry(file, [v2.entry]);
  const swapped = evaluate(registry, agentId, NOW + 1000);
  assert.equal(swapped.identityChanged, true);
  assert.notEqual(swapped.recommendation, 'allow');
  assert.equal(swapped.ownerMemberId, null);
  assert.equal(swapped.cleanRecordEffective, false);

  // Unrelated edit (preset line) must not resurrect the trust.
  refreshProof(file, v2, NOW + 2000);
  writeRegistry(file, [v2.entry], { preset: 'general' });
  const afterEdit = evaluate(registry, agentId, NOW + 2000);
  assert.equal(afterEdit.identityChanged, true);
  assert.notEqual(afterEdit.recommendation, 'allow');
  assert.equal(afterEdit.ownerMemberId, null);
  assert.equal(afterEdit.cleanRecordEffective, false);

  // Restart: still stripped.
  refreshProof(file, v2, NOW + 3000);
  const restarted = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  const afterRestart = evaluate(restarted, agentId, NOW + 3000);
  assert.equal(afterRestart.identityChanged, true);
  assert.equal(afterRestart.ownerMemberId, null);
  assert.notEqual(afterRestart.recommendation, 'allow');

  // Deliberate re-registration: remove trust, save, re-add.
  const bare = { ...v2.entry };
  delete bare.cleanRecord;
  delete bare.cleanRecordAt;
  delete bare.ownerMemberId;
  delete bare.communityApprovedOfficial;
  refreshProof(file, { ...v2, entry: bare }, NOW + 4000);
  v2.entry.proof = bare.proof;
  writeRegistry(file, [bare]);
  evaluate(restarted, agentId, NOW + 4000);
  refreshProof(file, v2, NOW + 5000);
  writeRegistry(file, [v2.entry]);
  const reregistered = evaluate(restarted, agentId, NOW + 5000);
  assert.equal(reregistered.ownerMemberId, '333333333333333333');
  assert.notEqual(reregistered.identityChanged, true);
});

test('v076-1: offline owner swap caught on restart via binding', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  const agentId = nextId();
  const agent = createPassAgent();
  const v1 = makeEntry({ agentId, agent, trust: true });
  writeRegistry(file, [v1.entry]);
  writeFileSync(passStateFilePath(file),
    JSON.stringify(seededState([v1.entry])));
  // Bot runs once (pins the binding), then stops.
  createBotPassRegistry({ filePath: file, log: () => {}, errorLog: () => {} });
  // Offline: registry edited to a new owner, trust carried over.
  const v2 = makeEntry({ agentId, agent, trust: true });
  refreshProof(file, v2, NOW + 1000);
  writeRegistry(file, [v2.entry]);
  const restarted = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  const result = evaluate(restarted, agentId, NOW + 1000);
  assert.equal(result.identityChanged, true);
  assert.equal(result.ownerMemberId, null);
  assert.equal(result.cleanRecordEffective, false);
  assert.notEqual(result.recommendation, 'allow');
});

// --- item 2: state writer never outgrows its own loader -------------
test('v076-2: maxed state saves compact, readable, nonces preserved', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json.state.json');
  const state = emptyPassState();
  for (let i = 0; i < 25000; i++) {
    state.consumedNonces.push({
      nonce: `n${String(i).padStart(42, '0')}`,
      expiresAtMs: NOW + 3600000
    });
  }
  const fingerprint = 'a'.repeat(64);
  for (let i = 0; i < 3000; i++) {
    state.firstSeen.push({
      agentId: String(100000000000000000n + BigInt(i)),
      passId: `pass-${i}`, ownerFingerprint: fingerprint,
      firstSeenAtMs: NOW - DAY, communityId: GUILD,
      agentPublicKey: 'k'.repeat(43),
      permissionPack: 'community-helper',
      agentDisplayName: '攻略小幫手', tier: 2,
      purposeHash: fingerprint
    });
  }
  for (let i = 0; i < 6000; i++) {
    state.recentJoins.push({
      agentId: String(100000000000000000n + BigInt(i)),
      ownerFingerprint: fingerprint, joinedAtMs: NOW - 60000,
      guildId: GUILD, verifiedProof: true
    });
    state.issuedChallenges.push({
      nonce: `c${String(i).padStart(42, '0')}`,
      communityId: GUILD, action: 'public-reply',
      agentId: String(100000000000000000n + BigInt(i)),
      issuedAtMs: NOW, expiresAtMs: NOW + 300000
    });
  }
  for (let i = 0; i < 1000; i++) {
    state.batchJoins.push({
      agentId: String(100000000000000000n + BigInt(i)),
      guildId: GUILD, joinedAtMs: NOW - 60000,
      isBot: true, passVerified: true
    });
  }
  savePassStateFile(file, state, { now: NOW });
  const size = statSync(file).size;
  assert.ok(size <= 4 * 1024 * 1024, `state file ${size} bytes`);
  const loaded = loadPassStateFile(file); // must read its own file back
  assert.equal(loaded.consumedNonces.length, 25000);
  assert.ok(loaded.firstSeen.length <= 5000);
});

// --- item 3: stamp cache + external edit still detected -------------
test('v076-3: unchanged files are cheap; same-size edit still reloads', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  const made = makeEntry({ trust: true });
  writeRegistry(file, [made.entry]);
  writeFileSync(passStateFilePath(file),
    JSON.stringify(seededState([made.entry])));
  const registry = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  const started = performance.now();
  for (let i = 0; i < 200; i++) {
    evaluate(registry, '999999999999999999', NOW + i);
  }
  const perJoin = (performance.now() - started) / 200;
  assert.ok(perJoin < 5, `unregistered join ${perJoin.toFixed(2)}ms`);

  // Same-size external edit with mtime forced back: ctime in the
  // stamp still catches it (hot reload is an existing feature).
  const before = statSync(file);
  const edited = {
    ...made.entry, ownerMemberId: '444444444444444444'
  };
  writeRegistry(file, [edited]);
  utimesSync(file, before.atime, before.mtime);
  refreshProof(file, { ...made, entry: edited }, NOW + 1000);
  made.entry.proof = edited.proof;
  writeRegistry(file, [edited]);
  utimesSync(file, before.atime, before.mtime);
  const result = evaluate(registry, made.entry.agentId, NOW + 1000);
  assert.equal(result.ownerMemberId, '444444444444444444');
});

// --- item 6: observation bound to tier/purpose/pack -----------------
test('v076-6: tier/purpose/pack change resets observation', () => {
  const state = emptyPassState();
  const base = {
    agentId: nextId(), passId: 'pass-1',
    ownerFingerprint: 'b'.repeat(64), communityId: GUILD,
    agentPublicKey: 'k'.repeat(43), permissionPack: 'public-qa',
    agentDisplayName: '攻略小幫手', tier: 2, purpose: '公開回答問題'
  };
  assert.equal(stampFirstSeen(state, {
    ...base, now: NOW - 10 * DAY, verifiedProof: true
  }), true);
  assert.equal(lookupFirstSeen(state, base), NOW - 10 * DAY);
  assert.equal(lookupFirstSeen(state, { ...base, tier: 3 }), null);
  assert.equal(
    lookupFirstSeen(state, { ...base, purpose: '發布官方公告' }), null);
  // Pack upgrade aged while not held: old sighting does not count.
  assert.equal(lookupFirstSeen(state,
    { ...base, permissionPack: 'official-announcements' }), null);
});

test('v076-6: offline tier-3 upgrade does not inherit observation', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  const agentId = nextId();
  const owner = createPassOwner();
  const agent = createPassAgent();
  const v1 = makeEntry({ agentId, owner, agent, tier: 2 });
  writeRegistry(file, [v1.entry]);
  writeFileSync(passStateFilePath(file),
    JSON.stringify(seededState([v1.entry])));
  createBotPassRegistry({ filePath: file, log: () => {}, errorLog: () => {} });
  const v2 = makeEntry({
    agentId, owner, agent, tier: 3, purpose: '發布官方公告'
  });
  refreshProof(file, v2, NOW + 1000);
  writeRegistry(file, [v2.entry]);
  const restarted = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  const result = evaluate(restarted, agentId, NOW + 1000);
  assert.equal(result.identityChanged, true);
  assert.notEqual(result.recommendation, 'allow');
  assert.ok(result.firstSeenAt >= NOW);
});

// --- item 7: merge keeps every field --------------------------------
test('v076-7: stale CLI save cannot erase joins/observation/batch', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json.state.json');
  const fingerprint = 'c'.repeat(64);
  const botState = emptyPassState();
  botState.recentJoins.push({
    agentId: nextId(), ownerFingerprint: fingerprint,
    joinedAtMs: NOW - 60000, guildId: GUILD, verifiedProof: true
  });
  botState.firstSeen.push({
    agentId: nextId(), passId: 'pass-1',
    ownerFingerprint: fingerprint, firstSeenAtMs: NOW - 10 * DAY,
    communityId: GUILD
  });
  botState.batchJoins.push({
    agentId: nextId(), guildId: GUILD, joinedAtMs: NOW - 60000,
    isBot: true, passVerified: true
  });
  botState.identityBindings.push({
    agentId: nextId(), ownerFingerprint: fingerprint,
    updatedAtMs: NOW, strippedTrustHash: fingerprint
  });
  savePassStateFile(file, botState, { now: NOW });

  // CLI loaded earlier (stale snapshot), only adds a challenge.
  const stale = emptyPassState();
  stale.issuedChallenges.push({
    nonce: 'd'.repeat(43), communityId: GUILD,
    action: 'public-reply', issuedAtMs: NOW, expiresAtMs: NOW + 300000
  });
  savePassStateFile(file, stale, { now: NOW });
  const loaded = loadPassStateFile(file);
  assert.equal(loaded.recentJoins.length, 1);
  assert.equal(loaded.firstSeen.length, 1);
  assert.equal(loaded.batchJoins.length, 1);
  assert.equal(loaded.identityBindings.length, 1);
  assert.equal(loaded.identityBindings[0].strippedTrustHash, fingerprint);
  assert.equal(loaded.issuedChallenges.length, 1);
});

// --- item 9: revocation whitespace ----------------------------------
test('v076-9: revocation pasted with extra spaces still revokes', () => {
  const made = makeEntry();
  const passId = made.pass.payload.passId;
  const parsed = parsePassRegistry({
    version: 1, entries: [made.entry],
    revocations: [`  ${passId}  `]
  });
  assert.ok(parsed.revocationWarnings >= 1);
  const registry = createBotPassRegistry({
    data: {
      version: 1, entries: [made.entry],
      revocations: [{ passId: ` ${passId} ` }]
    },
    stateData: seededState([made.entry]),
    log: () => {}, errorLog: () => {}
  });
  const result = evaluate(registry, made.entry.agentId);
  assert.equal(result.status, 'revoked');
  assert.notEqual(result.recommendation, 'allow');
  // Internal double-space paste artifact also records the
  // single-space spelling.
  const spaced = parsePassRegistry({
    version: 1, entries: [made.entry],
    revocations: ['my  pass 1']
  });
  assert.ok(spaced.revocations.includes('my pass 1'));
});

// --- item 10: multi-owner coordination survives restart -------------
test('v076-10: verified multi-owner batch remembered after restart', async () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  const made = [makeEntry(), makeEntry(), makeEntry()];
  const entries = made.map(m => m.entry);
  writeRegistry(file, entries);
  writeFileSync(passStateFilePath(file),
    JSON.stringify(seededState(entries)));
  const memberFor = id => ({
    guild_id: GUILD, joined_at: new Date(NOW).toISOString(),
    roles: [], pending: false,
    user: {
      id, username: 'helper-bot', global_name: 'helper-bot',
      avatar: 'abc', bot: true, public_flags: 64,
      discriminator: '0'
    }
  });
  const tracker1 = createJoinTracker({
    log: () => {},
    passRegistry: createBotPassRegistry(
      { filePath: file, log: () => {}, errorLog: () => {} })
  });
  await tracker1.handle(memberFor(entries[0].agentId), async () => {}, NOW);
  await tracker1.handle(
    memberFor(entries[1].agentId), async () => {}, NOW + 1000);
  // Restart: fresh tracker + fresh registry handle, same files.
  const tracker2 = createJoinTracker({
    log: () => {},
    passRegistry: createBotPassRegistry(
      { filePath: file, log: () => {}, errorLog: () => {} })
  });
  const third = await tracker2.handle(
    memberFor(entries[2].agentId), async () => {}, NOW + 2000);
  assert.equal(third.recommendedAction, 'review');
  assert.ok(third.reasons.some(r => r.code === 'batch-coordination'));
});

// --- item 14 partial: 429 cooldown + overflow callback cap ----------
test('v076-14: privacy 429 cools down instead of 3 GETs per card', async () => {
  resetChannelPrivacyCache();
  let nowMs = NOW;
  let fetches = 0;
  let limited = true;
  const respond = body => ({
    ok: true, status: 200, headers: { get: () => null },
    json: async () => body
  });
  const fetchImpl = async url => {
    fetches++;
    if (limited) {
      return {
        ok: false, status: 429,
        headers: { get: h => (h === 'retry-after' ? '30' : null) },
        json: async () => ({ retry_after: 30 })
      };
    }
    if (url.includes('/channels/')) {
      return respond({
        id: CHANNEL, guild_id: GUILD, name: 'veranth-建議', type: 0,
        permission_overwrites: [
          { id: GUILD, type: 0, allow: '0', deny: String(VIEW_CHANNEL) }]
      });
    }
    if (url.endsWith('/roles')) {
      return respond([{ id: GUILD, name: '@everyone', permissions: '0' }]);
    }
    return respond({ id: GUILD, name: '我的伺服器' });
  };
  const cfg = { token: 'x'.repeat(60), channelId: CHANNEL, guildId: GUILD };
  const deps = {
    fetchImpl, now: () => nowMs, forcePrivacyCheck: true,
    privacyCacheTtlMs: 0
  };
  const first = await checkAdminChannelPrivacy(cfg, deps);
  assert.equal(first.ok, false);
  assert.equal(first.reason, 'rate-limited');
  assert.equal(fetches, 3);
  const second = await checkAdminChannelPrivacy(cfg, deps);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'rate-limited');
  assert.ok(second.retryAfterMs > 0);
  assert.equal(fetches, 3); // cooldown: no new GETs
  nowMs += 31000;
  limited = false;
  const third = await checkAdminChannelPrivacy(cfg, deps);
  assert.equal(third.ok, true);
  resetChannelPrivacyCache();
});

test('v076-14: overflow callbacks capped, summaries still commit all', async () => {
  resetCardPostState();
  resetChannelPrivacyCache();
  let release;
  const gate = new Promise(r => { release = r; });
  const respond = body => ({
    ok: true, status: 200, headers: { get: () => null },
    json: async () => body,
    clone() { return { json: async () => body }; }
  });
  const fetchImpl = async (url, opts = {}) => {
    if ((opts.method ?? 'GET') === 'POST') {
      await gate;
      return respond({ id: '1' });
    }
    if (url.includes('/channels/')) {
      return respond({
        id: CHANNEL, guild_id: GUILD, name: 'veranth-建議', type: 0,
        permission_overwrites: [
          { id: GUILD, type: 0, allow: '0', deny: String(VIEW_CHANNEL) }]
      });
    }
    if (url.endsWith('/roles')) {
      return respond([{ id: GUILD, name: '@everyone', permissions: '0' }]);
    }
    return respond({ id: GUILD, name: '我的伺服器' });
  };
  const cfg = { token: 'x'.repeat(60), channelId: CHANNEL, guildId: GUILD };
  const deps = {
    fetchImpl, errorLog: () => {}, sleep: async () => {}, maxQueue: 1
  };
  const first = postToAdminChannel(cfg, { embeds: [{ title: 'c0' }] }, deps);
  let posted = 0;
  let failed = 0;
  const total = MAX_OVERFLOW_CALLBACKS + 50;
  for (let i = 0; i < total; i++) {
    const card = { embeds: [{ title: `card-${i}` }] };
    Object.defineProperties(card, {
      __veranthOnPosted: { value: () => { posted++; } },
      __veranthOnFailed: { value: () => { failed++; } }
    });
    const result = await postToAdminChannel(cfg, card, deps);
    assert.equal(result.aggregated, true);
    assert.ok(cardOverflowCallbackCount() <= MAX_OVERFLOW_CALLBACKS,
      `callbacks ${cardOverflowCallbackCount()}`);
  }
  assert.equal(cardOverflowPendingCount(), 50);
  release();
  assert.equal((await first).ok, true);
  for (let i = 0; i < 200 && posted < total; i++) {
    await new Promise(r => setImmediate(r));
  }
  assert.equal(posted, total); // nothing silently dropped
  assert.equal(failed, 0);
  resetCardPostState();
  resetChannelPrivacyCache();
});

test('v076-14: POST 429 breaker aggregates next card, no new POST', async () => {
  resetCardPostState();
  resetChannelPrivacyCache();
  let posts = 0;
  const respond = body => ({
    ok: true, status: 200, headers: { get: () => null },
    json: async () => body,
    clone() { return { json: async () => body }; }
  });
  const fetchImpl = async (url, opts = {}) => {
    if ((opts.method ?? 'GET') === 'POST') {
      posts++;
      return {
        ok: false, status: 429,
        headers: { get: h => (h === 'retry-after' ? '30' : null) },
        json: async () => ({ retry_after: 30 }),
        clone() { return { json: async () => ({ retry_after: 30 }) }; }
      };
    }
    if (url.includes('/channels/')) {
      return respond({
        id: CHANNEL, guild_id: GUILD, name: 'veranth-建議', type: 0,
        permission_overwrites: [
          { id: GUILD, type: 0, allow: '0', deny: String(VIEW_CHANNEL) }]
      });
    }
    if (url.endsWith('/roles')) {
      return respond([{ id: GUILD, name: '@everyone', permissions: '0' }]);
    }
    return respond({ id: GUILD, name: '我的伺服器' });
  };
  const cfg = { token: 'x'.repeat(60), channelId: CHANNEL, guildId: GUILD };
  const deps = {
    fetchImpl, errorLog: () => {}, sleep: async () => {}, maxRetries: 0
  };
  const first = await postToAdminChannel(
    cfg, { embeds: [{ title: 'c1' }] }, deps);
  assert.equal(first.ok, false);
  assert.equal(first.status, 429);
  assert.equal(posts, 1);
  const second = await postToAdminChannel(
    cfg, { embeds: [{ title: 'c2' }] }, deps);
  assert.equal(second.aggregated, true); // summarized, not lost
  assert.equal(posts, 1); // cooldown: no new POST hammering
  resetCardPostState();
  resetChannelPrivacyCache();
});

test('v076-2: consumed nonces alone over budget fail closed, no write', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json.state.json');
  const state = emptyPassState();
  for (let i = 0; i < 40000; i++) {
    state.consumedNonces.push({
      nonce: `n${String(i).padStart(127, '0')}`,
      expiresAtMs: NOW + 3600000
    });
  }
  assert.throws(() => savePassStateFile(file, state, { now: NOW }),
    /狀態檔太大|too large/);
  assert.throws(() => readFileSync(file, 'utf8'), /ENOENT/);
});
