// Load config from environment, falling back to bot/.env (local only).
// The token is a key: never commit it, never share it, never upload it.
// Validation errors are plain-language and say exactly which line to fix.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SNOWFLAKE_RE = /^[1-9]\d{16,19}$/; // Discord ids are 17-20 digit snowflakes, no leading zero
// Real bot tokens are three base64url-ish parts. Anything outside this
// charset (control chars, zero-width paste junk, CJK) is a bad paste,
// and an absurd length is not a token at all.
const TOKEN_RE = /^[A-Za-z0-9._-]+$/;
const MAX_TOKEN_LENGTH = 256;
const MAX_ENV_FILE_BYTES = 64 * 1024;

function cleanValue(raw) {
  if (raw == null) return '';
  let v = String(raw).replace(/^\uFEFF/, '').trim();
  if (v.length >= 2
    && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    v = v.slice(1, -1).trim();
  }
  return v;
}

/** Parse .env text into a plain object. Handles BOM, CRLF, `export X=`,
 *  quotes (including a trailing ` # comment` after the closing quote),
 *  and trailing ` # comment` on unquoted values. */
export function parseEnvText(text) {
  const values = {};
  const bounded = String(text ?? '').slice(0, MAX_ENV_FILE_BYTES * 4);
  for (const line of bounded.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let raw = m[2].trim();
    if (raw.startsWith('"') || raw.startsWith("'")) {
      const closing = raw.indexOf(raw[0], 1);
      if (closing > 0) raw = raw.slice(0, closing + 1); // drop trailing comment/junk
    } else {
      raw = raw.replace(/\s+#.*$/, '').trim();
    }
    values[m[1]] = cleanValue(raw);
  }
  return values;
}

function checkToken(token) {
  if (!token || token.includes('貼上') || token.includes('在這裡')) {
    throw new Error('還沒填鑰匙：照 bot/SETUP.md 第 2、6 步，把 DISCORD_BOT_TOKEN 填進 bot/.env');
  }
  if (/\s/.test(token)) {
    throw new Error('鑰匙中間有空格或換行，應該是複製時多貼了東西：回 bot/.env 把 DISCORD_BOT_TOKEN 整串重新貼一次，不要有空格。');
  }
  if (token.length < 40) {
    throw new Error('鑰匙看起來太短，可能沒複製完整：回 Developer Portal 重新複製整串 token 貼進 bot/.env。');
  }
  if (token.length > MAX_TOKEN_LENGTH || !TOKEN_RE.test(token)) {
    throw new Error('鑰匙格式不對（太長或混進奇怪的字元），應該是複製時多貼了東西：回 Developer Portal 重新複製整串 token 貼進 bot/.env。');
  }
  return token;
}

function checkGuildId(guildId) {
  if (!guildId || guildId.includes('貼上') || guildId.includes('在這裡')) {
    throw new Error('還沒填伺服器 ID（必填）：照 bot/SETUP.md 第 5、6 步，對伺服器名稱按右鍵「複製伺服器 ID」，把 VERANTH_GUILD_ID 填進 bot/.env。bot 只看這個伺服器，不填不能啟動。');
  }
  if (!SNOWFLAKE_RE.test(guildId)) {
    throw new Error('伺服器 ID 格式不對：它應該是一串 17～20 位數字（必填，不能留空）。對伺服器名稱按右鍵「複製伺服器 ID」再貼進 bot/.env。');
  }
  return guildId;
}

function checkChannelId(channelId) {
  if (!channelId || channelId.includes('貼上') || channelId.includes('在這裡')) {
    throw new Error('還沒填管理員頻道 ID：照 bot/SETUP.md 第 5、6 步填 VERANTH_ADMIN_CHANNEL_ID');
  }
  if (!SNOWFLAKE_RE.test(channelId)) {
    throw new Error('管理員頻道 ID 格式不對：它應該是一串 17～20 位數字（不是頻道名稱、也不是連結）。在頻道上按右鍵「複製頻道 ID」再貼進 bot/.env。');
  }
  return channelId;
}

/**
 * Validate raw config values -> { token, channelId, guildId }.
 * Pure and exported for tests. Throws plain-language errors.
 * The token itself is never echoed back in any message.
 */
export function validateConfig(values = {}) {
  const safe = (values && typeof values === 'object') ? values : {};
  const token = checkToken(cleanValue(safe.DISCORD_BOT_TOKEN));
  const channelId = checkChannelId(cleanValue(safe.VERANTH_ADMIN_CHANNEL_ID));
  const guildId = checkGuildId(cleanValue(safe.VERANTH_GUILD_ID));
  return { token, channelId, guildId };
}

/**
 * Validate an already-shaped bot config { token, channelId, guildId }
 * (createBot / postToAdminChannel entry points). The channel id is
 * checked strictly because it goes into a REST URL path: anything
 * else (e.g. '../../users/@me/channels') must never reach fetch.
 * guildId is required too: the bot is bound to exactly one guild, so
 * other guilds' joins are ignored and the admin channel must belong
 * to that guild (see channel-privacy.js). It goes into REST URL
 * paths, so it is checked just as strictly as the channel id.
 */
export function validateBotConfig(config = {}) {
  const safe = (config && typeof config === 'object') ? config : {};
  const token = checkToken(cleanValue(safe.token));
  const channelId = checkChannelId(cleanValue(safe.channelId));
  const guildId = checkGuildId(cleanValue(safe.guildId));
  return { token, channelId, guildId };
}

/**
 * Load config: non-empty environment variables win, bot/.env fills gaps.
 * envPath is injectable for tests (so tests never read a real .env).
 */
export function loadConfig(env = process.env, envPath = null) {
  const path = envPath ?? join(dirname(fileURLToPath(import.meta.url)), '.env');
  let fileValues = {};
  if (existsSync(path)) {
    let size = 0;
    try {
      const stat = statSync(path);
      if (!stat.isFile()) {
        throw new Error('bot/.env 不是一個檔案：照 bot/SETUP.md 第 6 步建立 bot/.env 檔案再填三行設定。');
      }
      size = stat.size;
    } catch (err) {
      if (err.message.includes('bot/.env')) throw err;
      size = 0;
    }
    if (size > MAX_ENV_FILE_BYTES) {
      throw new Error('bot/.env 檔案太長了，不像設定檔：它應該只有三行。檢查是不是貼錯檔案，照 bot/SETUP.md 第 6 步重填。');
    }
    fileValues = parseEnvText(readFileSync(path, 'utf8'));
  }
  const merged = { ...fileValues };
  for (const key of ['DISCORD_BOT_TOKEN', 'VERANTH_ADMIN_CHANNEL_ID', 'VERANTH_GUILD_ID']) {
    if (cleanValue(env?.[key])) merged[key] = env[key]; // empty env = unset
  }
  return validateConfig(merged);
}
