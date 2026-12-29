// bot/examples language (written by Muse): VERANTH_LOCALE env,
// English by default, zh-TW Chinese, illegal values fail loudly.
// Pass CLI prints the English card by default, private-key labels
// are English by default, success lines follow the locale, and
// bilingual errors put the chosen locale first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  localeFromEnv, bilingualMessage, localizeBilingualMessage
} from '../bot/i18n.js';
import {
  alignPassCardText, honestPassCardText, buildCard
} from '../bot/card.js';
import { runPassCli } from '../bot/pass-cli.js';
import {
  createBotPassRegistry, passOwnerFingerprint, passStateFilePath
} from '../bot/pass-registry.js';
import {
  createPassOwner, createPassAgent, createPassChallenge
} from '../src/pass.js';

const ROOT = new URL('..', import.meta.url);
const CJK = /[\u3400-\u9fff]/;
const runNode = (path, locale) => {
  const env = { ...process.env };
  delete env.VERANTH_LOCALE;
  delete env.VERANTH_HASH_SALT;
  delete env.VERANTH_MODE;
  delete env.VERANTH_FAIL_MODE;
  if (locale !== undefined) env.VERANTH_LOCALE = locale;
  return spawnSync(process.execPath, [path],
    { cwd: ROOT, env, encoding: 'utf8', timeout: 60000 });
};

test('localeFromEnv: en default, zh-TW selectable, illegal is loud', () => {
  assert.equal(localeFromEnv({}), 'en');
  assert.equal(localeFromEnv({ VERANTH_LOCALE: '' }), 'en');
  assert.equal(localeFromEnv({ VERANTH_LOCALE: 'zh-TW' }), 'zh-TW');
  assert.equal(localeFromEnv({ VERANTH_LOCALE: 'ZH_tw' }), 'zh-TW');
  assert.equal(localeFromEnv({ VERANTH_LOCALE: 'en-US' }), 'en');
  assert.throws(() => localeFromEnv({ VERANTH_LOCALE: 'fr' }),
    /VERANTH_LOCALE must be en.*zh-TW/s);
});

test('bilingual errors put the chosen locale first', () => {
  const en = bilingualMessage('en', 'English error.', '中文錯誤。');
  assert.ok(en.indexOf('English error.') < en.indexOf('中文錯誤。'), en);
  const zh = bilingualMessage('zh-TW', 'English error.', '中文錯誤。');
  assert.ok(zh.indexOf('中文錯誤。') < zh.indexOf('English error.'), zh);
  assert.match(zh, /\(EN: English error\.\)/);
  const legacy = '中文錯誤。(EN: English error.)';
  assert.equal(localizeBilingualMessage(legacy, 'zh-TW'),
    '中文錯誤。 (EN: English error.)');
  assert.ok(localizeBilingualMessage(legacy, 'en')
    .startsWith('English error.'));
  assert.equal(localizeBilingualMessage('plain', 'en'), 'plain');
});

const EXAMPLES = [
  'examples/web-signup/index.js',
  'examples/discord-join/index.js',
  'examples/agent-authorization/index.js',
  'examples/veranth-pass/index.js',
  'examples/signal-pipeline/index.js'
];

test('examples: English by default, no Chinese mixed in', () => {
  for (const path of EXAMPLES) {
    const out = runNode(path);
    assert.equal(out.status, 0, `${path}: ${out.stderr}`);
    assert.match(out.stdout, /VERANTH/, path);
    assert.doesNotMatch(out.stdout, CJK, path);
  }
});

test('examples: zh-TW prints Chinese, illegal locale fails loudly', () => {
  for (const path of EXAMPLES) {
    const zh = runNode(path, 'zh-TW');
    assert.equal(zh.status, 0, `${path}: ${zh.stderr}`);
    assert.match(zh.stdout, CJK, path);
    const bad = runNode(path, 'fr');
    assert.notEqual(bad.status, 0, path);
    assert.match(bad.stderr, /VERANTH_LOCALE/, path);
  }
});

test('mock-test: English by default, zh-TW Chinese, illegal fails', () => {
  const en = runNode('bot/mock-test.js');
  assert.equal(en.status, 0, en.stderr);
  assert.match(en.stdout, /summary/i);
  assert.doesNotMatch(en.stdout, CJK);
  const zh = runNode('bot/mock-test.js', 'zh-TW');
  assert.equal(zh.status, 0, zh.stderr);
  assert.match(zh.stdout, /爆量摘要/);
  const bad = runNode('bot/mock-test.js', 'fr');
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /VERANTH_LOCALE/);
});

test('Pass card helpers default to English', () => {
  assert.match(honestPassCardText('Buttons: [Allow] [Restrict]'),
    /Suggested action/);
  assert.match(honestPassCardText('按鈕：[放行]', 'zh-TW'), /建議動作/);
  assert.match(alignPassCardText('Recommendation: Allow.', 'review'),
    /Recommendation: Admin review/);
  // A pass result carrying only Chinese card text must not leak
  // Chinese into the default English card.
  const card = buildCard(
    { user: { username: 'helper', global_name: 'Helper' } },
    { displayName: 'Helper', _meta: {} },
    { recommendedAction: 'review', trustScore: 50, automationRisk: 50,
      coordinationRisk: 50, confidence: 50, reasons: [] },
    0,
    { status: 'declared', recommendation: 'review',
      cardTextZh: '這是中文警告，授權沒有被證明。', memberLabelZh: '授權 AI' });
  const text = JSON.stringify(card.embeds[0]);
  assert.doesNotMatch(text, CJK);
  assert.match(text, /VERANTH Pass/);
});

function cliHarness(env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-locale-cli-'));
  const lines = [];
  const log = (...args) => lines.push(args.join(' '));
  const run = argv => runPassCli(argv,
    { log, errorLog: log, now: Date.now(), env });
  return { dir, lines, run };
}

test('pass-cli: key labels and success follow locale, en default', () => {
  const en = cliHarness();
  assert.equal(en.run(['keygen', '--out', join(en.dir, 'owner')]), 0);
  const enOut = en.lines.join('\n');
  assert.match(enOut, /Private key written:/);
  assert.match(enOut, /Public key \(give it to the admin to register\):/);
  assert.doesNotMatch(enOut, CJK);

  const zh = cliHarness({ VERANTH_LOCALE: 'zh-TW' });
  assert.equal(zh.run(['keygen', '--out', join(zh.dir, 'owner')]), 0);
  assert.match(zh.lines.join('\n'), /私鑰寫好了/);
  assert.match(zh.lines.join('\n'), /公鑰（可以給管理員登記）/);

  const bad = cliHarness({ VERANTH_LOCALE: 'fr' });
  assert.equal(bad.run(['keygen', '--out', join(bad.dir, 'x')]), 1);
  assert.match(bad.lines.join('\n'), /VERANTH_LOCALE must be en/);
});

test('pass-cli: bilingual errors order by locale', () => {
  const en = cliHarness();
  assert.equal(en.run(['keygen', '--bogus', 'x']), 1);
  const enLine = en.lines[0];
  assert.ok(enLine.indexOf('unknown flag') <
    enLine.indexOf('不認識的參數'), enLine);
  const zh = cliHarness({ VERANTH_LOCALE: 'zh-TW' });
  assert.equal(zh.run(['keygen', '--bogus', 'x']), 1);
  const zhLine = zh.lines[0];
  assert.ok(zhLine.indexOf('不認識的參數') <
    zhLine.indexOf('unknown flag'), zhLine);
});

test('pass-cli verify-registry: English card by default, zh on request', () => {
  const { dir, lines, run } = cliHarness();
  const guild = '987654321098765432';
  const agentId = '123456789012345678';
  assert.equal(run(['keygen', '--out', join(dir, 'owner')]), 0);
  assert.equal(run(['keygen', '--out', join(dir, 'agent'),
    '--role', 'agent']), 0);
  const pubs = lines.filter(l => l.startsWith('Public key'))
    .map(l => l.match(/: (\S+)$/)[1]);
  assert.equal(pubs.length, 2);
  const registry = join(dir, 'veranth-passes.json');
  assert.equal(run(['issue', '--owner-key', join(dir, 'owner.private.pem'),
    '--agent-id', agentId, '--agent-name', 'Guide Helper',
    '--agent-public-key', pubs[1], '--purpose', 'Answer questions',
    '--community', guild, '--out', join(dir, 'pass.json')]), 0);
  assert.equal(run(['challenge', '--community', guild,
    '--registry', registry, '--agent-id', agentId,
    '--out', join(dir, 'challenge.json')]), 0);
  assert.equal(run(['present', '--pass', join(dir, 'pass.json'),
    '--challenge', join(dir, 'challenge.json'),
    '--agent-key', join(dir, 'agent.private.pem'),
    '--out', join(dir, 'proof.json')]), 0);
  lines.length = 0;
  assert.equal(run(['register', '--registry', registry,
    '--agent-id', agentId, '--owner-public-key', pubs[0],
    '--pass', join(dir, 'pass.json'),
    '--proof', join(dir, 'proof.json')]), 0);
  assert.match(lines.join('\n'), /Registered:/);
  assert.doesNotMatch(lines.join('\n'), CJK);

  lines.length = 0;
  assert.equal(run(['verify-registry', '--registry', registry,
    '--guild', guild]), 0);
  const enOut = lines.join('\n');
  assert.match(enOut, /Registry:/);
  assert.match(enOut, /status verified, recommendation/);
  assert.match(enOut, /Recommendation:/);
  assert.doesNotMatch(enOut, CJK);

  const zhLines = [];
  const zhLog = (...args) => zhLines.push(args.join(' '));
  assert.equal(runPassCli(['verify-registry', '--registry', registry,
    '--guild', guild],
    { log: zhLog, errorLog: zhLog, now: Date.now(),
      env: { VERANTH_LOCALE: 'zh-TW' } }), 0);
  const zhOut = zhLines.join('\n');
  assert.match(zhOut, /登記檔：/);
  assert.match(zhOut, /建議：/);
});

test('identity-change warning: English card has no Chinese warning', () => {
  const DAY = 86400000;
  const NOW = Date.now();
  const GUILD = '987654321098765432';
  const agentId = '123456789012345679';
  const dir = mkdtempSync(join(tmpdir(), 'veranth-locale-id-'));
  const file = join(dir, 'veranth-passes.json');
  const owner = createPassOwner();
  const agent = createPassAgent();
  const makeEntry = (tier, purpose) => {
    const pass = owner.issue({
      agentId, agentDisplayName: 'Guide Helper',
      agentPublicKey: agent.publicKeyText, purpose, tier,
      ownerRef: owner.ownerRefFor(GUILD),
      issuerType: tier === 2 ? 'community-bound' : 'attested-identity',
      ...(tier === 3
        ? { displayName: 'Public Owner', identityVerified: false } : {}),
      permissionPack: 'community-helper', communities: [GUILD],
      issuedAt: NOW - 10 * DAY, expiresAt: NOW + 20 * DAY,
      appealRoute: 'community-admin'
    });
    const proof = agent.present(pass, createPassChallenge({
      communityId: GUILD, action: 'public-reply', now: NOW
    }), { now: NOW });
    return {
      agentId, ownerPublicKey: owner.publicKeyText, pass, proof,
      cleanRecord: true, cleanRecordAt: new Date(NOW).toISOString()
    };
  };
  const stateFor = entry => ({
    version: 1, consumedNonces: [], recentJoins: [],
    firstSeen: [{
      agentId, passId: entry.pass.payload.passId,
      ownerFingerprint: passOwnerFingerprint(entry.ownerPublicKey),
      firstSeenAtMs: NOW - 10 * DAY, communityId: GUILD,
      agentPublicKey: entry.pass.payload.agentPublicKey,
      permissionPack: entry.pass.payload.permissionPack,
      agentDisplayName: entry.pass.payload.agentDisplayName
    }],
    issuedChallenges: [{
      nonce: entry.proof.nonce, communityId: GUILD,
      action: 'public-reply', agentId,
      issuedAtMs: Date.parse(entry.proof.challengeIssuedAt),
      expiresAtMs: Date.parse(entry.proof.challengeExpiresAt)
    }]
  });
  const v1 = makeEntry(2, 'Answer guide questions');
  writeFileSync(file, JSON.stringify({ version: 1, entries: [v1] }));
  writeFileSync(passStateFilePath(file), JSON.stringify(stateFor(v1)));
  createBotPassRegistry({ filePath: file, log: () => {}, errorLog: () => {} });
  const v2 = makeEntry(3, 'Post announcements');
  writeFileSync(file, JSON.stringify({ version: 1, entries: [v2] }));
  const logs = [];
  const registry = createBotPassRegistry({
    filePath: file, log: () => {},
    errorLog: (...a) => logs.push(a.join(' '))
  });
  const result = registry.evaluateJoin({
    agentId, guildId: GUILD, now: NOW, recentJoins: [], isBot: true
  });
  assert.equal(result.identityChanged, true);
  assert.match(result.cardTextEn, /WARNING: .* changed for agent/);
  assert.doesNotMatch(result.cardTextEn, CJK);
  assert.match(result.cardTextZh, /變了/);
  const reason = result.reasons.find(r => r.code === 'pass-identity-changed');
  assert.doesNotMatch(reason.textEn, CJK);
  assert.match(reason.textZh, /變了/);
  // Default registry locale is English for the log warning too.
  assert.ok(logs.some(l => /WARNING:/.test(l) && !CJK.test(l)), logs.join('\n'));
});
