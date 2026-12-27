#!/usr/bin/env node
// VERANTH Pass command-line helper (written by Muse).
//
// The Discord join event cannot challenge a joining account, so the
// proof flow happens out of band with this tool, in plain steps:
//   1. Admin:  node bot/pass-cli.js challenge --community <serverId> --out challenge.json
//   2. Owner:  node bot/pass-cli.js present --pass pass.json --challenge challenge.json --agent-key agent.private.pem --out proof.json
//   3. Admin:  node bot/pass-cli.js register --registry veranth-passes.json --agent-id <discordUserId> --owner-public-key <text> --pass pass.json --proof proof.json
//   4. The agent joins the server within five minutes; the bot checks
//      the registry and puts the Pass result on the suggestion card.
// Also: keygen (owner/agent keys), issue (owner issues a pass),
// renew (owner renews via the registry revocation list),
// verify-registry (admin checks what the bot will see).
//
// Safety rules enforced here, all with bilingual plain errors and a
// nonzero exit: unknown flags are refused; --out never overwrites an
// existing file without --force (and keygen never overwrites a
// private key, force or not, and refuses symlink targets); register
// validates that pass, proof, agent id, and owner key correspond
// before writing anything, and preserves the existing entry's
// violations / cleanRecord / cleanRecordAt / ownerMemberId /
// communityApprovedOfficial plus firstSeen history in the state
// file; present refuses a mismatched agent key and expired, foreign,
// or prohibited challenges; issue defaults to tier 2, 30 days, and
// the public-qa pack, and a tier-3 pass is NOT attested unless both
// --attestation-signature and --attestation-ref are given.
//
// Paths: --registry relative paths resolve from the bot folder (the
// bot/.env directory), exactly like VERANTH_PASS_REGISTRY in the
// bot, never from the launch folder. Other paths (--out, --pass,
// keys) are relative to the current folder as usual. The registry
// is written atomically with mode 0600 where the OS supports it;
// on Windows that mode is largely ignored, so a warning is printed
// and the folder itself must be kept private.
//
// Private keys stay in files the owner/agent controls; this tool never
// prints a private key and never sends anything over the network.
// The registry file holds public material only — treat it as private
// config anyway: do not upload it or commit it.
import {
  readFileSync, writeFileSync, existsSync, lstatSync, chmodSync
} from 'node:fs';
import { generateKeyPairSync, createPrivateKey, createPublicKey } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createPassChallenge, presentPass, issuePass, derivePairwiseOwnerRef,
  renewPass, verifyPassPresentation, ownerKeyFingerprint
} from '../src/pass.js';
import {
  parsePassRegistry, loadPassRegistryFile, evaluateJoinPass,
  passStateFilePath, loadPassStateFile, savePassStateFile,
  stampFirstSeen, writePassJsonAtomic
} from './pass-registry.js';
import { resolvePassRegistryPath } from './config.js';

const HELP = `VERANTH Pass helper / VERANTH Pass 小工具 (written by Muse)

  keygen --out <prefix>
      Make an owner or agent key pair: <prefix>.private.pem (keep it
      private, never share; never overwritten, symlink refused)
      + prints the public key text.
      產生主人或 AI 的鑰匙：私鑰檔自己保管、絕不外傳、不覆寫，畫面只印公鑰。

  issue --owner-key <owner.private.pem> --agent-id <discordUserId>
        --agent-name <name> --agent-public-key <text> --purpose <text>
        --community <serverId> [--tier 1|2|3]
        [--pack public-qa|community-helper|official-announcements]
        [--days 30] [--display-name <name>] [--out pass.json] [--force]
        [--pass-id <id> --attestation-signature <text> --attestation-ref <id>]
      Owner issues a pass for exactly one community (default tier 2,
      30 days, public-qa pack). Tier 3 needs --display-name and is
      self-claimed unless BOTH attestation flags (and --pass-id)
      are given.
      主人發一張通行證（只限一個社群；預設第二級、30 天、公開問答包）。
      第三級要 --display-name；沒有同時給證明簽名與證明編號，身分只是自稱。

  challenge --community <serverId> [--action public-reply]
            [--out challenge.json] [--force]
      Admin makes a five-minute challenge. 管理員出一個五分鐘挑戰。

  present --pass pass.json --challenge challenge.json
          --agent-key <agent.private.pem> [--out proof.json] [--force]
      Agent owner answers the challenge with the agent key named in
      the pass. Expired/foreign/prohibited challenges are refused.
      AI 主人用證上寫的那把 AI 鑰匙回答挑戰，產生即時證明。

  register --registry veranth-passes.json --agent-id <discordUserId>
           --owner-public-key <text> --pass pass.json [--proof proof.json]
           [--clean-record] [--owner-member-id <discordUserId>]
           [--community-approved-official] [--preset open|general|strict]
           [--trusted-attester <publicKeyText>] [--violations <n>]
      Admin saves/updates one registry entry (public material only).
      Existing violations/clean-record/owner history is preserved.
      --registry relative paths resolve from the bot folder.
      管理員把一筆登記存進登記檔（只有公開資料，舊紀錄會保留）。
      --registry 相對路徑以 bot 資料夾為準。

  renew --registry veranth-passes.json --agent-id <discordUserId>
        --owner-key <owner.private.pem> [--days 30]
        [--out pass.json] [--force] [--update-registry]
      Owner renews a registered pass. The registry revocation list
      is required reading: a revoked pass cannot be renewed.
      --update-registry also swaps the entry to the new pass and
      drops the old proof (a fresh proof is still needed).
      主人續期已登記的證；被撤銷的證不能續期。

  verify-registry --registry veranth-passes.json --guild <serverId>
                  [--agent <discordUserId>] [--preset open|general|strict]
      Admin checks what the bot will conclude right now (same preset
      resolution, coordination window, and consumed-nonce state as
      the bot; read-only — no proof is burned by checking).
      管理員先檢查 bot 現在會怎麼判斷（只讀，不會燒掉證明）。

--out never overwrites an existing file without --force.
--out 不會覆寫已存在的檔案，除非加 --force（私鑰永遠不覆寫）。
A pass proves authorization, not behavior. 證證明授權，不證明行為。`;

const ACTIONS = ['public-reply', 'answer-when-mentioned', 'post-links-public',
  'post-announcements', 'direct-message', 'post-links', 'proactive-mention'];
const PACKS = ['public-qa', 'community-helper', 'official-announcements'];
const PRESETS = ['open', 'general', 'strict'];
const DISCORD_ID_RE = /^[1-9]\d{16,19}$/;
const PEM_PRIVATE_KEY_RE = /-----BEGIN[^-]*PRIVATE KEY-----/i;

function cliError(zh, en) {
  return new Error(`${zh} (EN: ${en})`);
}
/** Core TypeErrors are English; wrap them with a Chinese lead-in so
 *  every failure is bilingual and says which step failed. */
function wrapCore(zh, fn) {
  try { return fn(); } catch (err) {
    if (err.message?.includes('(EN:')) throw err;
    throw cliError(`${zh}：${err.message}`, err.message);
  }
}

const FLAG_SPECS = {
  keygen: { bool: ['force'], value: ['out'] },
  issue: {
    bool: ['force', 'identity-verified'],
    value: ['owner-key', 'agent-id', 'agent-name', 'agent-public-key',
      'purpose', 'community', 'tier', 'pack', 'days', 'display-name',
      'out', 'appeal-route', 'pass-id', 'attestation-signature',
      'attestation-ref']
  },
  challenge: { bool: ['force'], value: ['community', 'action', 'out'] },
  present: { bool: ['force'], value: ['pass', 'challenge', 'agent-key', 'out'] },
  register: {
    bool: ['clean-record', 'no-clean-record', 'community-approved-official',
      'no-community-approved-official'],
    value: ['registry', 'agent-id', 'owner-public-key', 'pass', 'proof',
      'owner-member-id', 'preset', 'violations', 'clean-record-at'],
    repeat: ['trusted-attester']
  },
  renew: {
    bool: ['force', 'update-registry'],
    value: ['registry', 'agent-id', 'owner-key', 'days', 'out', 'pass-id',
      'attestation-signature', 'attestation-ref']
  },
  'verify-registry': { bool: [], value: ['registry', 'guild', 'agent', 'preset'] }
};

function parseFlags(command, args) {
  const spec = FLAG_SPECS[command];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--') || arg === '--') {
      throw cliError(`看不懂的參數「${arg}」，照下面範例寫。\n${HELP}`,
        `unrecognized argument "${arg}"; follow the examples below.`);
    }
    const eq = arg.indexOf('=');
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    const inlineValue = eq >= 0 ? arg.slice(eq + 1) : undefined;
    if (spec.bool.includes(name)) {
      if (inlineValue !== undefined) {
        throw cliError(`--${name} 是開關，不用給值。`,
          `--${name} is a switch and takes no value.`);
      }
      flags[name] = true;
      continue;
    }
    const repeatable = (spec.repeat ?? []).includes(name);
    if (!spec.value.includes(name) && !repeatable) {
      throw cliError(`不認識的參數 --${name}（${command} 沒有這個選項），照下面範例寫。\n${HELP}`,
        `unknown flag --${name} for ${command}; follow the examples below.`);
    }
    let value = inlineValue;
    if (value === undefined) {
      if (i + 1 >= args.length || args[i + 1].startsWith('--')) {
        throw cliError(`--${name} 後面少了值。`, `--${name} is missing its value.`);
      }
      value = args[++i];
    }
    if (repeatable) {
      (flags[name] ??= []).push(value);
    } else {
      if (flags[name] !== undefined) {
        throw cliError(`--${name} 給了兩次，只留一個。`,
          `--${name} was given twice; keep one.`);
      }
      flags[name] = value;
    }
  }
  return flags;
}
const need = (flags, name) => {
  if (!flags[name]) {
    throw cliError(`少了 --${name}，照下面範例補上。\n${HELP}`,
      `missing --${name}; add it following the examples below.`);
  }
  return flags[name];
};

const readJson = path => {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch {
    throw cliError(`讀不到檔案：${path}（檢查路徑存在）。`,
      `cannot read file: ${path} (check the path exists).`);
  }
  if (PEM_PRIVATE_KEY_RE.test(text)) {
    throw cliError(`檔案 ${path} 裡有私鑰，這裡只能放公開資料，請不要把私鑰放進 JSON。`,
      `file ${path} contains a private key; only public material belongs in JSON here.`);
  }
  try { return JSON.parse(text); } catch {
    throw cliError(`看不懂 JSON 檔：${path}（內容要是完整 JSON）。`,
      `cannot parse JSON file: ${path} (it must be complete JSON).`);
  }
};

function readPrivateKey(path, labelZh, labelEn) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch {
    throw cliError(`讀不到${labelZh}鑰匙檔：${path}（檢查路徑存在）。`,
      `cannot read the ${labelEn} key file: ${path}.`);
  }
  let key;
  try { key = createPrivateKey(text); } catch {
    throw cliError(`${labelZh}鑰匙檔看不懂：${path}（要是 keygen 產生的 .private.pem）。`,
      `the ${labelEn} key file is not readable: ${path} (it must be a keygen .private.pem).`);
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw cliError(`${labelZh}鑰匙不是 Ed25519：${path}。`,
      `the ${labelEn} key is not Ed25519: ${path}.`);
  }
  return key;
}

const publicKeyText = key =>
  key.export({ type: 'spki', format: 'der' }).toString('base64url');

function lstatOrNull(path) {
  try { return lstatSync(path); } catch { return null; }
}

/** Write --out (or print). Refuses to overwrite without --force and
 *  refuses symlink targets outright. */
function writeOut(flags, value, log) {
  const text = JSON.stringify(value, null, 2) + '\n';
  if (!flags.out) {
    log(text.trimEnd());
    return null;
  }
  const stat = lstatOrNull(flags.out);
  if (stat?.isSymbolicLink()) {
    throw cliError(`--out 指到的 ${flags.out} 是捷徑（symlink），拒絕寫入，換一個真正的檔案路徑。`,
      `--out target ${flags.out} is a symlink; refusing to write through it.`);
  }
  if (stat && !flags.force) {
    throw cliError(`${flags.out} 已經存在，不覆寫。要覆寫請加 --force，或換一個 --out 名字。`,
      `${flags.out} already exists and will not be overwritten. Add --force or pick another --out name.`);
  }
  try {
    writeFileSync(flags.out, text, { flag: flags.force ? 'w' : 'wx' });
  } catch (err) {
    throw cliError(`寫不進 ${flags.out}：${err.message}（檢查資料夾存在、有寫入權限）。`,
      `cannot write ${flags.out}: ${err.message}`);
  }
  log(`寫好了：${flags.out}`);
  return flags.out;
}

function checkCommunity(value) {
  if (typeof value !== 'string' || /[\s,]/.test(value) ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(value)) {
    throw cliError('--community 只能填一個社群（伺服器 ID），一張證只限一個社群。',
      '--community takes exactly one community (server ID); one pass, one community.');
  }
  return value;
}
function checkDays(flags) {
  const days = flags.days === undefined ? 30 : Number(flags.days);
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    throw cliError('--days 必須是 1～90 的整數（預設 30）。',
      '--days must be an integer 1-90 (default 30).');
  }
  return days;
}
function checkPresetFlag(value) {
  if (value === undefined) return undefined;
  const preset = String(value).toLowerCase();
  if (!PRESETS.includes(preset)) {
    throw cliError('--preset 只能是 open、general 或 strict。',
      '--preset must be open, general, or strict.');
  }
  return preset;
}

/** Registry writes: atomic + 0600 where supported; Windows warning. */
function writeRegistryFile(registryPath, data, log, platform) {
  writePassJsonAtomic(registryPath, data);
  if (platform === 'win32') {
    log('⚠️ Windows 不支援 0600 檔案權限：登記檔請放在只有你自己能看的資料夾，不要上傳、不要推 GitHub。' +
      ' (EN: Windows largely ignores 0600 file permissions; keep the registry in a folder only you can read.)');
  } else {
    try { chmodSync(registryPath, 0o600); } catch {
      log('⚠️ 登記檔權限沒能設成只有自己可讀（0600），請自己檢查檔案權限。' +
        ' (EN: could not set the registry to owner-only 0600; check its permissions.)');
    }
  }
}

/** Stamp firstSeen in the state file (earliest wins; re-register and
 *  renewal preserve history). State is loaded before any registry
 *  write by callers so a corrupt state file stops the command. */
function stampStateFirstSeen(statePath, state, record) {
  stampFirstSeen(state, record);
  savePassStateFile(statePath, state);
}

export function runPassCli(argv, {
  log = console.log, errorLog = console.error, now = Date.now(),
  env = process.env, platform = process.platform
} = {}) {
  try {
    const [command, ...rest] = argv;
    if (!command || command === 'help' || command === '--help' || command === '-h') {
      log(HELP);
      return 0;
    }
    if (!FLAG_SPECS[command]) {
      errorLog(`❌ 不認識的指令「${command}」。(EN: unknown command "${command}".)`);
      log(HELP);
      return 1;
    }
    const flags = parseFlags(command, rest);
    switch (command) {
      case 'keygen': {
        const prefix = need(flags, 'out');
        const privatePath = `${prefix}.private.pem`;
        const stat = lstatOrNull(privatePath);
        if (stat?.isSymbolicLink()) {
          throw cliError(`${privatePath} 是捷徑（symlink），拒絕把私鑰寫進去。換一個 --out 名字。`,
            `${privatePath} is a symlink; refusing to write a private key through it. Pick another --out name.`);
        }
        if (stat) {
          throw cliError(`${privatePath} 已經存在，私鑰永遠不覆寫（--force 也不行）。換一個 --out 名字。`,
            `${privatePath} already exists; a private key is never overwritten, not even with --force. Pick another --out name.`);
        }
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        try {
          writeFileSync(privatePath,
            privateKey.export({ type: 'pkcs8', format: 'pem' }),
            { mode: 0o600, flag: 'wx' });
        } catch (err) {
          throw cliError(`私鑰寫不進 ${privatePath}：${err.message}（檢查資料夾存在）。`,
            `cannot write the private key to ${privatePath}: ${err.message}`);
        }
        log(`私鑰寫好了：${privatePath}（自己保管，絕不傳給任何人、不要上傳）`);
        log(`公鑰（可以給管理員登記）：${publicKeyText(publicKey)}`);
        return 0;
      }
      case 'issue': {
        const ownerPrivateKey = readPrivateKey(need(flags, 'owner-key'), '主人', 'owner');
        const community = checkCommunity(need(flags, 'community'));
        const tier = flags.tier === undefined ? 2 : Number(flags.tier);
        if (![1, 2, 3].includes(tier)) {
          throw cliError('--tier 只能是 1、2 或 3（預設 2）。',
            '--tier must be 1, 2, or 3 (default 2).');
        }
        const days = checkDays(flags);
        const pack = flags.pack ?? 'public-qa'; // default pack: public-qa
        if (!PACKS.includes(pack)) {
          throw cliError(`--pack 只能是 ${PACKS.join('、')}（預設 public-qa）。`,
            `--pack must be one of ${PACKS.join(', ')} (default public-qa).`);
        }
        const hasSig = Boolean(flags['attestation-signature']);
        const hasRef = Boolean(flags['attestation-ref']);
        if (hasSig !== hasRef) {
          throw cliError('第三方身分證明要同時給 --attestation-signature 和 --attestation-ref，只給一個不算證明。',
            'identity attestation needs BOTH --attestation-signature and --attestation-ref; one alone proves nothing.');
        }
        const attested = hasSig && hasRef;
        if (flags['identity-verified'] && !attested) {
          throw cliError('--identity-verified 不能自己宣稱：要同時給 --attestation-signature、--attestation-ref 和 --pass-id，由社群信任的第三方證明。沒有就不要加，第三級身分會標成自稱。',
            '--identity-verified cannot be self-claimed: give --attestation-signature, --attestation-ref, and --pass-id from a trusted attester, or leave it off and the tier-3 identity stays self-claimed.');
        }
        if (attested && tier !== 3) {
          throw cliError('第三方身分證明只用在第三級（--tier 3）。',
            'identity attestation exists only at tier 3 (--tier 3).');
        }
        if (attested && !flags['pass-id']) {
          throw cliError('第三方證明綁定 passId：請同時給 --pass-id（證明簽的就是這個 id）。',
            'the attestation binds a passId: also give --pass-id (the id the attester signed).');
        }
        if (tier === 3 && !flags['display-name']) {
          throw cliError('第三級要給 --display-name（公開負責人名字，自願公開）。',
            'tier 3 requires --display-name (the voluntarily public owner name).');
        }
        if (tier !== 3 && flags['display-name']) {
          throw cliError('--display-name 只用在第三級。',
            '--display-name exists only at tier 3.');
        }
        const ownerPublicKey = createPublicKey(ownerPrivateKey);
        const pass = wrapCore('發證失敗', () => issuePass({
          ...(flags['pass-id'] ? { passId: flags['pass-id'] } : {}),
          agentId: need(flags, 'agent-id'),
          agentDisplayName: need(flags, 'agent-name'),
          agentPublicKey: need(flags, 'agent-public-key'),
          purpose: need(flags, 'purpose'),
          tier,
          ownerRef: derivePairwiseOwnerRef(ownerPublicKey, community),
          issuerType: tier === 1 ? 'self'
            : tier === 2 ? 'community-bound'
            : attested ? 'attested-identity' : 'self',
          ...(tier === 3 ? {
            displayName: flags['display-name'],
            identityVerified: attested,
            ...(attested ? {
              attestationRef: flags['attestation-ref'],
              attestationSignature: flags['attestation-signature']
            } : {})
          } : {}),
          permissionPack: pack,
          communities: [community],
          issuedAt: now,
          expiresAt: now + days * 86400000,
          appealRoute: flags['appeal-route'] ?? 'community-admin'
        }, ownerPrivateKey));
        writeOut(flags, pass, log);
        log(`第 ${tier} 級、${pack} 包、${days} 天，只限社群 ${community}` +
          (tier === 3
            ? (attested ? '，身分有第三方證明。' : '，身分只是自稱（未經第三方證明）。')
            : '。'));
        log(`主人公鑰（給管理員登記用）：${publicKeyText(ownerPublicKey)}`);
        return 0;
      }
      case 'challenge': {
        const community = checkCommunity(need(flags, 'community'));
        const action = flags.action ?? 'public-reply';
        if (!ACTIONS.includes(action)) {
          throw cliError(`--action 只能是 ${ACTIONS.join('、')}。`,
            `--action must be one of ${ACTIONS.join(', ')}.`);
        }
        const challenge = wrapCore('出挑戰失敗', () => createPassChallenge({
          communityId: community, action, now
        }));
        writeOut(flags, challenge, log);
        log('挑戰只有五分鐘：把 challenge.json 給 AI 主人，他回答後把 proof.json 存進登記檔，再讓 AI 加入。');
        return 0;
      }
      case 'present': {
        const pass = readJson(need(flags, 'pass'));
        const challenge = readJson(need(flags, 'challenge'));
        const agentPrivateKey = readPrivateKey(need(flags, 'agent-key'), 'AI', 'agent');
        const payload = pass?.payload;
        if (!payload || typeof payload !== 'object') {
          throw cliError('通行證檔看不懂（沒有 payload），檢查 --pass 是不是完整的證。',
            'the pass file is not a complete pass (no payload).');
        }
        const agentPublicText = publicKeyText(createPublicKey(agentPrivateKey));
        if (agentPublicText !== payload.agentPublicKey) {
          throw cliError('這把 AI 鑰匙跟證上寫的 agentPublicKey 對不上，拒絕簽證明。檢查 --agent-key 是不是這張證的鑰匙。',
            'this agent key does not match the agentPublicKey named in the pass; refusing to sign. Check --agent-key.');
        }
        const challengeExpiresMs = Date.parse(challenge?.expiresAt ?? '');
        const challengeIssuedMs = Date.parse(challenge?.issuedAt ?? '');
        if (!Number.isFinite(challengeExpiresMs) || challengeExpiresMs <= now) {
          throw cliError('挑戰已經過期（只有五分鐘），請管理員重新出一個挑戰。',
            'the challenge has expired (five minutes only); ask the admin for a fresh one.');
        }
        if (Number.isFinite(challengeIssuedMs) &&
            challengeIssuedMs > now + 5 * 60000) {
          throw cliError('挑戰的時間在未來，看起來不對，請管理員重新出一個。',
            'the challenge is future-dated; ask the admin for a fresh one.');
        }
        const communities = Array.isArray(payload.communities)
          ? payload.communities : [];
        if (communities.length !== 1 || challenge.communityId !== communities[0]) {
          throw cliError('挑戰的社群不是這張證的社群（一張證只限一個社群），拒絕簽證明。',
            'the challenge community is not this pass\'s one community; refusing to sign.');
        }
        if (!Array.isArray(payload.allowedActions) ||
            !payload.allowedActions.includes(challenge.action) ||
            (Array.isArray(payload.prohibitedActions) &&
              payload.prohibitedActions.includes(challenge.action))) {
          throw cliError(`這張證不允許「${challenge.action}」這個動作，拒絕簽證明。`,
            `this pass does not allow the action "${challenge.action}"; refusing to sign.`);
        }
        if (Number.isFinite(Date.parse(payload.expiresAt ?? '')) &&
            Date.parse(payload.expiresAt) <= now) {
          throw cliError('通行證已經到期，請主人先續期（renew）再證明。',
            'the pass has expired; the owner must renew it before presenting.');
        }
        const proof = wrapCore('產生證明失敗', () =>
          presentPass(pass, challenge, agentPrivateKey, { now }));
        writeOut(flags, proof, log);
        log('即時證明做好了，五分鐘內有效：把 proof.json 給管理員存進登記檔，然後讓 AI 加入伺服器。');
        return 0;
      }
      case 'register': {
        const registryPath = resolvePassRegistryPath(need(flags, 'registry'));
        const agentId = need(flags, 'agent-id');
        if (!/^\d{1,20}$/.test(agentId)) {
          throw cliError('--agent-id 必須是 AI 帳號的 Discord 使用者 ID（一串數字）。',
            '--agent-id must be the agent account\'s Discord user ID (digits).');
        }
        const ownerPublicKeyText = need(flags, 'owner-public-key');
        let ownerPublicKey;
        try {
          ownerPublicKey = createPublicKey({
            key: Buffer.from(ownerPublicKeyText, 'base64url'),
            type: 'spki', format: 'der'
          });
          if (ownerPublicKey.asymmetricKeyType !== 'ed25519' ||
              publicKeyText(ownerPublicKey) !== ownerPublicKeyText) {
            throw new Error('not ed25519');
          }
        } catch {
          throw cliError('--owner-public-key 不是有效的 Ed25519 公鑰文字（base64url）。',
            '--owner-public-key is not a valid Ed25519 public key (base64url).');
        }
        const pass = readJson(need(flags, 'pass'));
        const proof = flags.proof ? readJson(flags.proof) : undefined;
        const presetFlag = checkPresetFlag(flags.preset);

        let data = { version: 1, entries: [], revocations: [] };
        if (existsSync(registryPath)) {
          data = readJson(registryPath);
          parsePassRegistry(data); // existing file must be valid before we touch it
        }
        if (presetFlag) data.preset = presetFlag;
        if (flags['trusted-attester']?.length) {
          const merged = new Set([
            ...(Array.isArray(data.trustedAttesters) ? data.trustedAttesters : []),
            ...flags['trusted-attester']
          ]);
          data.trustedAttesters = [...merged];
        }
        const existingIndex = (Array.isArray(data.entries) ? data.entries : [])
          .findIndex(e => String(e?.agentId) === agentId);
        const existing = existingIndex >= 0 ? data.entries[existingIndex] : null;

        // Correspondence: pass, proof, agent id, and owner key must
        // all belong together, checked before anything is written.
        const payload = pass?.payload;
        if (!payload || typeof payload !== 'object') {
          throw cliError('通行證檔看不懂（沒有 payload），檢查 --pass 是不是完整的證。',
            'the pass file is not a complete pass (no payload).');
        }
        if (payload.agentId !== agentId) {
          throw cliError(`證上寫的 agentId（${payload.agentId}）跟 --agent-id（${agentId}）對不上，拒絕登記。`,
            `the pass agentId (${payload.agentId}) does not match --agent-id (${agentId}); refusing to register.`);
        }
        const communities = Array.isArray(payload.communities)
          ? payload.communities : [];
        if (communities.length !== 1) {
          throw cliError('一張證只限一個社群，這張證的 communities 不是剛好一個，拒絕登記。請主人針對這個社群重新發證。',
            'one pass, one community: this pass does not name exactly one community; refusing to register. Ask the owner to reissue for this community.');
        }
        const expectedOwnerRef = derivePairwiseOwnerRef(
          ownerPublicKey, communities[0]);
        if (payload.accountability?.ownerRef !== expectedOwnerRef) {
          throw cliError('證上的 ownerRef 跟主人公鑰對不上（可能抄錯公鑰或證不是這位主人發的），拒絕登記。',
            'the pass ownerRef does not bind to the owner public key (wrong key copied, or not this owner\'s pass); refusing to register.');
        }
        if (proof !== undefined) {
          if (proof.passId !== payload.passId || proof.agentId !== agentId) {
            throw cliError('證明（proof）跟這張證對不上（passId/agentId 不符），拒絕登記。請重新 present 一次。',
              'the proof does not correspond to this pass (passId/agentId mismatch); refusing to register. Present again.');
          }
          if (typeof proof.passPayloadHash !== 'string' || !proof.passPayloadHash) {
            throw cliError('證明缺少 passPayloadHash（舊版證明），拒絕登記。請用新版 present 重新產生證明。',
              'the proof has no passPayloadHash (old-format proof); refusing to register. Re-present with the current tool.');
          }
          if (proof.communityId !== communities[0]) {
            throw cliError('證明的社群跟這張證的社群對不上，拒絕登記。',
              'the proof community does not match the pass community; refusing to register.');
          }
          // Full cryptographic correspondence check at challenge time
          // (signature + payload hash), without burning anything.
          const parsedExisting = parsePassRegistry(data);
          const challengeIssuedMs = Date.parse(proof.challengeIssuedAt ?? '');
          const checkAt = Number.isFinite(challengeIssuedMs)
            ? challengeIssuedMs + 1000 : now;
          const check = verifyPassPresentation(pass, proof, {
            expectedAgentId: agentId,
            communityId: communities[0],
            action: proof.action,
            now: checkAt,
            revocations: parsedExisting.revocations,
            ownerPublicKey,
            consumedNonces: new Set(),
            trustedAttesters: parsedExisting.trustedAttesters,
            communityApprovedOfficial:
              flags['community-approved-official'] === true ||
              existing?.communityApprovedOfficial === true,
            firstSeenAt: checkAt
          });
          if (check.status === 'expired' || check.status === 'revoked' ||
              check.status === 'out-of-scope') {
            log(`⚠️ 注意：這張證目前狀態是 ${check.status}，登記後 bot 會照這個狀態判斷（不會放行）。` +
              ` (EN: this pass is currently ${check.status}; the bot will judge it that way and will not allow it.)`);
          } else if (check.status !== 'verified') {
            const codes = check.reasons.map(r => r.code).join(', ');
            throw cliError(`證明跟這張證對不上（${codes}），拒絕登記。請重新 present 一次，確認用的是證上的 AI 鑰匙。`,
              `the proof does not verify against this pass (${codes}); refusing to register. Present again with the agent key named in the pass.`);
          }
        }

        // Preserve history unless a flag explicitly overrides it.
        const entry = {
          agentId,
          ownerPublicKey: ownerPublicKeyText,
          pass,
          ...(proof !== undefined ? { proof }
            : existing?.proof && existing.pass?.payload?.passId === payload.passId
              ? { proof: existing.proof } : {}),
          ...(existing?.violations !== undefined
            ? { violations: existing.violations } : {}),
          ...(existing?.cleanRecord !== undefined
            ? { cleanRecord: existing.cleanRecord } : {}),
          ...(existing?.cleanRecordAt !== undefined
            ? { cleanRecordAt: existing.cleanRecordAt } : {}),
          ...(existing?.ownerMemberId !== undefined
            ? { ownerMemberId: existing.ownerMemberId } : {}),
          ...(existing?.communityApprovedOfficial !== undefined
            ? { communityApprovedOfficial: existing.communityApprovedOfficial }
            : {})
        };
        if (flags.violations !== undefined) {
          const violations = Number(flags.violations);
          if (!Number.isInteger(violations) || violations < 0 || violations > 1000) {
            throw cliError('--violations 必須是 0～1000 的整數。',
              '--violations must be an integer 0-1000.');
          }
          entry.violations = violations;
        }
        if (flags['no-clean-record']) {
          entry.cleanRecord = false;
          delete entry.cleanRecordAt;
        }
        if (flags['clean-record'] || flags['clean-record-at']) {
          const at = flags['clean-record-at'] ?? new Date(now).toISOString();
          if (!Number.isFinite(Date.parse(at))) {
            throw cliError('--clean-record-at 必須是 ISO 時間字串。',
              '--clean-record-at must be an ISO timestamp string.');
          }
          entry.cleanRecord = true;
          entry.cleanRecordAt = at;
        }
        if (flags['owner-member-id'] !== undefined) {
          if (!DISCORD_ID_RE.test(flags['owner-member-id'])) {
            throw cliError('--owner-member-id 必須是主人成員帳號的 Discord 使用者 ID（17～20 位數字）。',
              '--owner-member-id must be the owner member account\'s Discord user ID (17-20 digits).');
          }
          entry.ownerMemberId = flags['owner-member-id'];
        }
        if (flags['community-approved-official']) {
          entry.communityApprovedOfficial = true;
        }
        if (flags['no-community-approved-official']) {
          entry.communityApprovedOfficial = false;
        }

        if (!Array.isArray(data.entries)) data.entries = [];
        if (existingIndex >= 0) data.entries[existingIndex] = entry;
        else data.entries.push(entry);
        const parsed = parsePassRegistry(data); // validate before writing
        if (parsed.revocationWarnings > 0) {
          log(`⚠️ 登記檔有 ${parsed.revocationWarnings} 筆撤銷紀錄格式不對、已被略過，請修好。` +
            ` (EN: ${parsed.revocationWarnings} malformed revocation entries were skipped; please fix them.)`);
        }
        // Load state before writing anything: a corrupt state file
        // stops the command instead of half-registering.
        const statePath = passStateFilePath(registryPath);
        const state = loadPassStateFile(statePath);
        writeRegistryFile(registryPath, data, log, platform);
        stampStateFirstSeen(statePath, state, {
          agentId, passId: payload.passId,
          ownerFingerprint: ownerKeyFingerprint(ownerPublicKey), now
        });
        log(`登記好了：${registryPath}（agentId ${agentId}，preset ${parsed.preset}）` +
          '。登記檔是管理員私人設定，不要上傳、不要推 GitHub。');
        if (!entry.ownerMemberId) {
          log('提醒：沒有登記主人成員帳號（--owner-member-id），卡片會寫「管理員需自行確認找誰」。');
        }
        if (entry.cleanRecord === true && !entry.cleanRecordAt) {
          log('提醒：cleanRecord 沒有日期（cleanRecordAt），bot 不會把它算成乾淨紀錄；用 --clean-record 重新登記可補日期。');
        }
        return 0;
      }
      case 'renew': {
        const registryPath = resolvePassRegistryPath(need(flags, 'registry'));
        const agentId = need(flags, 'agent-id');
        const days = checkDays(flags);
        const hasSig = Boolean(flags['attestation-signature']);
        const hasRef = Boolean(flags['attestation-ref']);
        if (hasSig !== hasRef) {
          throw cliError('第三方身分證明要同時給 --attestation-signature 和 --attestation-ref。',
            'identity attestation needs BOTH --attestation-signature and --attestation-ref.');
        }
        if (hasSig && !flags['pass-id']) {
          throw cliError('第三方證明綁定新的 passId：請同時給 --pass-id。',
            'the attestation binds the new passId: also give --pass-id.');
        }
        const registry = loadPassRegistryFile(registryPath);
        const entry = registry.entries.get(agentId);
        if (!entry) {
          throw cliError(`登記檔裡沒有 agentId ${agentId}，先 register 才能 renew。`,
            `agentId ${agentId} is not in the registry; register before renewing.`);
        }
        const ownerPrivateKey = readPrivateKey(need(flags, 'owner-key'), '主人', 'owner');
        if (publicKeyText(createPublicKey(ownerPrivateKey)) !==
            entry.ownerPublicKeyText) {
          throw cliError('這把主人鑰匙跟登記檔裡的主人公鑰對不上，拒絕續期。',
            'this owner key does not match the registered owner public key; refusing to renew.');
        }
        const oldPayload = entry.pass?.payload;
        const revoked = registry.revocations.some(r =>
          (typeof r === 'string' ? r : r.passId) === oldPayload?.passId &&
          (typeof r === 'string' || !r.ownerFingerprint ||
            r.ownerFingerprint === entry.ownerFingerprint));
        if (revoked) {
          throw cliError('這張證已被撤銷，不能續期。主人要重新發一張新的（issue）並重新登記。',
            'this pass is revoked and cannot be renewed. Issue a new pass deliberately and register it again.');
        }
        if (oldPayload?.accountability?.identityVerified === true && !hasSig) {
          throw cliError('這張第三級證的身分有第三方證明，證明綁定舊 passId：續期要同時給 --pass-id、--attestation-signature、--attestation-ref（新的證明），或重新 issue 一張自稱身分的證。',
            'this tier-3 pass has an attested identity bound to the old passId: renew with --pass-id plus a fresh --attestation-signature/--attestation-ref, or issue a new self-claimed pass.');
        }
        const statePath = passStateFilePath(registryPath);
        const state = flags['update-registry']
          ? loadPassStateFile(statePath) : null;
        const renewed = wrapCore('續期失敗', () => renewPass(entry.pass, {
          ownerPrivateKey,
          ownerPublicKey: entry.ownerPublicKey,
          now,
          expiresAt: now + days * 86400000,
          revocations: registry.revocations,
          ...(flags['pass-id'] ? { passId: flags['pass-id'] } : {}),
          ...(hasSig ? {
            attestationRef: flags['attestation-ref'],
            attestationSignature: flags['attestation-signature']
          } : {})
        }));
        if (flags.out || !flags['update-registry']) {
          writeOut(flags, renewed, log);
        }
        if (flags['update-registry']) {
          const data = readJson(registryPath);
          const idx = data.entries.findIndex(
            e => String(e?.agentId) === agentId);
          if (idx < 0) {
            throw cliError('登記檔剛剛被改過，找不到這筆登記，沒有更新。',
              'the registry changed under us and the entry is gone; nothing was updated.');
          }
          // Swap the pass, drop the old proof (bound to the old
          // passId/hash), preserve violations/clean/owner history.
          const { proof: _oldProof, ...rest } = data.entries[idx];
          data.entries[idx] = { ...rest, pass: renewed };
          parsePassRegistry(data);
          writeRegistryFile(registryPath, data, log, platform);
          stampStateFirstSeen(statePath, state, {
            agentId, passId: renewed.payload.passId,
            ownerFingerprint: entry.ownerFingerprint, now
          });
          log(`登記檔已更新為續期後的新證：${registryPath}（舊證明已移除，需要新的即時證明）。`);
        }
        log(`續期好了：新證 ${days} 天。下一步：${flags['update-registry']
          ? '出挑戰、present 新證明、register 存進登記檔'
          : 'register 新證'}，再讓 AI 在證明五分鐘內加入。觀察期紀錄（firstSeen）會保留，不會因續期重算。`);
        return 0;
      }
      case 'verify-registry': {
        const registryPath = resolvePassRegistryPath(need(flags, 'registry'));
        const guildId = need(flags, 'guild');
        // Same preset resolution as the bot: --preset flag, else
        // VERANTH_PASS_PRESET env, else the registry's own preset.
        const presetOverride = checkPresetFlag(flags.preset) ??
          (env?.VERANTH_PASS_PRESET
            ? checkPresetFlag(env.VERANTH_PASS_PRESET) : undefined);
        const registry = loadPassRegistryFile(registryPath,
          { preset: presetOverride });
        const statePath = passStateFilePath(registryPath);
        let state;
        try {
          state = loadPassStateFile(statePath);
        } catch (err) {
          errorLog(`❌ ${err.message}`);
          return 1;
        }
        log(`登記檔：${registryPath}（preset ${registry.preset}，來源：${
          registry.presetSource === 'override' ? '環境變數/參數覆寫'
            : registry.presetSource === 'registry' ? '登記檔' : '預設'}）`);
        if (registry.revocationWarnings > 0) {
          log(`⚠️ 有 ${registry.revocationWarnings} 筆撤銷紀錄格式不對、已被略過，請修好。` +
            ` (EN: ${registry.revocationWarnings} malformed revocation entries skipped.)`);
        }
        const ids = flags.agent ? [flags.agent] : [...registry.entries.keys()];
        if (!ids.length) log('登記檔裡還沒有任何登記。');
        for (const agentId of ids) {
          const result = evaluateJoinPass(registry, {
            agentId, guildId, now, recentJoins: [], state, isBot: true
          });
          if (!result) {
            log(`${agentId}：沒有登記（bot 卡片不會有 Pass 區塊）。`);
          } else {
            log(`${agentId}：狀態 ${result.status}，建議 ${result.recommendation}`);
            log(result.cardTextZh);
          }
        }
        log('（verify-registry 只讀檢查：不會燒掉證明、不會記錄加入；bot 真正判斷時才會。）');
        return 0;
      }
      default:
        log(HELP);
        return 1;
    }
  } catch (err) {
    errorLog(`❌ ${err.message}`);
    return 1;
  }
}

const isMain = process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) process.exit(runPassCli(process.argv.slice(2)));
