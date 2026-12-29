// VERANTH Discord bot — optional join memory file (OFF by default).
//
// Default behaviour is unchanged: nothing is written to disk, recent
// joins live only in RAM, and a restart forgets them. Only when the
// operator explicitly sets VERANTH_MEMORY_FILE does the bot persist
// recent joins so a restart can resume cohort scoring (including the
// slow, cross-day drip that a 30-minute RAM window cannot see).
//
// Privacy design (documented in bot/SETUP.md, keep in sync):
//   - Only the minimum fields scoring needs are stored: user id,
//     join time, avatar/bot/pending/flags traits, and *derived* name
//     features. The raw username and display name are NOT stored:
//     name-template/base are stored as SHA-256 hashes (equality is
//     all cohort grouping needs), plus length / digit-tail / entropy /
//     pattern-risk numbers. A hash of a guessable template can be
//     brute-forced by someone who already has the file, so the file
//     is still treated as private (mode 0600) — it is just not a
//     ready-made member list.
//   - The token is never stored, in any form.
//   - The file is bound to one guild id; a file written for another
//     guild is refused (and never overwritten), so communities do
//     not cross-contaminate.
//   - Entries older than the retention window (default 7 days) are
//     deleted on load and on every save; a hard entry cap applies.
//   - Corrupt/unreadable/unwritable file: plain-language warning,
//     bot keeps running from RAM. Memory is an aid, never a
//     single point of failure.
//   - Card delivery state is stored per join: a card that failed to
//     post (or was aggregated into a burst summary that had not
//     posted yet) persists as cardState 'pending' and is reposted
//     after restart; only a successfully posted card is 'posted'.
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, renameSync,
  statSync, unlinkSync, writeFileSync
} from 'node:fs';
import { dirname } from 'node:path';
import { toJoinRecord } from './signals.js';
import { BOT_DIR, resolveMemoryFilePath, resolveLogger } from './config.js';
import { resolveLocale, t } from './i18n.js';

export const MEMORY_FILE_VERSION = 1;
export const DEFAULT_MEMORY_DAYS = 7;
export const MAX_MEMORY_DAYS = 30;
export const DEFAULT_MEMORY_MAX_ENTRIES = 1000;
export const MAX_MEMORY_MAX_ENTRIES = 5000;
const DAY_MS = 86400000;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const USER_ID_RE = /^\d{17,20}$/;

const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};
export const clampMemoryDays = v => clampInt(v, 1, MAX_MEMORY_DAYS, DEFAULT_MEMORY_DAYS);
export const clampMemoryMaxEntries = v =>
  clampInt(v, 50, MAX_MEMORY_MAX_ENTRIES, DEFAULT_MEMORY_MAX_ENTRIES);

/** Hash a derived name key; empty stays empty (no group). */
export function hashNameKey(key) {
  const text = typeof key === 'string' ? key : '';
  if (!text) return '';
  return `h:${createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32)}`;
}

/**
 * Tracker entry -> minimal stored record. This is the ONLY shape that
 * reaches disk; anything not listed here (raw names, avatar hash,
 * roles, token) cannot leak into the file.
 */
export function entryToStoredRecord(entry, guildId) {
  const rec = toJoinRecord(entry, entry?.joinedAtMs);
  if (!USER_ID_RE.test(rec.id) || !Number.isFinite(entry?.joinedAtMs)) return null;
  return {
    id: rec.id,
    joinedAtMs: Math.round(entry.joinedAtMs),
    // Card delivery state: only a card that actually posted is
    // 'posted'. A failed / aggregated / not-yet-posted card persists
    // as 'pending' so a restart reposts it instead of silently
    // treating an unseen join as already carded.
    cardState: entry.cardState === 'posted' ? 'posted' : 'pending',
    // Join-event timestamp key (same information as joinedAtMs) so a
    // gateway replay after restart still dedupes instead of re-carding.
    eventKey: typeof entry.eventKey === 'string' && entry.eventKey.length <= 64
      ? entry.eventKey : null,
    hasAvatar: rec.hasAvatar === true,
    hasGlobalName: Boolean(rec.globalName),
    isBot: rec.isBot === true,
    publicFlags: Number.isInteger(rec.publicFlags) ? rec.publicFlags : null,
    discriminator: typeof rec.discriminator === 'string' ? rec.discriminator : null,
    pending: typeof rec.pending === 'boolean' ? rec.pending : null,
    name: {
      length: rec.name.length,
      digitTail: rec.name.digitTail,
      digitRatio: Math.round(rec.name.digitRatio * 1000) / 1000,
      base: rec.name.base.length >= 3 ? hashNameKey(rec.name.base) : '',
      templateKey: hashNameKey(rec.name.templateKey),
      entropy: rec.name.entropy,
      hasKeyword: rec.name.hasKeyword === true,
      hasWeakKeyword: rec.name.hasWeakKeyword === true,
      birthYearTail: rec.name.birthYearTail === true,
      patternRisk: rec.name.patternRisk
    },
    _guildId: String(guildId ?? '')
  };
}

/** Validate one stored record; returns a tracker entry or null. */
function storedRecordToEntry(raw, guildId, nowMs, retentionMs) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.id !== 'string' || !USER_ID_RE.test(raw.id)) return null;
  if (!Number.isFinite(raw.joinedAtMs)) return null;
  if (nowMs - raw.joinedAtMs > retentionMs) return null; // expired: deleted
  if (raw.joinedAtMs - nowMs > MAX_FUTURE_SKEW_MS) return null;
  const name = (raw.name && typeof raw.name === 'object') ? raw.name : {};
  const num = (v, min, max, fallback = 0) =>
    (Number.isFinite(v) && v >= min && v <= max ? v : fallback);
  const hash = v => (typeof v === 'string' && /^h:[0-9a-f]{32}$/.test(v) ? v : '');
  return {
    id: raw.id,
    username: '',
    joinedAtMs: raw.joinedAtMs,
    eventKey: typeof raw.eventKey === 'string' && raw.eventKey.length <= 64
      ? raw.eventKey : null,
    // Old files carry no cardState: they were written under the old
    // "restored = already carded" rule, so keep that reading. New
    // files say 'pending' explicitly for failed/unposted cards, and
    // those MUST be reposted after restart.
    cardState: raw.cardState === 'pending' || raw.cardState === 'failed'
      ? 'pending' : 'posted',
    restored: true,
    member: {
      guild_id: String(guildId ?? ''),
      ...(typeof raw.pending === 'boolean' ? { pending: raw.pending } : {}),
      user: {
        id: raw.id,
        username: '',
        global_name: null,
        avatar: raw.hasAvatar === true ? 'restored' : null,
        bot: raw.isBot === true,
        public_flags: Number.isInteger(raw.publicFlags) ? raw.publicFlags : null,
        discriminator: typeof raw.discriminator === 'string'
          ? raw.discriminator.slice(0, 8) : null
      }
    },
    // Derived name features + presence flags, consumed by signals.js
    // in place of the raw names we deliberately did not store.
    restoredTraits: {
      hasGlobalName: raw.hasGlobalName === true,
      name: {
        length: Math.round(num(name.length, 0, 64)),
        digitTail: Math.round(num(name.digitTail, 0, 64)),
        digitRatio: num(name.digitRatio, 0, 1),
        base: hash(name.base),
        templateKey: hash(name.templateKey),
        entropy: num(name.entropy, 0, 8),
        hasKeyword: name.hasKeyword === true,
        hasWeakKeyword: name.hasWeakKeyword === true,
        birthYearTail: name.birthYearTail === true,
        patternRisk: num(name.patternRisk, 0, 1)
      }
    }
  };
}

/**
 * Create the optional memory store. filePath empty/null = disabled
 * (load/save are no-ops, nothing touches disk). All failures warn in
 * plain language and degrade to RAM-only; nothing here throws.
 */
export function createMemoryStore({
  filePath = null, guildId = '', retentionDays = DEFAULT_MEMORY_DAYS,
  maxEntries = DEFAULT_MEMORY_MAX_ENTRIES, log, errorLog,
  baseDir = BOT_DIR, locale = 'en'
} = {}) {
  const loc = resolveLocale(locale);
  const L = (en, zh) => t(loc, en, zh);
  // Shared logger rule (bot/config.js resolveLogger): a custom
  // setting is never bypassed by the default console logger.
  const safeLog = resolveLogger(log, console.log);
  const safeError = resolveLogger(errorLog, console.error);
  const enabled = typeof filePath === 'string' && filePath.trim().length > 0;
  // Relative paths resolve from the bot/.env directory (BOT_DIR by
  // default) — the same base as the Pass registry, never the launch
  // folder, so bot and operator always mean the same file.
  const path = enabled ? resolveMemoryFilePath(filePath.trim(), baseDir) : null;
  const days = clampMemoryDays(retentionDays);
  const cap = clampMemoryMaxEntries(maxEntries);
  const retentionMs = days * DAY_MS;
  let saveDisabled = false; // guild mismatch: refuse to overwrite
  let warnedSaveFailure = false;

  function pruneStored(records, nowMs) {
    const byId = new Map();
    for (const r of records) {
      if (!r || nowMs - r.joinedAtMs > retentionMs) continue;
      if (r.joinedAtMs - nowMs > MAX_FUTURE_SKEW_MS) continue;
      byId.set(r.id, r); // latest per account wins
    }
    return [...byId.values()]
      .sort((a, b) => a.joinedAtMs - b.joinedAtMs)
      .slice(-cap);
  }

  return {
    enabled,
    locale: loc,
    guildId: String(guildId ?? ''),
    filePath: path,
    retentionDays: days,
    retentionMs,
    maxEntries: cap,

    /** Load restored tracker entries ([] when disabled/absent/bad). */
    load(nowMs = Date.now()) {
      if (!enabled) return [];
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      let text;
      try {
        if (!existsSync(path)) {
          safeLog(L(
            `[VERANTH] Optional memory file is on (${path}); no records yet, recording starts now.`,
            `[VERANTH] 選配記憶檔已開啟（${path}），目前還沒有紀錄，從現在開始記。` +
            ` (EN: optional memory file on, no records yet.)`));
          return [];
        }
        const stat = statSync(path);
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
          safeError(L(
            '⚠️ The optional memory file does not look like a normal records file; it was '
            + 'ignored and recording starts from zero (the bot keeps running).',
            '⚠️ 選配記憶檔不像正常紀錄檔，已忽略、從零開始記（bot 照常運作）。' +
            ' (EN: memory file looks wrong; ignored, bot continues from RAM.)'));
          return [];
        }
        text = readFileSync(path, 'utf8');
      } catch {
        safeError(L(
          '⚠️ The optional memory file could not be read; it was ignored and recording '
          + 'starts from zero (the bot keeps running).',
          '⚠️ 選配記憶檔讀不到，已忽略、從零開始記（bot 照常運作）。' +
          ' (EN: memory file unreadable; ignored, bot continues from RAM.)'));
        return [];
      }
      let parsed;
      try { parsed = JSON.parse(text); } catch { parsed = null; }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
        || parsed.version !== MEMORY_FILE_VERSION || !Array.isArray(parsed.joins)) {
        safeError(L(
          '⚠️ The optional memory file is corrupted; it was ignored and recording starts '
          + 'from zero (the bot keeps running; the next save will overwrite it).',
          '⚠️ 選配記憶檔內容損壞，已忽略、從零開始記（bot 照常運作；下次存檔會覆寫它）。' +
          ' (EN: memory file is corrupted; ignored, bot continues from RAM.)'));
        return [];
      }
      if (String(parsed.guildId ?? '') !== String(guildId ?? '')) {
        saveDisabled = true;
        safeError(L(
          '⚠️ The optional memory file holds records for a different server; it was refused '
          + 'and will not be overwritten (the bot keeps running). To switch communities, use '
          + 'a different memory file path or delete the old file.',
          '⚠️ 選配記憶檔是另一個伺服器的紀錄，已拒絕使用、也不會覆寫它（bot 照常運作）。' +
          '換社群請換一個記憶檔路徑，或刪掉舊檔。' +
          ' (EN: memory file belongs to another guild; refused and left untouched.)'));
        return [];
      }
      const entries = [];
      const seen = new Set();
      for (const raw of parsed.joins.slice(-cap * 2)) {
        const entry = storedRecordToEntry(raw, guildId, now, retentionMs);
        if (!entry || seen.has(entry.id)) continue;
        seen.add(entry.id);
        entries.push(entry);
      }
      entries.sort((a, b) => a.joinedAtMs - b.joinedAtMs);
      const kept = entries.slice(-cap);
      safeLog(L(
        `[VERANTH] Restored ${kept.length} join records from the last ${days} days from the `
        + 'optional memory file; cohort scoring continues.',
        `[VERANTH] 選配記憶檔已接回 ${kept.length} 筆最近 ${days} 天的加入紀錄，繼續算群集。` +
        ` (EN: restored ${kept.length} join records from the optional memory file.)`));
      return kept;
    },

    /** Persist tracker entries (minimal records only). Never throws. */
    save(entries, nowMs = Date.now()) {
      if (!enabled || saveDisabled) return false;
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      const records = pruneStored(
        (Array.isArray(entries) ? entries : [])
          .map(e => (e?.restored && e.restoredTraits
            ? entryFromRestored(e, guildId)
            : entryToStoredRecord(e, guildId)))
          .filter(Boolean),
        now
      ).map(({ _guildId, ...rest }) => rest);
      const payload = JSON.stringify({
        version: MEMORY_FILE_VERSION,
        guildId: String(guildId ?? ''),
        savedAtMs: now,
        retentionDays: days,
        joins: records
      });
      const tmp = `${path}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
      try {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 });
        renameSync(tmp, path); // atomic: a crash never halves the file
        try { chmodSync(path, 0o600); } catch { /* Windows: best effort */ }
        warnedSaveFailure = false;
        return true;
      } catch {
        try { unlinkSync(tmp); } catch { /* already gone */ }
        if (!warnedSaveFailure) {
          warnedSaveFailure = true;
          safeError(L(
            `⚠️ The optional memory file is not writable (${path}); the bot continues from `
            + 'RAM and will forget recent joins on restart. Check the path and permissions.',
            `⚠️ 選配記憶檔寫不進去（${path}），bot 繼續用記憶體運作，` +
            '重開會忘記最近加入紀錄。檢查路徑與權限。' +
            ' (EN: memory file is not writable; bot continues from RAM.)'));
        }
        return false;
      }
    }
  };
}

/** Restored entry -> stored record without re-deriving from raw names. */
function entryFromRestored(entry, guildId) {
  const user = entry.member?.user ?? {};
  return {
    id: entry.id,
    joinedAtMs: Math.round(entry.joinedAtMs),
    cardState: entry.cardState === 'posted' ? 'posted' : 'pending',
    eventKey: typeof entry.eventKey === 'string' && entry.eventKey.length <= 64
      ? entry.eventKey : null,
    hasAvatar: typeof user.avatar === 'string' && user.avatar.length > 0,
    hasGlobalName: entry.restoredTraits.hasGlobalName === true,
    isBot: user.bot === true,
    publicFlags: Number.isInteger(user.public_flags) ? user.public_flags : null,
    discriminator: typeof user.discriminator === 'string' ? user.discriminator : null,
    pending: typeof entry.member?.pending === 'boolean' ? entry.member.pending : null,
    name: { ...entry.restoredTraits.name },
    _guildId: String(guildId ?? '')
  };
}
