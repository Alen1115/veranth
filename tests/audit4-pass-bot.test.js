// Fourth-audit pass/bot regressions (written by Muse).
// Items 1-14: proof reservation, observation reset on identity
// change, official-name normalization, honest tier-2 labels,
// fail-closed verify defaults, aggregated-card proof commit,
// self-minted coordination pollution, duplicate JSON keys,
// privacy cache race, renew passId reuse, garbage attestation,
// CLI warnings, state merge-on-save, and card/PII/key hygiene.
// No network, no real Discord.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync, readFileSync, writeFileSync, existsSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import {
  createPassOwner, createPassAgent, createPassAttester,
  createPassChallenge, verifyPassPresentation, formatPassAdminCard,
  formatPassMemberLabel, isOfficialImpersonationName, issuePass,
  derivePairwiseOwnerRef
} from '../src/pass.js';
import { isOfficialImpersonationName as cardOfficialName }
  from '../bot/card.js';
import {
  createBotPassRegistry, parsePassRegistry, passOwnerFingerprint,
  passStateFilePath, loadPassStateFile, savePassStateFile,
  emptyPassState, lookupFirstSeen, stampFirstSeen, duplicateJsonKey
} from '../bot/pass-registry.js';
import {
  createJoinTracker, postToAdminChannel, resetCardPostState
} from '../bot/index.js';
import {
  resetChannelPrivacyCache, VIEW_CHANNEL, POSTING_PRIVACY_CACHE_TTL_MS
} from '../bot/channel-privacy.js';

const GUILD = '987654321098765432';
const CHANNEL = '223456789012345678';
const NOW = Date.now();
const DAY = 86400000;
let seq = 0;
const nextId = () => String(100000000000000000n + BigInt(++seq));
const tmp = () => mkdtempSync(join(tmpdir(), 'veranth-audit4-'));

function makeEntry({
  agentId = nextId(), owner = createPassOwner(), agent = createPassAgent(),
  tier = 2, pack = 'community-helper', name = '攻略小幫手',
  issuedDaysAgo = 10, withProof = true, cleanRecord = true,
  ownerMemberId, displayName, identityVerified = false,
  attestation, passId
} = {}) {
  const pass = owner.issue({
    ...(passId ? { passId } : {}),
    agentId, agentDisplayName: name,
    agentPublicKey: agent.publicKeyText,
    purpose: '公開回答攻略問題', tier,
    ownerRef: owner.ownerRefFor(GUILD),
    issuerType: tier === 1 ? 'self'
      : tier === 2 ? 'community-bound' : 'attested-identity',
    ...(tier === 3 ? {
      displayName: displayName ?? '公開負責人', identityVerified,
      ...(attestation ?? {})
    } : {}),
    permissionPack: pack, communities: [GUILD],
    issuedAt: NOW - issuedDaysAgo * DAY,
    expiresAt: NOW + 20 * DAY, appealRoute: 'community-admin'
  });
  const proof = withProof
    ? agent.present(pass, createPassChallenge({
      communityId: GUILD, action: 'public-reply', now: NOW
    }), { now: NOW })
    : undefined;
  return {
    entry: {
      agentId, ownerPublicKey: owner.publicKeyText, pass,
      ...(proof ? { proof } : {}),
      ...(cleanRecord
        ? { cleanRecord: true, cleanRecordAt: new Date(NOW).toISOString() }
        : {}),
      ...(ownerMemberId ? { ownerMemberId } : {})
    },
    pass, owner, agent
  };
}
const issuedFor = entry => entry.proof ? [{
  nonce: entry.proof.nonce, communityId: entry.proof.communityId,
  action: entry.proof.action, agentId: entry.agentId,
  issuedAtMs: Date.parse(entry.proof.challengeIssuedAt),
  expiresAtMs: Date.parse(entry.proof.challengeExpiresAt)
}] : [];
const seededState = (entries, { daysAgo = 10, issued = true } = {}) => ({
  version: 1, consumedNonces: [], recentJoins: [],
  firstSeen: entries.map(entry => ({
    agentId: entry.agentId,
    passId: entry.pass.payload.passId,
    ownerFingerprint: passOwnerFingerprint(entry.ownerPublicKey),
    firstSeenAtMs: NOW - daysAgo * DAY,
    communityId: GUILD,
    agentPublicKey: entry.pass.payload.agentPublicKey,
    permissionPack: entry.pass.payload.permissionPack,
    agentDisplayName: entry.pass.payload.agentDisplayName,
    ...(entry.pass.payload.accountability.displayName
      ? { displayName: entry.pass.payload.accountability.displayName }
      : {})
  })),
  issuedChallenges: issued ? entries.flatMap(issuedFor) : []
});
const registryOf = (entries, stateOpts) => createBotPassRegistry({
  data: { version: 1, entries },
  stateData: seededState(entries, stateOpts),
  log: () => {}, errorLog: () => {}
});
const evaluate = (registry, agentId, now = NOW) => registry.evaluateJoin({
  agentId, guildId: GUILD, now, recentJoins: [], isBot: true
});
const memberFor = (id, username = 'helper-bot') => ({
  guild_id: GUILD, joined_at: new Date(NOW).toISOString(), roles: [],
  pending: false,
  user: {
    id, username, global_name: username, avatar: 'abc',
    bot: true, public_flags: 64, discriminator: '0'
  }
});

// --- item 1: one proof, one allow card -----------------------------
test('audit4-1: evaluate reserves nonce; second evaluate cannot allow', () => {
  const { entry } = makeEntry();
  const registry = registryOf([entry]);
  const first = evaluate(registry, entry.agentId);
  assert.equal(first.status, 'verified');
  assert.equal(first.recommendation, 'allow');
  const second = evaluate(registry, entry.agentId, NOW + 1000);
  assert.notEqual(second.status, 'verified');
  assert.notEqual(second.recommendation, 'allow');
  // Release (card post failed) makes the proof usable again.
  assert.deepEqual(registry.releaseProof(first, NOW + 2000), { ok: true });
  const retry = evaluate(registry, entry.agentId, NOW + 3000);
  assert.equal(retry.status, 'verified');
  assert.equal(retry.recommendation, 'allow');
  // Commit keeps it consumed; a second commit fails.
  assert.deepEqual(registry.commitProof(retry, NOW + 4000), { ok: true });
  assert.equal(registry.commitProof(retry, NOW + 5000).ok, false);
  // A committed proof cannot be un-burned by release.
  assert.equal(registry.releaseProof(retry, NOW + 6000).ok, false);
  const replay = evaluate(registry, entry.agentId, NOW + 7000);
  assert.notEqual(replay.status, 'verified');
});

test('audit4-1: reservation is visible across instances via state file', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  const { entry } = makeEntry();
  writeFileSync(file, JSON.stringify({ version: 1, entries: [entry] }));
  writeFileSync(passStateFilePath(file),
    JSON.stringify(seededState([entry])));
  const a = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  const b = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  const first = evaluate(a, entry.agentId);
  assert.equal(first.recommendation, 'allow');
  const second = evaluate(b, entry.agentId, NOW + 1000);
  assert.notEqual(second.status, 'verified');
  assert.notEqual(second.recommendation, 'allow');
  assert.deepEqual(a.releaseProof(first, NOW + 2000), { ok: true });
  const retry = evaluate(b, entry.agentId, NOW + 3000);
  assert.equal(retry.recommendation, 'allow');
  assert.deepEqual(b.commitProof(retry, NOW + 4000), { ok: true });
});

test('audit4-1: failed card post releases the reservation', async () => {
  const { entry } = makeEntry();
  const tracker = createJoinTracker({
    log: () => {}, passRegistry: registryOf([entry])
  });
  const failed = await tracker.handle(
    memberFor(entry.agentId), async () => ({ ok: false }), NOW);
  assert.equal(failed.pass.recommendation, 'allow');
  const cards = [];
  const retry = await tracker.handle(
    memberFor(entry.agentId), async c => cards.push(c), NOW + 1000);
  assert.equal(retry.pass.status, 'verified');
  assert.equal(retry.pass.recommendation, 'allow');
  assert.equal(cards.length, 1);
});

// --- item 2: identity change resets observation --------------------
test('audit4-2: lookupFirstSeen refuses pack/name mismatch', () => {
  const { entry } = makeEntry();
  const state = seededState([entry]);
  const base = {
    agentId: entry.agentId, passId: entry.pass.payload.passId,
    ownerFingerprint: passOwnerFingerprint(entry.ownerPublicKey),
    communityId: GUILD,
    agentPublicKey: entry.pass.payload.agentPublicKey,
    permissionPack: 'community-helper', agentDisplayName: '攻略小幫手'
  };
  assert.equal(lookupFirstSeen(state, base), NOW - 10 * DAY);
  assert.equal(lookupFirstSeen(state,
    { ...base, permissionPack: 'official-announcements' }), null);
  assert.equal(lookupFirstSeen(state,
    { ...base, agentDisplayName: '改名小幫手' }), null);
});

test('audit4-2: registry reload pack change resets observation', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  const owner = createPassOwner();
  const agent = createPassAgent();
  const agentId = nextId();
  const v1 = makeEntry({
    agentId, owner, agent, pack: 'public-qa', cleanRecord: false
  });
  writeFileSync(file, JSON.stringify({ version: 1, entries: [v1.entry] }));
  writeFileSync(passStateFilePath(file),
    JSON.stringify(seededState([v1.entry])));
  const registry = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  // Same owner/agent, wider pack, no approval/clean/contact to strip:
  // observation must still reset.
  const v2 = makeEntry({
    agentId, owner, agent, pack: 'community-helper', cleanRecord: false
  });
  const state = seededState([v1.entry]);
  state.issuedChallenges = issuedFor(v2.entry);
  writeFileSync(passStateFilePath(file), JSON.stringify(state));
  writeFileSync(file, JSON.stringify({ version: 1, entries: [v2.entry] }));
  const result = evaluate(registry, agentId);
  assert.equal(result.status, 'verified');
  assert.notEqual(result.recommendation, 'allow');
  assert.ok(result.firstSeenAt >= NOW - 1000,
    `firstSeen reset, got ${result.firstSeenAt}`);
  const saved = loadPassStateFile(passStateFilePath(file));
  const record = saved.firstSeen.find(f => f.agentId === agentId);
  assert.ok(!record || record.firstSeenAtMs >= NOW - 1000);
});

// --- item 3: official-name normalization ---------------------------
test('audit4-3: official-name checker, core and card agree', () => {
  const flagged = [
    'xAdminx', 'myadminbot', 'thesystembot', 'off1cial',
    '系统管理员助手', '公式サポート', 'Official Support (unofficial)',
    '官方客服（非官方）', 'Discord System', 'helperadmin',
    'badmintonadmin', 'systematicadmin', '0fficial', 'sy5tem',
    '公式アカウント', '運営チーム', '管理人小幫手'
  ];
  const spared = [
    'unofficial helper', '非官方小幫手', 'badminton_fan', 'systematic',
    '非官方粉絲站', 'unofficial fan', 'mei_ling', '攻略小幫手',
    '非公式ヘルパー'
  ];
  for (const name of flagged) {
    assert.equal(isOfficialImpersonationName(name), true, name);
    assert.equal(cardOfficialName(name), true, `card: ${name}`);
  }
  for (const name of spared) {
    assert.equal(isOfficialImpersonationName(name), false, name);
    assert.equal(cardOfficialName(name), false, `card: ${name}`);
  }
  // Explicit disclaimer names can be issued; official claim plus
  // disclaimer cannot.
  assert.ok(makeEntry({ name: '非官方小幫手' }).pass);
  assert.ok(makeEntry({ name: 'unofficial helper' }).pass);
  assert.throws(() => makeEntry({ name: '官方客服（非官方）' }),
    /must not contain/);
  assert.throws(() => makeEntry({ name: 'xAdminx' }), /must not contain/);
});

// --- item 4: honest tier-2 labels ----------------------------------
test('audit4-4: tier-2 label never claims a verified member', () => {
  const { entry } = makeEntry();
  const result = evaluate(registryOf([entry]), entry.agentId);
  assert.match(result.memberLabelZh, /主人成員帳號未登記、未驗證本人/);
  assert.match(result.memberLabelEn, /not recorded or verified/);
  assert.doesNotMatch(result.memberLabelZh, /由一位社群成員負責/);
  assert.doesNotMatch(result.cardTextZh, /由一位社群成員負責/);

  const ownerMemberId = '333333333333333333';
  const withOwner = makeEntry({ ownerMemberId });
  const result2 = evaluate(
    registryOf([withOwner.entry]), withOwner.entry.agentId);
  assert.match(result2.memberLabelZh, /管理員登記（未驗證本人）/);
  assert.match(result2.memberLabelEn, /not verified as the owner/);
  assert.match(result2.cardTextZh, /管理員登記、未驗證本人/);
  assert.match(result2.cardTextZh, /不要直接認定是他/);
  assert.match(result2.cardTextEn, /not verified as the owner/);
  // Core formatter agrees with and without a recorded owner.
  assert.match(formatPassMemberLabel(result2.verification, 'zh-TW',
    { ownerMemberId }), /管理員登記（未驗證本人）/);
  assert.match(formatPassMemberLabel(result2.verification, 'en'),
    /not recorded or verified/);
});

// --- item 5: fail-closed verify defaults ---------------------------
test('audit4-5: omitted revocations/issuedNonces never verifies', () => {
  const { entry, owner, agent, pass } = makeEntry();
  const challenge = createPassChallenge({
    communityId: GUILD, action: 'public-reply', now: NOW
  });
  const proof = agent.present(pass, challenge, { now: NOW });
  const base = {
    expectedAgentId: entry.agentId, communityId: GUILD,
    action: 'public-reply', now: NOW,
    ownerPublicKey: owner.publicKey, consumedNonces: new Set(),
    firstSeenAt: NOW - 10 * DAY
  };
  const fresh = () => ({ ...base, consumedNonces: new Set() });
  const noRevocations = verifyPassPresentation(pass, proof, {
    ...fresh(), issuedNonces: [{ nonce: challenge.nonce, communityId: GUILD, action: 'public-reply', agentId: entry.agentId, issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt }]
  });
  assert.equal(noRevocations.status, 'invalid');
  assert.ok(noRevocations.reasons.some(
    r => r.code === 'pass-revocations-missing'));
  const noIssued = verifyPassPresentation(pass, proof, {
    ...fresh(), revocations: []
  });
  assert.equal(noIssued.status, 'invalid');
  assert.ok(noIssued.reasons.some(
    r => r.code === 'pass-issued-nonces-missing'));
  const neither = verifyPassPresentation(pass, proof, { ...fresh() });
  assert.equal(neither.status, 'invalid');
  const ok = verifyPassPresentation(pass, proof, {
    ...fresh(), revocations: [], issuedNonces: [{ nonce: challenge.nonce, communityId: GUILD, action: 'public-reply', agentId: entry.agentId, issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt }]
  });
  assert.equal(ok.status, 'verified');
  const unsafe = verifyPassPresentation(pass, proof, {
    ...fresh(), revocations: [], allowSelfMintedUnsafe: true
  });
  assert.equal(unsafe.status, 'verified');
  const selfMinted = verifyPassPresentation(pass, proof, {
    ...fresh(), revocations: [], issuedNonces: new Set()
  });
  assert.equal(selfMinted.status, 'invalid');
  assert.ok(selfMinted.reasons.some(
    r => r.code === 'pass-challenge-not-issued'));
});

// --- item 6: aggregated card does not burn proof early -------------
test('audit4-6: aggregated post commits only when summary posts', async () => {
  const { entry } = makeEntry();
  const registry = registryOf([entry]);
  const tracker = createJoinTracker({ log: () => {}, passRegistry: registry });
  let summaryCard = null;
  const result = await tracker.handle(memberFor(entry.agentId),
    async card => { summaryCard = card; return { aggregated: true }; }, NOW);
  assert.equal(result.pass.recommendation, 'allow');
  // Not committed yet: the nonce is reserved, so a second evaluate
  // cannot allow, and release still works (proof not burned).
  const during = evaluate(registry, entry.agentId, NOW + 1000);
  assert.notEqual(during.recommendation, 'allow');
  assert.equal(typeof summaryCard.__veranthOnPosted, 'function');
  summaryCard.__veranthOnPosted();
  // Now committed: release refuses, replay refuses.
  const after = evaluate(registry, entry.agentId, NOW + 2000);
  assert.notEqual(after.status, 'verified');
});

test('audit4-6: overflow queue carries callbacks to the summary', async () => {
  resetCardPostState();
  resetChannelPrivacyCache();
  let release;
  const gate = new Promise(r => { release = r; });
  let posts = 0;
  const fetchImpl = async (url, opts = {}) => {
    const respond = body => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => body, clone() { return { json: async () => body }; },
      text: async () => JSON.stringify(body)
    });
    if ((opts.method ?? 'GET') === 'POST') {
      posts++;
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
  const deps = { fetchImpl, errorLog: () => {}, sleep: async () => {},
    maxQueue: 2 };
  let posted = 0;
  let failed = 0;
  const aggregatedCard = { embeds: [{ title: 'card-2' }] };
  Object.defineProperties(aggregatedCard, {
    __veranthOnPosted: { value: () => { posted++; } },
    __veranthOnFailed: { value: () => { failed++; } }
  });
  const p1 = postToAdminChannel(cfg, { embeds: [{ title: 'card-1' }] }, deps);
  const p2 = postToAdminChannel(cfg, { embeds: [{ title: 'card-1b' }] }, deps);
  const overflow = await postToAdminChannel(cfg, aggregatedCard, deps);
  assert.equal(overflow.aggregated, true);
  assert.equal(posted, 0); // summary has not posted yet
  release();
  assert.equal((await p1).ok, true);
  assert.equal((await p2).ok, true);
  for (let i = 0; i < 100 && posted === 0; i++) {
    await new Promise(r => setImmediate(r));
  }
  assert.equal(posted, 1); // committed when the summary posted
  assert.equal(failed, 0);
  assert.ok(posts >= 2);
});

// --- item 7: self-minted proof does not pollute coordination -------
test('audit4-7: self-minted proofs never count as pass-verified', async () => {
  const made = [makeEntry(), makeEntry(), makeEntry()];
  const entries = made.map(m => m.entry);
  const tracker = createJoinTracker({
    log: () => {},
    passRegistry: createBotPassRegistry({
      data: { version: 1, entries },
      stateData: seededState(entries, { issued: false }),
      log: () => {}, errorLog: () => {}
    })
  });
  let last = null;
  for (let i = 0; i < entries.length; i++) {
    last = await tracker.handle(
      memberFor(entries[i].agentId, `helper-${i}`),
      async () => {}, NOW + i * 1000);
    assert.notEqual(last.pass.proofVerified, true);
    assert.notEqual(last.pass.recommendation, 'allow');
  }
  assert.equal(last.batchCoordination?.passVerifiedCount ?? 0, 0);
});

// --- item 8: duplicate JSON keys -----------------------------------
test('audit4-8: duplicate JSON keys rejected in registry and state', () => {
  assert.equal(duplicateJsonKey('{"a":1,"a":2}'), 'a');
  assert.equal(duplicateJsonKey('{"a":1,"\\u0061":2}'), 'a');
  assert.equal(duplicateJsonKey('{"a":{"b":1,"b":2}}'), 'b');
  assert.equal(duplicateJsonKey('{"a":1,"b":2}'), null);
  assert.throws(() => parsePassRegistry(
    { version: 1, entries: [] },
    { rawText: '{"version":1,"version":1,"entries":[]}' }),
  /duplicate|重複/i);
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  writeFileSync(file, '{"version":1,"entries":[],"entries":[]}');
  assert.throws(() => createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} }),
  /duplicate|重複/i);
  const stateFile = join(dir, 'state.json');
  writeFileSync(stateFile,
    '{"version":1,"consumedNonces":[],"consumedNonces":[]}');
  assert.throws(() => loadPassStateFile(stateFile), /duplicate|重複/i);
});

// --- item 9: privacy check forced fresh on posting path ------------
test('audit4-9: posting re-checks privacy with zero cache TTL', async () => {
  assert.equal(POSTING_PRIVACY_CACHE_TTL_MS, 0);
  resetCardPostState();
  resetChannelPrivacyCache();
  let isPrivate = true;
  let channelFetches = 0;
  let posts = 0;
  const fetchImpl = async (url, opts = {}) => {
    const respond = body => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => body, clone() { return { json: async () => body }; },
      text: async () => JSON.stringify(body)
    });
    if ((opts.method ?? 'GET') === 'POST') {
      posts++;
      return respond({ id: '1' });
    }
    if (url.includes('/channels/')) {
      channelFetches++;
      return respond({
        id: CHANNEL, guild_id: GUILD, name: 'veranth-建議', type: 0,
        permission_overwrites: isPrivate
          ? [{ id: GUILD, type: 0, allow: '0',
              deny: String(VIEW_CHANNEL) }]
          : []
      });
    }
    if (url.endsWith('/roles')) {
      return respond([{ id: GUILD, name: '@everyone', permissions: '0' }]);
    }
    return respond({ id: GUILD, name: '我的伺服器' });
  };
  const cfg = { token: 'x'.repeat(60), channelId: CHANNEL, guildId: GUILD };
  const deps = { fetchImpl, errorLog: () => {}, sleep: async () => {},
    privacyCacheTtlMs: 60000 };
  const first = await postToAdminChannel(
    cfg, { embeds: [{ title: 't1' }] }, deps);
  assert.equal(first.ok, true);
  isPrivate = false; // channel turns public immediately after
  const second = await postToAdminChannel(
    cfg, { embeds: [{ title: 't2' }] }, deps);
  assert.equal(second.ok, false);
  assert.equal(second.blocked, true);
  assert.equal(posts, 1);
  assert.ok(channelFetches >= 2, 'fresh fetch on second post');
});

// --- item 10: renew must not reuse passId --------------------------
test('audit4-10: renewPass refuses the old passId', () => {
  const { owner, pass } = makeEntry({ passId: 'pass-old-1' });
  assert.throws(
    () => owner.renew(pass, { revocations: [], passId: 'pass-old-1' }),
    /fresh id/);
  const renewed = owner.renew(pass,
    { revocations: [], passId: 'pass-new-1' });
  assert.equal(renewed.payload.passId, 'pass-new-1');
});

// --- item 11: garbage attestation cannot mint official name --------
test('audit4-11: official tier-3 requires verified attestation', () => {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const attester = createPassAttester();
  const agentId = nextId();
  const garbage = {
    attestationRef: 'fake-1', attestationSignature: 'A'.repeat(86),
    attestationIssuedAt: new Date(NOW - DAY).toISOString(),
    attestationExpiresAt: new Date(NOW + 30 * DAY).toISOString()
  };
  const official = {
    agentId, owner, agent, tier: 3, pack: 'community-helper',
    name: '官方客服小幫手', displayName: '官方客服',
    identityVerified: true, passId: 'pass-official-1'
  };
  assert.throws(() => makeEntry({ ...official, attestation: garbage }),
    /attesterPublicKey/);
  assert.throws(() => makeEntry({
    ...official,
    attestation: { ...garbage, attesterPublicKey: attester.publicKeyText }
  }), /does not verify|attestation/);
  const attestation = attester.attest({
    passId: 'pass-official-1', agentId,
    agentPublicKey: agent.publicKeyText,
    agentDisplayName: '官方客服小幫手', displayName: '官方客服',
    purpose: '公開回答攻略問題', permissionPack: 'community-helper',
    communityId: GUILD, tier: 3, ownerRef: owner.ownerRefFor(GUILD),
    attestationRef: 'attest-1',
    issuedAt: new Date(NOW - DAY).toISOString(),
    expiresAt: new Date(NOW + 30 * DAY).toISOString()
  });
  const ok = makeEntry({
    ...official,
    attestation: {
      attestationRef: 'attest-1',
      attestationSignature: attestation.signature,
      attestationIssuedAt: attestation.issuedAt,
      attestationExpiresAt: attestation.expiresAt,
      attesterPublicKey: attester.publicKeyText
    }
  });
  assert.equal(ok.pass.payload.accountability.identityVerified, true);
  // Disclaimer name is not official-like: no attester key demanded.
  const disclaimer = makeEntry({
    agentId: nextId(), tier: 3, pack: 'community-helper',
    name: '非官方小幫手', displayName: '非官方負責人',
    identityVerified: true, passId: 'pass-disclaimer-1',
    attestation: garbage
  });
  assert.ok(disclaimer.pass);
});

// --- item 12 + 4 + 10: CLI warnings --------------------------------
const CLI = join(dirname(fileURLToPath(import.meta.url)),
  '..', 'bot', 'pass-cli.js');
function runCli(cwd, args) {
  const env = { ...process.env };
  delete env.VERANTH_PASS_PRESET;
  delete env.VERANTH_PASS_REGISTRY;
  const result = spawnSync(process.execPath, [CLI, ...args],
    { cwd, encoding: 'utf8', env });
  return { status: result.status,
    out: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}
test('audit4-12: CLI trusted-attester, challenge, attest, renew guards', () => {
  const dir = tmp();
  const keygen = (prefix, role) => {
    const r = runCli(dir, ['keygen', '--out', prefix, '--role', role]);
    assert.equal(r.status, 0, r.out);
    return /(?:Public key \(give it to the admin to register\)|公鑰（可以給管理員登記）)[:：]\s*(\S+)/.exec(r.out)[1];
  };
  const ownerPub = keygen('owner', 'owner');
  const agentPub = keygen('agent', 'agent');
  const attesterPub = keygen('attester', 'attester');
  const agentId = '222222222222222222';
  const issue = runCli(dir, ['issue', '--owner-key', 'owner.private.pem',
    '--agent-id', agentId, '--agent-name', '公告小幫手',
    '--agent-public-key', agentPub, '--purpose', '公開回答問題',
    '--community', GUILD, '--pass-id', 'pass-cli-1',
    '--out', 'pass.json']);
  assert.equal(issue.status, 0, issue.out);
  const registry = join(dir, 'registry.json');
  const register = extra => runCli(dir, ['register',
    '--registry', registry, '--agent-id', agentId,
    '--owner-public-key', ownerPub, '--pass', 'pass.json', ...extra]);

  // Tier-2 without owner member id: loud warning.
  const noOwner = register([]);
  assert.equal(noOwner.status, 0, noOwner.out);
  assert.match(noOwner.out, /tier-2 pass registered without --owner-member-id/);
  assert.match(noOwner.out, /not recorded or verified/);
  // Trusted attester: loud global/permanent warning.
  const trusted = register(['--trusted-attester', attesterPub,
    '--owner-member-id', '333333333333333333']);
  assert.equal(trusted.status, 0, trusted.out);
  assert.match(trusted.out, /global and permanent/);
  assert.match(trusted.out, /not verified as the owner/);
  let data = JSON.parse(readFileSync(registry, 'utf8'));
  assert.deepEqual(data.trustedAttesters, [attesterPub]);
  // Untrust removes it; trust+untrust together is an error.
  const both = register(['--trusted-attester', attesterPub,
    '--untrust-attester', attesterPub]);
  assert.notEqual(both.status, 0, both.out);
  const untrusted = register(['--untrust-attester', attesterPub]);
  assert.equal(untrusted.status, 0, untrusted.out);
  assert.match(untrusted.out, /Removed .* from the trust list/);
  data = JSON.parse(readFileSync(registry, 'utf8'));
  assert.deepEqual(data.trustedAttesters ?? [], []);

  // Challenge recorded in registry must bind an agent.
  const noAgent = runCli(dir, ['challenge', '--community', GUILD,
    '--registry', registry, '--out', 'challenge.json']);
  assert.notEqual(noAgent.status, 0, noAgent.out);
  assert.match(noAgent.out, /--agent-id/);
  const unrecorded = runCli(dir, ['challenge', '--community', GUILD,
    '--out', 'challenge2.json']);
  assert.equal(unrecorded.status, 0, unrecorded.out);
  assert.match(unrecorded.out, /警告|WARNING/);

  // Attest draft without owner key warns; forged draft with owner
  // key is refused.
  const draft = runCli(dir, ['issue', '--owner-key', 'owner.private.pem',
    '--agent-id', agentId, '--agent-name', '公告小幫手',
    '--agent-public-key', agentPub, '--purpose', '公開回答問題',
    '--community', GUILD, '--tier', '3',
    '--display-name', 'Example Support', '--pass-id', 'pass-cli-2',
    '--out', 'draft.json']);
  assert.equal(draft.status, 0, draft.out);
  const attestWarn = runCli(dir, ['attest',
    '--attester-key', 'attester.private.pem', '--pass', 'draft.json',
    '--out', 'attestation.json']);
  assert.equal(attestWarn.status, 0, attestWarn.out);
  assert.match(attestWarn.out, /WARNING.*NOT verified|警告.*沒有被驗證/);
  const forged = JSON.parse(readFileSync(join(dir, 'draft.json'), 'utf8'));
  forged.payload.purpose = '冒充用途';
  writeFileSync(join(dir, 'forged.json'), JSON.stringify(forged));
  const attestForged = runCli(dir, ['attest',
    '--attester-key', 'attester.private.pem', '--pass', 'forged.json',
    '--owner-public-key', ownerPub, '--pass-id', 'pass-cli-3',
    '--out', 'attestation-forged.json']);
  assert.notEqual(attestForged.status, 0, attestForged.out);
  assert.equal(existsSync(join(dir, 'attestation-forged.json')), false);

  // Renew reusing the old passId is refused by the CLI too.
  const renewSame = runCli(dir, ['renew', '--registry', registry,
    '--agent-id', agentId, '--owner-key', 'owner.private.pem',
    '--pass-id', 'pass-cli-1', '--out', 'renewed.json']);
  assert.notEqual(renewSame.status, 0, renewSame.out);
  assert.match(renewSame.out, /沿用舊 passId/);
});

// --- item 13: state merge-on-save ----------------------------------
test('audit4-13: stale state save merges disk nonces/challenges', () => {
  const dir = tmp();
  const file = join(dir, 'state.json');
  const nonce = 'n'.repeat(43);
  const issuedNonce = 'i'.repeat(43);
  const disk = emptyPassState();
  disk.consumedNonces = [{ nonce, expiresAtMs: NOW + 60000 }];
  disk.issuedChallenges = [{
    nonce: issuedNonce, communityId: GUILD, action: 'public-reply',
    agentId: '100000000000000001', issuedAtMs: NOW,
    expiresAtMs: NOW + 60000
  }];
  savePassStateFile(file, disk, { now: NOW });
  const stale = emptyPassState();
  savePassStateFile(file, stale, { now: NOW });
  const merged = loadPassStateFile(file);
  assert.ok(merged.consumedNonces.some(n => n.nonce === nonce));
  assert.ok(merged.issuedChallenges.some(c => c.nonce === issuedNonce));
  // Released nonce is not resurrected by the merge.
  const releaser = loadPassStateFile(file);
  releaser.consumedNonces = [];
  savePassStateFile(file, releaser,
    { now: NOW, releasedNonces: [nonce] });
  assert.ok(!loadPassStateFile(file).consumedNonces
    .some(n => n.nonce === nonce));
  // Expired disk records are not resurrected either.
  const expired = emptyPassState();
  expired.consumedNonces = [{ nonce, expiresAtMs: NOW - 3600000 }];
  writeFileSync(file, JSON.stringify(expired));
  savePassStateFile(file, emptyPassState(), { now: NOW });
  assert.ok(!loadPassStateFile(file).consumedNonces
    .some(n => n.nonce === nonce));
});

// --- item 14: card trust, legacy firstSeen, PII, keys, surrogates --
test('audit4-14: admin card recomputes recommendation', () => {
  const { entry } = makeEntry();
  const result = evaluate(registryOf([entry]), entry.agentId);
  assert.equal(result.recommendation, 'allow');
  // Caller cannot talk the card into allow for an invalid result,
  // nor into a laxer action than recomputed.
  const invalidCard = formatPassAdminCard({
    verification: { ...result.verification, status: 'invalid' },
    recommendation: { recommendation: 'allow', reasons: [] }
  }, 'zh-TW');
  assert.doesNotMatch(invalidCard, /建議：放行/);
  // A stricter supplied recommendation is retained.
  const strictCard = formatPassAdminCard({
    verification: result.verification,
    behavior: { cleanRecord: true },
    recommendation: { recommendation: 'review', reasons: [] }
  }, 'zh-TW');
  assert.match(strictCard, /建議：管理員審核/);
  assert.doesNotMatch(strictCard, /建議：放行/);
});

test('audit4-14: legacy firstSeen does not cross guilds', () => {
  const state = emptyPassState();
  const fp = 'a'.repeat(64);
  stampFirstSeen(state, {
    agentId: '100000000000000001', passId: 'pass-legacy-1',
    ownerFingerprint: fp, now: NOW - 10 * DAY, verifiedProof: true
  });
  // Simulate a legacy record without community binding.
  delete state.firstSeen[0].communityId;
  assert.equal(lookupFirstSeen(state, {
    agentId: '100000000000000001', passId: 'pass-legacy-1',
    ownerFingerprint: fp, communityId: GUILD
  }), null);
});

test('audit4-14: PII in name/purpose, owner=agent key, surrogates', () => {
  for (const purpose of [
    'call 1.2.3.4 now', 'call 0912.345.678 now',
    'mail bob at example dot com', 'mail bob [at] example [dot] com'
  ]) {
    const owner = createPassOwner();
    const agent = createPassAgent();
    assert.throws(() => owner.issue({
      agentId: nextId(), agentDisplayName: '小幫手',
      agentPublicKey: agent.publicKeyText, purpose, tier: 2,
      ownerRef: owner.ownerRefFor(GUILD),
      issuerType: 'community-bound', permissionPack: 'community-helper',
      communities: [GUILD]
    }), TypeError, purpose);
  }
  assert.throws(() => makeEntry({ name: 'bob at example dot com' }),
    TypeError);
  assert.throws(() => makeEntry({ name: 'Helper\uD800' }), TypeError);
  assert.throws(() => makeEntry({ name: '小幫手', passId: 'pass\uD800' }),
    TypeError);
  // Owner key == agent key refused at issuance.
  const owner = createPassOwner();
  assert.throws(() => owner.issue({
    agentId: nextId(), agentDisplayName: '小幫手',
    agentPublicKey: owner.publicKeyText, purpose: '公開回答問題',
    tier: 2, ownerRef: owner.ownerRefFor(GUILD),
    issuerType: 'community-bound', permissionPack: 'community-helper',
    communities: [GUILD]
  }), /agent|owner|鑰匙|key/i);
});

test('audit4-14: degraded grace card first line is not authorized', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  const a = makeEntry();
  const b = makeEntry();
  writeFileSync(file,
    JSON.stringify({ version: 1, entries: [a.entry, b.entry] }));
  writeFileSync(passStateFilePath(file),
    JSON.stringify(seededState([a.entry, b.entry])));
  const registry = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  assert.equal(evaluate(registry, a.entry.agentId).recommendation, 'allow');
  writeFileSync(file, '{corrupt');
  const degraded = evaluate(registry, b.entry.agentId, NOW + 1000);
  assert.equal(degraded.degraded, true);
  assert.notEqual(degraded.recommendation, 'allow');
  const firstLine = degraded.cardTextZh.split('\n')[0];
  assert.doesNotMatch(firstLine, /是授權 AI/);
  const firstLineEn = degraded.cardTextEn.split('\n')[0];
  assert.doesNotMatch(firstLineEn, /is an authorized AI/);
});

test('audit4-14: issuedAt future skew boundary (5 minutes)', () => {
  // Issuance refuses a future issuedAt on the same clock; at
  // verify time a pass from a clock up to 5 minutes ahead is
  // accepted (declared without proof), further ahead is invalid.
  // Hand-sign future-dated passes to simulate the ahead clock.
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const agent = createPassAgent();
  const agentId = nextId();
  const canonical = value => Array.isArray(value)
    ? '[' + value.map(canonical).join(',') + ']'
    : value && typeof value === 'object'
      ? '{' + Object.keys(value).sort()
        .map(k => JSON.stringify(k) + ':' + canonical(value[k]))
        .join(',') + '}'
      : JSON.stringify(value);
  const futurePass = minutesAhead => {
    const base = issuePass({
      agentId, agentDisplayName: '攻略小幫手',
      agentPublicKey: agent.publicKeyText, purpose: '公開回答攻略問題',
      tier: 2, ownerRef: derivePairwiseOwnerRef(publicKey, GUILD),
      issuerType: 'community-bound', permissionPack: 'community-helper',
      communities: [GUILD], issuedAt: NOW - DAY, expiresAt: NOW + 20 * DAY
    }, privateKey);
    const payload = { ...base.payload,
      issuedAt: new Date(NOW + minutesAhead * 60000).toISOString() };
    return { ...base, payload, signature: { alg: 'Ed25519',
      value: cryptoSign(null, Buffer.from(
        'community-agent-pass.v1\n' + canonical(payload)),
        privateKey).toString('base64url') } };
  };
  const verifyDeclared = pass => verifyPassPresentation(pass, null, {
    expectedAgentId: agentId, communityId: GUILD,
    action: 'public-reply', now: NOW, ownerPublicKey: publicKey,
    consumedNonces: new Set(), revocations: [], issuedNonces: []
  });
  assert.equal(verifyDeclared(futurePass(4)).status, 'declared');
  assert.equal(verifyDeclared(futurePass(6)).status, 'invalid');
});
