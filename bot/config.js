// Load config from environment, falling back to bot/.env (local only).
// The token is a key: never commit it, never share it, never upload it.
// Validation errors are plain-language and say exactly which line to fix.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeLocale, DEFAULT_LOCALE } from './i18n.js';

/** Directory containing bot/.env and the bot code. Relative Pass
 *  registry paths are resolved against this directory (or the actual
 *  .env file's directory when loadConfig is given one) — never
 *  against whatever folder the operator happened to launch from, so
 *  the bot and bot/pass-cli.js always mean the same file. */
export const BOT_DIR = dirname(fileURLToPath(import.meta.url));

/** Resolve a Pass registry path: absolute stays, relative is taken
 *  from baseDir (the bot/.env directory; BOT_DIR by default). */
export function resolvePassRegistryPath(file, baseDir = BOT_DIR) {
  if (!file) return null;
  const text = String(file);
  return isAbsolute(text) ? text : resolve(baseDir || BOT_DIR, text);
}

/** Memory and registry relative paths share ONE base: the directory
 *  holding bot/.env (BOT_DIR for cloud env vars / shaped config).
 *  Neither is ever resolved from the launch folder. */
export const resolveMemoryFilePath = resolvePassRegistryPath;

/** Resolve a logger setting exactly (audit round 3, written by
 *  Muse): undefined = default console, null/false = silence, a
 *  function = that function. The default logger must never bypass a
 *  custom setting — join logs carry member names, so routing them to
 *  console when the operator configured another sink (or silence)
 *  is a privacy bug, not a cosmetic one. Shared by bot/index.js and
 *  bot/memory.js so the rule cannot drift between layers. */
export function resolveLogger(value, fallback) {
  if (value === null || value === false) return () => {};
  const fn = typeof value === 'function' ? value : fallback;
  return (...args) => {
    try { fn(...args); } catch { /* logging must never break the bot */ }
  };
}

/** Every environment variable the bot understands. An unknown
 *  VERANTH_* name is almost certainly a typo (e.g.
 *  VERANTH_PASS_REGISTY) that would otherwise silently leave the
 *  feature it meant to enable switched off, so it is a loud startup
 *  error, never a silent ignore. */
export const KNOWN_ENV_KEYS = Object.freeze([
  'DISCORD_BOT_TOKEN', 'VERANTH_ADMIN_CHANNEL_ID', 'VERANTH_GUILD_ID',
  'VERANTH_MEMORY_FILE', 'VERANTH_MEMORY_DAYS',
  'VERANTH_MEMORY_MAX_ENTRIES', 'VERANTH_PASS_REGISTRY',
  'VERANTH_PASS_PRESET', 'VERANTH_LOCALE',
  'VERANTH_MODE', 'VERANTH_GUILD_STORE_FILE',
  // S-tier (written by Muse): delayed recheck switch plus opt-in
  // storage files. Every new file is OFF unless its path is set;
  // baseline/activity/feedback otherwise live in RAM or stay off.
  'VERANTH_RECHECK', 'VERANTH_BASELINE_FILE', 'VERANTH_FEEDBACK_FILE',
  'VERANTH_FEEDBACK_AUDIT_RATE', 'VERANTH_ACTIVITY_FILE'
]);
const KNOWN_SHAPED_KEYS = new Set([
  'token', 'channelId', 'guildId', 'memoryFile', 'memoryDays',
  'memoryMaxEntries', 'passRegistryFile', 'passPreset', 'locale',
  'mode', 'guildStoreFile',
  'recheck', 'baselineFile', 'feedbackFile', 'feedbackAuditRate',
  'activityFile'
]);

/** Bot modes (official multi-guild mode, written by Muse):
 *  'self-hosted' (default) binds one guild + one admin channel from
 *  config, exactly as before. 'official' serves many guilds: each
 *  guild admin runs /veranth setup and the per-guild settings live
 *  in VERANTH_GUILD_STORE_FILE (bot/guild-store.js). The two modes
 *  never mix: single-guild settings, the Pass registry, and the
 *  memory file are refused loudly in official mode (Simple Pass
 *  lives in the guild store; the signed registry is self-hosted),
 *  refused in self-hosted mode, so a leftover line can never
 *  silently change what the bot does. */
export const BOT_MODES = Object.freeze(['self-hosted', 'official']);
export const DEFAULT_BOT_MODE = 'self-hosted';
// Words people write meaning "off"/"on". For a file-path setting they
// are NOT paths and NOT a disable spelling: empty is the only off, a
// real path is the only on. Anything else fails loudly at startup
// instead of silently disabling (or creating a file named "off").
const TOGGLE_WORDS = new Set([
  'off', 'on', 'true', 'false', 'yes', 'no', 'none', 'disabled',
  'disable', 'enabled', 'enable', '0', '1'
]);
function checkNotToggleWord(value, name, example) {
  if (TOGGLE_WORDS.has(value.toLowerCase())) {
    throw new Error(`${name} 不能填「${value}」：它是一個檔案路徑（例如 ${example}），想關閉就整行刪掉或留空（預設關閉），沒有 off/on 這種寫法。(EN: ${name} is a file path like ${example}, not an on/off switch — leave it empty to keep it off.)`);
  }
}
function checkUnknownEnvKeys(values) {
  const unknown = Object.keys(values).filter(key =>
    key.startsWith('VERANTH_') && !KNOWN_ENV_KEYS.includes(key));
  if (unknown.length) {
    throw new Error(`不認識的設定 ${unknown.join('、')}：可能是拼錯了，拼錯的設定會被當成沒設定、功能默默關閉，所以 bot 拒絕啟動。正確名稱只有 ${KNOWN_ENV_KEYS.filter(k => k.startsWith('VERANTH_')).join('、')}，請改好或刪掉那行。(EN: unknown setting ${unknown.join(', ')} — probably a typo; a misspelled setting would silently stay off, so the bot refuses to start. Fix or remove that line.)`);
  }
}

const SNOWFLAKE_RE = /^[1-9]\d{16,19}$/; // Discord ids are 17-20 digit snowflakes, no leading zero
// Real bot tokens are three base64url-ish parts. Anything outside this
// charset (control chars, zero-width paste junk, CJK) is a bad paste,
// and an absurd length is not a token at all.
const TOKEN_RE = /^[A-Za-z0-9._-]+$/;
const MAX_TOKEN_LENGTH = 256;
const MAX_ENV_FILE_BYTES = 64 * 1024;
// Optional join memory file (bot/memory.js): OFF unless the operator
// sets VERANTH_MEMORY_FILE. Retention/cap only matter when it is on.
export const DEFAULT_MEMORY_DAYS = 7;
export const DEFAULT_MEMORY_MAX_ENTRIES = 1000;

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
 *  and trailing ` # comment` on unquoted values. A duplicated key is
 *  a loud error, never "the later line silently wins" (red-team Low,
 *  written by Muse): an operator who pastes a fresh token under the
 *  old line — or edits the first copy while a second copy below
 *  overrides it — must be told, not left debugging why the bot uses
 *  the other value. The error names the key and both line numbers,
 *  never the values (one of them may be the token). Commented-out
 *  lines do not count, so the .env.example optional lines are safe
 *  to keep next to a live setting. */
export function parseEnvText(text) {
  const values = {};
  const firstLineOf = new Map();
  const bounded = String(text ?? '').slice(0, MAX_ENV_FILE_BYTES * 4);
  const lines = bounded.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    if (firstLineOf.has(m[1])) {
      throw new Error(`bot/.env 裡 ${m[1]} 出現兩次（第 ${firstLineOf.get(m[1])} 行和第 ${i + 1} 行）：bot 不會默默用後面那行，所以拒絕啟動。請刪掉其中一行、只留正確的那行，再重新啟動。(EN: ${m[1]} appears twice in bot/.env (lines ${firstLineOf.get(m[1])} and ${i + 1}) — the bot will not silently use the later line, so it refuses to start. Delete one of the two lines, keep the correct one, and restart.)`);
    }
    firstLineOf.set(m[1], i + 1);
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

// Placeholder text shipped in the examples (Chinese or English) counts as
// "not filled in yet", not as a malformed value: e.g. the English
// paste-the-token-from-step-2 / paste-the-channel-ID-from-step-5 lines.
function isPlaceholder(value) {
  return !value
    || value.includes('貼上') || value.includes('在這裡')
    || /paste/i.test(value) || /placeholder/i.test(value);
}

// Where a setting lives, local vs cloud. Error messages name both so cloud
// users are not sent to edit a bot/.env that does not exist there, and each
// message carries an English sentence for English-speaking operators.
const WHERE = 'bot/.env（本機）或雲端平台的環境變數';

function checkToken(token) {
  if (isPlaceholder(token)) {
    throw new Error(`還沒填鑰匙：照 bot/SETUP.md 第 2、6 步，把 DISCORD_BOT_TOKEN 填進 ${WHERE}。(EN: DISCORD_BOT_TOKEN is not filled in yet — set it in bot/.env locally, or in your cloud platform's environment variables.)`);
  }
  if (/\s/.test(token)) {
    throw new Error(`鑰匙中間有空格或換行，應該是複製時多貼了東西：回 ${WHERE} 把 DISCORD_BOT_TOKEN 整串重新貼一次，不要有空格。(EN: the token contains spaces or line breaks — paste the whole token again with no spaces.)`);
  }
  if (token.length < 40) {
    throw new Error(`鑰匙看起來太短，可能沒複製完整：回 Developer Portal 重新複製整串 token 貼進 ${WHERE}。(EN: the token looks too short — copy the whole token again from the Developer Portal.)`);
  }
  if (token.length > MAX_TOKEN_LENGTH || !TOKEN_RE.test(token)) {
    throw new Error(`鑰匙格式不對（太長或混進奇怪的字元），應該是複製時多貼了東西：回 Developer Portal 重新複製整串 token 貼進 ${WHERE}。(EN: the token format is wrong — copy the whole token again from the Developer Portal.)`);
  }
  return token;
}

function checkGuildId(guildId) {
  if (isPlaceholder(guildId)) {
    throw new Error(`還沒填伺服器 ID（必填）：照 bot/SETUP.md 第 5、6 步，對伺服器名稱按右鍵「複製伺服器 ID」，把 VERANTH_GUILD_ID 填進 ${WHERE}。bot 只看這個伺服器，不填不能啟動。(EN: VERANTH_GUILD_ID is required and not filled in yet — right-click the server name, Copy Server ID, and set it in bot/.env locally or in your cloud platform's environment variables.)`);
  }
  if (!SNOWFLAKE_RE.test(guildId)) {
    throw new Error(`伺服器 ID 格式不對：它應該是一串 17～20 位數字（必填，不能留空）。對伺服器名稱按右鍵「複製伺服器 ID」再貼進 ${WHERE}。(EN: the server ID must be 17-20 digits — copy it again via right-click server name, Copy Server ID.)`);
  }
  return guildId;
}

function checkChannelId(channelId) {
  if (isPlaceholder(channelId)) {
    throw new Error(`還沒填管理員頻道 ID：照 bot/SETUP.md 第 5、6 步，把 VERANTH_ADMIN_CHANNEL_ID 填進 ${WHERE}。(EN: VERANTH_ADMIN_CHANNEL_ID is not filled in yet — set it in bot/.env locally, or in your cloud platform's environment variables.)`);
  }
  if (!SNOWFLAKE_RE.test(channelId)) {
    throw new Error(`管理員頻道 ID 格式不對：它應該是一串 17～20 位數字（不是頻道名稱、也不是連結）。在頻道上按右鍵「複製頻道 ID」再貼進 ${WHERE}。(EN: the admin channel ID must be 17-20 digits — copy it again via right-click channel, Copy Channel ID.)`);
  }
  return channelId;
}


// The Pass registry path is NOT placeholder-checked: a real path
// may contain the word "paste" (e.g. ./paste-backup/veranth-passes.json)
// and must not be rejected by the token/ID paste heuristics above.
function checkPathValue(value) {
  return value.length <= 1024 && !/[\0\r\n]/.test(value);
}

function checkMemoryFile(raw, baseDir = BOT_DIR) {
  const value = cleanValue(raw);
  if (!value) return null; // default: off, nothing is written to disk
  checkNotToggleWord(value, 'VERANTH_MEMORY_FILE', './veranth-memory.json');
  if (isPlaceholder(value) || !checkPathValue(value)) {
    throw new Error(`選配記憶檔路徑看起來不對：VERANTH_MEMORY_FILE 應該是一個檔案路徑（例如 ./veranth-memory.json，相對路徑以 bot 資料夾為準），不想用就整行刪掉或留空（預設關閉）。(EN: VERANTH_MEMORY_FILE must be a file path like ./veranth-memory.json — relative paths are resolved from the bot folder — or empty/off.)`);
  }
  // Same base as the Pass registry: the bot/.env directory.
  return resolveMemoryFilePath(value, baseDir);
}

function checkMemoryInt(raw, { name, min, max, fallback, label }) {
  const value = cleanValue(raw);
  if (!value) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${label} 設定不對：${name} 應該是 ${min}～${max} 的整數，或留空用預設 ${fallback}。(EN: ${name} must be an integer ${min}-${max}, or empty for the default ${fallback}.)`);
  }
  return n;
}

function checkPassRegistryFile(raw, baseDir) {
  const value = cleanValue(raw);
  if (!value) return null; // default: off, join cards unchanged
  checkNotToggleWord(value, 'VERANTH_PASS_REGISTRY', './veranth-passes.json');
  if (value.includes('貼上') || value.includes('在這裡')
      || /^placeholder/i.test(value) || !checkPathValue(value)) {
    throw new Error(`選配 Pass 登記檔路徑看起來不對：VERANTH_PASS_REGISTRY 應該是一個檔案路徑（例如 ./veranth-passes.json，相對路徑以 bot 資料夾為準），不想用就整行刪掉或留空（預設關閉）。(EN: VERANTH_PASS_REGISTRY must be a file path like ./veranth-passes.json — relative paths are resolved from the bot folder — or empty/off.)`);
  }
  // Resolved once here so every consumer (bot, CLI, state file next
  // to the registry) agrees on the exact file.
  return resolvePassRegistryPath(value, baseDir);
}

function checkPassPreset(raw) {
  const value = cleanValue(raw).toLowerCase();
  // Unset => null: the registry file's own preset wins (and if the
  // registry is silent too, pass-registry.js falls back to general).
  // Set => this value overrides the registry preset. A typo in the
  // registry preset is still a loud error at parse time either way.
  if (!value) return null;
  if (!['open', 'general', 'strict'].includes(value)) {
    throw new Error(`Pass 社群模式設定不對：VERANTH_PASS_PRESET 只能是 open、general 或 strict，或留空（留空＝用登記檔裡的 preset，登記檔也沒寫才是 general）。(EN: VERANTH_PASS_PRESET must be open, general, or strict, or empty to use the registry file's preset — general only when the registry is silent too.)`);
  }
  return value;
}

function checkLocale(raw) {
  const value = cleanValue(raw);
  if (!value) return DEFAULT_LOCALE; // English first (v0.8.0)
  const locale = normalizeLocale(value);
  if (!locale) {
    throw new Error(`語言設定不對：VERANTH_LOCALE 只能是 en（英文，預設）或 zh-TW（繁體中文），或留空用英文。(EN: VERANTH_LOCALE must be en (English, the default) or zh-TW (Traditional Chinese), or empty for English.)`);
  }
  return locale;
}

function checkMode(raw) {
  const value = cleanValue(raw).toLowerCase();
  if (!value) return DEFAULT_BOT_MODE;
  if (!BOT_MODES.includes(value)) {
    throw new Error(`模式設定不對：VERANTH_MODE 只能是 self-hosted（自架單伺服器，預設）或 official（官方多伺服器），或留空用 self-hosted。(EN: VERANTH_MODE must be self-hosted (the default) or official, or empty for self-hosted.)`);
  }
  return value;
}

// The guild store path follows the Pass registry rule: it is a file
// path, never an on/off word, and a real path containing "paste"
// must not be rejected by the token/ID paste heuristics.
function checkGuildStoreFile(raw, baseDir) {
  const value = cleanValue(raw);
  if (!value) return null;
  checkNotToggleWord(value, 'VERANTH_GUILD_STORE_FILE', './veranth-guilds.json');
  if (value.includes('貼上') || value.includes('在這裡')
      || /^placeholder/i.test(value) || !checkPathValue(value)) {
    throw new Error(`官方模式的 guild 設定檔路徑看起來不對：VERANTH_GUILD_STORE_FILE 應該是一個檔案路徑（例如 ./veranth-guilds.json，相對路徑以 bot 資料夾為準）。(EN: VERANTH_GUILD_STORE_FILE must be a file path like ./veranth-guilds.json — relative paths are resolved from the bot folder.)`);
  }
  return resolvePassRegistryPath(value, baseDir);
}

const isSet = raw => cleanValue(raw) !== '';

/** Official mode refuses the single-guild / Pass / memory settings
 *  by name (written by Muse): silently ignoring them would leave
 *  the operator believing Pass or the memory file is on when the
 *  official bot has neither. `entries` is [displayName, rawValue]. */
function rejectOfficialOnlySettings(mode, entries) {
  if (mode !== 'official') return;
  const present = entries.filter(([, raw]) => isSet(raw))
    .map(([name]) => name);
  if (present.length) {
    throw new Error(`官方模式（VERANTH_MODE=official）不能同時設定 ${present.join('、')}：官方版每個伺服器用 /veranth setup 各自設定頻道與語言，簡單 Pass 存在 guild 設定檔、沒有記憶檔。請刪掉這些行，或改回 VERANTH_MODE=self-hosted。(EN: official mode (VERANTH_MODE=official) cannot be combined with ${present.join(', ')} — each guild configures its own channel and language with /veranth setup, Simple Pass lives in the guild store, and there is no memory file. Remove those lines, or switch back to VERANTH_MODE=self-hosted.)`);
  }
}

function requireGuildStoreFile(mode, guildStoreFile) {
  if (mode === 'official' && !guildStoreFile) {
    throw new Error(`官方模式還沒填 guild 設定檔：VERANTH_MODE=official 時必須設定 VERANTH_GUILD_STORE_FILE（例如 ./veranth-guilds.json），每個伺服器的設定存在這個檔案裡，不填不能啟動。(EN: official mode requires VERANTH_GUILD_STORE_FILE (for example ./veranth-guilds.json) — per-guild settings live in that file; the bot refuses to start without it.)`);
  }
  if (mode !== 'official' && guildStoreFile) {
    throw new Error(`VERANTH_GUILD_STORE_FILE 只有官方模式能用：自架模式（VERANTH_MODE=self-hosted，預設）請刪掉這行；要用官方多伺服器模式請同時設 VERANTH_MODE=official。(EN: VERANTH_GUILD_STORE_FILE is official-mode only — remove it in self-hosted mode, or also set VERANTH_MODE=official.)`);
  }
}

// S-tier options (written by Muse). Recheck is RAM-only and on by
// default (VERANTH_RECHECK=off disables provisional cards and the
// 10m/1h/24h rechecks). Baseline/activity/feedback *persistence*
// is opt-in: no file path = nothing new is written to disk, but
// the baseline still runs in RAM and declared activity windows
// still live in RAM (written by Muse); feedback stays fully off
// without its file.
export const DEFAULT_FEEDBACK_AUDIT_RATE = 0.05;
function checkRecheck(raw) {
  if (raw === true || raw === false) return raw;
  const value = cleanValue(raw).toLowerCase();
  if (!value) return true;
  if (['on', 'true', 'yes', '1'].includes(value)) return true;
  if (['off', 'false', 'no', '0'].includes(value)) return false;
  throw new Error(`延遲複評設定不對：VERANTH_RECHECK 只能是 on（預設）或 off，或留空用 on。(EN: VERANTH_RECHECK must be on (the default) or off, or empty for on.)`);
}
function checkOptInFile(raw, name, example, baseDir) {
  const value = cleanValue(raw);
  if (!value) return null; // default: off, nothing is written to disk
  checkNotToggleWord(value, name, example);
  if (value.includes('貼上') || value.includes('在這裡')
      || /^placeholder/i.test(value) || !checkPathValue(value)) {
    throw new Error(`選配檔案路徑看起來不對：${name} 應該是一個檔案路徑（例如 ${example}，相對路徑以 bot 資料夾為準），不想用就整行刪掉或留空（預設關閉）。(EN: ${name} must be a file path like ${example} — relative paths are resolved from the bot folder — or empty/off.)`);
  }
  return resolvePassRegistryPath(value, baseDir);
}
function checkAuditRate(raw, feedbackFile) {
  const value = cleanValue(raw);
  // null = unset (createBot applies the default when the feedback
  // file is on); an explicit rate without a file is refused below,
  // and a validated config round-trips without tripping that rule.
  if (!value) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1) {
    throw new Error(`隨機抽查率設定不對：VERANTH_FEEDBACK_AUDIT_RATE 應該是 0～1 的數字（預設 ${DEFAULT_FEEDBACK_AUDIT_RATE}，0＝關閉抽查），或留空用預設。(EN: VERANTH_FEEDBACK_AUDIT_RATE must be a number 0-1, default ${DEFAULT_FEEDBACK_AUDIT_RATE}, 0 disables the audit.)`);
  }
  if (!feedbackFile) {
    // A rate with nowhere to record labels would silently do
    // nothing; refuse loudly instead of pretending audit is on.
    throw new Error(`VERANTH_FEEDBACK_AUDIT_RATE 需要同時設定 VERANTH_FEEDBACK_FILE（回饋標籤存那個檔案）；只設抽查率不會有任何抽查，所以 bot 拒絕啟動。請補上 VERANTH_FEEDBACK_FILE，或刪掉抽查率那行。(EN: VERANTH_FEEDBACK_AUDIT_RATE needs VERANTH_FEEDBACK_FILE too — a rate alone records nothing, so the bot refuses to start.)`);
  }
  return n;
}
function sTierOptions(values, keys, baseDir = BOT_DIR) {
  const feedbackFile = checkOptInFile(
    values[keys.feedbackFile], 'VERANTH_FEEDBACK_FILE',
    './veranth-feedback.json', baseDir);
  return {
    recheck: checkRecheck(values[keys.recheck]),
    baselineFile: checkOptInFile(
      values[keys.baselineFile], 'VERANTH_BASELINE_FILE',
      './veranth-baseline.json', baseDir),
    feedbackFile,
    feedbackAuditRate: checkAuditRate(
      values[keys.feedbackAuditRate], feedbackFile),
    activityFile: checkOptInFile(
      values[keys.activityFile], 'VERANTH_ACTIVITY_FILE',
      './veranth-activity.json', baseDir)
  };
}
const S_TIER_ENV_KEYS = {
  recheck: 'VERANTH_RECHECK', baselineFile: 'VERANTH_BASELINE_FILE',
  feedbackFile: 'VERANTH_FEEDBACK_FILE',
  feedbackAuditRate: 'VERANTH_FEEDBACK_AUDIT_RATE',
  activityFile: 'VERANTH_ACTIVITY_FILE'
};
const S_TIER_SHAPED_KEYS = {
  recheck: 'recheck', baselineFile: 'baselineFile',
  feedbackFile: 'feedbackFile',
  feedbackAuditRate: 'feedbackAuditRate', activityFile: 'activityFile'
};


function passOptions(values, keys, baseDir) {
  return {
    passRegistryFile: checkPassRegistryFile(values[keys.file], baseDir),
    passPreset: checkPassPreset(values[keys.preset])
  };
}

function memoryOptions(values, keys, baseDir = BOT_DIR) {
  return {
    memoryFile: checkMemoryFile(values[keys.file], baseDir),
    memoryDays: checkMemoryInt(values[keys.days], {
      name: 'VERANTH_MEMORY_DAYS', min: 1, max: 30,
      fallback: DEFAULT_MEMORY_DAYS, label: '選配記憶檔保留天數'
    }),
    memoryMaxEntries: checkMemoryInt(values[keys.max], {
      name: 'VERANTH_MEMORY_MAX_ENTRIES', min: 50, max: 5000,
      fallback: DEFAULT_MEMORY_MAX_ENTRIES, label: '選配記憶檔最多筆數'
    })
  };
}


/** Same file for multiple stores (audit 2027-01-01): two stores
 *  writing one path corrupt each other (last writer wins, the
 *  other store's data vanishes or fails to load). Refuse at
 *  startup, naming both settings. The Pass registry's derived
 *  state file (<registry>.state.json) counts too. Case-insensitive
 *  compare on Windows-style paths is approximated by lowercasing
 *  only when the path looks Windows-ish; POSIX stays exact. */
function checkDistinctStorePaths(entries) {
  const seen = new Map();
  for (const [name, path] of entries) {
    if (!path) continue;
    const key = /^[A-Za-z]:[\\/]/.test(path) || path.includes('\\')
      ? path.toLowerCase() : path;
    if (seen.has(key)) {
      throw new Error(`${seen.get(key)} 和 ${name} 指到同一個檔案（${path}）：兩個儲存庫寫同一個檔案會互相覆蓋、資料會消失，所以 bot 拒絕啟動。請給每個設定不同的檔案路徑。(EN: ${seen.get(key)} and ${name} point at the same file (${path}) — two stores writing one file overwrite each other, so the bot refuses to start. Give each setting its own file path.)`);
    }
    seen.set(key, name);
  }
}
const STORE_ENV_NAMES = {
  memoryFile: 'VERANTH_MEMORY_FILE',
  passRegistryFile: 'VERANTH_PASS_REGISTRY',
  guildStoreFile: 'VERANTH_GUILD_STORE_FILE',
  baselineFile: 'VERANTH_BASELINE_FILE',
  feedbackFile: 'VERANTH_FEEDBACK_FILE',
  activityFile: 'VERANTH_ACTIVITY_FILE'
};
function distinctPathsFor(cfg, names) {
  const entries = names.map(name =>
    [STORE_ENV_NAMES[name] ?? name, cfg[name] ?? null]);
  if (cfg.passRegistryFile) {
    entries.push(['VERANTH_PASS_REGISTRY state file',
      `${cfg.passRegistryFile}.state.json`]);
  }
  checkDistinctStorePaths(entries);
  return cfg;
}

/**
 * Validate raw config values -> { token, channelId, guildId }.
 * Pure and exported for tests. Throws plain-language errors.
 * The token itself is never echoed back in any message.
 */
export function validateConfig(values = {}, { envDir = BOT_DIR } = {}) {
  const safe = (values && typeof values === 'object') ? values : {};
  checkUnknownEnvKeys(safe);
  const mode = checkMode(safe.VERANTH_MODE);
  const token = checkToken(cleanValue(safe.DISCORD_BOT_TOKEN));
  const guildStoreFile = checkGuildStoreFile(
    safe.VERANTH_GUILD_STORE_FILE, envDir);
  requireGuildStoreFile(mode, guildStoreFile);
  rejectOfficialOnlySettings(mode, [
    ['VERANTH_ADMIN_CHANNEL_ID', safe.VERANTH_ADMIN_CHANNEL_ID],
    ['VERANTH_GUILD_ID', safe.VERANTH_GUILD_ID],
    ['VERANTH_MEMORY_FILE', safe.VERANTH_MEMORY_FILE],
    ['VERANTH_MEMORY_DAYS', safe.VERANTH_MEMORY_DAYS],
    ['VERANTH_MEMORY_MAX_ENTRIES', safe.VERANTH_MEMORY_MAX_ENTRIES],
    ['VERANTH_PASS_REGISTRY', safe.VERANTH_PASS_REGISTRY],
    ['VERANTH_PASS_PRESET', safe.VERANTH_PASS_PRESET]
  ]);
  if (mode === 'official') {
    // Official mode needs only the token + guild store file.
    // VERANTH_LOCALE stays allowed as the operator default language
    // (command replies before a guild picks its own, operator logs);
    // each guild's card language comes from /veranth setup.
    return distinctPathsFor({
      mode, token, channelId: null, guildId: null,
      locale: checkLocale(safe.VERANTH_LOCALE),
      memoryFile: null, memoryDays: null, memoryMaxEntries: null,
      passRegistryFile: null, passPreset: null, guildStoreFile,
      ...sTierOptions(safe, S_TIER_ENV_KEYS, envDir)
    }, ['guildStoreFile', 'baselineFile', 'feedbackFile',
      'activityFile']);
  }
  const channelId = checkChannelId(cleanValue(safe.VERANTH_ADMIN_CHANNEL_ID));
  const guildId = checkGuildId(cleanValue(safe.VERANTH_GUILD_ID));
  const memory = memoryOptions(safe, {
    file: 'VERANTH_MEMORY_FILE', days: 'VERANTH_MEMORY_DAYS',
    max: 'VERANTH_MEMORY_MAX_ENTRIES'
  }, envDir);
  const pass = passOptions(safe, {
    file: 'VERANTH_PASS_REGISTRY', preset: 'VERANTH_PASS_PRESET'
  }, envDir);
  return distinctPathsFor({
    mode, token, channelId, guildId, guildStoreFile: null,
    locale: checkLocale(safe.VERANTH_LOCALE), ...memory, ...pass,
    ...sTierOptions(safe, S_TIER_ENV_KEYS, envDir)
  }, ['memoryFile', 'passRegistryFile', 'baselineFile',
    'feedbackFile', 'activityFile']);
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
  // A typo'd shaped key (passRegistery, memoryfile, ...) would
  // silently leave that feature off; refuse loudly instead.
  const unknownKeys = Object.keys(safe).filter(k => !KNOWN_SHAPED_KEYS.has(k));
  if (unknownKeys.length) {
    throw new Error(`不認識的 bot 設定欄位 ${unknownKeys.join('、')}：可能是拼錯了，拼錯會讓功能默默關閉，所以拒絕啟動。正確欄位只有 ${[...KNOWN_SHAPED_KEYS].join('、')}。(EN: unknown bot config field ${unknownKeys.join(', ')} — probably a typo that would silently disable a feature; refusing to start.)`);
  }
  const mode = checkMode(safe.mode);
  const token = checkToken(cleanValue(safe.token));
  const guildStoreFile = checkGuildStoreFile(safe.guildStoreFile, BOT_DIR);
  requireGuildStoreFile(mode, guildStoreFile);
  rejectOfficialOnlySettings(mode, [
    ['channelId', safe.channelId],
    ['guildId', safe.guildId],
    ['memoryFile', safe.memoryFile],
    ['memoryDays', safe.memoryDays],
    ['memoryMaxEntries', safe.memoryMaxEntries],
    ['passRegistryFile', safe.passRegistryFile],
    ['passPreset', safe.passPreset]
  ]);
  if (mode === 'official') {
    return distinctPathsFor({
      mode, token, channelId: null, guildId: null,
      locale: checkLocale(safe.locale),
      memoryFile: null, memoryDays: null, memoryMaxEntries: null,
      passRegistryFile: null, passPreset: null, guildStoreFile,
      ...sTierOptions(safe, S_TIER_SHAPED_KEYS, BOT_DIR)
    }, ['guildStoreFile', 'baselineFile', 'feedbackFile',
      'activityFile']);
  }
  const channelId = checkChannelId(cleanValue(safe.channelId));
  const guildId = checkGuildId(cleanValue(safe.guildId));
  const memory = memoryOptions(safe, {
    file: 'memoryFile', days: 'memoryDays', max: 'memoryMaxEntries'
  });
  // Already-shaped config: a relative registry path is resolved from
  // the bot folder, same rule as bot/.env and the CLI. passPreset
  // null/undefined stays null (registry preset wins).
  const pass = passOptions(safe, {
    file: 'passRegistryFile', preset: 'passPreset'
  }, BOT_DIR);
  return distinctPathsFor({
    mode, token, channelId, guildId, guildStoreFile: null,
    locale: checkLocale(safe.locale), ...memory, ...pass,
    ...sTierOptions(safe, S_TIER_SHAPED_KEYS, BOT_DIR)
  }, ['memoryFile', 'passRegistryFile', 'baselineFile',
    'feedbackFile', 'activityFile']);
}

/**
 * Load config: non-empty environment variables win, bot/.env fills gaps.
 * envPath is injectable for tests (so tests never read a real .env).
 */
export function loadConfig(env = process.env, envPath = null) {
  const path = envPath ?? join(BOT_DIR, '.env');
  let fileValues = {};
  if (existsSync(path)) {
    let size = 0;
    try {
      const stat = statSync(path);
      if (!stat.isFile()) {
        throw new Error('bot/.env 不是一個檔案：照 bot/SETUP.md 第 6 步建立 bot/.env 檔案再填三行必填設定。(EN: bot/.env is not a file — create it as a file and fill in the three required settings, SETUP.md step 6.)');
      }
      size = stat.size;
    } catch (err) {
      if (err.message.includes('bot/.env')) throw err;
      size = 0;
    }
    if (size > MAX_ENV_FILE_BYTES) {
      throw new Error('bot/.env 檔案太長了，不像設定檔：它應該只有三行必填設定（加選配記憶檔、Pass 登記檔、語言與官方模式設定，最多十六行設定）。檢查是不是貼錯檔案，照 bot/SETUP.md 第 6 步重填。(EN: bot/.env is too long to be a settings file — it should hold only the three required settings plus optional memory/Pass/locale/official-mode lines. Check you pasted the right file.)');
    }
    fileValues = parseEnvText(readFileSync(path, 'utf8'));
  }
  const merged = { ...fileValues };
  for (const key of KNOWN_ENV_KEYS) {
    if (cleanValue(env?.[key])) merged[key] = env[key]; // empty env = unset
  }
  // Carry unknown VERANTH_* names through so validateConfig can
  // refuse them loudly instead of silently ignoring a typo.
  for (const key of Object.keys(env ?? {})) {
    if (key.startsWith('VERANTH_') && cleanValue(env[key])) merged[key] = env[key];
  }
  // A relative VERANTH_PASS_REGISTRY is resolved from the directory
  // holding bot/.env (BOT_DIR when there is no .env file, e.g. cloud
  // env vars) — the same rule bot/pass-cli.js uses for --registry.
  return validateConfig(merged, { envDir: dirname(path) });
}
