// VERANTH Discord bot — optional VERANTH Pass registry (written by Muse).
//
// OFF by default: without VERANTH_PASS_REGISTRY the bot never reads a
// registry and join cards are exactly what they were before Pass.
//
// Honest Discord limit: a GUILD_MEMBER_ADD event cannot challenge the
// joining account in-protocol (the bot reads no messages and sends no
// DMs). So the flow is registry + fresh proof: the admin keeps a local
// registry file (passes + owner PUBLIC keys + revocations), the agent
// owner answers a five-minute challenge out of band (bot/pass-cli.js),
// the admin saves the proof into the registry, and the agent joins
// while the proof is fresh. A registered pass WITHOUT fresh live proof
// never earns an allow recommendation — the card says the pass is
// registered and live proof is still pending. Only bot accounts take
// the pass path at all: a human account with a registered pass gets
// no Pass section (isBot must be exactly true).
//
// Preset resolution: VERANTH_PASS_PRESET unset (null) => the registry
// file's own `preset` wins, and `general` only when the registry is
// silent too. VERANTH_PASS_PRESET set => it overrides the registry.
// A typo'd registry preset is a loud bilingual parse error either
// way, so a broken registry can never silently run a weaker preset.
//
// Persisted state file: `<registry>.state.json` next to the registry
// (the veranth-passes.json* gitignore pattern covers the default
// name). It holds consumed proof nonces (with expiry, pruned),
// firstSeenAt records, and recent same-owner joins, so replay
// protection, new-pass observation, and coordination survive bot
// restarts. Writes are atomic (tmp file + rename, mode 0600). The
// state file is re-read on every evaluation and again at proof
// commit time, and every save merges issuedChallenges/
// consumedNonces already on disk, so two bot instances sharing
// one file do not both burn/allow the same proof (best effort:
// there is no lock, an exact-simultaneous evaluate in two
// processes can still race the reservation write). A corrupt state file
// fails closed with a plain-language review result — the bot keeps
// running, no verified wording is shown, and the corrupt file is
// never overwritten, so the admin can inspect and fix it.
//
// Proof reservation (audit round 4, written by Muse):
// evaluateJoin RESERVES the proof nonce immediately — in an
// in-flight set and in persisted state.consumedNonces — so the
// same proof cannot produce two allow cards while the first card
// is still posting (leave/rejoin race, second instance sharing
// the state file). The caller calls commitProof(result) only
// after the suggestion card was actually posted (the reservation
// stays consumed), or releaseProof(result) when the post failed
// (the proof becomes usable for the retry). This holds for
// allow, restrict (including coordinated), review, and block
// outcomes. Aggregated/overflow cards commit only when their
// summary card actually posts (bot/index.js carries the pending
// proof through the overflow bucket).
//
// Registry reload: the file's content hash is the stamp. If the
// registry is deleted or corrupt at runtime, the last good copy is
// used for a 10-minute grace period with any allow downgraded to
// review, no member label, and a plain reason on the card; after
// the grace period verified wording stops entirely (review, no
// label, proof not burned). Registry-error cards go only to
// previously-registered agents; unregistered joins get at most one
// such notice per 10 minutes. Startup is the one stricter case: a
// corrupt registry at startup refuses to start the bot with a
// plain bilingual error, because there is no last-good copy yet
// and a typo'd path should be fixed before the bot judges anyone.
// Runtime corruption has a last-good copy, hence grace instead of
// a crash. Both paths fail closed: neither ever shows verified
// wording from data that could not be read.
//
// Coordination groups by ownerFingerprint (ownerKeyFingerprint of
// the registered owner public key), never by the pairwise ownerRef
// printed in the pass. When same-owner joins cross >=3 within ten
// minutes, the result carries a retroactiveAlert naming the earlier
// joins that may already have been allowed, and the bot posts an
// extra admin alert. Known limitation (drip): joins spaced more
// than ten minutes apart never trigger this pattern check; the
// persisted window only covers the ten-minute burst. ONLY joins with
// verified live proof count toward coordination: a proof-pending
// join (anyone can register a pass for an account they do not hold
// the key for) must not pollute the window and get a later verified
// join restricted by association.
//
// firstSeen (new-pass observation anchor) is bound to agent +
// owner + guild/community + agent key + permission pack + agent/
// display name and is stamped ONLY on a
// verified, community-challenged proof presentation at join time —
// never on register or registry load, so registering early and
// waiting cannot skip the observation window. Renewal (new passId,
// same agent/owner/guild/agent key) KEEPS the observation window;
// a new owner, agent key, or guild never inherits it, and sightings
// never cross guilds. Only proofs answering a challenge recorded
// in state.issuedChallenges (pass-cli challenge --registry) can
// earn an allow; self-minted/pre-signed proofs restrict. Unexpired
// consumed/issued nonces are never evicted to fit a cap. An expired
// proof in the registry warns loudly at load/reload and on the card.
import {
  chmodSync, existsSync, readFileSync, renameSync, statSync,
  unlinkSync, writeFileSync
} from 'node:fs';
import { createHash, createPublicKey, randomBytes } from 'node:crypto';
import {
  verifyPassPresentation, recommendPassAction, formatPassAdminCard,
  formatPassMemberLabel, ownerKeyFingerprint, COMMUNITY_PRESETS,
  isPassId, normalizePassId
} from '../src/pass.js';
import { honestPassCardText } from './card.js';
import { resolvePassRegistryPath } from './config.js';
import { resolveLocale, t, bilingualMessage } from './i18n.js';

export const PASS_REGISTRY_VERSION = 1;
export const PASS_STATE_VERSION = 1;
export const PASS_JOIN_ACTION = 'public-reply';
export const REGISTRY_GRACE_MS = 10 * 60000;
export const COORDINATED_MIN = 3;
export const COORDINATED_WINDOW_MS = 10 * 60000;
export const MAX_REGISTRY_BYTES = 1024 * 1024;
export const MAX_STATE_BYTES = 4 * 1024 * 1024;
const MAX_ENTRIES = 1000;
const MAX_TRUSTED_ATTESTERS = 32;
const MAX_NAME_LENGTH = 128;
const MAX_JSON_DEPTH = 32;
const CLEAN_RECORD_TTL_MS = 30 * 86400000;
const STATE_JOIN_RETENTION_MS = 60 * 60000;
const STATE_FIRST_SEEN_RETENTION_MS = 365 * 86400000;
const NONCE_SKEW_MS = 5 * 60000;
const MAX_CONSUMED_NONCES = 50000;
const MAX_FIRST_SEEN = 5000;
const MAX_RECENT_JOINS = 10000;
const MAX_ISSUED_CHALLENGES = 10000;
const MAX_BATCH_JOINS = 1000;
const MAX_IDENTITY_BINDINGS = 1000;
// v0.7.6 (Built with Muse): the state writer must never produce a
// file its own loader refuses. Writes are compact and trimmed to a
// budget safely under the loader cap, unexpired consumed nonces
// first (they are never evicted; see trimStateForWrite).
const STATE_WRITE_BUDGET_BYTES = MAX_STATE_BYTES - 65536;
const BATCH_JOIN_RETENTION_MS = 15 * 60000;
const sha256Hex = text => createHash('sha256').update(String(text), 'utf8').digest('hex');

const ENTRY_FIELDS = ['agentId', 'ownerPublicKey', 'pass', 'proof',
  'cleanRecord', 'cleanRecordAt', 'violations', 'ownerMemberId',
  'communityApprovedOfficial'];
const TOP_FIELDS = ['version', 'preset', 'entries', 'revocations',
  'trustedAttesters'];
const PRIVATE_FIELD_RE = /private|secret|token|password|seed/i;
const PEM_PRIVATE_KEY_RE = /-----BEGIN[^-]*PRIVATE KEY-----/i;
const DISCORD_ID_RE = /^[1-9]\d{16,19}$/;
const SAFE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
// passId validation/normalization is shared with the core
// (isPassId/normalizePassId in src/pass.js, written by Muse):
// Chinese/special passIds are valid everywhere, matching is NFC.
const FINGERPRINT_RE = /^[0-9a-f]{64}$/;
const NONCE_RE = /^[A-Za-z0-9_-]{32,128}$/;

function registryError(zh, en) {
  return new Error(`Pass 登記檔有問題：${zh} (EN: pass registry problem: ${en})`);
}
function stateError(zh, en) {
  return new Error(`Pass 狀態檔有問題：${zh} (EN: pass state file problem: ${en})`);
}

/** Owner grouping fingerprint for a public key (text or KeyObject). */
export function passOwnerFingerprint(ownerPublicKey) {
  return ownerKeyFingerprint(ownerPublicKey);
}

/** State file that sits next to a registry file. */
export function passStateFilePath(registryPath) {
  return `${registryPath}.state.json`;
}

function assertNoPrivateMaterial(value, path, rawText) {
  if (typeof rawText === 'string' && PEM_PRIVATE_KEY_RE.test(rawText)) {
    throw registryError(
      '檔案裡有一整段私鑰（-----BEGIN ... PRIVATE KEY-----）。登記檔只能放公開資料，請立刻刪掉那段私鑰，並把那把鑰匙當作已外洩、重新產生。',
      'the file contains a PEM private key block. The registry holds public material only; remove it at once and treat that key as leaked — generate a new one.');
  }
  const stack = [[value, path]];
  let nodes = 0;
  while (stack.length) {
    const [current, where] = stack.pop();
    if (++nodes > 200000) {
      throw registryError('檔案內容太複雜，請照 bot/SETUP.md 的範例重寫。',
        'the file is too complex; rewrite it following the bot/SETUP.md example.');
    }
    if (typeof current === 'string') {
      if (PEM_PRIVATE_KEY_RE.test(current)) {
        throw registryError(
          `${where} 裡有一整段私鑰（PEM）。登記檔只能放公開資料，請刪掉並把那把鑰匙當作已外洩、重新產生。`,
          `${where} contains a PEM private key block. The registry holds public material only; remove it and treat that key as leaked.`);
      }
      continue;
    }
    if (!current || typeof current !== 'object') continue;
    if (Array.isArray(current)) {
      current.forEach((v, i) => stack.push([v, `${where}[${i}]`]));
      continue;
    }
    for (const [key, v] of Object.entries(current)) {
      if (PRIVATE_FIELD_RE.test(key)) {
        throw registryError(
          `${where} 裡有「${key}」欄位。登記檔只能放公開資料（證、主人公鑰、證明、撤銷清單），私鑰和鑰匙絕對不能放進來，請刪掉那一行。`,
          `${where} contains a "${key}" field. The registry holds public material only (passes, owner public keys, proofs, revocations); remove any private key or token.`);
      }
      stack.push([v, `${where}.${key}`]);
    }
  }
}

function assertJsonDepth(value) {
  const stack = [[value, 0]];
  while (stack.length) {
    const [current, depth] = stack.pop();
    if (depth > MAX_JSON_DEPTH) {
      throw registryError(
        `檔案巢狀太深（超過 ${MAX_JSON_DEPTH} 層），不像登記檔，請照 bot/SETUP.md 範例重寫。`,
        `the file is nested too deeply (over ${MAX_JSON_DEPTH} levels) to be a registry; rewrite it following the bot/SETUP.md example.`);
    }
    if (current && typeof current === 'object') {
      for (const v of Object.values(current)) stack.push([v, depth + 1]);
    }
  }
}

/** Bracket-depth scan of raw JSON text (strings ignored), so a
 *  pathologically nested file is refused before JSON.parse. */
function rawJsonDepth(text) {
  let depth = 0;
  let max = 0;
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
    else if (ch === '{' || ch === '[') { depth++; if (depth > max) max = depth; }
    else if (ch === '}' || ch === ']') depth--;
  }
  return max;
}

/** Duplicate JSON key scan (audit round 4, written by Muse),
 *  shared by the registry loader, the state loader, and
 *  bot/pass-cli.js. JSON.parse silently keeps the LAST of
 *  duplicate keys, so {"preset":"strict","preset":"open"} or a
 *  duplicated consumedNonces must be refused, not half-read.
 *  Returns the duplicated key (decoded, so a unicode-escaped
 *  spelling of the same key counts), or null when there is none
 *  / the text is malformed
 *  (JSON.parse then reports the syntax error itself). */
export function duplicateJsonKey(text) {
  if (typeof text !== 'string') return null;
  let i = 0;
  const skipWs = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i])) i++;
  };
  const readString = () => {
    if (text[i] !== '"') throw new Error('malformed');
    const start = i;
    i++;
    while (i < text.length) {
      if (text[i] === '\\') { i += 2; continue; }
      if (text[i] === '"') {
        i++;
        return JSON.parse(text.slice(start, i));
      }
      i++;
    }
    throw new Error('malformed');
  };
  const readValue = depth => {
    if (depth > 64) throw new Error('too deep');
    skipWs();
    const ch = text[i];
    if (ch === '{') {
      i++;
      const keys = new Set();
      skipWs();
      if (text[i] === '}') { i++; return null; }
      for (;;) {
        skipWs();
        const key = readString();
        if (keys.has(key)) return key;
        keys.add(key);
        skipWs();
        if (text[i] !== ':') throw new Error('malformed');
        i++;
        const dup = readValue(depth + 1);
        if (dup !== null) return dup;
        skipWs();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return null; }
        throw new Error('malformed');
      }
    }
    if (ch === '[') {
      i++;
      skipWs();
      if (text[i] === ']') { i++; return null; }
      for (;;) {
        const dup = readValue(depth + 1);
        if (dup !== null) return dup;
        skipWs();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; return null; }
        throw new Error('malformed');
      }
    }
    if (ch === '"') { readString(); return null; }
    const match = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|^true|^false|^null/
      .exec(text.slice(i, i + 64));
    if (!match) throw new Error('malformed');
    i += match[0].length;
    return null;
  };
  try {
    const dup = readValue(0);
    if (dup !== null) return dup;
    skipWs();
    if (i !== text.length) return null; // trailing junk: parse reports it
    return null;
  } catch { return null; }
}

function ownerKeyFromText(text) {
  if (typeof text !== 'string' || text.length < 40 || text.length > 200 ||
      !/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const key = createPublicKey({
      key: Buffer.from(text, 'base64url'), type: 'spki', format: 'der'
    });
    if (key.asymmetricKeyType !== 'ed25519') return null;
    // Canonical text only: the same key must have exactly one spelling.
    if (key.export({ type: 'spki', format: 'der' }).toString('base64url') !== text) {
      return null;
    }
    return key;
  } catch { return null; }
}

const isIsoTime = v => typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && Number.isFinite(Date.parse(v));

function normalizeRevocations(raw) {
  if (raw === undefined) return { revocations: [], warnings: 0 };
  if (!Array.isArray(raw) || raw.length > 100000) {
    throw registryError('revocations 必須是陣列（passId 字串或 {passId} 物件）。',
      'revocations must be an array of pass ids or {passId} objects.');
  }
  // Each entry is type-checked on its own: one bad entry is skipped
  // with a warning count instead of killing every revocation (and
  // with it, verification of every pass).
  const revocations = [];
  let warnings = 0;
  // Copy-paste whitespace (v0.7.6, Built with Muse): a revocation
  // pasted with leading/trailing spaces must still revoke — trim it,
  // count a warning so the admin fixes the file, and also record the
  // whitespace-collapsed spelling when internal runs of whitespace
  // look like a paste artifact. Dropping it would fail OPEN.
  const pushRevocation = (passId, extra = {}) => {
    const trimmed = typeof passId === 'string' ? passId.trim() : passId;
    if (!isPassId(trimmed)) return false;
    if (trimmed !== passId) warnings++;
    const asEntry = id => (Object.keys(extra).length
      ? { passId: normalizePassId(id), ...extra }
      : normalizePassId(id));
    revocations.push(asEntry(trimmed));
    const collapsed = trimmed.replace(/\s+/g, ' ');
    if (collapsed !== trimmed && isPassId(collapsed)) {
      warnings++;
      revocations.push(asEntry(collapsed));
    }
    return true;
  };
  for (const entry of raw) {
    if (typeof entry === 'string') {
      if (!pushRevocation(entry)) warnings++;
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      warnings++;
      continue;
    }
    // Unknown annotation fields are ignored, never a reason to skip
    // the revocation itself: dropping a revocation over an extra
    // field would fail OPEN. The identity fields are still strict.
    const ok = isPassId(typeof entry.passId === 'string'
        ? entry.passId.trim() : entry.passId) &&
      (entry.ownerFingerprint === undefined ||
        (typeof entry.ownerFingerprint === 'string' &&
          FINGERPRINT_RE.test(entry.ownerFingerprint))) &&
      (entry.revokedAt === undefined || isIsoTime(entry.revokedAt)) &&
      (entry.reason === undefined ||
        (typeof entry.reason === 'string' && entry.reason.length <= 200));
    if (!ok) {
      // Fail closed for the named pass: a malformed revocation
      // (bad revokedAt/reason/fingerprint) must never silently
      // un-revoke it. Keep a bare {passId} revocation. One warning
      // per malformed entry, whitespace correction included.
      const before = warnings;
      pushRevocation(entry.passId);
      warnings = before + 1;
      continue;
    }
    pushRevocation(entry.passId, {
      ...(entry.ownerFingerprint !== undefined
        ? { ownerFingerprint: entry.ownerFingerprint } : {}),
      ...(entry.revokedAt !== undefined ? { revokedAt: entry.revokedAt } : {}),
      ...(entry.reason !== undefined ? { reason: entry.reason } : {})
    });
  }
  return { revocations, warnings };
}

/**
 * Validate parsed registry JSON ->
 * { preset, presetSource, entries: Map, revocations,
 *   revocationWarnings, trustedAttesters }.
 * Pure and exported for tests. Throws bilingual plain-language
 * errors; a malformed registry must fail closed, never silently
 * half-load. Shape:
 * { version: 1, preset?: 'open'|'general'|'strict',
 *   trustedAttesters?: [base64url Ed25519 public key, ...] (max 32),
 *   entries: [{ agentId, ownerPublicKey, pass, proof?,
 *               cleanRecord?, cleanRecordAt?, violations?,
 *               ownerMemberId?, communityApprovedOfficial? }],
 *   revocations?: [passId | {passId, ownerFingerprint?, ...}] }
 * agentId is the agent's Discord user ID, and must equal the agentId
 * signed inside the pass (checked at verification time, fail closed).
 * ownerMemberId is the accountable owner's Discord member ID, shown
 * to admins as plain text (never pinged) so they know whom to find.
 * cleanRecord counts only with a cleanRecordAt within 30 days.
 * firstSeenAt is NOT a registry field; it lives in the state file.
 * `preset` option is the env override: null/undefined means the
 * registry's own preset wins (general when the registry is silent).
 */
export function parsePassRegistry(data, { preset: presetOverride, rawText } = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw registryError('檔案內容不是一個 JSON 物件，請照 bot/SETUP.md 的範例重寫。',
      'the file is not a JSON object; rewrite it following the bot/SETUP.md example.');
  }
  assertJsonDepth(data);
  if (typeof rawText === 'string') {
    const dup = duplicateJsonKey(rawText);
    if (dup !== null) {
      throw registryError(
        `登記檔有重複的欄位「${String(dup).slice(0, 64)}」，拒絕讀取（重複欄位會讓人看錯內容，後面的值會蓋掉前面的）。請刪掉重複的那一行。`,
        `the registry has a duplicate key "${String(dup).slice(0, 64)}"; refusing to read it (the later value would silently win). Remove the duplicate line.`);
    }
  }
  assertNoPrivateMaterial(data, 'registry', rawText);
  for (const key of Object.keys(data)) {
    if (!TOP_FIELDS.includes(key)) {
      throw registryError(`不認識的欄位「${key}」，請刪掉（只接受 ${TOP_FIELDS.join('、')}）。`,
        `unknown field "${key}"; only ${TOP_FIELDS.join(', ')} are accepted.`);
    }
  }
  if (data.version !== PASS_REGISTRY_VERSION) {
    throw registryError(`version 必須是 ${PASS_REGISTRY_VERSION}。`,
      `version must be ${PASS_REGISTRY_VERSION}.`);
  }
  // A typo'd registry preset is loud even when an env override is
  // set: silently ignoring it would hide a broken registry file.
  if (data.preset !== undefined &&
      (typeof data.preset !== 'string' ||
        !Object.hasOwn(COMMUNITY_PRESETS, data.preset))) {
    throw registryError(
      `登記檔裡的 preset「${String(data.preset).slice(0, 32)}」拼錯了，只能是 open、general 或 strict。就算環境變數有設定也要修好它。`,
      `the registry preset "${String(data.preset).slice(0, 32)}" is misspelled; it must be open, general, or strict. Fix it even when an environment override is set.`);
  }
  if (presetOverride !== undefined && presetOverride !== null &&
      !Object.hasOwn(COMMUNITY_PRESETS, presetOverride)) {
    throw registryError('VERANTH_PASS_PRESET 只能是 open、general 或 strict，或留空用登記檔的 preset。',
      'VERANTH_PASS_PRESET must be open, general, or strict, or empty to use the registry preset.');
  }
  const preset = presetOverride ?? data.preset ?? 'general';
  const presetSource = presetOverride != null ? 'override'
    : data.preset !== undefined ? 'registry' : 'default';

  let trustedAttesters = [];
  if (data.trustedAttesters !== undefined) {
    if (!Array.isArray(data.trustedAttesters) ||
        data.trustedAttesters.length > MAX_TRUSTED_ATTESTERS) {
      throw registryError(
        `trustedAttesters 必須是陣列，最多 ${MAX_TRUSTED_ATTESTERS} 把第三方證明者公鑰。`,
        `trustedAttesters must be an array of at most ${MAX_TRUSTED_ATTESTERS} attester public keys.`);
    }
    const seen = new Set();
    data.trustedAttesters.forEach((text, i) => {
      if (!ownerKeyFromText(text)) {
        throw registryError(
          `trustedAttesters[${i}] 不是有效的 Ed25519 公鑰文字（base64url）。`,
          `trustedAttesters[${i}] is not a valid Ed25519 public key (base64url).`);
      }
      if (!seen.has(text)) { seen.add(text); trustedAttesters.push(text); }
    });
  }

  if (!Array.isArray(data.entries) || data.entries.length > MAX_ENTRIES) {
    throw registryError(`entries 必須是陣列，最多 ${MAX_ENTRIES} 筆。`,
      `entries must be an array of at most ${MAX_ENTRIES} items.`);
  }
  const entries = new Map();
  data.entries.forEach((entry, i) => {
    const where = `entries[${i}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw registryError(`${where} 不是物件。`, `${where} is not an object.`);
    }
    for (const key of Object.keys(entry)) {
      if (!ENTRY_FIELDS.includes(key)) {
        throw registryError(`${where} 有不認識的欄位「${key}」，請刪掉。`,
          `${where} has unknown field "${key}"; remove it.`);
      }
    }
    if (typeof entry.agentId !== 'string' || !/^\d{1,20}$/.test(entry.agentId)) {
      throw registryError(`${where}.agentId 必須是 AI 帳號的 Discord 使用者 ID（一串數字）。`,
        `${where}.agentId must be the agent account's Discord user ID (digits).`);
    }
    if (entries.has(entry.agentId)) {
      throw registryError(`agentId ${entry.agentId} 登記了兩次，請只留一筆。`,
        `agentId ${entry.agentId} is registered twice; keep one entry.`);
    }
    const ownerPublicKey = ownerKeyFromText(entry.ownerPublicKey);
    if (!ownerPublicKey) {
      throw registryError(`${where}.ownerPublicKey 不是有效的 Ed25519 公鑰文字（base64url）。`,
        `${where}.ownerPublicKey is not a valid Ed25519 public key (base64url).`);
    }
    if (!entry.pass || typeof entry.pass !== 'object' || Array.isArray(entry.pass)) {
      throw registryError(`${where}.pass 必須是主人發的整張通行證物件。`,
        `${where}.pass must be the whole pass object the owner issued.`);
    }
    const payload = (entry.pass.payload &&
      typeof entry.pass.payload === 'object' && !Array.isArray(entry.pass.payload))
      ? entry.pass.payload : {};
    for (const [label, name] of [
      ['agentDisplayName', payload.agentDisplayName],
      ['displayName', payload.accountability?.displayName]
    ]) {
      if (typeof name === 'string' && [...name].length > MAX_NAME_LENGTH) {
        throw registryError(
          `${where}.pass 裡的 ${label} 太長（最多 ${MAX_NAME_LENGTH} 字），請主人用短一點的名字重新發證。`,
          `${where}.pass ${label} is too long (max ${MAX_NAME_LENGTH} characters); ask the owner to reissue with a shorter name.`);
      }
    }
    if (entry.proof !== undefined &&
        (!entry.proof || typeof entry.proof !== 'object' || Array.isArray(entry.proof))) {
      throw registryError(`${where}.proof 必須是即時證明物件，或整行刪掉。`,
        `${where}.proof must be a proof object, or remove the line.`);
    }
    if (entry.cleanRecord !== undefined && typeof entry.cleanRecord !== 'boolean') {
      throw registryError(`${where}.cleanRecord 只能是 true 或 false。`,
        `${where}.cleanRecord must be true or false.`);
    }
    if (entry.cleanRecordAt !== undefined && !isIsoTime(entry.cleanRecordAt)) {
      throw registryError(`${where}.cleanRecordAt 必須是 ISO 時間字串（例如 2026-12-28T00:00:00.000Z）。`,
        `${where}.cleanRecordAt must be an ISO timestamp string.`);
    }
    if (entry.violations !== undefined &&
        (!Number.isInteger(entry.violations) || entry.violations < 0 || entry.violations > 1000)) {
      throw registryError(`${where}.violations 必須是 0 以上的整數。`,
        `${where}.violations must be a non-negative integer.`);
    }
    if (entry.ownerMemberId !== undefined &&
        (typeof entry.ownerMemberId !== 'string' ||
          !DISCORD_ID_RE.test(entry.ownerMemberId))) {
      throw registryError(
        `${where}.ownerMemberId 必須是主人成員帳號的 Discord 使用者 ID（17～20 位數字），或整行刪掉。`,
        `${where}.ownerMemberId must be the owner member account's Discord user ID (17-20 digits), or remove the line.`);
    }
    if (entry.communityApprovedOfficial !== undefined &&
        typeof entry.communityApprovedOfficial !== 'boolean') {
      throw registryError(`${where}.communityApprovedOfficial 只能是 true 或 false。`,
        `${where}.communityApprovedOfficial must be true or false.`);
    }
    entries.set(entry.agentId, {
      ...entry,
      ownerPublicKey,
      ownerPublicKeyText: entry.ownerPublicKey,
      ownerFingerprint: ownerKeyFingerprint(ownerPublicKey)
    });
  });
  const { revocations, warnings } = normalizeRevocations(data.revocations);
  return {
    preset, presetSource, entries, revocations,
    revocationWarnings: warnings, trustedAttesters
  };
}

function parseRegistryText(text, options = {}) {
  if (rawJsonDepth(text) > MAX_JSON_DEPTH) {
    throw registryError(
      `檔案巢狀太深（超過 ${MAX_JSON_DEPTH} 層），不像登記檔，請照 bot/SETUP.md 範例重寫。`,
      `the file is nested too deeply (over ${MAX_JSON_DEPTH} levels) to be a registry; rewrite it following the bot/SETUP.md example.`);
  }
  let data;
  try { data = JSON.parse(text); } catch {
    throw registryError('登記檔不是有效的 JSON（常見原因：少了逗號或引號），請照 bot/SETUP.md 範例檢查。',
      'the registry is not valid JSON (often a missing comma or quote); check it against the bot/SETUP.md example.');
  }
  return parsePassRegistry(data, { ...options, rawText: text });
}

export function loadPassRegistryFile(filePath, options = {}) {
  let text;
  try {
    const stat = statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_REGISTRY_BYTES) {
      throw registryError('登記檔太大或不是檔案，請檢查 VERANTH_PASS_REGISTRY 指到的路徑。',
        'the registry is too large or not a file; check the VERANTH_PASS_REGISTRY path.');
    }
    text = readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err.message?.includes('Pass 登記檔')) throw err;
    throw registryError('讀不到登記檔，請檢查 VERANTH_PASS_REGISTRY 的路徑存在、bot 有權限讀。',
      'cannot read the registry file; check the VERANTH_PASS_REGISTRY path exists and is readable.');
  }
  return parseRegistryText(text, options);
}

/** Atomic JSON write: tmp file in the same directory + rename, so a
 *  crash never halves the file. Mode 0600 where the OS supports it
 *  (Windows largely ignores POSIX modes; the CLI warns there). */
export function writePassJsonAtomic(filePath, value, {
  compact = false, maxBytes = null
} = {}) {
  // Persist-time byte budget (audit 2027-01-01): the registry
  // entry file has a 1 MiB / 1000-entry load cap, so writing a
  // larger file would brick it on next load. Refuse before
  // touching disk; compact JSON keeps entries inside the cap.
  const budget = Number.isInteger(maxBytes) && maxBytes > 0
    ? maxBytes : compact ? MAX_STATE_BYTES : MAX_REGISTRY_BYTES;
  const text = (compact ? JSON.stringify(value)
    : JSON.stringify(value, null, 2)) + '\n';
  if (Buffer.byteLength(text, 'utf8') > budget) {
    const err = new Error(
      `Pass file byte budget exceeded (${budget} bytes); refusing to write a file the loader would reject. Remove old entries/revocations first.`);
    err.code = 'byte-budget';
    throw err;
  }
  const tmp = `${filePath}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  try {
    writeFileSync(tmp, text,
      { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    renameSync(tmp, filePath);
    try { chmodSync(filePath, 0o600); } catch { /* Windows: best effort */ }
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
}

// --- persisted state -------------------------------------------------------
// Format (version 1), all times are epoch milliseconds:
// {
//   "version": 1,
//   "consumedNonces": [{ "nonce": "...", "expiresAtMs": 123 }],
//   "firstSeen": [{ "agentId": "...", "passId": "...",
//                   "ownerFingerprint": "<64 hex>",
//                   "communityId": "<guildId>",
//                   "agentPublicKey": "<base64url>",
//                   "firstSeenAtMs": 123 }],
//   "recentJoins": [{ "agentId": "...", "guildId": "<guildId>",
//                     "ownerFingerprint": "<64 hex>",
//                     "joinedAtMs": 123, "verifiedProof": true }],
//   "issuedChallenges": [{ "nonce": "...", "communityId": "<guildId>",
//                     "action": "public-reply", "agentId": "...",
//                     "issuedAtMs": 123, "expiresAtMs": 123 }]
// }
// firstSeen is bound to agent+owner+community+agent key: renewal
// (new passId, same continuity) keeps observation; a reassigned
// pass, different owner/key, or different guild never inherits it.
// It is stamped only on verified, community-challenged presentation
// at join. Legacy records without community/key count only for
// their exact passId (migration). recentJoins records carry
// verifiedProof:true and guildId; records without the flag never
// count toward coordination. Written by Muse.

export function emptyPassState() {
  return {
    version: PASS_STATE_VERSION, consumedNonces: [], firstSeen: [],
    recentJoins: [], issuedChallenges: [],
    // v0.7.6 (Built with Muse): identityBindings pins each agent's
    // owner/identity so an offline owner swap is detected on restart
    // and stripped trust cannot resurrect on the next unrelated edit;
    // batchJoins persists the owner-independent coordination window.
    identityBindings: [], batchJoins: []
  };
}

/** File stamp for cache invalidation: inode+size+mtime+ctime at
 *  nanosecond precision, so an external edit is detected even when
 *  it lands inside the same millisecond with the same size, while
 *  an untouched file costs one stat instead of a full re-read,
 *  re-hash, and re-parse on every join (v0.7.6, Built with Muse).
 *  Returns 'missing' when absent, null when unstatable. */
export function passFileStamp(filePath) {
  try {
    const st = statSync(filePath, { bigint: true });
    if (!st.isFile()) return null;
    return `${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
  } catch (err) {
    return err?.code === 'ENOENT' ? 'missing' : null;
  }
}


const validTimeMs = v => Number.isFinite(v) && v > 0 && v <= 8.64e15;

/** Validate state data strictly; anything else is corrupt and the
 *  caller fails closed. Returns a fresh normalized state object. */
export function parsePassState(data) {
  const bad = () => {
    throw stateError(
      '狀態檔內容看不懂（可能被手改壞了）。bot 已先降級為管理員審核、不會放行帶證帳號；請檢查登記檔旁邊的 .state.json，修不好就刪掉它讓 bot 重建（刪掉會讓舊證明在五分鐘內有重播風險、觀察期重算）。',
      'the state file cannot be understood (it may have been hand-edited). The bot has downgraded pass joins to admin review; check the .state.json next to the registry, or delete it to rebuild (deleting reopens a five-minute replay window and restarts observation).');
  };
  if (!data || typeof data !== 'object' || Array.isArray(data)) bad();
  if (data.version !== PASS_STATE_VERSION) bad();
  for (const key of Object.keys(data)) {
    if (!['version', 'consumedNonces', 'firstSeen', 'recentJoins',
      'issuedChallenges', 'identityBindings', 'batchJoins'].includes(key)) bad();
  }
  const { consumedNonces, firstSeen, recentJoins } = data;
  const issuedChallenges = data.issuedChallenges ?? [];
  const identityBindings = data.identityBindings ?? [];
  const batchJoins = data.batchJoins ?? [];
  if (!Array.isArray(consumedNonces) || consumedNonces.length > MAX_CONSUMED_NONCES ||
      !Array.isArray(firstSeen) || firstSeen.length > MAX_FIRST_SEEN ||
      !Array.isArray(recentJoins) || recentJoins.length > MAX_RECENT_JOINS ||
      !Array.isArray(issuedChallenges) ||
      issuedChallenges.length > MAX_ISSUED_CHALLENGES ||
      !Array.isArray(identityBindings) ||
      identityBindings.length > MAX_IDENTITY_BINDINGS ||
      !Array.isArray(batchJoins) ||
      batchJoins.length > MAX_BATCH_JOINS) bad();
  for (const n of consumedNonces) {
    if (!n || typeof n !== 'object' || Array.isArray(n) ||
        typeof n.nonce !== 'string' || !NONCE_RE.test(n.nonce) ||
        !validTimeMs(n.expiresAtMs)) bad();
  }
  for (const f of firstSeen) {
    if (!f || typeof f !== 'object' || Array.isArray(f) ||
        typeof f.agentId !== 'string' || !/^\d{1,20}$/.test(f.agentId) ||
        !isPassId(f.passId) ||
        typeof f.ownerFingerprint !== 'string' ||
        !FINGERPRINT_RE.test(f.ownerFingerprint) ||
        (f.communityId !== undefined &&
          (typeof f.communityId !== 'string' ||
            !SAFE_ID_RE.test(f.communityId))) ||
        (f.agentPublicKey !== undefined &&
          (typeof f.agentPublicKey !== 'string' ||
            !/^[A-Za-z0-9_-]{40,200}$/.test(f.agentPublicKey))) ||
        (f.permissionPack !== undefined &&
          (typeof f.permissionPack !== 'string' ||
            !SAFE_ID_RE.test(f.permissionPack))) ||
        (f.agentDisplayName !== undefined &&
          (typeof f.agentDisplayName !== 'string' ||
            f.agentDisplayName.length === 0 ||
            f.agentDisplayName.length > 200)) ||
        (f.displayName !== undefined &&
          (typeof f.displayName !== 'string' ||
            f.displayName.length === 0 ||
            f.displayName.length > 200)) ||
        (f.tier !== undefined &&
          (!Number.isInteger(f.tier) || f.tier < 1 || f.tier > 3)) ||
        (f.purposeHash !== undefined &&
          (typeof f.purposeHash !== 'string' ||
            !FINGERPRINT_RE.test(f.purposeHash))) ||
        !validTimeMs(f.firstSeenAtMs)) bad();
  }
  for (const c of issuedChallenges) {
    if (!c || typeof c !== 'object' || Array.isArray(c) ||
        typeof c.nonce !== 'string' || !NONCE_RE.test(c.nonce) ||
        typeof c.communityId !== 'string' ||
        !SAFE_ID_RE.test(c.communityId) ||
        typeof c.action !== 'string' || !SAFE_ID_RE.test(c.action) ||
        (c.agentId !== undefined &&
          (typeof c.agentId !== 'string' || !/^\d{1,20}$/.test(c.agentId))) ||
        !validTimeMs(c.issuedAtMs) || !validTimeMs(c.expiresAtMs) ||
        c.expiresAtMs <= c.issuedAtMs ||
        c.expiresAtMs - c.issuedAtMs > 5 * 60000 + 1000) bad();
  }
  for (const j of recentJoins) {
    if (!j || typeof j !== 'object' || Array.isArray(j) ||
        typeof j.agentId !== 'string' || !/^\d{1,20}$/.test(j.agentId) ||
        typeof j.ownerFingerprint !== 'string' ||
        !FINGERPRINT_RE.test(j.ownerFingerprint) ||
        (j.verifiedProof !== undefined && typeof j.verifiedProof !== 'boolean') ||
        (j.guildId !== undefined &&
          (typeof j.guildId !== 'string' || !SAFE_ID_RE.test(j.guildId))) ||
        !validTimeMs(j.joinedAtMs)) bad();
  }
  const hashOrUndef = v => v === undefined ||
    (typeof v === 'string' && FINGERPRINT_RE.test(v));
  for (const b of identityBindings) {
    if (!b || typeof b !== 'object' || Array.isArray(b) ||
        typeof b.agentId !== 'string' || !/^\d{1,20}$/.test(b.agentId) ||
        typeof b.ownerFingerprint !== 'string' ||
        !FINGERPRINT_RE.test(b.ownerFingerprint) ||
        !hashOrUndef(b.agentKeyHash) || !hashOrUndef(b.communityHash) ||
        !hashOrUndef(b.packHash) || !hashOrUndef(b.purposeHash) ||
        !hashOrUndef(b.nameHash) || !hashOrUndef(b.displayNameHash) ||
        !hashOrUndef(b.appealRouteHash) || !hashOrUndef(b.issuerTypeHash) ||
        !hashOrUndef(b.identityVerifiedHash) ||
        !hashOrUndef(b.lastPassIdHash) ||
        !hashOrUndef(b.strippedTrustHash) ||
        (b.tier !== undefined &&
          (!Number.isInteger(b.tier) || b.tier < 1 || b.tier > 3)) ||
        (b.firstSeenResetAtMs !== undefined &&
          !validTimeMs(b.firstSeenResetAtMs)) ||
        !validTimeMs(b.updatedAtMs)) bad();
  }
  const boundedNum = (v, min, max) => v === undefined ||
    (Number.isFinite(v) && v >= min && v <= max);
  const nameHashOrUndef = v => v === undefined || v === '' ||
    (typeof v === 'string' && /^h:[0-9a-f]{32}$/.test(v));
  for (const j of batchJoins) {
    if (!j || typeof j !== 'object' || Array.isArray(j) ||
        typeof j.agentId !== 'string' || !/^\d{1,20}$/.test(j.agentId) ||
        typeof j.guildId !== 'string' || !SAFE_ID_RE.test(j.guildId) ||
        !validTimeMs(j.joinedAtMs) ||
        (j.isBot !== undefined && typeof j.isBot !== 'boolean') ||
        (j.passVerified !== undefined &&
          typeof j.passVerified !== 'boolean') ||
        (j.hasAvatar !== undefined && typeof j.hasAvatar !== 'boolean') ||
        (j.hasGlobalName !== undefined &&
          typeof j.hasGlobalName !== 'boolean') ||
        (j.pending !== undefined && typeof j.pending !== 'boolean') ||
        (j.publicFlags !== undefined &&
          (!Number.isInteger(j.publicFlags) || j.publicFlags < 0 ||
            j.publicFlags > 0x7fffffff)) ||
        !boundedNum(j.nameLength, 0, 64) ||
        !boundedNum(j.nameDigitTail, 0, 64) ||
        !boundedNum(j.nameDigitRatio, 0, 1) ||
        !nameHashOrUndef(j.nameBaseHash) ||
        !nameHashOrUndef(j.nameTemplateHash) ||
        !boundedNum(j.nameEntropy, 0, 8) ||
        (j.hasKeyword !== undefined && typeof j.hasKeyword !== 'boolean') ||
        (j.hasWeakKeyword !== undefined &&
          typeof j.hasWeakKeyword !== 'boolean') ||
        (j.birthYearTail !== undefined &&
          typeof j.birthYearTail !== 'boolean') ||
        !boundedNum(j.patternRisk, 0, 1)) bad();
  }
  return {
    version: PASS_STATE_VERSION,
    consumedNonces: consumedNonces.map(n => ({ nonce: n.nonce, expiresAtMs: n.expiresAtMs })),
    firstSeen: firstSeen.map(f => ({
      agentId: f.agentId, passId: normalizePassId(f.passId),
      ownerFingerprint: f.ownerFingerprint, firstSeenAtMs: f.firstSeenAtMs,
      ...(f.communityId !== undefined ? { communityId: f.communityId } : {}),
      ...(f.agentPublicKey !== undefined
        ? { agentPublicKey: f.agentPublicKey } : {}),
      ...(f.permissionPack !== undefined
        ? { permissionPack: f.permissionPack } : {}),
      ...(f.agentDisplayName !== undefined
        ? { agentDisplayName: f.agentDisplayName } : {}),
      ...(f.displayName !== undefined
        ? { displayName: f.displayName } : {}),
      ...(f.tier !== undefined ? { tier: f.tier } : {}),
      ...(f.purposeHash !== undefined
        ? { purposeHash: f.purposeHash } : {})
    })),
    recentJoins: recentJoins.map(j => ({
      agentId: j.agentId, ownerFingerprint: j.ownerFingerprint,
      joinedAtMs: j.joinedAtMs,
      ...(j.guildId !== undefined ? { guildId: j.guildId } : {}),
      ...(j.verifiedProof === true ? { verifiedProof: true } : {})
    })),
    issuedChallenges: issuedChallenges.map(c => ({
      nonce: c.nonce, communityId: c.communityId, action: c.action,
      ...(c.agentId !== undefined ? { agentId: c.agentId } : {}),
      issuedAtMs: c.issuedAtMs, expiresAtMs: c.expiresAtMs
    })),
    identityBindings: identityBindings.map(b => ({
      agentId: b.agentId, ownerFingerprint: b.ownerFingerprint,
      updatedAtMs: b.updatedAtMs,
      ...Object.fromEntries(['agentKeyHash', 'communityHash', 'packHash',
        'purposeHash', 'nameHash', 'displayNameHash', 'appealRouteHash',
        'issuerTypeHash', 'identityVerifiedHash', 'lastPassIdHash',
        'tier', 'strippedTrustHash', 'firstSeenResetAtMs']
        .filter(k => b[k] !== undefined).map(k => [k, b[k]]))
    })),
    batchJoins: batchJoins.map(j => ({
      agentId: j.agentId, guildId: j.guildId, joinedAtMs: j.joinedAtMs,
      ...Object.fromEntries(['isBot', 'passVerified', 'hasAvatar',
        'hasGlobalName', 'pending', 'publicFlags', 'nameLength',
        'nameDigitTail', 'nameDigitRatio', 'nameBaseHash',
        'nameTemplateHash', 'nameEntropy', 'hasKeyword',
        'hasWeakKeyword', 'birthYearTail', 'patternRisk']
        .filter(k => j[k] !== undefined).map(k => [k, j[k]]))
    }))
  };
}

/** Load the state file. Missing file => empty state (first run).
 *  Corrupt/unreadable => throws a plain bilingual stateError. */
export function loadPassStateFile(filePath) {
  if (!existsSync(filePath)) return emptyPassState();
  let text;
  try {
    const stat = statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_STATE_BYTES) {
      throw stateError('狀態檔太大或不是檔案。', 'the state file is too large or not a file.');
    }
    text = readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err.message?.includes('Pass 狀態檔')) throw err;
    throw stateError('讀不到狀態檔，請檢查 bot 對登記檔資料夾的讀寫權限。',
      'cannot read the state file; check the bot can read/write the registry folder.');
  }
  if (rawJsonDepth(text) > MAX_JSON_DEPTH) {
    throw stateError('狀態檔巢狀太深，不像狀態檔。',
      'the state file is nested too deeply to be a state file.');
  }
  const dup = duplicateJsonKey(text);
  if (dup !== null) {
    throw stateError(
      `狀態檔有重複的欄位「${String(dup).slice(0, 64)}」，拒絕讀取（重複欄位會讓證明是否用過無法確認）。請刪掉重複的那一行。`,
      `the state file has a duplicate key "${String(dup).slice(0, 64)}"; refusing to read it (proof reuse could not be ruled out). Remove the duplicate line.`);
  }
  let data;
  try { data = JSON.parse(text); } catch {
    throw stateError(
      '狀態檔不是有效的 JSON。bot 已先降級為管理員審核；請檢查登記檔旁邊的 .state.json，修不好就刪掉它讓 bot 重建。',
      'the state file is not valid JSON. The bot has downgraded pass joins to admin review; check the .state.json next to the registry, or delete it to rebuild.');
  }
  return parsePassState(data);
}

/** Trim a state about to be written so the file always fits the
 *  loader's byte cap and count caps (v0.7.6, Built with Muse).
 *  Priority, highest first: unexpired consumed nonces (NEVER
 *  evicted — dropping one reopens proof replay; if they alone
 *  overflow, the save fails closed instead of writing an
 *  unreadable file), identity bindings carrying a stripped-trust
 *  tombstone, in-window coordination joins, firstSeen, issued
 *  challenges (dropping one only restricts: fail closed), batch
 *  joins. Expired records go first via prunePassState. */
function trimStateForWrite(state, now) {
  prunePassState(state, now);
  const byTime = key => (a, b) => a[key] - b[key];
  state.recentJoins.sort(byTime('joinedAtMs'));
  state.batchJoins.sort(byTime('joinedAtMs'));
  state.firstSeen.sort(byTime('firstSeenAtMs'));
  state.issuedChallenges.sort(byTime('expiresAtMs'));
  if (state.consumedNonces.length > MAX_CONSUMED_NONCES) {
    throw stateError(
      '狀態檔的已用證明已達上限，未過期的紀錄不會被淘汰洗掉單次使用；這次沒有寫入，先降級等管理員處理。',
      'the consumed-nonce store is full; unexpired records are never evicted to wash single-use, so nothing was written — downgrade for admin review.');
  }
  state.recentJoins = state.recentJoins.slice(-MAX_RECENT_JOINS);
  state.batchJoins = state.batchJoins.slice(-MAX_BATCH_JOINS);
  state.firstSeen = state.firstSeen.slice(-MAX_FIRST_SEEN);
  state.issuedChallenges = state.issuedChallenges
    .slice(-MAX_ISSUED_CHALLENGES);
  if (state.identityBindings.length > MAX_IDENTITY_BINDINGS) {
    const stripped = state.identityBindings
      .filter(b => b.strippedTrustHash);
    const rest = state.identityBindings
      .filter(b => !b.strippedTrustHash)
      .sort(byTime('updatedAtMs'));
    state.identityBindings = [...stripped, ...rest]
      .slice(-MAX_IDENTITY_BINDINGS);
  }
  const size = () => Buffer.byteLength(JSON.stringify(state), 'utf8');
  if (size() <= STATE_WRITE_BUDGET_BYTES) return state;
  // Drop lowest-priority records in chunks until it fits.
  const dropOldest = (arr, fraction = 0.25) => {
    if (!arr.length) return false;
    if (fraction >= 1) { arr.splice(0, arr.length); return true; }
    // Drop enough at once (estimated from a sample) instead of
    // re-stringifying the whole state per small chunk.
    const excess = size() - STATE_WRITE_BUDGET_BYTES;
    const sample = arr.slice(0, 100);
    const avg = Math.max(1,
      Buffer.byteLength(JSON.stringify(sample), 'utf8') / sample.length);
    const count = Math.min(arr.length,
      Math.max(1, Math.ceil(excess / avg) + 1));
    arr.splice(0, count);
    return true;
  };
  const stages = [
    () => dropOldest(state.batchJoins, 1),
    () => { // coordination joins outside the 10-minute window
      const before = state.recentJoins.length;
      state.recentJoins = state.recentJoins
        .filter(j => now - j.joinedAtMs <= COORDINATED_WINDOW_MS);
      return state.recentJoins.length !== before;
    },
    () => dropOldest(state.firstSeen),
    () => dropOldest(state.recentJoins),
    () => dropOldest(state.issuedChallenges),
    () => { // bindings without a tombstone, oldest first
      const before = state.identityBindings.length;
      state.identityBindings = state.identityBindings
        .filter(b => b.strippedTrustHash);
      return state.identityBindings.length !== before;
    },
    () => dropOldest(state.firstSeen, 1),
    () => dropOldest(state.recentJoins, 1),
    () => dropOldest(state.issuedChallenges, 1)
  ];
  for (const stage of stages) {
    while (size() > STATE_WRITE_BUDGET_BYTES && stage()) { /* trim */ }
    if (size() <= STATE_WRITE_BUDGET_BYTES) return state;
  }
  throw stateError(
    '狀態檔太大，未過期的已用證明不能刪，這次沒有寫入（寫出去 bot 自己也讀不回來）；先降級等管理員處理。',
    'the state file is too large and unexpired consumed nonces cannot be dropped, so nothing was written (the bot could not read it back); downgrade for admin review.');
}

/** Save state, merging EVERYTHING already on disk first (v0.7.6,
 *  Built with Muse; audit round 4 merged only nonces/challenges,
 *  so a routine CLI save erased the bot's coordination window and
 *  observation records). Union/earliest/latest per field:
 *  consumed/issued by nonce (later expiry wins), firstSeen by
 *  identity key (earliest wins), recent/batch joins by
 *  agent+guild+time (verified flags OR together), identity
 *  bindings by agent (newer wins; a stripped-trust tombstone wins
 *  ties). `releasedNonces` names reservations deliberately
 *  released (failed card post), which the merge must not
 *  resurrect. `expectedDiskStamp` lets the bot skip the disk
 *  re-read when the file is exactly the one it last loaded/wrote
 *  (raid performance); any external edit changes the stamp and
 *  forces the full merge. A corrupt existing file is never
 *  overwritten. The write is compact and budget-trimmed so the
 *  bot can always read its own state back. Returns the new file
 *  stamp. There is still no lock — two writers in the exact same
 *  instant can race the rename — but the merge narrows the loss
 *  window to that instant. */
export function savePassStateFile(filePath, state, {
  releasedNonces, now = Date.now(), expectedDiskStamp
} = {}) {
  const next = parsePassState(state);
  const released = releasedNonces instanceof Set
    ? releasedNonces : new Set(releasedNonces ?? []);
  const diskStamp = passFileStamp(filePath);
  const diskUnchanged = expectedDiskStamp !== undefined &&
    diskStamp !== null && diskStamp === expectedDiskStamp;
  if (!diskUnchanged && diskStamp !== 'missing') {
    const disk = loadPassStateFile(filePath);
    const consumed = new Map(next.consumedNonces.map(n => [n.nonce, n]));
    for (const n of disk.consumedNonces) {
      if (released.has(n.nonce)) continue;
      if (n.expiresAtMs + NONCE_SKEW_MS <= now) continue;
      const prev = consumed.get(n.nonce);
      if (!prev || n.expiresAtMs > prev.expiresAtMs) {
        consumed.set(n.nonce, n);
      }
    }
    next.consumedNonces = [...consumed.values()];
    const issued = new Map(next.issuedChallenges.map(c => [c.nonce, c]));
    for (const c of disk.issuedChallenges) {
      if (c.expiresAtMs + NONCE_SKEW_MS <= now) continue;
      const prev = issued.get(c.nonce);
      if (!prev || c.expiresAtMs > prev.expiresAtMs) {
        issued.set(c.nonce, c);
      }
    }
    next.issuedChallenges = [...issued.values()];
    const seenKey = f => [f.agentId, normalizePassId(f.passId),
      f.ownerFingerprint, f.communityId ?? '', f.agentPublicKey ?? '',
      f.permissionPack ?? '', f.agentDisplayName ?? '',
      f.displayName ?? '', f.tier ?? '', f.purposeHash ?? ''].join('|');
    const seen = new Map(next.firstSeen.map(f => [seenKey(f), f]));
    for (const f of disk.firstSeen) {
      const prev = seen.get(seenKey(f));
      if (!prev || f.firstSeenAtMs < prev.firstSeenAtMs) {
        seen.set(seenKey(f), f);
      }
    }
    next.firstSeen = [...seen.values()];
    const joinKey = j => `${j.agentId}|${j.guildId ?? ''}|${j.joinedAtMs}`;
    const joins = new Map(next.recentJoins.map(j => [
      `${joinKey(j)}|${j.ownerFingerprint}`, j]));
    for (const j of disk.recentJoins) {
      const key = `${joinKey(j)}|${j.ownerFingerprint}`;
      const prev = joins.get(key);
      if (!prev) joins.set(key, j);
      else if (j.verifiedProof === true && prev.verifiedProof !== true) {
        joins.set(key, { ...prev, verifiedProof: true });
      }
    }
    next.recentJoins = [...joins.values()];
    const batch = new Map(next.batchJoins.map(j => [joinKey(j), j]));
    for (const j of disk.batchJoins) {
      const prev = batch.get(joinKey(j));
      if (!prev) batch.set(joinKey(j), j);
      else if ((j.passVerified === true && prev.passVerified !== true) ||
          (j.isBot === true && prev.isBot !== true)) {
        batch.set(joinKey(j), {
          ...prev,
          ...(j.passVerified === true ? { passVerified: true } : {}),
          ...(j.isBot === true ? { isBot: true } : {})
        });
      }
    }
    next.batchJoins = [...batch.values()];
    const bindings = new Map(
      next.identityBindings.map(b => [b.agentId, b]));
    for (const b of disk.identityBindings) {
      const prev = bindings.get(b.agentId);
      if (!prev || b.updatedAtMs > prev.updatedAtMs ||
          (b.updatedAtMs === prev.updatedAtMs &&
            b.strippedTrustHash && !prev.strippedTrustHash)) {
        bindings.set(b.agentId, b);
      }
    }
    next.identityBindings = [...bindings.values()];
    // Observation-reset tombstones win over the firstSeen merge
    // (red-team route 3, written by Muse): a sighting deleted by
    // an identity-changing register must not be resurrected from
    // the disk copy, or the new pass inherits observation.
    const resetByAgent = new Map(next.identityBindings
      .filter(b => b.firstSeenResetAtMs !== undefined)
      .map(b => [b.agentId, b.firstSeenResetAtMs]));
    if (resetByAgent.size) {
      next.firstSeen = next.firstSeen.filter(f => {
        const resetAt = resetByAgent.get(f.agentId);
        return resetAt === undefined || f.firstSeenAtMs >= resetAt;
      });
    }
  }
  next.consumedNonces = next.consumedNonces
    .filter(n => !released.has(n.nonce));
  trimStateForWrite(next, now);
  const written = parsePassState(next);
  writePassJsonAtomic(filePath, written, { compact: true });
  // Reflect the merged/trimmed view back into the caller's object
  // so its in-memory state matches what is on disk.
  Object.assign(state, written);
  return passFileStamp(filePath);
}

/** Drop expired records. Unexpired consumed nonces are NEVER
 *  evicted to fit a cap (written by Muse): evicting them would
 *  wash single-use proofs under a flood. trimStateForWrite drops
 *  lower-priority records (batch/recent joins, firstSeen, issued
 *  challenges — each loss only restricts) before a save can fail.
 *  Mutates and returns the state. */
export function prunePassState(state, now = Date.now()) {
  state.consumedNonces = (state.consumedNonces ?? [])
    .filter(n => n.expiresAtMs + NONCE_SKEW_MS > now);
  state.issuedChallenges = (state.issuedChallenges ?? [])
    .filter(c => c.expiresAtMs + NONCE_SKEW_MS > now);
  state.recentJoins = (state.recentJoins ?? [])
    .filter(j => now - j.joinedAtMs <= STATE_JOIN_RETENTION_MS &&
      j.joinedAtMs <= now + NONCE_SKEW_MS);
  state.batchJoins = (state.batchJoins ?? [])
    .filter(j => now - j.joinedAtMs <= BATCH_JOIN_RETENTION_MS &&
      j.joinedAtMs <= now + NONCE_SKEW_MS)
    .slice(-MAX_BATCH_JOINS);
  state.identityBindings ??= [];
  state.firstSeen = (state.firstSeen ?? [])
    .filter(f => now - f.firstSeenAtMs <= STATE_FIRST_SEEN_RETENTION_MS)
    .slice(-MAX_FIRST_SEEN);
  return state;
}

/** Record a challenge THIS community issued (written by Muse).
 *  Only proofs answering a recorded, unexpired issued challenge can
 *  earn an allow in the bot flow; self-minted/pre-signed proofs
 *  cannot. Returns true when recorded. */
export function recordIssuedChallenge(state, {
  nonce, communityId, action = PASS_JOIN_ACTION, agentId,
  issuedAtMs, expiresAtMs
} = {}) {
  if (!state || typeof nonce !== 'string' || !NONCE_RE.test(nonce) ||
      typeof communityId !== 'string' || !SAFE_ID_RE.test(communityId) ||
      typeof action !== 'string' || !SAFE_ID_RE.test(action) ||
      !/^\d{1,20}$/.test(String(agentId ?? '')) ||
      !validTimeMs(issuedAtMs) || !validTimeMs(expiresAtMs) ||
      expiresAtMs <= issuedAtMs ||
      expiresAtMs - issuedAtMs > 5 * 60000 + 1000) return false;
  state.issuedChallenges ??= [];
  prunePassState(state, issuedAtMs);
  if (state.issuedChallenges.length >= MAX_ISSUED_CHALLENGES) return false;
  if (state.issuedChallenges.some(c => c.nonce === nonce)) return false;
  state.issuedChallenges.push({
    nonce, communityId, action,
    agentId: String(agentId), issuedAtMs, expiresAtMs
  });
  return true;
}

/** Was this proof's challenge issued by this community for this
 *  guild/action/agent and still live at `now`? Written by Muse. */
export function hasIssuedChallenge(state, {
  nonce, communityId, action = PASS_JOIN_ACTION, agentId, now = Date.now()
} = {}) {
  return (state?.issuedChallenges ?? []).some(c =>
    c.nonce === nonce && c.communityId === String(communityId) &&
    c.action === action &&
    c.agentId === String(agentId) &&
    c.issuedAtMs <= now + NONCE_SKEW_MS && c.expiresAtMs > now);
}

/** First-seen lookup (written by Muse). Observation is bound to
 *  agent + owner + COMMUNITY (guild) + agent key:
 *  - Exact passId match counts only in the same community and with
 *    the same agent key (legacy records without community/key count
 *    only for their exact passId — migration).
 *  - Renewal continuity: a different passId (renewed pass) inherits
 *    the earliest sighting ONLY when agent, owner, community, and
 *    agent key all match a bound record. Renewal keeps observation;
 *    a new owner, agent key, or community never inherits it, and
 *    sightings never cross communities. */
export function lookupFirstSeen(state, {
  agentId, passId, ownerFingerprint, communityId, agentPublicKey,
  permissionPack, agentDisplayName, displayName, tier, purpose
} = {}) {
  let best = null;
  const wantedPassId = normalizePassId(passId);
  const purposeHash = purpose === undefined ? undefined
    : sha256Hex(String(purpose).normalize('NFC'));
  // Identity-change tombstone (v0.7.6, Built with Muse): sightings
  // from before a detected identity change never count again, even
  // if a state merge resurrects the deleted record.
  const resetAtMs = (state?.identityBindings ?? [])
    .find(b => b.agentId === String(agentId))?.firstSeenResetAtMs;
  for (const f of state?.firstSeen ?? []) {
    if (f.ownerFingerprint !== ownerFingerprint) continue;
    if (f.agentId !== String(agentId)) continue;
    if (resetAtMs !== undefined && f.firstSeenAtMs < resetAtMs) continue;
    const exactPass = normalizePassId(f.passId) === wantedPassId;
    const boundCommunity = f.communityId !== undefined;
    const boundKey = f.agentPublicKey !== undefined;
    // Legacy records without a community never count for a
    // specific guild (audit round 4, written by Muse): a sighting
    // that cannot be proven to be in THIS guild must not shorten
    // observation here — sightings never cross guilds, legacy
    // included. Observation simply restarts (restrict, fail-safe).
    if (communityId !== undefined &&
        (!boundCommunity || f.communityId !== String(communityId))) {
      continue;
    }
    if (agentPublicKey !== undefined && boundKey &&
        f.agentPublicKey !== agentPublicKey) continue;
    // Permission-pack / name continuity (audit round 4, written
    // by Muse): upgrading the pack or renaming the agent resets
    // observation. Records stamped before this binding existed
    // carry no pack/name; they count only until the next stamp
    // upgrades them (stampFirstSeen), and registry reload / CLI
    // register delete firstSeen on identity change regardless.
    if (permissionPack !== undefined && f.permissionPack !== undefined &&
        f.permissionPack !== permissionPack) continue;
    if (agentDisplayName !== undefined &&
        f.agentDisplayName !== undefined &&
        f.agentDisplayName.normalize('NFC') !==
          String(agentDisplayName).normalize('NFC')) continue;
    if (displayName !== undefined && f.displayName !== undefined &&
        f.displayName.normalize('NFC') !==
          String(displayName).normalize('NFC')) continue;
    // Tier/purpose binding (v0.7.6, Built with Muse): upgrading to
    // tier 3 or changing the stated purpose restarts observation;
    // an offline edit cannot inherit the old window. Records
    // stamped before this binding carry no tier/purpose and count
    // only for their exact passId (below), never for a renewal.
    if (tier !== undefined && f.tier !== undefined &&
        f.tier !== tier) continue;
    if (purposeHash !== undefined && f.purposeHash !== undefined &&
        f.purposeHash !== purposeHash) continue;
    if (!exactPass) {
      // Renewal continuity requires a fully bound record matching
      // this community and agent key; legacy unbound records never
      // carry observation to a different pass.
      if (!boundCommunity || !boundKey || communityId === undefined ||
          agentPublicKey === undefined) continue;
      // Records stamped by this version bind pack/name/tier/
      // purpose and mismatch above resets observation (including
      // a pack upgrade aged while not held). Pre-binding records
      // bound to community+key still carry a renewal (migration);
      // the persisted identity binding catches identity changes
      // against the pinned identity in the bot flow.
    }
    if (best === null || f.firstSeenAtMs < best) best = f.firstSeenAtMs;
  }
  return best;
}

/** Record first-seen if absent (earliest wins, never reset).
 *  Stamped ONLY on a verified proof presentation at join time:
 *  callers must pass verifiedProof:true, which only the bot's join
 *  evaluation does after verification succeeds. Register/load paths
 *  calling this without it are a no-op, so registering a pass early
 *  and waiting can never skip the observation window. The record
 *  binds permissionPack + agent/display name so a later pack
 *  upgrade or rename cannot inherit the old observation window
 *  (audit round 4, written by Muse).
 *  Returns true when the state changed. */
export function stampFirstSeen(state, {
  agentId, passId, ownerFingerprint, now, verifiedProof,
  communityId, agentPublicKey, permissionPack, agentDisplayName,
  displayName, tier, purpose
} = {}) {
  if (verifiedProof !== true) return false;
  const cleanName = v => v === undefined ||
    (typeof v === 'string' && v.length > 0 && v.length <= 200);
  if (!isPassId(passId) ||
      !FINGERPRINT_RE.test(String(ownerFingerprint ?? '')) ||
      !/^\d{1,20}$/.test(String(agentId ?? '')) || !validTimeMs(now) ||
      (communityId !== undefined &&
        !SAFE_ID_RE.test(String(communityId))) ||
      (agentPublicKey !== undefined &&
        !/^[A-Za-z0-9_-]{40,200}$/.test(String(agentPublicKey))) ||
      (permissionPack !== undefined &&
        !SAFE_ID_RE.test(String(permissionPack))) ||
      !cleanName(agentDisplayName) || !cleanName(displayName) ||
      (tier !== undefined &&
        (!Number.isInteger(tier) || tier < 1 || tier > 3)) ||
      (purpose !== undefined &&
        (typeof purpose !== 'string' || purpose.length === 0 ||
          purpose.length > 1000))) {
    return false;
  }
  const identity = {
    ...(permissionPack !== undefined ? { permissionPack } : {}),
    ...(agentDisplayName !== undefined
      ? { agentDisplayName: String(agentDisplayName).normalize('NFC') }
      : {}),
    ...(displayName !== undefined
      ? { displayName: String(displayName).normalize('NFC') } : {}),
    ...(tier !== undefined ? { tier } : {}),
    ...(purpose !== undefined
      ? { purposeHash: sha256Hex(String(purpose).normalize('NFC')) }
      : {})
  };
  const existing = lookupFirstSeen(state, {
    agentId, passId, ownerFingerprint, communityId, agentPublicKey,
    permissionPack, agentDisplayName, displayName, tier, purpose
  });
  if (existing !== null && existing <= now) {
    // Still record a fully bound record for this exact
    // pass/community/key/pack/name when only a legacy/continuity
    // record exists, so future renewals inherit through the bound
    // path and future pack/name changes are detected. Earliest wins.
    const hasBound = (state.firstSeen ?? []).some(f =>
      f.agentId === String(agentId) &&
      normalizePassId(f.passId) === normalizePassId(passId) &&
      f.ownerFingerprint === ownerFingerprint &&
      f.communityId === (communityId === undefined
        ? undefined : String(communityId)) &&
      f.agentPublicKey === agentPublicKey &&
      (permissionPack === undefined ||
        f.permissionPack === permissionPack) &&
      (agentDisplayName === undefined ||
        f.agentDisplayName === identity.agentDisplayName) &&
      (displayName === undefined ||
        f.displayName === identity.displayName) &&
      (tier === undefined || f.tier === tier) &&
      (purpose === undefined || f.purposeHash === identity.purposeHash));
    if (hasBound || communityId === undefined) return false;
    state.firstSeen.push({
      agentId: String(agentId), passId: normalizePassId(passId),
      ownerFingerprint, firstSeenAtMs: existing,
      communityId: String(communityId),
      ...(agentPublicKey !== undefined ? { agentPublicKey } : {}),
      ...identity
    });
    return true;
  }
  state.firstSeen.push({
    agentId: String(agentId), passId: normalizePassId(passId),
    ownerFingerprint, firstSeenAtMs: now,
    ...(communityId !== undefined
      ? { communityId: String(communityId) } : {}),
    ...(agentPublicKey !== undefined ? { agentPublicKey } : {}),
    ...identity
  });
  return true;
}

function recordRecentJoin(state, {
  agentId, ownerFingerprint, joinedAtMs, guildId
}) {
  // Only verified-proof joins are ever recorded (see evaluateJoinPass
  // stateUpdates), bound to the guild they joined (written by
  // Muse): coordination in one community never pollutes another.
  const existing = state.recentJoins.find(j =>
    j.verifiedProof === true &&
    j.agentId === String(agentId) && j.ownerFingerprint === ownerFingerprint &&
    (guildId === undefined || j.guildId === undefined ||
      j.guildId === String(guildId)) &&
    joinedAtMs - j.joinedAtMs <= COORDINATED_WINDOW_MS && j.joinedAtMs <= joinedAtMs);
  if (existing) return false; // earliest verified join in the window stands
  state.recentJoins.push({
    agentId: String(agentId), ownerFingerprint, joinedAtMs,
    ...(guildId !== undefined ? { guildId: String(guildId) } : {}),
    verifiedProof: true
  });
  return true;
}

const REASON = {
  proofPending: {
    code: 'pass-proof-pending',
    textEn: 'A pass is registered for this account, but no fresh real-time proof has been presented yet. ' +
      'Registration alone never earns an allow: ask the owner to answer a challenge (bot/pass-cli.js), ' +
      'save the proof into the registry, then let the agent join within five minutes.',
    textZh: '這個帳號有登記通行證，但還沒有出示新鮮的即時證明。只有登記、沒有證明，永遠不會建議放行：' +
      '請主人用 bot/pass-cli.js 回答一次挑戰，把證明存進登記檔，再讓 AI 在五分鐘內加入。'
  },
  coordinated: count => ({
    code: 'pass-coordinated-risk',
    textEn: `${count} accounts with passes from the same owner joined within ten minutes. ` +
      'Each pass may be genuine; the pattern is the problem. Restrict all and wait for the admin.',
    textZh: `有 ${count} 個同主人的帶證帳號在十分鐘內一起加入。每一張證可能都是真的，` +
      '有問題的是這個一起行動的模式。全部先限制，等管理員確認。'
  })
};

const REC_LABEL = {
  allow: ['Allow', '放行'], restrict: ['Restrict first', '先限制'],
  review: ['Admin review', '管理員審核'], block: ['Block', '阻擋']
};

function ownerContactLines(entry) {
  if (entry.ownerMemberId) {
    return {
      // Admin-recorded, never verified (audit round 4, written
      // by Muse): anyone with registry write access could record
      // an innocent member's id, so the card must not present it
      // as proven ownership.
      zh: `出事找主人成員帳號：使用者 ID ${entry.ownerMemberId}（管理員登記、未驗證本人，可能是登記錯誤，不要直接認定是他；純文字，不會標記他，先確認再聯絡）`,
      en: `Owner member account recorded by an admin: user ID ${entry.ownerMemberId} (admin-recorded, not verified as the owner — it could be recorded wrongly, do not assume it is them; plain text, no ping, confirm before contacting)`
    };
  }
  return {
    zh: '登記檔沒有主人成員帳號，管理員需自行確認找誰。',
    en: 'The registry has no owner member account recorded; the admin must work out whom to contact.'
  };
}

/** Compose admin card text from the core formatter, then replace its
 *  recommendation/buttons lines with the bot's actual recommendation
 *  and honest text-only suggested-action wording. */
function composeCardText({ verification, recommendation, pass, entry, now, extraZh, extraEn, behavior }, locale) {
  const en = locale === 'en';
  const raw = formatPassAdminCard(
    { verification, recommendation, pass, now, behavior }, locale);
  const lines = honestPassCardText(raw, locale).split('\n').filter(line =>
    !/^\s*(建議[:：]|Recommendation:|建議動作|Suggested action)/.test(line));
  for (const reason of recommendation.reasons ?? []) {
    const text = en ? reason.textEn : reason.textZh;
    if (text && !lines.some(l => l.includes(text))) lines.push(text);
  }
  const contact = ownerContactLines(entry);
  lines.push(en ? contact.en : contact.zh);
  for (const extra of (en ? extraEn : extraZh) ?? []) lines.push(extra);
  const label = (REC_LABEL[recommendation.recommendation] ?? REC_LABEL.review)[en ? 0 : 1];
  lines.push(en
    ? `Recommendation: ${label}. The admin makes the final call.`
    : `建議：${label}。最後由管理員決定。`);
  lines.push(en
    ? `Suggested action (text only; an admin acts manually in Discord, the bot does nothing): ${label}`
    : `建議動作（文字，管理員在 Discord 自行操作，bot 不會執行）：${label}`);
  return lines.join('\n');
}

/**
 * Evaluate one join against a parsed registry. Returns null when the
 * joining account is not a bot (isBot must be exactly true — human
 * accounts never take the pass path) or has no registered pass.
 * Pure with respect to `state`: it reads the snapshot and returns
 * `stateUpdates` for the caller to persist, and it never burns the
 * proof — `pendingProof` is committed via commitProof only after
 * the card is posted. recentJoins: [{id, joinedAtMs, verifiedProof}]
 * from the join tracker, merged with the persisted same-owner join
 * window; only verifiedProof joins count toward coordination.
 */
export function evaluateJoinPass(registry, {
  agentId, guildId, now = Date.now(), recentJoins = [],
  state = emptyPassState(), consumedNonces, isBot
} = {}) {
  if (isBot !== true) return null;
  const entry = registry?.entries?.get(String(agentId));
  if (!entry) return null;
  const at = Number.isFinite(now) ? now : Date.now();
  const ownerFingerprint = entry.ownerFingerprint;
  const passId = typeof entry.pass?.payload?.passId === 'string'
    ? entry.pass.payload.passId : null;

  // Coordination: distinct same-owner agents inside the window, from
  // the persisted state (survives restarts) plus the live tracker.
  // ONLY verified-proof joins count: proof-pending joins are not
  // recorded, tracker joins must carry verifiedProof:true, and old
  // state records without the flag are treated as unproven.
  const earlier = new Map(); // agentId -> earliest joinedAtMs
  const consider = (id, joinedAtMs) => {
    const key = String(id ?? '');
    if (!key || key === String(agentId)) return;
    if (!Number.isFinite(joinedAtMs) || joinedAtMs > at ||
        at - joinedAtMs > COORDINATED_WINDOW_MS) return;
    if (!earlier.has(key) || joinedAtMs < earlier.get(key)) {
      earlier.set(key, joinedAtMs);
    }
  };
  for (const join of state?.recentJoins ?? []) {
    if (join.verifiedProof === true
        && join.ownerFingerprint === ownerFingerprint &&
        // Coordination is per-guild (written by Muse); legacy
        // unbound records still count (migration, fail-closed).
        (join.guildId === undefined ||
          join.guildId === String(guildId))) {
      consider(join.agentId, join.joinedAtMs);
    }
  }
  if (Array.isArray(recentJoins)) {
    for (const join of recentJoins.slice(0, 1000)) {
      if (join?.verifiedProof !== true) continue; // pending never counts
      if (join.guildId !== undefined &&
          String(join.guildId) !== String(guildId)) continue;
      const other = registry.entries.get(String(join?.id ?? ''));
      if (other?.ownerFingerprint === ownerFingerprint) {
        consider(join.id, join.joinedAtMs);
      }
    }
  }
  const earlierAgentIds = [...earlier.entries()]
    .sort((a, b) => a[1] - b[1]).map(([id]) => id);
  // coordinatedCount/coordinatedRisk/retroactiveAlert are finalized
  // AFTER verification below: the current join only counts (and can
  // only be restricted/alerted for coordination) if ITS proof
  // verified too. Placeholders keep the shape stable.
  let coordinatedCount = earlierAgentIds.length;
  let coordinatedRisk = false;
  let retroactiveAlert = null;
  const finalizeCoordination = verified => {
    coordinatedCount = earlierAgentIds.length + (verified ? 1 : 0);
    coordinatedRisk = verified && coordinatedCount >= COORDINATED_MIN;
    // Retroactive alert exactly when the pattern crosses the
    // threshold: earlier joins may have been allowed one by one.
    retroactiveAlert = verified
      && earlierAgentIds.length === COORDINATED_MIN - 1
    ? {
        coordinatedCount,
        earlierAgentIds,
        currentAgentId: String(agentId),
        textZh: `同主人的帶證帳號十分鐘內已加入 ${coordinatedCount} 個，` +
          `先前加入的 ${earlierAgentIds.join('、')} 可能已被逐一放行，請回頭一起看、先限制。`,
        textEn: `${coordinatedCount} same-owner pass accounts joined within ten minutes; ` +
          `the earlier joins (${earlierAgentIds.join(', ')}) may already have been allowed one by one — please look back and restrict them together.`
        }
      : null;
  };

  const agentPublicKey = typeof entry.pass?.payload?.agentPublicKey ===
      'string' ? entry.pass.payload.agentPublicKey : undefined;
  const permissionPack = typeof entry.pass?.payload?.permissionPack ===
      'string' ? entry.pass.payload.permissionPack : undefined;
  const agentDisplayName = typeof entry.pass?.payload?.agentDisplayName ===
      'string' ? entry.pass.payload.agentDisplayName : undefined;
  const displayName =
    typeof entry.pass?.payload?.accountability?.displayName === 'string'
      ? entry.pass.payload.accountability.displayName : undefined;
  const tier = Number.isInteger(entry.pass?.payload?.accountability?.tier)
    ? entry.pass.payload.accountability.tier : undefined;
  const purpose = typeof entry.pass?.payload?.purpose === 'string'
    ? entry.pass.payload.purpose : undefined;
  const firstSeenExisting = lookupFirstSeen(state, {
    agentId, passId, ownerFingerprint,
    communityId: String(guildId), agentPublicKey,
    permissionPack, agentDisplayName, displayName, tier, purpose
  });
  const firstSeenAt = firstSeenExisting ?? at;

  // Scratch nonce set: core checks membership and adds on success.
  // The handle reserves the nonce in persisted state at evaluate
  // time (see createBotPassRegistry) so the same proof cannot
  // produce two allow cards while the first card is posting.
  // Only this proof's nonce can matter to the core check; building
  // a Set of every consumed nonce per join was O(state) raid cost
  // (v0.7.6, Built with Muse).
  const scratchNonces = new Set();
  const proofNonce = entry.proof?.nonce;
  if (typeof proofNonce === 'string' &&
      ((state?.consumedNonces ?? []).some(n =>
        n.nonce === proofNonce && n.expiresAtMs + NONCE_SKEW_MS > at) ||
       (consumedNonces instanceof Set && consumedNonces.has(proofNonce)))) {
    scratchNonces.add(proofNonce);
  }

  const verification = verifyPassPresentation(entry.pass, entry.proof ?? null, {
    expectedAgentId: String(agentId),
    communityId: String(guildId),
    action: PASS_JOIN_ACTION,
    now: at,
    revocations: registry.revocations,
    ownerPublicKey: entry.ownerPublicKey,
    consumedNonces: scratchNonces,
    // Core fail-closed gate (audit round 4): hand it the
    // community-issued challenges from state, never an unsafe
    // allowance. Self-minted proofs now fail in the core too.
    // Likewise only records for this proof's nonce (v0.7.6).
    issuedNonces: (state?.issuedChallenges ?? [])
      .filter(c => c.nonce === proofNonce)
      .map(c => ({
        nonce: c.nonce, communityId: c.communityId,
        action: c.action, agentId: c.agentId,
        // Full bound record (audit 2027-01-01): core fail-closed
        // check requires issued/expires too, or a legitimate
        // community-issued proof reads as unbound.
        issuedAtMs: c.issuedAtMs, expiresAtMs: c.expiresAtMs
      })),
    trustedAttesters: registry.trustedAttesters ?? [],
    communityApprovedOfficial: entry.communityApprovedOfficial === true,
    firstSeenAt
  });
  // Community-issued challenge gate (written by Muse): a proof
  // answering a self-minted/pre-signed challenge this community
  // never issued earns no allow, no label, no observation stamp,
  // and no coordination credit — however good its signature is.
  const challengeIssued = hasIssuedChallenge(state, {
    nonce: entry.proof?.nonce, communityId: String(guildId),
    action: PASS_JOIN_ACTION, agentId, now: at
  });
  const proofVerified = verification.status === 'verified' &&
    challengeIssued;
  // Self-minted/pre-signed proof: the core now refuses it
  // (pass-challenge-not-issued), or the state record is stale in
  // a way the core record check cannot see. Either way it earns
  // no allow/label/observation/coordination credit.
  const selfMintedProof = Boolean(entry.proof) && !challengeIssued &&
    (verification.status === 'verified' ||
      verification.reasons.some(r =>
        r.code === 'pass-challenge-not-issued'));
  finalizeCoordination(proofVerified);
  // Expired proof is stated plainly on the card, whatever wording
  // the core verifier used: an admin must know to ask for a fresh
  // five-minute proof, not wonder why a registered pass restricted.
  const proofExpiresAtMs = Number.isFinite(
    Date.parse(entry.proof?.challengeExpiresAt ?? ''))
    ? Date.parse(entry.proof.challengeExpiresAt) : null;
  const proofExpired = proofExpiresAtMs !== null && proofExpiresAtMs <= at;

  // A clean record counts only while fresh: cleanRecord:true with no
  // cleanRecordAt, a future date, or a date over 30 days old is
  // expired and does not count.
  const cleanAtMs = entry.cleanRecordAt ? Date.parse(entry.cleanRecordAt) : NaN;
  const cleanRecordEffective = entry.cleanRecord === true &&
    Number.isFinite(cleanAtMs) && cleanAtMs <= at + NONCE_SKEW_MS &&
    at - cleanAtMs <= CLEAN_RECORD_TTL_MS;
  const cleanRecordStale = entry.cleanRecord === true && !cleanRecordEffective;

  const behavior = {
    cleanRecord: cleanRecordEffective,
    violations: entry.violations ?? 0,
    coordinatedRisk,
    coordinatedCount,
    preset: registry.preset,
    now: at
  };
  let recommendation;
  if (verification.status === 'verified') {
    recommendation = recommendPassAction(verification, behavior);
  } else if (verification.reasons.some(r => r.code === 'pass-proof-missing')) {
    // Registered but no live proof: never allow on pass grounds.
    recommendation = {
      recommendation: 'restrict',
      reasons: [REASON.proofPending],
      status: verification.status
    };
  } else {
    recommendation = recommendPassAction(verification,
      { preset: registry.preset, now: at });
    if (coordinatedRisk && recommendation.recommendation === 'allow') {
      recommendation = {
        recommendation: 'restrict',
        reasons: [REASON.coordinated(coordinatedCount)],
        status: verification.status
      };
    }
  }

  if (selfMintedProof) {
    recommendation = {
      recommendation: registry.preset === 'strict' ? 'review' : 'restrict',
      reasons: [{
        code: 'pass-challenge-not-issued',
        textZh: '即時證明回答的不是這個社群發出的挑戰（可能是自己鑄的或預先簽好的），不能放行。請管理員用 pass-cli challenge --registry 出挑戰，主人回答後再登記證明。',
        textEn: 'The real-time proof does not answer a challenge this community issued (it may be self-minted or pre-signed), so it cannot earn an allow. Admin: issue a challenge with pass-cli challenge --registry, have the owner answer it, then register that proof.'
      }, ...recommendation.reasons.filter(r =>
        r.code !== 'pass-behavior-clean')],
      status: verification.status
    };
  }
  const proof = entry.proof;
  const pendingProof = proofVerified &&
      typeof proof?.nonce === 'string'
    ? {
        nonce: proof.nonce,
        expiresAt: proof.challengeExpiresAt ?? null,
        expiresAtMs: Number.isFinite(Date.parse(proof.challengeExpiresAt ?? ''))
          ? Date.parse(proof.challengeExpiresAt) : at + 5 * 60000,
        agentId: String(agentId),
        passId
      }
    : null;

  const extraZh = [];
  const extraEn = [];
  if (proofExpired) {
    extraZh.push('注意：即時證明已過期（挑戰只有五分鐘），這張卡不能放行；請主人重新回答一次挑戰，把新證明存進登記檔，再讓 AI 在五分鐘內加入。');
    extraEn.push('Note: the real-time proof has expired (challenges live five minutes), so this card cannot allow; ask the owner to answer a fresh challenge, save the new proof into the registry, and let the agent join within five minutes.');
    if (!recommendation.reasons.some(r =>
      r.code === 'pass-proof-expired' || r.code === 'pass-challenge-expired')) {
      recommendation = {
        ...recommendation,
        reasons: [...recommendation.reasons, {
          code: 'pass-proof-expired',
          textZh: '即時證明已過期（挑戰只有五分鐘），請重新證明。',
          textEn: 'The real-time proof has expired (five-minute challenge); prove again.'
        }]
      };
    }
  }
  if (selfMintedProof) {
    extraZh.push('⚠️ 注意：這份證明不是回答社群發出的挑戰，不能放行，也不會開始觀察期。請管理員重新出挑戰（pass-cli challenge --registry --agent-id）。');
    extraEn.push('⚠️ Note: this proof does not answer a community-issued challenge; it cannot allow and does not start observation. Admin: issue a fresh challenge (pass-cli challenge --registry --agent-id).');
  }
  if (cleanRecordStale) {
    extraZh.push('行為紀錄乾淨的登記已過期或沒有日期（乾淨紀錄只算 30 天），這次不算乾淨紀錄。');
    extraEn.push('The clean-record entry is expired or undated (a clean record counts for 30 days), so it does not count this time.');
  }
  if (registry.revocationWarnings > 0) {
    extraZh.push(`注意：登記檔有 ${registry.revocationWarnings} 筆撤銷紀錄格式不對（多空格的已自動修正並仍然撤銷，無法辨認的已略過），請管理員修好。`);
    extraEn.push(`Note: ${registry.revocationWarnings} revocation entr${registry.revocationWarnings === 1 ? 'y is' : 'ies are'} malformed (extra-whitespace entries were corrected and still revoke; unrecognizable ones were skipped); please fix the registry.`);
  }
  if (retroactiveAlert) {
    extraZh.push(retroactiveAlert.textZh);
    extraEn.push(retroactiveAlert.textEn);
  }

  const cardInput = {
    verification, recommendation, pass: entry.pass, entry, now: at,
    extraZh, extraEn, behavior
  };
  return {
    status: verification.status,
    recommendation: recommendation.recommendation,
    reasons: recommendation.reasons,
    verification,
    coordinatedCount,
    earlierAgentIds,
    retroactiveAlert,
    proofExpired,
    proofVerified,
    challengeIssued,
    pendingProof,
    ownerMemberId: entry.ownerMemberId ?? null,
    ownerFingerprint,
    firstSeenAt,
    isNewPass: verification.isNewPass,
    identityAttested: verification.identityAttested === true,
    cleanRecordEffective,
    preset: registry.preset,
    revocationWarnings: registry.revocationWarnings ?? 0,
    cardTextZh: composeCardText(cardInput, 'zh-TW'),
    cardTextEn: composeCardText(cardInput, 'en'),
    memberLabelZh: proofVerified
      ? formatPassMemberLabel(verification, 'zh-TW',
          { now: at, ownerMemberId: entry.ownerMemberId }) : null,
    memberLabelEn: proofVerified
      ? formatPassMemberLabel(verification, 'en',
          { now: at, ownerMemberId: entry.ownerMemberId }) : null,
    stateUpdates: {
      // First proven sighting starts the observation clock; a
      // proof-pending join does not age the pass. Stamped only here,
      // on verified presentation at join — never on register/load.
      firstSeenRecord: proofVerified && passId
        ? {
            agentId: String(agentId), passId, ownerFingerprint,
            now: at, verifiedProof: true,
            communityId: String(guildId), agentPublicKey,
            permissionPack, agentDisplayName, displayName, tier, purpose
          }
        : null,
      // Only verified, community-challenged joins enter the
      // coordination window, bound to this guild.
      joinRecord: proofVerified
        ? {
            agentId: String(agentId), ownerFingerprint, joinedAtMs: at,
            guildId: String(guildId)
          }
        : null
    }
  };
}

function failClosedResult({ code, zh, en, error }) {
  return {
    status: 'registry-error',
    recommendation: 'review',
    reasons: [{ code, textZh: zh, textEn: en }],
    verification: null,
    coordinatedCount: 0,
    earlierAgentIds: [],
    retroactiveAlert: null,
    proofExpired: false,
    proofVerified: false,
    challengeIssued: false,
    pendingProof: null,
    ownerMemberId: null,
    ownerFingerprint: null,
    firstSeenAt: null,
    isNewPass: false,
    identityAttested: false,
    cleanRecordEffective: false,
    cardTextZh: `${zh}建議：管理員審核。最後由管理員決定。\n` +
      '建議動作（文字，管理員在 Discord 自行操作，bot 不會執行）：管理員審核',
    cardTextEn: `${en} Recommendation: Admin review. The admin makes the final call.\n` +
      'Suggested action (text only; an admin acts manually in Discord, the bot does nothing): Admin review',
    memberLabelZh: null,
    memberLabelEn: null,
    degraded: true,
    reloadError: error?.message ?? null,
    stateUpdates: null
  };
}

/**
 * Stateful registry handle for the bot. Reloads the registry when
 * its content hash changes (proofs live five minutes, so the admin
 * must be able to save a fresh proof while the bot runs), persists
 * state next to the registry, and fails closed with plain-language
 * results instead of crashing the join handler. Pass { data }
 * instead of { filePath } for tests / mock scenarios; state then
 * lives in memory unless stateFilePath / stateData is given.
 * Relative filePath is resolved from the bot folder (config.js rule).
 */
export function createBotPassRegistry({
  filePath = null, data = null, preset,
  stateFilePath = null, stateData = null,
  log = console.log, errorLog = console.error, now = null,
  locale = 'en'
} = {}) {
  const loc = resolveLocale(locale);
  const L = (en, zh) => t(loc, en, zh);
  const safeErrorLog = (...a) => {
    try { (typeof errorLog === 'function' ? errorLog : console.error)(...a); }
    catch { /* logging must never break the bot */ }
  };
  void log;
  const loadNowMs = () => {
    try {
      const n = typeof now === 'function' ? now() : now;
      return Number.isFinite(n) ? n : Date.now();
    } catch { return Date.now(); }
  };
  // Expired proofs warn LOUDLY at load/reload (once per distinct
  // agent+expiry): a proof saved too late silently restricting every
  // join is exactly the failure an admin cannot diagnose from a card.
  const warnedExpiredProofs = new Set();
  function warnExpiredProofs(reg, atMs) {
    for (const entry of reg.entries.values()) {
      const expiresAt = entry.proof?.challengeExpiresAt;
      const expiresMs = Number.isFinite(Date.parse(expiresAt ?? ''))
        ? Date.parse(expiresAt) : null;
      if (expiresMs === null || expiresMs > atMs) continue;
      const key = `${entry.agentId}:${expiresAt}`;
      if (warnedExpiredProofs.has(key)) continue;
      warnedExpiredProofs.add(key);
      safeErrorLog(L(
        `⚠️ Expired pass proof for agent ${entry.agentId}: the saved proof expired at ${expiresAt} ` +
        '(challenges live five minutes), so it cannot earn an allow. Ask the owner to answer a ' +
        'fresh challenge, save the new proof into the registry, and let the agent join within five minutes.',
        `⚠️ Pass 即時證明已過期：帳號 ${entry.agentId} 登記的證明在 ${expiresAt} 已過期（挑戰只有五分鐘），` +
        '它加入時不會被放行。請主人重新回答一次挑戰，把新證明存進登記檔，再讓 AI 在五分鐘內加入。'));
    }
  }
  if (!filePath && !data) {
    throw registryError('沒有給登記檔路徑。', 'no registry file path was given.');
  }
  const registryPath = filePath ? resolvePassRegistryPath(filePath) : null;
  const statePath = stateFilePath
    ? resolvePassRegistryPath(stateFilePath)
    : registryPath ? passStateFilePath(registryPath) : null;

  let registry;
  let loadedHash = null;
  let loadedStamp = null;
  if (data) {
    registry = parsePassRegistry(data, { preset });
  } else {
    // Startup corrupt/missing registry: refuse to start (see header).
    const text = readRegistryTextOrThrow(registryPath);
    loadedHash = createHash('sha256').update(text).digest('hex');
    loadedStamp = passFileStamp(registryPath);
    registry = parseRegistryText(text, { preset });
  }
  warnExpiredProofs(registry, loadNowMs());
  let degradedSinceMs = null;
  let reloadError = null;
  // Owner/key/community/pack/name changes detected on reload: the
  // inherited approval/clean-record/contact are stripped in memory
  // and the warning rides every card for that agent (Muse).
  const identityChangeWarnings = new Map();
  // Agents whose firstSeen must be deleted after the next state
  // refresh (identity changed on reload; audit round 4).
  const pendingFirstSeenInvalidations = new Set();
  // Proof nonces reserved at evaluate time, nonce -> expiresAtMs
  // (audit round 4, written by Muse): the same proof cannot
  // produce a second allow card while the first card is still
  // posting. The reservation is also written into persisted
  // state.consumedNonces, so a second bot instance sharing the
  // state file sees it on its next refresh; only an exact-
  // simultaneous evaluate in two processes can still race (no
  // lock file — see savePassStateFile). Released when the card
  // post fails; committed (kept consumed) when it posts.
  const inFlightReservations = new Map();
  let lastUnregisteredNoticeAtMs = null;

  let memoryState = stateData
    ? parsePassState(JSON.parse(JSON.stringify(stateData)))
    : emptyPassState();
  let state = memoryState;
  let stateErr = null;
  // Stamp caches (v0.7.6, Built with Muse): an untouched registry
  // or state file costs one stat per join instead of a full
  // read+hash+parse (1000 entries + 3MB state was ~100-270ms per
  // join). Any external edit changes the stamp and hot-reloads.
  let failedStamp = null;
  let stateStamp = null;
  let stateErrStamp = null;
  let bindingsDirty = false;
  let bindingsAppliedKey = null;
  // Identity changes seen against the previous in-memory registry
  // on reload, applied even if the state file was replaced and has
  // no binding yet (v0.7.6, Built with Muse).
  const pendingIdentityChanges = new Map();
  // Agents already stripped in THIS in-memory registry copy: a
  // re-apply must not mistake our own stripping for the admin
  // deliberately removing trust from the file (v0.7.6).
  const strippedInMemory = new Set();

  function readRegistryTextOrThrow(path) {
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > MAX_REGISTRY_BYTES) {
        throw registryError('登記檔太大或不是檔案，請檢查 VERANTH_PASS_REGISTRY 指到的路徑。',
          'the registry is too large or not a file; check the VERANTH_PASS_REGISTRY path.');
      }
      return readFileSync(path, 'utf8');
    } catch (err) {
      if (err.message?.includes('Pass 登記檔')) throw err;
      throw registryError('讀不到登記檔，請檢查 VERANTH_PASS_REGISTRY 的路徑存在、bot 有權限讀。',
        'cannot read the registry file; check the VERANTH_PASS_REGISTRY path exists and is readable.');
    }
  }

  // --- identity bindings (v0.7.6, Built with Muse) ----------------
  // Each agent's owner/identity is pinned in persisted state. An
  // identity change (owner key, agent key, community, pack, tier,
  // purpose, names, appeal route, issuer type, identity-verified
  // claim — or a new passId whose predecessor is on the revocation
  // list, red-team route 3, written by Muse) strips inherited
  // approval/clean-record/contact
  // and resets observation, and the strip is recorded as a
  // tombstone (strippedTrustHash) in state: the next unrelated
  // registry edit — or a restart after an offline owner swap —
  // cannot resurrect the old trust, because the file still carries
  // the exact trust fields that were stripped. The admin re-earns
  // trust deliberately: remove the trust fields (one reload), then
  // re-add them after confirming the new owner; or record different
  // trust values. Violations are always kept.
  const identityOf = entry => {
    const payload = entry.pass?.payload ?? {};
    const hashOrUndef = v => v === undefined || v === null
      ? undefined : sha256Hex(String(v).normalize('NFC'));
    return {
      ownerFingerprint: entry.ownerFingerprint,
      agentKeyHash: hashOrUndef(payload.agentPublicKey),
      communityHash: hashOrUndef(
        Array.isArray(payload.communities)
          ? payload.communities.join(',') : undefined),
      packHash: hashOrUndef(payload.permissionPack),
      tier: Number.isInteger(payload.accountability?.tier)
        ? payload.accountability.tier : undefined,
      purposeHash: hashOrUndef(payload.purpose),
      nameHash: hashOrUndef(payload.agentDisplayName),
      displayNameHash: hashOrUndef(payload.accountability?.displayName),
      // Appeal-route swap (e.g. to a phishing https link) is an
      // identity change, not a renewal (red-team route 3, Muse).
      appealRouteHash: hashOrUndef(payload.appealRoute),
      issuerTypeHash: hashOrUndef(payload.accountability?.issuerType),
      identityVerifiedHash: hashOrUndef(
        payload.accountability?.identityVerified === undefined
          ? undefined
          : String(payload.accountability.identityVerified)),
      // Pinned so a later passId swap can be checked against the
      // revocation list: revocation names the OLD passId, so
      // without this a reissued pass inherited trust silently.
      // A passId change alone (renewal) is NOT an identity change.
      lastPassIdHash: hashOrUndef(
        payload.passId === undefined
          ? undefined : normalizePassId(String(payload.passId)))
    };
  };
  const trustOf = entry => ({
    present: entry.communityApprovedOfficial === true ||
      entry.cleanRecord === true || Boolean(entry.ownerMemberId),
    hash: sha256Hex(JSON.stringify([
      entry.communityApprovedOfficial === true,
      entry.cleanRecord === true,
      entry.ownerMemberId ?? null]))
  });
  const stripTrust = entry => {
    entry.communityApprovedOfficial = false;
    entry.cleanRecord = false;
    delete entry.cleanRecordAt;
    delete entry.ownerMemberId;
  };
  // Separate zh/en texts: the English card must not carry the
  // Chinese warning (and vice versa); the log line follows the
  // registry locale. Written by Muse.
  const identityWarningText = (agentId, changed) => ({
    zh: `⚠️ 帳號 ${agentId} 的${changed.join('/')}變了，` +
      '舊的官方核准、乾淨紀錄、主人聯絡人與觀察期已重置、不會繼承；' +
      '違規紀錄保留。管理員確認新主人後，先把登記檔裡的核准／乾淨紀錄／聯絡人刪掉存檔，再重新登記。',
    en: `⚠️ WARNING: ${changed.join('/')} changed for agent ${agentId}; ` +
      'inherited official approval, clean record, owner contact, and ' +
      'observation were reset and do not carry over. Violations are ' +
      'kept. After confirming the new owner, remove the ' +
      'approval/clean-record/contact from the registry, save, then ' +
      're-register them.'
  });
  /** Apply identity bindings to a parsed registry. Returns true
   *  when state changed and should be persisted. */
  function applyIdentityBindings(reg, at) {
    if (!state || stateErr) return false;
    state.identityBindings ??= [];
    let changed = false;
    const byAgent = new Map(
      state.identityBindings.map(b => [b.agentId, b]));
    for (const entry of reg.entries.values()) {
      const identity = identityOf(entry);
      const trust = trustOf(entry);
      let binding = byAgent.get(entry.agentId);
      const forcedChange = pendingIdentityChanges.get(entry.agentId);
      if (!binding && forcedChange) {
        binding = {
          agentId: entry.agentId, updatedAtMs: at,
          ...Object.fromEntries(Object.entries(identity)
            .filter(([, v]) => v !== undefined))
        };
        state.identityBindings.push(binding);
        byAgent.set(entry.agentId, binding);
        stripTrust(entry);
        strippedInMemory.add(`${loadedHash}:${entry.agentId}`);
        pendingFirstSeenInvalidations.add(entry.agentId);
        if (trust.present) binding.strippedTrustHash = trust.hash;
        binding.firstSeenResetAtMs = at;
        const warning = identityWarningText(entry.agentId, forcedChange);
        identityChangeWarnings.set(entry.agentId, warning);
        safeErrorLog(L(warning.en, warning.zh));
        changed = true;
        continue;
      }
      if (!binding) {
        const created = {
          agentId: entry.agentId, updatedAtMs: at,
          ...Object.fromEntries(Object.entries(identity)
            .filter(([, v]) => v !== undefined))
        };
        state.identityBindings.push(created);
        byAgent.set(entry.agentId, created);
        changed = true;
        continue;
      }
      const changedFields = [];
      const fieldNames = [
        ['ownerFingerprint', 'owner key'], ['agentKeyHash', 'agent key'],
        ['communityHash', 'community'], ['packHash', 'permission pack'],
        ['tier', 'tier'], ['purposeHash', 'purpose'],
        ['nameHash', 'display name'], ['displayNameHash', 'display name'],
        ['appealRouteHash', 'appeal route'],
        ['issuerTypeHash', 'issuer type'],
        ['identityVerifiedHash', 'identity-verified claim']
      ];
      for (const [key, label] of fieldNames) {
        // Migration (written by Muse): bindings pinned before
        // appealRoute/issuerType/identityVerified joined the
        // identity have no hash for them; pin on first sight
        // instead of stripping every existing entry's trust on
        // upgrade. From then on, a change strips as usual.
        if (binding[key] === undefined && identity[key] !== undefined &&
            ['appealRouteHash', 'issuerTypeHash',
             'identityVerifiedHash'].includes(key)) {
          binding[key] = identity[key];
          changed = true;
          continue;
        }
        if (binding[key] !== identity[key] &&
            !changedFields.includes(label)) changedFields.push(label);
      }
      // Revoked predecessor (red-team route 3, written by Muse):
      // the pinned previous passId is on the revocation list and
      // the entry now carries a different passId — reissue after
      // revocation must not inherit trust, even with identical
      // keys/names/pack. Renewal of a non-revoked pass is fine.
      if (binding.lastPassIdHash && identity.lastPassIdHash &&
          binding.lastPassIdHash !== identity.lastPassIdHash &&
          (reg.revocations ?? []).some(r => {
            const record = typeof r === 'string' ? { passId: r } : r;
            return record && typeof record.passId === 'string' &&
              sha256Hex(normalizePassId(record.passId)) ===
                binding.lastPassIdHash &&
              (!record.ownerFingerprint ||
                record.ownerFingerprint === binding.ownerFingerprint ||
                record.ownerFingerprint === entry.ownerFingerprint);
          })) {
        changedFields.push('previous pass revoked (new passId)');
      }
      if (changedFields.length) {
        stripTrust(entry);
        strippedInMemory.add(`${loadedHash}:${entry.agentId}`);
        pendingFirstSeenInvalidations.add(entry.agentId);
        for (const [key] of fieldNames) {
          if (identity[key] === undefined) delete binding[key];
          else binding[key] = identity[key];
        }
        if (identity.lastPassIdHash === undefined) {
          delete binding.lastPassIdHash;
        } else binding.lastPassIdHash = identity.lastPassIdHash;
        if (trust.present) binding.strippedTrustHash = trust.hash;
        else delete binding.strippedTrustHash;
        binding.firstSeenResetAtMs = at;
        binding.updatedAtMs = at;
        const warning = identityWarningText(entry.agentId, changedFields);
        identityChangeWarnings.set(entry.agentId, warning);
        safeErrorLog(L(warning.en, warning.zh));
        changed = true;
        continue;
      }
      if (binding.lastPassIdHash !== identity.lastPassIdHash) {
        // Renewal/reissue of a non-revoked pass: pin the new
        // passId so a FUTURE revocation of it is detectable.
        if (identity.lastPassIdHash === undefined) {
          delete binding.lastPassIdHash;
        } else binding.lastPassIdHash = identity.lastPassIdHash;
        binding.updatedAtMs = at;
        changed = true;
      }
      if (binding.strippedTrustHash) {
        if (!trust.present &&
            strippedInMemory.has(`${loadedHash}:${entry.agentId}`)) {
          // Our own in-memory stripping, not an admin edit: keep
          // the tombstone and warning.
          if (!identityChangeWarnings.has(entry.agentId)) {
            identityChangeWarnings.set(entry.agentId,
              identityWarningText(entry.agentId, ['owner/identity']));
          }
        } else if (!trust.present ||
            trust.hash !== binding.strippedTrustHash) {
          // Deliberate re-registration after confirming the owner.
          delete binding.strippedTrustHash;
          binding.updatedAtMs = at;
          identityChangeWarnings.delete(entry.agentId);
          changed = true;
        } else {
          // The exact stripped trust is still in the file: keep it
          // stripped across unrelated edits and restarts.
          stripTrust(entry);
          strippedInMemory.add(`${loadedHash}:${entry.agentId}`);
          if (!identityChangeWarnings.has(entry.agentId)) {
            identityChangeWarnings.set(entry.agentId,
              identityWarningText(entry.agentId, ['owner/identity']));
          }
        }
      }
    }
    pendingIdentityChanges.clear();
    return changed;
  }

  /** Reload when content changed; returns degraded info or null.
   *  Stamp-first (v0.7.6): untouched file = one stat, no re-read. */
  function reloadIfChanged(now) {
    if (!registryPath) return null;
    const stamp = passFileStamp(registryPath);
    if (stamp !== null && stamp === loadedStamp &&
        degradedSinceMs === null) return null;
    if (stamp !== null && stamp === failedStamp && reloadError) {
      return {
        sinceMs: degradedSinceMs,
        ageMs: now - degradedSinceMs,
        phase: now - degradedSinceMs <= REGISTRY_GRACE_MS
          ? 'grace' : 'expired',
        error: reloadError
      };
    }
    try {
      const text = readRegistryTextOrThrow(registryPath);
      const hash = createHash('sha256').update(text).digest('hex');
      if (hash !== loadedHash) {
        const previous = registry;
        registry = parseRegistryText(text, { preset });
        loadedHash = hash;
        for (const entry of registry.entries.values()) {
          const old = previous.entries.get(entry.agentId);
          if (!old) continue;
          const a = identityOf(old);
          const b = identityOf(entry);
          const labels = [
            ['ownerFingerprint', 'owner key'],
            ['agentKeyHash', 'agent key'],
            ['communityHash', 'community'],
            ['packHash', 'permission pack'], ['tier', 'tier'],
            ['purposeHash', 'purpose'], ['nameHash', 'display name'],
            ['displayNameHash', 'display name'],
            ['appealRouteHash', 'appeal route'],
            ['issuerTypeHash', 'issuer type'],
            ['identityVerifiedHash', 'identity-verified claim']
          ].filter(([k]) => a[k] !== b[k]).map(([, l]) => l);
          // Revoked predecessor on reload (red-team route 3,
          // written by Muse): old entry's passId is revoked and
          // the reloaded entry carries a new one.
          const oldPassId = old.pass?.payload?.passId;
          const newPassId = entry.pass?.payload?.passId;
          if (oldPassId !== undefined && newPassId !== undefined &&
              normalizePassId(String(oldPassId)) !==
                normalizePassId(String(newPassId)) &&
              (registry.revocations ?? []).some(r => {
                const record = typeof r === 'string' ? { passId: r } : r;
                return record && typeof record.passId === 'string' &&
                  normalizePassId(record.passId) ===
                    normalizePassId(String(oldPassId)) &&
                  (!record.ownerFingerprint ||
                    record.ownerFingerprint === old.ownerFingerprint ||
                    record.ownerFingerprint === entry.ownerFingerprint);
              })) {
            labels.push('previous pass revoked (new passId)');
          }
          const unique = [...new Set(labels)];
          if (unique.length) {
            pendingIdentityChanges.set(entry.agentId, unique);
          }
        }
        warnExpiredProofs(registry, now);
      }
      loadedStamp = stamp ?? passFileStamp(registryPath);
      failedStamp = null;
      degradedSinceMs = null;
      reloadError = null;
      return null;
    } catch (err) {
      if (degradedSinceMs === null) degradedSinceMs = now;
      reloadError = err;
      failedStamp = stamp;
      return {
        sinceMs: degradedSinceMs,
        ageMs: now - degradedSinceMs,
        phase: now - degradedSinceMs <= REGISTRY_GRACE_MS ? 'grace' : 'expired',
        error: err
      };
    }
  }

  /** Re-read the state file when its stamp changed (two instances
   *  share it; external CLI edits are picked up); corrupt state is
   *  remembered and fails closed, never crashes, never overwritten.
   *  Untouched file = cached parse (v0.7.6, Built with Muse). */
  function refreshState() {
    if (!statePath) {
      state = memoryState;
      stateErr = null;
      return state;
    }
    const stamp = passFileStamp(statePath);
    if (stamp !== null && stamp === stateStamp && state && !stateErr) {
      return state;
    }
    if (stamp !== null && stamp === stateErrStamp && stateErr) {
      state = null;
      return state;
    }
    try {
      state = loadPassStateFile(statePath);
      memoryState = state;
      stateErr = null;
      stateStamp = stamp ?? passFileStamp(statePath);
      stateErrStamp = null;
    } catch (err) {
      state = null;
      stateErr = err;
      stateErrStamp = stamp;
    }
    return state;
  }

  function persistState(now, options = {}) {
    prunePassState(state, now);
    if (!statePath) {
      memoryState = state;
      bindingsDirty = false;
      return true;
    }
    try {
      stateStamp = savePassStateFile(statePath, state, {
        ...options, now,
        expectedDiskStamp: stateStamp ?? undefined
      });
      memoryState = state;
      bindingsDirty = false;
      return true;
    } catch {
      return false;
    }
  }

  // Startup: pin/verify identity bindings against persisted state
  // so an offline owner swap is caught before the first join is
  // judged, and the baseline is persisted even if no join ever
  // comes (v0.7.6, Built with Muse). Corrupt state skips this and
  // fails closed through the normal stateErr path.
  refreshState();
  if (!stateErr && state) {
    bindingsDirty = applyIdentityBindings(registry, loadNowMs());
    bindingsAppliedKey = `${loadedHash}|${stateStamp}`;
    if (bindingsDirty && statePath &&
        !persistState(loadNowMs())) {
      safeErrorLog(L(
        '⚠️ The pass state file could not be written; identity bindings are not persisted yet — check write permission on the registry folder.',
        '⚠️ Pass 狀態檔寫不進去，身分綁定還沒存下來；請檢查 bot 對登記檔資料夾的寫入權限。'));
    }
  }

  /** Degraded cards must not open by calling the account
   *  authorized and then contradict themselves (audit round 4,
   *  written by Muse): rewrite the first line of both card texts
   *  to the unproven wording. */
  function downgradeCardFirstLine(result, zhLine, enLine) {
    const rewrite = (text, line) => {
      const lines = String(text ?? '').split('\n');
      if (lines.length && /是授權 AI|is an authorized AI/.test(lines[0])) {
        lines[0] = line;
      }
      return lines.join('\n');
    };
    result.cardTextZh = rewrite(result.cardTextZh, zhLine ??
      '⚠️ Pass 登記檔降級中：這張證的授權暫時不能當已證明，先讓管理員審核，不要套用「授權 AI」標籤。');
    result.cardTextEn = rewrite(result.cardTextEn, enLine ??
      '⚠️ Pass registry degraded: this pass authorization cannot ' +
      'be treated as proven right now; admin review first, do not ' +
      'apply the authorized-AI label.');
  }

  function unregisteredNotice(now, degraded) {
    if (lastUnregisteredNoticeAtMs !== null &&
        now - lastUnregisteredNoticeAtMs < REGISTRY_GRACE_MS) {
      return null; // at most one registry-error notice per 10 minutes
    }
    lastUnregisteredNoticeAtMs = now;
    return failClosedResult({
      code: 'pass-registry-error',
      zh: 'Pass 登記檔目前讀不到或內容有問題，通行證狀態不明。管理員請先修好登記檔，再回頭看這個帳號。',
      en: 'The pass registry file cannot be read or is malformed, so pass status is unknown. Admin: fix the file, then re-check this account.',
      error: degraded.error
    });
  }

  return {
    get preset() { return registry.preset; },
    get presetSource() { return registry.presetSource; },
    get size() { return registry.entries.size; },
    get registryFilePath() { return registryPath; },
    get stateFilePath() { return statePath; },
    get degraded() { return degradedSinceMs !== null || stateErr !== null; },

    evaluateJoin({ agentId, guildId, now = Date.now(), recentJoins = [], isBot } = {}) {
      if (isBot !== true) return null; // humans never take the pass path
      const at = Number.isFinite(now) ? now : Date.now();
      refreshState();
      const degraded = reloadIfChanged(at);
      // Expired-proof warnings fire at load/reload, not by scanning
      // every entry on every join (v0.7.6).
      if (!stateErr && state) {
        const key = `${loadedHash}|${stateStamp}`;
        if (key !== bindingsAppliedKey) {
          bindingsDirty = applyIdentityBindings(registry, at) ||
            bindingsDirty;
          bindingsAppliedKey = key;
        }
      }
      const registered = registry.entries.has(String(agentId));

      if (stateErr) {
        if (!registered) return null;
        return failClosedResult({
          code: 'pass-state-error',
          zh: 'Pass 狀態檔（登記檔旁邊的 .state.json）讀不到或內容有問題，證明是否用過無法確認，所以先不放行。管理員請修好或刪掉狀態檔讓 bot 重建，再回頭看這個帳號。',
          en: 'The pass state file (.state.json next to the registry) cannot be read or is malformed, so proof reuse cannot be ruled out and nothing is allowed on pass grounds. Admin: fix or delete the state file so the bot rebuilds it, then re-check this account.',
          error: stateErr
        });
      }
      if (degraded?.phase === 'expired') {
        // Grace over: stop verified wording entirely.
        if (!registered) return unregisteredNotice(at, degraded);
        return failClosedResult({
          code: 'pass-registry-error',
          zh: 'Pass 登記檔已經超過十分鐘讀不到或內容有問題，通行證狀態不明，先不放行。管理員請修好登記檔，再回頭看這個帳號。',
          en: 'The pass registry has been unreadable or malformed for over ten minutes, so pass status is unknown and nothing is allowed on pass grounds. Admin: fix the registry file, then re-check this account.',
          error: degraded.error
        });
      }

      let stateChanged = bindingsDirty;
      if (pendingFirstSeenInvalidations.size) {
        // Identity changed: observation restarts for those agents
        // before this join is judged. The binding's reset tombstone
        // keeps merged-back records from counting again.
        state.firstSeen = (state.firstSeen ?? []).filter(
          f => !pendingFirstSeenInvalidations.has(f.agentId));
        pendingFirstSeenInvalidations.clear();
        stateChanged = true;
      }
      for (const [nonce, expiresAtMs] of inFlightReservations) {
        if (expiresAtMs + NONCE_SKEW_MS <= at) {
          inFlightReservations.delete(nonce);
        }
      }
      const result = evaluateJoinPass(registry, {
        agentId, guildId, now: at, recentJoins, state, isBot
      });
      if (!result) {
        if (stateChanged) persistState(at);
        // Unregistered: no Pass section, except a rate-limited
        // registry-error notice while the registry is degraded.
        return degraded ? unregisteredNotice(at, degraded) : null;
      }

      // Reserve the proof nonce NOW, at evaluate time (audit
      // round 4, written by Muse): leaving and rejoining (or a
      // second instance) while the first card is still posting
      // must not produce a second allow card from the same proof.
      // The reservation is written into persisted consumedNonces
      // below; commitProof keeps it consumed once the card posts,
      // releaseProof removes it when the post fails.
      if (result.pendingProof) {
        const { nonce, expiresAtMs } = result.pendingProof;
        // State was stamp-refreshed above: a second instance's
        // reservation changes the file stamp, is reloaded, and the
        // consumed nonce already failed verification — no extra
        // full state re-read per join (v0.7.6, Built with Muse).
        const conflict = inFlightReservations.has(nonce);
        if (conflict) {
          result.recommendation = 'review';
          result.memberLabelZh = null;
          result.memberLabelEn = null;
          result.proofVerified = false;
          result.pendingProof = null;
          result.reasons = [...result.reasons, {
            code: 'pass-challenge-replayed',
            textZh: '這份即時證明已經在處理中（同一份證明不能產生兩張放行卡），先讓管理員審核。',
            textEn: 'This proof is already in flight (one proof cannot produce two allow cards); admin review first.'
          }];
          downgradeCardFirstLine(result,
            '⚠️ 這份即時證明已經在處理中，同一份證明不能產生兩張放行卡，先讓管理員審核。',
            '⚠️ This proof is already in flight; one proof cannot ' +
            'produce two allow cards. Admin review first.');
          result.cardTextZh += '\n注意：這份證明已預留給先前那張卡，這次不放行。';
          result.cardTextEn += '\nNote: this proof is reserved for the earlier card; this join is not allowed on it.';
        } else {
          inFlightReservations.set(nonce, expiresAtMs);
          if (!state.consumedNonces.some(n => n.nonce === nonce)) {
            state.consumedNonces.push({ nonce, expiresAtMs });
          }
          result.proofReserved = true;
          stateChanged = true;
        }
      }
      // Persist firstSeen + join window + the proof reservation
      // now, but only when something actually changed: rewriting a
      // multi-MB state file on every proof-pending raid join was
      // the other half of the per-join cost (v0.7.6).
      if (result.stateUpdates?.firstSeenRecord) {
        stateChanged = stampFirstSeen(
          state, result.stateUpdates.firstSeenRecord) || stateChanged;
      }
      if (result.stateUpdates?.joinRecord) {
        stateChanged = recordRecentJoin(
          state, result.stateUpdates.joinRecord) || stateChanged;
      }
      const persisted = stateChanged ? persistState(at) : true;
      result.proofReservationPersisted = persisted;
      if (!persisted) {
        result.recommendation = result.recommendation === 'allow'
          ? 'review' : result.recommendation;
        result.reasons = [...result.reasons, {
          code: 'pass-state-write-failed',
          textZh: 'Pass 狀態檔寫不進去（權限或磁碟問題），證明單次使用無法保證，先降級等管理員確認。',
          textEn: 'The pass state file could not be written (permission or disk problem), so single-use proofs cannot be guaranteed; downgraded for admin review.'
        }];
        result.cardTextZh += '\n注意：Pass 狀態檔寫不進去，請檢查 bot 對登記檔資料夾的寫入權限。';
        result.cardTextEn += '\nNote: the pass state file could not be written; check the bot can write the registry folder.';
        result.memberLabelZh = null;
        result.memberLabelEn = null;
        result.degraded = true;
        downgradeCardFirstLine(result);
      }

      const identityWarning = identityChangeWarnings.get(String(agentId));
      if (identityWarning) {
        result.reasons = [...result.reasons, {
          code: 'pass-identity-changed',
          textZh: identityWarning.zh,
          textEn: identityWarning.en
        }];
        result.cardTextZh += `\n${identityWarning.zh}`;
        result.cardTextEn += `\n${identityWarning.en}`;
        result.identityChanged = true;
      }
      if (degraded?.phase === 'grace') {
        // Last-good registry, but downgraded: no allow, no label.
        if (result.recommendation === 'allow') result.recommendation = 'review';
        result.memberLabelZh = null;
        result.memberLabelEn = null;
        result.degraded = true;
        result.reloadError = degraded.error.message;
        result.reasons = [...result.reasons, {
          code: 'pass-registry-degraded',
          textZh: 'Pass 登記檔剛剛讀不到或內容有問題，這是十分鐘寬限期內用上一份正常登記檔的判斷，已降級為管理員審核；請修好登記檔再確認。',
          textEn: 'The pass registry just became unreadable or malformed; this judgment uses the last good registry inside a ten-minute grace period and is downgraded to admin review. Fix the registry file and re-check.'
        }];
        result.cardTextZh += '\n注意：登記檔目前讀不到或內容有問題（寬限期內用上一份正常資料，判斷已降級），請修好登記檔再確認。';
        result.cardTextEn += '\nNote: the registry is currently unreadable or malformed (last good data inside the grace period, judgment downgraded); fix the file and re-check.';
        downgradeCardFirstLine(result);
      }
      return result;
    },

    /**
     * Commit the proof after its card was actually posted: the
     * evaluate-time reservation stays consumed. A pending proof
     * with no reservation (direct evaluateJoinPass caller) is
     * burned here as before. Re-reads the state file first so a
     * second instance that already consumed the same nonce is
     * detected. Returns { ok } and never throws. (Audit round 4,
     * written by Muse.)
     */
    commitProof(resultOrPending, now = Date.now()) {
      const pending = resultOrPending?.pendingProof ?? resultOrPending;
      const at = Number.isFinite(now) ? now : Date.now();
      if (!pending || typeof pending.nonce !== 'string' ||
          !NONCE_RE.test(pending.nonce)) {
        return {
          ok: false, reason: 'no-pending-proof',
          message: bilingualMessage(loc, 'No pending proof to commit (this join did not pass real-time proof).', '沒有待燒掉的證明（這次加入沒有通過即時證明）。')
        };
      }
      const reservedHere = inFlightReservations.has(pending.nonce);
      refreshState();
      if (stateErr) {
        return {
          ok: false, reason: 'state-corrupt',
          message: bilingualMessage(loc, 'The pass state file is malformed; the proof was not burned. Admin: fix the state file.', 'Pass 狀態檔有問題，證明沒有燒掉，請管理員修好狀態檔。')
        };
      }
      prunePassState(state, at);
      if (state.consumedNonces.some(n => n.nonce === pending.nonce)) {
        if (reservedHere &&
            resultOrPending?.proofReservationPersisted !== false) {
          // Our own evaluate-time reservation, already persisted:
          // the card posted, so it simply stays consumed.
          inFlightReservations.delete(pending.nonce);
          return { ok: true };
        }
        if (reservedHere) {
          // Reservation never reached disk (evaluate-time write
          // failed): persist the burn now that the card posted.
          if (!persistState(at)) {
            return {
              ok: false, reason: 'state-write-failed',
              message: bilingualMessage(loc, 'The pass state file could not be written; the proof was not burned. Check write permission.', 'Pass 狀態檔寫不進去，證明沒有燒掉，請檢查寫入權限。')
            };
          }
          inFlightReservations.delete(pending.nonce);
          return { ok: true };
        }
        return {
          ok: false, reason: 'already-consumed',
          message: bilingualMessage(loc, 'This proof was already consumed, possibly by another bot instance; admin, please note.', '這個即時證明已經被用過了（可能是另一個 bot 實例先燒掉），請管理員留意。')
        };
      }
      if (state.consumedNonces.length >= MAX_CONSUMED_NONCES) {
        return {
          ok: false, reason: 'state-full',
          message: bilingualMessage(loc, 'The consumed-nonce store is full; unexpired records are never evicted to wash single-use, so the proof was not burned — downgrade for admin review.', 'Pass 狀態檔的已用證明已達上限，未過期的紀錄不會被淘汰洗掉單次使用；證明沒有燒掉，先降級等管理員處理。')
        };
      }
      const expiresAtMs = Number.isFinite(pending.expiresAtMs)
        ? pending.expiresAtMs
        : Number.isFinite(Date.parse(pending.expiresAt ?? ''))
          ? Date.parse(pending.expiresAt) : at + 5 * 60000;
      state.consumedNonces.push({ nonce: pending.nonce, expiresAtMs });
      if (!persistState(at)) {
        return {
          ok: false, reason: 'state-write-failed',
          message: bilingualMessage(loc, 'The pass state file could not be written; the proof was not burned. Check write permission.', 'Pass 狀態檔寫不進去，證明沒有燒掉，請檢查寫入權限。')
        };
      }
      inFlightReservations.delete(pending.nonce);
      return { ok: true };
    },

    /**
     * Persist one bot join into the owner-independent coordination
     * window (v0.7.6, Built with Muse): multi-owner verified-bot
     * batches must still be remembered after a restart. Only
     * derived name traits are stored, never raw names. Capped and
     * pruned with the rest of state. Returns true when recorded.
     */
    recordBatchJoin(record, now = Date.now()) {
      const at = Number.isFinite(now) ? now : Date.now();
      refreshState();
      if (stateErr || !state || !record ||
          !/^\d{1,20}$/.test(String(record.agentId ?? '')) ||
          !SAFE_ID_RE.test(String(record.guildId ?? '')) ||
          !validTimeMs(record.joinedAtMs)) return false;
      state.batchJoins ??= [];
      prunePassState(state, at);
      const existing = state.batchJoins.find(j =>
        j.agentId === String(record.agentId) &&
        j.guildId === String(record.guildId) &&
        at - j.joinedAtMs <= COORDINATED_WINDOW_MS &&
        j.joinedAtMs <= at);
      if (existing) {
        let changed = false;
        if (record.passVerified === true &&
            existing.passVerified !== true) {
          existing.passVerified = true;
          changed = true;
        }
        if (record.isBot === true && existing.isBot !== true) {
          existing.isBot = true;
          changed = true;
        }
        return changed ? persistState(at) : true;
      }
      state.batchJoins.push({
        agentId: String(record.agentId),
        guildId: String(record.guildId),
        joinedAtMs: record.joinedAtMs,
        ...Object.fromEntries(['isBot', 'passVerified', 'hasAvatar',
          'hasGlobalName', 'pending', 'publicFlags', 'nameLength',
          'nameDigitTail', 'nameDigitRatio', 'nameBaseHash',
          'nameTemplateHash', 'nameEntropy', 'hasKeyword',
          'hasWeakKeyword', 'birthYearTail', 'patternRisk']
          .filter(k => record[k] !== undefined)
          .map(k => [k, record[k]]))
      });
      return persistState(at);
    },

    /** Persisted coordination-window joins for a guild, shaped as
     *  tracker entries for signals.batchCoordinationFlag. */
    batchJoins(guildId, now = Date.now()) {
      const at = Number.isFinite(now) ? now : Date.now();
      refreshState();
      if (stateErr || !state) return [];
      return (state.batchJoins ?? [])
        .filter(j => j.guildId === String(guildId) &&
          at - j.joinedAtMs <= COORDINATED_WINDOW_MS &&
          j.joinedAtMs <= at + NONCE_SKEW_MS)
        .map(j => ({
          id: j.agentId,
          joinedAtMs: j.joinedAtMs,
          passVerified: j.passVerified === true,
          restored: true,
          restoredTraits: {
            hasGlobalName: j.hasGlobalName === true,
            name: {
              length: j.nameLength ?? 0,
              digitTail: j.nameDigitTail ?? 0,
              digitRatio: j.nameDigitRatio ?? 0,
              base: j.nameBaseHash ?? '',
              templateKey: j.nameTemplateHash ?? '',
              entropy: j.nameEntropy ?? 0,
              hasKeyword: j.hasKeyword === true,
              hasWeakKeyword: j.hasWeakKeyword === true,
              birthYearTail: j.birthYearTail === true,
              patternRisk: j.patternRisk ?? 0
            }
          },
          member: {
            guild_id: j.guildId,
            ...(j.pending !== undefined ? { pending: j.pending } : {}),
            user: {
              id: j.agentId, username: '', global_name: null,
              avatar: j.hasAvatar ? 'present' : null,
              bot: j.isBot === true,
              public_flags: j.publicFlags ?? null
            }
          }
        }));
    },

    /**
     * Release an evaluate-time reservation when its card did NOT
     * post, so the retry can use the same proof (audit round 4,
     * written by Muse). Only reservations this handle made can
     * be released; a committed proof can never be un-burned here.
     * Returns { ok } and never throws.
     */
    releaseProof(resultOrPending, now = Date.now()) {
      const pending = resultOrPending?.pendingProof ?? resultOrPending;
      const at = Number.isFinite(now) ? now : Date.now();
      if (!pending || typeof pending.nonce !== 'string' ||
          !inFlightReservations.has(pending.nonce)) {
        return { ok: false, reason: 'no-reservation' };
      }
      inFlightReservations.delete(pending.nonce);
      refreshState();
      if (stateErr) return { ok: false, reason: 'state-corrupt' };
      state.consumedNonces = (state.consumedNonces ?? [])
        .filter(n => n.nonce !== pending.nonce);
      if (!persistState(at, {
        releasedNonces: new Set([pending.nonce])
      })) {
        return { ok: false, reason: 'state-write-failed' };
      }
      return { ok: true };
    }
  };
}
