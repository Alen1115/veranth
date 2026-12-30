// Red-team route 3 regressions (written by Muse):
// 1. Pass revocation evasion by reissue: same owner/agent keys, new
//    passId after the old pass was revoked must NOT inherit clean
//    record / official approval / owner contact / observation.
// 2. Pass seams: agent credential algorithm confusion (RSA-512
//    claiming Ed25519), omitted revocations silently verifying,
//    appealRoute swap inheriting trust, and official-impersonation
//    names (Discord Security / Trust and Safety) slipping through.
// No network, no real Discord.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  generateKeyPairSync, sign as cryptoSign, createPublicKey
} from 'node:crypto';
import {
  createAgentIssuer, issueAgentCredential, verifyAgentAuthorization,
  AGENT_REASON_CODES
} from '../src/index.js';
import {
  createPassOwner, createPassAgent, createPassChallenge,
  isOfficialImpersonationName, ownerKeyFingerprint
} from '../src/pass.js';
import { runPassCli } from '../bot/pass-cli.js';
import {
  createBotPassRegistry, passStateFilePath, loadPassStateFile,
  savePassStateFile, emptyPassState, passOwnerFingerprint
} from '../bot/pass-registry.js';

const GUILD = '111111111111111111';
const AGENT_ID = '222222222222222222';
const OWNER_MEMBER = '333333333333333333';
const DAY = 86400000;
const tmp = () => mkdtempSync(join(tmpdir(), 'veranth-route3-'));

function cli(argv, now = Date.now()) {
  const lines = [];
  const errors = [];
  const status = runPassCli(argv, {
    log: text => lines.push(String(text)),
    errorLog: text => errors.push(String(text)),
    env: {}, now
  });
  return { status, out: [...lines, ...errors].join('\n') };
}

// --- 1. algorithm confusion ------------------------------------------
test('route3: RSA/ECDSA/Ed448 keys cannot issue Ed25519-labeled credentials', () => {
  const input = {
    principalId: 'p1', agentId: 'a1', scopes: ['reply'],
    expiresAt: new Date(Date.now() + DAY).toISOString()
  };
  const rsa512 = generateKeyPairSync('rsa', { modulusLength: 512 });
  const rsa2048 = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ed448 = generateKeyPairSync('ed448');
  for (const [label, pair] of [['rsa512', rsa512], ['rsa2048', rsa2048],
      ['ec', ec], ['ed448', ed448]]) {
    assert.throws(() => issueAgentCredential(input, pair.privateKey),
      /Ed25519/, label);
    // PEM string form must not slip through untyped either.
    assert.throws(() => issueAgentCredential(input,
      pair.privateKey.export({ type: 'pkcs8', format: 'pem' })),
      /Ed25519/, `${label} pem`);
  }
  // A real Ed25519 key still issues, as KeyObject and as PEM.
  const ed = generateKeyPairSync('ed25519');
  assert.equal(issueAgentCredential(input, ed.privateKey)
    .signature.alg, 'Ed25519');
  assert.equal(issueAgentCredential(input,
    ed.privateKey.export({ type: 'pkcs8', format: 'pem' }))
    .signature.alg, 'Ed25519');
});

test('route3: hand-crafted RSA-512 credential claiming Ed25519 never verifies', () => {
  // The original exploit: RSA-512 produces a 64-byte signature, so
  // the length check passed and cryptoVerify under the RSA public
  // key succeeded while the credential claimed alg Ed25519.
  const rsa = generateKeyPairSync('rsa', { modulusLength: 512 });
  const now = Date.now();
  const payload = {
    credentialId: 'forged-1', principalId: 'p1', agentId: 'a1',
    scopes: ['reply'],
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + DAY).toISOString()
  };
  const sig = cryptoSign(null,
    Buffer.from('veranth.agent-authorization.v1\n' +
      JSON.stringify(payload)), rsa.privateKey);
  assert.equal(sig.length, 64); // why the old length check passed
  const credential = {
    type: 'veranth.agent-authorization', version: 1,
    proofLevel: 'cryptographically-signed', payload,
    signature: { alg: 'Ed25519', value: sig.toString('base64url') }
  };
  for (const publicKey of [rsa.publicKey,
      rsa.publicKey.export({ type: 'spki', format: 'pem' })]) {
    const r = verifyAgentAuthorization(credential, {
      revocations: [], scope: 'reply', expectedAgentId: 'a1', publicKey
    });
    assert.equal(r.status, 'invalid');
    assert.equal(r.protected, false);
    assert.equal(r.reasons[0].code, 'agent-issuer-key-invalid');
  }
  assert.ok(AGENT_REASON_CODES.includes('agent-issuer-key-invalid'));
});

test('route3: small-order Ed25519 issuer key is refused', () => {
  const issuer = createAgentIssuer();
  const credential = issuer.issue({
    principalId: 'p1', agentId: 'a1', scopes: ['reply'],
    expiresAt: new Date(Date.now() + DAY).toISOString()
  });
  // Identity point (y=1) in an Ed25519 SPKI wrapper: signatures
  // under a small-order key are forgeable without a private key.
  const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
  const raw = Buffer.alloc(32); raw[0] = 1;
  const smallOrder = createPublicKey({
    key: Buffer.concat([spkiPrefix, raw]), type: 'spki', format: 'der'
  });
  const r = verifyAgentAuthorization(credential, {
    revocations: [], scope: 'reply', expectedAgentId: 'a1',
    publicKey: smallOrder
  });
  assert.equal(r.status, 'invalid');
  assert.equal(r.reasons[0].code, 'agent-issuer-key-invalid');
});

// --- 2. omitted revocations ------------------------------------------
test('route3: omitting revocations is invalid, never silently verified', () => {
  const issuer = createAgentIssuer();
  const credential = issuer.issue({
    principalId: 'p1', agentId: 'a1', scopes: ['reply'],
    expiresAt: new Date(Date.now() + DAY).toISOString()
  });
  for (const r of [
    issuer.verify(credential, { scope: 'reply', expectedAgentId: 'a1' }),
    verifyAgentAuthorization(credential, {
      scope: 'reply', expectedAgentId: 'a1', publicKey: issuer.publicKey
    })
  ]) {
    assert.equal(r.status, 'invalid');
    assert.equal(r.protected, false);
    assert.equal(r.reasons[0].code, 'agent-revocations-missing');
  }
  assert.ok(AGENT_REASON_CODES.includes('agent-revocations-missing'));
  // Explicit empty list verifies; explicit unsafe opt-in verifies;
  // a non-boolean unsafe flag is malformed, not truthy.
  assert.equal(issuer.verify(credential, {
    revocations: [], scope: 'reply', expectedAgentId: 'a1'
  }).status, 'verified');
  assert.equal(issuer.verify(credential, {
    scope: 'reply', expectedAgentId: 'a1',
    allowMissingRevocationsUnsafe: true
  }).status, 'verified');
  assert.equal(issuer.verify(credential, {
    scope: 'reply', expectedAgentId: 'a1',
    allowMissingRevocationsUnsafe: 'yes'
  }).status, 'invalid');
  // The list still revokes when supplied.
  assert.equal(issuer.verify(credential, {
    revocations: [credential.payload.credentialId],
    scope: 'reply', expectedAgentId: 'a1'
  }).status, 'revoked');
});

// --- 3. impersonation names ------------------------------------------
test('route3: Discord Security / Trust and Safety names flag', () => {
  const flagged = [
    'Discord Security', 'DiscordSecurity', 'Trust and Safety',
    'Trust & Safety', 'Discord Trust & Safety', 'Security Team',
    'Safety Team', 'Platform Safety', 'Account Security',
    'Moderation Team', 'Discord Moderation',
    '信任與安全', '信任與安全團隊', '安全團隊', 'Discord安全團隊',
    '帳號安全中心', '平台安全', '資安團隊',
    '보안팀', '신뢰와안전', '安全チーム', 'セキュリティチーム'
  ];
  for (const name of flagged) {
    assert.equal(isOfficialImpersonationName(name), true, name);
  }
  const spared = [
    'Security Helper', 'Safety Tips', 'Trust Helper', 'Discord Helper',
    '安全小幫手', '攻略小幫手', 'Helper'
  ];
  for (const name of spared) {
    assert.equal(isOfficialImpersonationName(name), false, name);
  }
  // Issuance refuses the flagged name outright.
  const owner = createPassOwner();
  const agent = createPassAgent();
  assert.throws(() => owner.issue({
    agentId: AGENT_ID, agentDisplayName: 'Discord Security',
    agentPublicKey: agent.publicKeyText, purpose: 'Answer questions',
    tier: 1, permissionPack: 'public-qa', communities: [GUILD],
    ownerRef: owner.ownerRefFor(GUILD)
  }), /must not contain/);
});

// --- 4. register: revoked predecessor / appeal-route swap ------------
function issuePassFile(dir, name, owner, agent, {
  passId, issuedAt, appealRoute = 'community-admin'
}) {
  const pass = owner.issue({
    passId, agentId: AGENT_ID, agentDisplayName: '攻略小幫手',
    agentPublicKey: agent.publicKeyText, purpose: '公開回答攻略問題',
    tier: 2, ownerRef: owner.ownerRefFor(GUILD),
    permissionPack: 'community-helper', communities: [GUILD],
    issuedAt, expiresAt: issuedAt + 30 * DAY, appealRoute
  });
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(pass));
  return { pass, path };
}
function registerArgs(registryPath, owner, passPath, extra = []) {
  return ['register', '--registry', registryPath, '--agent-id', AGENT_ID,
    '--owner-public-key', owner.publicKeyText, '--pass', passPath, ...extra];
}
function setupTrusted(dir, now) {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const registryPath = join(dir, 'veranth-passes.json');
  const old = issuePassFile(dir, 'pass-old.json', owner, agent, {
    passId: 'pass-old', issuedAt: now - 10 * DAY
  });
  const first = cli(registerArgs(registryPath, owner, old.path, [
    '--clean-record', '--community-approved-official',
    '--owner-member-id', OWNER_MEMBER, '--violations', '2'
  ]), now);
  assert.equal(first.status, 0, first.out);
  // Seed an aged firstSeen for the old pass (observation done).
  const state = emptyPassState();
  state.firstSeen.push({
    agentId: AGENT_ID, passId: 'pass-old',
    ownerFingerprint: ownerKeyFingerprint(owner.publicKey),
    firstSeenAtMs: now - 10 * DAY, communityId: GUILD,
    agentPublicKey: agent.publicKeyText,
    permissionPack: 'community-helper', agentDisplayName: '攻略小幫手'
  });
  savePassStateFile(passStateFilePath(registryPath), state, { now });
  return { owner, agent, registryPath, old };
}
const readEntry = registryPath =>
  JSON.parse(readFileSync(registryPath, 'utf8')).entries[0];

test('route3: new passId after revocation inherits no trust (register)', () => {
  const dir = tmp();
  const now = Date.now();
  const { owner, agent, registryPath } = setupTrusted(dir, now);
  // Admin revokes the old pass in the registry, owner reissues with
  // the SAME keys/names/pack under a fresh passId and re-registers.
  const data = JSON.parse(readFileSync(registryPath, 'utf8'));
  data.revocations = [{
    passId: 'pass-old',
    ownerFingerprint: ownerKeyFingerprint(owner.publicKey),
    reason: 'abuse', revokedAt: new Date(now).toISOString()
  }];
  writeFileSync(registryPath, JSON.stringify(data));
  const fresh = issuePassFile(dir, 'pass-new.json', owner, agent, {
    passId: 'pass-new', issuedAt: now
  });
  const r = cli(registerArgs(registryPath, owner, fresh.path), now);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /previous pass was revoked/);
  const entry = readEntry(registryPath);
  assert.equal(entry.pass.payload.passId, 'pass-new');
  assert.equal(entry.cleanRecord, false);
  assert.equal(entry.communityApprovedOfficial, false);
  assert.equal(entry.ownerMemberId, undefined);
  assert.equal(entry.violations, 2); // violations are kept
  const state = loadPassStateFile(passStateFilePath(registryPath));
  assert.equal(state.firstSeen.filter(f => f.agentId === AGENT_ID).length,
    0); // observation reset, not inherited
});

test('route3: renewal of a non-revoked pass still preserves trust', () => {
  const dir = tmp();
  const now = Date.now();
  const { owner, agent, registryPath } = setupTrusted(dir, now);
  const fresh = issuePassFile(dir, 'pass-new.json', owner, agent, {
    passId: 'pass-new', issuedAt: now
  });
  const r = cli(registerArgs(registryPath, owner, fresh.path), now);
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.out, /previous pass was revoked/);
  const entry = readEntry(registryPath);
  assert.equal(entry.cleanRecord, true);
  assert.equal(entry.communityApprovedOfficial, true);
  assert.equal(entry.ownerMemberId, OWNER_MEMBER);
  const state = loadPassStateFile(passStateFilePath(registryPath));
  assert.ok(state.firstSeen.some(f => f.passId === 'pass-new' &&
    f.firstSeenAtMs === now - 10 * DAY)); // observation kept
});

test('route3: appealRoute swap to a phishing link inherits no trust', () => {
  const dir = tmp();
  const now = Date.now();
  const { owner, agent, registryPath } = setupTrusted(dir, now);
  const fresh = issuePassFile(dir, 'pass-new.json', owner, agent, {
    passId: 'pass-new', issuedAt: now,
    appealRoute: 'https://evil.example/appeal'
  });
  const r = cli(registerArgs(registryPath, owner, fresh.path), now);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /appeal route/);
  const entry = readEntry(registryPath);
  assert.equal(entry.cleanRecord, false);
  assert.equal(entry.communityApprovedOfficial, false);
  assert.equal(entry.ownerMemberId, undefined);
  assert.equal(entry.violations, 2);
  const state = loadPassStateFile(passStateFilePath(registryPath));
  assert.equal(state.firstSeen.filter(f => f.agentId === AGENT_ID).length, 0);
});

// --- 5. bot registry identity binding (offline edit path) ------------
function botEntry(owner, agent, { passId, appealRoute, now }) {
  const pass = owner.issue({
    passId, agentId: AGENT_ID, agentDisplayName: '攻略小幫手',
    agentPublicKey: agent.publicKeyText, purpose: '公開回答攻略問題',
    tier: 2, ownerRef: owner.ownerRefFor(GUILD),
    permissionPack: 'community-helper', communities: [GUILD],
    issuedAt: now - 10 * DAY, expiresAt: now + 20 * DAY, appealRoute
  });
  const proof = agent.present(pass, createPassChallenge({
    communityId: GUILD, action: 'public-reply', now
  }), { now });
  return {
    entry: {
      agentId: AGENT_ID, ownerPublicKey: owner.publicKeyText, pass, proof,
      cleanRecord: true, cleanRecordAt: new Date(now).toISOString(),
      ownerMemberId: OWNER_MEMBER, communityApprovedOfficial: true
    },
    proof
  };
}
function seedBotState(file, entry, now) {
  const state = emptyPassState();
  state.firstSeen.push({
    agentId: AGENT_ID, passId: entry.pass.payload.passId,
    ownerFingerprint: passOwnerFingerprint(entry.ownerPublicKey),
    firstSeenAtMs: now - 10 * DAY, communityId: GUILD,
    agentPublicKey: entry.pass.payload.agentPublicKey,
    permissionPack: 'community-helper', agentDisplayName: '攻略小幫手'
  });
  state.issuedChallenges.push({
    nonce: entry.proof.nonce, communityId: GUILD, action: 'public-reply',
    agentId: AGENT_ID,
    issuedAtMs: Date.parse(entry.proof.challengeIssuedAt),
    expiresAtMs: Date.parse(entry.proof.challengeExpiresAt)
  });
  savePassStateFile(passStateFilePath(file), state, { now });
}
function recordChallenge(file, entry, now) {
  const state = loadPassStateFile(passStateFilePath(file));
  state.issuedChallenges.push({
    nonce: entry.proof.nonce, communityId: GUILD, action: 'public-reply',
    agentId: AGENT_ID,
    issuedAtMs: Date.parse(entry.proof.challengeIssuedAt),
    expiresAtMs: Date.parse(entry.proof.challengeExpiresAt)
  });
  savePassStateFile(passStateFilePath(file), state, { now });
}
const evaluate = (registry, now) => registry.evaluateJoin({
  agentId: AGENT_ID, guildId: GUILD, now, recentJoins: [], isBot: true
});

test('route3: bot strips trust when registry swaps to new passId after revocation', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  const now = Date.now();
  const owner = createPassOwner();
  const agent = createPassAgent();
  const v1 = botEntry(owner, agent,
    { passId: 'pass-old', appealRoute: 'community-admin', now });
  writeFileSync(file, JSON.stringify(
    { version: 1, entries: [v1.entry], revocations: [] }));
  seedBotState(file, v1.entry, now);
  const registry = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  assert.equal(evaluate(registry, now).recommendation, 'allow');
  // Offline edit: revoke old pass, swap in a fresh passId with the
  // same keys/names/pack, trust fields carried over verbatim.
  const v2 = botEntry(owner, agent,
    { passId: 'pass-new', appealRoute: 'community-admin', now: now + 1000 });
  recordChallenge(file, v2.entry, now + 1000);
  writeFileSync(file, JSON.stringify({
    version: 1, entries: [v2.entry],
    revocations: [{
      passId: 'pass-old',
      ownerFingerprint: ownerKeyFingerprint(owner.publicKey),
      reason: 'abuse', revokedAt: new Date(now).toISOString()
    }]
  }));
  const after = evaluate(registry, now + 1000);
  assert.equal(after.identityChanged, true);
  assert.equal(after.ownerMemberId, null);
  assert.equal(after.cleanRecordEffective, false);
  assert.notEqual(after.recommendation, 'allow');
});

test('route3: bot strips trust when appealRoute changes offline', () => {
  const dir = tmp();
  const file = join(dir, 'veranth-passes.json');
  const now = Date.now();
  const owner = createPassOwner();
  const agent = createPassAgent();
  const v1 = botEntry(owner, agent,
    { passId: 'pass-1', appealRoute: 'community-admin', now });
  writeFileSync(file, JSON.stringify(
    { version: 1, entries: [v1.entry], revocations: [] }));
  seedBotState(file, v1.entry, now);
  const registry = createBotPassRegistry(
    { filePath: file, log: () => {}, errorLog: () => {} });
  assert.equal(evaluate(registry, now).recommendation, 'allow');
  const v2 = botEntry(owner, agent, {
    passId: 'pass-2', appealRoute: 'https://evil.example/appeal',
    now: now + 1000
  });
  recordChallenge(file, v2.entry, now + 1000);
  writeFileSync(file, JSON.stringify(
    { version: 1, entries: [v2.entry], revocations: [] }));
  const after = evaluate(registry, now + 1000);
  assert.equal(after.identityChanged, true);
  assert.equal(after.ownerMemberId, null);
  assert.equal(after.cleanRecordEffective, false);
  assert.notEqual(after.recommendation, 'allow');
});
