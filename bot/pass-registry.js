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
// registered and live proof is still pending.
//
// The registry file is admin-local private config: it contains no
// private keys (entries with private-key-shaped fields are refused),
// and it must never be uploaded or committed. Recommend-only, like the
// rest of the bot: nothing here enforces anything.
import { readFileSync, statSync } from 'node:fs';
import { createPublicKey } from 'node:crypto';
import {
  verifyPassPresentation, recommendPassAction, formatPassAdminCard,
  formatPassMemberLabel, COMMUNITY_PRESETS
} from '../src/pass.js';

export const PASS_REGISTRY_VERSION = 1;
export const PASS_JOIN_ACTION = 'public-reply';
const MAX_REGISTRY_BYTES = 1024 * 1024;
const MAX_ENTRIES = 1000;
const COORDINATED_MIN = 3;
const COORDINATED_WINDOW_MS = 10 * 60000;

const ENTRY_FIELDS = ['agentId', 'ownerPublicKey', 'pass', 'proof',
  'cleanRecord', 'violations'];
const PRIVATE_FIELD_RE = /private|secret|token|password|seed/i;

function registryError(zh, en) {
  return new Error(`Pass 登記檔有問題：${zh} (EN: pass registry problem: ${en})`);
}

function assertNoPrivateFields(value, path) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoPrivateFields(v, `${path}[${i}]`));
    return;
  }
  for (const [key, v] of Object.entries(value)) {
    if (PRIVATE_FIELD_RE.test(key)) {
      throw registryError(
        `${path} 裡有「${key}」欄位。登記檔只能放公開資料（證、主人公鑰、證明、撤銷清單），私鑰和鑰匙絕對不能放進來，請刪掉那一行。`,
        `${path} contains a "${key}" field. The registry holds public material only (passes, owner public keys, proofs, revocations); remove any private key or token.`);
    }
    assertNoPrivateFields(v, `${path}.${key}`);
  }
}

function ownerKeyFromText(text) {
  if (typeof text !== 'string' || text.length < 40 || text.length > 200 ||
      !/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const key = createPublicKey({
      key: Buffer.from(text, 'base64url'), type: 'spki', format: 'der'
    });
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch { return null; }
}

/**
 * Validate parsed registry JSON -> { preset, entries: Map, revocations }.
 * Pure and exported for tests. Throws bilingual plain-language errors;
 * a malformed registry must fail closed, never silently half-load.
 * Shape:
 * { version: 1, preset?: 'open'|'general'|'strict',
 *   entries: [{ agentId, ownerPublicKey, pass, proof?,
 *               cleanRecord?, violations? }],
 *   revocations?: [passId | {passId}] }
 * agentId is the agent's Discord user ID, and must equal the agentId
 * signed inside the pass (checked at verification time, fail closed).
 */
export function parsePassRegistry(data, { preset: presetOverride } = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw registryError('檔案內容不是一個 JSON 物件，請照 bot/SETUP.md 的範例重寫。',
      'the file is not a JSON object; rewrite it following the bot/SETUP.md example.');
  }
  assertNoPrivateFields(data, 'registry');
  for (const key of Object.keys(data)) {
    if (!['version', 'preset', 'entries', 'revocations'].includes(key)) {
      throw registryError(`不認識的欄位「${key}」，請刪掉（只接受 version、preset、entries、revocations）。`,
        `unknown field "${key}"; only version, preset, entries, revocations are accepted.`);
    }
  }
  if (data.version !== PASS_REGISTRY_VERSION) {
    throw registryError(`version 必須是 ${PASS_REGISTRY_VERSION}。`,
      `version must be ${PASS_REGISTRY_VERSION}.`);
  }
  const preset = presetOverride ?? data.preset ?? 'general';
  if (!Object.hasOwn(COMMUNITY_PRESETS, preset)) {
    throw registryError('preset 只能是 open、general 或 strict（預設 general）。',
      'preset must be open, general, or strict (default general).');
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
    if (entry.proof !== undefined &&
        (!entry.proof || typeof entry.proof !== 'object' || Array.isArray(entry.proof))) {
      throw registryError(`${where}.proof 必須是即時證明物件，或整行刪掉。`,
        `${where}.proof must be a proof object, or remove the line.`);
    }
    if (entry.cleanRecord !== undefined && typeof entry.cleanRecord !== 'boolean') {
      throw registryError(`${where}.cleanRecord 只能是 true 或 false。`,
        `${where}.cleanRecord must be true or false.`);
    }
    if (entry.violations !== undefined &&
        (!Number.isInteger(entry.violations) || entry.violations < 0 || entry.violations > 1000)) {
      throw registryError(`${where}.violations 必須是 0 以上的整數。`,
        `${where}.violations must be a non-negative integer.`);
    }
    entries.set(entry.agentId, { ...entry, ownerPublicKey });
  });
  const revocations = data.revocations ?? [];
  if (!Array.isArray(revocations) || revocations.length > 100000) {
    throw registryError('revocations 必須是陣列（passId 字串或 {passId} 物件）。',
      'revocations must be an array of pass ids or {passId} objects.');
  }
  return { preset, entries, revocations };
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
  let data;
  try { data = JSON.parse(text); } catch {
    throw registryError('登記檔不是有效的 JSON（常見原因：少了逗號或引號），請照 bot/SETUP.md 範例檢查。',
      'the registry is not valid JSON (often a missing comma or quote); check it against the bot/SETUP.md example.');
  }
  return parsePassRegistry(data, options);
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

/**
 * Evaluate one join against a parsed registry. Returns null when the
 * joining account has no registered pass (card stays as before), else
 * { status, recommendation, reasons, verification, cardTextZh,
 *   cardTextEn, memberLabelZh, memberLabelEn, coordinatedCount }.
 * recentJoins: [{id, joinedAtMs}] from the join tracker (for the
 * same-owner coordination check). consumedNonces is mutated on success
 * so each proof works exactly once.
 */
export function evaluateJoinPass(registry, {
  agentId, guildId, now = Date.now(), recentJoins = [], consumedNonces
} = {}) {
  const entry = registry?.entries?.get(String(agentId));
  if (!entry) return null;
  const ownerRef = entry.pass?.payload?.accountability?.ownerRef;
  let coordinatedCount = 1;
  if (typeof ownerRef === 'string' && Array.isArray(recentJoins)) {
    const seen = new Set([String(agentId)]);
    for (const join of recentJoins.slice(0, 1000)) {
      const id = String(join?.id ?? '');
      if (!id || seen.has(id)) continue;
      if (!Number.isFinite(join?.joinedAtMs) ||
          now - join.joinedAtMs > COORDINATED_WINDOW_MS || join.joinedAtMs > now) continue;
      const other = registry.entries.get(id);
      if (other?.pass?.payload?.accountability?.ownerRef === ownerRef) {
        seen.add(id);
        coordinatedCount++;
      }
    }
  }
  const coordinatedRisk = coordinatedCount >= COORDINATED_MIN;
  const verification = verifyPassPresentation(entry.pass, entry.proof ?? null, {
    expectedAgentId: String(agentId),
    communityId: String(guildId),
    action: PASS_JOIN_ACTION,
    now,
    revocations: registry.revocations,
    ownerPublicKey: entry.ownerPublicKey,
    consumedNonces
  });

  let recommendation;
  if (verification.status === 'verified') {
    recommendation = recommendPassAction(verification, {
      cleanRecord: entry.cleanRecord === true,
      violations: entry.violations ?? 0,
      coordinatedRisk,
      coordinatedCount,
      preset: registry.preset
    });
  } else if (verification.reasons.some(r => r.code === 'pass-proof-missing')) {
    // Registered but no live proof: never allow on pass grounds.
    recommendation = {
      recommendation: 'restrict',
      reasons: [coordinatedRisk ? REASON.coordinated(coordinatedCount) : REASON.proofPending],
      status: verification.status
    };
  } else {
    recommendation = recommendPassAction(verification, { preset: registry.preset });
    if (coordinatedRisk && recommendation.recommendation === 'allow') {
      recommendation = {
        recommendation: 'restrict',
        reasons: [REASON.coordinated(coordinatedCount)],
        status: verification.status
      };
    }
  }

  const cardInput = { verification, recommendation, pass: entry.pass };
  return {
    status: verification.status,
    recommendation: recommendation.recommendation,
    reasons: recommendation.reasons,
    verification,
    coordinatedCount,
    cardTextZh: formatPassAdminCard(cardInput, 'zh-TW'),
    cardTextEn: formatPassAdminCard(cardInput, 'en'),
    memberLabelZh: verification.status === 'verified'
      ? formatPassMemberLabel(entry.pass, 'zh-TW') : null,
    memberLabelEn: verification.status === 'verified'
      ? formatPassMemberLabel(entry.pass, 'en') : null
  };
}

/**
 * Stateful registry handle for the bot: reloads the file when it
 * changes on disk (proofs live five minutes, so the admin must be able
 * to save a fresh proof while the bot runs), keeps consumed nonces
 * across reloads, and fails closed with a plain-language error result
 * instead of crashing the join handler.
 * Pass { data } instead of { filePath } for tests / mock scenarios.
 */
export function createBotPassRegistry({ filePath = null, data = null, preset } = {}) {
  if (!filePath && !data) {
    throw registryError('沒有給登記檔路徑。', 'no registry file path was given.');
  }
  const consumedNonces = new Set();
  let registry = data
    ? parsePassRegistry(data, { preset })
    : loadPassRegistryFile(filePath, { preset });
  let loadedStamp = null;
  const stampOf = () => {
    try {
      const s = statSync(filePath);
      return `${s.mtimeMs}:${s.size}`;
    } catch { return null; }
  };
  if (filePath) loadedStamp = stampOf();

  function reloadIfChanged() {
    if (!filePath) return null;
    const stamp = stampOf();
    if (stamp === loadedStamp) return null;
    try {
      registry = loadPassRegistryFile(filePath, { preset });
      loadedStamp = stamp;
      return null;
    } catch (err) {
      // Fail closed: keep the last good registry for other entries but
      // report the error so this join is not judged on stale data alone.
      return err;
    }
  }

  return {
    get preset() { return registry.preset; },
    get size() { return registry.entries.size; },
    evaluateJoin({ agentId, guildId, now = Date.now(), recentJoins = [] } = {}) {
      const reloadError = reloadIfChanged();
      const result = evaluateJoinPass(registry, {
        agentId, guildId, now, recentJoins, consumedNonces
      });
      if (reloadError && result) {
        return {
          ...result,
          recommendation: result.recommendation === 'allow' ? 'review' : result.recommendation,
          reloadError: reloadError.message
        };
      }
      if (reloadError && !result) {
        return {
          status: 'registry-error', recommendation: 'review',
          reasons: [{
            code: 'pass-registry-error',
            textEn: 'The pass registry file could not be reloaded, so pass status is unknown. Admin: fix the file, then re-check this account.',
            textZh: 'Pass 登記檔重新讀取失敗，通行證狀態不明。管理員請先修好登記檔，再回頭看這個帳號。'
          }],
          verification: null, coordinatedCount: 1,
          cardTextZh: 'Pass 登記檔重新讀取失敗，通行證狀態不明。建議：管理員審核。最後由管理員決定。',
          cardTextEn: 'The pass registry could not be reloaded; pass status is unknown. Recommendation: Admin review. The admin makes the final call.',
          memberLabelZh: null, memberLabelEn: null,
          reloadError: reloadError.message
        };
      }
      return result;
    }
  };
}
