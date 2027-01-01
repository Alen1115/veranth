#!/usr/bin/env node
// VERANTH Pass command-line helper (written by Muse).
//
// The Discord join event cannot challenge a joining account, so the
// proof flow happens out of band with this tool, in plain steps:
//   1. Admin:  node bot/pass-cli.js challenge --community <serverId> --registry veranth-passes.json --agent-id <discordUserId> --out challenge.json
//   2. Owner:  node bot/pass-cli.js present --pass pass.json --challenge challenge.json --agent-key agent.private.pem --out proof.json
//   3. Admin:  node bot/pass-cli.js register --registry veranth-passes.json --agent-id <discordUserId> --owner-public-key <text> --pass pass.json --proof proof.json
//   4. The agent joins the server within five minutes; the bot checks
//      the registry and puts the Pass result on the suggestion card.
// Also: keygen (owner/agent/attester keys), attest (attester signs
// a tier-3 identity attestation), issue (owner issues a pass),
// renew (owner renews via the registry revocation list),
// verify-registry (admin checks what the bot will see).
//
// Safety rules enforced here, all with bilingual plain errors and a
// nonzero exit: unknown flags are refused; --out never overwrites an
// existing file without --force (and keygen never overwrites a
// private key, force or not, and refuses symlink targets); register
// validates that pass, proof, agent id, and owner key correspond
// before writing anything; revoked/expired/forged passes and
// proofs answering unrecorded (self-minted/pre-signed) challenges
// are refused. History (cleanRecord / ownerMemberId /
// communityApprovedOfficial / firstSeen) is preserved only when
// owner key, agent key, community, pack, names, purpose, tier,
// appeal route, issuer type, and identity-verified claim are
// unchanged AND the previous pass was not revoked — an identity
// change, an appeal-route swap, or reissuing under a new passId
// after revocation resets approval/clean/contact/observation
// loudly (violations are kept), and a legitimate renewal
// (predecessor not revoked) keeps observation. (Written by
// Muse.)
// present refuses a mismatched agent key and expired, foreign,
// or prohibited challenges; issue defaults to tier 2, 30 days, and
// the public-qa pack, and a tier-3 pass is NOT attested unless a
// complete attestation (--attestation file from `attest`, or the
// signature/ref/window/attester-key flags) verifies against the
// supplied attester public key at issue time. Register refuses to
// replace a registry entry with an older-issued pass (renewal must
// not be silently undone) unless --force is given with a loud
// warning; --out never overwrites a private-key file, force or
// not. Every user-controllable value echoed to the terminal is
// stripped of control characters (no OSC/CSI escape sequences, no
// forged output lines), and printed next-step commands are quoted
// safely for PowerShell, cmd.exe, and bash alike. (Written by
// Muse.)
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
  readFileSync, writeFileSync, existsSync, lstatSync, chmodSync,
  statSync
} from 'node:fs';
import {
  generateKeyPairSync, createPrivateKey, createPublicKey, createHash
} from 'node:crypto';
import { resolve, dirname, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createPassChallenge, presentPass, issuePass, derivePairwiseOwnerRef,
  renewPass, verifyPassPresentation, ownerKeyFingerprint,
  createIdentityAttestation, verifyIdentityAttestation, normalizePassId
} from '../src/pass.js';
import {
  parsePassRegistry, loadPassRegistryFile, evaluateJoinPass,
  passStateFilePath, loadPassStateFile, savePassStateFile,
  stampFirstSeen, lookupFirstSeen, recordIssuedChallenge,
  hasIssuedChallenge, prunePassState, writePassJsonAtomic,
  duplicateJsonKey, MAX_REGISTRY_BYTES
} from './pass-registry.js';
import { resolvePassRegistryPath } from './config.js';
import {
  localeFromEnv, t, bilingualMessage, localizeBilingualMessage
} from './i18n.js';

// CLI language (written by Muse): VERANTH_LOCALE env, English by
// default, zh-TW for Traditional Chinese, anything else is a loud
// error before any command runs. Success/warning lines print in
// the chosen locale only; errors stay bilingual with the chosen
// locale first. runPassCli is synchronous, so one module-level
// locale per run is exact.
let cliLocale = 'en';
const L = (en, zh) => t(cliLocale, en, zh);

const HELP = `VERANTH Pass helper / VERANTH Pass 小工具 (written by Muse)

  keygen --out <prefix> [--role owner|agent|attester]
      Make a key pair: <prefix>.private.pem (keep it private, never
      share; never overwritten, symlink targets and symlinked
      folders refused) + prints the public key text.
      --role only changes the guidance printed: owner = pass owner,
      agent = the AI account's key, attester = third-party identity
      attester (give the public key to admins for --trusted-attester).
      產生鑰匙：私鑰檔自己保管、絕不外傳、不覆寫，畫面只印公鑰。
      --role 分主人／AI／第三方證明者，只影響說明文字。

  attest --attester-key <attester.private.pem> --pass <draft-pass.json>
         [--days 90] [--attestation-ref <id>]
         [--out attestation.json] [--force]
      Attester signs a tier-3 identity attestation for the fields in
      a draft pass file (issue a self-claimed tier-3 pass first, then
      attest it, then re-issue with --attestation). The signature
      binds passId, agent, agent key, agent name, display name,
      purpose, permission pack (scope), community, tier, ownerRef,
      ref, and an expiry (max 90 days). It cannot be transplanted
      to a bigger pack or a renamed agent.
      Explicit-field form (no --pass): --pass-id --agent-id
      --agent-public-key --agent-name --display-name --purpose
      --pack <pack> --community
      (--owner-ref <ref> | --owner-public-key <text>).
      第三方證明者簽身分證明（綁定權限包、名字與到期日，最多 90 天；
      不能移植到更大的權限包或改名）。
      先發一張自稱身分的第三級證當草稿，attest 後再帶證明重新發證。

  issue --owner-key <owner.private.pem> --agent-id <discordUserId>
        --agent-name <name> --agent-public-key <text> --purpose <text>
        --community <serverId> [--tier 1|2|3]
        [--pack public-qa|community-helper|official-announcements]
        [--days 30] [--display-name <name>] [--out pass.json] [--force]
        [--attestation attestation.json]
      Owner issues a pass for exactly one community (default tier 2,
      30 days, public-qa pack). Tier 3 needs --display-name and is
      self-claimed unless --attestation verifies against the
      attester public key inside it at issue time; whether the
      community trusts that key is the admin's decision at register
      time (--trusted-attester). Legacy flag form:
      --pass-id --attestation-signature --attestation-ref
      --attestation-issued-at --attestation-expires-at
      --attester-public-key (all required together).
      主人發一張通行證（只限一個社群；預設第二級、30 天、公開問答包）。
      第三級要 --display-name；證明簽名會當場對照證明者公鑰驗證，
      社群信不信任那把鑰匙由管理員登記時決定。

  challenge --community <serverId> --registry veranth-passes.json
            --agent-id <discordUserId> [--action public-reply]
            [--out challenge.json] [--force]
      Admin makes a five-minute challenge AND records it in the
      registry state file; only proofs answering a recorded
      challenge can earn an allow (self-minted/pre-signed proofs
      are refused). Without --registry it warns loudly.
      管理員出五分鐘挑戰並登記進狀態檔；只有回答已登記挑戰的證明
      才可能放行，自己鑄的／預先簽好的證明會被拒絕。

  present --pass pass.json --challenge challenge.json
          --agent-key <agent.private.pem> [--out proof.json] [--force]
      Agent owner answers the challenge with the agent key named in
      the pass. Expired/foreign/prohibited challenges are refused.
      AI 主人用證上寫的那把 AI 鑰匙回答挑戰，產生即時證明。

  register --registry veranth-passes.json --agent-id <discordUserId>
           --owner-public-key <text> --pass pass.json [--proof proof.json]
           [--clean-record] [--owner-member-id <discordUserId>]
           [--community-approved-official] [--preset open|general|strict]
           [--trusted-attester <publicKeyText>]
           [--untrust-attester <publicKeyText>] [--violations <n>] [--force]
      Admin saves/updates one registry entry (public material only).
      Revoked, expired, future-dated, or forged passes are refused,
      as are proofs answering unrecorded challenges (unless
      --force, loudly; the bot still restricts them at join).
      History is preserved only when owner/agent key, community,
      pack, names, purpose, tier, appeal route, issuer type, and
      identity-verified claim are unchanged AND the previous pass
      was not revoked; an identity change, an appeal-route swap,
      or a new passId after revocation resets approval/clean-
      record/contact/observation loudly (violations kept).
      Renewal of a non-revoked pass keeps the observation window.
      The agent account must be a Discord BOT account. Registering a
      pass issued EARLIER than the existing entry is refused (it
      would undo a renewal) unless --force, which warns loudly.
      --trusted-attester trusts that attester key GLOBALLY and
      PERMANENTLY for every entry in this registry (loud warning
      at register time); remove it later with --untrust-attester.
      --registry relative paths resolve from the bot folder; a
      symlinked registry file is refused.
      管理員把一筆登記存進登記檔（只有公開資料）。被撤銷、到期、
      未來日期或偽造的證會被拒絕；回答未登記挑戰的證明也會被拒絕。
      換主人／鑰匙／社群／權限包／名字／用途／等級／申訴方式／
      發證者類型／身分宣稱，或舊證被撤銷後換新 passId 時，舊核准、
      乾淨紀錄、聯絡人與觀察紀錄重置（違規保留）並大聲警告；
      未被撤銷的續期保留觀察期。
      AI 帳號必須是 Discord bot 帳號。

  renew --registry veranth-passes.json --agent-id <discordUserId>
        --owner-key <owner.private.pem> [--days 30]
        [--out pass-renewed.json] [--force] [--update-registry]
        [--attestation attestation.json]
      Owner renews a registered pass. The registry revocation list
      is required reading: a revoked pass cannot be renewed. The new
      pass is always written to a file (--out, or
      pass-renewed-<agentId>.json) and the exact next commands
      (challenge / present / register with the NEW pass file) are
      printed. --update-registry also swaps the entry to the new
      pass and drops the old proof (a fresh proof is still needed).
      主人續期已登記的證；被撤銷的證不能續期。新證一定寫成檔案，
      並印出下一步照抄的指令（用新證檔，不要用舊的）。

  verify-registry --registry veranth-passes.json --guild <serverId>
                  [--agent <discordUserId>] [--preset open|general|strict]
      Admin checks what the bot will conclude right now (same preset
      resolution, coordination window, and consumed-nonce state as
      the bot; read-only — no proof is burned by checking). The
      registered agent account must be a Discord BOT account; a
      human account never takes the pass path.
      管理員先檢查 bot 現在會怎麼判斷（只讀，不會燒掉證明）。
      登記的 AI 帳號必須是 Discord bot 帳號，真人帳號不會走 Pass。

--out never overwrites an existing file without --force, and never
overwrites a private-key file at all, force or not.
--out 不會覆寫已存在的檔案，除非加 --force；私鑰檔永遠不覆寫。
Printed next-step commands (renew, attest) are quoted so they can
be pasted into PowerShell, cmd.exe, or bash as-is; a value that
cannot be quoted safely in all three (containing " $ \` % or !)
is refused before anything is written — rename the file instead.
印出的下一步指令（renew、attest）已安全引用，可直接貼進
PowerShell、cmd.exe 或 bash；含 " $ \` % ! 無法安全引用的值
會在寫入任何檔案前被拒絕，請把檔案改名避開這些字元。
A pass proves authorization, not behavior. 證證明授權，不證明行為。`;

const ACTIONS = ['public-reply', 'answer-when-mentioned', 'post-links-public',
  'post-announcements', 'direct-message', 'post-links', 'proactive-mention'];
const PACKS = ['public-qa', 'community-helper', 'official-announcements'];
const PRESETS = ['open', 'general', 'strict'];
const DISCORD_ID_RE = /^[1-9]\d{16,19}$/;
const PEM_PRIVATE_KEY_RE = /-----BEGIN[^-]*PRIVATE KEY-----/i;

/** Terminal-echo safety (red-team M1/Low, written by Muse): values
 *  that come from argv, a pass/challenge/registry file someone else
 *  wrote, or an OS/core error message must never reach the terminal
 *  raw. An ESC starts an OSC/CSI sequence (clickable-link spoofing,
 *  title/clipboard writes, screen clearing), CR overwrites the line
 *  just printed, and a newline forges a whole extra output line —
 *  e.g. a fake "✅ registered" under a real refusal. sanitizeEcho
 *  is applied to every user-controllable value interpolated into a
 *  log/error line: C0/C1 controls (newline included), line/paragraph
 *  separators, bidi overrides and zero-width spoofing chars become
 *  a visible �, lone surrogates likewise, and the echo is capped
 *  so a megabyte-long id cannot flood the terminal. */
const ECHO_UNSAFE_RE =
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
function sanitizeEcho(value, max = 512) {
  const text = String(value ?? '')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '�')
    .replace(ECHO_UNSAFE_RE, '�');
  const points = [...text];
  return points.length > max ? points.slice(0, max).join('') + '…' : text;
}
/** Output-boundary backstop (written by Muse): even a value some
 *  interpolation missed (a registry-loader error, card text) cannot
 *  emit a terminal escape sequence or overwrite a printed line.
 *  Only the control characters themselves are removed — an OSC/CSI
 *  payload stays visible as inert text instead of being swallowed
 *  together with whatever real text followed it. Legitimate
 *  newlines/tabs (HELP, printed JSON, the Pass card) survive here;
 *  newline forgery inside a single logical line is stopped by
 *  sanitizeEcho at interpolation time and, for errors, by
 *  sanitizeErrorForTerminal below. */
// Zero-width joiners etc. stay: they are inert in a terminal and
// legitimate inside printed JSON (emoji sequences); only true
// terminal controls and bidi overrides are removed here.
const TERMINAL_UNSAFE_RE =
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
const stripTerminalControls = text =>
  String(text ?? '').replace(TERMINAL_UNSAFE_RE, '');
/** An error is one logical line (plus the static HELP block when a
 *  caller appended it): any other newline/CR inside it came from a
 *  user-controllable value and would forge extra output lines, so
 *  it becomes �. HELP itself is static text and stays intact. */
function sanitizeErrorForTerminal(message) {
  const text = stripTerminalControls(message);
  const helpSuffix = `\n${HELP}`;
  const head = text.endsWith(helpSuffix)
    ? text.slice(0, -helpSuffix.length) : text;
  const tail = text.endsWith(helpSuffix) ? helpSuffix : '';
  return head.replace(/[\r\n]/g, '�') + tail;
}

function cliError(zh, en) {
  // Some callers append HELP to the Chinese text; keep HELP after
  // the bilingual line, in both locales, instead of burying it
  // inside one language's half.
  const helpSuffix = `\n${HELP}`;
  const withHelp = zh.endsWith(helpSuffix);
  const zhText = withHelp ? zh.slice(0, -helpSuffix.length) : zh;
  return new Error(bilingualMessage(cliLocale, en, zhText) +
    (withHelp ? helpSuffix : ''));
}
/** Core TypeErrors are English; wrap them with a localized lead-in
 *  so every failure is bilingual and says which step failed. */
function wrapCore(zh, en, fn) {
  try { return fn(); } catch (err) {
    if (err.message?.includes('(EN:') ||
        err.message?.includes('（中文：')) throw err;
    const detail = sanitizeEcho(err.message, 1000);
    throw cliError(`${zh}：${detail}`, `${en}: ${detail}`);
  }
}

const FLAG_SPECS = {
  keygen: { bool: ['force'], value: ['out', 'role'] },
  attest: {
    bool: ['force'],
    value: ['attester-key', 'pass', 'pass-id', 'agent-id',
      'agent-public-key', 'agent-name', 'display-name', 'purpose',
      'pack', 'community',
      'tier', 'owner-ref', 'owner-public-key', 'days',
      'attestation-ref', 'out']
  },
  issue: {
    bool: ['force', 'identity-verified'],
    value: ['owner-key', 'agent-id', 'agent-name', 'agent-public-key',
      'purpose', 'community', 'tier', 'pack', 'days', 'display-name',
      'out', 'appeal-route', 'pass-id', 'attestation',
      'attestation-signature', 'attestation-ref',
      'attestation-issued-at', 'attestation-expires-at',
      'attester-public-key']
  },
  challenge: {
    bool: ['force'],
    value: ['community', 'action', 'out', 'registry', 'agent-id']
  },
  present: { bool: ['force'], value: ['pass', 'challenge', 'agent-key', 'out'] },
  register: {
    bool: ['clean-record', 'no-clean-record', 'community-approved-official',
      'no-community-approved-official', 'force'],
    value: ['registry', 'agent-id', 'owner-public-key', 'pass', 'proof',
      'owner-member-id', 'preset', 'violations', 'clean-record-at'],
    repeat: ['trusted-attester', 'untrust-attester']
  },
  renew: {
    bool: ['force', 'update-registry'],
    value: ['registry', 'agent-id', 'owner-key', 'days', 'out', 'pass-id',
      'attestation', 'attestation-signature', 'attestation-ref',
      'attestation-issued-at', 'attestation-expires-at',
      'attester-public-key']
  },
  'verify-registry': { bool: [], value: ['registry', 'guild', 'agent', 'preset'] }
};

function parseFlags(command, args) {
  const spec = FLAG_SPECS[command];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--') || arg === '--') {
      throw cliError(`看不懂的參數「${sanitizeEcho(arg)}」，照下面範例寫。\n${HELP}`,
        `unrecognized argument "${sanitizeEcho(arg)}"; follow the examples below.`);
    }
    const eq = arg.indexOf('=');
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    const inlineValue = eq >= 0 ? arg.slice(eq + 1) : undefined;
    if (spec.bool.includes(name)) {
      if (inlineValue !== undefined) {
        throw cliError(`--${sanitizeEcho(name)} 是開關，不用給值。`,
          `--${sanitizeEcho(name)} is a switch and takes no value.`);
      }
      flags[name] = true;
      continue;
    }
    const repeatable = (spec.repeat ?? []).includes(name);
    if (!spec.value.includes(name) && !repeatable) {
      throw cliError(`不認識的參數 --${sanitizeEcho(name)}（${sanitizeEcho(command)} 沒有這個選項），照下面範例寫。\n${HELP}`,
        `unknown flag --${sanitizeEcho(name)} for ${sanitizeEcho(command)}; follow the examples below.`);
    }
    let value = inlineValue;
    if (value === undefined) {
      if (i + 1 >= args.length || args[i + 1].startsWith('--')) {
        throw cliError(`--${sanitizeEcho(name)} 後面少了值。`, `--${sanitizeEcho(name)} is missing its value.`);
      }
      value = args[++i];
    }
    if (repeatable) {
      (flags[name] ??= []).push(value);
    } else {
      if (flags[name] !== undefined) {
        throw cliError(`--${sanitizeEcho(name)} 給了兩次，只留一個。`,
          `--${sanitizeEcho(name)} was given twice; keep one.`);
      }
      flags[name] = value;
    }
  }
  return flags;
}
const need = (flags, name) => {
  if (!flags[name]) {
    throw cliError(`少了 --${sanitizeEcho(name)}，照下面範例補上。\n${HELP}`,
      `missing --${sanitizeEcho(name)}; add it following the examples below.`);
  }
  return flags[name];
};

// JSON input guards (written by Muse): size cap, nesting cap, and
// duplicate-key detection. JSON.parse silently keeps the last of
// duplicate keys, so {"passId":"good","passId":"evil"} must be
// refused before parsing, not half-read.
const MAX_JSON_BYTES = 16 * 1024 * 1024;
const MAX_JSON_DEPTH = 64;
function assertNoDuplicateJsonKeys(text, path) {
  // Shared scanner with the registry/state loaders (audit round
  // 4, written by Muse): one duplicate-key rule everywhere.
  let depth = 0;
  let maxDepth = 0;
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') {
      depth++;
      if (depth > maxDepth) maxDepth = depth;
    } else if (ch === '}' || ch === ']') depth--;
  }
  if (maxDepth > MAX_JSON_DEPTH) {
    throw cliError(`JSON 檔 ${sanitizeEcho(path)} 巢狀太深（超過 ${MAX_JSON_DEPTH} 層），拒絕讀取。`,
      `JSON file ${sanitizeEcho(path)} is nested too deeply (over ${MAX_JSON_DEPTH} levels); refusing to read it.`);
  }
  const dup = duplicateJsonKey(text);
  if (dup !== null) {
    throw cliError(
      `JSON 檔 ${sanitizeEcho(path)} 有重複的欄位「${sanitizeEcho(dup, 64)}」，拒絕讀取（重複欄位會讓人看錯內容）。請刪掉重複的那一行。`,
      `JSON file ${sanitizeEcho(path)} has a duplicate key "${sanitizeEcho(dup, 64)}"; refusing to read it. Remove the duplicate line.`);
  }
}

const readJson = path => {
  // Size check BEFORE reading the whole file (audit
  // 2027-01-01): stat first, so a huge file is refused without
  // loading it into memory.
  let stat = null;
  try { stat = statSync(path); } catch { stat = null; }
  if (stat && (!stat.isFile() || stat.size > MAX_JSON_BYTES)) {
    throw cliError(
      `檔案 ${sanitizeEcho(path)} 太大（超過 ${MAX_JSON_BYTES / 1024 / 1024} MB）或不是檔案，拒絕讀取。`,
      `file ${sanitizeEcho(path)} is too large (over ${MAX_JSON_BYTES / 1024 / 1024} MB) or not a file; refusing to read it.`);
  }
  let text;
  try { text = readFileSync(path, 'utf8'); } catch {
    throw cliError(`讀不到檔案：${sanitizeEcho(path)}（檢查路徑存在）。`,
      `cannot read file: ${sanitizeEcho(path)} (check the path exists).`);
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_JSON_BYTES) {
    throw cliError(
      `檔案 ${sanitizeEcho(path)} 太大（超過 ${MAX_JSON_BYTES / 1024 / 1024} MB），拒絕讀取。`,
      `file ${sanitizeEcho(path)} is too large (over ${MAX_JSON_BYTES / 1024 / 1024} MB); refusing to read it.`);
  }
  if (PEM_PRIVATE_KEY_RE.test(text)) {
    throw cliError(`檔案 ${sanitizeEcho(path)} 裡有私鑰，這裡只能放公開資料，請不要把私鑰放進 JSON。`,
      `file ${sanitizeEcho(path)} contains a private key; only public material belongs in JSON here.`);
  }
  assertNoDuplicateJsonKeys(text, path);
  try { return JSON.parse(text); } catch {
    throw cliError(`看不懂 JSON 檔：${sanitizeEcho(path)}（內容要是完整 JSON）。`,
      `cannot parse JSON file: ${sanitizeEcho(path)} (it must be complete JSON).`);
  }
};

function readPrivateKey(path, labelZh, labelEn) {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 1024 * 1024) {
      throw cliError(`讀不到${labelZh}鑰匙檔：${sanitizeEcho(path)}（太大或不是檔案）。`,
        `cannot read the ${labelEn} key file: ${sanitizeEcho(path)} (too large or not a file).`);
    }
  } catch (err) {
    if (err?.message?.includes('鑰匙檔')) throw err;
    // Missing file falls through to the read error below.
  }
  let text;
  try { text = readFileSync(path, 'utf8'); } catch {
    throw cliError(`讀不到${labelZh}鑰匙檔：${sanitizeEcho(path)}（檢查路徑存在）。`,
      `cannot read the ${labelEn} key file: ${sanitizeEcho(path)}.`);
  }
  let key;
  try { key = createPrivateKey(text); } catch {
    throw cliError(`${labelZh}鑰匙檔看不懂：${sanitizeEcho(path)}（要是 keygen 產生的 .private.pem）。`,
      `the ${labelEn} key file is not readable: ${sanitizeEcho(path)} (it must be a keygen .private.pem).`);
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw cliError(`${labelZh}鑰匙不是 Ed25519：${sanitizeEcho(path)}。`,
      `the ${labelEn} key is not Ed25519: ${sanitizeEcho(path)}.`);
  }
  return key;
}

const publicKeyText = key =>
  key.export({ type: 'spki', format: 'der' }).toString('base64url');

function lstatOrNull(path) {
  try { return lstatSync(path); } catch { return null; }
}

/** A --out target that looks like a private-key file: a
 *  `.private.` name, a `private*.pem` name, or existing content
 *  that is a PEM private key. Such files are NEVER overwritten,
 *  --force or not (written by Muse). */
function looksLikePrivateKeyFile(path) {
  const name = basename(path).toLowerCase();
  if (name.includes('.private.') || name.endsWith('.private.pem') ||
      /^private.*\.pem$/.test(name)) return true;
  const stat = lstatOrNull(path);
  if (stat?.isFile() && stat.size <= 1024 * 1024) {
    try {
      return PEM_PRIVATE_KEY_RE.test(readFileSync(path, 'utf8'));
    } catch { return false; }
  }
  return false;
}

/** Refuse a --out target before any state changes: symlink target,
 *  private-key file (always), or existing file without --force. */
function preflightWriteOut(outPath, force) {
  if (!outPath) return;
  if (/[\u0000-\u001f\u007f]/.test(outPath)) {
    throw cliError(
      '--out 路徑裡有看不見的控制字元（例如換行），拒絕寫入，換一個正常檔名。',
      '--out path contains control characters (such as a newline); refusing to write. Pick a normal file name.');
  }
  const stat = lstatOrNull(outPath);
  if (stat?.isSymbolicLink()) {
    throw cliError(`--out 指到的 ${sanitizeEcho(outPath)} 是捷徑（symlink），拒絕寫入，換一個真正的檔案路徑。`,
      `--out target ${sanitizeEcho(outPath)} is a symlink; refusing to write through it.`);
  }
  if (looksLikePrivateKeyFile(outPath)) {
    throw cliError(
      `⚠️ ${sanitizeEcho(outPath)} 看起來是私鑰檔，永遠不覆寫（加 --force 也不行）。換一個 --out 名字，私鑰不要動它。`,
      `${sanitizeEcho(outPath)} looks like a private-key file and is never overwritten, not even with --force. Pick another --out name and leave the key alone.`);
  }
  if (stat && !force) {
    throw cliError(`${sanitizeEcho(outPath)} 已經存在，不覆寫。要覆寫請加 --force，或換一個 --out 名字。`,
      `${sanitizeEcho(outPath)} already exists and will not be overwritten. Add --force or pick another --out name.`);
  }
}

/** Write --out (or print). Refuses to overwrite without --force,
 *  refuses symlink targets outright, and never overwrites a
 *  private-key file. */
function writeOut(flags, value, log) {
  const text = JSON.stringify(value, null, 2) + '\n';
  if (!flags.out) {
    log(text.trimEnd());
    return null;
  }
  preflightWriteOut(flags.out, flags.force);
  try {
    // Output files can carry pass/proof material: owner-only
    // 0600 where the OS supports it (audit 2027-01-01). With
    // --force over an existing file, chmod after writing too.
    writeFileSync(flags.out, text,
      { flag: flags.force ? 'w' : 'wx', mode: 0o600 });
    try { chmodSync(flags.out, 0o600); } catch { /* Windows */ }
  } catch (err) {
    throw cliError(`寫不進 ${sanitizeEcho(flags.out)}：${sanitizeEcho(err.message)}（檢查資料夾存在、有寫入權限）。`,
      `cannot write ${sanitizeEcho(flags.out)}: ${sanitizeEcho(err.message)}`);
  }
  log(L(`Wrote: ${sanitizeEcho(flags.out)}`, `寫好了：${sanitizeEcho(flags.out)}`));
  return flags.out;
}

/** Registry (and its state file) must not be a symlink: writing
 *  through one could replace a file the admin did not name.
 *  Written by Muse. */
function assertRegistryNotSymlink(registryPath) {
  for (const path of [registryPath, passStateFilePath(registryPath)]) {
    if (lstatOrNull(path)?.isSymbolicLink()) {
      throw cliError(
        `⚠️ ${sanitizeEcho(path)} 是捷徑（symlink），拒絕寫入登記檔。請用真正的檔案路徑，不要用捷徑。`,
        `${sanitizeEcho(path)} is a symlink; refusing to write the registry through it. Use the real file path.`);
    }
  }
}

/** Shell-quote a value for printed next-step commands (written
 *  by Muse). The values printed here can come from a
 *  pass/registry file someone else wrote (communityId, agentId)
 *  or from a path the admin typed, and the docs teach running
 *  these commands in PowerShell AND cmd.exe (and bash elsewhere),
 *  so the quoting must be safe in all three at once. Single
 *  quotes are NOT quoting in cmd.exe — `'a&calc&'` pasted there
 *  runs calc — so this uses double quotes, inside which cmd.exe,
 *  PowerShell and POSIX sh all treat spaces, &, |, ;, <, >, ^,
 *  parentheses and single quotes as literal text. Rules:
 *  - plain [A-Za-z0-9_+=:./-] values print bare (@, % and ,
 *    are NOT bare-safe: PowerShell splatting/array syntax and
 *    cmd.exe %VAR% expansion);
 *  - everything else is double-quoted;
 *  - values containing a character no quoting makes safe in all
 *    three shells are refused instead of printed: `"` (ends the
 *    quote everywhere), `$` and backtick (expand inside double
 *    quotes in PowerShell/sh), `%` (cmd.exe expands %VAR% even
 *    inside double quotes), `!` (bash history / cmd delayed
 *    expansion), a trailing backslash (escapes the closing quote
 *    in Windows argv parsing), and control/bidi characters
 *    (including newline, which could forge a second printed
 *    command line). The admin renames the file or fixes the id,
 *    then re-runs; callers quote BEFORE writing anything, so a
 *    refusal never leaves a half-finished step behind. */
function quoteArg(value) {
  const text = String(value);
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(text)) {
    throw cliError(
      '要印出的下一步指令裡有看不見的控制字元（例如換行），拒絕印出，避免貼上時執行到藏起來的指令。請檢查登記檔／證裡的 ID 與路徑。',
      'a value in the printed next-step command contains control characters (such as a newline); refusing to print it so a pasted command cannot run something hidden. Check the ids and paths in the registry/pass.');
  }
  if (/^[A-Za-z0-9_+=:./-]+$/.test(text)) return text;
  if (/["$`%!]/.test(text) || text.endsWith('\\')) {
    throw cliError(
      '要印出的下一步指令裡有 "、$、`、% 或 ! 這類字元（或路徑以 \\ 結尾）：這種值貼進 cmd／PowerShell／bash 時沒辦法安全引用，拒絕印出，避免貼上時執行到藏起來的指令。請把檔案改名（避開這些字元）或檢查登記檔／證裡的 ID，再重新跑一次。',
      'a value in the printed next-step command contains ", $, `, %, or ! (or ends with a backslash): such a value cannot be quoted safely for cmd.exe, PowerShell, and bash at once, so it is refused instead of printed. Rename the file to avoid those characters, or check the ids in the registry/pass, then re-run.');
  }
  return `"${text}"`;
}

/** Parse an Ed25519 owner public key text or throw bilingual. */
function parsePublicKeyText(text, flag) {
  try {
    const key = createPublicKey({
      key: Buffer.from(text, 'base64url'), type: 'spki', format: 'der'
    });
    if (key.asymmetricKeyType !== 'ed25519' ||
        publicKeyText(key) !== text) throw new Error('not ed25519');
    return key;
  } catch {
    throw cliError(`${sanitizeEcho(flag)} 不是有效的 Ed25519 公鑰文字（base64url）。`,
      `${sanitizeEcho(flag)} is not a valid Ed25519 public key (base64url).`);
  }
}

function checkCommunity(value) {
  if (typeof value !== 'string' || /[\s,]/.test(value) ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(value)) {
    throw cliError('--community 只能填一個社群（伺服器 ID），一張證只限一個社群。',
      '--community takes exactly one community (server ID); one pass, one community.');
  }
  return value;
}
function checkDays(flags, defaultDays = 30) {
  const days = flags.days === undefined ? defaultDays : Number(flags.days);
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    throw cliError(`--days 必須是 1～90 的整數（預設 ${defaultDays}）。`,
      `--days must be an integer 1-90 (default ${defaultDays}).`);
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

/**
 * Resolve attestation flags into a verified attestation, or null
 * when none was given (written by Muse). Two forms, never mixed:
 * --attestation <file> (from `attest`), or the legacy flag set
 * (--attestation-signature + --attestation-ref +
 * --attestation-issued-at + --attestation-expires-at +
 * --attester-public-key, all together). The signature is verified
 * against the supplied attester public key HERE, at issue/renew
 * time: a garbage, expired, or field-mismatched attestation refuses
 * the command instead of printing as third-party verified.
 * `expected` carries the bound fields this pass will have; every
 * one must match the attestation exactly.
 */
function resolveAttestation(flags, expected, now) {
  const legacy = ['attestation-signature', 'attestation-ref',
    'attestation-issued-at', 'attestation-expires-at',
    'attester-public-key'].filter(name => flags[name]);
  if (flags.attestation && legacy.length) {
    throw cliError(
      '證明只能給一種：用 --attestation 檔案，或用整組證明旗標，不要混著給。',
      'give the attestation one way only: --attestation file, or the full flag set, not both.');
  }
  if (!flags.attestation && !legacy.length) return null;
  let attestation;
  if (flags.attestation) {
    attestation = readJson(flags.attestation);
    if (!attestation || typeof attestation !== 'object' ||
        Array.isArray(attestation)) {
      throw cliError(`證明檔看不懂：${sanitizeEcho(flags.attestation)}（要是 attest 產生的 attestation.json）。`,
        `the attestation file is not readable: ${sanitizeEcho(flags.attestation)} (it must be the attestation.json from attest).`);
    }
  } else {
    if (legacy.length !== 5) {
      throw cliError(
        '第三方身分證明要整組給：--attestation-signature、--attestation-ref、--attestation-issued-at、--attestation-expires-at、--attester-public-key（或改用 --attestation attestation.json）。少給就不算證明。',
        'identity attestation needs the full set: --attestation-signature, --attestation-ref, --attestation-issued-at, --attestation-expires-at, --attester-public-key (or use --attestation attestation.json).');
    }
    attestation = {
      type: 'community-agent-pass.identity-attestation', version: 1,
      ...expected,
      attestationRef: flags['attestation-ref'],
      issuedAt: flags['attestation-issued-at'],
      expiresAt: flags['attestation-expires-at'],
      attesterPublicKey: flags['attester-public-key'],
      signature: flags['attestation-signature']
    };
  }
  for (const [field, value] of Object.entries(expected)) {
    if (value !== undefined && attestation[field] !== value) {
      throw cliError(
        `證明綁定的 ${sanitizeEcho(field)} 跟這張證對不上，拒絕使用這份證明。請證明者照這張證的欄位重新 attest。`,
        `the attestation binds a different ${sanitizeEcho(field)} than this pass; refusing to use it. Ask the attester to attest this pass's exact fields.`);
    }
  }
  const check = verifyIdentityAttestation(
    attestation, attestation.attesterPublicKey, { now });
  if (!check.valid) {
    throw cliError(
      `⚠️ 第三方身分證明驗不過（${sanitizeEcho(check.code)}）：${sanitizeEcho(check.text, 1000)} 身分沒有被證明，拒絕發成已證明身分。請確認證明檔沒被改過、沒到期，並請證明者重新 attest。`,
      `the identity attestation does not verify (${sanitizeEcho(check.code)}): ${sanitizeEcho(check.text, 1000)} The identity is NOT verified; refusing to issue it as attested.`);
  }
  return {
    passId: attestation.passId,
    attestationRef: attestation.attestationRef,
    attestationSignature: attestation.signature,
    attestationIssuedAt: attestation.issuedAt,
    attestationExpiresAt: attestation.expiresAt,
    attesterPublicKey: attestation.attesterPublicKey
  };
}

/** Registry writes: atomic + 0600 where supported; Windows warning. */
function writeRegistryFile(registryPath, data, log, platform) {
  // Compact + byte budget (audit 2027-01-01): never write a
  // registry the 1 MiB loader would refuse on next start.
  try {
    writePassJsonAtomic(registryPath, data,
      { compact: true, maxBytes: MAX_REGISTRY_BYTES });
  } catch (err) {
    if (err?.code === 'byte-budget') {
      throw cliError(
        '登記檔會超過大小上限（1 MB），沒有寫入。請先移除舊登記／撤銷紀錄，再重新 register。',
        'the registry would exceed its size limit (1 MB); nothing was written. Remove old entries/revocations first, then register again.');
    }
    throw err;
  }
  if (platform === 'win32') {
    log(L(
      '⚠️ Windows largely ignores 0600 file permissions; keep the registry in a folder only you can read. Do not upload it or push it to GitHub.',
      '⚠️ Windows 不支援 0600 檔案權限：登記檔請放在只有你自己能看的資料夾，不要上傳、不要推 GitHub。'));
  } else {
    try { chmodSync(registryPath, 0o600); } catch {
      log(L(
        '⚠️ Could not set the registry to owner-only 0600; check its permissions yourself.',
        '⚠️ 登記檔權限沒能設成只有自己可讀（0600），請自己檢查檔案權限。'));
    }
  }
}

/** Observation continuity on renew/re-register (written by
 *  Muse): same agent/owner/community/agent key keeps the earliest
 *  firstSeen under the new passId; register/renew never STARTS
 *  observation for a pass the community has not seen join with a
 *  verified, community-challenged proof. Returns earliest or null. */
function migrateFirstSeen(state, {
  agentId, oldPassId, newPassId, ownerFingerprint, communityId,
  agentPublicKey, permissionPack, agentDisplayName, displayName
}) {
  const earliest = lookupFirstSeen(state, {
    agentId, passId: oldPassId, ownerFingerprint, communityId,
    agentPublicKey, permissionPack, agentDisplayName, displayName
  });
  if (earliest === null) return null;
  stampFirstSeen(state, {
    agentId, passId: newPassId, ownerFingerprint, now: earliest,
    verifiedProof: true, communityId, agentPublicKey,
    permissionPack, agentDisplayName, displayName
  });
  return earliest;
}

/** Pin the new identity + observation-reset tombstone in state on
 *  an identity-changing register (red-team route 3, written by
 *  Muse). Deleting state.firstSeen alone was not enough:
 *  savePassStateFile merges with the disk copy and resurrects the
 *  deleted record, and lookupFirstSeen would count the old
 *  sighting for the new pass (same owner/community/key/pack/name),
 *  silently inheriting observation after revocation/appeal-route
 *  swap. The binding tombstone (firstSeenResetAtMs) makes every
 *  pre-change sighting uncountable, and pinning the new identity
 *  hashes stops the bot from re-stripping trust the admin
 *  deliberately re-granted in this same register. Hash shape
 *  mirrors bot/pass-registry.js identityOf. */
function pinIdentityBindingAfterChange(state, {
  agentId, ownerFingerprint, payload, communityId, now
}) {
  const hashOrUndef = v => v === undefined || v === null
    ? undefined
    : createHash('sha256').update(String(v).normalize('NFC')).digest('hex');
  const identity = {
    agentKeyHash: hashOrUndef(payload.agentPublicKey),
    communityHash: hashOrUndef(communityId),
    packHash: hashOrUndef(payload.permissionPack),
    tier: Number.isInteger(payload.accountability?.tier)
      ? payload.accountability.tier : undefined,
    purposeHash: hashOrUndef(payload.purpose),
    nameHash: hashOrUndef(payload.agentDisplayName),
    displayNameHash: hashOrUndef(payload.accountability?.displayName),
    appealRouteHash: hashOrUndef(payload.appealRoute),
    issuerTypeHash: hashOrUndef(payload.accountability?.issuerType),
    identityVerifiedHash: hashOrUndef(
      payload.accountability?.identityVerified === undefined
        ? undefined
        : String(payload.accountability.identityVerified)),
    lastPassIdHash: hashOrUndef(payload.passId === undefined
      ? undefined : normalizePassId(String(payload.passId)))
  };
  state.identityBindings ??= [];
  let binding = state.identityBindings.find(b => b.agentId === agentId);
  if (!binding) {
    binding = { agentId };
    state.identityBindings.push(binding);
  }
  binding.ownerFingerprint = ownerFingerprint;
  for (const [key, value] of Object.entries(identity)) {
    if (value === undefined) delete binding[key];
    else binding[key] = value;
  }
  delete binding.strippedTrustHash;
  binding.firstSeenResetAtMs = now;
  binding.updatedAtMs = now;
}

export function runPassCli(argv, {
  log: rawLog = console.log, errorLog: rawErrorLog = console.error,
  now = Date.now(), env = process.env, platform = process.platform
} = {}) {
  // Every line this CLI prints passes the terminal backstop
  // (written by Muse): no escape sequence or line-overwrite can
  // reach the operator's terminal, whatever file the text came
  // from. Errors additionally lose forged newlines.
  const log = text => rawLog(stripTerminalControls(text));
  const errorLog = text => rawErrorLog(sanitizeErrorForTerminal(text));
  try {
    cliLocale = localeFromEnv(env);
  } catch (err) {
    errorLog(`❌ ${err.message}`);
    return 1;
  }
  try {
    const [command, ...rest] = argv;
    if (!command || command === 'help' || command === '--help' || command === '-h') {
      log(HELP);
      return 0;
    }
    if (!FLAG_SPECS[command]) {
      errorLog('❌ ' + bilingualMessage(cliLocale,
        `unknown command "${sanitizeEcho(command)}".`,
        `不認識的指令「${sanitizeEcho(command)}」。`));
      log(HELP);
      return 1;
    }
    const flags = parseFlags(command, rest);
    switch (command) {
      case 'keygen': {
        const prefix = need(flags, 'out');
        const role = flags.role ?? 'owner';
        if (!['owner', 'agent', 'attester'].includes(role)) {
          throw cliError('--role 只能是 owner（主人）、agent（AI）或 attester（第三方證明者）。',
            '--role must be owner, agent, or attester.');
        }
        const privatePath = `${prefix}.private.pem`;
        const parentDir = dirname(resolve(privatePath));
        if (lstatOrNull(parentDir)?.isSymbolicLink()) {
          throw cliError(
            `⚠️ ${sanitizeEcho(parentDir)} 是捷徑（symlink）資料夾，拒絕把私鑰寫進去。換一個真正的資料夾。`,
            `${sanitizeEcho(parentDir)} is a symlinked folder; refusing to write a private key into it. Pick a real folder.`);
        }
        const stat = lstatOrNull(privatePath);
        if (stat?.isSymbolicLink()) {
          throw cliError(`${sanitizeEcho(privatePath)} 是捷徑（symlink），拒絕把私鑰寫進去。換一個 --out 名字。`,
            `${sanitizeEcho(privatePath)} is a symlink; refusing to write a private key through it. Pick another --out name.`);
        }
        if (stat) {
          throw cliError(`${sanitizeEcho(privatePath)} 已經存在，私鑰永遠不覆寫（--force 也不行）。換一個 --out 名字。`,
            `${sanitizeEcho(privatePath)} already exists; a private key is never overwritten, not even with --force. Pick another --out name.`);
        }
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        try {
          writeFileSync(privatePath,
            privateKey.export({ type: 'pkcs8', format: 'pem' }),
            { mode: 0o600, flag: 'wx' });
        } catch (err) {
          throw cliError(`私鑰寫不進 ${sanitizeEcho(privatePath)}：${sanitizeEcho(err.message)}（檢查資料夾存在）。`,
            `cannot write the private key to ${sanitizeEcho(privatePath)}: ${sanitizeEcho(err.message)}`);
        }
        log(L(
          `Private key written: ${sanitizeEcho(privatePath)} (keep it private, never share it, never upload it)`,
          `私鑰寫好了：${sanitizeEcho(privatePath)}（自己保管，絕不傳給任何人、不要上傳）`));
        log(L(
          `Public key (give it to the admin to register): ${publicKeyText(publicKey)}`,
          `公鑰（可以給管理員登記）：${publicKeyText(publicKey)}`));
        if (role === 'attester') {
          log(L(
            'Attester key — keep the private key with the attester; give the public key to admins to register with --trusted-attester.',
            '這是第三方證明者鑰匙：私鑰只有證明者自己保管；公鑰給社群管理員，登記時用 --trusted-attester 加進信任名單，證明才算數。'));
        } else if (role === 'agent') {
          log(L(
            'Agent key — put the public key in --agent-public-key at issue time; present signs with this private key.',
            '這是 AI 帳號的鑰匙：發證時把公鑰填進 --agent-public-key，present 時用這把私鑰回答挑戰。'));
        } else {
          log(L(
            'Owner key — issue and renew sign with this private key; give the public key to the admin to register.',
            '這是主人鑰匙：發證（issue）和續期（renew）用這把私鑰，公鑰給管理員登記。'));
        }
        return 0;
      }
      case 'attest': {
        // Third-party identity attestation (written by Muse): the
        // attester signs the exact fields the tier-3 pass will
        // carry, with an expiry. Output feeds `issue --attestation`.
        const attesterPrivateKey = readPrivateKey(
          need(flags, 'attester-key'), '證明者', 'attester');
        const days = checkDays(flags, 90);
        let fields;
        if (flags.pass) {
          const draft = readJson(flags.pass);
          const payload = draft?.payload;
          if (!payload || typeof payload !== 'object') {
            throw cliError('通行證檔看不懂（沒有 payload），檢查 --pass 是不是完整的證。',
              'the pass file is not a complete pass (no payload).');
          }
          if (payload.accountability?.tier !== 3) {
            throw cliError('第三方身分證明只用在第三級的證：--pass 要先是一張第三級證（可以先發自稱身分的草稿）。',
              'identity attestation exists only for tier-3 passes: --pass must be a tier-3 pass (a self-claimed draft is fine).');
          }
          const communities = Array.isArray(payload.communities)
            ? payload.communities : [];
          if (communities.length !== 1) {
            throw cliError('一張證只限一個社群，這張草稿證的 communities 不是剛好一個，拒絕證明。',
              'one pass, one community: this draft does not name exactly one community; refusing to attest.');
          }
          fields = {
            // --pass-id may name the NEXT pass (renewal reissue):
            // every other field still binds the draft exactly,
            // including agent name and permission pack (scope), so
            // the attestation cannot be transplanted to a bigger
            // pack or a renamed agent (written by Muse).
            passId: flags['pass-id'] ?? payload.passId,
            agentId: payload.agentId,
            agentPublicKey: payload.agentPublicKey,
            agentDisplayName: payload.agentDisplayName,
            displayName: payload.accountability.displayName,
            purpose: payload.purpose,
            permissionPack: payload.permissionPack,
            communityId: communities[0],
            tier: 3, ownerRef: payload.accountability.ownerRef
          };
          const explicit = {
            'agent-id': fields.agentId,
            'agent-public-key': fields.agentPublicKey,
            'agent-name': fields.agentDisplayName,
            'display-name': fields.displayName, purpose: fields.purpose,
            pack: fields.permissionPack,
            community: fields.communityId, 'owner-ref': fields.ownerRef
          };
          for (const [flag, value] of Object.entries(explicit)) {
            if (flags[flag] !== undefined && flags[flag] !== value) {
              throw cliError(
                `--${flag} 跟草稿證上的欄位對不上。證明綁定草稿證的欄位，要改欄位請先重新發草稿證。`,
                `--${flag} does not match the draft pass. The attestation binds the draft's exact fields; re-issue the draft to change them.`);
            }
          }
          if (flags['owner-public-key'] !== undefined) {
            const ownerKey = parsePublicKeyText(
              flags['owner-public-key'], '--owner-public-key');
            if (derivePairwiseOwnerRef(ownerKey, fields.communityId) !==
                fields.ownerRef) {
              throw cliError('--owner-public-key 跟草稿證上的 ownerRef 對不上，拒絕證明。',
                '--owner-public-key does not bind to the draft pass ownerRef; refusing to attest.');
            }
            // Verify the draft's owner signature too (audit round
            // 4, written by Muse): attesting a forged draft would
            // bind the attester's name to fields no owner signed.
            const draftCheck = verifyPassPresentation(draft, null, {
              expectedAgentId: fields.agentId,
              communityId: fields.communityId,
              action: 'public-reply', now,
              revocations: [], issuedNonces: [],
              ownerPublicKey: ownerKey,
              consumedNonces: new Set(), firstSeenAt: now
            });
            const signatureOnlyMissingProof =
              draftCheck.status === 'declared' &&
              draftCheck.reasons.some(r =>
                r.code === 'pass-proof-missing');
            if (!signatureOnlyMissingProof) {
              const codes = draftCheck.reasons.map(r => r.code).join(', ');
              throw cliError(
                `⚠️ 草稿證的主人簽章驗不過（${sanitizeEcho(draftCheck.status)}: ${sanitizeEcho(codes)}），拒絕證明。請主人重新發一張正確的草稿證。`,
                `the draft pass owner signature does not verify (${sanitizeEcho(draftCheck.status)}: ${sanitizeEcho(codes)}); refusing to attest. Ask the owner to re-issue a correct draft.`);
            }
          } else {
            log(L(
              '⚠️⚠️ WARNING: without --owner-public-key the draft pass owner signature and ownerRef are NOT verified; this attestation binds the draft fields as-is. The attester must confirm the owner identity out of band, or add --owner-public-key to verify the signature here.',
              '⚠️⚠️ 警告：沒有給 --owner-public-key，草稿證的主人簽章與 ownerRef 沒有被驗證；這份證明會把草稿上的欄位（包含 ownerRef）原樣綁定。證明者必須自己用其他管道確認主人身分與這張草稿是主人發的，否則可能替冒名者背書。建議加上 --owner-public-key <主人公鑰> 當場驗簽。'));
          }
        } else {
          const community = checkCommunity(need(flags, 'community'));
          let ownerRef = flags['owner-ref'];
          if (!ownerRef && flags['owner-public-key']) {
            const ownerKey = parsePublicKeyText(
              flags['owner-public-key'], '--owner-public-key');
            ownerRef = derivePairwiseOwnerRef(ownerKey, community);
          }
          if (!ownerRef) {
            throw cliError('少了 --owner-ref 或 --owner-public-key（證明要綁定主人）。照範例補上。',
              'missing --owner-ref or --owner-public-key (the attestation binds the owner).');
          }
          if (flags.tier !== undefined && Number(flags.tier) !== 3) {
            throw cliError('第三方身分證明只用在第三級（--tier 3）。',
              'identity attestation exists only at tier 3 (--tier 3).');
          }
          if (!PACKS.includes(flags.pack)) {
            throw cliError(
              `attest 要給 --pack（${PACKS.join('、')}）：證明綁定確切權限包，不能事後升級。`,
              `attest requires --pack (${PACKS.join(', ')}): the attestation binds the exact permission pack and cannot be upgraded later.`);
          }
          if (!flags['owner-public-key']) {
            log(L(
              '⚠️⚠️ WARNING: --owner-ref without --owner-public-key is not verified against the owner key; the attester must confirm it really belongs to this owner.',
              '⚠️⚠️ 警告：只給了 --owner-ref、沒有 --owner-public-key，ownerRef 沒有被驗證是否綁定主人鑰匙；證明者必須自己確認這個 ownerRef 真的是這位主人的，否則可能替冒名者背書。'));
          }
          fields = {
            passId: need(flags, 'pass-id'),
            agentId: need(flags, 'agent-id'),
            agentPublicKey: need(flags, 'agent-public-key'),
            agentDisplayName: need(flags, 'agent-name'),
            displayName: need(flags, 'display-name'),
            purpose: need(flags, 'purpose'),
            permissionPack: flags.pack,
            communityId: community, tier: 3, ownerRef
          };
        }
        const attestation = wrapCore('簽證明失敗', 'attestation signing failed', () =>
          createIdentityAttestation({
            ...fields,
            attestationRef: flags['attestation-ref'] ?? `attest-${now}`,
            issuedAt: new Date(now).toISOString(),
            expiresAt: new Date(now + days * 86400000).toISOString()
          }, attesterPrivateKey));
        // Quote the printed next command BEFORE writing, so an
        // unquotable --out name refuses without leaving a file
        // behind (written by Muse).
        const quotedAttestationOut = quoteArg(flags.out ?? 'attestation.json');
        writeOut(flags, attestation, log);
        log(L(
          `Identity attestation signed: valid for ${days} days (expires ${sanitizeEcho(attestation.expiresAt)}), bound to passId ${sanitizeEcho(attestation.passId)}.`,
          `身分證明簽好了：${days} 天內有效（到期 ${sanitizeEcho(attestation.expiresAt)}），綁定 passId ${sanitizeEcho(attestation.passId)}。`));
        log(L(
          `Attester public key (for the admin trust list): ${sanitizeEcho(attestation.attesterPublicKey)}`,
          `證明者公鑰（給管理員登記信任名單用）：${sanitizeEcho(attestation.attesterPublicKey)}`));
        log(L(
          'Next: the owner issues with the same fields plus this attestation: ' +
            `node bot/pass-cli.js issue --owner-key <owner.private.pem> --tier 3 --attestation ${quotedAttestationOut} … (fill the other fields from the draft pass)`,
          '下一步：主人用同一組欄位發證並帶上這份證明：' +
            `node bot/pass-cli.js issue --owner-key <owner.private.pem> --tier 3 --attestation ${quotedAttestationOut} …（其他欄位照草稿證填）`));
        log(L(
          "Note: whether the community trusts this attester key is the admin's decision via --trusted-attester at register time; without that, the identity is only self-claimed.",
          '注意：社群信不信任這把證明者鑰匙，由管理員登記時用 --trusted-attester 決定；沒登記信任，身份就只是自稱。'));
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
        const wantsAttestation = Boolean(flags.attestation ||
          flags['attestation-signature'] || flags['attestation-ref'] ||
          flags['attestation-issued-at'] || flags['attestation-expires-at'] ||
          flags['attester-public-key']);
        if (flags['identity-verified'] && !wantsAttestation) {
          throw cliError('--identity-verified 不能自己宣稱：要給 --attestation attestation.json（attest 產生的證明），由第三方證明。沒有就不要加，第三級身分會標成自稱。',
            '--identity-verified cannot be self-claimed: give --attestation attestation.json from attest, or leave it off and the tier-3 identity stays self-claimed.');
        }
        if (wantsAttestation && tier !== 3) {
          throw cliError('第三方身分證明只用在第三級（--tier 3）。',
            'identity attestation exists only at tier 3 (--tier 3).');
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
        const ownerRef = derivePairwiseOwnerRef(ownerPublicKey, community);
        // Verify the attestation against the supplied attester key
        // NOW (written by Muse): garbage/expired/mismatched refuses
        // issuance; nothing prints as third-party verified on a
        // signature that does not check out.
        const attestation = wantsAttestation
          ? resolveAttestation(flags, {
              passId: flags['pass-id'],
              agentId: need(flags, 'agent-id'),
              agentPublicKey: need(flags, 'agent-public-key'),
              agentDisplayName: need(flags, 'agent-name'),
              displayName: flags['display-name'],
              purpose: need(flags, 'purpose'),
              permissionPack: pack,
              communityId: community, tier: 3, ownerRef
            }, now)
          : null;
        const attested = attestation !== null;
        const pass = wrapCore('發證失敗', 'issuing the pass failed', () => issuePass({
          ...((flags['pass-id'] ?? attestation?.passId)
            ? { passId: flags['pass-id'] ?? attestation.passId } : {}),
          agentId: need(flags, 'agent-id'),
          agentDisplayName: need(flags, 'agent-name'),
          agentPublicKey: need(flags, 'agent-public-key'),
          purpose: need(flags, 'purpose'),
          tier,
          ownerRef,
          issuerType: tier === 1 ? 'self'
            : tier === 2 ? 'community-bound'
            : attested ? 'attested-identity' : 'self',
          ...(tier === 3 ? {
            displayName: flags['display-name'],
            identityVerified: attested,
            ...(attested ? {
              attestationRef: attestation.attestationRef,
              attestationSignature: attestation.attestationSignature,
              attestationIssuedAt: attestation.attestationIssuedAt,
              attestationExpiresAt: attestation.attestationExpiresAt,
              attesterPublicKey: attestation.attesterPublicKey
            } : {})
          } : {}),
          permissionPack: pack,
          communities: [community],
          issuedAt: now,
          expiresAt: now + days * 86400000,
          appealRoute: flags['appeal-route'] ?? 'community-admin'
        }, ownerPrivateKey));
        writeOut(flags, pass, log);
        log(L(
          `Tier ${tier}, ${pack} pack, ${days} days, community ${sanitizeEcho(community)} only` +
            (tier === 3
              ? (attested
                  ? '; attestation signature verified against the supplied attester key; the community must still register that key with --trusted-attester for it to count (otherwise it is only self-claimed).'
                  : '; identity is only self-claimed (not third-party attested).')
              : '.'),
          `第 ${tier} 級、${pack} 包、${days} 天，只限社群 ${sanitizeEcho(community)}` +
            (tier === 3
              ? (attested
                  ? '，身分證明簽名已對照提供的證明者公鑰驗證通過；社群信不信任這把鑰匙，由管理員登記時用 --trusted-attester 決定（沒登記信任就只是自稱）。'
                  : '，身分只是自稱（未經第三方證明）。')
              : '。')));
        log(L(
          `Owner public key (give it to the admin to register): ${publicKeyText(ownerPublicKey)}`,
          `主人公鑰（給管理員登記用）：${publicKeyText(ownerPublicKey)}`));
        return 0;
      }
      case 'challenge': {
        const community = checkCommunity(need(flags, 'community'));
        const action = flags.action ?? 'public-reply';
        if (!ACTIONS.includes(action)) {
          throw cliError(`--action 只能是 ${ACTIONS.join('、')}。`,
            `--action must be one of ${ACTIONS.join(', ')}.`);
        }
        if (flags['agent-id'] !== undefined &&
            !/^\d{1,20}$/.test(flags['agent-id'])) {
          throw cliError('--agent-id 必須是 AI 帳號的 Discord 使用者 ID（一串數字）。',
            '--agent-id must be the agent account\'s Discord user ID (digits).');
        }
        if (flags.registry && flags['agent-id'] === undefined) {
          // A recorded challenge must bind the agent it was issued
          // for (audit round 4, written by Muse); an unbound
          // recorded challenge matches any agent presenting it.
          throw cliError(
            '⚠️ 用 --registry 出挑戰必須同時給 --agent-id <AI帳號ID>：挑戰要綁定它發給哪個 AI 帳號，沒綁定的挑戰誰拿去用都算數。',
            'challenge with --registry requires --agent-id <agentId>: a recorded challenge must bind the agent it was issued for.');
        }
        if (!flags.registry && flags['agent-id'] === undefined) {
          log(L(
            '⚠️ WARNING: without --agent-id this challenge is not bound to an agent account; use --registry <registry> --agent-id <agentId>.',
            '⚠️ 警告：沒有給 --agent-id，這份挑戰沒有綁定 AI 帳號；正式流程請加 --registry <登記檔> --agent-id <AI帳號ID>。'));
        }
        // Preflight --out before recording anything in state.
        if (flags.out) preflightWriteOut(flags.out, flags.force);
        const challenge = wrapCore('出挑戰失敗', 'creating the challenge failed', () => createPassChallenge({
          communityId: community, action, now
        }));
        if (flags.registry) {
          // Record the issued challenge in the registry state file
          // (written by Muse): only proofs answering a recorded
          // challenge can earn an allow; self-minted/pre-signed
          // proofs are refused at register and by the bot.
          const registryPath = resolvePassRegistryPath(flags.registry);
          assertRegistryNotSymlink(registryPath);
          const statePath = passStateFilePath(registryPath);
          const state = loadPassStateFile(statePath);
          const recorded = recordIssuedChallenge(state, {
            nonce: challenge.nonce, communityId: community, action,
            agentId: flags['agent-id'],
            issuedAtMs: Date.parse(challenge.issuedAt),
            expiresAtMs: Date.parse(challenge.expiresAt)
          });
          if (!recorded) {
            throw cliError(
              '⚠️ 挑戰沒能登記進狀態檔（可能已滿），拒絕出這份挑戰。請檢查登記檔旁邊的 .state.json。',
              'the challenge could not be recorded in the state file (it may be full); refusing to issue it. Check the .state.json next to the registry.');
          }
          prunePassState(state, now);
          savePassStateFile(statePath, state, { now });
          log(L(
            `Challenge recorded in ${sanitizeEcho(statePath)} (only proofs answering a community-issued challenge count).`,
            `挑戰已登記在 ${sanitizeEcho(statePath)}（社群發出的挑戰，證明才算數）。`));
        } else {
          log(L(
            '⚠️ WARNING: without --registry this challenge is not recorded; the bot and register refuse proofs answering unrecorded challenges (self-minted/pre-signed proofs do not count). Use --registry <registry> --agent-id <agentId>.',
            '⚠️ 警告：沒有給 --registry，這份挑戰沒有登記進狀態檔；bot 和 register 會拒絕回答未登記挑戰的證明（自己鑄的／預先簽好的證明不算數）。正式流程請加 --registry <登記檔> --agent-id <AI帳號ID>。'));
        }
        writeOut(flags, challenge, log);
        log(L(
          'The challenge lives five minutes: give challenge.json to the agent owner; after they answer, save proof.json into the registry and let the agent join.',
          '挑戰只有五分鐘：把 challenge.json 給 AI 主人，他回答後把 proof.json 存進登記檔，再讓 AI 加入。'));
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
          throw cliError(`這張證不允許「${sanitizeEcho(challenge.action)}」這個動作，拒絕簽證明。`,
            `this pass does not allow the action "${sanitizeEcho(challenge.action)}"; refusing to sign.`);
        }
        if (Number.isFinite(Date.parse(payload.expiresAt ?? '')) &&
            Date.parse(payload.expiresAt) <= now) {
          throw cliError('通行證已經到期，請主人先續期（renew）再證明。',
            'the pass has expired; the owner must renew it before presenting.');
        }
        const proof = wrapCore('產生證明失敗', 'creating the proof failed', () =>
          presentPass(pass, challenge, agentPrivateKey, { now }));
        writeOut(flags, proof, log);
        log(L(
          'Real-time proof created, valid for five minutes: give proof.json to the admin to save into the registry, then let the agent join the server.',
          '即時證明做好了，五分鐘內有效：把 proof.json 給管理員存進登記檔，然後讓 AI 加入伺服器。'));
        return 0;
      }
      case 'register': {
        const registryPath = resolvePassRegistryPath(need(flags, 'registry'));
        assertRegistryNotSymlink(registryPath);
        const agentId = need(flags, 'agent-id');
        if (!/^\d{1,20}$/.test(agentId)) {
          throw cliError('--agent-id 必須是 AI 帳號的 Discord 使用者 ID（一串數字）。',
            '--agent-id must be the agent account\'s Discord user ID (digits).');
        }
        const ownerPublicKeyText = need(flags, 'owner-public-key');
        const ownerPublicKey = parsePublicKeyText(
          ownerPublicKeyText, '--owner-public-key');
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
          for (const keyText of flags['trusted-attester']) {
            parsePublicKeyText(keyText, '--trusted-attester');
            // Loud, every time (audit round 4, written by Muse):
            // this is global, permanent trust for the whole
            // registry, not a per-entry or per-pass decision.
            log(L(
              '⚠️⚠️⚠️ WARNING: --trusted-attester adds this attester key to the WHOLE registry trust list: global and permanent, for every entry and every future pass, not just this one. Only trust an attester you have confirmed yourself; remove it later with --untrust-attester <same key>.',
              '⚠️⚠️⚠️ 警告：--trusted-attester 會把這把證明者公鑰加入整個登記檔的信任名單：全域、永久，對所有登記與未來所有證都有效，不是只對這一筆。這把鑰匙簽過的身分證明，bot 都會當成第三方已證明。只信任你親自確認過的證明者；要移除，之後 register 時加 --untrust-attester <同一把公鑰>。'));
          }
          const merged = new Set([
            ...(Array.isArray(data.trustedAttesters) ? data.trustedAttesters : []),
            ...flags['trusted-attester']
          ]);
          data.trustedAttesters = [...merged];
        }
        if (flags['untrust-attester']?.length) {
          const conflict = flags['untrust-attester'].filter(k =>
            flags['trusted-attester']?.includes(k));
          if (conflict.length) {
            throw cliError(
              '同一把公鑰不能同時 --trusted-attester 又 --untrust-attester，請只留一個。',
              'the same key cannot be both --trusted-attester and --untrust-attester; keep one.');
          }
          const before = Array.isArray(data.trustedAttesters)
            ? data.trustedAttesters : [];
          data.trustedAttesters = before.filter(
            k => !flags['untrust-attester'].includes(k));
          log(L(
            `Removed ${before.length - data.trustedAttesters.length} attester key(s) from the trust list (--untrust-attester); attestations from that key now count as self-claimed.`,
            `已從信任名單移除 ${before.length - data.trustedAttesters.length} 把證明者公鑰（--untrust-attester）；之後這把鑰匙簽的身分證明只會算自稱。`));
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
          throw cliError(`證上寫的 agentId（${sanitizeEcho(payload.agentId)}）跟 --agent-id（${sanitizeEcho(agentId)}）對不上，拒絕登記。`,
            `the pass agentId (${sanitizeEcho(payload.agentId)}) does not match --agent-id (${sanitizeEcho(agentId)}); refusing to register.`);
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
        // Identity change detection (written by Muse): a new
        // owner key, agent key, community, pack, or display name
        // must never inherit the old entry's official approval,
        // clean record, or owner contact. Violations are kept.
        const ownerFingerprint = ownerKeyFingerprint(ownerPublicKey);
        const oldPayload = existing?.pass?.payload ?? {};
        const identityChanges = [];
        if (existing) {
          if (existing.ownerPublicKey !== ownerPublicKeyText) {
            identityChanges.push(['主人鑰匙', 'owner key']);
          }
          if (oldPayload.agentPublicKey !== payload.agentPublicKey) {
            identityChanges.push(['AI 鑰匙', 'agent key']);
          }
          if (oldPayload.communities?.[0] !== communities[0]) {
            identityChanges.push(['社群', 'community']);
          }
          if (oldPayload.permissionPack !== payload.permissionPack) {
            identityChanges.push(['權限包', 'permission pack']);
          }
          if (oldPayload.agentDisplayName !== payload.agentDisplayName ||
              oldPayload.accountability?.displayName !==
                payload.accountability?.displayName) {
            identityChanges.push(['名字', 'display name']);
          }
          if (oldPayload.accountability?.tier !==
              payload.accountability?.tier) {
            identityChanges.push(['等級', 'tier']);
          }
          if (oldPayload.purpose !== payload.purpose) {
            identityChanges.push(['用途', 'purpose']);
          }
          // Appeal route is part of the trusted identity (red-team
          // route 3, written by Muse): swapping in a phishing
          // https:// appeal link must not silently inherit the old
          // entry's clean record, official approval, or observation.
          // Same for issuer type and the tier-3 identity-verified
          // claim flipping.
          if (oldPayload.appealRoute !== payload.appealRoute) {
            identityChanges.push(['申訴方式（appealRoute）', 'appeal route']);
          }
          if (oldPayload.accountability?.issuerType !==
              payload.accountability?.issuerType) {
            identityChanges.push(['發證者類型', 'issuer type']);
          }
          if (oldPayload.accountability?.identityVerified !==
              payload.accountability?.identityVerified) {
            identityChanges.push(['身分證明宣稱', 'identity-verified claim']);
          }
        }
        // Revoked predecessor (red-team route 3, written by Muse):
        // revocation names a passId, so the same owner/agent keys
        // with a fresh passId used to inherit clean record,
        // official approval, owner contact, and observation with
        // no warning — revocation evasion by reissue. When the
        // EXISTING entry's pass is on the revocation list (matched
        // by passId, and by the existing owner's fingerprint when
        // the record carries one) and the new pass is a different
        // passId, trust resets exactly like an identity change and
        // the warning says why. A legitimate renewal (predecessor
        // not revoked) still preserves history. Violations are
        // kept either way; explicit admin flags in this same
        // register can deliberately re-grant trust after the
        // warning.
        const parsedExisting = parsePassRegistry(data);
        let previousPassRevoked = false;
        if (existing && oldPayload.passId !== undefined &&
            normalizePassId(oldPayload.passId) !==
              normalizePassId(payload.passId)) {
          let existingFingerprint = null;
          try {
            existingFingerprint =
              ownerKeyFingerprint(existing.ownerPublicKey);
          } catch { existingFingerprint = null; }
          previousPassRevoked = parsedExisting.revocations.some(r => {
            const record = typeof r === 'string' ? { passId: r } : r;
            return normalizePassId(record.passId) ===
                normalizePassId(oldPayload.passId) &&
              (!record.ownerFingerprint ||
                record.ownerFingerprint === existingFingerprint ||
                record.ownerFingerprint === ownerFingerprint);
          });
          if (previousPassRevoked) {
            identityChanges.push([
              '舊證已被撤銷、換了新證（passId 不同）',
              'previous pass was revoked and this is a new passId'
            ]);
          }
        }
        const identityChanged = identityChanges.length > 0;
        // Registering a revoked or expired pass is refused outright
        // (written by Muse; docs claim made true), proof or not,
        // --force or not. Renew/reissue deliberately instead.
        const isRevoked = parsedExisting.revocations.some(r => {
          const record = typeof r === 'string' ? { passId: r } : r;
          return normalizePassId(record.passId) ===
              normalizePassId(payload.passId) &&
            (!record.ownerFingerprint ||
              record.ownerFingerprint === ownerFingerprint);
        });
        if (isRevoked) {
          throw cliError(
            '⚠️ 這張證已被撤銷，拒絕登記。主人要重新發一張新的證（issue）再登記；撤銷紀錄還在就不能登記這張。',
            'this pass is revoked; refusing to register it. Issue a new pass deliberately and register that instead.');
        }
        const expiresMs = Date.parse(payload.expiresAt ?? '');
        if (!Number.isFinite(expiresMs) || expiresMs <= now) {
          throw cliError(
            '⚠️ 這張證已到期（或到期時間看不懂），拒絕登記。請主人先續期（renew）或重新發證再登記。',
            'this pass is expired (or its expiry is unreadable); refusing to register it. Renew or reissue first.');
        }
        if (Number.isFinite(Date.parse(payload.issuedAt ?? '')) &&
            Date.parse(payload.issuedAt) > now + 5 * 60000) {
          throw cliError(
            '⚠️ 這張證的發證時間在未來，拒絕登記。檢查主人電腦時間，重新發證。',
            'this pass is future-dated; refusing to register it. Check the owner clock and reissue.');
        }
        // Load state before writing anything: a corrupt state file
        // stops the command instead of half-registering.
        const statePath = passStateFilePath(registryPath);
        const state = loadPassStateFile(statePath);
        // Renewal must not be silently undone (written by Muse):
        // registering a pass issued earlier than the existing entry
        // for this agent is refused unless --force, loudly.
        const existingIssuedMs = Date.parse(
          existing?.pass?.payload?.issuedAt ?? '');
        const newIssuedMs = Date.parse(payload.issuedAt ?? '');
        if (existing && Number.isFinite(existingIssuedMs) &&
            Number.isFinite(newIssuedMs) &&
            newIssuedMs < existingIssuedMs) {
          if (!flags.force) {
            throw cliError(
              `⚠️ 這張證的發證時間（${sanitizeEcho(payload.issuedAt)}）比登記檔裡現有的證（${sanitizeEcho(existing.pass.payload.issuedAt)}）還舊，拒絕登記——登記舊證會把續期蓋掉。請登記續期後的新證檔；真的要換回舊證，加 --force 並先看清楚。`,
              `this pass was issued earlier (${sanitizeEcho(payload.issuedAt)}) than the registered pass (${sanitizeEcho(existing.pass.payload.issuedAt)}); refusing to register it — that would undo a renewal. Register the renewed pass file, or add --force if you really mean to roll back.`);
          }
          log(L(
            '⚠️⚠️ WARNING: --force is rolling the registry back to an older-issued pass; this undoes the renewal, and the new pass proof/observation may no longer match. Continue only if that is really what you want.',
            '⚠️⚠️ 警告：你用 --force 把登記換成一張更舊的證，續期會被蓋掉，新證的證明與觀察紀錄可能對不上。確定這是你要的再繼續看結果。'));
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
          const challengeIssuedMs = Date.parse(proof.challengeIssuedAt ?? '');
          const checkAt = Number.isFinite(challengeIssuedMs)
            ? challengeIssuedMs + 1000 : now;
          const check = verifyPassPresentation(pass, proof, {
            expectedAgentId: agentId,
            communityId: communities[0],
            action: proof.action,
            now: checkAt,
            revocations: parsedExisting.revocations,
            // Correspondence check only; the recorded-challenge
            // gate right below enforces community issuance (or
            // --force with a loud warning). Explicit unsafe flag,
            // never an omission. (Audit round 4, Muse.)
            allowSelfMintedUnsafe: true,
            ownerPublicKey,
            consumedNonces: new Set(),
            trustedAttesters: parsedExisting.trustedAttesters,
            communityApprovedOfficial:
              flags['community-approved-official'] === true ||
              (!identityChanged &&
                existing?.communityApprovedOfficial === true),
            firstSeenAt: checkAt
          });
          if (check.status !== 'verified') {
            const codes = check.reasons.map(r => r.code).join(', ');
            throw cliError(`證明跟這張證對不上（${sanitizeEcho(codes)}），拒絕登記。請重新 present 一次，確認用的是證上的 AI 鑰匙。`,
              `the proof does not verify against this pass (${sanitizeEcho(codes)}); refusing to register. Present again with the agent key named in the pass.`);
          }
        }

        if (proof !== undefined) {
          // The proof must answer a challenge this community issued
          // and recorded (written by Muse); self-minted/pre-signed
          // proofs are refused unless the admin explicitly forces.
          const issued = hasIssuedChallenge(state, {
            nonce: proof.nonce, communityId: communities[0],
            action: proof.action, agentId, now
          });
          if (!issued) {
            if (!flags.force) {
              throw cliError(
                '⚠️ 這份證明回答的不是社群發出並登記的挑戰（可能是自己鑄的、預先簽好的，或挑戰已過期），拒絕登記。請管理員先用 challenge --registry --agent-id 出挑戰，主人回答後在五分鐘內登記。真的要登記這份證明，加 --force 並看清楚警告。',
                'this proof does not answer a recorded community-issued challenge (it may be self-minted, pre-signed, or the challenge expired); refusing to register it. Issue a challenge with challenge --registry --agent-id, have the owner answer it, and register within five minutes. Add --force only if you really mean to accept this proof.');
            }
            log(L(
              '⚠️⚠️ WARNING: --force registered a proof that does not answer a community-issued challenge; the bot will still restrict it at join time, not allow it.',
              '⚠️⚠️ 警告：你用 --force 登記了一份不是回答社群挑戰的證明；bot 加入時仍會因為挑戰未登記而限制、不會放行。'));
          }
        } else {
          // No proof: still verify the pass signature itself before
          // registering (written by Muse) — a forged pass must not
          // enter the registry just because no proof was attached.
          const check = verifyPassPresentation(pass, null, {
            expectedAgentId: agentId,
            communityId: communities[0],
            action: 'public-reply',
            now,
            revocations: parsedExisting.revocations,
            issuedNonces: [],
            ownerPublicKey,
            consumedNonces: new Set(),
            trustedAttesters: parsedExisting.trustedAttesters,
            firstSeenAt: now
          });
          const proofMissingOnly = check.status === 'declared' &&
            check.reasons.some(r => r.code === 'pass-proof-missing');
          if (!proofMissingOnly) {
            const codes = check.reasons.map(r => r.code).join(', ');
            throw cliError(
              `這張證驗不過（${sanitizeEcho(check.status)}: ${sanitizeEcho(codes)}），拒絕登記。檢查證是不是主人發的、沒被改過、社群對不對。`,
              `this pass does not verify (${sanitizeEcho(check.status)}: ${sanitizeEcho(codes)}); refusing to register it. Check it was issued by this owner, untampered, for this community.`);
          }
        }
        if (identityChanged) {
          log(L(
            `⚠️⚠️ WARNING: ${identityChanges.map(c => c[1]).join(', ')} changed for this agent. Inherited official approval, clean record, owner contact, and observation were reset and do not carry over; violations are kept. Re-register approval/contact/clean record with explicit flags only after confirming the new owner.`,
            `⚠️⚠️ 警告：這個帳號的${identityChanges.map(c => c[0]).join('、')}變了。舊的官方核准、乾淨紀錄、主人聯絡人與觀察紀錄已重置、不會繼承；違規紀錄保留。確認新主人後，再用旗標重新登記核准／聯絡人／乾淨紀錄。`));
        }
        // Preserve history unless identity changed or a flag
        // explicitly overrides it (written by Muse).
        const entry = {
          agentId,
          ownerPublicKey: ownerPublicKeyText,
          pass,
          ...(proof !== undefined ? { proof }
            : !identityChanged && existing?.proof &&
                normalizePassId(existing.pass?.payload?.passId) ===
                  normalizePassId(payload.passId)
              ? { proof: existing.proof } : {}),
          ...(existing?.violations !== undefined
            ? { violations: existing.violations } : {}),
          ...(!identityChanged && existing?.cleanRecord !== undefined
            ? { cleanRecord: existing.cleanRecord } : {}),
          ...(!identityChanged && existing?.cleanRecordAt !== undefined
            ? { cleanRecordAt: existing.cleanRecordAt } : {}),
          ...(!identityChanged && existing?.ownerMemberId !== undefined
            ? { ownerMemberId: existing.ownerMemberId } : {}),
          ...(!identityChanged &&
              existing?.communityApprovedOfficial !== undefined
            ? { communityApprovedOfficial: existing.communityApprovedOfficial }
            : identityChanged
              ? { communityApprovedOfficial: false, cleanRecord: false }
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
          log(L(
            `⚠️ ${parsed.revocationWarnings} malformed revocation entries; please fix them — malformed revocations must not be treated as nothing, the passes they name are blocked.`,
            `⚠️ 登記檔有 ${parsed.revocationWarnings} 筆撤銷紀錄格式不對，請修好（格式不對的撤銷紀錄不應被當成沒事，相關的證會被擋下）。`));
        }
        // Observation continuity (written by Muse): same
        // agent/owner/community/agent key (renewal) keeps the
        // earliest firstSeen; identity change resets it. Register
        // itself never starts observation for a new pass.
        // Write order (audit round 4, written by Muse): state
        // FIRST, registry second. If the registry write then
        // fails, the state change is fail-safe (observation reset
        // or a harmless migrated record) and re-running register
        // recovers. The old order could leave the new registry
        // entry paired with a stale firstSeen that inherits
        // observation across an identity change.
        let observationKept = false;
        if (identityChanged) {
          state.firstSeen = (state.firstSeen ?? [])
            .filter(f => f.agentId !== agentId);
          // Tombstone, not just deletion (red-team route 3,
          // written by Muse): the state merge would otherwise
          // resurrect the deleted sighting and observation would
          // be inherited by the new pass.
          pinIdentityBindingAfterChange(state, {
            agentId, ownerFingerprint, payload,
            communityId: communities[0], now
          });
        } else if (existing) {
          const earliest = migrateFirstSeen(state, {
            agentId, oldPassId: oldPayload.passId,
            newPassId: payload.passId, ownerFingerprint,
            communityId: communities[0],
            agentPublicKey: payload.agentPublicKey,
            permissionPack: payload.permissionPack,
            agentDisplayName: payload.agentDisplayName,
            displayName: payload.accountability?.displayName
          });
          observationKept = earliest !== null;
        }
        prunePassState(state, now);
        savePassStateFile(statePath, state, { now });
        writeRegistryFile(registryPath, data, log, platform);
        if (observationKept) {
          log(L(
            'Observation kept: renewal/re-register with the same owner and key does not restart the observation window.',
            '觀察期保留：續期／重新登記同主人同鑰匙，第一次被社群看到的時間不重算。'));
        }
        log(L(
          `Registered: ${sanitizeEcho(registryPath)} (agentId ${sanitizeEcho(agentId)}, preset ${sanitizeEcho(parsed.preset)}). The registry is private admin config; do not upload it or push it to GitHub.`,
          `登記好了：${sanitizeEcho(registryPath)}（agentId ${sanitizeEcho(agentId)}，preset ${sanitizeEcho(parsed.preset)}）。登記檔是管理員私人設定，不要上傳、不要推 GitHub。`));
        log(L(
          'Reminder: the registered agent account must be a Discord bot account; a human account never takes the pass path and is never treated as an authorized AI.',
          '提醒：登記的 AI 帳號必須是 Discord bot 帳號；真人帳號不會走 Pass 判斷，也不會被當成授權 AI。'));
        if (!entry.ownerMemberId) {
          if (payload.accountability?.tier === 2) {
            log(L(
              '⚠️⚠️ WARNING: tier-2 pass registered without --owner-member-id. Tier 2 does not verify the owner member binding; the label will say the owner member account is not recorded or verified, and admins will not know whom to contact. Consider adding --owner-member-id <ownerMemberId> (still admin-recorded, not verified as the owner).',
              '⚠️⚠️ 警告：這是第二級證，但沒有登記主人成員帳號（--owner-member-id）。第二級不驗證主人成員綁定，標籤只會寫「主人成員帳號未登記、未驗證本人」，出事時管理員不知道找誰。建議補登記 --owner-member-id <主人成員帳號ID>（那仍是管理員登記、未驗證本人）。'));
          } else {
            log(L(
              'Reminder: no owner member account recorded (--owner-member-id); the card will say the admin must work out whom to contact.',
              '提醒：沒有登記主人成員帳號（--owner-member-id），卡片會寫「管理員需自行確認找誰」。'));
          }
        } else {
          log(L(
            'Reminder: the owner member account is admin-recorded and not verified as the owner; the card says so. Confirm it really is the owner before registering it — a wrong id blames an innocent member.',
            '提醒：主人成員帳號是管理員登記、未驗證本人，卡片會這樣標明；填錯會冤枉到別人，登記前請親自確認那個帳號真的是主人。'));
        }
        if (entry.cleanRecord === true && !entry.cleanRecordAt) {
          log(L(
            'Reminder: cleanRecord has no date (cleanRecordAt), so the bot will not count it as a clean record; re-register with --clean-record to add the date.',
            '提醒：cleanRecord 沒有日期（cleanRecordAt），bot 不會把它算成乾淨紀錄；用 --clean-record 重新登記可補日期。'));
        }
        return 0;
      }
      case 'renew': {
        const registryPath = resolvePassRegistryPath(need(flags, 'registry'));
        if (flags['update-registry']) assertRegistryNotSymlink(registryPath);
        const agentId = need(flags, 'agent-id');
        const days = checkDays(flags);
        const wantsAttestation = Boolean(flags.attestation ||
          flags['attestation-signature'] || flags['attestation-ref'] ||
          flags['attestation-issued-at'] || flags['attestation-expires-at'] ||
          flags['attester-public-key']);
        const registry = loadPassRegistryFile(registryPath);
        const entry = registry.entries.get(agentId);
        if (!entry) {
          throw cliError(`登記檔裡沒有 agentId ${sanitizeEcho(agentId)}，先 register 才能 renew。`,
            `agentId ${sanitizeEcho(agentId)} is not in the registry; register before renewing.`);
        }
        const ownerPrivateKey = readPrivateKey(need(flags, 'owner-key'), '主人', 'owner');
        if (publicKeyText(createPublicKey(ownerPrivateKey)) !==
            entry.ownerPublicKeyText) {
          throw cliError('這把主人鑰匙跟登記檔裡的主人公鑰對不上，拒絕續期。',
            'this owner key does not match the registered owner public key; refusing to renew.');
        }
        const oldPayload = entry.pass?.payload;
        const revoked = registry.revocations.some(r =>
          normalizePassId(typeof r === 'string' ? r : r.passId) ===
            normalizePassId(oldPayload?.passId) &&
          (typeof r === 'string' || !r.ownerFingerprint ||
            r.ownerFingerprint === entry.ownerFingerprint));
        if (revoked) {
          throw cliError('這張證已被撤銷，不能續期。主人要重新發一張新的（issue）並重新登記。',
            'this pass is revoked and cannot be renewed. Issue a new pass deliberately and register it again.');
        }
        if (oldPayload?.accountability?.identityVerified === true &&
            !wantsAttestation) {
          throw cliError('這張第三級證的身分有第三方證明，證明綁定舊 passId：續期要給新的證明（--attestation attestation.json，先 attest 新 passId），或重新 issue 一張自稱身分的證。',
            'this tier-3 pass has an attested identity bound to the old passId: renew with a fresh attestation (--attestation attestation.json for the new passId), or issue a new self-claimed pass.');
        }
        // The new pass is ALWAYS written to a file (written by
        // Muse) so the printed next commands can name it exactly;
        // preflight before any registry write.
        const outPath = flags.out ?? `pass-renewed-${agentId}.json`;
        preflightWriteOut(outPath, flags.force);
        const attestation = wantsAttestation
          ? resolveAttestation(flags, {
              passId: flags['pass-id'],
              agentId: oldPayload.agentId,
              agentPublicKey: oldPayload.agentPublicKey,
              agentDisplayName: oldPayload.agentDisplayName,
              displayName: oldPayload.accountability?.displayName,
              purpose: oldPayload.purpose,
              permissionPack: oldPayload.permissionPack,
              communityId: oldPayload.communities?.[0],
              tier: oldPayload.accountability?.tier,
              ownerRef: oldPayload.accountability?.ownerRef
            }, now)
          : null;
        const requestedPassId = flags['pass-id'] ?? attestation?.passId;
        if (requestedPassId !== undefined &&
            normalizePassId(requestedPassId) ===
              normalizePassId(oldPayload?.passId)) {
          // Renewal is reissue under a fresh passId (audit round
          // 4, written by Muse); reusing the old one would carry
          // the old attestation over without re-attesting.
          throw cliError(
            '⚠️ 續期不能沿用舊 passId：續期是重新發證，要用新的 passId（舊證明綁定舊 passId，沿用等於免重新證明）。請換一個新的 --pass-id，並請證明者照新 passId 重新 attest。',
            'renewal must not reuse the old passId: renewal is reissue under a fresh passId, or the old attestation would carry over without re-attesting. Pick a new --pass-id and re-attest for it.');
        }
        const statePath = passStateFilePath(registryPath);
        const state = flags['update-registry']
          ? loadPassStateFile(statePath) : null;
        const renewed = wrapCore('續期失敗', 'renewal failed', () => renewPass(entry.pass, {
          ownerPrivateKey,
          ownerPublicKey: entry.ownerPublicKey,
          now,
          expiresAt: now + days * 86400000,
          revocations: registry.revocations,
          ...((flags['pass-id'] ?? attestation?.passId)
            ? { passId: flags['pass-id'] ?? attestation.passId } : {}),
          ...(attestation ? {
            attestationRef: attestation.attestationRef,
            attestationSignature: attestation.attestationSignature,
            attestationIssuedAt: attestation.attestationIssuedAt,
            attestationExpiresAt: attestation.attestationExpiresAt,
            attesterPublicKey: attestation.attesterPublicKey
          } : {})
        }));
        // Build (and thereby validate) the printed next commands
        // BEFORE writing the new pass or touching the registry:
        // an unquotable registry path / agent id refuses here,
        // with nothing half-done (written by Muse).
        const community = renewed.payload.communities[0];
        const nextCommands = [
          `1. node bot/pass-cli.js challenge --community ${quoteArg(community)} --registry ${quoteArg(flags.registry)} --agent-id ${quoteArg(agentId)} --out challenge.json`,
          `2. node bot/pass-cli.js present --pass ${quoteArg(outPath)} --challenge challenge.json --agent-key <agent.private.pem> --out proof.json`,
          `3. node bot/pass-cli.js register --registry ${quoteArg(flags.registry)} --agent-id ${quoteArg(agentId)} --owner-public-key ${quoteArg(entry.ownerPublicKeyText)} --pass ${quoteArg(outPath)} --proof proof.json`
        ];
        writeOut({ out: outPath, force: flags.force }, renewed, log);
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
          // State first, registry second (audit round 4): if the
          // registry write fails, the migrated firstSeen record
          // is harmless and re-running renew/register recovers;
          // the reverse order could pair the new pass with a
          // stale observation record.
          const earliest = migrateFirstSeen(state, {
            agentId, oldPassId: oldPayload.passId,
            newPassId: renewed.payload.passId,
            ownerFingerprint: entry.ownerFingerprint,
            communityId: renewed.payload.communities[0],
            agentPublicKey: renewed.payload.agentPublicKey,
            permissionPack: renewed.payload.permissionPack,
            agentDisplayName: renewed.payload.agentDisplayName,
            displayName: renewed.payload.accountability?.displayName
          });
          prunePassState(state, now);
          savePassStateFile(statePath, state, { now });
          writeRegistryFile(registryPath, data, log, platform);
          log(L(
            `Registry updated to the renewed pass: ${sanitizeEcho(registryPath)} (old proof removed; a fresh real-time proof is needed).` +
              (earliest !== null ? ' Observation window kept.' : ''),
            `登記檔已更新為續期後的新證：${sanitizeEcho(registryPath)}（舊證明已移除，需要新的即時證明）。` +
              (earliest !== null ? '觀察期保留，不重算。' : '')));
        }
        log(L(
          `Renewed: new pass for ${days} days, written to ${sanitizeEcho(outPath)}. Next, in order (use the NEW pass file ${sanitizeEcho(outPath)}, not the old one):`,
          `續期好了：新證 ${days} 天，寫在 ${sanitizeEcho(outPath)}。下一步照順序做（用續期後的新證檔 ${sanitizeEcho(outPath)}，不要用舊證檔）：`));
        for (const line of nextCommands) log(line);
        log(L(
          "Then let the agent join within the proof's five minutes. Renewal keeps the observation window for the same owner/agent key/community; registering alone never starts observation.",
          '然後讓 AI 在證明五分鐘內加入。續期保留觀察期（同主人、同 AI 鑰匙、同社群就不重算；登記本身不會開始觀察期）。'));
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
          errorLog(`❌ ${localizeBilingualMessage(err.message, cliLocale)}`);
          return 1;
        }
        log(L(
          `Registry: ${sanitizeEcho(registryPath)} (preset ${sanitizeEcho(registry.preset)}, source: ${
            registry.presetSource === 'override' ? 'environment/flag override'
              : registry.presetSource === 'registry' ? 'registry file' : 'default'})`,
          `登記檔：${sanitizeEcho(registryPath)}（preset ${sanitizeEcho(registry.preset)}，來源：${
            registry.presetSource === 'override' ? '環境變數/參數覆寫'
              : registry.presetSource === 'registry' ? '登記檔' : '預設'}）`));
        log(L(
          '⚠️ The registered agent account must be a Discord bot account; a human account never takes the pass path and is never treated as an authorized AI. Confirm the agentId is a bot account id before registering.',
          '⚠️ 登記的 AI 帳號必須是 Discord bot 帳號：真人帳號不會走 Pass 判斷、不會被當成授權 AI。登記前先確認 agentId 是 bot 帳號的 ID。'));
        if (registry.revocationWarnings > 0) {
          log(L(
            `⚠️ ${registry.revocationWarnings} malformed revocation entries; please fix them — the passes they name are blocked.`,
            `⚠️ 有 ${registry.revocationWarnings} 筆撤銷紀錄格式不對，請修好（格式不對的撤銷紀錄不應被當成沒事，相關的證會被擋下）。`));
        }
        const ids = flags.agent ? [flags.agent] : [...registry.entries.keys()];
        if (!ids.length) log(L(
          'The registry has no entries yet.', '登記檔裡還沒有任何登記。'));
        for (const agentId of ids) {
          const result = evaluateJoinPass(registry, {
            agentId, guildId, now, recentJoins: [], state, isBot: true
          });
          if (!result) {
            log(L(
              `${sanitizeEcho(agentId)}: not registered (the bot card will have no Pass section).`,
              `${sanitizeEcho(agentId)}：沒有登記（bot 卡片不會有 Pass 區塊）。`));
          } else {
            log(L(
              `${sanitizeEcho(agentId)}: status ${sanitizeEcho(result.status)}, recommendation ${sanitizeEcho(result.recommendation)}`,
              `${sanitizeEcho(agentId)}：狀態 ${sanitizeEcho(result.status)}，建議 ${sanitizeEcho(result.recommendation)}`));
            // Pass card in the CLI locale: English by default.
            log(cliLocale === 'zh-TW' ? result.cardTextZh : result.cardTextEn);
          }
        }
        log(L(
          '(verify-registry is read-only: it burns no proof and records no join; the bot does that when it actually judges.)',
          '（verify-registry 只讀檢查：不會燒掉證明、不會記錄加入；bot 真正判斷時才會。）'));
        return 0;
      }
      default:
        log(HELP);
        return 1;
    }
  } catch (err) {
    errorLog(`❌ ${localizeBilingualMessage(err.message, cliLocale)}`);
    return 1;
  }
}

const isMain = process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) process.exit(runPassCli(process.argv.slice(2)));
