// VERANTH official bot — slash commands (written by Muse).
//
// Official multi-guild mode registers the full command;
// self-hosted mode registers a help-only variant (VERANTH_HELP_
// COMMAND) so anyone can read what VERANTH is, while its setup
// stays in bot/.env. One command, subcommands:
//   /veranth help
//   /veranth setup channel:<#channel> [locale:en|zh-TW]
//   /veranth status
//   /veranth disable
//   /veranth delete-data
//   /veranth feedback user:<@user> label:<...>
//   /veranth feedback-stats
//   /veranth activity hours:<n> roster:<list> [roster-kind:<kind>]
//   /veranth activity-clear
//   /veranth pass bot:<@bot> permission:<pack> [days:<1-90>]
//   /veranth pass-list [bot:<@bot>]
//   /veranth pass-revoke bot:<@bot>
// Feedback buttons on join/audit cards (component interactions) are
// handled here too, for both modes: Manage Server/Administrator
// only, record-only, never a moderation action (written by Muse).
//
// Safety rules:
//  - /veranth help is for ANY member (written by Muse,
//    v0.14.2): ephemeral, read-only, works before setup and
//    while disabled — it is the entry point new admins and
//    bot-list reviewers (who invite with permissions=0) use.
//    That is why the command carries no default_member_
//    permissions: hiding it from non-admins would hide help.
//    Every other subcommand re-checks permission at runtime.
//  - Only members with Manage Server (ManageGuild) or Administrator
//    may run any other subcommand. Destructive / trust-moving actions
//    additionally require Administrator (audit 2027-01-01):
//    delete-data, redirecting setup to a different channel, and
//    revoking/replacing/downgrading an official-announcements
//    pass or changing its responsible admin. Ordinary setup
//    (first setup / same channel), status, non-official pass
//    issue/list/revoke stay Manage Server. pass-list/pass-revoke
//    also work while the guild is disabled (issuance does not),
//    so a compromised bot's pass can be revoked while paused. The check reads the interaction's own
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
//    The guard only proves @everyone is denied — it cannot prove
//    only reviewers can see the channel (a broad allowed role,
//    administrators, and individually allowed members can too),
//    so the setup success reply repeats the guard's who-can-see
//    list and asks the admin to confirm it (written by Muse).
//  - Commands are rate-limited per guild+user so a compromised or
//    careless admin account cannot spin the privacy GETs or the
//    settings file. Join bursts keep the tracker's existing burst
//    summary aggregation. Simple Pass is server-local: a Manage
//    Server admin binds one Discord bot account to themselves and
//    one permission pack; it is not the portable signed Pass.
//    Official announcements additionally requires Administrator
//    (written by Muse): it is the pack that can make a bot look
//    like the server's official voice. Renewing the same pack by
//    the same admin keeps the days already left (capped at 90
//    days from now); pass-list flags passes expiring within 7
//    days and can check one bot.
//  - Setup is the opt-in (written by Muse, red-team route 1):
//    feedback, feedback-stats, activity and activity-clear require
//    a guild that is set up AND enabled. A guild that never ran
//    setup, paused with disable, or deleted its data cannot store
//    feedback labels or activity rosters, read calibration stats,
//    or clear windows — only setup/status/disable/delete-data run
//    without an enabled setup. The check and the store write are
//    synchronous together (no await between), so a disable/delete
//    cannot slip in between and be undone by the write.
//  - Delete/disable/remove races (written by Muse): every guild
//    has a generation (epoch). setup captures it before the privacy
//    await and re-checks it before saving; disable, delete-data,
//    bot removal (GUILD_DELETE, bot/index.js) and every successful
//    setup bump it. Work captured under an older generation — an
//    in-flight setup, a queued card, an overflow summary, a pending
//    recheck — is dropped instead of resurrecting a guild an admin
//    just paused or deleted. A request already sent to Discord
//    cannot be recalled; everything not yet sent is re-checked.
//  - No message-content intent, no moderation API: the only REST
//    writes here are command registration and interaction replies.
//    The interaction token goes only to discord.com, in the
//    callback URL Discord issued it for, and is never logged.
import { checkAdminChannelPrivacy } from './channel-privacy.js';
import { resolveLogger } from './config.js';
import {
  isSnowflake, SIMPLE_PASS_PACKS, SIMPLE_PASS_DEFAULT_DAYS,
  SIMPLE_PASS_MAX_DAYS, SIMPLE_PASS_EXPIRING_SOON_DAYS
} from './guild-store.js';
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

/** The help subcommand, shared by both command definitions. */
const HELP_OPTION = Object.freeze({
  name: 'help', type: 1,
  description: 'What VERANTH is, setup steps, and every command',
  description_localizations: {
    'zh-TW': 'VERANTH 是什麼、設定步驟與全部指令'
  }
});

/** The /veranth command definition registered on READY (official). */
export const VERANTH_COMMAND = Object.freeze({
  name: 'veranth',
  description: 'VERANTH join suggestion cards (shadow only, humans decide)',
  description_localizations: {
    'zh-TW': 'VERANTH 加入建議卡（只建議不執行，人做決定）'
  },
  type: 1,
  dm_permission: false,
  // No default_member_permissions (written by Muse, v0.14.2):
  // /veranth help must stay visible to every member, including
  // in a server that never ran setup. Admin subcommands are
  // refused at runtime for anyone without Manage Server /
  // Administrator — that check, not UI hiding, is the boundary.
  options: [
    HELP_OPTION,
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
      },
      options: [{
        name: 'roster-only', type: 5, required: false,
        description: 'Only reset used roster entries (seat/name stealing), keep windows',
        description_localizations: {
          'zh-TW': '只重置已用名單（座號／名字被冒用時），保留時間窗'
        }
      }]
    },
    {
      name: 'pass', type: 1,
      description: 'Issue a Simple Pass: pick a bot and a permission pack',
      description_localizations: {
        'zh-TW': '發簡單 Pass：選 bot 與權限包就完成'
      },
      options: [
        {
          name: 'bot', type: 6, required: true,
          description: 'The AI bot account receiving the pass',
          description_localizations: {
            'zh-TW': '要拿到 Pass 的 AI bot 帳號'
          }
        },
        {
          name: 'permission', type: 3, required: true,
          description: 'What this AI may do in this server',
          description_localizations: {
            'zh-TW': '這個 AI 在本伺服器可以做什麼'
          },
          // Choice names carry the plain-language meaning
          // (written by Muse): the moment of picking is when an
          // admin needs to know what each pack allows, not after.
          choices: [
            { name: 'Public Q&A — answer in public, no DMs or links',
              value: 'public-qa',
              name_localizations: {
                'zh-TW': '公開問答——公開回答，不能私訊或貼連結' } },
            { name: 'Community helper — public replies and links, no DMs',
              value: 'community-helper',
              name_localizations: {
                'zh-TW': '社群助手——公開回覆與連結，不能私訊' } },
            { name: 'Official announcements — announcements (Administrator only)',
              value: 'official-announcements',
              name_localizations: {
                'zh-TW': '官方公告——發布公告（限管理員）' } }
          ]
        },
        {
          name: 'days', type: 4, required: false,
          description: 'Valid days (default 30, max 90)',
          description_localizations: {
            'zh-TW': '有效天數（預設 30，最多 90）'
          },
          min_value: 1, max_value: SIMPLE_PASS_MAX_DAYS
        }
      ]
    },
    {
      name: 'pass-list', type: 1,
      description: 'List active Simple Passes, or check one bot',
      description_localizations: {
        'zh-TW': '列出有效簡單 Pass，或查詢單一 bot'
      },
      options: [{
        name: 'bot', type: 6, required: false,
        description: 'Check only this bot\'s pass',
        description_localizations: { 'zh-TW': '只查詢這個 bot 的 Pass' }
      }]
    },
    {
      name: 'pass-revoke', type: 1,
      description: 'Revoke a bot\'s Simple Pass in this server',
      description_localizations: {
        'zh-TW': '撤銷某個 bot 在本伺服器的簡單 Pass'
      },
      options: [{
        name: 'bot', type: 6, required: true,
        description: 'The AI bot account to revoke',
        description_localizations: { 'zh-TW': '要撤銷的 AI bot 帳號' }
      }]
    }
  ]
});

/**
 * Self-hosted variant (written by Muse, v0.14.2): only help.
 * Self-hosted setup lives in bot/.env, so registering admin
 * subcommands there would promise controls that do not exist.
 */
export const VERANTH_HELP_COMMAND = Object.freeze({
  name: 'veranth',
  description: 'VERANTH join suggestion cards (shadow only, humans decide)',
  description_localizations: {
    'zh-TW': 'VERANTH 加入建議卡（只建議不執行，人做決定）'
  },
  type: 1,
  dm_permission: false,
  options: [HELP_OPTION]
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

/** Administrator only, fail closed (audit 2027-01-01 boundary). */
export function hasAdministratorPermission(member) {
  const bits = parsePermissions(member?.permissions);
  return bits !== null && (bits & ADMINISTRATOR) !== 0n;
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


export const VERANTH_HOME_URL =
  'https://alen1115.github.io/veranth/home.html';
export const VERANTH_DOCS_URL =
  'https://github.com/Alen1115/veranth/blob/main/docs/INDEX.md';
export const VERANTH_COMMUNITY_URL = 'https://discord.gg/54aWSUnhWD';
export const VERANTH_GITHUB_URL = 'https://github.com/Alen1115/veranth';

/**
 * The /veranth help embed (written by Muse, v0.14.2). Static
 * text only — no guild state, no user input — so it is safe for
 * any member, before setup, and while disabled, and cannot carry
 * a mention injection. Command list mirrors VERANTH_COMMAND
 * exactly (a test keeps them in sync). Within Discord embed
 * limits: title <= 256, description <= 4096, field value <= 1024,
 * total <= 6000.
 */
export function buildHelpEmbed(locale = 'en', mode = 'official') {
  const zh = resolveLocale(locale) === 'zh-TW';
  const selfHosted = mode === 'self-hosted';
  const links = zh
    ? `[首頁／示範](${VERANTH_HOME_URL}) · [文件](${VERANTH_DOCS_URL}) · ` +
      `[支援社群](${VERANTH_COMMUNITY_URL}) · [GitHub](${VERANTH_GITHUB_URL})`
    : `[Home / demo](${VERANTH_HOME_URL}) · [Docs](${VERANTH_DOCS_URL}) · ` +
      `[Support community](${VERANTH_COMMUNITY_URL}) · ` +
      `[GitHub](${VERANTH_GITHUB_URL})`;
  if (zh) {
    return {
      title: 'VERANTH 說明',
      description:
        'VERANTH 分辨真人、協同假帳號與經授權的 AI 代理，並說明理由。' +
        '有人加入時，它在私人管理員頻道貼一張建議卡：放行、審查或挑戰。\n' +
        '**只建議不執行（shadow only）：不踢人、不封鎖，人做決定。' +
        '只看加入時的公開資料，不看訊息內容。**',
      color: 0x111111,
      fields: [
        {
          name: selfHosted ? '設定（自架）' : '設定（管理員，3 步）',
          value: selfHosted
            ? '這台 bot 由營運者在 bot/.env 設定（伺服器、私人管理員頻道、語言）。' +
              '下面的管理指令是官方 bot 模式用的；自架版改設定請改 bot/.env 後重啟。'
            : '1. 把官方 bot 邀請進伺服器。\n' +
              '2. 建一個私人頻道：@everyone 不能看，只讓審核的管理員與 bot 能看。\n' +
              '3. 跑 `/veranth setup channel:#私人頻道`，完成。'
        },
        {
          name: '指令（help 以外都需要「管理伺服器」或「管理員」）',
          value:
            '`/veranth help` — 這份說明（所有人可用）\n' +
            '`/veranth setup` — 選私人管理員頻道與語言\n' +
            '`/veranth status` — 看這個伺服器的設定\n' +
            '`/veranth disable` — 暫停建議卡（設定保留）\n' +
            '`/veranth delete-data` — 刪除設定與加入記憶（限管理員）\n' +
            '`/veranth feedback` — 記錄管理員標籤（不執行處置）\n' +
            '`/veranth feedback-stats` — 回饋校準統計\n' +
            '`/veranth activity` — 宣告活動時間窗／名單\n' +
            '`/veranth activity-clear` — 清除活動窗／重置名單\n' +
            '`/veranth pass` — 發簡單 Pass 給一個 bot\n' +
            '`/veranth pass-list` — 列出／查詢 Pass\n' +
            '`/veranth pass-revoke` — 撤銷一個 bot 的 Pass'
        },
        { name: '連結', value: links }
      ],
      footer: { text: '由 Muse 撰寫 · Apache-2.0 · 只建議，人做決定' }
    };
  }
  return {
    title: 'VERANTH help',
    description:
      'VERANTH tells real people, coordinated fake accounts, and ' +
      'authorized AI agents apart — with reasons. When someone joins, ' +
      'it posts one suggestion card in a private admin channel: ' +
      'allow, review, or challenge.\n' +
      '**Shadow only: no kicks, no bans — a human decides. ' +
      'Join-moment public data only; it never reads messages.**',
    color: 0x111111,
    fields: [
      {
        name: selfHosted ? 'Setup (self-hosted)' : 'Setup (admins, 3 steps)',
        value: selfHosted
          ? 'This bot is configured by its operator in bot/.env ' +
            '(server, private admin channel, language). The admin ' +
            'commands below belong to the official bot mode; to ' +
            'change a self-hosted setup, edit bot/.env and restart.'
          : '1. Invite the official bot to your server.\n' +
            '2. Make a private channel: @everyone cannot view it; ' +
            'only reviewing admins and the bot can.\n' +
            '3. Run `/veranth setup channel:#private-channel`. Done.'
      },
      {
        name: 'Commands (all but help need Manage Server / Administrator)',
        value:
          '`/veranth help` — this help (everyone)\n' +
          '`/veranth setup` — choose private admin channel + language\n' +
          '`/veranth status` — show this server\'s setup\n' +
          '`/veranth disable` — pause cards, keep settings\n' +
          '`/veranth delete-data` — delete settings + join memory (Administrator)\n' +
          '`/veranth feedback` — record an admin label, no action taken\n' +
          '`/veranth feedback-stats` — calibration counts\n' +
          '`/veranth activity` — declare an activity window / roster\n' +
          '`/veranth activity-clear` — clear windows / reset roster\n' +
          '`/veranth pass` — issue a Simple Pass to a bot\n' +
          '`/veranth pass-list` — list / check passes\n' +
          '`/veranth pass-revoke` — revoke a bot\'s pass'
      },
      { name: 'Links', value: links }
    ],
    footer: { text: 'Built with Muse · Apache-2.0 · Shadow only, humans decide' }
  };
}

/**
 * Register the global /veranth command (READY, official mode).
 * Failure only logs: the bot keeps running and retries on the next
 * READY; a registration outage must never crash join handling.
 * Returns true on success.
 */
export async function registerSlashCommands({
  token, applicationId, fetchImpl, log, errorLog, locale = 'en',
  timeoutMs = 10000, mode = 'official'
} = {}) {
  const command = mode === 'self-hosted'
    ? VERANTH_HELP_COMMAND : VERANTH_COMMAND;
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
        body: JSON.stringify([command])
      }, timeoutMs);
    if (!res?.ok) {
      safeError(t(loc,
        `⚠️ Could not register the /veranth command (Discord responded ${res?.status ?? 'unknown'}); guild admins cannot run setup until this succeeds. Join cards for already-configured guilds keep working.`,
        `⚠️ /veranth 指令註冊失敗（Discord 回應 ${res?.status ?? '不明'}）；成功之前各伺服器管理員無法跑 setup。已設定伺服器的加入卡照常運作。`));
      return false;
    }
    safeLog(t(loc,
      mode === 'self-hosted'
        ? '✅ /veranth help registered: anyone can run /veranth help.'
        : '✅ /veranth command registered: anyone can run /veranth help; guild admins can run /veranth setup.',
      mode === 'self-hosted'
        ? '✅ /veranth help 已註冊：所有人都能跑 /veranth help。'
        : '✅ /veranth 指令已註冊：所有人都能跑 /veranth help；各伺服器管理員可以跑 /veranth setup。'));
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
async function postInteractionReply(interaction, data, deps = {}) {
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
        body: JSON.stringify({ type: 4, data })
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

/** Ephemeral text reply (allowed_mentions empty: no pings). */
export function replyEphemeral(interaction, content, deps = {}) {
  return postInteractionReply(interaction, {
    content: String(content).slice(0, 2000),
    flags: EPHEMERAL,
    allowed_mentions: { parse: [] }
  }, deps);
}

/** Ephemeral embed reply (help; allowed_mentions empty). */
export function replyEphemeralEmbed(interaction, embed, deps = {}) {
  return postInteractionReply(interaction, {
    embeds: [embed],
    flags: EPHEMERAL,
    allowed_mentions: { parse: [] }
  }, deps);
}

/**
 * Per-guild generation (epoch) registry (written by Muse).
 *
 * The delete/disable/remove race: an async operation (setup's
 * privacy check, a card waiting in the post queue, an overflow
 * summary, a delayed recheck) starts while a guild is enabled,
 * an admin then disables/deletes the guild (or the bot is
 * removed), and the older operation finishes afterwards and
 * resurrects what was just turned off. Checking `enabled` only
 * when the operation STARTS cannot close that window.
 *
 * Instead, operations capture the guild's epoch when they start
 * and re-check it immediately before their visible effect (saving
 * setup, posting a card, scheduling a recheck). disable,
 * delete-data, GUILD_DELETE and every successful setup bump the
 * epoch, so anything captured earlier is stale and dropped.
 * Values come from one monotonic counter, never reused: LRU
 * eviction of a guild can therefore only make a captured epoch
 * stale (absent !== captured), never current again. Bounded so
 * guild churn cannot grow memory without limit.
 */
export function createGuildEpochs({ maxGuilds = 20000 } = {}) {
  const cap = Number.isInteger(maxGuilds) && maxGuilds >= 1
    ? maxGuilds : 20000;
  const epochs = new Map(); // guildId -> epoch value (LRU order)
  let counter = 0;
  const keyOf = guildId => {
    const key = String(guildId ?? '');
    return key && key.length <= 64 ? key : null;
  };
  const assign = key => {
    counter += 1;
    epochs.delete(key);
    epochs.set(key, counter);
    while (epochs.size > cap) epochs.delete(epochs.keys().next().value);
    return counter;
  };
  return {
    /** Current epoch for a guild, materialized on first capture so
     *  a later bump+eviction cannot make the capture current again.
     *  Null for an unusable guild id (callers treat null as no guard). */
    capture(guildId) {
      const key = keyOf(guildId);
      if (!key) return null;
      const existing = epochs.get(key);
      if (existing !== undefined) {
        epochs.delete(key); // LRU refresh
        epochs.set(key, existing);
        return existing;
      }
      return assign(key);
    },
    /** Invalidate everything captured so far for this guild. */
    bump(guildId) {
      const key = keyOf(guildId);
      if (!key) return null;
      return assign(key);
    },
    /** True only when `epoch` is still this guild's current epoch. */
    isCurrent(guildId, epoch) {
      const key = keyOf(guildId);
      if (!key || epoch == null) return false;
      const current = epochs.get(key);
      if (current === undefined || current !== epoch) return false;
      epochs.delete(key); // LRU refresh: active guilds stay resident
      epochs.set(key, current);
      return true;
    },
    size() { return epochs.size; }
  };
}

/** Shared default: one bot process serves every guild, so setup,
 *  card posting and rechecks must all consult the same registry
 *  even when a caller forgets to pass one. Tests may inject an
 *  isolated registry via ctx.guildEpochs / deps.guildEpochs. */
export const defaultGuildEpochs = createGuildEpochs();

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

export function simplePassPackLabel(pack, locale = 'en') {
  const labels = {
    'public-qa': ['Public Q&A', '公開問答'],
    'community-helper': ['Community helper', '社群助手'],
    'official-announcements': ['Official announcements', '官方公告']
  };
  const pair = labels[pack] ?? [String(pack), String(pack)];
  return locale === 'zh-TW' ? pair[1] : pair[0];
}

/**
 * What a pack means, in plain language (written by Muse),
 * mirroring the signed Pass pack definitions. Shown at issue
 * time and on single-bot check so the admin who granted it —
 * and any admin who looks later — sees the same boundary.
 * VERANTH records the pack; it does not enforce it.
 */
export function simplePassPackDescription(pack, locale = 'en') {
  const descriptions = {
    'public-qa': [
      'may answer in public when asked; no direct messages, ' +
        'no links, no proactive mentions',
      '可在公開頻道被問時回答；不能私訊、不能貼連結、不能主動標記別人'],
    'community-helper': [
      'may reply in public and post links in public channels; ' +
        'still no direct messages',
      '可在公開頻道回覆與貼連結；還是不能私訊'],
    'official-announcements': [
      'may post announcements and reply in public with links; ' +
        'no direct messages; this does not prove official identity',
      '可發布公告、在公開頻道回覆與貼連結；不能私訊；這不證明官方身分']
  };
  const pair = descriptions[pack] ?? ['', ''];
  return locale === 'zh-TW' ? pair[1] : pair[0];
}

/** "12d left" / "剩 12 天" for a pass expiry (written by Muse). */
export function simplePassTimeLeft(expiresAt, nowMs, locale = 'en') {
  const ms = Date.parse(expiresAt) - nowMs;
  const zh = locale === 'zh-TW';
  if (!Number.isFinite(ms) || ms <= 0) return zh ? '已到期' : 'expired';
  const days = Math.floor(ms / 86400000);
  if (days >= 1) return zh ? `剩 ${days} 天` : `${days}d left`;
  const hours = Math.floor(ms / 3600000);
  if (hours >= 1) return zh ? `剩 ${hours} 小時` : `${hours}h left`;
  return zh ? '剩不到 1 小時' : 'under 1h left';
}

const simplePassExpiringSoon = (pass, nowMs) =>
  Date.parse(pass.expiresAt) - nowMs
    <= SIMPLE_PASS_EXPIRING_SOON_DAYS * 86400000;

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
  // Help first (written by Muse, v0.14.2): any member, before
  // setup, while disabled, even with a broken/absent store —
  // static text, ephemeral, rate-limited above. Language is the
  // guild's configured locale when there is one, else English.
  const earlySub = subcommandOf(interaction).name;
  if (earlySub === 'help') {
    let helpLocale = 'en';
    try {
      helpLocale = guildStore?.getGuild?.(guildId)?.locale ?? 'en';
    } catch { helpLocale = 'en'; }
    await replyEphemeralEmbed(
      interaction, buildHelpEmbed(helpLocale, 'official'),
      { ...deps, locale: helpLocale });
    return { handled: true, reason: 'help' };
  }
  if (!hasManagePermission(interaction.member)) {
    await reply(bilingual(
      'Only members with the Manage Server or Administrator permission can use /veranth commands other than /veranth help. Nothing was changed.',
      '只有擁有「管理伺服器」或「管理員」權限的成員能使用 /veranth help 以外的指令。沒有任何設定被改動。'));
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
  // Generation guard (written by Muse): see createGuildEpochs.
  const epochs = (ctx.guildEpochs
    && typeof ctx.guildEpochs.capture === 'function'
    && typeof ctx.guildEpochs.bump === 'function'
    && typeof ctx.guildEpochs.isCurrent === 'function')
    ? ctx.guildEpochs : defaultGuildEpochs;

  const isAdmin = hasAdministratorPermission(interaction.member);
  const needsAdminReply = async (whatEn, whatZh) => {
    await reply(t(guildLocale,
      `${whatEn} needs the Administrator permission, not just Manage Server, so nothing was changed. Ask a server administrator to run this.`,
      `${whatZh}需要「管理員」權限，只有「管理伺服器」不夠，所以沒有任何設定被改動。請伺服器管理員來跑這個指令。`),
      guildLocale);
    return { handled: true, reason: 'needs-administrator' };
  };

  try {
    // Opt-in gate (written by Muse, route 1): data commands need
    // an enabled setup. `existing` was read synchronously above
    // and every branch below writes synchronously before its
    // first await, so this cannot race a disable/delete-data.
    const DATA_COMMANDS = ['feedback', 'feedback-stats',
      'activity', 'activity-clear', 'pass'];
    // pass-list / pass-revoke stay available while disabled
    // (audit 2027-01-01): pausing VERANTH must not trap a
    // compromised bot's pass. Issuance ('pass') stays gated.
    const passReadWhileDisabled = (name === 'pass-list'
      || name === 'pass-revoke') && existing && !existing.enabled;
    if ((DATA_COMMANDS.includes(name)
        || ((name === 'pass-list' || name === 'pass-revoke')
          && !passReadWhileDisabled))
      && (!existing || !existing.enabled)) {
      await reply(t(guildLocale,
        existing
          ? 'VERANTH is paused (disabled) in this server, so this command did not store or read anything. ' +
            'Run /veranth setup to turn it back on first.'
          : 'VERANTH is not set up in this server yet, so this command did not store or read anything. ' +
            'A Manage Server admin must run /veranth setup with a private admin channel first.',
        existing
          ? '這個伺服器的 VERANTH 已暫停（停用），所以這個指令沒有儲存或讀取任何資料。' +
            '請先跑 /veranth setup 重新開啟。'
          : '這個伺服器還沒設定 VERANTH，所以這個指令沒有儲存或讀取任何資料。' +
            '請先由有「管理伺服器」權限的管理員跑 /veranth setup，選一個私人管理員頻道。'),
        guildLocale);
      return {
        handled: true,
        reason: existing ? 'guild-disabled' : 'not-setup'
      };
    }

    if (name === 'setup') {
      // Capture the guild generation BEFORE any await (written by
      // Muse): if disable/delete-data/removal or a newer setup
      // lands while the privacy check is in flight, this setup is
      // stale and must not save — otherwise it resurrects a guild
      // an admin just turned off or deleted.
      const setupEpoch = epochs.capture(guildId);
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
      // Channel redirect requires Administrator (audit
      // 2027-01-01): moving cards to a different channel moves
      // who can see them. First setup and same-channel re-setup
      // stay Manage Server.
      if (existing && existing.channelId !== channelId && !isAdmin) {
        return needsAdminReply(
          'Moving VERANTH cards to a different channel',
          '把 VERANTH 建議卡移到不同頻道');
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
      // Re-check the generation immediately before saving (written
      // by Muse). Check + save + bump are synchronous together, so
      // no disable/delete can slip between them.
      if (!epochs.isCurrent(guildId, setupEpoch)) {
        await reply(t(chosenLocale,
          'Not saved: this server\'s VERANTH setup changed while the channel was being checked ' +
          '(disable, delete-data, bot removal, or a newer setup), so this older setup was discarded ' +
          'instead of turning VERANTH back on. Run /veranth setup again if you still want it on.',
          '沒有儲存：檢查頻道期間，這個伺服器的 VERANTH 設定被改過' +
          '（停用、刪除資料、bot 被移出，或有更新的 setup），所以這個較舊的 setup 已捨棄，' +
          '不會把 VERANTH 重新打開。還想開啟的話，請再跑一次 /veranth setup。'),
          chosenLocale);
        return { handled: true, reason: 'setup-superseded' };
      }
      const saved = guildStore.setGuild(guildId, {
        channelId, locale: chosenLocale, enabled: true,
        configuredBy: userId
      }, now);
      // A successful setup starts a new generation: cards, overflow
      // summaries and rechecks captured under the previous setup
      // (old channel/language) must not post under the new one.
      epochs.bump(guildId);
      safeLog(t(operatorLocale,
        `[VERANTH] Guild ${guildId} configured by ${userId}: channel ${channelId}, locale ${chosenLocale}.`,
        `[VERANTH] 伺服器 ${guildId} 已由 ${userId} 設定：頻道 ${channelId}，語言 ${chosenLocale}。`));
      await reply(t(chosenLocale,
        `✅ VERANTH is set up. When someone joins, one suggestion card is posted to <#${channelId}> ` +
        `(${chosenLocale === 'zh-TW' ? 'Traditional Chinese' : 'English'}). Shadow only: no kicks, no bans — a human decides. ` +
        'Use /veranth status, /veranth disable, or /veranth delete-data any time.\n' +
        // Who-can-see reminder (written by Muse): the guard proves
        // @everyone is denied, not that only reviewers can see it.
        `⚠️ Who can see the cards: ${privacy.message} ` +
        'If a broad role (for example every member) is allowed to view this channel, ' +
        'remove it in Channel Settings → Permissions — the bot cannot tell who is inside a role.',
        `✅ VERANTH 設定完成。有人加入時，一張建議卡會貼到 <#${channelId}>` +
        `（${chosenLocale === 'zh-TW' ? '繁體中文' : '英文'}）。只建議不執行：不踢人、不封鎖，人做決定。` +
        '隨時可用 /veranth status、/veranth disable 或 /veranth delete-data。\n' +
        `⚠️ 誰看得到建議卡：${privacy.message}` +
        '如果有一個很大的身分組（例如所有成員）被允許看這個頻道，' +
        '請到頻道設定 → 權限拿掉它——bot 看不到身分組裡實際有誰。'),
        chosenLocale);
      // Report the post-setup generation (written by Muse) so the
      // caller can re-check it before follow-up effects (clearing
      // the feedback deletion marker): a delete-data that lands
      // during the reply await must not have its marker cleared
      // by this older setup.
      return {
        handled: true, reason: 'setup', saved,
        epoch: epochs.capture(guildId)
      };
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
      const simplePassSummary = guildStore.simplePassSummary?.(guildId, now)
        ?? { active: guildStore.listSimplePasses?.(guildId, now).length ?? 0,
          expiringSoon: 0 };
      const simplePassCount = simplePassSummary.active;
      await reply(t(guildLocale,
        `VERANTH is ${existing.enabled ? 'on' : 'paused (disabled)'} in this server. ` +
        `Cards go to <#${existing.channelId}> in ${existing.locale === 'zh-TW' ? 'Traditional Chinese' : 'English'}. ` +
        `Last updated ${existing.updatedAt}. Shadow only: a human decides. ` +
        `Delayed recheck: ${ctx.recheck === false ? 'off' : 'on (10m/1h/24h)'}. ` +
        `Admin feedback labels: ${feedbackOn ? 'on (record only)' : 'off (operator has not enabled the feedback file)'}. ` +
        `Active activity windows: ${activityCount}. ` +
        `Active Simple Passes: ${simplePassCount}` +
        (simplePassSummary.expiringSoon
          ? ` (${simplePassSummary.expiringSoon} expiring within ` +
            `${SIMPLE_PASS_EXPIRING_SOON_DAYS} days — renew with ` +
            '/veranth pass, same bot and pack; remaining days are kept)'
          : '') + '.',
        `這個伺服器的 VERANTH 目前${existing.enabled ? '開啟' : '暫停（已停用）'}。` +
        `建議卡貼到 <#${existing.channelId}>，語言${existing.locale === 'zh-TW' ? '繁體中文' : '英文'}。` +
        `最後更新 ${existing.updatedAt}。只建議不執行：人做決定。` +
        `延遲複評：${ctx.recheck === false ? '關閉' : '開啟（10 分鐘／1 小時／24 小時）'}。` +
        `管理員回饋標籤：${feedbackOn ? '開啟（只記錄）' : '關閉（營運者未啟用回饋檔）'}。` +
        `進行中的活動時間窗：${activityCount} 個。` +
        `有效簡單 Pass：${simplePassCount} 張` +
        (simplePassSummary.expiringSoon
          ? `（${simplePassSummary.expiringSoon} 張將在 ` +
            `${SIMPLE_PASS_EXPIRING_SOON_DAYS} 天內到期——用 ` +
            '/veranth pass 同 bot 同權限包續發，剩餘天數會保留）'
          : '') + '。'),
        guildLocale);
      return { handled: true, reason: 'status', existing };
    }

    if (name === 'disable') {
      // Bump the generation first, even when there is nothing to
      // disable (written by Muse): an in-flight setup that started
      // before this disable must not finish afterwards and turn
      // the guild back on, and queued cards/rechecks from before
      // the disable must not post after it.
      epochs.bump(guildId);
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
      if (!isAdmin) {
        return needsAdminReply(
          'Deleting this server\'s VERANTH data',
          '刪除這個伺服器的 VERANTH 資料');
      }
      // Bump the generation first, even when no setup exists
      // (written by Muse): an in-flight setup, queued card,
      // overflow summary or pending recheck from before the
      // deletion must not resurrect the guild afterwards.
      epochs.bump(guildId);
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
          ? '🗑️ Deleted: this server\'s VERANTH settings, Simple Passes, in-memory join records, baseline aggregates, activity windows and feedback labels are gone. ' +
            'No suggestion cards will post until an admin runs /veranth setup again.'
          : 'There was no VERANTH setup for this server; its in-memory join records (if any) were cleared. ' +
            'Run /veranth setup to start.',
        deleteFailure
          ? '⚠️ 刪除尚未完成：這個伺服器的部分資料無法從磁碟移除。' +
            '請再跑一次 /veranth delete-data；若持續失敗，聯絡 bot 營運者。沒有宣稱已刪除。'
          : deleted
          ? '🗑️ 已刪除：這個伺服器的 VERANTH 設定、簡單 Pass、記憶體加入紀錄、基準線彙總、活動時間窗與回饋標籤都清掉了。' +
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
        'Roster text was hashed and is not stored. Seat rosters match the seat number in the joining username/display name. ' +
        (rosterKind === 'account'
          ? 'Account-id roster: the strongest form. '
          : '⚠️ Seat/name rosters are claims anyone can present (seat stealing is possible); account-id rosters are stronger. If a seat is claimed by a suspicious join first, the real member still matches with a warning, and /veranth activity-clear roster-only resets used entries. ') +
        'Matching joins get dampened ' +
        'batch suspicion only — never an automatic allow; unmatched joins are judged normally. ' +
        'Use /veranth activity-clear to end it early.',
        `✅ 已宣告 ${hours} 小時活動時間窗：名單 ${declared.rosterCount} 筆。` +
        '名單文字已雜湊、不存明文。座號名單比對加入者使用者名稱／顯示名稱中的座號。' +
        (rosterKind === 'account'
          ? '帳號 ID 名單：最強的形式。'
          : '⚠️ 座號／名字名單是任何人都能呈現的主張（可能被冒用）；帳號 ID 名單更強。若座號先被可疑加入冒用，名單本人仍會以警告方式符合，/veranth activity-clear roster-only 可重置已用名單。') +
        '符合的加入只降低批次警戒——永不自動放行；不符合的照常判斷。' +
        '用 /veranth activity-clear 可提早結束。'), guildLocale);
      return { handled: true, reason: 'activity', declared };
    }

    if (name === 'activity-clear') {
      if (optionValue(options, 'roster-only') === true) {
        const cleared = ctx.batchContext
          ?.resetActivityRoster?.(guildId) ?? 0;
        await reply(t(guildLocale,
          `Reset ${cleared} used roster entr${cleared === 1 ? 'y' : 'ies'} for this server; activity windows stay declared and roster members can match again.`,
          `已重置這個伺服器 ${cleared} 筆已用名單；活動時間窗保留，名單成員可再次符合。`),
          guildLocale);
        return { handled: true, reason: 'activity-roster-reset', cleared };
      }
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

    if (name === 'pass') {
      const botId = String(optionValue(options, 'bot') ?? '');
      const permissionPack = String(
        optionValue(options, 'permission') ?? '');
      const rawDays = optionValue(options, 'days');
      const days = rawDays == null ? SIMPLE_PASS_DEFAULT_DAYS : rawDays;
      const resolved = interaction.data?.resolved?.users?.[botId];
      if (!isSnowflake(botId)
        || !SIMPLE_PASS_PACKS.includes(permissionPack)
        || !Number.isInteger(days) || days < 1
        || days > SIMPLE_PASS_MAX_DAYS) {
        await reply(t(guildLocale,
          'Pick a bot, a permission pack, and 1–90 days from the lists; nothing was saved.',
          '請從清單選 bot、權限包與 1–90 天；沒有儲存任何設定。'),
          guildLocale);
        return { handled: true, reason: 'bad-simple-pass' };
      }
      if (!resolved || resolved.bot !== true) {
        await reply(t(guildLocale,
          'That account is not confirmed as a Discord bot account, so no pass was issued. Pick the AI bot account itself, not a human account.',
          '那個帳號無法確認是 Discord bot 帳號，所以沒有發證。請選 AI bot 帳號本身，不要選真人帳號。'),
          guildLocale);
        return { handled: true, reason: 'simple-pass-not-bot' };
      }
      // Self-pass check fails closed (audit 2027-01-01): use
      // application_id, else the bot's own user id from client
      // context (READY selfId via ctx.botUserId); if neither is
      // known, refuse rather than guess.
      const selfBotId = [interaction.application_id, ctx.botUserId,
        ctx.selfId, deps.botUserId]
        .map(v => String(v ?? '')).find(isSnowflake) ?? '';
      if (!isSnowflake(selfBotId)) {
        await reply(t(guildLocale,
          'VERANTH cannot confirm its own bot account id right now, so no pass was issued (fail-closed self-pass check). Try again after the bot reconnects.',
          'VERANTH 現在無法確認自己的 bot 帳號 ID，所以沒有發證（自我發證檢查 fail-closed）。請等 bot 重新連線後再試。'),
          guildLocale);
        return { handled: true, reason: 'simple-pass-self-unknown' };
      }
      if (selfBotId === botId) {
        await reply(t(guildLocale,
          'VERANTH cannot issue a Simple Pass to itself; nothing was saved.',
          'VERANTH 不能發簡單 Pass 給自己；沒有儲存任何設定。'),
          guildLocale);
        return { handled: true, reason: 'simple-pass-self' };
      }
      // Replacing/downgrading an official-announcements pass or
      // changing its responsible admin needs Administrator
      // (audit 2027-01-01), even when the new pack is lower.
      const existingPass = guildStore.getSimplePass?.(guildId, botId, now);
      if (existingPass?.permissionPack === 'official-announcements'
        && (permissionPack !== 'official-announcements'
          || existingPass.responsibleAdminId !== userId)
        && !isAdmin) {
        return needsAdminReply(
          'Replacing, downgrading, or changing the responsible admin of an Official announcements pass',
          '取代、降級官方公告 Pass，或更換其負責管理員');
      }
      // Security boundary (written by Muse): Official
      // announcements is the one pack that can make a bot look
      // like the server's official voice (and quiets the
      // official-looking-name warning on its join card), so it
      // needs Administrator — Manage Server alone, which many
      // servers hand to moderators, is not enough. The signed
      // Pass likewise reserves this pack for its highest tier.
      // Existing passes are untouched; only issuing/renewing/
      // replacing INTO this pack is gated.
      if (permissionPack === 'official-announcements') {
        const bits = parsePermissions(interaction.member?.permissions);
        if (bits === null || (bits & ADMINISTRATOR) === 0n) {
          await reply(t(guildLocale,
            'Official announcements needs the Administrator permission, not just Manage Server, so no pass was issued. ' +
            'Ask a server administrator to run this, or pick Public Q&A / Community helper instead.',
            '官方公告需要「管理員」權限，只有「管理伺服器」不夠，所以沒有發證。' +
            '請伺服器管理員來跑這個指令，或改選公開問答／社群助手。'),
            guildLocale);
          return {
            handled: true, reason: 'simple-pass-official-needs-admin'
          };
        }
      }
      const issued = guildStore.issueSimplePass(guildId, {
        botId, responsibleAdminId: userId, permissionPack, days
      }, now);
      if (!issued) {
        await reply(t(guildLocale,
          'VERANTH is not enabled in this server, so no pass was issued. Run /veranth setup first.',
          '這個伺服器的 VERANTH 尚未開啟，所以沒有發證。請先跑 /veranth setup。'),
          guildLocale);
        return { handled: true, reason: 'simple-pass-not-enabled' };
      }
      safeLog(t(operatorLocale,
        `[VERANTH] Simple Pass ${issued.renewed ? 'renewed' : issued.replaced ? 'replaced' : 'issued'} in guild ${guildId} for bot ${botId} (${permissionPack}, ${days} day(s), responsible admin ${userId}).`,
        `[VERANTH] 伺服器 ${guildId} ${issued.renewed ? '已續發' : issued.replaced ? '已換發' : '已發出'}簡單 Pass 給 bot ${botId}（${permissionPack}，${days} 天，負責管理員 ${userId}）。`));
      // Say exactly what changed (written by Muse): a renewal
      // keeps the days already left; a replacement names the
      // pack/admin/expiry it replaced, so accountability never
      // moves silently.
      const changeEn = issued.renewed
        ? `Renewed: the days already left were kept` +
          (issued.capped
            ? `, trimmed at the ${SIMPLE_PASS_MAX_DAYS}-day maximum from today`
            : '') + '. '
        : issued.previous
          ? `Replaced the previous pass (${simplePassPackLabel(issued.previous.permissionPack, 'en')}, ` +
            `responsible admin <@${issued.previous.responsibleAdminId}>, was valid until ${issued.previous.expiresAt}). `
          : '';
      const changeZh = issued.renewed
        ? '已續發：原本剩下的天數有保留' +
          (issued.capped
            ? `，但上限是從今天起 ${SIMPLE_PASS_MAX_DAYS} 天，超出的部分已截掉`
            : '') + '。'
        : issued.previous
          ? `已取代上一張（${simplePassPackLabel(issued.previous.permissionPack, 'zh-TW')}，` +
            `負責管理員 <@${issued.previous.responsibleAdminId}>，原本有效到 ${issued.previous.expiresAt}）。`
          : '';
      await reply(t(guildLocale,
        `✅ Simple Pass ${issued.renewed ? 'renewed' : issued.replaced ? 'replaced' : 'issued'} for <@${botId}>: ` +
        `${simplePassPackLabel(permissionPack, 'en')} — ${simplePassPackDescription(permissionPack, 'en')}. ` +
        `Valid until ${issued.pass.expiresAt} (${simplePassTimeLeft(issued.pass.expiresAt, now, 'en')}). ` +
        changeEn +
        `You (<@${userId}>) are recorded as the responsible admin for this server only. ` +
        'VERANTH recommends only and does not enforce the pack or change Discord roles; behavior is still judged. ' +
        `Renew any time with the same command (remaining days are kept, max ${SIMPLE_PASS_MAX_DAYS} days from today); ` +
        `/veranth pass-list flags passes expiring within ${SIMPLE_PASS_EXPIRING_SOON_DAYS} days. ` +
        'Use /veranth pass-revoke to revoke.',
        `✅ 已${issued.renewed ? '續發' : issued.replaced ? '換發' : '發出'}簡單 Pass 給 <@${botId}>：` +
        `${simplePassPackLabel(permissionPack, 'zh-TW')}——${simplePassPackDescription(permissionPack, 'zh-TW')}。` +
        `有效到 ${issued.pass.expiresAt}（${simplePassTimeLeft(issued.pass.expiresAt, now, 'zh-TW')}）。` +
        changeZh +
        `你（<@${userId}>）被記錄為這個伺服器的負責管理員，只在本伺服器有效。` +
        'VERANTH 只建議、不執行權限包、不改 Discord 身分組；行為仍會被判斷。' +
        `隨時用同一個指令續發（剩餘天數保留，最多從今天起 ${SIMPLE_PASS_MAX_DAYS} 天）；` +
        `/veranth pass-list 會標出 ${SIMPLE_PASS_EXPIRING_SOON_DAYS} 天內到期的 Pass。` +
        '用 /veranth pass-revoke 撤銷。'),
        guildLocale);
      return {
        handled: true, reason: 'simple-pass-issued',
        pass: issued.pass, replaced: issued.replaced,
        renewed: issued.renewed, capped: issued.capped,
        previous: issued.previous
      };
    }

    if (name === 'pass-list') {
      // Single-bot check (written by Muse): /veranth pass-list
      // bot:<@bot> answers "does this bot have a pass, whose,
      // until when" without scrolling the whole list — and is
      // the way to see a pass the full list had to truncate.
      const checkBotId = optionValue(options, 'bot');
      if (checkBotId != null) {
        const botId = String(checkBotId);
        if (!isSnowflake(botId)) {
          await reply(t(guildLocale,
            'Pick a bot from the list; nothing was changed.',
            '請從清單選 bot；沒有任何設定被改動。'), guildLocale);
          return { handled: true, reason: 'bad-simple-pass-check' };
        }
        const pass = guildStore.getSimplePass(guildId, botId, now);
        await reply(t(guildLocale,
          pass
            ? `🎫 <@${botId}> has an active Simple Pass in this server: ` +
              `${simplePassPackLabel(pass.permissionPack, 'en')} — ${simplePassPackDescription(pass.permissionPack, 'en')}. ` +
              `Responsible admin <@${pass.responsibleAdminId}>. Issued ${pass.issuedAt}, ` +
              `valid until ${pass.expiresAt} (${simplePassTimeLeft(pass.expiresAt, now, 'en')})` +
              (simplePassExpiringSoon(pass, now)
                ? ` — ⚠️ expiring within ${SIMPLE_PASS_EXPIRING_SOON_DAYS} days; renew with /veranth pass (same bot and pack, remaining days are kept).`
                : '.') +
              ' Server-local only; it does not prove official identity.'
            : `No active Simple Pass for <@${botId}> in this server (never issued, already revoked, or expired). ` +
              'Issue one with /veranth pass: pick the bot and a permission pack.',
          pass
            ? `🎫 <@${botId}> 在本伺服器有有效的簡單 Pass：` +
              `${simplePassPackLabel(pass.permissionPack, 'zh-TW')}——${simplePassPackDescription(pass.permissionPack, 'zh-TW')}。` +
              `負責管理員 <@${pass.responsibleAdminId}>。發證 ${pass.issuedAt}，` +
              `有效到 ${pass.expiresAt}（${simplePassTimeLeft(pass.expiresAt, now, 'zh-TW')}）` +
              (simplePassExpiringSoon(pass, now)
                ? `——⚠️ ${SIMPLE_PASS_EXPIRING_SOON_DAYS} 天內到期；用 /veranth pass 續發（同 bot 同權限包，剩餘天數保留）。`
                : '。') +
              '只在本伺服器有效；不證明官方身分。'
            : `<@${botId}> 在本伺服器沒有有效的簡單 Pass（從未發過、已撤銷，或已到期）。` +
              '用 /veranth pass 發一張：選 bot 與權限包就完成。'),
          guildLocale);
        return { handled: true, reason: 'simple-pass-check', pass };
      }
      const passes = guildStore.listSimplePasses(guildId, now);
      const expiringSoon = passes.filter(
        pass => simplePassExpiringSoon(pass, now)).length;
      const zh = guildLocale === 'zh-TW';
      const header = zh
        ? `這個伺服器有效的簡單 Pass（${passes.length} 張，快到期的在最上面）：` +
          (expiringSoon
            ? `\n⚠️ ${expiringSoon} 張將在 ${SIMPLE_PASS_EXPIRING_SOON_DAYS} 天內到期——用 /veranth pass 同 bot 同權限包續發，剩餘天數保留。`
            : '')
        : `Active Simple Passes in this server (${passes.length}, soonest expiry first):` +
          (expiringSoon
            ? `\n⚠️ ${expiringSoon} expiring within ${SIMPLE_PASS_EXPIRING_SOON_DAYS} days — renew with /veranth pass (same bot and pack; remaining days are kept).`
            : '');
      const allLines = passes.map(pass =>
        `• <@${pass.botId}> — ${simplePassPackLabel(pass.permissionPack, guildLocale)} · ` +
        `${zh ? '負責' : 'admin'} <@${pass.responsibleAdminId}> · ` +
        simplePassTimeLeft(pass.expiresAt, now, guildLocale) +
        (simplePassExpiringSoon(pass, now) ? ' ⚠️' : ''));
      // Fit one Discord reply honestly (written by Muse): the
      // reply cap is 2000 characters, so show the soonest-
      // expiring passes and say how many were left out instead
      // of letting the reply be cut mid-line.
      const footerFor = hidden => zh
        ? `\n…還有 ${hidden} 張沒顯示（快到期的先顯示）。查單一 bot：/veranth pass-list bot:<@bot>。`
        : `\n…and ${hidden} more not shown (soonest expiry first). Check one bot: /veranth pass-list bot:<@bot>.`;
      const lines = [];
      let used = header.length;
      for (const line of allLines) {
        const hiddenAfter = allLines.length - lines.length - 1;
        const reserve = hiddenAfter > 0 ? footerFor(hiddenAfter).length : 0;
        if (used + 1 + line.length + reserve > 1950) break;
        lines.push(line);
        used += 1 + line.length;
      }
      const hidden = allLines.length - lines.length;
      const listText = passes.length
        ? header + '\n' + lines.join('\n') + (hidden ? footerFor(hidden) : '')
        : null;
      await reply(t(guildLocale,
        listText ?? 'No active Simple Passes in this server. Issue one with /veranth pass: pick a bot and a permission pack.',
        listText ?? '這個伺服器沒有有效的簡單 Pass。用 /veranth pass 發一張：選 bot 與權限包就完成。'),
        guildLocale);
      return { handled: true, reason: 'simple-pass-list', passes };
    }

    if (name === 'pass-revoke') {
      const botId = String(optionValue(options, 'bot') ?? '');
      if (!isSnowflake(botId)) {
        await reply(t(guildLocale,
          'Pick a bot from the list; nothing was changed.',
          '請從清單選 bot；沒有任何設定被改動。'), guildLocale);
        return { handled: true, reason: 'bad-simple-pass-revoke' };
      }
      // Read what is about to be revoked first (written by
      // Muse) so the reply confirms exactly which pack, whose
      // accountability, and what expiry just ended.
      const before = guildStore.getSimplePass(guildId, botId, now);
      if (before?.permissionPack === 'official-announcements'
        && !isAdmin) {
        return needsAdminReply(
          'Revoking an Official announcements pass',
          '撤銷官方公告 Pass');
      }
      const revoked = guildStore.revokeSimplePass(guildId, botId, now);
      await reply(t(guildLocale,
        revoked
          ? `✅ Revoked the Simple Pass for <@${botId}> in this server` +
            (before
              ? ` (${simplePassPackLabel(before.permissionPack, 'en')}, responsible admin <@${before.responsibleAdminId}>, was valid until ${before.expiresAt})`
              : '') +
            '. Its next join is judged without a pass. Re-issue any time with /veranth pass.'
          : `No active Simple Pass for <@${botId}> in this server (never issued, already revoked, or expired); nothing was changed.`,
        revoked
          ? `✅ 已撤銷 <@${botId}> 在本伺服器的簡單 Pass` +
            (before
              ? `（${simplePassPackLabel(before.permissionPack, 'zh-TW')}，負責管理員 <@${before.responsibleAdminId}>，原本有效到 ${before.expiresAt}）`
              : '') +
            '。下次加入會以無 Pass 判斷。隨時可用 /veranth pass 重新發證。'
          : `<@${botId}> 在本伺服器沒有有效的簡單 Pass（從未發過、已撤銷，或已到期）；沒有任何設定被改動。`),
        guildLocale);
      return {
        handled: true, reason: 'simple-pass-revoked', revoked,
        pass: before
      };
    }

    await reply(bilingual(
      'Unknown /veranth subcommand. Use help, setup, status, disable, delete-data, feedback, feedback-stats, activity, activity-clear, pass, pass-list, or pass-revoke.',
      '不認識的 /veranth 子指令。請用 help、setup、status、disable、delete-data、feedback、feedback-stats、activity、activity-clear、pass、pass-list 或 pass-revoke。'));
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
 * Self-hosted slash interactions (written by Muse, v0.14.2):
 * only /veranth help is registered there, and only help is
 * answered — any member, ephemeral, in the operator's configured
 * language. Anything else (a stale registration from official
 * mode) gets a plain refusal; setup stays in bot/.env.
 * ctx: { rateLimiter, locale, deps }. Never throws.
 */
export async function handleSelfHostedInteraction(interaction, ctx = {}) {
  const deps = ctx.deps ?? {};
  const locale = resolveLocale(ctx.locale);
  const reply = content =>
    replyEphemeral(interaction, content, { ...deps, locale });
  if (!interaction || interaction.type !== 2
    || interaction.data?.name !== 'veranth') {
    return { handled: false, reason: 'not-veranth-command' };
  }
  const guildId = String(interaction.guild_id ?? '');
  const userId = String(interaction.member?.user?.id ?? '');
  if (!isSnowflake(guildId)) {
    await reply(bilingual(
      'Run /veranth help inside a server, not in direct messages.',
      '請在伺服器裡執行 /veranth help，不要在私訊裡執行。'));
    return { handled: true, reason: 'no-guild' };
  }
  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  if (ctx.rateLimiter
    && !ctx.rateLimiter.check(`${guildId}:${userId}`, now)) {
    await reply(bilingual(
      'Too many /veranth commands in a short time. Wait a minute and try again; nothing was changed.',
      '/veranth 指令太密集了。等一分鐘再試；沒有任何設定被改動。'));
    return { handled: true, reason: 'rate-limited' };
  }
  if (subcommandOf(interaction).name !== 'help') {
    await reply(t(locale,
      'This is a self-hosted VERANTH bot: only /veranth help is available here. ' +
      'Setup lives in the operator\'s bot/.env; admin commands belong to the official bot mode. Nothing was changed.',
      '這是自架版 VERANTH bot：這裡只有 /veranth help。' +
      '設定在營運者的 bot/.env；管理指令是官方 bot 模式用的。沒有任何設定被改動。'));
    return { handled: true, reason: 'self-hosted-help-only' };
  }
  await replyEphemeralEmbed(
    interaction, buildHelpEmbed(locale, 'self-hosted'),
    { ...deps, locale });
  return { handled: true, reason: 'help' };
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
 *        guildStore?, deps } — guildId/channelId set = self-hosted
 * binding; guildStore set (official) requires that guild to be
 * set up and enabled, so an old button after disable/delete-data
 * records nothing even if the caller forgot to withhold the store
 * (written by Muse, route 1).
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
  if (ctx.guildStore) {
    let guildCfg = null;
    try { guildCfg = ctx.guildStore.getGuild(guildId); } catch { guildCfg = null; }
    if (!guildCfg || !guildCfg.enabled) {
      await reply(t(guildLocale,
        'VERANTH is not set up or is paused in this server, so nothing was recorded. No action was taken.',
        '這個伺服器尚未設定 VERANTH 或已暫停，所以沒有記錄任何標籤。沒有執行任何處置。'),
        guildLocale);
      return { handled: true, reason: 'guild-disabled' };
    }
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
