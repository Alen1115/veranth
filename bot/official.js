// VERANTH official bot — slash commands (written by Muse).
//
// Official multi-guild mode only; self-hosted mode never registers
// or answers these. One command, subcommands:
//   /veranth setup channel:<#channel> [locale:en|zh-TW]
//   /veranth status
//   /veranth disable
//   /veranth delete-data
//   /veranth feedback user:<@user> label:<...>
//   /veranth feedback-stats
//   /veranth activity hours:<n> roster:<list> [roster-kind:<kind>]
//   /veranth activity-clear
// Feedback buttons on join/audit cards (component interactions) are
// handled here too, for both modes: Manage Server/Administrator
// only, record-only, never a moderation action (written by Muse).
//
// Safety rules:
//  - Only members with Manage Server (ManageGuild) or Administrator
//    may run any subcommand. The check reads the interaction's own
//    member.permissions bitfield and fails closed on anything
//    malformed; default_member_permissions only hides the command
//    in Discord's UI, it is not the security boundary (a guild can
//    override integration permissions, so we re-check every time).
//  - Every reply is ephemeral (flags 64): setup state, channel
//    choices, and refusals are visible only to the admin who asked.
//  - setup refuses to save a channel that fails the same privacy
//    guard card posting uses (channel-privacy.js): @everyone must
//    explicitly be denied View Channel, in this guild, or nothing
//    is stored. Card posting re-checks before every card anyway.
//  - Commands are rate-limited per guild+user so a compromised or
//    careless admin account cannot spin the privacy GETs or the
//    settings file. Join bursts keep the tracker's existing burst
//    summary aggregation; there is no Pass path in official mode.
//  - No message-content intent, no moderation API: the only REST
//    writes here are command registration and interaction replies.
//    The interaction token goes only to discord.com, in the
//    callback URL Discord issued it for, and is never logged.
import { checkAdminChannelPrivacy } from './channel-privacy.js';
import { resolveLogger } from './config.js';
import { isSnowflake } from './guild-store.js';
import { normalizeLocale, resolveLocale, t } from './i18n.js';
import { feedbackLabel, FEEDBACK_LABELS } from './feedback-store.js';

const API = 'https://discord.com/api/v10';
export const MANAGE_GUILD = 1n << 5n;
export const ADMINISTRATOR = 1n << 3n;
const EPHEMERAL = 64;
const INTERACTION_TOKEN_RE = /^[A-Za-z0-9._-]{10,512}$/;

export const COMMAND_RATE_LIMIT = 5;
export const COMMAND_RATE_WINDOW_MS = 60000;
const RATE_LIMIT_MAX_KEYS = 10000;

/** The /veranth command definition registered on READY. */
export const VERANTH_COMMAND = Object.freeze({
  name: 'veranth',
  description: 'VERANTH join suggestion cards (shadow only, humans decide)',
  description_localizations: {
    'zh-TW': 'VERANTH 加入建議卡（只建議不執行，人做決定）'
  },
  type: 1,
  dm_permission: false,
  // UI hint only (Manage Server | Administrator); the runtime
  // permission check below is authoritative.
  default_member_permissions: String(MANAGE_GUILD | ADMINISTRATOR),
  options: [
    {
      name: 'setup', type: 1,
      description: 'Choose the private admin channel and card language',
      description_localizations: {
        'zh-TW': '選擇私人管理員頻道與建議卡語言'
      },
      options: [
        {
          name: 'channel', type: 7, required: true,
          description: 'Private channel only admins can see',
          description_localizations: {
            'zh-TW': '只有管理員看得到的私人頻道'
          },
          channel_types: [0, 5]
        },
        {
          name: 'locale', type: 3, required: false,
          description: 'Card language (default English)',
          description_localizations: {
            'zh-TW': '建議卡語言（預設英文）'
          },
          choices: [
            { name: 'English', value: 'en' },
            { name: '繁體中文', value: 'zh-TW' }
          ]
        }
      ]
    },
    {
      name: 'status', type: 1,
      description: 'Show this server\'s VERANTH setup',
      description_localizations: { 'zh-TW': '顯示這個伺服器的 VERANTH 設定' }
    },
    {
      name: 'disable', type: 1,
      description: 'Pause suggestion cards (settings are kept)',
      description_localizations: { 'zh-TW': '暫停建議卡（設定保留）' }
    },
    {
      name: 'delete-data', type: 1,
      description: 'Delete this server\'s VERANTH settings and join memory',
      description_localizations: {
        'zh-TW': '刪除這個伺服器的 VERANTH 設定與加入記憶'
      }
    },
    {
      name: 'feedback', type: 1,
      description: 'Record an admin label for calibration (no action taken)',
      description_localizations: {
        'zh-TW': '記錄管理員標籤供校準（不執行任何處置）'
      },
      options: [
        {
          name: 'user', type: 6, required: true,
          description: 'The account to label',
          description_localizations: { 'zh-TW': '要標籤的帳號' }
        },
        {
          name: 'label', type: 3, required: true,
          description: 'Your label (record only)',
          description_localizations: { 'zh-TW': '你的標籤（只記錄）' },
          choices: [
            { name: 'Confirmed problem', value: 'confirmed-problem',
              name_localizations: { 'zh-TW': '確認有問題' } },
            { name: 'Confirmed human', value: 'confirmed-human',
              name_localizations: { 'zh-TW': '真人' } },
            { name: 'Unsure', value: 'unsure',
              name_localizations: { 'zh-TW': '不確定' } }
          ]
        }
      ]
    },
    {
      name: 'feedback-stats', type: 1,
      description: 'Show this server\'s feedback calibration counts',
      description_localizations: {
        'zh-TW': '顯示這個伺服器的回饋校準統計'
      }
    },
    {
      name: 'activity', type: 1,
      description: 'Declare an activity window (roster match dampens batch only, never auto-allows)',
      description_localizations: {
        'zh-TW': '宣告活動時間窗（名單符合只降批次警戒，永不自動放行）'
      },
      options: [
        {
          name: 'hours', type: 10, required: true,
          description: 'Window length in hours from now (max 744)',
          description_localizations: { 'zh-TW': '從現在起幾小時（最多 744）' },
          min_value: 0.1, max_value: 744
        },
        {
          name: 'roster', type: 3, required: false,
          description: 'Comma-separated roster entries (hashed, never stored as text)',
          description_localizations: {
            'zh-TW': '逗號分隔的名單項目（雜湊後保存，不存明文）'
          }
        },
        {
          name: 'roster-kind', type: 3, required: false,
          description: 'Roster entry kind (default roster)',
          description_localizations: { 'zh-TW': '名單項目種類（預設 roster）' },
          choices: [
            { name: 'Roster / name', value: 'roster' },
            { name: 'Seat number', value: 'seat',
              name_localizations: { 'zh-TW': '座號' } },
            { name: 'Account id', value: 'account',
              name_localizations: { 'zh-TW': '帳號 ID' } },
            { name: 'Name', value: 'name',
              name_localizations: { 'zh-TW': '名字' } }
          ]
        }
      ]
    },
    {
      name: 'activity-clear', type: 1,
      description: 'Clear this server\'s declared activity windows',
      description_localizations: {
        'zh-TW': '清除這個伺服器已宣告的活動時間窗'
      }
    }
  ]
});

/** Parse a Discord permission bitfield; null when malformed. */
export function parsePermissions(raw) {
  if (typeof raw === 'string' && /^\d{1,20}$/.test(raw)) {
    try { return BigInt(raw); } catch { return null; }
  }
  if (Number.isSafeInteger(raw) && raw >= 0) return BigInt(raw);
  return null;
}

/** Manage Server or Administrator, fail closed on malformed data. */
export function hasManagePermission(member) {
  const bits = parsePermissions(member?.permissions);
  if (bits === null) return false;
  return (bits & ADMINISTRATOR) !== 0n || (bits & MANAGE_GUILD) !== 0n;
}

/**
 * Per guild+user sliding-window command rate limiter. Bounded key
 * count (least recently used evicted) so interaction spam cannot
 * grow memory without bound.
 */
export function createCommandRateLimiter({
  limit = COMMAND_RATE_LIMIT, windowMs = COMMAND_RATE_WINDOW_MS,
  maxKeys = RATE_LIMIT_MAX_KEYS
} = {}) {
  const cap = Number.isInteger(limit) && limit >= 1 ? limit : COMMAND_RATE_LIMIT;
  const window = Number.isFinite(windowMs) && windowMs > 0
    ? windowMs : COMMAND_RATE_WINDOW_MS;
  const keyCap = Number.isInteger(maxKeys) && maxKeys >= 1
    ? maxKeys : RATE_LIMIT_MAX_KEYS;
  const hits = new Map(); // key -> [timestamps ascending]
  return {
    /** True when this command may run; records the attempt. */
    check(key, nowMs = Date.now()) {
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      const id = String(key).slice(0, 64);
      let list = hits.get(id);
      if (list) {
        hits.delete(id); // LRU refresh
        list = list.filter(at => now - at < window && at - now <= window);
      } else {
        list = [];
        while (hits.size >= keyCap) hits.delete(hits.keys().next().value);
      }
      if (list.length >= cap) {
        hits.set(id, list);
        return false;
      }
      list.push(now);
      hits.set(id, list);
      return true;
    },
    size() { return hits.size; },
    reset() { hits.clear(); }
  };
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = typeof AbortController === 'function'
    ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs) : null;
  timer?.unref?.();
  try {
    return await fetchImpl(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {})
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Register the global /veranth command (READY, official mode).
 * Failure only logs: the bot keeps running and retries on the next
 * READY; a registration outage must never crash join handling.
 * Returns true on success.
 */
export async function registerSlashCommands({
  token, applicationId, fetchImpl, log, errorLog, locale = 'en',
  timeoutMs = 10000
} = {}) {
  const loc = resolveLocale(locale);
  const safeLog = resolveLogger(log, console.log);
  const safeError = resolveLogger(errorLog, console.error);
  const doFetch = fetchImpl ?? globalThis.fetch;
  if (!isSnowflake(applicationId) || typeof doFetch !== 'function') {
    safeError(t(loc,
      '⚠️ Could not register the /veranth command (no application id yet); guild admins cannot run setup until this succeeds. Join cards for already-configured guilds keep working.',
      '⚠️ /veranth 指令註冊失敗（還沒有 application id）；成功之前各伺服器管理員無法跑 setup。已設定伺服器的加入卡照常運作。'));
    return false;
  }
  try {
    const res = await fetchWithTimeout(doFetch,
      `${API}/applications/${applicationId}/commands`, {
        method: 'PUT',
        headers: {
          Authorization: `Bot ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify([VERANTH_COMMAND])
      }, timeoutMs);
    if (!res?.ok) {
      safeError(t(loc,
        `⚠️ Could not register the /veranth command (Discord responded ${res?.status ?? 'unknown'}); guild admins cannot run setup until this succeeds. Join cards for already-configured guilds keep working.`,
        `⚠️ /veranth 指令註冊失敗（Discord 回應 ${res?.status ?? '不明'}）；成功之前各伺服器管理員無法跑 setup。已設定伺服器的加入卡照常運作。`));
      return false;
    }
    safeLog(t(loc,
      '✅ /veranth command registered: guild admins can run /veranth setup.',
      '✅ /veranth 指令已註冊：各伺服器管理員可以跑 /veranth setup。'));
    return true;
  } catch {
    safeError(t(loc,
      '⚠️ Could not register the /veranth command (network error); guild admins cannot run setup until this succeeds. Join cards for already-configured guilds keep working.',
      '⚠️ /veranth 指令註冊失敗（網路錯誤）；成功之前各伺服器管理員無法跑 setup。已設定伺服器的加入卡照常運作。'));
    return false;
  }
}

/** Ephemeral interaction reply. Single attempt, never throws, the
 *  interaction token is validated before it reaches the URL and is
 *  never logged. Returns true when Discord accepted the reply. */
export async function replyEphemeral(interaction, content, deps = {}) {
  const doFetch = deps.fetchImpl ?? globalThis.fetch;
  const safeError = resolveLogger(deps.errorLog, console.error);
  const id = String(interaction?.id ?? '');
  const token = String(interaction?.token ?? '');
  if (!isSnowflake(id) || !INTERACTION_TOKEN_RE.test(token)
    || typeof doFetch !== 'function') {
    safeError(t(deps.locale,
      '⚠️ Could not reply to a /veranth command (malformed interaction).',
      '⚠️ /veranth 指令回覆失敗（interaction 格式不正確）。'));
    return false;
  }
  try {
    const res = await fetchWithTimeout(doFetch,
      `${API}/interactions/${id}/${token}/callback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 4,
          data: {
            content: String(content).slice(0, 2000),
            flags: EPHEMERAL,
            allowed_mentions: { parse: [] }
          }
        })
      }, deps.timeoutMs ?? 10000);
    if (!res?.ok) {
      safeError(t(deps.locale,
        `⚠️ Could not reply to a /veranth command (Discord responded ${res?.status ?? 'unknown'}).`,
        `⚠️ /veranth 指令回覆失敗（Discord 回應 ${res?.status ?? '不明'}）。`));
      return false;
    }
    return true;
  } catch {
    safeError(t(deps.locale,
      '⚠️ Could not reply to a /veranth command (network error).',
      '⚠️ /veranth 指令回覆失敗（網路錯誤）。'));
    return false;
  }
}

const bilingual = (en, zh) => `${en}\n（中文：${zh}）`;

function subcommandOf(interaction) {
  const options = interaction?.data?.options;
  if (!Array.isArray(options)) return { name: null, options: [] };
  const sub = options.find(o => o && o.type === 1
    && typeof o.name === 'string');
  if (!sub) return { name: null, options: [] };
  return {
    name: sub.name,
    options: Array.isArray(sub.options) ? sub.options : []
  };
}

const optionValue = (options, name) =>
  options.find(o => o && o.name === name)?.value;

/**
 * Handle one INTERACTION_CREATE payload in official mode.
 * ctx: { token, guildStore, trackers, rateLimiter, locale, deps }
 * deps carries fetchImpl/now/log/errorLog for tests. Never throws;
 * returns a small result object for tests/diagnostics.
 */
export async function handleInteraction(interaction, ctx = {}) {
  const { token, guildStore, trackers, rateLimiter } = ctx;
  const deps = ctx.deps ?? {};
  const operatorLocale = resolveLocale(ctx.locale);
  const safeLog = resolveLogger(deps.log, console.log);
  const reply = (content, locale = operatorLocale) =>
    replyEphemeral(interaction, content, { ...deps, locale });

  if (!interaction || interaction.type !== 2
    || interaction.data?.name !== 'veranth') {
    return { handled: false, reason: 'not-veranth-command' };
  }
  const guildId = String(interaction.guild_id ?? '');
  const userId = String(interaction.member?.user?.id ?? '');
  if (!isSnowflake(guildId)) {
    await reply(bilingual(
      'Run /veranth inside a server, not in direct messages.',
      '請在伺服器裡執行 /veranth，不要在私訊裡執行。'));
    return { handled: true, reason: 'no-guild' };
  }
  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  if (rateLimiter && !rateLimiter.check(`${guildId}:${userId}`, now)) {
    await reply(bilingual(
      'Too many /veranth commands in a short time. Wait a minute and try again; nothing was changed.',
      '/veranth 指令太密集了。等一分鐘再試；沒有任何設定被改動。'));
    return { handled: true, reason: 'rate-limited' };
  }
  if (!hasManagePermission(interaction.member)) {
    await reply(bilingual(
      'Only members with the Manage Server or Administrator permission can use /veranth. Nothing was changed.',
      '只有擁有「管理伺服器」或「管理員」權限的成員能使用 /veranth。沒有任何設定被改動。'));
    return { handled: true, reason: 'no-permission' };
  }
  if (!isSnowflake(userId) || !guildStore) {
    await reply(bilingual(
      'Something is wrong with this command; nothing was changed. Try again, and tell the bot operator if it keeps happening.',
      '這個指令有點問題，沒有任何設定被改動。請再試一次；一直發生就告訴 bot 營運者。'));
    return { handled: true, reason: 'malformed' };
  }

  const { name, options } = subcommandOf(interaction);
  const existing = guildStore.getGuild(guildId);
  const guildLocale = existing?.locale ?? operatorLocale;

  try {
    if (name === 'setup') {
      const channelId = String(optionValue(options, 'channel') ?? '');
      const rawLocale = optionValue(options, 'locale');
      const chosenLocale = rawLocale == null
        ? (existing?.locale ?? operatorLocale)
        : normalizeLocale(rawLocale);
      if (!chosenLocale) {
        await reply(bilingual(
          'Language must be English (en) or Traditional Chinese (zh-TW); nothing was saved.',
          '語言只能選英文（en）或繁體中文（zh-TW），沒有儲存任何設定。'));
        return { handled: true, reason: 'bad-locale' };
      }
      if (!isSnowflake(channelId)) {
        await reply(t(chosenLocale,
          'Pick a channel from the list; nothing was saved.',
          '請從清單選一個頻道，沒有儲存任何設定。'), chosenLocale);
        return { handled: true, reason: 'bad-channel' };
      }
      // Same privacy guard as card posting, forced fresh: a public
      // or unverifiable channel is refused and never stored.
      const privacy = await checkAdminChannelPrivacy({
        mode: 'self-hosted', token, channelId, guildId,
        locale: chosenLocale
      }, { ...deps, forcePrivacyCheck: true, privacyCacheTtlMs: 0 });
      if (!privacy.ok) {
        await reply(t(chosenLocale,
          `Not saved: <#${channelId}> is not a private admin channel, so suggestion cards must not go there. ` +
          'In Channel Settings → Permissions, set "View Channel" for @everyone to Deny (✕) and allow only the roles that review suggestions, then run /veranth setup again.',
          `沒有儲存：<#${channelId}> 不是私人管理員頻道，建議卡不能貼在那裡。` +
          '請到頻道設定 → 權限，把 @everyone 的「看頻道」設為拒絕（✕），只允許負責審核的身分組看，再重新跑 /veranth setup。'),
          chosenLocale);
        return { handled: true, reason: 'channel-not-private', privacy };
      }
      const saved = guildStore.setGuild(guildId, {
        channelId, locale: chosenLocale, enabled: true,
        configuredBy: userId
      }, now);
      safeLog(t(operatorLocale,
        `[VERANTH] Guild ${guildId} configured by ${userId}: channel ${channelId}, locale ${chosenLocale}.`,
        `[VERANTH] 伺服器 ${guildId} 已由 ${userId} 設定：頻道 ${channelId}，語言 ${chosenLocale}。`));
      await reply(t(chosenLocale,
        `✅ VERANTH is set up. When someone joins, one suggestion card is posted to <#${channelId}> ` +
        `(${chosenLocale === 'zh-TW' ? 'Traditional Chinese' : 'English'}). Shadow only: no kicks, no bans — a human decides. ` +
        'Use /veranth status, /veranth disable, or /veranth delete-data any time.',
        `✅ VERANTH 設定完成。有人加入時，一張建議卡會貼到 <#${channelId}>` +
        `（${chosenLocale === 'zh-TW' ? '繁體中文' : '英文'}）。只建議不執行：不踢人、不封鎖，人做決定。` +
        '隨時可用 /veranth status、/veranth disable 或 /veranth delete-data。'),
        chosenLocale);
      return { handled: true, reason: 'setup', saved };
    }

    if (name === 'status') {
      if (!existing) {
        await reply(t(guildLocale,
          'VERANTH is not set up in this server yet, so no suggestion cards are posted. ' +
          'A Manage Server admin can run /veranth setup with a private admin channel.',
          '這個伺服器還沒設定 VERANTH，所以不會貼建議卡。' +
          '有「管理伺服器」權限的管理員可以跑 /veranth setup，選一個私人管理員頻道。'),
          guildLocale);
        return { handled: true, reason: 'status-unconfigured' };
      }
      const activityCount = ctx.batchContext?.listActivity?.(guildId, now)
        ?.filter(w => w.active).length ?? 0;
      const feedbackOn = Boolean(ctx.feedbackStore);
      await reply(t(guildLocale,
        `VERANTH is ${existing.enabled ? 'on' : 'paused (disabled)'} in this server. ` +
        `Cards go to <#${existing.channelId}> in ${existing.locale === 'zh-TW' ? 'Traditional Chinese' : 'English'}. ` +
        `Last updated ${existing.updatedAt}. Shadow only: a human decides. ` +
        `Delayed recheck: ${ctx.recheck === false ? 'off' : 'on (10m/1h/24h)'}. ` +
        `Admin feedback labels: ${feedbackOn ? 'on (record only)' : 'off (operator has not enabled the feedback file)'}. ` +
        `Active activity windows: ${activityCount}.`,
        `這個伺服器的 VERANTH 目前${existing.enabled ? '開啟' : '暫停（已停用）'}。` +
        `建議卡貼到 <#${existing.channelId}>，語言${existing.locale === 'zh-TW' ? '繁體中文' : '英文'}。` +
        `最後更新 ${existing.updatedAt}。只建議不執行：人做決定。` +
        `延遲複評：${ctx.recheck === false ? '關閉' : '開啟（10 分鐘／1 小時／24 小時）'}。` +
        `管理員回饋標籤：${feedbackOn ? '開啟（只記錄）' : '關閉（營運者未啟用回饋檔）'}。` +
        `進行中的活動時間窗：${activityCount} 個。`),
        guildLocale);
      return { handled: true, reason: 'status', existing };
    }

    if (name === 'disable') {
      if (!existing) {
        await reply(t(guildLocale,
          'VERANTH is not set up in this server, so there is nothing to disable.',
          '這個伺服器還沒設定 VERANTH，沒有東西需要停用。'), guildLocale);
        return { handled: true, reason: 'disable-unconfigured' };
      }
      if (!existing.enabled) {
        await reply(t(guildLocale,
          'VERANTH is already paused in this server. Run /veranth setup to turn it back on.',
          '這個伺服器的 VERANTH 已經暫停。跑 /veranth setup 可以重新開啟。'),
          guildLocale);
        return { handled: true, reason: 'already-disabled' };
      }
      guildStore.updateGuild(guildId,
        { enabled: false, configuredBy: userId }, now);
      // Pause means pause: drop the guild's RAM join memory and any
      // pending burst summary too, so nothing posts after disable
      // and no summary retries against a disabled guild. Settings
      // are kept; re-setup starts cohort memory from zero.
      for (const tracker of Object.values(trackers ?? {})) {
        try { tracker?.deleteGuild?.(guildId); } catch { /* best effort */ }
      }
      await reply(t(guildLocale,
        '⏸️ VERANTH is paused in this server: no new suggestion cards. Settings are kept; ' +
        'run /veranth setup to turn it back on, or /veranth delete-data to remove them.',
        '⏸️ 這個伺服器的 VERANTH 已暫停：不會再貼新的建議卡。設定保留；' +
        '跑 /veranth setup 重新開啟，或用 /veranth delete-data 刪掉設定。'),
        guildLocale);
      return { handled: true, reason: 'disabled' };
    }

    if (name === 'delete-data') {
      // Written by Muse: a persistence failure must never reply
      // "Deleted" — collect failures and report them honestly.
      let deleteFailure = null;
      let deleted = false;
      try { deleted = guildStore.deleteGuild(guildId); }
      catch (err) { deleteFailure ??= err; }
      // Join memory for this guild goes too, in both locale trackers
      // (the guild may have switched language since joining).
      for (const tracker of Object.values(trackers ?? {})) {
        try { tracker?.deleteGuild?.(guildId); } catch { /* best effort */ }
      }
      // S-tier per-guild data goes too: baseline aggregates, activity
      // windows (hashes) and feedback labels for THIS guild only.
      try { ctx.onDeleteGuild?.(guildId); } catch (err) { deleteFailure ??= err; }
      safeLog(t(operatorLocale,
        `[VERANTH] Guild ${guildId} data deleted by ${userId} (settings existed: ${deleted}).`,
        `[VERANTH] 伺服器 ${guildId} 的資料已由 ${userId} 刪除（原本有設定：${deleted}）。`));
      await reply(t(guildLocale,
        deleteFailure
          ? '⚠️ Deletion is NOT complete: part of this server\'s data could not be removed from disk. ' +
            'Run /veranth delete-data again; if it keeps failing, contact the bot operator. Nothing was claimed deleted.'
          : deleted
          ? '🗑️ Deleted: this server\'s VERANTH settings, in-memory join records, baseline aggregates, activity windows and feedback labels are gone. ' +
            'No suggestion cards will post until an admin runs /veranth setup again.'
          : 'There was no VERANTH setup for this server; its in-memory join records (if any) were cleared. ' +
            'Run /veranth setup to start.',
        deleteFailure
          ? '⚠️ 刪除尚未完成：這個伺服器的部分資料無法從磁碟移除。' +
            '請再跑一次 /veranth delete-data；若持續失敗，聯絡 bot 營運者。沒有宣稱已刪除。'
          : deleted
          ? '🗑️ 已刪除：這個伺服器的 VERANTH 設定、記憶體加入紀錄、基準線彙總、活動時間窗與回饋標籤都清掉了。' +
            '管理員重新跑 /veranth setup 之前，不會再貼建議卡。'
          : '這個伺服器原本沒有 VERANTH 設定；記憶體中的加入紀錄（如果有）已清除。' +
            '跑 /veranth setup 開始使用。'),
        guildLocale);
      return { handled: true, reason: deleteFailure ? 'error' : 'delete-data', deleted, deleteFailed: Boolean(deleteFailure) };
    }

    if (name === 'feedback') {
      if (!ctx.feedbackStore) {
        await reply(t(guildLocale,
          'Admin feedback is off: the bot operator has not enabled the feedback file (VERANTH_FEEDBACK_FILE), so no label was recorded. Nothing was changed.',
          '管理員回饋未開啟：bot 營運者尚未啟用回饋檔（VERANTH_FEEDBACK_FILE），所以沒有記錄任何標籤。沒有任何設定被改動。'),
          guildLocale);
        return { handled: true, reason: 'feedback-disabled' };
      }
      const accountId = String(optionValue(options, 'user') ?? '');
      const label = String(optionValue(options, 'label') ?? '');
      if (!isSnowflake(accountId) || !FEEDBACK_LABELS.includes(label)) {
        await reply(t(guildLocale,
          'Pick a user and a label from the list; nothing was recorded.',
          '請從清單選使用者與標籤；沒有記錄任何標籤。'), guildLocale);
        return { handled: true, reason: 'bad-feedback' };
      }
      const { record, duplicate } = ctx.feedbackStore.recordLabel({
        guildId, accountId, label, reviewerId: userId,
        decidedAtMs: now
      });
      await reply(t(guildLocale,
        `Recorded label "${feedbackLabel(label, guildLocale)}" for user ${accountId}` +
        `${duplicate ? ' (already recorded; unchanged)' : ''}. Record only: ` +
        'no kick, ban, timeout, allow, or role change was taken — a human decides.',
        `已記錄使用者 ${accountId} 的標籤「${feedbackLabel(label, guildLocale)}」` +
        `${duplicate ? '（原本已記錄，未變更）' : ''}。只記錄：沒有踢人、封鎖、` +
        '禁言、放行或改身分組——由人決定。'), guildLocale);
      return { handled: true, reason: 'feedback', record };
    }

    if (name === 'feedback-stats') {
      if (!ctx.feedbackStore) {
        await reply(t(guildLocale,
          'Admin feedback is off: the bot operator has not enabled the feedback file (VERANTH_FEEDBACK_FILE).',
          '管理員回饋未開啟：bot 營運者尚未啟用回饋檔（VERANTH_FEEDBACK_FILE）。'),
          guildLocale);
        return { handled: true, reason: 'feedback-disabled' };
      }
      const stats = ctx.feedbackStore.stats({ guildId, nowMs: now });
      const pct = v => (v == null ? '—' : `${Math.round(v * 1000) / 10}%`);
      await reply(t(guildLocale,
        `Feedback labels in this server: ${stats.labelled} labelled ` +
        `(confirmed problem ${stats.byLabel['confirmed-problem']}, ` +
        `confirmed human ${stats.byLabel['confirmed-human']}, ` +
        `unsure ${stats.byLabel.unsure}); pending random audits ${stats.audit.pending}. ` +
        `Flagged precision ${pct(stats.calibration.flaggedPrecision)}, ` +
        `allowed problem rate ${pct(stats.calibration.allowedProblemRate)}` +
        `${stats.calibration.insufficientData ? ' (too few decisive labels to read yet)' : ''}. ` +
        'Stats never change thresholds automatically; a human reviews them.',
        `這個伺服器的回饋標籤：已標籤 ${stats.labelled} 筆` +
        `（確認有問題 ${stats.byLabel['confirmed-problem']}、` +
        `真人 ${stats.byLabel['confirmed-human']}、` +
        `不確定 ${stats.byLabel.unsure}）；待標籤隨機抽查 ${stats.audit.pending} 筆。` +
        `被標記者精確率 ${pct(stats.calibration.flaggedPrecision)}、` +
        `放行者有問題比例 ${pct(stats.calibration.allowedProblemRate)}` +
        `${stats.calibration.insufficientData ? '（決定性標籤太少，還不能讀）' : ''}。` +
        '統計不會自動改門檻；由人看過再決定。'), guildLocale);
      return { handled: true, reason: 'feedback-stats', stats };
    }

    if (name === 'activity') {
      if (!ctx.batchContext) {
        await reply(t(guildLocale,
          'Activity mode is unavailable in this bot process; nothing was declared.',
          '這個 bot 程序沒有活動模式；沒有宣告任何活動。'), guildLocale);
        return { handled: true, reason: 'activity-unavailable' };
      }
      const hours = Number(optionValue(options, 'hours'));
      const rosterText = String(optionValue(options, 'roster') ?? '');
      const rosterKind = String(optionValue(options, 'roster-kind')
        ?? 'roster');
      const roster = rosterText.split(/[,\n]/).map(v => v.trim())
        .filter(Boolean).slice(0, 10000);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 744
        || !roster.length) {
        await reply(t(guildLocale,
          'Declare hours (up to 744) plus a roster: a bare time window would dampen every join, so it is refused. Discord join events do not say which invite was used, so invite matching is not offered. Nothing was declared.',
          '請填小時數（最多 744）加名單：只有時間窗會降低所有加入者的警戒，所以拒絕。Discord 加入事件不會說用了哪個邀請碼，所以不提供邀請比對。沒有宣告任何活動。'),
          guildLocale);
        return { handled: true, reason: 'bad-activity' };
      }
      const declared = ctx.batchContext.declareActivity(guildId, {
        startsAtMs: now,
        endsAtMs: now + Math.round(hours * 3600000),
        roster, rosterKind,
      });
      await reply(t(guildLocale,
        `✅ Activity window declared for ${hours} hour(s): ${declared.rosterCount} roster ` +
        `entr${declared.rosterCount === 1 ? 'y' : 'ies'}. ` +
        'Roster text was hashed and is not stored. Seat rosters match the seat number in the joining username/display name. Matching joins get dampened ' +
        'batch suspicion only — never an automatic allow; unmatched joins are judged normally. ' +
        'Use /veranth activity-clear to end it early.',
        `✅ 已宣告 ${hours} 小時活動時間窗：名單 ${declared.rosterCount} 筆。` +
        '名單文字已雜湊、不存明文。座號名單比對加入者使用者名稱／顯示名稱中的座號。' +
        '符合的加入只降低批次警戒——永不自動放行；不符合的照常判斷。' +
        '用 /veranth activity-clear 可提早結束。'), guildLocale);
      return { handled: true, reason: 'activity', declared };
    }

    if (name === 'activity-clear') {
      const removed = ctx.batchContext?.clearActivity?.(guildId) ?? 0;
      await reply(t(guildLocale,
        removed
          ? `Cleared ${removed} activity window(s) for this server; joins are judged normally again.`
          : 'No activity window was declared for this server.',
        removed
          ? `已清除這個伺服器的 ${removed} 個活動時間窗；加入恢復照常判斷。`
          : '這個伺服器沒有宣告中的活動時間窗。'), guildLocale);
      return { handled: true, reason: 'activity-clear', removed };
    }

    await reply(bilingual(
      'Unknown /veranth subcommand. Use setup, status, disable, delete-data, feedback, feedback-stats, activity, or activity-clear.',
      '不認識的 /veranth 子指令。請用 setup、status、disable、delete-data、feedback、feedback-stats、activity 或 activity-clear。'));
    return { handled: true, reason: 'unknown-subcommand' };
  } catch (err) {
    // Store write failures land here with a plain-language message;
    // anything else stays generic. Never leak internals or tokens.
    const message = typeof err?.message === 'string' && err.message.length <= 500
      ? err.message
      : bilingual(
        'Something went wrong; nothing was changed. Try again later.',
        '發生錯誤，沒有任何設定被改動。請稍後再試。');
    await reply(message, guildLocale);
    return { handled: true, reason: 'error', error: err };
  }
}

/**
 * Parse a feedback button custom_id (bot/card.js feedbackCustomId).
 * Strict shape only: anything else is not ours and is ignored.
 * -> { label, guildId, accountId, action, riskScore } or null.
 */
export function parseFeedbackCustomId(customId) {
  const match = /^veranth:fb:v1:(confirmed-problem|confirmed-human|unsure):([1-9]\d{16,19}):([1-9]\d{16,19}):(allow|challenge|review|block|unknown):(-1|\d{1,4})$/
    .exec(String(customId ?? ''));
  if (!match) return null;
  const permille = Number(match[5]);
  return {
    label: match[1],
    guildId: match[2],
    accountId: match[3],
    action: match[4] === 'unknown' ? null : match[4],
    riskScore: permille < 0 ? null : Math.min(1, permille / 1000)
  };
}

/**
 * Handle one feedback-button component interaction (written by
 * Muse). Both modes: official buttons carry their guild in the
 * custom_id and must match the interaction's guild; self-hosted
 * additionally binds guild + admin channel via ctx. Only Manage
 * Server / Administrator members may label, replies are ephemeral,
 * and recording a label takes NO moderation action.
 * ctx: { feedbackStore, rateLimiter, locale, guildId?, channelId?,
 *        deps } — guildId/channelId set = self-hosted binding.
 */
export async function handleComponentInteraction(interaction, ctx = {}) {
  const deps = ctx.deps ?? {};
  const operatorLocale = resolveLocale(ctx.locale);
  const reply = (content, locale = operatorLocale) =>
    replyEphemeral(interaction, content, { ...deps, locale });
  if (!interaction || interaction.type !== 3) {
    return { handled: false, reason: 'not-component' };
  }
  const parsed = parseFeedbackCustomId(interaction.data?.custom_id);
  if (!parsed) return { handled: false, reason: 'not-feedback-button' };
  const guildId = String(interaction.guild_id ?? '');
  const userId = String(interaction.member?.user?.id ?? '');
  const guildLocale = ctx.guildLocale
    ? resolveLocale(ctx.guildLocale) : operatorLocale;
  if (!isSnowflake(guildId) || parsed.guildId !== guildId
    || (ctx.guildId && String(ctx.guildId) !== guildId)
    || (ctx.channelId
      && String(interaction.channel_id ?? '') !== String(ctx.channelId))) {
    await reply(bilingual(
      'This feedback button does not belong to this server/channel; nothing was recorded.',
      '這個回饋按鈕不屬於這個伺服器／頻道；沒有記錄任何標籤。'));
    return { handled: true, reason: 'guild-mismatch' };
  }
  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  if (ctx.rateLimiter
    && !ctx.rateLimiter.check(`${guildId}:${userId}`, now)) {
    await reply(bilingual(
      'Too many feedback clicks in a short time. Wait a minute and try again; nothing was recorded.',
      '回饋按鈕點太密集了。等一分鐘再試；沒有記錄任何標籤。'));
    return { handled: true, reason: 'rate-limited' };
  }
  if (!hasManagePermission(interaction.member)) {
    await reply(bilingual(
      'Only members with the Manage Server or Administrator permission can record feedback labels. Nothing was recorded, and no action was taken.',
      '只有擁有「管理伺服器」或「管理員」權限的成員能記錄回饋標籤。沒有記錄任何標籤，也沒有執行任何處置。'));
    return { handled: true, reason: 'no-permission' };
  }
  if (!isSnowflake(userId) || !ctx.feedbackStore) {
    await reply(t(guildLocale,
      'Admin feedback is off (the operator has not enabled the feedback file), so nothing was recorded. No action was taken.',
      '管理員回饋未開啟（營運者未啟用回饋檔），所以沒有記錄任何標籤。沒有執行任何處置。'),
      guildLocale);
    return { handled: true, reason: 'feedback-disabled' };
  }
  try {
    const { record, duplicate } = ctx.feedbackStore.recordLabel({
      guildId,
      accountId: parsed.accountId,
      label: parsed.label,
      reviewerId: userId,
      recommendedAction: parsed.action,
      riskScore: parsed.riskScore,
      decidedAtMs: now
    });
    await reply(t(guildLocale,
      `Recorded label "${feedbackLabel(parsed.label, guildLocale)}" for user ${parsed.accountId}` +
      `${duplicate ? ' (already recorded; unchanged)' : ''}. Record only: ` +
      'no kick, ban, timeout, allow, or role change was taken — a human decides.',
      `已記錄使用者 ${parsed.accountId} 的標籤「${feedbackLabel(parsed.label, guildLocale)}」` +
      `${duplicate ? '（原本已記錄，未變更）' : ''}。只記錄：沒有踢人、封鎖、` +
      '禁言、放行或改身分組——由人決定。'), guildLocale);
    return { handled: true, reason: 'feedback', record };
  } catch (err) {
    const message = typeof err?.message === 'string'
      && err.message.length <= 500 ? err.message
      : bilingual('Something went wrong; nothing was recorded.',
        '發生錯誤，沒有記錄任何標籤。');
    await reply(message, guildLocale);
    return { handled: true, reason: 'error', error: err };
  }
}
