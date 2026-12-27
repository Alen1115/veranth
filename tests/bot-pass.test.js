// VERANTH Pass x Discord bot registry tests (written by Muse).
// Registry is OFF by default; a registered pass without fresh live
// proof never earns allow; coordinated same-owner passes restrict
// even when every pass is genuine. No network, no real Discord.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createPassOwner, createPassAgent, createPassChallenge
} from '../src/pass.js';
import { createJoinTracker } from '../bot/index.js';
import { validateConfig } from '../bot/config.js';
import {
  parsePassRegistry, createBotPassRegistry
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
  communities = [GUILD], expiresAt
} = {}) {
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId,
    agentDisplayName: '攻略小幫手',
    agentPublicKey: agent.publicKeyText,
    purpose: '公開回答攻略問題',
    tier,
    ownerRef: owner.ownerRefFor(GUILD),
    issuerType: tier === 1 ? 'self' : 'community-bound',
    permissionPack: pack,
    communities,
    issuedAt: NOW - issuedDaysAgo * 86400000,
    expiresAt: expiresAt ?? NOW + 20 * 86400000,
    appealRoute: 'community-admin'
  });
  const proof = withProof
    ? agent.present(pass, createPassChallenge({
      communityId: GUILD, action: 'public-reply', now: NOW
    }))
    : undefined;
  return {
    entry: {
      agentId, ownerPublicKey: pubText(owner.publicKey), pass,
      ...(proof ? { proof } : {}),
      ...(cleanRecord ? { cleanRecord: true } : {})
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

async function joinWith(registryData, member, atMs = NOW) {
  const cards = [];
  const tracker = createJoinTracker({
    log: () => {},
    passRegistry: registryData
      ? createBotPassRegistry({ data: registryData }) : null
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
  assert.equal(cfg.passPreset, 'general');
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
  assert.match(field.value, /成員看到的標籤：授權 AI，由一位社群成員負責/);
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
  const tracker = createJoinTracker({
    log: () => {},
    passRegistry: createBotPassRegistry({
      data: { version: 1, preset: 'open', entries: made.map(m => m.entry) }
    })
  });
  let last = null;
  for (let i = 0; i < made.length; i++) {
    last = await tracker.handle(
      memberFor(made[i].entry.agentId, `helper${i}`),
      async () => {}, NOW + i * 1000);
  }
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
  const registry = createBotPassRegistry({ filePath: file });
  const before = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, recentJoins: []
  });
  assert.equal(before.recommendation, 'restrict');
  entry.proof = agent.present(pass, createPassChallenge({
    communityId: GUILD, action: 'public-reply', now: NOW
  }));
  writeFileSync(file, JSON.stringify({ version: 1, entries: [entry] }));
  const after = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, recentJoins: []
  });
  assert.equal(after.status, 'verified');
  assert.equal(after.recommendation, 'allow');
  // Same proof again: single-use nonce, replay refused.
  const replay = registry.evaluateJoin({
    agentId: entry.agentId, guildId: GUILD, now: NOW, recentJoins: []
  });
  assert.notEqual(replay.status, 'verified');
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
  assert.throws(
    () => validateConfig({
      ...base, VERANTH_PASS_REGISTRY: 'paste-the-path-here'
    }), /VERANTH_PASS_REGISTRY.*EN:/s);
  const cfg = validateConfig({
    ...base, VERANTH_PASS_REGISTRY: './veranth-passes.json',
    VERANTH_PASS_PRESET: 'strict'
  });
  assert.equal(cfg.passRegistryFile, './veranth-passes.json');
  assert.equal(cfg.passPreset, 'strict');
});

test('pass-cli full flow: keygen, issue, challenge, present, register, verify', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-pass-cli-'));
  const lines = [];
  const log = (...args) => lines.push(args.join(' '));
  const run = argv => runPassCli(argv, { log, errorLog: log, now: NOW });
  assert.equal(run(['keygen', '--out', join(dir, 'owner')]), 0);
  assert.equal(run(['keygen', '--out', join(dir, 'agent')]), 0);
  const pubs = lines.filter(l => l.startsWith('公鑰'))
    .map(l => l.match(/：(\S+)$/)[1]);
  assert.equal(pubs.length, 2);
  const agentId = nextId();
  assert.equal(run([
    'issue', '--owner-key', join(dir, 'owner.private.pem'),
    '--agent-id', agentId, '--agent-name', '攻略小幫手',
    '--agent-public-key', pubs[1], '--purpose', '公開回答攻略問題',
    '--community', GUILD, '--out', join(dir, 'pass.json')
  ]), 0);
  assert.equal(run([
    'challenge', '--community', GUILD, '--out', join(dir, 'challenge.json')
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
  lines.length = 0;
  assert.equal(run([
    'verify-registry', '--registry', join(dir, 'veranth-passes.json'),
    '--guild', GUILD
  ]), 0);
  assert.match(lines.join('\n'), /狀態 verified/);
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
