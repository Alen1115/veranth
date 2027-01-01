// Audit 2027-01-01 regression tests (written by Muse): Portable
// Pass issued-challenge binding, Unicode validation, state-file
// ignore coverage, SECURITY/docs honesty bundle, and supply-chain
// pinning. Surfaces: src/pass.js, src/validate.js, schemas, docs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPassOwner, createPassAgent, createPassChallenge,
  verifyPassPresentation, validateAccount
} from '../src/index.js';
import {
  hasUnsafeTextChars, confusableSkeleton, findConfusableIdCollisions
} from '../src/validate.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const DAY = 86400000;
const COMMUNITY = 'discord-demo';

function passSetup() {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const now = Date.now();
  const pass = owner.issue({
    agentId: 'helper-1', agentDisplayName: 'Helper',
    agentPublicKey: agent.publicKey, purpose: 'Answer questions',
    tier: 2, permissionPack: 'community-helper',
    communities: [COMMUNITY], ownerRef: owner.ownerRefFor(COMMUNITY),
    issuedAt: now - 14 * DAY
  });
  const challenge = createPassChallenge({
    communityId: COMMUNITY, action: 'public-reply', now });
  const proof = agent.present(pass, challenge, { now });
  const record = {
    nonce: challenge.nonce, communityId: COMMUNITY,
    action: 'public-reply', agentId: 'helper-1',
    issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt
  };
  const verify = (issuedNonces, consumedNonces = new Set()) =>
    verifyPassPresentation(pass, proof, {
      expectedAgentId: 'helper-1', communityId: COMMUNITY,
      action: 'public-reply', now, revocations: [],
      ownerPublicKey: owner.publicKey, consumedNonces, issuedNonces,
      firstSeenAt: now - 14 * DAY
    });
  return { owner, agent, pass, challenge, proof, record, verify, now };
}
const codes = (r) => r.reasons.map((x) => x.code);

// --- Finding 14 (audit 13): issuedNonces must bind the challenge ---

test('audit14: full challenge record (ISO or ms) verifies', () => {
  const { record, verify, challenge } = passSetup();
  assert.equal(verify([record]).status, 'verified');
  const msRecord = {
    nonce: challenge.nonce, communityId: COMMUNITY,
    action: 'public-reply', agentId: 'helper-1',
    issuedAtMs: Date.parse(challenge.issuedAt),
    expiresAtMs: Date.parse(challenge.expiresAt)
  };
  assert.equal(verify([msRecord]).status, 'verified');
});

test('audit14: bare nonce Set/array fails closed as unbound, nonce not consumed', () => {
  const { challenge, verify } = passSetup();
  for (const issued of [new Set([challenge.nonce]), [challenge.nonce]]) {
    const consumed = new Set();
    const r = verify(issued, consumed);
    assert.equal(r.status, 'invalid');
    assert.ok(codes(r).includes('pass-issued-challenge-unbound'), codes(r));
    assert.equal(consumed.size, 0, 'unbound proof must not consume the nonce');
  }
});

test('audit14: incomplete or mismatched records are unbound, never verified', () => {
  const { record, verify, now } = passSetup();
  const variants = [
    { nonce: record.nonce },
    { nonce: record.nonce, communityId: COMMUNITY, action: 'public-reply', agentId: 'helper-1' }, // no expiry
    { ...record, agentId: 'someone-else' },
    { ...record, communityId: 'other-guild' },
    { ...record, action: 'post-links-public' },
    { ...record, expiresAt: new Date(now + 240000).toISOString() },
    { ...record, issuedAt: new Date(now - 60000).toISOString() }
  ];
  for (const v of variants) {
    const r = verify([v]);
    assert.equal(r.status, 'invalid', JSON.stringify(v));
    assert.ok(codes(r).includes('pass-issued-challenge-unbound'), codes(r));
  }
});

test('audit14: empty issued list is explicit none (not-issued, not unbound)', () => {
  const { verify } = passSetup();
  for (const issued of [[], new Set()]) {
    const r = verify(issued);
    assert.equal(r.status, 'invalid');
    assert.ok(codes(r).includes('pass-challenge-not-issued'), codes(r));
  }
});

// --- Finding 15 (audit 14): Unicode validation ---

test('audit15: bidi/format/tag characters are rejected in ids and names', () => {
  const bad = ['\u2066', '\u2069', '\u061c', '\u180e', '\u00ad',
    '\u034f', '\u{e0001}', '\u{e0041}', '\ufe00', '\u2060', '\u2064',
    '\u202e', '\u200b', '\u2800', '\u3164', '\ufff9'];
  for (const ch of bad) {
    assert.equal(hasUnsafeTextChars(`a${ch}b`), true,
      `U+${ch.codePointAt(0).toString(16)} must be unsafe`);
    const r = validateAccount({
      id: `user${ch}1`, displayName: 'x', signals: {} });
    assert.equal(r.ok, false, `id with U+${ch.codePointAt(0).toString(16)}`);
  }
});

test('audit15: normal emoji, presentation selector, and emoji ZWJ pass', () => {
  const good = ['\u{1F600}', '\u2764\ufe0f', 'xiaoan \u{1F600}',
    '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}',
    '\u{1F3F3}\ufe0f\u200d\u{1F308}',
    '\u{1F469}\u{1F3FD}\u200d\u{1F4BB}', 'caf\u00e9', '\u5c0f\u5b89'];
  for (const v of good) {
    assert.equal(hasUnsafeTextChars(v), false, JSON.stringify(v));
  }
  // Standalone/doubled selector and letter-splitting ZWJ stay rejected.
  for (const v of ['\ufe0f', 'a \ufe0f', '\u2764\ufe0f\ufe0f', 'a\u200db']) {
    assert.equal(hasUnsafeTextChars(v), true, JSON.stringify(v));
  }
  const r = validateAccount({
    id: 'xiaoan42', displayName: '\u5c0f\u5b89 \u2764\ufe0f', signals: {} });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

test('audit15: schemas mirror the expanded unsafe set', () => {
  const schema = JSON.parse(read('schemas/account.schema.json'));
  const idRe = new RegExp(schema.properties.id.pattern);
  for (const v of ['a\u2066b', 'a\u061cb', 'a\u00adb', 'a\u{e0001}b',
      'a \ufe0f', '\ufe0f']) {
    assert.equal(idRe.test(v), false, JSON.stringify(v));
  }
  for (const v of ['admin', 'xiaoan42', '\u2764\ufe0f']) {
    assert.equal(idRe.test(v), true, JSON.stringify(v));
  }
  for (const name of ['account', 'agent-authorization',
      'community-agent-pass', 'event', 'feedback']) {
    const text = read(`schemas/${name}.schema.json`);
    assert.ok(text.includes('\\\\u2060-\\\\u206f'), `${name}: isolates covered`);
    assert.ok(text.includes('\\\\udb40'), `${name}: tag chars covered`);
  }
});

test('audit15: confusable skeleton folds look-alikes; reserved names warn', () => {
  assert.equal(confusableSkeleton('\u0430dmin'), 'admin');
  assert.equal(confusableSkeleton('ADMIN'), 'admin');
  assert.equal(confusableSkeleton('adm1n'), 'admin');
  assert.deepEqual(
    findConfusableIdCollisions(['admin', '\u0430dmin', 'ADMIN', 'bob']),
    [{ skeleton: 'admin', ids: ['admin', '\u0430dmin', 'ADMIN'] }]);
  const r = validateAccount({
    id: '\u0430dmin', displayName: 'x', signals: {} });
  assert.equal(r.ok, true, 'confusable id stays distinct and valid');
  assert.ok(r.warnings.some((w) => w.path === 'id' &&
    /confusable/.test(w.message)), JSON.stringify(r.warnings));
  const clean = validateAccount({
    id: 'xiaoan42', displayName: 'Xiao An', signals: {} });
  assert.deepEqual(clean.warnings, []);
});

// --- Finding 4 (audit 4): state/generated files ignored ---

// Minimal gitignore/dockerignore matcher for the pattern shapes this
// repo uses: no-slash basename globs, **/ prefixes, dir/ prefixes,
// trailing-* suffixes, and ! negations (last match wins).
function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; }
      else re += '[^/]*';
    } else if ('.+^${}()|[]\\'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp(`^${re}$`);
}
function isIgnored(ignoreText, path) {
  let ignored = false;
  for (const rawLine of ignoreText.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const negated = line.startsWith('!');
    const pattern = negated ? line.slice(1) : line;
    const target = pattern.includes('/')
      ? path : path.split('/').pop();
    if (globToRegExp(pattern.replace(/\/$/, '')).test(target) ||
        (pattern.endsWith('/') && path.startsWith(pattern))) {
      ignored = !negated;
    }
  }
  return ignored;
}

test('audit4: documented state defaults and generated files are ignored', () => {
  const envExample = read('bot/.env.example');
  const defaults = [...envExample.matchAll(
    /^#?VERANTH_[A-Z_]*(?:FILE|REGISTRY)=\.\/([a-z0-9-]+\.json)/gm)]
    .map((m) => m[1]);
  assert.ok(defaults.length >= 6,
    `expected documented defaults, got ${defaults}`);
  const generated = ['pass.json', 'proof.json', 'challenge.json',
    'attestation.json', 'draft.json'];
  for (const file of ['.gitignore', '.dockerignore']) {
    const text = read(file);
    for (const name of [...defaults, ...generated]) {
      for (const path of [name, `bot/${name}`]) {
        assert.equal(isIgnored(text, path), true,
          `${file} must ignore ${path}`);
      }
    }
  }
  const gitignore = read('.gitignore');
  assert.equal(isIgnored(gitignore, 'schemas/feedback.schema.json'), false);
  assert.equal(isIgnored(gitignore, 'examples/veranth-pass/pass.json'), false);
});

// --- Findings 3 + 17 (audit 3 + 16): docs honesty bundle ---

test('audit3: SECURITY/ARCHITECTURE distinguish self-hosted from official bot', () => {
  const en = read('SECURITY.md');
  assert.match(en, /Official hosted bot/);
  assert.match(en, /operator \*\*does\*\*/);
  assert.match(en, /`bot\/`/);
  assert.doesNotMatch(en, /runs no hosted service/);
  assert.match(en, /0.14.x/);
  const zh = read('SECURITY.zh-TW.md');
  assert.match(zh, /官方託管 bot/);
  assert.match(zh, /`bot\/`/);
  assert.doesNotMatch(zh, /無託管服務/);
  assert.match(read('ARCHITECTURE.md'), /Stale-status warning/);
  assert.match(read('ARCHITECTURE.zh-TW.md'), /過時狀態警告/);
});

test('audit17: README garbles and stale version surfaces are gone', () => {
  const readme = read('README.md');
  assert.doesNotMatch(readme, /there is no\s*\n?>?\s*official hosted bot is live/);
  assert.doesNotMatch(readme, /hosted official bot/);
  for (const doc of ['home.html', 'BENCHMARK.md', 'BENCHMARK.zh-TW.md',
      'examples/README.md']) {
    assert.doesNotMatch(read(doc), /v0\.11\.0/, `${doc}: stale version`);
  }
  assert.match(read('home.html'), /v0.14.1 · Supply-chain pin/);
});

test('audit17: known-rules floor numbers agree (cells of 3, not groups of 5)', () => {
  for (const doc of ['README.md', 'docs/API.md', 'docs/DEVELOPER.md',
      'docs/QUICKSTART.md', 'docs/INDEX.md', 'home.html']) {
    assert.doesNotMatch(read(doc), /groups of 5|five or fewer/,
      `${doc}: stale floor`);
  }
  for (const doc of ['README.zh-TW.md', 'docs/API.zh-TW.md',
      'docs/DEVELOPER.zh-TW.md', 'docs/QUICKSTART.zh-TW.md']) {
    assert.doesNotMatch(read(doc), /5 人以下|五人以下/,
      `${doc}: stale floor`);
  }
  assert.match(read('README.md'), /cells of 3 or fewer/);
  assert.match(read('README.md'), /cells\s*\n?of 4 or more are challenged/);
});

test('audit17: privacy signal list is complete EN/ZH', () => {
  for (const term of ['pending', 'public_flags', 'global display name',
      'discriminator']) {
    assert.ok(read('docs/PRIVACY.md').includes(term), `PRIVACY.md: ${term}`);
    assert.ok(read('docs/PRIVACY.zh-TW.md').includes(
      term === 'global display name' ? '全域顯示名稱' : term),
      `PRIVACY.zh-TW.md: ${term}`);
  }
});

test('audit17: Simple Pass caps/truncation/trimming documented EN/ZH', () => {
  const en = read('docs/OFFICIAL_BOT.md');
  assert.match(en, /100 active Simple Passes/);
  assert.match(en, /1,950 characters/);
  assert.match(en, /80 days left plus 30 new days becomes 90/);
  assert.match(en, /Administrator permission required/);
  const zh = read('docs/OFFICIAL_BOT.zh-TW.md');
  assert.match(zh, /100 張有效簡單 Pass/);
  assert.match(zh, /1,950 字/);
  assert.match(zh, /80 天再加 30 天會變 90 天/);
  assert.match(zh, /需要\*\*「管理員」權限\*\*/);
});

test('audit17: home demo static scores match the demo script (parity)', () => {
  const home = read('home.html');
  assert.match(home, /illustrative practice values, not live engine output/);
  const scriptScores = home.match(
    /human: \{name:"xiaoan42", cls:"allow", scores:\[(\d+),(\d+),(\d+)\]/);
  assert.ok(scriptScores, 'demo script human case present');
  const staticScores = [...home.matchAll(
    /<div class="score"><b>(\d+)<\/b>/g)].map((m) => m[1]);
  assert.deepEqual(staticScores.slice(0, 3),
    [scriptScores[1], scriptScores[2], scriptScores[3]]);
  assert.ok(home.includes(
    `trust ${scriptScores[1]}, bot-like ${scriptScores[2]}, ` +
    `coordinated risk ${scriptScores[3]}`),
    'real-card alt text scores match demo human case');
});

// --- Finding 18 (audit 17): supply-chain pinning + Docker state ---

test('audit18: actions and npm are pinned; Docker state dir is writable', () => {
  for (const wf of ['.github/workflows/ci.yml',
      '.github/workflows/publish.yml']) {
    const text = read(wf);
    const uses = [...text.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
    assert.ok(uses.length >= 2, wf);
    for (const u of uses) {
      assert.match(u, /^actions\/(checkout|setup-node)@[0-9a-f]{40}$/,
        `${wf}: ${u} must be SHA-pinned`);
    }
  }
  const publish = read('.github/workflows/publish.yml');
  assert.doesNotMatch(publish, /npm@latest/);
  assert.match(publish, /npm install -g npm@\d+\.\d+\.\d+/);
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile,
    /FROM node:22\.\d+\.\d+-alpine[\d.]+@sha256:[0-9a-f]{64}/);
  assert.match(dockerfile, /chown node:node \/app\/bot \/app\/data/);
  assert.match(dockerfile, /USER node/);
  assert.match(read('docs/CLOUD_DEPLOY.md'), /\/app\/data/);
  assert.match(read('docs/CLOUD_DEPLOY.zh-TW.md'), /\/app\/data/);
});
