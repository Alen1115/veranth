// VERANTH Discord bot — admin-channel privacy guard (fail closed).
//
// Suggestion cards contain member names, scores, and reasons, so they
// may only ever land in a channel that @everyone explicitly cannot
// see. Before posting (and at startup / periodically from index.js)
// the bot reads, with plain GET requests only:
//   GET /channels/{channelId}        -> guild_id + permission_overwrites
//   GET /guilds/{guildId}            -> guild name for the startup log
//   GET /guilds/{guildId}/roles      -> role names + Administrator flags
// Posting is refused unless ALL of these hold:
//   - the channel really belongs to the bound guild (VERANTH_GUILD_ID)
//   - the @everyone overwrite (role id == guild id) explicitly denies
//     View Channel (1 << 10) and does not also allow it
//   - @everyone does not hold Administrator (which bypasses overwrites)
//   - every role allowed to view can be named, so the admin can confirm
//     exactly who can see the cards from the log line
// Anything unverifiable — network error, non-2xx, malformed JSON or
// permission data, wrong guild — refuses the card. A lost suggestion
// card never harms a member; a card in a public channel could.
// Honest limit (written by Muse): this guard proves @everyone is
// denied, NOT that only reviewers can see the channel — a broad
// allowed role, administrator roles, and individually allowed
// members can still see it, and the bot cannot see who is inside a
// role. The ok message therefore lists exactly who can see it, and
// /veranth setup repeats that list to the admin as a reminder
// (bot/official.js); startup/periodic checks log it the same way.
//
// Results are cached for a short TTL (default 60s for startup /
// periodic checks) so a raid does not turn into one permission lookup
// per join. Card posting is stricter (audit round 4, written by
// Muse): the post path forces a fresh check with cache TTL 0
// before every post and every POST retry, so a channel made
// public stops receiving cards on the very next post and a retry
// after backoff can never post on a pre-public verdict. A stale
// result that resolves after a newer check is void (sequence
// guard below).
// fetch and now are injectable for tests. The token is only ever sent
// to discord.com in the Authorization header and is never logged.
import { validateBotConfig } from './config.js';
import { resolveLocale, t } from './i18n.js';

const API = 'https://discord.com/api/v10';
export const VIEW_CHANNEL = 1n << 10n;
const ADMINISTRATOR = 1n << 3n;
export const PRIVACY_CACHE_TTL_MS = 60000;
/** Posting-path cache TTL: zero. Every card post forces a fresh
 *  privacy check (see bot/index.js enqueueCardPost); the constant
 *  stays exported so callers/tests can assert the posting path
 *  never caches. Written by Muse. */
export const POSTING_PRIVACY_CACHE_TTL_MS = 0;

const SNOWFLAKE_RE = /^[1-9]\d{16,19}$/;
const DECIMAL_RE = /^\d{1,20}$/;
const MAX_OVERWRITES = 1000;
const MAX_ROLES = 1000;

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Names come from Discord and are attacker-influenced: strip control
 *  / bidi / zero-width characters and mention syntax before logging,
 *  and break every link form (red-team Low, written by Muse). The
 *  privacy message is a log line an operator may read in a terminal
 *  that linkifies URLs, or paste into Discord where bare domains,
 *  invite links, masked links, and <#id> channel links all become
 *  clickable — a guild/channel/role named "evil.com/phish" or
 *  "discord.gg/xxxx" must not ride the bot's own log as a live
 *  link. Same link-breaking rules as sanitize() in bot/card.js
 *  (keep the two in sync); ordinary names pass through unchanged
 *  apart from the invisible zero-width breaks. */
function cleanLogName(value, max = 80) {
  if (typeof value !== 'string') return null;
  const cleaned = [...value.slice(0, max * 2)].slice(0, max).join('')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, ' ')
    .replace(/<(?=[@#])/g, '<\u200b') // break <@id> / <#id> link syntax
    .replace(/@/g, '@\u200b')
    .replace(/(https?)(:)/gi, '$1\u200b$2') // bare URLs must not become links
    .replace(/\b(www)(\.)/gi, '$1\u200b$2')
    .replace(/(discord(?:app)?|dsc|invite)(\s*\.\s*)(gg|com|me)\b/gi,
      '$1\u200b$2$3')
    .replace(/(discord\.com)(\s*\/\s*)(invite)\b/gi, '$1\u200b$2$3')
    // Bare domains linkify even without a scheme; version numbers
    // (v0.7.5) and abbreviations (e.g.) do not match.
    .replace(/\b([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)(\.)(?=[A-Za-z0-9-]+\.[A-Za-z]{2,}\b|[A-Za-z]{2,}(?:\/|\b))/g,
      '$1\u200b$2')
    .trim();
  return cleaned || null;
}

/** Permission bitfields arrive as decimal strings; a safe non-negative
 *  integer is also accepted. Anything else is malformed data. */
function parseBits(value) {
  if (typeof value === 'string' && DECIMAL_RE.test(value)) return BigInt(value);
  if (Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  return null;
}

function failure(reason, message, extra = {}) {
  return {
    ok: false, reason, message,
    guildId: extra.guildId ?? null, channelId: extra.channelId ?? null,
    guildName: extra.guildName ?? null, channelName: extra.channelName ?? null,
    allowedRoles: extra.allowedRoles ?? [], adminRoles: extra.adminRoles ?? [],
    allowedMemberIds: extra.allowedMemberIds ?? []
  };
}

const fixHint = locale => t(locale,
  'Go to Channel Settings → Permissions and set "View Channel" for @everyone to Deny (✕), '
  + 'allowing only the roles that review suggestions to view it. After you fix it, the bot '
  + 're-checks before the next card (within a few seconds) and resumes posting once it passes.',
  '請到頻道設定 → 權限，把 @everyone 的「看頻道」設為拒絕（✕），'
  + '只允許負責審核的身分組看；改好後下一張卡貼出前就會再檢查（最多約數秒），通過就會恢復貼卡。');

/**
 * Pure evaluation of fetched channel/guild/roles payloads.
 * -> { ok, reason, message, guildName, channelName, allowedRoles,
 *      adminRoles, allowedMemberIds, ... }
 * Never throws; every doubt is a refusal with a plain-language reason.
 */
export function evaluateChannelPrivacy({ channel, guild, roles } = {}, config = {}) {
  const locale = resolveLocale(config?.locale);
  const L = (en, zh) => t(locale, en, zh);
  const guildId = String(config.guildId ?? '');
  const channelId = String(config.channelId ?? '');
  const base = { guildId, channelId };
  const channelName = isPlainObject(channel) ? cleanLogName(channel.name) : null;
  const guildName = isPlainObject(guild) ? cleanLogName(guild.name) : null;
  const named = { ...base, channelName, guildName };

  if (!isPlainObject(channel) || String(channel.id ?? '') !== channelId) {
    return failure('malformed', L(
      '⚠️ Suggestion cards paused: the channel data the bot fetched is incomplete or does not '
      + 'match the configured channel ID, so it cannot confirm the channel is private and refuses '
      + 'to post. Check that VERANTH_ADMIN_CHANNEL_ID is correct.',
      '⚠️ 建議卡已暫停：bot 查到的頻道資料不完整或對不上設定的頻道 ID，'
      + '無法確認它是不是私人頻道，所以拒絕貼卡。檢查 VERANTH_ADMIN_CHANNEL_ID 是否正確。'), named);
  }
  if (String(channel.guild_id ?? '') !== guildId) {
    return failure('wrong-guild', L(
      `⚠️ Suggestion cards paused: the configured admin channel${channelName ? ` "#${channelName}"` : ''} `
      + 'does not belong to the bound server (VERANTH_GUILD_ID), or the bot cannot tell which '
      + 'server it belongs to, so it refuses to post. Make sure the channel ID and server ID '
      + 'are from the same server.',
      `⚠️ 建議卡已暫停：設定的管理員頻道${channelName ? `「#${channelName}」` : ''}`
      + '不屬於綁定的伺服器（VERANTH_GUILD_ID），或查不到它屬於哪個伺服器，'
      + '所以拒絕貼卡。請確認頻道 ID 與伺服器 ID 是同一個伺服器的。'), named);
  }
  if (!channelName || (channel.type !== 0 && channel.type !== 5)) {
    return failure('malformed', L(
      '⚠️ Suggestion cards paused: the admin channel data is in the wrong format (it is not a '
      + 'regular text channel, or its name cannot be found), so the bot cannot confirm it is '
      + 'private and refuses to post. Use a private text channel in the server instead.',
      '⚠️ 建議卡已暫停：管理員頻道的資料格式不對（不是一般文字頻道，或查不到頻道名稱），'
      + '無法確認它是不是私人頻道，所以拒絕貼卡。請改用伺服器裡的私人文字頻道。'), named);
  }
  if (!Array.isArray(channel.permission_overwrites)
    || channel.permission_overwrites.length > MAX_OVERWRITES) {
    return failure('malformed', L(
      `⚠️ Suggestion cards paused: the bot cannot find the permission settings for channel "#${channelName}", `
      + 'so it cannot confirm whether @everyone can see it and refuses to post.',
      `⚠️ 建議卡已暫停：查不到頻道「#${channelName}」的權限設定，`
      + '無法確認 @everyone 看不看得到，所以拒絕貼卡。'), named);
  }

  const seenOverwrites = new Set();
  let everyoneOverwrite = null;
  const allowedRoleIds = [];
  const allowedMemberIds = [];
  for (const overwrite of channel.permission_overwrites) {
    if (!isPlainObject(overwrite)
      || !SNOWFLAKE_RE.test(String(overwrite.id ?? ''))
      || (overwrite.type !== 0 && overwrite.type !== 1)) {
      return failure('malformed',
        L(`⚠️ Suggestion cards paused: one permission setting on channel "#${channelName}" is in the wrong format, `
          + 'so the bot cannot confirm who can see it and refuses to post.',
          `⚠️ 建議卡已暫停：頻道「#${channelName}」有一筆權限設定格式不對，`
          + '無法確認誰看得到，所以拒絕貼卡。'), named);
    }
    const allow = parseBits(overwrite.allow);
    const deny = parseBits(overwrite.deny);
    if (allow === null || deny === null) {
      return failure('malformed',
        L(`⚠️ Suggestion cards paused: one permission setting on channel "#${channelName}" is in the wrong format, `
          + 'so the bot cannot confirm who can see it and refuses to post.',
          `⚠️ 建議卡已暫停：頻道「#${channelName}」有一筆權限設定格式不對，`
          + '無法確認誰看得到，所以拒絕貼卡。'), named);
    }
    const key = `${overwrite.type}:${overwrite.id}`;
    if (seenOverwrites.has(key)) {
      return failure('malformed', L(
        `⚠️ Suggestion cards paused: the permission settings on channel "#${channelName}" contradict each other, `
        + 'so the bot cannot confirm who can see it and refuses to post.',
        `⚠️ 建議卡已暫停：頻道「#${channelName}」的權限設定互相矛盾，`
        + '無法確認誰看得到，所以拒絕貼卡。'), named);
    }
    seenOverwrites.add(key);
    const canView = (allow & VIEW_CHANNEL) !== 0n;
    if (overwrite.type === 0 && String(overwrite.id) === guildId) {
      everyoneOverwrite = { allow, deny };
    } else if (canView && overwrite.type === 0) {
      allowedRoleIds.push(String(overwrite.id));
    } else if (canView && overwrite.type === 1) {
      allowedMemberIds.push(String(overwrite.id));
    }
  }

  // The core rule: @everyone must be EXPLICITLY denied View Channel.
  // No overwrite at all means the channel inherits the guild default,
  // which is normally "everyone can see" — that is a public channel.
  if (!everyoneOverwrite
    || (everyoneOverwrite.deny & VIEW_CHANNEL) === 0n
    || (everyoneOverwrite.allow & VIEW_CHANNEL) !== 0n) {
    return failure('public', L(
      `⚠️ Suggestion cards paused: the admin channel "#${channelName}" does not explicitly deny `
      + '"View Channel" to @everyone, so every member might be able to see suggestion cards and '
      + 'the bot refuses to post. ' + fixHint(locale),
      `⚠️ 建議卡已暫停：管理員頻道「#${channelName}」沒有對 @everyone 明確關閉「看頻道」，`
      + '可能所有成員都看得到建議卡，所以 bot 拒絕貼卡。' + fixHint(locale)),
      { ...named, allowedMemberIds });
  }

  if (!isPlainObject(guild) || String(guild.id ?? '') !== guildId || !guildName) {
    return failure('unverified', L(
      '⚠️ Suggestion cards paused: the bot cannot find data for the bound server, so it cannot '
      + 'confirm the admin channel is private and refuses to post. Check that VERANTH_GUILD_ID '
      + 'is correct and that the bot is still in that server.',
      '⚠️ 建議卡已暫停：bot 查不到綁定伺服器的資料，無法確認管理員頻道'
      + '是不是私人頻道，所以拒絕貼卡。檢查 VERANTH_GUILD_ID 是否正確、'
      + 'bot 是否還在那個伺服器裡。'), named);
  }
  if (!Array.isArray(roles) || roles.length === 0 || roles.length > MAX_ROLES) {
    return failure('unverified', L(
      `⚠️ Suggestion cards paused: the bot cannot find the role list for server "${guildName}", `
      + 'so it cannot confirm who can see the admin channel and refuses to post.',
      `⚠️ 建議卡已暫停：bot 查不到伺服器「${guildName}」的身分組清單，`
      + '無法確認誰看得到管理員頻道，所以拒絕貼卡。'), named);
  }
  const roleById = new Map();
  for (const role of roles) {
    const name = isPlainObject(role) ? cleanLogName(role.name) : null;
    const permissions = isPlainObject(role) ? parseBits(role.permissions) : null;
    if (!isPlainObject(role) || !SNOWFLAKE_RE.test(String(role.id ?? ''))
      || !name || permissions === null || roleById.has(String(role.id))) {
      return failure('malformed', L(
        `⚠️ Suggestion cards paused: the role list for server "${guildName}" is in the wrong format, `
        + 'so the bot cannot confirm who can see the admin channel and refuses to post.',
        `⚠️ 建議卡已暫停：伺服器「${guildName}」的身分組清單格式不對，`
        + '無法確認誰看得到管理員頻道，所以拒絕貼卡。'), named);
    }
    roleById.set(String(role.id), { id: String(role.id), name, permissions });
  }
  const everyoneRole = roleById.get(guildId);
  if (!everyoneRole) {
    return failure('unverified', L(
      `⚠️ Suggestion cards paused: @everyone is missing from the role list of server "${guildName}", `
      + 'so the bot cannot confirm the admin channel is private and refuses to post.',
      `⚠️ 建議卡已暫停：伺服器「${guildName}」的身分組清單裡找不到 @everyone，`
      + '無法確認管理員頻道是不是私人頻道，所以拒絕貼卡。'), named);
  }
  if ((everyoneRole.permissions & ADMINISTRATOR) !== 0n) {
    return failure('everyone-admin', L(
      `⚠️ Suggestion cards paused: @everyone in server "${guildName}" has the Administrator `
      + 'permission. Administrators can see every channel no matter how it is locked down, so '
      + 'the bot refuses to post. Remove the Administrator permission from @everyone first.',
      `⚠️ 建議卡已暫停：伺服器「${guildName}」的 @everyone 擁有管理員權限（Administrator），`
      + '管理員看得到所有頻道，頻道再怎麼關都擋不住，所以 bot 拒絕貼卡。'
      + '請先拿掉 @everyone 的管理員權限。'), named);
  }

  const allowedRoles = [];
  for (const roleId of allowedRoleIds) {
    const role = roleById.get(roleId);
    if (!role) {
      return failure('unverified', L(
        `⚠️ Suggestion cards paused: channel "#${channelName}" allows a role whose name cannot be found to view it, `
        + 'so the bot cannot confirm it belongs to reviewers and refuses to post.',
        `⚠️ 建議卡已暫停：頻道「#${channelName}」允許一個查不到名稱的身分組看，`
        + '無法確認它是不是審核人員，所以拒絕貼卡。'), named);
    }
    allowedRoles.push({ id: role.id, name: role.name });
  }
  // Administrator roles can see every channel regardless of overwrites;
  // list them too so the confirmation line is honest about who can see.
  const adminRoles = [...roleById.values()]
    .filter(r => r.id !== guildId && (r.permissions & ADMINISTRATOR) !== 0n)
    .map(r => ({ id: r.id, name: r.name }));

  const roleList = list => L(
    list.slice(0, 20).map(r => `"${r.name}"`).join(', ')
      + (list.length > 20 ? `, … (${list.length} total)` : ''),
    list.slice(0, 20).map(r => `「${r.name}」`).join('、')
      + (list.length > 20 ? `…等共 ${list.length} 個` : ''));
  const allowedText = allowedRoles.length
    ? L(`Roles currently allowed to view it: ${roleList(allowedRoles)}. `,
        `目前被允許看的身分組：${roleList(allowedRoles)}。`)
    : L('No role is specifically allowed to view it. ', '沒有身分組被特別允許看。');
  const extraAdmins = adminRoles.filter(r => !allowedRoleIds.includes(r.id));
  const adminText = extraAdmins.length
    ? L(`Administrator roles ${roleList(extraAdmins)} can also see every channel anyway. `,
        `另外，管理員身分組${roleList(extraAdmins)}本來就能看所有頻道。`)
    : '';
  const memberText = allowedMemberIds.length
    ? L(`${allowedMemberIds.length} individual member(s) are also allowed to view it `
        + `(ID: ${allowedMemberIds.slice(0, 10).join(', ')}${allowedMemberIds.length > 10 ? ', …' : ''}). `,
        `另有 ${allowedMemberIds.length} 位個別成員被允許看（ID：${allowedMemberIds.slice(0, 10).join('、')}${allowedMemberIds.length > 10 ? '…' : ''}）。`)
    : '';
  return {
    ok: true, reason: 'private',
    // Honest wording: this proves @everyone is explicitly denied,
    // NOT that only reviewers can see the cards. The bot cannot see
    // who is inside each allowed role, and administrators / listed
    // members can see the channel regardless.
    message: L(
      `🔒 Admin channel preliminary check: channel "#${channelName}" in server "${guildName}" `
      + `explicitly denies "View Channel" to @everyone. ${allowedText}${adminText}${memberText}`
      + 'Note: the bot cannot prove only reviewers can see it — it cannot see who is actually '
      + 'inside each role, and administrators and the members listed above can see it too. '
      + 'Please confirm yourself that all of them are people who review suggestions.',
      `🔒 管理員頻道初步檢查：伺服器「${guildName}」的頻道「#${channelName}」`
      + `已對 @everyone 明確關閉「看頻道」。${allowedText}${adminText}${memberText}`
      + '注意：bot 無法證明只有審核人員看得到——它看不到每個身分組裡實際有誰，'
      + '管理員與上面列出的成員也看得到。請你親自確認這些都是負責審核的人。'),
    guildId, channelId, guildName, channelName,
    allowedRoles, adminRoles, allowedMemberIds
  };
}

const clampMs = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
};

function withDeadline(promise, ms, onTimeout) {
  let timer = null;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  const guarded = Promise.resolve(promise);
  guarded.catch(() => {});
  return Promise.race([guarded, deadline]).finally(() => clearTimeout(timer));
}

async function getJson(fetchImpl, url, token, timeoutMs) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const res = await withDeadline(fetchImpl(url, {
    method: 'GET',
    headers: { Authorization: `Bot ${token}`, Accept: 'application/json' },
    ...(controller ? { signal: controller.signal } : {})
  }), timeoutMs, () => {
    try { controller?.abort(); } catch { /* already settled */ }
    const err = new Error('timeout');
    err.code = 'timeout';
    return err;
  });
  const status = Number(res?.status);
  if (!Number.isFinite(status) || status < 200 || status >= 300) {
    const err = new Error(`HTTP ${Number.isFinite(status) ? status : 'unknown'}`);
    err.status = Number.isFinite(status) ? status : null;
    if (status === 429) {
      // Honor Retry-After so the cooldown below matches Discord's
      // ask instead of hammering 3 GETs per card (v0.7.6).
      try {
        const raw = res.headers?.get?.('retry-after');
        const sec = Number(raw);
        if (Number.isFinite(sec) && sec >= 0) {
          err.retryAfterMs = Math.ceil(sec * 1000);
        } else if (raw && Number.isFinite(Date.parse(String(raw)))) {
          err.retryAfterMs = Math.max(0,
            Date.parse(String(raw)) - Date.now());
        }
      } catch { /* header unreadable: default cooldown applies */ }
    }
    throw err;
  }
  if (typeof res.json !== 'function') {
    const err = new Error('malformed body');
    err.code = 'malformed';
    throw err;
  }
  return withDeadline(res.json(), Math.min(timeoutMs, 5000), () => {
    const err = new Error('body timeout');
    err.code = 'timeout';
    return err;
  });
}

// Short-TTL cache + in-flight dedupe, keyed by guild+channel.
// Sequence guard: every fresh fetch takes the next per-key sequence
// number. Only the newest sequence may write the cache, so a slow
// earlier "private" result that resolves AFTER a newer "public"
// result can never overwrite it and re-open card posting. A caller
// that would be served a cache entry older than an in-flight check
// waits for that newer check instead (re-verify before posting).
const cache = new Map(); // key -> { result, checkedAtMs, sequence }
const inFlight = new Map(); // key -> { sequence, promise }
const latestSequence = new Map(); // key -> newest fetch sequence started
let cacheGeneration = 0;
// 429 cooldown per guild+channel (v0.7.6, Built with Muse): once
// Discord rate-limits the privacy GETs, further checks fail closed
// locally until the cooldown ends instead of firing 3 more GETs
// per card and deepening the limit.
const rateLimitCooldowns = new Map(); // key -> { untilMs }
export const PRIVACY_429_DEFAULT_COOLDOWN_MS = 5000;
// Map caps (audit 2027-01-01): keyed by guild/channel/locale,
// these grew without bound on a long-lived multi-guild bot.
// Oldest entries evict first; an evicted cache entry only costs
// a fresh check, and sequence entries for in-flight checks are
// never evicted (the sequence guard depends on them).
export const PRIVACY_MAP_CAP = 5000;
function capMap(map, protectKey = null) {
  while (map.size > PRIVACY_MAP_CAP) {
    let evicted = false;
    for (const key of map.keys()) {
      if (key === protectKey) continue;
      if (map === latestSequence && inFlight.has(key)) continue;
      map.delete(key);
      evicted = true;
      break;
    }
    if (!evicted) break;
  }
}
/** Test/maintenance hook: current map sizes. */
export function channelPrivacyCacheSizes() {
  return {
    cache: cache.size, inFlight: inFlight.size,
    latestSequence: latestSequence.size,
    rateLimitCooldowns: rateLimitCooldowns.size
  };
}

/** Test/maintenance hook: forget cached privacy results. */
export function resetChannelPrivacyCache() {
  cache.clear();
  inFlight.clear();
  latestSequence.clear();
  rateLimitCooldowns.clear();
  cacheGeneration++;
}

function resolveNow(deps) {
  try {
    const n = typeof deps.now === 'function' ? deps.now() : deps.now;
    return Number.isFinite(n) ? n : Date.now();
  } catch { return Date.now(); }
}

/**
 * Check (with cache) whether suggestion cards may be posted.
 * deps: { fetchImpl, now, timeoutMs, privacyCacheTtlMs, forcePrivacyCheck }
 * Never throws and never logs; the caller logs result.message.
 */
export async function checkAdminChannelPrivacy(config, deps = {}) {
  if (config?.mode === 'official') {
    // Official mode has no single admin channel to check: each
    // guild's channel is checked with a synthesized per-guild
    // config (bot/official.js setup, bot/index.js card posting).
    return failure('unverified', t(config?.locale,
      '⚠️ Suggestion cards paused: official mode checks each guild\'s own channel, not one admin channel.',
      '⚠️ 建議卡已暫停：官方模式檢查各伺服器自己的頻道，不是單一管理員頻道。'));
  }
  let cfg;
  try {
    cfg = validateBotConfig(config);
  } catch (err) {
    return failure('unverified', t(config?.locale,
      `⚠️ Suggestion cards paused: the configuration is incomplete (${err.message}), so the bot `
      + 'cannot confirm the admin channel is private and refuses to post.',
      `⚠️ 建議卡已暫停：設定不完整（${err.message}），無法確認管理員頻道`
      + '是不是私人頻道，所以拒絕貼卡。'));
  }
  const locale = resolveLocale(cfg.locale);
  const L = (en, zh) => t(locale, en, zh);
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const ttlMs = clampMs(deps.privacyCacheTtlMs ?? deps.cacheTtlMs,
    0, 300000, PRIVACY_CACHE_TTL_MS);
  // Cache/in-flight/sequence are keyed with the locale so switching
  // language never serves a message written in the old one. The 429
  // cooldown stays keyed by guild+channel only: rate limits do not
  // reset just because the language changed.
  const key = `${cfg.guildId}:${cfg.channelId}:${locale}`;
  const cooldownKey = `${cfg.guildId}:${cfg.channelId}`;
  const nowMs = resolveNow(deps);
  if (!deps.forcePrivacyCheck && ttlMs > 0) {
    const hit = cache.get(key);
    const pending = inFlight.get(key);
    if (hit && nowMs - hit.checkedAtMs >= 0 && nowMs - hit.checkedAtMs < ttlMs) {
      if (!pending || pending.sequence <= hit.sequence) {
        return { ...hit.result, cached: true, checkedAtMs: hit.checkedAtMs };
      }
      // A newer check is already running (e.g. the periodic guard
      // just saw the channel turn public): never post on the older
      // cached verdict — wait for the newer one. Loop in case an
      // even newer check started while we waited.
      let newest = pending;
      while (newest) {
        const result = await newest.promise;
        const next = inFlight.get(key);
        if (!next || next.sequence <= newest.sequence) return result;
        newest = next;
      }
    }
    if (pending) {
      // Dedupe onto the running check, but if a newer one starts
      // while we wait, its verdict is the one that counts.
      let newest = pending;
      while (newest) {
        const result = await newest.promise;
        const next = inFlight.get(key);
        if (!next || next.sequence <= newest.sequence) return result;
        newest = next;
      }
    }
  }
  const cooldown = rateLimitCooldowns.get(cooldownKey);
  if (cooldown && cooldown.untilMs <= nowMs) {
    rateLimitCooldowns.delete(cooldownKey);
  }
  if (cooldown && cooldown.untilMs > nowMs) {
    return {
      ...failure('rate-limited', L(
        '⚠️ Suggestion cards paused: Discord just rate-limited the channel privacy check (429). '
        + 'During the cooldown the bot will not query again, and will not post while it cannot '
        + 'confirm the channel is private; the next card after the cooldown re-checks '
        + 'automatically. You do not need to do anything.',
        '⚠️ 建議卡已暫停：Discord 剛剛限速了頻道隱私檢查（429），'
        + '冷卻期間 bot 不會重複查詢、也不會在無法確認私人頻道時貼卡；'
        + '冷卻結束後下一張卡會自動再檢查，你不用做事。'), cfg),
      cached: false, checkedAtMs: nowMs,
      retryAfterMs: cooldown.untilMs - nowMs
    };
  }
  const generation = cacheGeneration;
  const sequence = (latestSequence.get(key) ?? 0) + 1;
  latestSequence.delete(key); // LRU refresh
  latestSequence.set(key, sequence);
  capMap(latestSequence, key);
  const run = (async () => {
    let result;
    if (typeof fetchImpl !== 'function') {
      result = failure('unverified', L(
        '⚠️ Suggestion cards paused: this environment has no network request capability, so the '
        + 'bot cannot confirm the admin channel is private and refuses to post.',
        '⚠️ 建議卡已暫停：這個環境沒有網路請求功能，無法確認管理員頻道'
        + '是不是私人頻道，所以拒絕貼卡。'), cfg);
    } else {
      const timeoutMs = clampMs(deps.timeoutMs, 50, 30000, 10000);
      const queries = [
        [L('channel', '頻道'), `${API}/channels/${cfg.channelId}`],
        [L('server', '伺服器'), `${API}/guilds/${cfg.guildId}`],
        [L('role list', '身分組清單'), `${API}/guilds/${cfg.guildId}/roles`]
      ];
      const settled = await Promise.allSettled(
        queries.map(([, url]) => getJson(fetchImpl, url, cfg.token, timeoutMs)));
      const limited = settled.find(q => q.status === 'rejected' &&
        q.reason?.status === 429);
      if (limited) {
        const waitMs = clampMs(limited.reason.retryAfterMs,
          1000, 60000, PRIVACY_429_DEFAULT_COOLDOWN_MS);
        const cooldownNowMs = resolveNow(deps);
        for (const [k, v] of rateLimitCooldowns) {
          if (v.untilMs <= cooldownNowMs) rateLimitCooldowns.delete(k);
        }
        rateLimitCooldowns.delete(cooldownKey);
        rateLimitCooldowns.set(cooldownKey, {
          untilMs: cooldownNowMs + waitMs
        });
        capMap(rateLimitCooldowns, cooldownKey);
      }
      const [channelQ, guildQ, rolesQ] = settled;
      if (settled.every(q => q.status === 'fulfilled')) {
        result = evaluateChannelPrivacy(
          { channel: channelQ.value, guild: guildQ.value, roles: rolesQ.value }, cfg);
      } else if (channelQ.status === 'fulfilled') {
        // A definitively public / wrong-guild channel stays refused for
        // that reason even if the guild/roles lookup also failed.
        const partial = evaluateChannelPrivacy(
          { channel: channelQ.value, guild: null, roles: null }, cfg);
        result = ['public', 'wrong-guild', 'malformed'].includes(partial.reason)
          ? partial : null;
        if (!result) {
          const failed = queries.flatMap(([label], i) => {
            if (settled[i].status !== 'rejected') return [];
            const err = settled[i].reason;
            return [err?.status
              ? L(`${label} (Discord responded ${err.status})`,
                  `${label}（Discord 回應 ${err.status}）`)
              : label];
          });
          result = failure('unverified', L(
            `⚠️ Suggestion cards paused: the bot could not fetch data for: ${failed.join(', ')}. `
            + 'It cannot confirm the admin channel is private, so it refuses to post. '
            + 'Check your network, the server ID and channel ID, and whether the bot is still '
            + 'in that server.',
            `⚠️ 建議卡已暫停：bot 查不到${failed.join('、')}資料，`
            + '無法確認管理員頻道是不是私人頻道，所以拒絕貼卡。'
            + '檢查網路、伺服器 ID 與頻道 ID，以及 bot 是否還在那個伺服器裡。'),
            { ...cfg, channelName: partial.channelName });
        }
      } else {
        const err = channelQ.reason;
        result = failure('unverified', L(
          '⚠️ Suggestion cards paused: the bot could not fetch the admin channel permission data'
          + `${err?.status ? ` (Discord responded ${err.status})` : ''}, `
          + 'so it cannot confirm the channel is private and refuses to post. '
          + 'Check your network and the channel ID, and whether the bot is still in that server '
          + 'and can see that channel.',
          '⚠️ 建議卡已暫停：bot 查不到管理員頻道的權限資料'
          + `${err?.status ? `（Discord 回應 ${err.status}）` : ''}，`
          + '無法確認它是不是私人頻道，所以拒絕貼卡。'
          + '檢查網路與頻道 ID，以及 bot 是否還在那個伺服器裡、看不看得到那個頻道。'), cfg);
      }
    }
    const checkedAtMs = resolveNow(deps);
    const superseded = generation !== cacheGeneration
      || latestSequence.get(key) !== sequence;
    // Fail closed: a superseded "private" verdict must not be acted
    // on by ANY caller — a newer check already knows better.
    const cooldownNow = rateLimitCooldowns.get(cooldownKey);
    if (cooldownNow && cooldownNow.untilMs > checkedAtMs &&
        result.reason === 'unverified') {
      result = {
        ...result, reason: 'rate-limited',
        retryAfterMs: cooldownNow.untilMs - checkedAtMs
      };
    }
    const finalResult = superseded && result.ok
      ? {
          ...result, ok: false, reason: 'superseded',
          message: L(
            '⚠️ Suggestion cards paused: a newer admin-channel privacy check exists, so this older '
            + 'result is void and the bot refuses to post.',
            '⚠️ 建議卡已暫停：管理員頻道隱私檢查有更新的結果，這次較舊的檢查結果已作廢，所以拒絕貼卡。'),
          cached: false, checkedAtMs, sequence, superseded: true
        }
      : {
          ...result, cached: false, checkedAtMs, sequence,
          ...(superseded ? { superseded: true } : {})
        };
    // Sequence guard: a stale result never overwrites a newer one.
    if (!superseded && ttlMs > 0) {
      cache.delete(key); // LRU refresh
      cache.set(key, { result: finalResult, checkedAtMs, sequence });
      capMap(cache, key);
    }
    return finalResult;
  })();
  if (generation === cacheGeneration) {
    const entry = { sequence, promise: run };
    inFlight.delete(key);
    inFlight.set(key, entry);
    capMap(inFlight, key);
    run.finally(() => {
      if (inFlight.get(key) === entry) inFlight.delete(key);
    }).catch(() => {});
  }
  return run;
}
