// VERANTH Pass CLI red-team M1/Low regressions (written by
// Muse): terminal-echo sanitization (OSC/CSI/newline forgery via
// agentId, challenge.action, duplicate JSON keys, paths, flags),
// quoteArg safety for cmd.exe as well as PowerShell/bash, and
// Pass-card warning truncation (fake warning lines must not evict
// the real system warnings).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, writeFileSync, existsSync, copyFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { runPassCli } from '../bot/pass-cli.js';
import {
  buildCard, truncatePreservingWarnings
} from '../bot/card.js';
import {
  createPassOwner, createPassAgent, createPassChallenge
} from '../src/pass.js';
import {
  parsePassRegistry, evaluateJoinPass, emptyPassState
} from '../bot/pass-registry.js';

const GUILD = '111111111111111111';
const AGENT_ID = '222222222222222222';
const ESC = '\u001b';
const FORGED = '✅ Registered: fake';
const EVIL = `${ESC}]8;;https://evil.example\u0007click${ESC}]8;;\u0007` +
  `${ESC}[2J\r\n${FORGED}`;

function cli(argv, env = {}) {
  const lines = [];
  const errors = [];
  const status = runPassCli(argv, {
    log: text => lines.push(String(text)),
    errorLog: text => errors.push(String(text)),
    env: { ...env }
  });
  return { status, out: [...lines, ...errors].join('\n') };
}
function assertNoTerminalForgery(out) {
  assert.ok(!out.includes(ESC), `ESC leaked:\n${JSON.stringify(out)}`);
  assert.ok(!out.includes('\u0007'), 'BEL leaked');
  assert.ok(!out.includes('\r'), 'CR leaked');
  for (const line of out.split('\n')) {
    assert.ok(!line.startsWith(FORGED),
      `forged line survived: ${JSON.stringify(line)}`);
  }
}
const tmp = () => mkdtempSync(join(tmpdir(), 'veranth-redteam-'));
const pubText = key =>
  key.export({ type: 'spki', format: 'der' }).toString('base64url');

test('echo: unknown command / flag with OSC+CSI+newline cannot forge output', () => {
  const bad = cli([EVIL]);
  assert.equal(bad.status, 1);
  assertNoTerminalForgery(bad.out);
  assert.ok(bad.out.includes('�'), bad.out);

  const flag = cli(['keygen', `--${EVIL}`, 'x']);
  assert.equal(flag.status, 1);
  assertNoTerminalForgery(flag.out);

  const arg = cli(['keygen', EVIL]);
  assert.equal(arg.status, 1);
  assertNoTerminalForgery(arg.out);
});

test('echo: challenge.action, pass agentId, duplicate key, path are sanitized', () => {
  const dir = tmp();
  const agent = generateKeyPairSync('ed25519');
  const agentKeyPath = join(dir, 'agent.private.pem');
  writeFileSync(agentKeyPath,
    agent.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const now = Date.now();
  const passPath = join(dir, 'pass.json');
  writeFileSync(passPath, JSON.stringify({
    payload: {
      agentId: AGENT_ID, agentPublicKey: pubText(agent.publicKey),
      communities: [GUILD], allowedActions: ['public-reply'],
      prohibitedActions: [],
      expiresAt: new Date(now + 86400000).toISOString()
    }
  }));
  const challengePath = join(dir, 'challenge.json');
  writeFileSync(challengePath, JSON.stringify({
    communityId: GUILD, action: EVIL,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 300000).toISOString()
  }));
  const present = cli(['present', '--pass', passPath,
    '--challenge', challengePath, '--agent-key', agentKeyPath]);
  assert.equal(present.status, 1);
  assertNoTerminalForgery(present.out);
  assert.match(present.out, /does not allow the action/);

  // Pass-file agentId echoed by register.
  const owner = generateKeyPairSync('ed25519');
  const evilPassPath = join(dir, 'evil-pass.json');
  writeFileSync(evilPassPath, JSON.stringify({
    payload: { agentId: EVIL, communities: [GUILD] }
  }));
  const register = cli(['register',
    '--registry', join(dir, 'registry.json'),
    '--agent-id', AGENT_ID,
    '--owner-public-key', pubText(owner.publicKey),
    '--pass', evilPassPath]);
  assert.equal(register.status, 1);
  assertNoTerminalForgery(register.out);
  assert.match(register.out, /does not match --agent-id/);

  // Duplicate JSON key name echoed by readJson.
  const dupPath = join(dir, 'dup.json');
  const dupKey = JSON.stringify(EVIL);
  writeFileSync(dupPath, `{${dupKey}:1,${dupKey}:2}`);
  const dup = cli(['present', '--pass', dupPath,
    '--challenge', challengePath, '--agent-key', agentKeyPath]);
  assert.equal(dup.status, 1);
  assertNoTerminalForgery(dup.out);
  assert.match(dup.out, /duplicate key/);

  // Nonexistent path echoed by readJson.
  const missing = cli(['present', '--pass', join(dir, EVIL),
    '--challenge', challengePath, '--agent-key', agentKeyPath]);
  assert.equal(missing.status, 1);
  assertNoTerminalForgery(missing.out);
});

test('echo: verify-registry agent id and registry-loader errors are sanitized', () => {
  const dir = tmp();
  const registryPath = join(dir, 'registry.json');
  writeFileSync(registryPath,
    JSON.stringify({ version: 1, entries: [], revocations: [] }));
  const verify = cli(['verify-registry', '--registry', registryPath,
    '--guild', GUILD, '--agent', EVIL]);
  assert.equal(verify.status, 0);
  assertNoTerminalForgery(verify.out);
  assert.match(verify.out, /not registered/);

  // Error composed by the registry loader (preset echo), surfacing
  // through the CLI error boundary: newline forgery must die there
  // even though pass-cli did not compose the message.
  const badRegistryPath = join(dir, 'bad-registry.json');
  writeFileSync(badRegistryPath, JSON.stringify({
    version: 1, preset: EVIL, entries: [], revocations: []
  }));
  const bad = cli(['verify-registry', '--registry', badRegistryPath,
    '--guild', GUILD]);
  assert.equal(bad.status, 1);
  assertNoTerminalForgery(bad.out);
});

function setupRegistered(dir, registryName) {
  const ownerPrefix = join(dir, 'owner');
  const agentPrefix = join(dir, 'agent');
  const ownerOut = cli(['keygen', '--out', ownerPrefix]);
  const agentOut = cli(['keygen', '--out', agentPrefix]);
  assert.equal(ownerOut.status, 0, ownerOut.out);
  assert.equal(agentOut.status, 0, agentOut.out);
  const pub = out => /Public key \(give it to the admin to register\): (\S+)/
    .exec(out)[1];
  const passPath = join(dir, 'pass.json');
  const issue = cli(['issue', '--owner-key', `${ownerPrefix}.private.pem`,
    '--agent-id', AGENT_ID, '--agent-name', 'helper',
    '--agent-public-key', pub(agentOut.out), '--purpose', 'answer questions',
    '--community', GUILD, '--out', passPath]);
  assert.equal(issue.status, 0, issue.out);
  const registryPath = join(dir, registryName);
  const register = cli(['register', '--registry', registryPath,
    '--agent-id', AGENT_ID, '--owner-public-key', pub(ownerOut.out),
    '--pass', passPath]);
  assert.equal(register.status, 0, register.out);
  return { ownerPrefix, registryPath };
}

test('quoteArg: renew next commands double-quoted, safe to paste in cmd.exe', () => {
  const dir = tmp();
  // Spaces + & in the registry name, spaces + ; in the out name:
  // single quotes would NOT stop & / ; in cmd.exe.
  const { ownerPrefix, registryPath } =
    setupRegistered(dir, 'my reg & calc.json');
  const outPath = join(dir, 'new pass; calc.json');
  const renew = cli(['renew', '--registry', registryPath,
    '--agent-id', AGENT_ID, '--owner-key', `${ownerPrefix}.private.pem`,
    '--out', outPath]);
  assert.equal(renew.status, 0, renew.out);
  assert.ok(renew.out.includes(`--registry "${registryPath}"`), renew.out);
  assert.ok(renew.out.includes(`--pass "${outPath}"`), renew.out);
  assert.ok(!renew.out.includes(`'${registryPath}'`), renew.out);
  assert.ok(!renew.out.includes(`'${outPath}'`), renew.out);
});

test('quoteArg: unquotable values refuse before anything is written', () => {
  const dir = tmp();
  const { ownerPrefix, registryPath } =
    setupRegistered(dir, 'registry.json');
  // %VAR% expands in cmd.exe even inside double quotes.
  const evilRegistry = join(dir, 'reg%PATH%.json');
  copyFileSync(registryPath, evilRegistry);
  const outPath = join(dir, 'renewed.json');
  const renew = cli(['renew', '--registry', evilRegistry,
    '--agent-id', AGENT_ID, '--owner-key', `${ownerPrefix}.private.pem`,
    '--out', outPath, '--update-registry']);
  assert.equal(renew.status, 1);
  assert.match(renew.out, /cannot be quoted safely|無法安全引用/);
  assert.equal(existsSync(outPath), false,
    'refusal must happen before the renewed pass is written');

  // $ expands inside double quotes in PowerShell/bash.
  const renew2 = cli(['renew', '--registry', registryPath,
    '--agent-id', AGENT_ID, '--owner-key', `${ownerPrefix}.private.pem`,
    '--out', join(dir, 'renewed$(calc).json')]);
  assert.equal(renew2.status, 1);
  assert.equal(existsSync(join(dir, 'renewed$(calc).json')), false);

  // attest: unquotable --out refuses before the attestation file.
  const attesterPrefix = join(dir, 'attester');
  const owner2Prefix = join(dir, 'owner2');
  const agent2Prefix = join(dir, 'agent2');
  for (const prefix of [attesterPrefix, owner2Prefix, agent2Prefix]) {
    assert.equal(cli(['keygen', '--out', prefix]).status, 0);
  }
  const pubOf = prefix => {
    const out = cli(['keygen', '--out', `${prefix}-again`]).out;
    return /Public key \(give it to the admin to register\): (\S+)/
      .exec(out)[1];
  };
  const attestationOut = join(dir, 'att%PATH%.json');
  const attest = cli(['attest',
    '--attester-key', `${attesterPrefix}.private.pem`,
    '--pass-id', 'pass-redteam-1', '--agent-id', AGENT_ID,
    '--agent-public-key', pubOf(agent2Prefix),
    '--agent-name', 'helper', '--display-name', 'Example Support',
    '--purpose', 'official announcements',
    '--pack', 'official-announcements', '--community', GUILD,
    '--owner-public-key', pubOf(owner2Prefix),
    '--out', attestationOut]);
  assert.equal(attest.status, 1, attest.out);
  assert.match(attest.out, /cannot be quoted safely|無法安全引用/);
  assert.equal(existsSync(attestationOut), false);
});

test('warning truncation: priority warnings cannot be evicted by fake warnings', () => {
  const fake = Array.from({ length: 4 },
    (_, i) => `warning fake ${'x'.repeat(280)} ${i}`);
  const real = 'Warning: REAL degraded warning, do not allow';
  const out = truncatePreservingWarnings(fake, 1000, [real]);
  assert.ok(out.includes(real), out);
  assert.ok([...out].length <= 1000);
});

test('warning truncation: real Pass flow keeps official/degraded/retroactive warnings', () => {
  // Reachable path, run for real: max-length fake-warning agent
  // name + expired self-minted proof + malformed revocations +
  // stale clean record fill the field with warning-looking lines;
  // the system warnings appended by the card layer used to be
  // sliced off the end (degraded warning vanished entirely).
  const now = Date.now();
  const fake = 'warning '.repeat(12).trim();
  const owner = createPassOwner();
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId: AGENT_ID, agentDisplayName: fake,
    agentPublicKey: agent.publicKeyText, purpose: fake, tier: 3,
    ownerRef: owner.ownerRefFor(GUILD), issuerType: 'self',
    displayName: fake, identityVerified: false,
    permissionPack: 'official-announcements', communities: [GUILD],
    issuedAt: now - 10 * 86400000, expiresAt: now + 20 * 86400000,
    appealRoute: 'warning-note-warning'
  });
  const proof = agent.present(pass, createPassChallenge({
    communityId: GUILD, action: 'public-reply', now: now - 3600000
  }), { now: now - 3600000 });
  const registry = parsePassRegistry({
    version: 1, preset: 'general',
    revocations: [{ passId: ' x ' }, { passId: 123 }, '  ',
      { passId: 'y', ownerFingerprint: 'bad' }],
    entries: [{
      agentId: AGENT_ID, ownerPublicKey: pubText(owner.publicKey),
      pass, proof, cleanRecord: true,
      cleanRecordAt: new Date(now - 90 * 86400000).toISOString(),
      violations: 5
    }]
  });
  const result = evaluateJoinPass(registry, {
    agentId: AGENT_ID, guildId: GUILD, now,
    state: emptyPassState(), isBot: true
  });
  const card = buildCard(
    { user: { id: AGENT_ID, username: 'Discord Official Support',
      global_name: 'Discord Official Support', bot: true } },
    {}, { recommendedAction: 'review', trustScore: 0, reasons: [] },
    now,
    { ...result, officialNameWarning: true, degraded: true,
      retroactiveAlert: { textEn: 'x', textZh: 'x' } },
    'en');
  const field = card.embeds[0].fields
    .find(f => /VERANTH Pass/.test(f.name));
  assert.ok(field, JSON.stringify(card.embeds[0].fields));
  assert.ok([...field.value].length <= 1000, field.value);
  assert.match(field.value,
    /name of this account looks official, but authorization is not proven \(or identity is not third-party proven\)/);
  assert.match(field.value,
    /same-owner pass accounts joining together have hit the alert threshold/);
  assert.match(field.value,
    /pass registry cannot be read right now[\s\S]*do not allow based on this card alone/);
});

test('warning truncation: official-name reason survives six reasons + bot + pending', () => {
  const codes = ['cadence-regular', 'low-entropy', 'content-similar',
    'template-family', 'sync-activity', 'network-cluster'];
  const card = buildCard(
    { user: { id: AGENT_ID, username: 'Discord Official Support',
      global_name: 'Discord Official Support', bot: true } },
    { _meta: { isBot: true, pending: true, joins10m: 9 } },
    { recommendedAction: 'review', trustScore: 0,
      reasons: codes.map(code => ({ code })) },
    Date.now(), null, 'en');
  const reasons = card.embeds[0].fields
    .find(f => /Reasons/.test(f.name));
  assert.ok(reasons, JSON.stringify(card.embeds[0].fields));
  assert.match(reasons.value, /Warning: the name looks official/);
});
