// VERANTH Pass x Discord bot registry tests (written by Muse).
// Registry is OFF by default; a registered pass without fresh live
// proof never earns allow; coordinated same-owner passes restrict
// even when every pass is genuine. No network, no real Discord.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync,
  statSync, symlinkSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createPassOwner, createPassAgent, createPassChallenge,
  createPassAttester
} from '../src/pass.js';
import { createJoinTracker } from '../bot/index.js';
import {
  validateConfig, loadConfig, resolvePassRegistryPath, BOT_DIR
} from '../bot/config.js';
import {
  parsePassRegistry, createBotPassRegistry, evaluateJoinPass,
  loadPassRegistryFile, passOwnerFingerprint, passStateFilePath,
  loadPassStateFile
} from '../bot/pass-registry.js';
import { runPassCli } from '../bot/pass-cli.js';

const GUILD = '987654321098765432';
const NOW = Date.now();
let seq = 0;
const nextId = () => String(100000000000000000n + BigInt(++seq));
const pubText = key =>
  key.export({ type: 'spki', format: 'der' }).toString('base64url');

function makeEntry({
  agentId = nextId(), owner = createPassOwner(), tier = 2,
  pack = tier >= 2 ? 'community-helper' : 'public-qa',
  issuedDaysAgo = 10, withProof = true, cleanRecord = true,
  cleanRecordAt = new Date(NOW).toISOString(),
  communities = [GUILD], expiresAt, ownerMemberId,
  communityApprovedOfficial, violations, displayName
} = {}) {
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId,
    agentDisplayName: '攻略小幫手',
    agentPublicKey: agent.publicKeyText,
    purpose: '公開回答攻略問題',
    tier,
    ownerRef: owner.ownerRefFor(communities[0]),
    issuerType: tier === 1 ? 'self' : tier === 2 ? 'community-bound' : 'self',
    ...(tier === 3 ? {
      displayName: displayName ?? '公開負責人', identityVerified: false
    } : {}),
    permissionPack: pack,
    communities,
    issuedAt: NOW - issuedDaysAgo * 86400000,
    expiresAt: expiresAt ?? NOW + 20 * 86400000,
    appealRoute: 'community-admin'
  });
  const proofNow = Math.min(NOW, (expiresAt ?? NOW + 20 * 86400000) - 60000);
  const proof = withProof
    ? agent.present(pass, createPassChallenge({
      communityId: communities[0], action: 'public-reply', now: proofNow
    }), { now: proofNow })
    : undefined;
  return {
    entry: {
      agentId, ownerPublicKey: pubText(owner.publicKey), pass,
      ...(proof ? { proof } : {}),
      ...(cleanRecord ? { cleanRecord: true, cleanRecordAt } : {}),
      ...(ownerMemberId ? { ownerMemberId } : {}),
      ...(communityApprovedOfficial !== undefined
        ? { communityApprovedOfficial } : {}),
      ...(violations !== undefined ? { violations } : {})
    },
    pass, owner, agent
  };
}

const memberFor = (id, username = 'helper-bot') => ({
  guild_id: GUILD, joined_at: new Date(NOW).toISOString(), roles: [],
  pending: false,
  user: {
    id, username, global_name: username, avatar: 'abc',
    bot: true, public_flags: 0, discriminator: '0'
  }
});

// Seeded state mirrors the real flow (v0.7.3): observation is bound
// to agent+owner+community+agent key, and every proof answers a
// challenge the community issued and recorded (pass-cli challenge
// --registry). A self-minted proof would restrict, not allow.
const issuedFor = entry => entry.proof ? [{
  nonce: entry.proof.nonce, communityId: entry.proof.communityId,
  action: entry.proof.action, agentId: entry.agentId,
  issuedAtMs: Date.parse(entry.proof.challengeIssuedAt),
  expiresAtMs: Date.parse(entry.proof.challengeExpiresAt)
}] : [];
const seededState = (entries, daysAgo = 10) => ({
  version: 1, consumedNonces: [], recentJoins: [],
  firstSeen: entries.map(entry => ({
    agentId: entry.agentId,
    passId: entry.pass.payload.passId,
    ownerFingerprint: passOwnerFingerprint(entry.ownerPublicKey),
    firstSeenAtMs: NOW - daysAgo * 86400000,
    communityId: entry.pass.payload.communities[0],
    agentPublicKey: entry.pass.payload.agentPublicKey
  })),
  issuedChallenges: entries.flatMap(issuedFor)
});

async function joinWith(registryData, member, atMs = NOW, { seed = true } = {}) {
  const cards = [];
  const tracker = createJoinTracker({ locale: 'zh-TW',
    log: () => {},
    passRegistry: registryData
      ? createBotPassRegistry({
          data: registryData,
          ...(seed ? { stateData: seededState(registryData.entries) } : {})
        }) : null
  });
  const assessment = await tracker.handle(
    member, async card => { cards.push(card); }, atMs);
  return { assessment, card: cards[0] };
}
const passField = card =>
  card.embeds[0].fields.find(f => f.name.includes('VERANTH Pass'));

test('registry off by default: config defaults and card unchanged', async () => {
  const cfg = validateConfig({
    DISCORD_BOT_TOKEN: 'x'.repeat(60),
    VERANTH_ADMIN_CHANNEL_ID: '123456789012345678',
    VERANTH_GUILD_ID: GUILD
  });
  assert.equal(cfg.passRegistryFile, null);
  assert.equal(cfg.passPreset, null); // unset: registry preset wins
  const { assessment, card } = await joinWith(null, memberFor(nextId()));
  assert.equal(assessment.pass, undefined);
  assert.equal(passField(card), undefined);
});

test('valid tier-2 pass + fresh proof + clean record recommends allow', async () => {
  const { entry } = makeEntry();
  const { assessment, card } = await joinWith(
    { version: 1, entries: [entry] }, memberFor(entry.agentId));
  assert.equal(assessment.pass.status, 'verified');
  assert.equal(assessment.pass.recommendation, 'allow');
  assert.equal(assessment.recommendedAction, 'allow');
  const field = passField(card);
  assert.match(field.value, /授權 AI/);
  assert.match(field.value,
    /建議標籤（管理員自行套用，bot 不會改暱稱\/身分組）：授權 AI，綁定這個社群；主人成員帳號未登記、未驗證本人/);
  assert.match(field.value, /建議動作（文字，管理員在 Discord 自行操作/);
  assert.doesNotMatch(field.value, /按鈕/);
  assert.match(field.value, /登記檔沒有主人成員帳號，管理員需自行確認找誰/);
  assert.doesNotMatch(field.value, /可信|安全|認證通過/);
});

test('registered pass without live proof never allows', async () => {
  const { entry } = makeEntry({ withProof: false });
  const { assessment, card } = await joinWith(
    { version: 1, entries: [entry] }, memberFor(entry.agentId));
  assert.equal(assessment.pass.recommendation, 'restrict');
  assert.notEqual(assessment.recommendedAction, 'allow');
  assert.match(passField(card).value, /還沒有出示新鮮的即時證明/);
});

test('expired pass recommends block', async () => {
  const { entry } = makeEntry({
    issuedDaysAgo: 40, expiresAt: NOW - 86400000
  });
  const { assessment } = await joinWith(
    { version: 1, entries: [entry] }, memberFor(entry.agentId));
  assert.equal(assessment.pass.status, 'expired');
  assert.equal(assessment.pass.recommendation, 'block');
});

test('revoked pass recommends block immediately', async () => {
  const { entry, pass } = makeEntry();
  const { assessment } = await joinWith(
    { version: 1, entries: [entry], revocations: [pass.payload.passId] },
    memberFor(entry.agentId));
  assert.equal(assessment.pass.status, 'revoked');
  assert.equal(assessment.pass.recommendation, 'block');
});

test('tampered pass fails closed, never allow', async () => {
  const { entry } = makeEntry();
  entry.pass = {
    ...entry.pass,
    payload: { ...entry.pass.payload, purpose: '改過的用途' }
  };
  const { assessment } = await joinWith(
    { version: 1, entries: [entry] }, memberFor(entry.agentId));
  assert.equal(assessment.pass.status, 'invalid');
  assert.notEqual(assessment.pass.recommendation, 'allow');
  assert.notEqual(assessment.recommendedAction, 'allow');
});

test('pass for another community is out of scope here', async () => {
  const { entry } = makeEntry({ communities: ['111222333444555666'] });
  const { assessment } = await joinWith(
    { version: 1, entries: [entry] }, memberFor(entry.agentId));
  assert.equal(assessment.pass.status, 'out-of-scope');
  assert.equal(assessment.pass.recommendation, 'block');
});

test('20 same-owner tier-1 passes joining together restrict', async () => {
  const owner = createPassOwner();
  const made = Array.from({ length: 20 }, () =>
    makeEntry({ owner, tier: 1 }));
  const tracker = createJoinTracker({ locale: 'zh-TW',
    log: () => {},
    passRegistry: createBotPassRegistry({
      data: { version: 1, preset: 'open', entries: made.map(m => m.entry) },
      stateData: seededState(made.map(m => m.entry))
    })
  });
  const cards = [];
  let third = null;
  let last = null;
  for (let i = 0; i < made.length; i++) {
    last = await tracker.handle(
      memberFor(made[i].entry.agentId, `helper${i}`),
      async card => { cards.push(card); }, NOW + i * 1000);
    if (i === 2) third = last;
  }
  // Crossing >=3 posts one extra retroactive alert naming earlier joins.
  assert.ok(third.pass.retroactiveAlert);
  assert.deepEqual(third.pass.retroactiveAlert.earlierAgentIds,
    [made[0].entry.agentId, made[1].entry.agentId]);
  const alertCards = cards.filter(c =>
    c.embeds[0].title.includes('協同警示'));
  assert.equal(alertCards.length, 1);
  const alertText = JSON.stringify(alertCards[0]);
  assert.ok(alertText.includes(made[0].entry.agentId));
  assert.ok(alertText.includes(made[1].entry.agentId));
  assert.deepEqual(alertCards[0].allowed_mentions, { parse: [] });
  assert.equal(last.pass.status, 'verified');
  assert.equal(last.pass.recommendation, 'restrict');
  assert.ok(last.pass.coordinatedCount >= 3);
  assert.match(last.pass.cardTextZh, /同主人的帶證帳號/);
});

test('unregistered join with registry on gets no Pass section', async () => {
  const { entry } = makeEntry();
  const { assessment, card } = await joinWith(
    { version: 1, entries: [entry] }, memberFor(nextId(), 'someone-else'));
  assert.equal(assessment.pass, undefined);
  assert.equal(passField(card), undefined);
});

test('registry file reload picks up a fresh proof while bot runs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-pass-'));
  const file = join(dir, 'veranth-passes.json');
  const { entry, pass, agent } = makeEntry({ withProof: false });
  writeFileSync(file, JSON.stringify({ version: 1, entries: [entry] }));
  writeFileSync(passStateFilePath(file),
    JSON.stringify(seededState([entry])));
  const registry = createBotPassRegistry({ filePath: file });
  const before = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, recentJoins: [],
    isBot: true
  });
  assert.equal(before.recommendation, 'restrict');
  entry.proof = agent.present(pass, createPassChallenge({
    communityId: GUILD, action: 'public-reply', now: NOW
  }));
  // The challenge was issued by the community and recorded in the
  // state file; a self-minted proof would restrict instead.
  const stateWithIssued = seededState([entry]);
  writeFileSync(passStateFilePath(file), JSON.stringify(stateWithIssued));
  writeFileSync(file, JSON.stringify({ version: 1, entries: [entry] }));
  const after = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, recentJoins: [],
    isBot: true
  });
  assert.equal(after.status, 'verified');
  assert.equal(after.recommendation, 'allow');
  // Audit round 4 (written by Muse): evaluation reserves the
  // nonce, so the same proof cannot mint a second allow card
  // before commit; commit keeps it consumed.
  const again = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, recentJoins: [],
    isBot: true
  });
  assert.notEqual(again.status, 'verified');
  assert.notEqual(again.recommendation, 'allow');
  assert.deepEqual(registry.commitProof(after, NOW), { ok: true });
  // Same proof after commit: single-use nonce, replay refused, and
  // the consumed nonce is persisted in the state file.
  const replay = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, recentJoins: [],
    isBot: true
  });
  assert.notEqual(replay.status, 'verified');
  const state = loadPassStateFile(passStateFilePath(file));
  assert.equal(state.consumedNonces.length, 1);
  assert.equal(state.consumedNonces[0].nonce, entry.proof.nonce);
});

test('registry validation refuses private fields and duplicates', () => {
  const { entry } = makeEntry();
  assert.throws(
    () => parsePassRegistry({
      version: 1, entries: [{ ...entry, privateKey: 'nope' }]
    }), /私鑰|private/);
  assert.throws(
    () => parsePassRegistry({ version: 1, entries: [entry, entry] }),
    /兩次|twice/);
  assert.throws(
    () => parsePassRegistry({ version: 1, entries: [], surprise: true }),
    /不認識的欄位|unknown field/);
  assert.throws(
    () => parsePassRegistry({ version: 2, entries: [] }), /version/);
});

test('config errors for pass settings are bilingual and fail closed', () => {
  const base = {
    DISCORD_BOT_TOKEN: 'x'.repeat(60),
    VERANTH_ADMIN_CHANNEL_ID: '123456789012345678',
    VERANTH_GUILD_ID: GUILD
  };
  assert.throws(
    () => validateConfig({ ...base, VERANTH_PASS_PRESET: 'yolo' }),
    /VERANTH_PASS_PRESET.*EN:/s);
  // A path containing "paste" is a real path, not a placeholder.
  const pasteCfg = validateConfig({
    ...base, VERANTH_PASS_REGISTRY: './paste-backup/veranth-passes.json'
  });
  assert.equal(pasteCfg.passRegistryFile,
    resolvePassRegistryPath('./paste-backup/veranth-passes.json'));
  assert.equal(pasteCfg.passPreset, null);
  const cfg = validateConfig({
    ...base, VERANTH_PASS_REGISTRY: './veranth-passes.json',
    VERANTH_PASS_PRESET: 'strict'
  });
  // Relative registry paths resolve from the bot folder.
  assert.equal(cfg.passRegistryFile,
    resolvePassRegistryPath('./veranth-passes.json', BOT_DIR));
  assert.ok(cfg.passRegistryFile.startsWith(BOT_DIR));
  assert.equal(cfg.passPreset, 'strict');
});

test('pass-cli full flow: keygen, issue, challenge, present, register, verify', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-pass-cli-'));
  const lines = [];
  const log = (...args) => lines.push(args.join(' '));
  const run = argv => runPassCli(argv, { log, errorLog: log, now: NOW });
  assert.equal(run(['keygen', '--out', join(dir, 'owner')]), 0);
  assert.equal(run(['keygen', '--out', join(dir, 'agent')]), 0);
  const pubs = lines.filter(l => l.startsWith('Public key') || l.startsWith('公鑰'))
    .map(l => l.match(/[:：]\s*(\S+)$/)[1]);
  assert.equal(pubs.length, 2);
  const agentId = nextId();
  assert.equal(run([
    'issue', '--owner-key', join(dir, 'owner.private.pem'),
    '--agent-id', agentId, '--agent-name', '攻略小幫手',
    '--agent-public-key', pubs[1], '--purpose', '公開回答攻略問題',
    '--community', GUILD, '--out', join(dir, 'pass.json')
  ]), 0);
  assert.equal(run([
    'challenge', '--community', GUILD,
    '--registry', join(dir, 'veranth-passes.json'), '--agent-id', agentId,
    '--out', join(dir, 'challenge.json')
  ]), 0);
  assert.equal(run([
    'present', '--pass', join(dir, 'pass.json'),
    '--challenge', join(dir, 'challenge.json'),
    '--agent-key', join(dir, 'agent.private.pem'),
    '--out', join(dir, 'proof.json')
  ]), 0);
  assert.equal(run([
    'register', '--registry', join(dir, 'veranth-passes.json'),
    '--agent-id', agentId, '--owner-public-key', pubs[0],
    '--pass', join(dir, 'pass.json'), '--proof', join(dir, 'proof.json'),
    '--clean-record'
  ]), 0);
  const registryText = readFileSync(join(dir, 'veranth-passes.json'), 'utf8');
  assert.doesNotMatch(registryText, /PRIVATE KEY|privateKey/);
  const issuedPass = JSON.parse(readFileSync(join(dir, 'pass.json'), 'utf8'));
  assert.equal(issuedPass.payload.permissionPack, 'public-qa'); // default pack
  const registered = JSON.parse(registryText);
  assert.equal(registered.entries[0].cleanRecord, true);
  assert.ok(registered.entries[0].cleanRecordAt); // --clean-record stamps date
  assert.ok(existsSync(join(dir, 'veranth-passes.json.state.json')));
  if (process.platform !== 'win32') {
    assert.equal(
      statSync(join(dir, 'veranth-passes.json')).mode & 0o777, 0o600);
  }
  lines.length = 0;
  assert.equal(run([
    'verify-registry', '--registry', join(dir, 'veranth-passes.json'),
    '--guild', GUILD
  ]), 0);
  assert.match(lines.join('\n'), /status verified/);
});

test('new bot pass files contain no moderation API calls', () => {
  for (const file of ['pass-registry.js', 'pass-cli.js']) {
    const src = readFileSync(new URL(`../bot/${file}`, import.meta.url), 'utf8');
    for (const banned of ['/bans', '/kick', 'communication_disabled',
      '/roles/', "method: 'DELETE'", "method: 'PUT'", "method: 'PATCH'"]) {
      assert.ok(!src.includes(banned), `${file} must not contain ${banned}`);
    }
  }
});

// --- audit regression tests ---------------------------------------------

test('preset: registry wins when env unset, env overrides, typo is loud', async () => {
  const { entry } = makeEntry({ tier: 1 });
  const data = { version: 1, preset: 'strict', entries: [entry] };
  const strictReg = createBotPassRegistry({
    data, stateData: seededState([entry])
  });
  assert.equal(strictReg.preset, 'strict');
  assert.equal(strictReg.presetSource, 'registry');
  const strictResult = strictReg.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(strictResult.recommendation, 'review'); // tier1 under strict
  const openReg = createBotPassRegistry({
    data, preset: 'open', stateData: seededState([entry])
  });
  assert.equal(openReg.preset, 'open');
  assert.equal(openReg.presetSource, 'override');
  assert.equal(openReg.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, isBot: true
  }).recommendation, 'allow');
  // Registry preset typo errors even when an override is set.
  assert.throws(
    () => parsePassRegistry(
      { version: 1, preset: 'strictt', entries: [] }, { preset: 'open' }),
    /preset.*EN:/s);
  assert.equal(parsePassRegistry({ version: 1, entries: [] }).preset, 'general');
  assert.equal(
    parsePassRegistry({ version: 1, entries: [] }).presetSource, 'default');
});

test('human accounts never take the pass path', async () => {
  const { entry } = makeEntry();
  const human = memberFor(entry.agentId);
  human.user.bot = false;
  const { assessment, card } = await joinWith(
    { version: 1, entries: [entry] }, human);
  assert.equal(assessment.pass, undefined);
  assert.equal(passField(card), undefined);
  const registry = createBotPassRegistry({
    data: { version: 1, entries: [entry] },
    stateData: seededState([entry])
  });
  assert.equal(registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, isBot: false
  }), null);
  assert.equal(registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW
  }), null); // isBot must be exactly true
});

test('proof burns only after the card posts (failed post keeps it usable)', async () => {
  const { entry } = makeEntry();
  const registry = createBotPassRegistry({
    data: { version: 1, entries: [entry] },
    stateData: seededState([entry])
  });
  const cards = [];
  let failFirst = true;
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {}, passRegistry: registry });
  const member = memberFor(entry.agentId);
  const first = await tracker.handle(member, async card => {
    cards.push(card);
    if (failFirst) { failFirst = false; return { ok: false }; }
    return { ok: true };
  }, NOW);
  assert.equal(first.pass.recommendation, 'allow');
  // Replay of the same join event retries the card; proof still valid.
  const second = await tracker.handle(member, async card => {
    cards.push(card);
    return { ok: true };
  }, NOW + 1000);
  assert.equal(second.pass.status, 'verified');
  assert.equal(second.pass.recommendation, 'allow');
  // Now committed: a fresh evaluation sees the replay refused.
  const after = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW + 2000, isBot: true
  });
  assert.notEqual(after.status, 'verified');
});

test('state survives restart: nonces, firstSeen, coordination window', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-pass-state-'));
  const file = join(dir, 'veranth-passes.json');
  const owner = createPassOwner();
  const a = makeEntry({ owner });
  const b = makeEntry({ owner });
  const c = makeEntry({ owner });
  writeFileSync(file, JSON.stringify({
    version: 1, preset: 'open', entries: [a.entry, b.entry, c.entry]
  }));
  writeFileSync(passStateFilePath(file), JSON.stringify({
    ...seededState([a.entry, b.entry, c.entry]), firstSeen: []
  }));
  const first = createBotPassRegistry({ filePath: file });
  // No seeded firstSeen: first proven sighting is observation-restricted
  // under general, but preset open does not restrict new passes.
  const ra = first.evaluateJoin({
    agentId: a.entry.agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(ra.status, 'verified');
  assert.deepEqual(first.commitProof(ra, NOW), { ok: true });
  const rb = first.evaluateJoin({
    agentId: b.entry.agentId, guildId: GUILD, now: NOW + 1000, isBot: true
  });
  assert.deepEqual(first.commitProof(rb, NOW + 1000), { ok: true });

  // "Restart": a fresh handle on the same files.
  const second = createBotPassRegistry({ filePath: file });
  const replay = second.evaluateJoin({
    agentId: a.entry.agentId, guildId: GUILD, now: NOW + 2000, isBot: true
  });
  assert.notEqual(replay.status, 'verified'); // nonce persisted
  const rc = second.evaluateJoin({
    agentId: c.entry.agentId, guildId: GUILD, now: NOW + 3000, isBot: true
  });
  assert.equal(rc.coordinatedCount, 3); // persisted join window
  assert.ok(rc.retroactiveAlert);
  assert.deepEqual(rc.retroactiveAlert.earlierAgentIds,
    [a.entry.agentId, b.entry.agentId]);
  assert.equal(rc.recommendation, 'restrict');
  // Coordinated restrict also burns only on commit.
  assert.ok(rc.pendingProof);
  const rcAgain = second.evaluateJoin({
    agentId: c.entry.agentId, guildId: GUILD, now: NOW + 4000, isBot: true
  });
  // Audit round 4: the first evaluation reserved the nonce.
  assert.notEqual(rcAgain.status, 'verified');
  assert.deepEqual(second.commitProof(rc, NOW + 4000), { ok: true });
  assert.equal(second.commitProof(rc, NOW + 5000).ok, false);
  const state = loadPassStateFile(passStateFilePath(file));
  assert.ok(state.firstSeen.some(f => f.agentId === a.entry.agentId));
  assert.ok(state.recentJoins.length >= 3);
});

test('renewal keeps observation (bound record); legacy unbound does not carry', async () => {
  const { entry, pass, owner, agent } = makeEntry();
  const renewed = owner.renew(pass, { revocations: [], now: NOW });
  const proof = agent.present(renewed, createPassChallenge({
    communityId: GUILD, action: 'public-reply', now: NOW
  }));
  const renewedEntry = { ...entry, pass: renewed, proof };
  // Bound firstSeen under the OLD passId (same agent+owner+guild+
  // agent key): renewal keeps the observation window (v0.7.3).
  const boundState = seededState([entry]);
  boundState.issuedChallenges = issuedFor(renewedEntry);
  const registry = createBotPassRegistry({
    data: { version: 1, entries: [renewedEntry] },
    stateData: boundState
  });
  const result = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(result.status, 'verified');
  assert.equal(result.isNewPass, false);
  assert.equal(result.recommendation, 'allow');
  // Legacy record without community/agent-key binding never carries
  // observation to a different passId (migration stays fail-closed).
  const legacyState = seededState([entry]);
  legacyState.firstSeen = legacyState.firstSeen.map(
    ({ communityId, agentPublicKey, ...rest }) => rest);
  legacyState.issuedChallenges = issuedFor(renewedEntry);
  const legacy = createBotPassRegistry({
    data: { version: 1, entries: [renewedEntry] },
    stateData: legacyState
  }).evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(legacy.status, 'verified');
  assert.equal(legacy.isNewPass, true);
  assert.notEqual(legacy.recommendation, 'allow');
});

test('corrupt state file fails closed without crashing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-pass-badstate-'));
  const file = join(dir, 'veranth-passes.json');
  const { entry } = makeEntry();
  writeFileSync(file, JSON.stringify({ version: 1, entries: [entry] }));
  writeFileSync(passStateFilePath(file), '{not json');
  const registry = createBotPassRegistry({ filePath: file });
  const result = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(result.status, 'registry-error');
  assert.equal(result.recommendation, 'review');
  assert.equal(result.memberLabelZh, null);
  assert.equal(result.pendingProof, null);
  assert.doesNotMatch(result.cardTextZh, /授權 AI/);
  // Unregistered joins are unaffected; corrupt file is not overwritten.
  assert.equal(registry.evaluateJoin({
    agentId: nextId(), guildId: GUILD, now: NOW, isBot: true
  }), null);
  assert.equal(readFileSync(passStateFilePath(file), 'utf8'), '{not json');
  // Fixing the state file recovers on the next join.
  writeFileSync(passStateFilePath(file), JSON.stringify(seededState([entry])));
  const recovered = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(recovered.status, 'verified');
});

test('registry deleted/corrupt at runtime: grace downgrade, then no verified wording', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-pass-grace-'));
  const file = join(dir, 'veranth-passes.json');
  const { entry } = makeEntry();
  const goodText = JSON.stringify({ version: 1, entries: [entry] });
  writeFileSync(file, goodText);
  writeFileSync(passStateFilePath(file), JSON.stringify(seededState([entry])));
  const registry = createBotPassRegistry({ filePath: file });
  const ok = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(ok.recommendation, 'allow');

  writeFileSync(file, '{corrupt');
  const grace = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW + 60000, isBot: true
  });
  assert.equal(grace.recommendation, 'review'); // allow downgraded
  assert.equal(grace.memberLabelZh, null);
  assert.equal(grace.degraded, true);
  assert.match(grace.cardTextZh, /寬限期|讀不到/);
  // Unregistered: one rate-limited notice, then silence.
  const notice = registry.evaluateJoin({
    agentId: nextId(), guildId: GUILD, now: NOW + 61000, isBot: true
  });
  assert.equal(notice.status, 'registry-error');
  assert.equal(registry.evaluateJoin({
    agentId: nextId(), guildId: GUILD, now: NOW + 62000, isBot: true
  }), null);

  const expired = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD,
    now: NOW + 12 * 60000, isBot: true
  });
  assert.equal(expired.status, 'registry-error');
  assert.equal(expired.recommendation, 'review');
  assert.equal(expired.memberLabelZh, null);
  assert.equal(expired.pendingProof, null);
  assert.doesNotMatch(expired.cardTextZh, /授權 AI/);

  // Restoring the file (same content, new hash check) recovers.
  writeFileSync(file, goodText);
  const recovered = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD,
    now: NOW + 13 * 60000, isBot: true
  });
  assert.notEqual(recovered.status, 'registry-error');

  // Deletion is degraded the same way.
  rmSync(file);
  const deleted = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD,
    now: NOW + 14 * 60000, isBot: true
  });
  assert.equal(deleted.degraded, true);
  assert.notEqual(deleted.recommendation, 'allow');
});

test('registry hardening: PEM, revocations, depth, names, attesters', () => {
  const { entry, pass } = makeEntry();
  const dir = mkdtempSync(join(tmpdir(), 'veranth-pass-hard-'));
  const pemFile = join(dir, 'veranth-passes.json');
  writeFileSync(pemFile, JSON.stringify({
    version: 1,
    entries: [{ ...entry, proof: { note: '-----BEGIN PRIVATE KEY-----\nabc' } }]
  }));
  assert.throws(() => loadPassRegistryFile(pemFile), /私鑰.*EN:/s);

  // Bad revocation entries are skipped with a warning count; the
  // valid one still revokes.
  const parsed = parsePassRegistry({
    version: 1, entries: [entry],
    revocations: [42, null, { nope: true }, { passId: 7 }, pass.payload.passId]
  });
  assert.equal(parsed.revocationWarnings, 4);
  assert.deepEqual(parsed.revocations, [pass.payload.passId]);
  const revoked = evaluateJoinPass(parsed, {
    agentId: entry.agentId, guildId: GUILD, now: NOW, isBot: true,
    state: seededState([entry])
  });
  assert.equal(revoked.status, 'revoked');
  assert.match(revoked.cardTextZh, /撤銷紀錄格式不對/);

  // JSON depth limit: clean bilingual error.
  let deep = { version: 1, entries: [] };
  let cursor = deep;
  for (let i = 0; i < 40; i++) { cursor.nested = {}; cursor = cursor.nested; }
  assert.throws(() => parsePassRegistry(deep), /巢狀太深.*EN:/s);

  // Display-name length cap at parse.
  const longName = makeEntry();
  longName.entry.pass = {
    ...longName.pass,
    payload: { ...longName.pass.payload, agentDisplayName: 'x'.repeat(200) }
  };
  assert.throws(
    () => parsePassRegistry({ version: 1, entries: [longName.entry] }),
    /太長.*EN:/s);

  // trustedAttesters: validated and capped at 32.
  assert.throws(() => parsePassRegistry({
    version: 1, entries: [], trustedAttesters: ['not-a-key']
  }), /trustedAttesters.*EN:/s);
  const attester = createPassAttester();
  assert.throws(() => parsePassRegistry({
    version: 1, entries: [],
    trustedAttesters: Array(33).fill(attester.publicKeyText)
  }), /trustedAttesters.*EN:/s);
  assert.deepEqual(parsePassRegistry({
    version: 1, entries: [], trustedAttesters: [attester.publicKeyText]
  }).trustedAttesters, [attester.publicKeyText]);

  // ownerMemberId must be a Discord id; new entry fields accepted.
  assert.throws(() => parsePassRegistry({
    version: 1, entries: [{ ...entry, ownerMemberId: 'abc' }]
  }), /ownerMemberId.*EN:/s);
  assert.throws(() => parsePassRegistry({
    version: 1, entries: [{ ...entry, firstSeenAt: NOW }]
  }), /不認識的欄位|unknown field/);
});

test('ownerMemberId shown as plain id; clean record expiry is honest', async () => {
  const ownerMemberId = '123456789012345678';
  const { entry } = makeEntry({ ownerMemberId });
  const { card } = await joinWith(
    { version: 1, entries: [entry] }, memberFor(entry.agentId));
  const value = passField(card).value;
  assert.match(value, new RegExp(`出事找主人成員帳號：使用者 ID ${ownerMemberId}`));
  assert.doesNotMatch(value, /<@/);

  // cleanRecord without a date, and with a 31-day-old date: not counted.
  for (const mutate of [
    e => { delete e.cleanRecordAt; },
    e => { e.cleanRecordAt = new Date(NOW - 31 * 86400000).toISOString(); }
  ]) {
    const made = makeEntry();
    mutate(made.entry);
    const registry = createBotPassRegistry({
      data: { version: 1, entries: [made.entry] },
      stateData: seededState([made.entry])
    });
    const result = registry.evaluateJoin({
      agentId: made.entry.agentId, guildId: GUILD, now: NOW, isBot: true
    });
    assert.equal(result.cleanRecordEffective, false);
    assert.equal(result.recommendation, 'restrict');
    assert.match(result.cardTextZh, /乾淨.*過期或沒有日期/);
  }
});

test('official pack needs attestation or community approval; attesters verify', async () => {
  const unapproved = makeEntry({
    tier: 3, pack: 'official-announcements'
  });
  const regA = createBotPassRegistry({
    data: { version: 1, entries: [unapproved.entry] },
    stateData: seededState([unapproved.entry])
  });
  const resultA = regA.evaluateJoin({
    agentId: unapproved.entry.agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(resultA.identityAttested, false);
  assert.notEqual(resultA.recommendation, 'allow');

  const approved = makeEntry({
    tier: 3, pack: 'official-announcements', communityApprovedOfficial: true
  });
  const regB = createBotPassRegistry({
    data: { version: 1, entries: [approved.entry] },
    stateData: seededState([approved.entry])
  });
  assert.equal(regB.evaluateJoin({
    agentId: approved.entry.agentId, guildId: GUILD, now: NOW, isBot: true
  }).recommendation, 'allow');

  // Trusted attester signature turns the claim into an attested fact.
  const owner = createPassOwner();
  const agent = createPassAgent();
  const attester = createPassAttester();
  const agentId = nextId();
  const passId = 'attested-pass-1';
  const attestation = attester.attest({
    passId, agentId, agentPublicKey: agent.publicKeyText,
    agentDisplayName: '公告小幫手',
    displayName: '公開負責人', purpose: '發布社群公告',
    permissionPack: 'official-announcements',
    communityId: GUILD, tier: 3,
    ownerRef: owner.ownerRefFor(GUILD), attestationRef: 'attest-1',
    issuedAt: new Date(NOW - 86400000).toISOString(),
    expiresAt: new Date(NOW + 30 * 86400000).toISOString()
  });
  const signature = attestation.signature;
  const pass = owner.issue({
    passId, agentId, agentDisplayName: '公告小幫手',
    agentPublicKey: agent.publicKeyText, purpose: '發布社群公告',
    tier: 3, ownerRef: owner.ownerRefFor(GUILD),
    issuerType: 'attested-identity', displayName: '公開負責人',
    identityVerified: true, attestationRef: 'attest-1',
    attestationSignature: signature,
    attestationIssuedAt: attestation.issuedAt,
    attestationExpiresAt: attestation.expiresAt,
    permissionPack: 'official-announcements', communities: [GUILD],
    issuedAt: NOW - 10 * 86400000, expiresAt: NOW + 20 * 86400000,
    appealRoute: 'community-admin'
  });
  const proof = agent.present(pass, createPassChallenge({
    communityId: GUILD, action: 'public-reply', now: NOW
  }));
  const entry = {
    agentId, ownerPublicKey: pubText(owner.publicKey), pass, proof,
    cleanRecord: true, cleanRecordAt: new Date(NOW).toISOString()
  };
  const trusted = createBotPassRegistry({
    data: {
      version: 1, entries: [entry],
      trustedAttesters: [attester.publicKeyText]
    },
    stateData: seededState([entry])
  });
  const attestedResult = trusted.evaluateJoin({
    agentId, guildId: GUILD, now: NOW, isBot: true
  });
  assert.equal(attestedResult.identityAttested, true);
  assert.equal(attestedResult.recommendation, 'allow');
  const untrusted = createBotPassRegistry({
    data: { version: 1, entries: [entry] },
    stateData: seededState([entry])
  });
  assert.equal(untrusted.evaluateJoin({
    agentId, guildId: GUILD, now: NOW, isBot: true
  }).identityAttested, false);
});

test('config: relative registry resolves from the .env directory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-env-'));
  const envPath = join(dir, '.env');
  writeFileSync(envPath, [
    `DISCORD_BOT_TOKEN=${'x'.repeat(60)}`,
    'VERANTH_ADMIN_CHANNEL_ID=123456789012345678',
    `VERANTH_GUILD_ID=${GUILD}`,
    'VERANTH_PASS_REGISTRY=./paste-dir/veranth-passes.json',
    ''
  ].join('\n'));
  const cfg = loadConfig({}, envPath);
  assert.equal(cfg.passRegistryFile, join(dir, 'paste-dir', 'veranth-passes.json'));
  assert.equal(cfg.passPreset, null);
});

function cliHarness(now = NOW) {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-pass-cli2-'));
  const lines = [];
  const log = (...args) => lines.push(args.join(' '));
  const run = (argv, opts = {}) =>
    runPassCli(argv, { log, errorLog: log, now, env: {}, ...opts });
  return { dir, lines, run };
}
function cliKeys(run, dir) {
  assert.equal(run(['keygen', '--out', join(dir, 'owner')]), 0);
  assert.equal(run(['keygen', '--out', join(dir, 'agent')]), 0);
}

test('pass-cli: unknown flags, overwrite refusal, keygen symlink', () => {
  const { dir, lines, run } = cliHarness();
  assert.equal(run(['keygen', '--out', join(dir, 'owner'), '--bogus', 'x']), 1);
  assert.match(lines.join('\n'), /unknown flag.*中文：不認識的參數/s);
  cliKeys(run, dir);
  // keygen never overwrites a private key, even with --force.
  assert.equal(run(['keygen', '--out', join(dir, 'owner')]), 1);
  assert.equal(run(['keygen', '--out', join(dir, 'owner'), '--force']), 1);
  if (process.platform !== 'win32') {
    symlinkSync(join(dir, 'owner.private.pem'), join(dir, 'linked.private.pem'));
    assert.equal(run(['keygen', '--out', join(dir, 'linked')]), 1);
    assert.match(lines.join('\n'), /symlink/);
  }
  // --out refuses overwrite without --force.
  const out = join(dir, 'challenge.json');
  assert.equal(run(['challenge', '--community', GUILD, '--out', out]), 0);
  assert.equal(run(['challenge', '--community', GUILD, '--out', out]), 1);
  assert.equal(run(['challenge', '--community', GUILD, '--out', out, '--force']), 0);
});

test('pass-cli issue: tier3 not attested by default, one-flag attestation refused', () => {
  const { dir, lines, run } = cliHarness();
  cliKeys(run, dir);
  const pubs = lines.filter(l => l.startsWith('Public key') || l.startsWith('公鑰'))
    .map(l => l.match(/[:：]\s*(\S+)$/)[1]);
  const base = [
    'issue', '--owner-key', join(dir, 'owner.private.pem'),
    '--agent-id', nextId(), '--agent-name', '公告小幫手',
    '--agent-public-key', pubs[1], '--purpose', '發布社群公告',
    '--community', GUILD, '--tier', '3', '--display-name', '公開負責人'
  ];
  assert.equal(run([...base, '--out', join(dir, 'pass3.json')]), 0);
  const pass3 = JSON.parse(readFileSync(join(dir, 'pass3.json'), 'utf8'));
  assert.equal(pass3.payload.accountability.identityVerified, false);
  assert.equal(pass3.payload.permissionPack, 'public-qa');
  assert.equal(run([...base, '--attestation-ref', 'attest-1',
    '--out', join(dir, 'pass3b.json')]), 1);
  assert.equal(run([...base, '--identity-verified',
    '--out', join(dir, 'pass3c.json')]), 1);
  assert.match(lines.join('\n'), /中文：|EN:/);
  // Exactly one community.
  assert.equal(run([...base.slice(0, -2), '--community', `${GUILD},123`,
    '--out', join(dir, 'pass3d.json')]), 1);
});

test('pass-cli present/register correspondence and preservation', () => {
  const { dir, lines, run } = cliHarness();
  cliKeys(run, dir);
  const pubs = lines.filter(l => l.startsWith('Public key') || l.startsWith('公鑰'))
    .map(l => l.match(/[:：]\s*(\S+)$/)[1]);
  const agentId = nextId();
  assert.equal(run([
    'issue', '--owner-key', join(dir, 'owner.private.pem'),
    '--agent-id', agentId, '--agent-name', '攻略小幫手',
    '--agent-public-key', pubs[1], '--purpose', '公開回答攻略問題',
    '--community', GUILD, '--out', join(dir, 'pass.json')
  ]), 0);
  assert.equal(run([
    'challenge', '--community', GUILD,
    '--registry', join(dir, 'veranth-passes.json'), '--agent-id', agentId,
    '--out', join(dir, 'challenge.json')
  ]), 0);
  // Wrong agent key (owner key) refused.
  assert.equal(run([
    'present', '--pass', join(dir, 'pass.json'),
    '--challenge', join(dir, 'challenge.json'),
    '--agent-key', join(dir, 'owner.private.pem'),
    '--out', join(dir, 'proof-bad.json')
  ]), 1);
  // Foreign community challenge refused.
  assert.equal(run([
    'challenge', '--community', '111222333444555666',
    '--out', join(dir, 'challenge-foreign.json')
  ]), 0);
  assert.equal(run([
    'present', '--pass', join(dir, 'pass.json'),
    '--challenge', join(dir, 'challenge-foreign.json'),
    '--agent-key', join(dir, 'agent.private.pem'),
    '--out', join(dir, 'proof-foreign.json')
  ]), 1);
  // Prohibited action refused.
  assert.equal(run([
    'challenge', '--community', GUILD, '--action', 'direct-message',
    '--out', join(dir, 'challenge-dm.json')
  ]), 0);
  assert.equal(run([
    'present', '--pass', join(dir, 'pass.json'),
    '--challenge', join(dir, 'challenge-dm.json'),
    '--agent-key', join(dir, 'agent.private.pem'),
    '--out', join(dir, 'proof-dm.json')
  ]), 1);
  // Expired challenge refused (clock six minutes later).
  assert.equal(runPassCli([
    'present', '--pass', join(dir, 'pass.json'),
    '--challenge', join(dir, 'challenge.json'),
    '--agent-key', join(dir, 'agent.private.pem'),
    '--out', join(dir, 'proof-late.json')
  ], { log: () => {}, errorLog: () => {}, now: NOW + 6 * 60000, env: {} }), 1);

  assert.equal(run([
    'present', '--pass', join(dir, 'pass.json'),
    '--challenge', join(dir, 'challenge.json'),
    '--agent-key', join(dir, 'agent.private.pem'),
    '--out', join(dir, 'proof.json')
  ]), 0);
  const registryPath = join(dir, 'veranth-passes.json');
  // agentId mismatch refused, nothing written.
  assert.equal(run([
    'register', '--registry', registryPath, '--agent-id', nextId(),
    '--owner-public-key', pubs[0], '--pass', join(dir, 'pass.json'),
    '--proof', join(dir, 'proof.json')
  ]), 1);
  assert.equal(existsSync(registryPath), false);
  // Proof for a different pass refused.
  const proof = JSON.parse(readFileSync(join(dir, 'proof.json'), 'utf8'));
  writeFileSync(join(dir, 'proof-wrong.json'),
    JSON.stringify({ ...proof, passId: 'someone-else' }));
  assert.equal(run([
    'register', '--registry', registryPath, '--agent-id', agentId,
    '--owner-public-key', pubs[0], '--pass', join(dir, 'pass.json'),
    '--proof', join(dir, 'proof-wrong.json')
  ]), 1);
  assert.equal(existsSync(registryPath), false);

  const ownerMemberId = '123456789012345678';
  assert.equal(run([
    'register', '--registry', registryPath, '--agent-id', agentId,
    '--owner-public-key', pubs[0], '--pass', join(dir, 'pass.json'),
    '--proof', join(dir, 'proof.json'), '--clean-record',
    '--owner-member-id', ownerMemberId, '--violations', '2',
    '--community-approved-official'
  ]), 0);
  // Re-register without history flags preserves everything.
  assert.equal(run([
    'register', '--registry', registryPath, '--agent-id', agentId,
    '--owner-public-key', pubs[0], '--pass', join(dir, 'pass.json')
  ]), 0);
  const data = JSON.parse(readFileSync(registryPath, 'utf8'));
  assert.equal(data.entries[0].violations, 2);
  assert.equal(data.entries[0].cleanRecord, true);
  assert.ok(data.entries[0].cleanRecordAt);
  assert.equal(data.entries[0].ownerMemberId, ownerMemberId);
  assert.equal(data.entries[0].communityApprovedOfficial, true);
  assert.ok(data.entries[0].proof); // same-pass proof preserved
});

test('pass-cli renew: revoked refused, update-registry preserves history', () => {
  const { dir, lines, run } = cliHarness();
  cliKeys(run, dir);
  const pubs = lines.filter(l => l.startsWith('Public key') || l.startsWith('公鑰'))
    .map(l => l.match(/[:：]\s*(\S+)$/)[1]);
  const agentId = nextId();
  assert.equal(run([
    'issue', '--owner-key', join(dir, 'owner.private.pem'),
    '--agent-id', agentId, '--agent-name', '攻略小幫手',
    '--agent-public-key', pubs[1], '--purpose', '公開回答攻略問題',
    '--community', GUILD, '--out', join(dir, 'pass.json')
  ]), 0);
  const registryPath = join(dir, 'veranth-passes.json');
  assert.equal(run([
    'register', '--registry', registryPath, '--agent-id', agentId,
    '--owner-public-key', pubs[0], '--pass', join(dir, 'pass.json'),
    '--violations', '1'
  ]), 0);
  assert.equal(run([
    'renew', '--registry', registryPath, '--agent-id', agentId,
    '--owner-key', join(dir, 'owner.private.pem'),
    '--out', join(dir, 'pass-renewed.json'), '--update-registry'
  ]), 0);
  const renewed = JSON.parse(readFileSync(join(dir, 'pass-renewed.json'), 'utf8'));
  const original = JSON.parse(readFileSync(join(dir, 'pass.json'), 'utf8'));
  assert.notEqual(renewed.payload.passId, original.payload.passId);
  const data = JSON.parse(readFileSync(registryPath, 'utf8'));
  assert.equal(data.entries[0].pass.payload.passId, renewed.payload.passId);
  assert.equal(data.entries[0].violations, 1);
  assert.equal(data.entries[0].proof, undefined);

  // Revoked pass cannot renew.
  data.revocations = [renewed.payload.passId];
  writeFileSync(registryPath, JSON.stringify(data));
  assert.equal(run([
    'renew', '--registry', registryPath, '--agent-id', agentId,
    '--owner-key', join(dir, 'owner.private.pem'),
    '--out', join(dir, 'pass-renewed2.json')
  ]), 1);
  assert.match(lines.join('\n'), /revoked|撤銷/is);
});

test('pass-cli verify-registry matches bot: preset, state nonces, read-only', () => {
  const { dir, lines, run } = cliHarness();
  const { entry } = makeEntry({ tier: 1 });
  const registryPath = join(dir, 'veranth-passes.json');
  writeFileSync(registryPath, JSON.stringify({
    version: 1, preset: 'strict', entries: [entry]
  }));
  const state = seededState([entry]);
  state.consumedNonces = [{
    nonce: entry.proof.nonce, expiresAtMs: NOW + 5 * 60000
  }];
  writeFileSync(passStateFilePath(registryPath), JSON.stringify(state));
  const stateBefore = readFileSync(passStateFilePath(registryPath), 'utf8');
  lines.length = 0;
  assert.equal(run([
    'verify-registry', '--registry', registryPath, '--guild', GUILD
  ]), 0);
  const out = lines.join('\n');
  assert.match(out, /preset strict, source: registry file/);
  assert.match(out, /status invalid/); // consumed nonce: replay, like the bot
  assert.equal(readFileSync(passStateFilePath(registryPath), 'utf8'), stateBefore);
  // Env preset override wins over the registry, like the bot.
  lines.length = 0;
  assert.equal(runPassCli([
    'verify-registry', '--registry', registryPath, '--guild', GUILD
  ], {
    log: (...a) => lines.push(a.join(' ')),
    errorLog: (...a) => lines.push(a.join(' ')),
    now: NOW, env: { VERANTH_PASS_PRESET: 'open' }
  }), 0);
  assert.match(lines.join('\n'), /preset open, source: environment\/flag override/);
});

test('pass-cli register: relative registry resolves from bot folder, Windows warning', () => {
  const { dir, lines, run } = cliHarness();
  cliKeys(run, dir);
  const pubs = lines.filter(l => l.startsWith('Public key') || l.startsWith('公鑰'))
    .map(l => l.match(/[:：]\s*(\S+)$/)[1]);
  const agentId = nextId();
  assert.equal(run([
    'issue', '--owner-key', join(dir, 'owner.private.pem'),
    '--agent-id', agentId, '--agent-name', '攻略小幫手',
    '--agent-public-key', pubs[1], '--purpose', '公開回答攻略問題',
    '--community', GUILD, '--out', join(dir, 'pass.json')
  ]), 0);
  const name = `veranth-passes-test-${process.pid}.json`;
  const inBotDir = join(BOT_DIR, name);
  try {
    lines.length = 0;
    assert.equal(runPassCli([
      'register', '--registry', `./${name}`, '--agent-id', agentId,
      '--owner-public-key', pubs[0], '--pass', join(dir, 'pass.json')
    ], {
      log: (...a) => lines.push(a.join(' ')),
      errorLog: (...a) => lines.push(a.join(' ')),
      now: NOW, env: {}, platform: 'win32'
    }), 0);
    assert.ok(existsSync(inBotDir));
    assert.match(lines.join('\n'), /Windows/);
  } finally {
    rmSync(inBotDir, { force: true });
    rmSync(passStateFilePath(inBotDir), { force: true });
  }
});
