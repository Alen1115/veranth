// VERANTH Discord bot — reliability helpers (pure, unit-testable).
// Reconnect backoff, close-code classification, REST retry policy,
// join-stream dedupe/pruning, guild filtering, plain-language errors.
// No moderation anything lives here either: shadow only, always.
//
// Adversarial hardening: every numeric option is sanitized before it
// reaches a timer or a loop bound. A NaN delay handed to setTimeout
// fires immediately (reconnect storm); an Infinity retry count never
// stops; a hanging fetch piles card posts up forever. None of those
// may happen no matter what a malformed payload or caller passes in.
import { t } from './i18n.js';

const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);
const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
};

/**
 * Exponential backoff with full jitter.
 * attempt 0,1,2,... -> delay in [0, min(cap, base * 2^attempt)].
 * random is injectable for tests. Never returns a fixed 5s forever,
 * and never returns NaN/negative (which timers treat as "now").
 */
export function reconnectDelayMs(attempt, {
  baseMs = 1000, capMs = 60000, random = Math.random
} = {}) {
  const base = Math.min(60000, Math.max(1, finiteOr(Number(baseMs), 1000)));
  const cap = Math.min(300000, Math.max(base, finiteOr(Number(capMs), 60000)));
  const exp = Math.min(cap, base * 2 ** clampInt(attempt, 0, 16, 0));
  return Math.floor(exp * (0.5 + 0.5 * clampRandom(random)));
}
function clampRandom(random) {
  let r;
  try { r = typeof random === 'function' ? random() : 0.5; } catch { return 0.5; }
  return Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0.5;
}

// Discord gateway close codes that will never succeed on retry:
// 4004 auth failed, 4010 invalid shard, 4011 sharding required,
// 4012 invalid API version, 4013 invalid intents, 4014 disallowed intents.
const FATAL_CLOSE_CODES = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

/**
 * Classify a gateway close code.
 * -> { action: 'fatal'|'reconnect', resume: boolean, message: plain
 *      language in the given locale, minDelayMs?: number }
 * resume=false means the session is invalid: identify fresh next time.
 * The code is normalized first: a string '4004' is still fatal, and a
 * garbage code can never inject text into the log line.
 */
export function classifyCloseCode(rawCode, locale = 'en') {
  const code = (typeof rawCode === 'number' || typeof rawCode === 'string')
    && String(rawCode).trim() !== '' && Number.isInteger(Number(rawCode))
    ? Number(rawCode) : null;
  if (code === 4004) {
    return { action: 'fatal', resume: false,
      message: t(locale,
        'Wrong token — the bot has stopped (no member is affected): the bot token is incorrect '
        + 'or was reset. Go back to SETUP.md step 2, copy the token again, paste the whole '
        + 'string with no extra spaces, then restart.',
        '鑰匙錯誤，bot 已停下（不會影響任何成員）：bot token 不對或已被重置。回 SETUP.md 第 2 步重新複製鑰匙，整串貼上、不要多空格，再重啟。') };
  }
  if (code === 4014) {
    return { action: 'fatal', resume: false,
      message: t(locale,
        'The "see members joining" switch is off — the bot has stopped (no member is '
        + 'affected): go back to SETUP.md step 3, turn on SERVER MEMBERS INTENT, save, then '
        + 'restart the bot.',
        '沒開「看成員加入」開關，bot 已停下（不會影響任何成員）：回 SETUP.md 第 3 步打開 SERVER MEMBERS INTENT 並存檔，再重啟 bot。') };
  }
  if (code === 4013) {
    return { action: 'fatal', resume: false,
      message: t(locale,
        'The permission switches the bot requested are not valid (4013). This is a program '
        + 'bug, not your settings; please open a GitHub issue reporting this line (do not '
        + 'paste your token).',
        'bot 要求的權限開關不合法（4013）。這是程式問題，不是你的設定；請到 GitHub 開 issue 回報這行（不要貼鑰匙）。') };
  }
  if (FATAL_CLOSE_CODES.has(code)) {
    return { action: 'fatal', resume: false,
      message: t(locale,
        `Discord refused the connection (code ${code}); reconnecting will not succeed either. `
        + 'Please open a GitHub issue reporting this line (do not paste your token).',
        `Discord 拒絕連線（代碼 ${code}），重連也不會成功。請到 GitHub 開 issue 回報這行（不要貼鑰匙）。`) };
  }
  if (code === 4007) { // invalid sequence: session cannot resume
    return { action: 'reconnect', resume: false,
      message: t(locale, 'Connection sequence expired; logging in again…',
        '連線序號失效，重新登入連線…') };
  }
  if (code === 4009) { // session timed out: the session is gone, resume loops forever
    return { action: 'reconnect', resume: false,
      message: t(locale, 'Session expired; logging in again…',
        '連線階段已過期，重新登入連線…') };
  }
  if (code === 4008) { // rate limited: reconnecting at normal backoff re-trips the limit
    return { action: 'reconnect', resume: true, minDelayMs: 5000,
      message: t(locale, 'Connected too fast and was rate-limited by Discord; backing off, then reconnecting…',
        '連太快被 Discord 限速，退避後重連…') };
  }
  return { action: 'reconnect', resume: true,
    message: t(locale,
      `Connection dropped (code ${code ?? 'unknown'}); reconnecting automatically…`,
      `連線中斷（代碼 ${code ?? '不明'}），自動重連中…`) };
}

/** HTTP statuses worth retrying for posting a card: 429 + 5xx. */
export function isRetryableStatus(status) {
  const n = Number(status);
  return n === 429 || (n >= 500 && n <= 599);
}

/**
 * How long to wait before a REST retry. Honors Discord's retry_after
 * (JSON body, seconds) and the Retry-After header (seconds or an
 * HTTP date); otherwise backoff. Capped so a hostile/buggy value
 * cannot park the bot forever, floored so retry_after=0 cannot spin.
 */
export function retryAfterMs({ status, bodyRetryAfterSec, headerRetryAfter, attempt = 0, random } = {}) {
  const cap = 30000;
  const floor = 250;
  if (Number.isFinite(bodyRetryAfterSec) && bodyRetryAfterSec >= 0) {
    return Math.min(cap, Math.max(floor, Math.ceil(bodyRetryAfterSec * 1000)));
  }
  if (headerRetryAfter != null && String(headerRetryAfter).trim() !== '') {
    const headerSec = Number(headerRetryAfter);
    if (Number.isFinite(headerSec) && headerSec >= 0) {
      return Math.min(cap, Math.max(floor, Math.ceil(headerSec * 1000)));
    }
    const headerDateMs = Date.parse(String(headerRetryAfter));
    if (Number.isFinite(headerDateMs)) {
      return Math.min(cap, Math.max(floor, headerDateMs - Date.now()));
    }
  }
  return Math.max(floor, reconnectDelayMs(attempt, { baseMs: 500, capMs: 8000, random }));
}

/** Plain-language explanation for a failed card post. */
export function httpErrorZh(status, locale = 'en') {
  const n = Number(status);
  if (n === 400) return t(locale,
    'Discord rejected the card format (400): this is a program bug; please open a GitHub '
    + 'issue reporting this line (do not paste your token).',
    '卡片格式被 Discord 拒絕（400）：這是程式問題，請到 GitHub 開 issue 回報這行（不要貼鑰匙）。');
  if (n === 401) return t(locale,
    'Wrong token (401): go back to SETUP.md step 2 and copy the bot token again.',
    '鑰匙錯誤（401）：回 SETUP.md 第 2 步重新複製 bot token。');
  if (n === 403) return t(locale,
    'The bot does not have full posting permission in the admin channel (403): it needs '
    + '"View Channel + Send Messages + Embed Links" — Embed Links is the one most often '
    + 'missing on private channels. Fix it and the next card will post; no restart needed.',
    'bot 在管理員頻道沒有完整的發訊息權限（403）：它需要「看頻道＋發訊息＋嵌入連結（Embed Links）」三個，私人頻道最容易漏掉嵌入連結。補好後下一張卡就會貼出來，不用重啟。');
  if (n === 404) return t(locale,
    'Admin channel not found (404): the channel ID may be wrong, or the channel was '
    + 'deleted. Go back to SETUP.md step 5 and copy the channel ID again.',
    '找不到管理員頻道（404）：頻道 ID 可能填錯，或頻道已被刪除。回 SETUP.md 第 5 步重新複製頻道 ID。');
  if (n === 429) return t(locale,
    'Posted too fast and was rate-limited by Discord (429); it waited and retried '
    + 'automatically. You do not need to do anything.',
    '貼太快被 Discord 限速（429），已自動等一下重試，你不用做事。');
  if (n >= 500) return t(locale,
    `Discord's servers had a temporary error (${n}); it retried automatically. This is not `
    + 'your settings; you do not need to do anything.',
    `Discord 伺服器暫時出錯（${n}），已自動重試；這不是你的設定問題，你不用做事。`);
  return t(locale,
    `Failed to post the card (HTTP ${Number.isFinite(n) ? n : 'unknown'}).`,
    `貼卡片失敗（HTTP ${Number.isFinite(n) ? n : '不明'}）。`);
}

/** Locale-neutral name for httpErrorZh (same function). */
export const httpError = httpErrorZh;

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Race a promise against a deadline; the loser can never reject unhandled. */
function withDeadline(promise, ms, onTimeout) {
  let timer = null;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  const guarded = Promise.resolve(promise);
  guarded.catch(() => {}); // if the deadline wins, a late rejection is not ours
  return Promise.race([guarded, deadline]).finally(() => clearTimeout(timer));
}

/**
 * POST JSON with bounded retries on 429/5xx/network errors.
 * Never retries 401/403/404 (retrying cannot fix config).
 * Every attempt has a hard timeout (AbortSignal + deadline race), so
 * a hanging connection or a hanging response body cannot pile card
 * posts up forever. Retry count and timeout are clamped no matter
 * what the caller passes. Returns { ok, status, attempts, message }
 * — never throws for HTTP failures, so a failed card cannot crash
 * the join handler.
 */
export async function postJsonWithRetry({
  fetchImpl = globalThis.fetch, url, token, body,
  maxRetries = 3, sleep = defaultSleep, random = Math.random, timeoutMs = 10000,
  locale = 'en'
} = {}) {
  const retries = clampInt(maxRetries, 0, 5, 3);
  const timeout = clampInt(timeoutMs, 50, 30000, 10000);
  const sleepImpl = typeof sleep === 'function' ? sleep : defaultSleep;
  if (typeof fetchImpl !== 'function' || typeof url !== 'string' || !url) {
    return { ok: false, status: null, attempts: 0, message: t(locale,
      'Failed to post the card: the connection settings are incomplete.',
      '貼卡片失敗：連線設定不完整。') };
  }
  if (typeof token !== 'string' || !token || /[\s\u0000-\u001f\u007f]/.test(token)) {
    return { ok: false, status: null, attempts: 0, message: t(locale,
      'Token format is wrong — check DISCORD_BOT_TOKEN in bot/.env locally, or in your '
      + 'cloud platform environment variables.',
      '鑰匙格式不對：回 bot/.env（本機）或雲端平台的環境變數檢查 DISCORD_BOT_TOKEN。(EN: token format is wrong — check DISCORD_BOT_TOKEN in bot/.env locally, or in your cloud platform environment variables.)') };
  }
  let serialized;
  try {
    serialized = JSON.stringify(body);
  } catch {
    return { ok: false, status: null, attempts: 0, message: t(locale,
      'The card content could not be serialized; this is a program bug. Please open a '
      + 'GitHub issue reporting this line (do not paste your token).',
      '卡片內容無法序列化，這是程式問題，請到 GitHub 開 issue 回報這行（不要貼鑰匙）。') };
  }
  let lastStatus = null;
  let lastRetryAfterMs = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let failureMessage = null;
    try {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const fetchPromise = fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
        body: serialized,
        ...(controller ? { signal: controller.signal } : {})
      });
      const res = await withDeadline(fetchPromise, timeout, () => {
        try { controller?.abort(); } catch { /* already settled */ }
        return new Error(`timeout after ${timeout}ms`);
      });
      const status = Number(res?.status);
      lastStatus = Number.isFinite(status) ? status : null;
      const ok = Number.isFinite(status) ? status >= 200 && status < 300 : res?.ok === true;
      if (ok) return { ok: true, status: lastStatus, attempts: attempt + 1, message: '' };
      if (!isRetryableStatus(status) || attempt === retries) {
        // Surface Discord's 429 wait so the caller can cool down
        // instead of immediately firing the next card (v0.7.6).
        let retryAfterMs = null;
        if (status === 429) {
          try {
            const data = await withDeadline(
              res.clone?.().json?.() ?? res.json?.(),
              Math.min(timeout, 2000),
              () => new Error('body read timeout'));
            if (Number.isFinite(data?.retry_after)) {
              retryAfterMs = Math.min(30000, Math.max(250, Math.ceil(data.retry_after * 1000)));
            }
          } catch { /* header/backoff below */ }
          if (retryAfterMs === null) {
            try {
              const header = res.headers?.get?.('retry-after');
              if (header != null && String(header).trim() !== '') {
                const headerSec = Number(header);
                retryAfterMs = Number.isFinite(headerSec) && headerSec >= 0
                  ? Math.min(30000, Math.max(250, Math.ceil(headerSec * 1000)))
                  : null;
              }
            } catch { /* ignore */ }
          }
          retryAfterMs ??= 5000;
          lastRetryAfterMs = retryAfterMs;
        }
        return {
          ok: false, status: lastStatus, attempts: attempt + 1,
          message: httpErrorZh(status, locale),
          ...(retryAfterMs !== null ? { retryAfterMs } : {})
        };
      }
      let bodyRetryAfterSec = null;
      try {
        const readBody = res.clone?.().json?.() ?? res.json?.();
        const data = await withDeadline(readBody, Math.min(timeout, 2000),
          () => new Error('body read timeout'));
        if (Number.isFinite(data?.retry_after)) bodyRetryAfterSec = data.retry_after;
      } catch { /* body may not be JSON / may hang; header/backoff still applies */ }
      let headerRetryAfter = null;
      try { headerRetryAfter = res.headers?.get?.('retry-after'); } catch { /* ignore */ }
      const waitMs = retryAfterMs({ status, bodyRetryAfterSec, headerRetryAfter, attempt, random });
      if (!(await sleepSafely(sleepImpl, waitMs))) {
        return { ok: false, status: lastStatus, attempts: attempt + 1, message: httpErrorZh(status, locale) };
      }
    } catch (err) {
      // Network-level failure (DNS, reset, offline, timeout): retry with backoff.
      // Plain words only: raw fetch errors are English internals that
      // scare admins and can echo URLs. The card is advice, so a lost
      // card never harms a member; the next join posts again.
      failureMessage = t(locale,
        'Cannot reach Discord over the network, so this suggestion card was not posted (no '
        + 'member is affected). Check your network; the bot will post again on the next join.',
        '網路連不上 Discord，這張建議卡沒貼出來（不影響任何成員）。檢查網路；下次有人加入時 bot 會再貼卡。');
      if (attempt === retries) {
        return { ok: false, status: lastStatus, attempts: attempt + 1, message: failureMessage };
      }
      const waitMs = retryAfterMs({ status: 0, attempt, random });
      if (!(await sleepSafely(sleepImpl, waitMs))) {
        return { ok: false, status: lastStatus, attempts: attempt + 1, message: failureMessage };
      }
    }
  }
  return { ok: false, status: lastStatus, attempts: retries + 1, message: httpErrorZh(lastStatus ?? 0, locale) };
}

/** Sleep that reports failure instead of throwing into the retry loop. */
async function sleepSafely(sleepImpl, ms) {
  try {
    await sleepImpl(Math.max(0, finiteOr(Number(ms), 0)));
    return true;
  } catch {
    return false;
  }
}

export const MAX_RECENT_JOINS = 300;      // per guild, hard memory cap
export const MAX_TRACKED_GUILDS = 200;    // guild map cap, oldest evicted
export const JOIN_WINDOW_MS = 30 * 60 * 1000;
export const DEDUPE_WINDOW_MS = 60 * 1000;
// Entries dated slightly in the future are clock skew; entries dated
// far in the future are bogus and would otherwise never prune.
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

/**
 * Prune a join list in place: drop malformed entries, entries older
 * than the window, and far-future entries, wherever they sit in the
 * list (clock drift makes the list unsorted; a front-only scan would
 * strand stale entries behind a future-dated head forever). Then cap
 * the length (oldest first). Malformed options fall back to the
 * defaults instead of silently uncapping memory.
 */
export function pruneJoins(joins, nowMs, {
  windowMs = JOIN_WINDOW_MS, maxEntries = MAX_RECENT_JOINS
} = {}) {
  if (!Array.isArray(joins)) return joins;
  const now = finiteOr(Number(nowMs), Date.now());
  const window = clampInt(windowMs, 0, 30 * 86400000, JOIN_WINDOW_MS);
  const cap = clampInt(maxEntries, 0, 10000, MAX_RECENT_JOINS);
  const kept = joins.filter(entry =>
    entry && Number.isFinite(entry.joinedAtMs)
    && now - entry.joinedAtMs <= window
    && entry.joinedAtMs - now <= MAX_FUTURE_SKEW_MS);
  const trimmed = kept.length > cap ? kept.slice(kept.length - cap) : kept;
  joins.splice(0, joins.length, ...trimmed);
  return joins;
}

// Real Discord user snowflakes are 17-20 digits. Anything shorter is
// not a real account (and would decode to a fake "ancient" account);
// anything longer is a malformed/hostile payload, not an id.
const USER_ID_RE = /^\d{17,20}$/;

/**
 * Decide whether a GUILD_MEMBER_ADD payload should be handled.
 * Filters: malformed payload, wrong guild (when configured), the bot
 * itself joining. Other bots are still assessed (card notes the flag);
 * a Discord bot flag is never treated as VERANTH authorization.
 */
export function shouldHandleMember(member, { guildId = null, selfId = null } = {}) {
  const userId = member?.user?.id;
  if (typeof userId !== 'string' && typeof userId !== 'number' && typeof userId !== 'bigint') {
    return { ok: false, reason: 'malformed' };
  }
  if (!USER_ID_RE.test(String(userId))) {
    return { ok: false, reason: 'malformed' };
  }
  if (guildId && String(member.guild_id ?? '') !== String(guildId)) {
    return { ok: false, reason: 'other-guild' };
  }
  if (selfId && String(userId) === String(selfId)) {
    return { ok: false, reason: 'self' };
  }
  return { ok: true, reason: '' };
}
