// VERANTH Discord bot — admin feedback label store (written by Muse).
//
// Admins label accounts the bot already judged: confirmed problem,
// confirmed human, or unsure. Those labels are calibration data —
// they say how often the bot was right — and nothing else.
//
// Boundaries (deliberate):
//  - RECORD ONLY, never disposition. This module has no kick/ban/
//    timeout/allow API and stores no action field; labelling an
//    account changes no one's access. Stats never change thresholds
//    automatically; a human reviews them and decides.
//  - Random audit of allowed accounts: accounts the bot let through
//    are exactly the ones nobody looks at, so a configurable share
//    (default 5%) is sampled for an admin label. The RNG is
//    injectable for tests; the default is cryptographic, so joiners
//    cannot predict who gets audited. Sampling is deduplicated per
//    guild+account: an account is never sampled twice, and an
//    already-labelled account is never sampled.
//  - Privacy-minimal: snowflake ids, enums and numbers only. No
//    usernames, no message content, no free-text notes (unknown
//    input fields are ignored unread, never stored or echoed).
//  - Persistence mirrors bot/guild-store.js: atomic tmp+rename
//    writes at mode 0600, strict field-by-field validation on load,
//    and a corrupt/unreadable/oversized file fails CLOSED (creation
//    throws, file untouched) instead of silently forgetting every
//    label admins collected. A failed label write rolls back and
//    throws. A failed DELETE write keeps the in-memory deletion
//    (data an admin asked to remove must not come back in this
//    process), flags dirty, AND THROWS: deletion persistence
//    failure is reported as failure, never as success (written by
//    Muse, red-team fix). Retrying the delete re-attempts the
//    write even when the records are already gone from memory.
//  - Delete-data leaves a tombstone (written by Muse): old
//    feedback buttons on cards posted before the deletion must not
//    resurrect labels, so deleteGuild() records a hashed guild
//    tombstone (no plaintext guild id, no label data) and
//    recordLabel()/audit sampling refuse that guild until
//    clearGuildDeletion() is called on a fresh /veranth setup.
//    The tombstone is the minimum state needed to honour the
//    deletion; it is cleared by re-setup, not by an old button.
//  - Fair per-guild quota (written by Muse): maxRecords is the
//    total hard cap, but one guild may hold at most
//    maxRecordsPerGuild records (default: a tenth of the total in
//    multi-guild mode, the whole cap for a single bound guild), so
//    one guild flooding labels cannot starve every other guild.
//  - One label per guild+account: re-labelling updates the record
//    (revision counter) instead of double-counting in calibration.
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, renameSync,
  statSync, unlinkSync, writeFileSync
} from 'node:fs';
import { dirname } from 'node:path';
import { BOT_DIR, resolveLogger, resolvePassRegistryPath } from './config.js';
import { resolveLocale, t } from './i18n.js';
import { duplicateJsonKey } from './pass-registry.js';

export const FEEDBACK_STORE_VERSION = 1;
export const FEEDBACK_LABELS = Object.freeze(
  ['confirmed-problem', 'confirmed-human', 'unsure']);
export const FEEDBACK_ACTIONS = Object.freeze(
  ['allow', 'challenge', 'review', 'block']);
export const DEFAULT_AUDIT_RATE = 0.05;
export const DEFAULT_FEEDBACK_MAX_RECORDS = 10000;
// Multi-guild default quota: one guild gets at most a tenth of the
// total store, so at least ten guilds can always reach full quota.
export const FEEDBACK_GUILD_QUOTA_DIVISOR = 10;
const MAX_TOMBSTONES = 10000;
export const DEFAULT_AUDIT_TTL_DAYS = 30;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const DAY_MS = 86400000;
const SNOWFLAKE_RE = /^[1-9]\d{16,19}$/;
const RECORD_FIELDS = new Set([
  'guildId', 'accountId', 'label', 'status', 'reviewerId',
  'recommendedAction', 'riskScore', 'sampledForAudit', 'source',
  'sampledAtMs', 'decidedAtMs', 'firstSeenAtMs', 'updatedAtMs', 'revision'
]);

const LABELS = Object.freeze({
  'confirmed-problem': ['Confirmed problem', '確認有問題'],
  'confirmed-human': ['Confirmed human', '真人'],
  unsure: ['Unsure', '不確定'],
  'pending-audit': ['Waiting for an admin label (random audit)',
    '等待管理員標籤（隨機抽查）'],
  labelled: ['Labelled', '已標籤'],
  sampled: ['Sampled for random audit', '已抽中隨機抽查'],
  'not-allowed': ['Not an allowed account; audit samples only allowed accounts.',
    '不是放行帳號；抽查只抽放行者。'],
  'already-sampled': ['Already sampled for audit; not sampled again.',
    '已經抽查過，不重複抽。'],
  'already-labelled': ['Already labelled; not sampled.',
    '已經有標籤，不抽查。'],
  'audit-disabled': ['Random audit is off (rate 0).', '隨機抽查已關閉（抽查率 0）。'],
  'not-sampled': ['Not sampled this time.', '這次沒有抽中。'],
  'guild-deleted': ['This server deleted its VERANTH data; old feedback buttons cannot recreate labels. Run /veranth setup again first.',
    '這個伺服器已刪除 VERANTH 資料；舊回饋按鈕不能重建標籤。請先重新跑 /veranth setup。'],
  'guild-quota-full': ['This server reached its feedback quota; not sampled. Other servers are unaffected.',
    '這個伺服器已達回饋配額，沒有抽查。其他伺服器不受影響。'],
  'store-full': ['The feedback store is full; not sampled.', '回饋標籤庫已滿，沒有抽查。']
});

/** Bilingual label for a feedback label / audit reason code. */
export function feedbackLabel(code, locale = 'en') {
  const pair = LABELS[code];
  if (!pair) return String(code ?? '');
  return t(resolveLocale(locale), pair[0], pair[1]);
}

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isSnowflake = v => typeof v === 'string' && SNOWFLAKE_RE.test(v);
const round3 = v => Math.round(v * 1000) / 1000;
const keyOf = (guildId, accountId) => `${guildId}:${accountId}`;

function defaultRng() {
  // Cryptographic by default: audit selection must not be predictable
  // from join order or timing.
  return randomBytes(6).readUIntBE(0, 6) / 2 ** 48;
}

function validateRecord(raw) {
  if (!isPlainObject(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (!RECORD_FIELDS.has(key)) return null;
  }
  if (!isSnowflake(raw.guildId) || !isSnowflake(raw.accountId)) return null;
  if (raw.status !== 'pending-audit' && raw.status !== 'labelled') return null;
  if (raw.status === 'labelled' && !FEEDBACK_LABELS.includes(raw.label)) return null;
  if (raw.status === 'pending-audit' && raw.label !== null) return null;
  if (raw.reviewerId !== null && !isSnowflake(raw.reviewerId)) return null;
  if (raw.recommendedAction !== null
    && !FEEDBACK_ACTIONS.includes(raw.recommendedAction)) return null;
  if (raw.riskScore !== null
    && !(Number.isFinite(raw.riskScore)
      && raw.riskScore >= 0 && raw.riskScore <= 1)) return null;
  if (typeof raw.sampledForAudit !== 'boolean') return null;
  if (raw.source !== null && raw.source !== 'admin' && raw.source !== 'audit') {
    return null;
  }
  for (const k of ['sampledAtMs', 'decidedAtMs']) {
    if (raw[k] !== null && !Number.isFinite(raw[k])) return null;
  }
  if (!Number.isFinite(raw.firstSeenAtMs)
    || !Number.isFinite(raw.updatedAtMs)) return null;
  if (!Number.isInteger(raw.revision) || raw.revision < 1) return null;
  return { ...raw };
}

/**
 * Create (and synchronously load) the feedback store.
 * filePath null/empty = in-memory only (nothing touches disk).
 * guildId optionally binds the store to one guild: records for other
 * guilds are refused and a file bound to another guild fails closed.
 * deps: { filePath, guildId, auditRate, rng, maxRecords,
 *         maxRecordsPerGuild, auditTtlDays, log, errorLog, locale,
 *         baseDir }
 */
export function createFeedbackStore({
  filePath = null, guildId = null, auditRate = DEFAULT_AUDIT_RATE,
  rng = defaultRng, maxRecords = DEFAULT_FEEDBACK_MAX_RECORDS,
  maxRecordsPerGuild = null,
  auditTtlDays = DEFAULT_AUDIT_TTL_DAYS,
  log, errorLog, locale = 'en', baseDir = BOT_DIR,
  maxFileBytes = MAX_FILE_BYTES
} = {}) {
  const loc = resolveLocale(locale);
  const L = (en, zh) => t(loc, en, zh);
  const safeLog = resolveLogger(log, console.log);
  const safeError = resolveLogger(errorLog, console.error);
  const boundGuildId = guildId == null ? null : String(guildId);
  if (boundGuildId !== null && !isSnowflake(boundGuildId)) {
    throw new Error(L('Invalid guild id.', '伺服器 ID 不正確。'));
  }
  const enabled = typeof filePath === 'string' && filePath.trim().length > 0;
  const path = enabled
    ? resolvePassRegistryPath(filePath.trim(), baseDir) : null;
  const cap = Number.isInteger(maxRecords) && maxRecords >= 1
    ? Math.min(maxRecords, 100000) : DEFAULT_FEEDBACK_MAX_RECORDS;
  const byteBudget = Number.isInteger(maxFileBytes) && maxFileBytes >= 256
    ? Math.min(maxFileBytes, MAX_FILE_BYTES) : MAX_FILE_BYTES;
  // Per-guild fair quota (written by Muse). A store bound to one
  // guild (self-hosted) keeps the whole cap; a shared multi-guild
  // store caps each guild at a tenth by default.
  const perGuildCap = Number.isInteger(maxRecordsPerGuild)
    && maxRecordsPerGuild >= 1
    ? Math.min(maxRecordsPerGuild, cap)
    : boundGuildId !== null ? cap
      : Math.max(1, Math.ceil(cap / FEEDBACK_GUILD_QUOTA_DIVISOR));
  const ttlMs = (Number.isFinite(auditTtlDays) && auditTtlDays > 0
    ? Math.min(auditTtlDays, 365) : DEFAULT_AUDIT_TTL_DAYS) * DAY_MS;
  let rate = DEFAULT_AUDIT_RATE;
  const records = new Map(); // guildId:accountId -> record
  const guildCounts = new Map(); // guildId -> record count (quota)
  const tombstones = new Map(); // sha256(guildId) -> deletedAtMs
  let dirty = false;
  let persistTimer = null;
  const tombstoneHash = guildIdInput => createHash('sha256')
    .update(`veranth-feedback-deleted-guild:${guildIdInput}`, 'utf8')
    .digest('hex');
  const bumpCount = (guildIdInput, delta) => {
    const next = (guildCounts.get(guildIdInput) ?? 0) + delta;
    if (next <= 0) guildCounts.delete(guildIdInput);
    else guildCounts.set(guildIdInput, next);
  };

  function checkRate(value) {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error(L(
        'Audit rate must be a number between 0 and 1.',
        '抽查率必須是 0 到 1 之間的數字。'));
    }
    return value;
  }
  rate = checkRate(auditRate);
  const random = typeof rng === 'function' ? rng : defaultRng;

  function corruptError(detail) {
    return new Error(L(
      `The feedback label file is corrupted or unreadable (${detail}), so the bot refuses to start instead of forgetting every admin label. The file was not changed. Fix it, or move it aside to start collecting labels again.`,
      `回饋標籤檔損壞或讀不到（${detail}），bot 拒絕啟動，不會默默忘掉管理員累積的標籤。檔案沒有被改動。請修好它，或先移到旁邊重新開始累積。`));
  }

  if (enabled && existsSync(path)) {
    let text;
    try {
      const stat = statSync(path);
      if (!stat.isFile()) throw corruptError('not a file');
      if (stat.size > byteBudget) throw corruptError('file too large');
      text = readFileSync(path, 'utf8');
    } catch (err) {
      if (err.message.includes('feedback label file')
        || err.message.includes('回饋標籤檔')) throw err;
      throw corruptError('read failed');
    }
    if (duplicateJsonKey(text) !== null) {
      throw corruptError('duplicate JSON key');
    }
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    if (!isPlainObject(parsed) || parsed.version !== FEEDBACK_STORE_VERSION
      || !Array.isArray(parsed.records)
      || (parsed.guildId !== null && !isSnowflake(parsed.guildId))) {
      throw corruptError('unexpected shape');
    }
    if (boundGuildId !== null && parsed.guildId !== null
      && parsed.guildId !== boundGuildId) {
      throw corruptError('bound to a different guild');
    }
    if (parsed.records.length > cap) throw corruptError('too many records');
    if (parsed.deletedGuilds !== undefined) {
      if (!Array.isArray(parsed.deletedGuilds)
        || parsed.deletedGuilds.length > MAX_TOMBSTONES) {
        throw corruptError('bad deleted-guild list');
      }
      for (const raw of parsed.deletedGuilds) {
        if (!isPlainObject(raw)
          || Object.keys(raw).some(k => k !== 'guildHash'
            && k !== 'deletedAtMs')
          || typeof raw.guildHash !== 'string'
          || !/^[0-9a-f]{64}$/.test(raw.guildHash)
          || !Number.isFinite(raw.deletedAtMs)) {
          throw corruptError('bad deleted-guild entry');
        }
        if (tombstones.has(raw.guildHash)) {
          throw corruptError('duplicate deleted-guild entry');
        }
        tombstones.set(raw.guildHash, raw.deletedAtMs);
      }
    }
    for (const raw of parsed.records) {
      const record = validateRecord(raw);
      if (!record) throw corruptError('bad record');
      if (boundGuildId !== null && record.guildId !== boundGuildId) {
        throw corruptError('record for a different guild');
      }
      const key = keyOf(record.guildId, record.accountId);
      if (records.has(key)) throw corruptError('duplicate record');
      if (tombstones.has(tombstoneHash(record.guildId))) {
        // A deleted guild still holding labels in the file means a
        // deletion was not honoured; fail closed, never resurrect.
        throw corruptError('deleted guild still has records');
      }
      records.set(key, record);
      bumpCount(record.guildId, 1);
    }
    safeLog(L(
      `[VERANTH] Loaded ${records.size} admin feedback label(s) from ${path}.`,
      `[VERANTH] 已從 ${path} 載入 ${records.size} 筆管理員回饋標籤。`));
  }

  function payloadText() {
    return JSON.stringify({
      version: FEEDBACK_STORE_VERSION,
      guildId: boundGuildId,
      records: [...records.values()],
      deletedGuilds: [...tombstones.entries()]
        .map(([guildHash, deletedAtMs]) => ({ guildHash, deletedAtMs }))
    }) + '\n';
  }
  /** Rewrite the whole file atomically (0600). Throws on failure. */
  function persist() {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    if (!enabled) { dirty = false; return; }
    // Compact JSON + persist-time byte budget (audit
    // 2027-01-01): never write a file the loader would refuse.
    const payload = payloadText();
    if (Buffer.byteLength(payload, 'utf8') > byteBudget) {
      const err = new Error(L(
        `The feedback label store is full (byte budget ${byteBudget}); nothing was saved. Export and delete old labels before recording more.`,
        `回饋標籤庫已滿（位元組上限 ${byteBudget}），沒有儲存任何標籤。請先匯出並刪除舊標籤再繼續。`));
      err.code = 'byte-budget';
      throw err;
    }
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 });
      renameSync(tmp, path);
      try { chmodSync(path, 0o600); } catch { /* Windows: best effort */ }
      dirty = false;
    } catch (err) {
      try { unlinkSync(tmp); } catch { /* already gone */ }
      throw err;
    }
  }

  // Coalesced persist for audit sampling (audit 2027-01-01):
  // sampling runs on the join path, so a burst of sampled joins
  // must not become a burst of synchronous whole-file writes.
  // Labels/deletes still persist immediately (durability where
  // an admin was told "saved"); a pending audit sample lost to
  // a crash inside the debounce window only loses that sample.
  function schedulePersist() {
    if (!enabled || persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try { persist(); } catch {
        dirty = true;
        safeError(L(
          '⚠️ The feedback label file could not be written; labels keep working in memory and the write is retried on the next label/delete. Check the file path and permissions.',
          '⚠️ 回饋標籤檔寫不進去；標籤先在記憶體運作，下次標籤／刪除時會重試寫入。請檢查檔案路徑與權限。'));
      }
    }, 2000);
    persistTimer?.unref?.();
  }
  function writeFailedError() {
    return new Error(L(
      'The feedback label file could not be written, so nothing was saved. The bot operator should check the file path and permissions.',
      '回饋標籤檔寫不進去，所以沒有儲存任何標籤。請 bot 營運者檢查檔案路徑與權限。'));
  }

  function checkGuild(guildIdInput) {
    if (!isSnowflake(guildIdInput)) {
      throw new Error(L('Invalid guild id; nothing was saved.',
        '伺服器 ID 不正確，沒有儲存任何標籤。'));
    }
    if (boundGuildId !== null && guildIdInput !== boundGuildId) {
      throw new Error(L(
        'This feedback store is bound to a different server; nothing was saved.',
        '這個回饋標籤庫綁的是另一個伺服器，沒有儲存任何標籤。'));
    }
  }

  function checkSnapshot(recommendedAction, riskScore) {
    if (recommendedAction != null
      && !FEEDBACK_ACTIONS.includes(recommendedAction)) {
      throw new Error(L(
        `Recommended action must be one of ${FEEDBACK_ACTIONS.join(', ')}.`,
        `建議處置只能是 ${FEEDBACK_ACTIONS.join('、')} 其中之一。`));
    }
    if (riskScore != null
      && !(Number.isFinite(riskScore) && riskScore >= 0 && riskScore <= 1)) {
      throw new Error(L('Risk score must be between 0 and 1.',
        '風險分數必須在 0 到 1 之間。'));
    }
  }

  // A delete that cannot persist stays deleted in memory (dirty +
  // loud log) but THROWS (written by Muse): callers must report
  // the deletion as not completed, never as success. Retrying the
  // delete re-attempts the write (see deleteAccount/deleteGuild).
  function deleteWriteFailedError() {
    return new Error(L(
      'Deletion is NOT complete: the feedback label file could not be rewritten, so the deletion was not saved to disk. The operator should check the file path and permissions, then run the deletion again.',
      '刪除尚未完成：回饋標籤檔寫不回去，刪除沒有存到磁碟。請營運者檢查檔案路徑與權限，然後再跑一次刪除。'));
  }
  function persistDelete() {
    try {
      persist();
    } catch {
      dirty = true;
      safeError(L(
        '⚠️ Feedback labels were deleted from memory but the feedback label file could not be rewritten; reporting the deletion as failed. The operator should check the file path and permissions and retry the deletion.',
        '⚠️ 回饋標籤已從記憶體刪除，但回饋標籤檔寫不回去；刪除回報為失敗。請營運者檢查檔案路徑與權限並重試刪除。'));
      throw deleteWriteFailedError();
    }
  }
  function guildDeletedError() {
    return new Error(feedbackLabel('guild-deleted', loc)
      + L(' Nothing was recorded.', ' 沒有記錄任何標籤。'));
  }
  function quotaFullError(guildIdInput) {
    return new Error(L(
      `This server's feedback quota is full (${perGuildCap} records for this server); export and delete this server's old labels before recording more. Other servers are unaffected. Nothing was saved.`,
      `這個伺服器的回饋配額已滿（本伺服器上限 ${perGuildCap} 筆），請先匯出並刪除本伺服器的舊標籤再繼續。其他伺服器不受影響。沒有儲存任何標籤。`));
  }

  const copy = record => (record ? { ...record } : null);
  const isExpiredPending = (record, nowMs) =>
    record.status === 'pending-audit'
    && record.sampledAtMs != null
    && nowMs - record.sampledAtMs > ttlMs;

  return {
    filePath: path,
    guildId: boundGuildId,
    maxRecords: cap,
    maxFileBytes: byteBudget,
    maxRecordsPerGuild: perGuildCap,
    auditTtlDays: ttlMs / DAY_MS,
    size() { return records.size; },
    isDirty() { return dirty || persistTimer !== null; },
    /** Flush a coalesced audit-sample write now (shutdown/tests). */
    flush() { if (persistTimer) persist(); },
    auditRate() { return rate; },
    /** Change the audit sampling rate at runtime (0 = off, 1 = all). */
    setAuditRate(value) { rate = checkRate(value); return rate; },

    getRecord(guildIdInput, accountId) {
      if (!isSnowflake(guildIdInput) || !isSnowflake(accountId)) return null;
      return copy(records.get(keyOf(guildIdInput, accountId)) ?? null);
    },

    /** Pending random-audit samples awaiting an admin label. */
    pendingAudits(guildIdInput = null, nowMs = Date.now()) {
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      return [...records.values()]
        .filter(r => r.status === 'pending-audit' && !isExpiredPending(r, now)
          && (guildIdInput == null || r.guildId === guildIdInput))
        .sort((a, b) => (a.sampledAtMs ?? 0) - (b.sampledAtMs ?? 0))
        .map(copy);
    },

    /** Labelled records (copies), newest decision first. */
    list({ guildId: filterGuild = null, label = null, limit = 1000 } = {}) {
      const max = Number.isInteger(limit) && limit >= 0
        ? Math.min(limit, cap) : 1000;
      return [...records.values()]
        .filter(r => r.status === 'labelled'
          && (filterGuild == null || r.guildId === filterGuild)
          && (label == null || r.label === label))
        .sort((a, b) => (b.decidedAtMs ?? 0) - (a.decidedAtMs ?? 0))
        .slice(0, max)
        .map(copy);
    },

    /**
     * Record one admin label. RECORD ONLY: this never changes the
     * account's access. Re-labelling the same guild+account updates
     * the existing record (revision + 1); repeating the same label
     * is an idempotent no-op. Completing a pending audit sample
     * marks source 'audit' unless the caller says otherwise.
     * Throws (with rollback) on invalid input or a failed write.
     */
    recordLabel({
      guildId: guildIdInput, accountId, label, reviewerId = null,
      recommendedAction = null, riskScore = null, source = null,
      decidedAtMs = Date.now()
    } = {}) {
      checkGuild(guildIdInput);
      if (!isSnowflake(accountId)) {
        throw new Error(L('Invalid account id; nothing was saved.',
          '帳號 ID 不正確，沒有儲存任何標籤。'));
      }
      if (!FEEDBACK_LABELS.includes(label)) {
        throw new Error(L(
          `Label must be one of ${FEEDBACK_LABELS.join(', ')}.`,
          `標籤只能是 ${FEEDBACK_LABELS.join('、')} 其中之一。`));
      }
      if (reviewerId != null && !isSnowflake(reviewerId)) {
        throw new Error(L('Invalid reviewer id; nothing was saved.',
          '標籤者 ID 不正確，沒有儲存任何標籤。'));
      }
      checkSnapshot(recommendedAction, riskScore);
      if (source != null && source !== 'admin' && source !== 'audit') {
        throw new Error(L('Source must be admin or audit.',
          '來源只能是 admin 或 audit。'));
      }
      // Old buttons after delete-data must not resurrect labels.
      if (tombstones.has(tombstoneHash(guildIdInput))) {
        throw guildDeletedError();
      }
      const now = Number.isFinite(decidedAtMs) ? decidedAtMs : Date.now();
      const key = keyOf(guildIdInput, accountId);
      const existing = records.get(key) ?? null;
      if (existing?.status === 'labelled' && existing.label === label
        && (reviewerId == null || existing.reviewerId === reviewerId)) {
        return { record: copy(existing), duplicate: true, updated: false };
      }
      if (!existing
        && (guildCounts.get(guildIdInput) ?? 0) >= perGuildCap) {
        throw quotaFullError(guildIdInput);
      }
      if (!existing && records.size >= cap) {
        throw new Error(L(
          `The feedback store is full (${cap} records); export and delete old labels before recording more. Nothing was saved.`,
          `回饋標籤庫已滿（${cap} 筆），請先匯出並刪除舊標籤再繼續。沒有儲存任何標籤。`));
      }
      const record = {
        guildId: guildIdInput,
        accountId,
        label,
        status: 'labelled',
        reviewerId: reviewerId ?? existing?.reviewerId ?? null,
        recommendedAction: recommendedAction
          ?? existing?.recommendedAction ?? null,
        riskScore: riskScore ?? existing?.riskScore ?? null,
        sampledForAudit: existing?.sampledForAudit === true,
        source: source
          ?? (existing?.status === 'pending-audit' ? 'audit' : 'admin'),
        sampledAtMs: existing?.sampledAtMs ?? null,
        decidedAtMs: now,
        firstSeenAtMs: existing?.firstSeenAtMs ?? now,
        updatedAtMs: now,
        revision: (existing?.revision ?? 0) + 1
      };
      records.set(key, record);
      if (!existing) bumpCount(guildIdInput, 1);
      try {
        persist();
      } catch (err) {
        if (existing) records.set(key, existing);
        else { records.delete(key); bumpCount(guildIdInput, -1); }
        if (err?.code === 'byte-budget') throw err;
        throw writeFailedError();
      }
      return { record: copy(record), duplicate: false, updated: Boolean(existing) };
    },

    /**
     * Maybe sample one ALLOWED account for random audit. Deduplicated:
     * already-labelled or already-pending accounts are never sampled
     * again (and consume no RNG draw). An expired pending sample may
     * be re-sampled. Returns { sampled, reason, label, auditRate,
     * record } — sampled accounts still need an admin label via
     * recordLabel; sampling itself changes no access.
     */
    maybeSampleForAudit({
      guildId: guildIdInput, accountId, recommendedAction,
      riskScore = null, nowMs = Date.now()
    } = {}) {
      checkGuild(guildIdInput);
      if (!isSnowflake(accountId)) {
        throw new Error(L('Invalid account id.', '帳號 ID 不正確。'));
      }
      checkSnapshot(recommendedAction, riskScore);
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      const result = (sampled, reason, record = null) => ({
        sampled, reason, label: feedbackLabel(reason, loc),
        auditRate: rate, record: copy(record)
      });
      if (tombstones.has(tombstoneHash(guildIdInput))) {
        return result(false, 'guild-deleted');
      }
      if (recommendedAction !== 'allow') return result(false, 'not-allowed');
      const key = keyOf(guildIdInput, accountId);
      const existing = records.get(key) ?? null;
      if (existing?.status === 'labelled') {
        return result(false, 'already-labelled', existing);
      }
      if (existing?.status === 'pending-audit'
        && !isExpiredPending(existing, now)) {
        return result(false, 'already-sampled', existing);
      }
      if (rate <= 0) return result(false, 'audit-disabled');
      let draw;
      try { draw = random(); } catch { draw = NaN; }
      // A broken RNG must fail toward MORE auditing, never silently
      // toward none: an invalid draw counts as sampled.
      const sampled = !(Number.isFinite(draw) && draw >= 0 && draw < 1)
        || draw < rate;
      if (!sampled) return result(false, 'not-sampled');
      // Sampling is opportunistic: a full quota/store means "not
      // sampled", never a join-path error. The per-guild quota is
      // what stops one guild's audit flood starving other guilds.
      if (!existing
        && (guildCounts.get(guildIdInput) ?? 0) >= perGuildCap) {
        return result(false, 'guild-quota-full');
      }
      if (!existing && records.size >= cap) {
        return result(false, 'store-full');
      }
      const record = {
        guildId: guildIdInput,
        accountId,
        label: null,
        status: 'pending-audit',
        reviewerId: null,
        recommendedAction,
        riskScore: riskScore ?? null,
        sampledForAudit: true,
        source: 'audit',
        sampledAtMs: now,
        decidedAtMs: null,
        firstSeenAtMs: existing?.firstSeenAtMs ?? now,
        updatedAtMs: now,
        revision: (existing?.revision ?? 0) + 1
      };
      records.set(key, record);
      if (!existing) bumpCount(guildIdInput, 1);
      // Byte-budget pre-check, then coalesced write (above).
      // Sampling is opportunistic: a full byte budget means
      // "not sampled", never a join-path error.
      if (enabled
        && Buffer.byteLength(payloadText(), 'utf8') > byteBudget) {
        if (existing) records.set(key, existing);
        else { records.delete(key); bumpCount(guildIdInput, -1); }
        return result(false, 'store-full');
      }
      schedulePersist();
      return result(true, 'sampled', record);
    },

    /**
     * Aggregate calibration statistics. Decisive labels are
     * confirmed-problem / confirmed-human; 'unsure' is reported but
     * excluded from precision/miss denominators. Labelled 'allow'
     * accounts mostly come from the random audit, so the allowed
     * problem rate is an audit estimate, not a census — the counts
     * say how much evidence stands behind it. This never changes
     * thresholds or any account's access.
     */
    stats({ guildId: filterGuild = null, nowMs = Date.now() } = {}) {
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      const pool = [...records.values()]
        .filter(r => filterGuild == null || r.guildId === filterGuild);
      const labelled = pool.filter(r => r.status === 'labelled');
      const byLabel = { 'confirmed-problem': 0, 'confirmed-human': 0, unsure: 0 };
      const byAction = {};
      for (const action of [...FEEDBACK_ACTIONS, 'unknown']) {
        byAction[action] = { ...byLabel, total: 0 };
      }
      const bands = ['0-0.25', '0.25-0.5', '0.5-0.75', '0.75-1', 'unknown'];
      const byScoreBand = {};
      for (const band of bands) byScoreBand[band] = { ...byLabel, total: 0 };
      for (const r of labelled) {
        byLabel[r.label] += 1;
        const action = byAction[r.recommendedAction ?? 'unknown'];
        action[r.label] += 1;
        action.total += 1;
        const band = r.riskScore == null ? 'unknown'
          : r.riskScore < 0.25 ? '0-0.25'
            : r.riskScore < 0.5 ? '0.25-0.5'
              : r.riskScore < 0.75 ? '0.5-0.75' : '0.75-1';
        byScoreBand[band][r.label] += 1;
        byScoreBand[band].total += 1;
      }
      const decisive = byLabel['confirmed-problem'] + byLabel['confirmed-human'];
      const flaggedProblem = FEEDBACK_ACTIONS.filter(a => a !== 'allow')
        .reduce((n, a) => n + byAction[a]['confirmed-problem'], 0);
      const flaggedHuman = FEEDBACK_ACTIONS.filter(a => a !== 'allow')
        .reduce((n, a) => n + byAction[a]['confirmed-human'], 0);
      const allowedProblem = byAction.allow['confirmed-problem'];
      const allowedHuman = byAction.allow['confirmed-human'];
      const rateOf = (num, den) => (den > 0 ? round3(num / den) : null);
      const sampledTotal = pool.filter(r => r.sampledForAudit).length;
      const auditCompleted = labelled.filter(r => r.sampledForAudit).length;
      const pending = pool.filter(
        r => r.status === 'pending-audit' && !isExpiredPending(r, now)).length;
      const expiredPending = pool.filter(
        r => isExpiredPending(r, now)).length;
      return {
        guildId: filterGuild,
        total: pool.length,
        labelled: labelled.length,
        byLabel,
        byAction,
        byScoreBand,
        calibration: {
          decisiveLabels: decisive,
          unsureRate: rateOf(byLabel.unsure, labelled.length),
          // Of flagged accounts admins decided on, how many were real
          // problems (precision) vs humans caught by the flag.
          flaggedPrecision: rateOf(flaggedProblem, flaggedProblem + flaggedHuman),
          flaggedHumanRate: rateOf(flaggedHuman, flaggedProblem + flaggedHuman),
          // Of allowed accounts admins decided on (mostly the random
          // audit), how many were problems the bot let through.
          allowedProblemRate: rateOf(allowedProblem, allowedProblem + allowedHuman),
          flaggedDecisive: flaggedProblem + flaggedHuman,
          allowedDecisive: allowedProblem + allowedHuman,
          insufficientData: decisive < 30
        },
        audit: {
          rate,
          sampled: sampledTotal,
          pending,
          expiredPending,
          completed: auditCompleted,
          completionRate: rateOf(auditCompleted, sampledTotal)
        }
      };
    },

    /**
     * Delete one account's record (erasure). True when one existed.
     * Throws when the deletion could not be persisted: the caller
     * must report failure, not success. A retry after a failed
     * write re-attempts persistence even if the record is already
     * gone from memory.
     */
    deleteAccount(guildIdInput, accountId) {
      if (!isSnowflake(guildIdInput) || !isSnowflake(accountId)) return false;
      const key = keyOf(guildIdInput, accountId);
      const existed = records.delete(key);
      if (existed) bumpCount(guildIdInput, -1);
      if (existed || dirty) persistDelete();
      return existed;
    },

    /**
     * Delete every record for one guild (delete-data / guild
     * removal) and leave a hashed tombstone so old feedback
     * buttons cannot resurrect labels (written by Muse). The
     * tombstone is written even when the guild had no labels: old
     * cards may still carry buttons. Returns the removed count.
     * Throws when persistence fails (in-memory deletion stands,
     * dirty is set, a retry re-attempts the write).
     */
    deleteGuild(guildIdInput, nowMs = Date.now()) {
      if (!isSnowflake(guildIdInput)) return 0;
      let removed = 0;
      for (const [key, record] of records) {
        if (record.guildId === guildIdInput) {
          records.delete(key);
          removed += 1;
        }
      }
      if (removed > 0) bumpCount(guildIdInput, -removed);
      const hash = tombstoneHash(guildIdInput);
      tombstones.delete(hash); // refresh position for eviction order
      tombstones.set(hash,
        Number.isFinite(nowMs) ? nowMs : Date.now());
      while (tombstones.size > MAX_TOMBSTONES) {
        // Bounded memory/file: oldest tombstone evicted first. The
        // cap is far above the guild cap, so this only bites a
        // delete-data flood across >10k distinct guilds.
        tombstones.delete(tombstones.keys().next().value);
      }
      persistDelete();
      return removed;
    },

    /** True when this guild deleted its data and has not re-setup. */
    isGuildDeleted(guildIdInput) {
      return isSnowflake(guildIdInput)
        && tombstones.has(tombstoneHash(guildIdInput));
    },

    /**
     * Clear a guild's deletion tombstone on a fresh /veranth setup
     * (written by Muse): feedback works again for new cards and
     * commands. Old pre-deletion buttons stay blocked by the
     * card-age check in bot/index.js. True when a tombstone
     * existed. Throws (with rollback) on a failed write.
     */
    clearGuildDeletion(guildIdInput) {
      if (!isSnowflake(guildIdInput)) return false;
      const hash = tombstoneHash(guildIdInput);
      const previous = tombstones.get(hash);
      if (previous === undefined) {
        if (dirty) persistDelete();
        return false;
      }
      tombstones.delete(hash);
      try {
        persist();
      } catch {
        tombstones.set(hash, previous);
        dirty = true;
        throw writeFailedError();
      }
      return true;
    },

  };
}
