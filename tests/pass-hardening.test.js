// v0.7.6 audit regressions (written by Muse): official-name
// impersonation wordlist/confusables, pass-cli printed-command
// shell quoting, npm tarball contents, shared canonical JSON,
// public exports for bot-used pass helpers, huge-key pass scan
// bound, card bare-domain neutralization, hashIdentifier salt
// strength. No network, no real Discord.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateKeyPairSync, verify as cryptoVerify
} from 'node:crypto';
import {
  createPassOwner, createPassAgent, createPassChallenge, issuePass,
  derivePairwiseOwnerRef, verifyPassPresentation,
  formatPassAdminCard, hashIdentifier, issueAgentCredential,
  isOfficialImpersonationName, isPassId, normalizePassId
} from '../src/index.js';
import {
  isOfficialImpersonationName as passOfficialName,
  isPassId as passIsPassId, normalizePassId as passNormalizePassId
} from '../src/pass.js';
import { canonicalJson } from '../src/internal.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'bot', 'pass-cli.js');
const COMMUNITY = 'discord-demo';

// --- item 14c: hashIdentifier salt strength ------------------------
// First in the file: the weak-salt warning fires once per process,
// so this test must be the first weak-salt call in this process.
test('v076-14c: hashIdentifier warns once under 32-byte salt, refuses patterned salt', async () => {
  const warnings = [];
  const onWarning = warning => warnings.push(warning);
  process.on('warning', onWarning);
  try {
    const weak = '0123456789abcdefXYZ!'; // 20 bytes, varied
    assert.match(hashIdentifier('203.0.113.10', { salt: weak }), /^h_/);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].code, 'VERANTH_WEAK_HASH_SALT');
    // Once per process: a second weak call does not warn again,
    // and a 32+ byte salt never warns.
    hashIdentifier('203.0.113.10', { salt: weak });
    hashIdentifier('203.0.113.10', {
      salt: 'a-32-plus-byte-random-salt-value!!'
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(warnings.length, 1);
  } finally {
    process.removeListener('warning', onWarning);
  }
  // Length without entropy is refused, not warned about.
  assert.throws(() => hashIdentifier('x', {
    salt: 'abcdefghabcdefghabcdefghabcdefgh'
  }), TypeError);
  assert.throws(() => hashIdentifier('x', {
    salt: '0123456789abcdef0123456789abcdef'
  }), TypeError);
  assert.throws(() => hashIdentifier('x', { salt: 'short' }), TypeError);
});

// --- item 4: official-name impersonation ---------------------------
test('v076-4: impersonation terms, multilingual official, confusables flag', () => {
  const flagged = [
    // Audit-named bypasses
    'Discord Staff', '客服中心', '版主助手', '客服小幫手', '版務團隊',
    // Multilingual "official / admin / moderator / customer service"
    '공식 운영팀', '고객센터', 'Equipo Oficial', 'Offizielles Team',
    '公式ヘルパー', '公式アカウント', '運営チーム', 'Équipe Officielle',
    'Moderador Oficial', 'Kundenservice Bot', 'официальный',
    'επίσημος', 'Resmi Ekip', 'chính thức', 'quản trị viên',
    'ผู้ดูแลระบบ', 'आधिकारिक', 'حساب رسمي', 'Customer Support',
    'Tech Support', 'Support Team', 'Support Bot', 'Mod Helper',
    'DiscordMod', 'Verified Helper', 'm0d team',
    // Homoglyphs (Greek/Cyrillic look-alikes) and leet
    'οfficial', 'admιn', 'οffіcіаl', 'systεm', 'аdmin', '0ff1c14l',
    'off|cial', 'officia!', 'adm!n', 'DiscordStaff',
    // Repeated-letter padding
    'offficial', 'staaff', 'offiicial helper',
    // Disclaimer does not launder a real claim
    'Official Support (unofficial)', '官方客服（非官方）',
    '公式計算客服', 'badmintonadmin', 'systematicadmin'
  ];
  for (const name of flagged) {
    assert.equal(isOfficialImpersonationName(name), true, name);
  }
});

test('v076-4: legitimate names are not flagged', () => {
  const spared = [
    'unofficial helper', '非官方小幫手', '非官方粉絲站', '非公式ヘルパー',
    'Equipo Inoficial', '비공식 팬', 'Inoffizieller Fan',
    'badminton_fan', 'systematic', 'Flagstaff Fan', 'Stafford',
    'staffy lover', 'supporter', 'Supportive Friend',
    'Example Support', 'unverified fan', '公式計算ヘルパー', '公式集',
    'Modern Model', 'mei_ling', '攻略小幫手', '小幫手', 'Helper',
    'रश्मी', 'Node Helper'
  ];
  for (const name of spared) {
    assert.equal(isOfficialImpersonationName(name), false, name);
  }
  // Issuance: flagged names refused, spared names issue fine.
  const owner = createPassOwner();
  const agent = createPassAgent();
  const base = {
    agentId: 'a1', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', tier: 1, permissionPack: 'public-qa',
    communities: [COMMUNITY], ownerRef: owner.ownerRefFor(COMMUNITY)
  };
  for (const agentDisplayName of
    ['Discord Staff', '客服中心小幫手', '공식 헬퍼', 'οfficial Helper']) {
    assert.throws(() => owner.issue({ ...base, agentDisplayName }),
      /must not contain/, agentDisplayName);
  }
  for (const agentDisplayName of
    ['Example Support', 'Flagstaff Helper', 'unofficial helper']) {
    assert.ok(owner.issue({ ...base, agentDisplayName }).payload,
      agentDisplayName);
  }
});

// --- item 5: pass-cli printed-command shell quoting ----------------
test('v076-5: renew next-step commands quote or refuse shell metacharacters', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-v076-cli-'));
  const agentId = '222222222222222222'; // registry requires digits
  const { publicKey: ownerPublicKey, privateKey: ownerPrivateKey } =
    generateKeyPairSync('ed25519');
  const agent = createPassAgent();
  const mkRegistry = (community, regDir) => {
    const pass = issuePass({
      agentId, agentDisplayName: '攻略小幫手',
      agentPublicKey: agent.publicKeyText, purpose: '公開回答攻略問題',
      tier: 2, permissionPack: 'community-helper',
      communities: [community],
      ownerRef: derivePairwiseOwnerRef(ownerPublicKey, community),
      issuedAt: Date.now() - 14 * 86400000
    }, ownerPrivateKey);
    mkdirSync(regDir, { recursive: true });
    const registryPath = join(regDir, 'veranth-passes.json');
    writeFileSync(registryPath, JSON.stringify({
      version: 1, preset: 'general', revocations: [],
      entries: [{
        agentId,
        ownerPublicKey: ownerPublicKey
          .export({ type: 'spki', format: 'der' }).toString('base64url'),
        pass
      }]
    }));
    return registryPath;
  };
  writeFileSync(join(dir, 'owner.private.pem'),
    ownerPrivateKey.export({ type: 'pkcs8', format: 'pem' }));

  // Unquotable values ($ expands inside double quotes in
  // PowerShell/sh; % in cmd.exe; ! in bash/cmd): a pass whose
  // communityId carries command substitution, plus $ in the
  // registry and --out paths. No quoting makes these safe in
  // cmd.exe, PowerShell, and bash at once, so renew REFUSES
  // before writing anything instead of printing a command an
  // admin might paste (red-team residual, written by Muse).
  const badRegistry = mkRegistry('$(touch pwned);x', join(dir, 'reg $(x)'));
  const refused = spawnSync(process.execPath, [CLI, 'renew',
    '--registry', badRegistry, '--agent-id', agentId,
    '--owner-key', 'owner.private.pem', '--out', 'renewed $(x).json'],
    { cwd: dir, encoding: 'utf8' });
  const refusedOut = `${refused.stdout ?? ''}${refused.stderr ?? ''}`;
  assert.notEqual(refused.status, 0, refusedOut);
  assert.match(refusedOut, /cannot be quoted safely|無法安全引用/);
  assert.equal(existsSync(join(dir, 'renewed $(x).json')), false);
  assert.equal(existsSync(join(dir, 'pwned')), false);

  // Quotable metacharacters (space, semicolon, parentheses) are
  // double-quoted in the printed commands, safe to paste.
  const goodRegistry = mkRegistry('guild-1', join(dir, 'reg dir;v2'));
  const result = spawnSync(process.execPath, [CLI, 'renew',
    '--registry', goodRegistry, '--agent-id', agentId,
    '--owner-key', 'owner.private.pem', '--out', 'renewed (v2).json'],
    { cwd: dir, encoding: 'utf8' });
  const out = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  assert.equal(result.status, 0, out);
  assert.ok(out.includes('--community guild-1'), out);
  assert.ok(out.includes('--pass "renewed (v2).json"'), out);
  assert.ok(out.includes(`--registry "${goodRegistry}"`), out);
  // Pasting line 1 into a POSIX shell must not execute the
  // semicolon as a command separator (the CLI itself then refuses
  // the challenge/registry shape, which is fine; what matters is
  // nothing extra ran).
  const line = out.split('\n').find(l => l.startsWith('1. node '));
  assert.ok(line, out);
  const pasted = line.slice('1. '.length)
    .replace('bot/pass-cli.js', CLI);
  spawnSync('sh', ['-c', pasted], { cwd: dir, encoding: 'utf8' });
  assert.equal(existsSync(join(dir, 'pwned')), false);
  assert.equal(existsSync(join(dir, 'v2')), false);
});

// --- item 8: npm tarball -------------------------------------------
test('v076-8: npm tarball excludes repo-only src files, imports resolve in-package', (t) => {
  const result = spawnSync('npm', ['pack', '--dry-run', '--json'],
    { cwd: ROOT, encoding: 'utf8' });
  if (result.error?.code === 'ENOENT') {
    t.skip('npm not available in this environment');
    return;
  }
  assert.equal(result.status, 0, result.stderr);
  // npm <=11 prints an array of pack results; npm 12 prints an
  // object keyed by package name. Accept both shapes.
  const parsed = JSON.parse(result.stdout);
  const pack = Array.isArray(parsed) ? parsed[0] : Object.values(parsed)[0];
  assert.ok(pack && Array.isArray(pack.files),
    `unexpected npm pack --json output: ${result.stdout.slice(0, 200)}`);
  const packed = new Set(pack.files.map(f => f.path));
  assert.equal(packed.has('src/benchmark.js'), false);
  assert.equal(packed.has('src/sync-dashboard-engine.js'), false);
  assert.equal(packed.has('src/internal.js'), true);
  assert.equal(packed.has('src/index.js'), true);
  // Every relative import of every packed src file resolves to a
  // file inside the tarball (no ../bot/... escapes).
  for (const path of packed) {
    if (!path.startsWith('src/') || !path.endsWith('.js')) continue;
    const source = readFileSync(join(ROOT, path), 'utf8');
    for (const match of source.matchAll(
      /(?:from\s+|import\s*\(\s*)'(\.[^']+)'/g)) {
      const resolved = posix.normalize(
        posix.join(posix.dirname(path), match[1]));
      assert.ok(packed.has(resolved),
        `${path} imports ${match[1]} -> ${resolved}, not in tarball`);
    }
  }
});

// --- item 13: shared canonical JSON + public exports ---------------
test('v076-13: canonicalJson is byte-identical to the pre-refactor form', () => {
  // Reference copy of the implementation that used to be
  // duplicated in src/agent.js and src/pass.js.
  const reference = value => {
    if (value === null || typeof value !== 'object') {
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      return '[' + value.map(reference).join(',') + ']';
    }
    return '{' + Object.keys(value).sort()
      .map(k => JSON.stringify(k) + ':' + reference(value[k]))
      .join(',') + '}';
  };
  const samples = [
    null, true, 42, 'text', '中文 "quoted" \\ \n', [],
    [1, 'a', [null, { b: 2, a: 1 }]],
    { z: 1, a: { d: [3, 2], c: 'x' }, m: null },
    { passId: '證-1', tier: 3, scopes: ['public-reply'] }
  ];
  for (const sample of samples) {
    assert.equal(canonicalJson(sample), reference(sample));
  }
  // Signatures produced through the shared module verify against
  // bytes built with the reference implementation: agent
  // credential and pass payload alike.
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const credential = issueAgentCredential({
    principalId: 'owner-1', agentId: 'agent-1', scopes: ['public-reply'],
    expiresAt: new Date(Date.now() + 86400000).toISOString()
  }, privateKey);
  assert.ok(cryptoVerify(null,
    Buffer.from('veranth.agent-authorization.v1\n' +
      reference(credential.payload)),
    publicKey,
    Buffer.from(credential.signature.value, 'base64url')));
  const owner = createPassOwner();
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId: 'a1', agentDisplayName: 'Helper',
    agentPublicKey: agent.publicKey, purpose: 'Answer questions',
    tier: 1, permissionPack: 'public-qa', communities: [COMMUNITY],
    ownerRef: owner.ownerRefFor(COMMUNITY)
  });
  assert.ok(cryptoVerify(null,
    Buffer.from('community-agent-pass.v1\n' + reference(pass.payload)),
    owner.publicKey,
    Buffer.from(pass.signature.value, 'base64url')));
});

test('v076-13: bot-used pass helpers are public exports, types in sync', () => {
  assert.equal(isOfficialImpersonationName, passOfficialName);
  assert.equal(isPassId, passIsPassId);
  assert.equal(normalizePassId, passNormalizePassId);
  assert.equal(isPassId('證-1'), true);
  assert.equal(isPassId('a@b.example', { forIssue: true }), false);
  assert.equal(isPassId(' padded '), false);
  assert.equal(normalizePassId('cafe\u0301'), 'café');
  const dts = readFileSync(join(ROOT, 'src', 'index.d.ts'), 'utf8');
  for (const name of
    ['isOfficialImpersonationName', 'isPassId', 'normalizePassId']) {
    assert.match(dts, new RegExp(`export function ${name}\\b`), name);
  }
});

// --- item 14a: huge-key pass scan bound ----------------------------
test('v076-14a: huge-key pass object refused without full enumeration', () => {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId: 'a1', agentDisplayName: 'Helper',
    agentPublicKey: agent.publicKey, purpose: 'Answer questions',
    tier: 1, permissionPack: 'public-qa', communities: [COMMUNITY],
    ownerRef: owner.ownerRefFor(COMMUNITY)
  });
  const verify = candidate => verifyPassPresentation(candidate, null, {
    expectedAgentId: 'a1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    revocations: [], consumedNonces: new Set(),
    issuedNonces: new Set()
  });
  // Proxy with 100k keys: enumeration must stop at the cap, not
  // walk every key (descriptor calls stay in the low hundreds).
  let descriptorCalls = 0;
  const manyKeys = Array.from({ length: 100000 }, (_, i) => `k${i}`);
  const hostile = new Proxy({}, {
    ownKeys: () => manyKeys,
    getOwnPropertyDescriptor: () => {
      descriptorCalls += 1;
      return { enumerable: true, configurable: true, value: 1 };
    },
    get: () => 1
  });
  assert.equal(verify(hostile).status, 'invalid');
  assert.ok(descriptorCalls < 1000,
    `descriptor calls: ${descriptorCalls}`);
  // Plain huge objects, outer and nested, are malformed too.
  const hugeOuter = { ...pass };
  for (let i = 0; i < 200000; i += 1) hugeOuter[`x${i}`] = i;
  assert.equal(verify(hugeOuter).status, 'invalid');
  const hugeNested = structuredClone(pass);
  for (let i = 0; i < 200000; i += 1) {
    hugeNested.payload[`x${i}`] = i;
  }
  assert.equal(verify(hugeNested).status, 'invalid');
  // The untouched pass still verifies through the same path
  // (declared-only without proof, but never "invalid" for shape).
  assert.notEqual(verify(pass).status, 'invalid');
});

// --- item 14b: card bare-domain neutralization ---------------------
test('v076-14b: bare domains broken on card and refused at issuance', () => {
  const owner = createPassOwner();
  const claim = {
    proofLevel: 'self-declared',
    payload: {
      agentId: 'evil-1',
      agentDisplayName: 'Helper evil.com/phish sub.evil.example/x'
    }
  };
  const res = verifyPassPresentation(claim, null, {
    expectedAgentId: 'evil-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    revocations: [], consumedNonces: new Set(),
    issuedNonces: new Set()
  });
  const card = formatPassAdminCard({ verification: res });
  assert.ok(!card.includes('evil.com'), card);
  assert.ok(!card.includes('evil.example'), card);
  assert.ok(card.includes('evil\u200b.com/phish'), card);
  // Issuance refuses bare domains in name/purpose, while ordinary
  // dotted words stay issuable.
  const agent = createPassAgent();
  const base = {
    agentId: 'a1', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', tier: 1, permissionPack: 'public-qa',
    communities: [COMMUNITY], ownerRef: owner.ownerRefFor(COMMUNITY)
  };
  assert.throws(() => owner.issue({
    ...base, agentDisplayName: 'Helper', purpose: 'see evil.com/phish'
  }), TypeError);
  assert.throws(() => owner.issue({
    ...base, agentDisplayName: 'evil.com helper'
  }), TypeError);
  assert.ok(owner.issue({
    ...base, agentDisplayName: 'Dr.Smith Helper',
    purpose: 'Answer Node.js questions'
  }).payload);
});
