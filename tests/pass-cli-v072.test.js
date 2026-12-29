// VERANTH Pass CLI v0.7.2 second-audit regressions (written by
// Muse): attest end-to-end, renewal not silently undone, exact
// renew next commands, private-key overwrite refusal, symlink
// refusal, duplicate-JSON / size guards, bot-account warning.
// Every test spawns the real CLI in a temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync, readFileSync, writeFileSync, existsSync, symlinkSync,
  mkdirSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bot', 'pass-cli.js');
const GUILD = '111111111111111111';
const AGENT_ID = '222222222222222222';
const OWNER_MEMBER = '333333333333333333';

function run(cwd, args) {
  const env = { ...process.env };
  delete env.VERANTH_PASS_PRESET;
  delete env.VERANTH_PASS_REGISTRY;
  const result = spawnSync(process.execPath, [CLI, ...args],
    { cwd, encoding: 'utf8', env });
  return {
    status: result.status,
    out: `${result.stdout ?? ''}${result.stderr ?? ''}`
  };
}
function ok(cwd, args) {
  const result = run(cwd, args);
  assert.equal(result.status, 0, `${args.join(' ')}\n${result.out}`);
  return result.out;
}
function fails(cwd, args, pattern) {
  const result = run(cwd, args);
  assert.notEqual(result.status, 0, `${args.join(' ')}\n${result.out}`);
  if (pattern) assert.match(result.out, pattern);
  return result.out;
}
function tmp() {
  return mkdtempSync(join(tmpdir(), 'veranth-pass-cli-'));
}
function keygen(dir, prefix, role) {
  const out = ok(dir, ['keygen', '--out', prefix,
    ...(role ? ['--role', role] : [])]);
  const match = /(?:Public key \(give it to the admin to register\)|公鑰（可以給管理員登記）)[:：]\s*(\S+)/.exec(out);
  assert.ok(match, out);
  return { publicKey: match[1], out };
}
function issueArgs(ownerPub, agentPub, extra = []) {
  return ['issue', '--owner-key', 'owner.private.pem',
    '--agent-id', AGENT_ID, '--agent-name', '公告小幫手',
    '--agent-public-key', agentPub, '--purpose', '發布官方公告',
    '--community', GUILD, ...extra];
}

test('attest end-to-end: keygen attester, issue tier3 attested, verify attested', () => {
  const dir = tmp();
  const owner = keygen(dir, 'owner', 'owner');
  const agent = keygen(dir, 'agent', 'agent');
  const attester = keygen(dir, 'attester', 'attester');
  assert.match(attester.out, /Attester key/);
  assert.match(attester.out, /--trusted-attester/);

  // Draft tier-3 pass (self-claimed), attest it, re-issue attested.
  const tier3 = ['--tier', '3', '--pack', 'official-announcements',
    '--display-name', 'Example Support', '--pass-id', 'pass-e2e-1'];
  ok(dir, issueArgs(owner.publicKey, agent.publicKey,
    [...tier3, '--out', 'draft.json']));
  const attestOut = ok(dir, ['attest',
    '--attester-key', 'attester.private.pem', '--pass', 'draft.json',
    '--out', 'attestation.json']);
  assert.match(attestOut, /Identity attestation signed/);
  const attestation = JSON.parse(
    readFileSync(join(dir, 'attestation.json'), 'utf8'));
  assert.equal(attestation.type,
    'community-agent-pass.identity-attestation');
  assert.equal(attestation.passId, 'pass-e2e-1');
  assert.equal(attestation.agentPublicKey, agent.publicKey);
  assert.equal(attestation.communityId, GUILD);
  assert.equal(attestation.agentDisplayName, '公告小幫手');
  assert.equal(attestation.permissionPack, 'official-announcements');
  assert.equal(attestation.tier, 3);
  assert.ok(Date.parse(attestation.expiresAt) >
    Date.parse(attestation.issuedAt));

  const issueOut = ok(dir, issueArgs(owner.publicKey, agent.publicKey,
    [...tier3, '--attestation', 'attestation.json', '--out', 'pass.json']));
  assert.match(issueOut, /attestation signature verified/);
  assert.match(issueOut, /--trusted-attester/);
  const pass = JSON.parse(readFileSync(join(dir, 'pass.json'), 'utf8'));
  assert.equal(pass.payload.accountability.identityVerified, true);
  assert.equal(pass.payload.accountability.attestationExpiresAt,
    attestation.expiresAt);

  const registry = join(dir, 'registry.json');
  ok(dir, ['register', '--registry', registry, '--agent-id', AGENT_ID,
    '--owner-public-key', owner.publicKey, '--pass', 'pass.json',
    '--trusted-attester', attester.publicKey,
    '--clean-record', '--preset', 'open',
    '--owner-member-id', OWNER_MEMBER]);
  // Challenge must be issued + recorded by the community
  // (--registry --agent-id); a self-minted proof is refused.
  ok(dir, ['challenge', '--community', GUILD, '--registry', registry,
    '--agent-id', AGENT_ID, '--out', 'challenge.json']);
  ok(dir, ['present', '--pass', 'pass.json', '--challenge', 'challenge.json',
    '--agent-key', 'agent.private.pem', '--out', 'proof.json']);
  ok(dir, ['register', '--registry', registry, '--agent-id', AGENT_ID,
    '--owner-public-key', owner.publicKey, '--pass', 'pass.json',
    '--proof', 'proof.json']);
  const verifyOut = ok(dir, ['verify-registry', '--registry', registry,
    '--guild', GUILD]);
  assert.match(verifyOut, /identity attested/);
  assert.match(verifyOut, /Recommendation: Allow/);
  // Item 6: bot-account warning, bilingual.
  assert.match(verifyOut, /must be a Discord bot account/);
  assert.match(verifyOut, /must be a Discord bot account/);

  // Attested renewal: attest the same fields under the NEW passId,
  // then renew with that attestation.
  ok(dir, ['attest', '--attester-key', 'attester.private.pem',
    '--pass', 'pass.json', '--pass-id', 'pass-e2e-2',
    '--out', 'attestation2.json']);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  const renewOut = ok(dir, ['renew', '--registry', registry,
    '--agent-id', AGENT_ID, '--owner-key', 'owner.private.pem',
    '--attestation', 'attestation2.json',
    '--out', 'renewed.json', '--update-registry']);
  assert.match(renewOut, /present --pass renewed\.json/);
  const renewed = JSON.parse(
    readFileSync(join(dir, 'renewed.json'), 'utf8'));
  assert.equal(renewed.payload.passId, 'pass-e2e-2');
  assert.equal(renewed.payload.accountability.identityVerified, true);
});

test('garbage attestation signature refuses issue, never prints verified', () => {
  const dir = tmp();
  const owner = keygen(dir, 'owner');
  const agent = keygen(dir, 'agent', 'agent');
  keygen(dir, 'attester', 'attester');
  const tier3 = ['--tier', '3', '--pack', 'official-announcements',
    '--display-name', 'Example Support', '--pass-id', 'pass-garbage-1'];
  ok(dir, issueArgs(owner.publicKey, agent.publicKey,
    [...tier3, '--out', 'draft.json']));
  ok(dir, ['attest', '--attester-key', 'attester.private.pem',
    '--pass', 'draft.json', '--out', 'attestation.json']);
  const attestation = JSON.parse(
    readFileSync(join(dir, 'attestation.json'), 'utf8'));
  attestation.signature = 'A'.repeat(86);
  writeFileSync(join(dir, 'attestation.json'),
    JSON.stringify(attestation, null, 2));
  const out = fails(dir, issueArgs(owner.publicKey, agent.publicKey,
    [...tier3, '--attestation', 'attestation.json', '--out', 'pass.json']),
    /身分沒有被證明/);
  assert.doesNotMatch(out, /驗證通過|身分有第三方證明/);
  assert.equal(existsSync(join(dir, 'pass.json')), false);
  // Attestation for different fields (purpose changed) also refuses.
  const out2 = fails(dir, ['issue', '--owner-key', 'owner.private.pem',
    '--agent-id', AGENT_ID, '--agent-name', '公告小幫手',
    '--agent-public-key', agent.publicKey, '--purpose', '別的用途',
    '--community', GUILD, ...tier3,
    '--attestation', 'attestation.json', '--out', 'pass2.json']);
  assert.doesNotMatch(out2, /驗證通過/);
});

test('register refuses older pass (renewal undone); renew prints exact next commands', () => {
  const dir = tmp();
  const owner = keygen(dir, 'owner');
  const agent = keygen(dir, 'agent', 'agent');
  ok(dir, issueArgs(owner.publicKey, agent.publicKey,
    ['--out', 'pass.json']));
  const registry = join(dir, 'registry.json');
  ok(dir, ['register', '--registry', registry, '--agent-id', AGENT_ID,
    '--owner-public-key', owner.publicKey, '--pass', 'pass.json',
    '--owner-member-id', OWNER_MEMBER]);
  // Make sure the renewed pass is issued strictly later.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  const renewOut = ok(dir, ['renew', '--registry', registry,
    '--agent-id', AGENT_ID, '--owner-key', 'owner.private.pem',
    '--out', 'renewed.json', '--update-registry']);
  assert.ok(existsSync(join(dir, 'renewed.json')));
  assert.match(renewOut,
    /present --pass renewed\.json --challenge challenge\.json/);
  assert.match(renewOut, new RegExp(
    `register --registry ${registry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ` +
    `--agent-id ${AGENT_ID} --owner-public-key ${owner.publicKey} ` +
    '--pass renewed\\.json --proof proof\\.json'));
  assert.match(renewOut, /not the old one/);
  const renewed = JSON.parse(readFileSync(join(dir, 'renewed.json'), 'utf8'));
  const old = JSON.parse(readFileSync(join(dir, 'pass.json'), 'utf8'));
  assert.ok(Date.parse(renewed.payload.issuedAt) >
    Date.parse(old.payload.issuedAt));

  // Registering the OLD pass now would undo the renewal: refused.
  fails(dir, ['register', '--registry', registry, '--agent-id', AGENT_ID,
    '--owner-public-key', owner.publicKey, '--pass', 'pass.json'],
    /還舊|earlier/);
  // --force rolls back only with a loud bilingual warning.
  const forced = ok(dir, ['register', '--registry', registry,
    '--agent-id', AGENT_ID, '--owner-public-key', owner.publicKey,
    '--pass', 'pass.json', '--force']);
  assert.match(forced, /WARNING|警告/);
  assert.match(forced, /WARNING/);
  // Renewed pass registers again without force.
  ok(dir, ['register', '--registry', registry, '--agent-id', AGENT_ID,
    '--owner-public-key', owner.publicKey, '--pass', 'renewed.json']);

  // Renew without --out writes the default new-pass file and names it.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  const renew2 = ok(dir, ['renew', '--registry', registry,
    '--agent-id', AGENT_ID, '--owner-key', 'owner.private.pem']);
  const defaultName = `pass-renewed-${AGENT_ID}.json`;
  assert.ok(existsSync(join(dir, defaultName)));
  assert.match(renew2, new RegExp(
    `present --pass ${defaultName} --challenge`));
});

test('--out --force never overwrites a private-key file', () => {
  const dir = tmp();
  const owner = keygen(dir, 'owner');
  const agent = keygen(dir, 'agent', 'agent');
  const before = readFileSync(join(dir, 'owner.private.pem'), 'utf8');
  fails(dir, issueArgs(owner.publicKey, agent.publicKey,
    ['--out', 'owner.private.pem', '--force']), /私鑰檔，永遠不覆寫/);
  assert.equal(readFileSync(join(dir, 'owner.private.pem'), 'utf8'), before);
  // .private. name refused even when the file does not exist yet.
  fails(dir, issueArgs(owner.publicKey, agent.publicKey,
    ['--out', 'new.private.json', '--force']), /私鑰/);
  assert.equal(existsSync(join(dir, 'new.private.json')), false);
  // PEM content under an innocent name is protected too.
  writeFileSync(join(dir, 'key.pem'), before);
  fails(dir, issueArgs(owner.publicKey, agent.publicKey,
    ['--out', 'key.pem', '--force']), /私鑰/);
  assert.equal(readFileSync(join(dir, 'key.pem'), 'utf8'), before);
});

test('register symlink target and keygen symlinked folder refused', () => {
  const dir = tmp();
  const owner = keygen(dir, 'owner');
  const agent = keygen(dir, 'agent', 'agent');
  ok(dir, issueArgs(owner.publicKey, agent.publicKey,
    ['--out', 'pass.json']));
  const realRegistry = join(dir, 'real-registry.json');
  writeFileSync(realRegistry,
    JSON.stringify({ version: 1, entries: [], revocations: [] }));
  const linkRegistry = join(dir, 'link-registry.json');
  symlinkSync(realRegistry, linkRegistry);
  const before = readFileSync(realRegistry, 'utf8');
  fails(dir, ['register', '--registry', linkRegistry,
    '--agent-id', AGENT_ID, '--owner-public-key', owner.publicKey,
    '--pass', 'pass.json'], /symlink/);
  assert.equal(readFileSync(realRegistry, 'utf8'), before);

  mkdirSync(join(dir, 'realdir'));
  symlinkSync(join(dir, 'realdir'), join(dir, 'linkdir'), 'dir');
  fails(dir, ['keygen', '--out', 'linkdir/owner2'], /symlink/);
  assert.equal(existsSync(join(dir, 'realdir', 'owner2.private.pem')),
    false);
});

test('readJson: duplicate keys and oversized files refused', () => {
  const dir = tmp();
  const owner = keygen(dir, 'owner');
  writeFileSync(join(dir, 'dup.json'),
    '{"payload":{"passId":"good","passId":"evil"}}');
  fails(dir, ['register', '--registry', join(dir, 'registry.json'),
    '--agent-id', AGENT_ID, '--owner-public-key', owner.publicKey,
    '--pass', 'dup.json'], /重複的欄位|duplicate key/);
  writeFileSync(join(dir, 'big.json'),
    JSON.stringify({ payload: 'x'.repeat(17 * 1024 * 1024) }));
  fails(dir, ['present', '--pass', 'big.json',
    '--challenge', 'dup.json', '--agent-key', 'owner.private.pem'],
    /太大|too large/);
});

test('verify-registry warns the agent account must be a Discord bot account', () => {
  const dir = tmp();
  const registry = join(dir, 'registry.json');
  writeFileSync(registry,
    JSON.stringify({ version: 1, entries: [], revocations: [] }));
  const out = ok(dir, ['verify-registry', '--registry', registry,
    '--guild', GUILD]);
  assert.match(out, /must be a Discord bot account/);
  assert.match(out, /must be a Discord bot account/);
  assert.match(out, /human account never takes the pass path/);
});
