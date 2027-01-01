// VERANTH official bot — per-guild settings store (written by Muse).
//
// Official multi-guild mode keeps exactly one small settings record
// per guild that ran /veranth setup:
//   { channelId, locale: 'en'|'zh-TW', enabled, configuredBy,
//     createdAt, updatedAt, simplePasses?: [...] }
// Simple Pass (written by Muse): an admin may issue a server-local
// pass to one Discord bot account with one permission pack. Only
// the bot id, responsible admin id, pack, and issue/expiry times
// are stored. No join history or message content lands in this
// file — join memory stays in RAM (30 minutes), and the portable
// signed Pass registry does not exist in official mode.
//
// Safety rules, mirroring the rest of the bot:
//  - Guild/channel/user ids must be Discord snowflakes before they
//    are stored or used in a REST URL. Anything else is refused.
//  - Records live in a Map keyed by validated snowflake, and the
//    file is parsed into that Map field by field: a crafted
//    "__proto__" / "constructor" key can never pollute prototypes
//    (it is not a snowflake, so the file is refused as corrupt).
//  - A corrupt/unreadable/oversized file fails CLOSED: creation
//    throws and the bot refuses to start, rather than silently
//    forgetting every guild's setup (or, worse, inventing one).
//    The file is never overwritten on a failed load.
//  - Writes are atomic (tmp file + rename, mode 0600) so a crash
//    never halves the file. A failed setup/update write rolls the
//    in-memory change back and throws, so /veranth setup can reply
//    "not saved" truthfully. A failed delete write keeps the
//    in-memory deletion (data the admin asked to remove must not
//    come back to life in this process) and logs loudly, but it
//    THROWS (written by Muse, red-team fix): deletion persistence
//    failure is reported as failure, never as success. Retrying
//    the delete re-attempts the write even when the record is
//    already gone from memory.
//  - The guild count is hard-capped so a join/setup flood cannot
//    grow the file or memory without bound.
import { randomBytes } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, renameSync,
  statSync, unlinkSync, writeFileSync
} from 'node:fs';
import { dirname } from 'node:path';
import { BOT_DIR, resolveLogger, resolvePassRegistryPath } from './config.js';
import { resolveLocale, t } from './i18n.js';
import { duplicateJsonKey } from './pass-registry.js';

export const GUILD_STORE_VERSION = 1;
export const DEFAULT_MAX_GUILDS = 10000;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const SNOWFLAKE_RE = /^[1-9]\d{16,19}$/;
const RECORD_FIELDS = new Set([
  'channelId', 'locale', 'enabled', 'configuredBy',
  'createdAt', 'updatedAt', 'simplePasses'
]);
export const SIMPLE_PASS_PACKS = Object.freeze([
  'public-qa', 'community-helper', 'official-announcements'
]);
export const SIMPLE_PASS_MAX_PER_GUILD = 100;
export const SIMPLE_PASS_DEFAULT_DAYS = 30;
export const SIMPLE_PASS_MAX_DAYS = 90;
// A pass this close to expiry is flagged wherever passes are
// listed (written by Muse), so an admin can renew before the
// bot silently loses its pass instead of finding out afterwards.
export const SIMPLE_PASS_EXPIRING_SOON_DAYS = 7;
const SIMPLE_PASS_FIELDS = new Set([
  'botId', 'responsibleAdminId', 'permissionPack',
  'issuedAt', 'expiresAt'
]);

export const isSnowflake = value =>
  typeof value === 'string' && SNOWFLAKE_RE.test(value);

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function corruptError(locale, detail) {
  return new Error(t(locale,
    `The guild settings file is corrupted or unreadable (${detail}), so the official bot refuses to start instead of forgetting every server's setup. The file was not changed. Fix it, or move it aside and let guild admins run /veranth setup again.`,
    `guild 設定檔損壞或讀不到（${detail}），官方 bot 拒絕啟動，不會默默忘掉每個伺服器的設定。檔案沒有被改動。請修好它，或先移到旁邊、讓各伺服器管理員重新跑 /veranth setup。`));
}

function validateSimplePasses(raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > SIMPLE_PASS_MAX_PER_GUILD) {
    return null;
  }
  const seen = new Set();
  const out = [];
  for (const pass of raw) {
    if (!isPlainObject(pass)) return null;
    for (const key of Object.keys(pass)) {
      if (!SIMPLE_PASS_FIELDS.has(key)) return null;
    }
    if (!isSnowflake(pass.botId)
      || !isSnowflake(pass.responsibleAdminId)
      || !SIMPLE_PASS_PACKS.includes(pass.permissionPack)
      || seen.has(pass.botId)) return null;
    const issued = Date.parse(pass.issuedAt);
    const expires = Date.parse(pass.expiresAt);
    if (!Number.isFinite(issued) || !Number.isFinite(expires)
      || expires <= issued
      || expires - issued > SIMPLE_PASS_MAX_DAYS * 86400000) return null;
    seen.add(pass.botId);
    out.push({
      botId: pass.botId,
      responsibleAdminId: pass.responsibleAdminId,
      permissionPack: pass.permissionPack,
      issuedAt: new Date(issued).toISOString(),
      expiresAt: new Date(expires).toISOString()
    });
  }
  return out;
}

/** Validate one stored record strictly -> normalized copy or null. */
function validateRecord(raw) {
  if (!isPlainObject(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (!RECORD_FIELDS.has(key)) return null; // unknown field: not our file
  }
  if (!isSnowflake(raw.channelId) || !isSnowflake(raw.configuredBy)) return null;
  if (raw.locale !== 'en' && raw.locale !== 'zh-TW') return null;
  if (typeof raw.enabled !== 'boolean') return null;
  const created = Date.parse(raw.createdAt);
  const updated = Date.parse(raw.updatedAt);
  if (!Number.isFinite(created) || !Number.isFinite(updated)) return null;
  const simplePasses = validateSimplePasses(raw.simplePasses);
  if (!simplePasses) return null;
  return {
    channelId: raw.channelId,
    locale: raw.locale,
    enabled: raw.enabled,
    configuredBy: raw.configuredBy,
    createdAt: new Date(created).toISOString(),
    updatedAt: new Date(updated).toISOString(),
    simplePasses
  };
}

/**
 * Create (and synchronously load) the guild settings store.
 * Throws on a corrupt file: fail closed, never silently empty.
 * deps: { filePath, maxGuilds, log, errorLog, locale, baseDir }
 */
export function createGuildStore({
  filePath = null, maxGuilds = DEFAULT_MAX_GUILDS,
  log, errorLog, locale = 'en', baseDir = BOT_DIR,
  // Injectable for cap tests; production uses MAX_FILE_BYTES.
  maxFileBytes = MAX_FILE_BYTES
} = {}) {
  const loc = resolveLocale(locale);
  const L = (en, zh) => t(loc, en, zh);
  const safeLog = resolveLogger(log, console.log);
  const safeError = resolveLogger(errorLog, console.error);
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error(L(
      'The official bot needs a guild settings file path (VERANTH_GUILD_STORE_FILE).',
      '官方 bot 需要 guild 設定檔路徑（VERANTH_GUILD_STORE_FILE）。'));
  }
  const path = resolvePassRegistryPath(filePath.trim(), baseDir);
  const cap = Number.isInteger(maxGuilds) && maxGuilds >= 1
    ? Math.min(maxGuilds, 100000) : DEFAULT_MAX_GUILDS;
  const byteBudget = Number.isInteger(maxFileBytes) && maxFileBytes >= 256
    ? Math.min(maxFileBytes, MAX_FILE_BYTES) : MAX_FILE_BYTES;
  const guilds = new Map(); // guildId -> record (validated snowflake keys only)
  let dirty = false; // a delete could not be persisted yet

  if (existsSync(path)) {
    let text;
    try {
      const stat = statSync(path);
      if (!stat.isFile()) throw corruptError(loc, 'not a file');
      if (stat.size > byteBudget) throw corruptError(loc, 'file too large');
      text = readFileSync(path, 'utf8');
    } catch (err) {
      if (err.message.includes('guild settings file')
        || err.message.includes('guild 設定檔')) throw err;
      throw corruptError(loc, 'read failed');
    }
    // Duplicate keys (audit 2027-01-01): JSON.parse silently
    // keeps the last value, so a hand-edited file with two
    // channelId/enabled lines must fail closed, not half-read.
    if (duplicateJsonKey(text) !== null) {
      throw corruptError(loc, 'duplicate JSON key');
    }
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    if (!isPlainObject(parsed) || parsed.version !== GUILD_STORE_VERSION
      || !isPlainObject(parsed.guilds)) {
      throw corruptError(loc, 'unexpected shape');
    }
    const entries = Object.entries(parsed.guilds);
    if (entries.length > cap) throw corruptError(loc, 'too many guilds');
    for (const [guildId, raw] of entries) {
      // Snowflake keys only: "__proto__" and friends land here and
      // refuse the whole file instead of touching any prototype.
      if (!isSnowflake(guildId)) throw corruptError(loc, 'bad guild id');
      const record = validateRecord(raw);
      if (!record) throw corruptError(loc, `bad record for guild ${guildId}`);
      guilds.set(guildId, record);
    }
    safeLog(L(
      `[VERANTH] Official mode: loaded settings for ${guilds.size} guild(s) from ${path}.`,
      `[VERANTH] 官方模式：已從 ${path} 載入 ${guilds.size} 個伺服器的設定。`));
  } else {
    safeLog(L(
      `[VERANTH] Official mode: no guild settings file yet (${path}); guild admins run /veranth setup to configure their server.`,
      `[VERANTH] 官方模式：還沒有 guild 設定檔（${path}）；各伺服器管理員跑 /veranth setup 設定自己的伺服器。`));
  }

  /** Rewrite the whole file atomically. Throws on failure. */
  function persist() {
    // Null-prototype object + validated snowflake keys: serialization
    // can never smuggle a prototype-polluting key into the file.
    const out = Object.create(null);
    for (const [guildId, record] of guilds) out[guildId] = { ...record };
    // Compact JSON + persist-time byte budget (audit
    // 2027-01-01): never write a file the loader would refuse.
    // Refusing the new data with a clear error beats bricking
    // every guild on the next restart.
    const payload = JSON.stringify(
      { version: GUILD_STORE_VERSION, guilds: out }) + '\n';
    if (Buffer.byteLength(payload, 'utf8') > byteBudget) {
      const err = new Error(L(
        `The guild settings store is full (byte budget ${byteBudget}); nothing was saved. The bot operator must raise capacity or remove old servers before new setups/passes can be stored.`,
        `guild 設定庫已滿（位元組上限 ${byteBudget}），沒有儲存任何設定。bot 營運者需提高容量或移除舊伺服器，才能再存新設定／Pass。`));
      err.code = 'byte-budget';
      throw err;
    }
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 });
      renameSync(tmp, path); // atomic: a crash never halves the file
      try { chmodSync(path, 0o600); } catch { /* Windows: best effort */ }
      dirty = false;
    } catch (err) {
      try { unlinkSync(tmp); } catch { /* already gone */ }
      throw err;
    }
  }

  const copy = record => (record ? {
    ...record,
    simplePasses: (record.simplePasses ?? []).map(pass => ({ ...pass }))
  } : null);

  function setGuild(guildId, { channelId, locale: guildLocale,
    enabled = true, configuredBy } = {}, nowMs = Date.now()) {
    if (!isSnowflake(guildId)) {
      throw new Error(L('Invalid guild id.', '伺服器 ID 不正確。'));
    }
    if (!isSnowflake(channelId) || !isSnowflake(configuredBy)) {
      throw new Error(L(
        'Invalid channel or user id; nothing was saved.',
        '頻道或使用者 ID 不正確，沒有儲存任何設定。'));
    }
    if (guildLocale !== 'en' && guildLocale !== 'zh-TW') {
      throw new Error(L(
        'Language must be en or zh-TW; nothing was saved.',
        '語言只能是 en 或 zh-TW，沒有儲存任何設定。'));
    }
    const existing = guilds.get(guildId) ?? null;
    if (!existing && guilds.size >= cap) {
      throw new Error(L(
        `The official bot is at its guild limit (${cap}); this server cannot be set up right now.`,
        `官方 bot 已達伺服器數量上限（${cap}），這個伺服器現在無法設定。`));
    }
    const now = new Date(
      Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString();
    const record = {
      channelId,
      locale: guildLocale,
      enabled: enabled === true,
      configuredBy,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      simplePasses: existing?.simplePasses ?? []
    };
    guilds.set(guildId, record);
    try {
      persist();
    } catch (err) {
      // Roll back: "not saved" must be the truth, in memory too.
      if (existing) guilds.set(guildId, existing);
      else guilds.delete(guildId);
      if (err?.code === 'byte-budget') throw err;
      throw new Error(L(
        'The guild settings file could not be written, so nothing was saved. The bot operator should check the file path and permissions.',
        'guild 設定檔寫不進去，所以沒有儲存任何設定。請 bot 營運者檢查檔案路徑與權限。'));
    }
    return copy(record);
  }

  function replaceSimplePasses(guildId, simplePasses, nowMs) {
    const existing = guilds.get(guildId);
    if (!existing) return null;
    const now = new Date(
      Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString();
    const record = { ...existing, simplePasses, updatedAt: now };
    guilds.set(guildId, record);
    try {
      persist();
    } catch (err) {
      guilds.set(guildId, existing);
      if (err?.code === 'byte-budget') throw err;
      throw new Error(L(
        'The guild settings file could not be written, so the Simple Pass change was not saved. The bot operator should check the file path and permissions.',
        'guild 設定檔寫不進去，所以簡單 Pass 變更沒有儲存。請 bot 營運者檢查檔案路徑與權限。'));
    }
    return copy(record);
  }
  return {
    filePath: path,
    maxGuilds: cap,
    maxFileBytes: byteBudget,
    size() { return guilds.size; },
    /** True when a delete is only in memory so far (write failed). */
    isDirty() { return dirty; },
    guildIds() { return [...guilds.keys()]; },

    /** Settings copy for one guild, or null when never set up. */
    getGuild(guildId) {
      if (!isSnowflake(guildId)) return null;
      return copy(guilds.get(guildId) ?? null);
    },

    /**
     * Create or replace one guild's setup. createdAt survives a
     * re-setup; updatedAt moves. Throws (with rollback) on invalid
     * input, a full store, or a failed write — the caller must not
     * tell the admin "saved" unless this returned.
     */
    setGuild,

    /** Patch enabled/locale/channel of an existing guild. */
    updateGuild(guildId, patch = {}, nowMs = Date.now()) {
      const existing = isSnowflake(guildId) ? guilds.get(guildId) : null;
      if (!existing) return null;
      return setGuild(guildId, {
        channelId: patch.channelId ?? existing.channelId,
        locale: patch.locale ?? existing.locale,
        enabled: patch.enabled ?? existing.enabled,
        configuredBy: patch.configuredBy ?? existing.configuredBy
      }, nowMs);
    },

    /**
     * Active Simple Passes for one guild (copies), soonest expiry
     * first (written by Muse): the pass that needs renewal first
     * is the one an admin sees first, and a list too long for one
     * Discord reply truncates the least urgent passes, not these.
     */
    listSimplePasses(guildId, nowMs = Date.now()) {
      if (!isSnowflake(guildId)) return [];
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      return (guilds.get(guildId)?.simplePasses ?? [])
        // Future issuedAt is not active yet (audit 2027-01-01):
        // a crafted/clock-rolled record must not authorize early.
        .filter(pass => Date.parse(pass.issuedAt) <= now + 5 * 60 * 1000
          && Date.parse(pass.expiresAt) > now)
        .map(pass => ({ ...pass }))
        .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt)
          || (a.botId < b.botId ? -1 : 1));
    },

    /**
     * Counts for status/list headers (written by Muse): how many
     * active passes, how many expire within the warning window,
     * and the next expiry. Expired passes never count as active.
     */
    simplePassSummary(guildId, nowMs = Date.now()) {
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      const active = this.listSimplePasses(guildId, now);
      const soonMs = SIMPLE_PASS_EXPIRING_SOON_DAYS * 86400000;
      return {
        active: active.length,
        expiringSoon: active.filter(
          pass => Date.parse(pass.expiresAt) - now <= soonMs).length,
        nextExpiryAt: active[0]?.expiresAt ?? null
      };
    },

    /** One active Simple Pass, or null. Expired never authorizes. */
    getSimplePass(guildId, botId, nowMs = Date.now()) {
      if (!isSnowflake(botId)) return null;
      return this.listSimplePasses(guildId, nowMs)
        .find(pass => pass.botId === botId) ?? null;
    },

    /**
     * Issue, renew, or replace one server-local Simple Pass. The
     * caller (official.js) proves the selected account is a
     * Discord bot and the issuer has Manage Server (Administrator
     * for official-announcements); this store validates ids,
     * pack, duration, cap, and persistence.
     *
     * Renewal (written by Muse): re-issuing the SAME pack by the
     * SAME responsible admin extends from the current expiry, so
     * renewing early never throws away the days already left.
     * The new expiry is still capped at SIMPLE_PASS_MAX_DAYS from
     * now — renewals cannot stack a pass beyond the maximum
     * horizon an admin could grant in one command, and `capped`
     * says when that ceiling trimmed the extension. A different
     * pack or a different responsible admin is a replacement, not
     * a renewal: it starts from now, and `previous` carries what
     * was replaced so the caller can show the change instead of
     * silently swapping pack or accountability.
     */
    issueSimplePass(guildId, {
      botId, responsibleAdminId, permissionPack,
      days = SIMPLE_PASS_DEFAULT_DAYS
    } = {}, nowMs = Date.now()) {
      const existing = isSnowflake(guildId) ? guilds.get(guildId) : null;
      if (!existing?.enabled) return null;
      if (!isSnowflake(botId) || !isSnowflake(responsibleAdminId)
        || !SIMPLE_PASS_PACKS.includes(permissionPack)
        || !Number.isInteger(days) || days < 1
        || days > SIMPLE_PASS_MAX_DAYS) {
        throw new Error(L(
          'Pick a bot account, a permission pack, and 1–90 days; nothing was saved.',
          '請選 bot 帳號、權限包與 1–90 天；沒有儲存任何設定。'));
      }
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      const active = (existing.simplePasses ?? [])
        .filter(pass => Date.parse(pass.issuedAt) <= now + 5 * 60 * 1000
          && Date.parse(pass.expiresAt) > now);
      const previous = active.find(pass => pass.botId === botId) ?? null;
      const replaced = Boolean(previous);
      if (!replaced && active.length >= SIMPLE_PASS_MAX_PER_GUILD) {
        throw new Error(L(
          `This server already has ${SIMPLE_PASS_MAX_PER_GUILD} active Simple Passes; revoke one first. Nothing was saved.`,
          `這個伺服器已有 ${SIMPLE_PASS_MAX_PER_GUILD} 張有效簡單 Pass；請先撤銷一張。沒有儲存任何設定。`));
      }
      const previousExpiry = previous
        ? Date.parse(previous.expiresAt) : null;
      // Renew only a pass whose remaining horizon is itself
      // inside the maximum: a crafted future-dated record whose
      // expiry sits beyond now + max is replaced from now, never
      // extended, so expiresAt - issuedAt stays within the cap
      // the loader enforces.
      const renewed = Boolean(previous)
        && previous.permissionPack === permissionPack
        && previous.responsibleAdminId === responsibleAdminId
        && previousExpiry <= now + SIMPLE_PASS_MAX_DAYS * 86400000;
      const wantedExpiry = renewed
        ? previousExpiry + days * 86400000
        : now + days * 86400000;
      const expiry = Math.min(
        wantedExpiry, now + SIMPLE_PASS_MAX_DAYS * 86400000);
      const pass = {
        botId,
        responsibleAdminId,
        permissionPack,
        issuedAt: new Date(now).toISOString(),
        expiresAt: new Date(expiry).toISOString()
      };
      const next = [
        ...active.filter(item => item.botId !== botId), pass
      ];
      replaceSimplePasses(guildId, next, now);
      return {
        pass: { ...pass },
        replaced,
        renewed,
        capped: expiry < wantedExpiry,
        previous: previous ? { ...previous } : null
      };
    },

    /** Revoke one Simple Pass. Returns true when one was removed. */
    revokeSimplePass(guildId, botId, nowMs = Date.now()) {
      const existing = isSnowflake(guildId) ? guilds.get(guildId) : null;
      if (!existing || !isSnowflake(botId)) return false;
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      const active = (existing.simplePasses ?? [])
        .filter(pass => Date.parse(pass.issuedAt) <= now + 5 * 60 * 1000
          && Date.parse(pass.expiresAt) > now);
      if (!active.some(pass => pass.botId === botId)) {
        // Still prune expired records opportunistically, but do not
        // claim a revocation that did not happen.
        if (active.length !== (existing.simplePasses ?? []).length) {
          replaceSimplePasses(guildId, active, now);
        }
        return false;
      }
      replaceSimplePasses(
        guildId, active.filter(pass => pass.botId !== botId), now);
      return true;
    },

    /**
     * Delete one guild's settings (GUILD_DELETE / delete-data).
     * Returns true when a record existed. The in-memory deletion
     * stands even if the file write fails, but the failure THROWS
     * (written by Muse) so no caller can reply "deleted" when the
     * deletion was not saved to disk. A retry after a failed write
     * re-attempts persistence even if the record is already gone
     * from memory (returns false once the write lands).
     */
    deleteGuild(guildId) {
      if (!isSnowflake(guildId)) return false;
      const existed = guilds.delete(guildId);
      if (!existed && !dirty) return false;
      try {
        persist();
      } catch {
        dirty = true;
        safeError(L(
          `⚠️ Guild ${guildId} settings were deleted from memory but the guild settings file could not be rewritten; reporting the deletion as failed. The operator should check the file path and permissions and retry the deletion.`,
          `⚠️ 伺服器 ${guildId} 的設定已從記憶體刪除，但 guild 設定檔寫不回去；刪除回報為失敗。請營運者檢查檔案路徑與權限並重試刪除。`));
        throw new Error(L(
          'Deletion is NOT complete: the guild settings file could not be rewritten, so the deletion was not saved to disk. The operator should check the file path and permissions, then run /veranth delete-data again.',
          '刪除尚未完成：guild 設定檔寫不回去，刪除沒有存到磁碟。請營運者檢查檔案路徑與權限，然後再跑一次 /veranth delete-data。'));
      }
      return existed;
    }
  };
}
