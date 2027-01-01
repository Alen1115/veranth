// VERANTH Discord bot — batch context wiring (written by Muse).
//
// Joins the three S-tier modules into the join path:
//  - bot/baseline.js      per-server join baseline (anomaly factor)
//  - bot/activity-mode.js declared activity windows (batch dampening)
//  - bot/feedback-store.js is wired in bot/index.js / bot/official.js;
//    this module only owns baseline + activity state.
//
// Boundaries (deliberate):
//  - Assess BEFORE observe: assessJoin() first scores the current
//    window against history, then records this join. A raid is never
//    compared against itself.
//  - The combined factor multiplies ONLY the batch/cohort component
//    (coordinationRisk). Trust, automation and identity scores are
//    untouched, the factor never creates a block, and dampening
//    never creates an allow out of a flagged suggestion — a matched
//    activity roster or a normal-for-this-server baseline can lower
//    a batch-driven review to challenge, never wave anyone through,
//    and never lower a review driven by measured harm evidence
//    (written by Muse; see harmDrivenReview below).
//  - Cold start adjusts nothing: with too little history the
//    baseline factor is exactly 1 (see bot/baseline.js).
//  - Persistence is opt-in, processing is not (written by Muse):
//    the baseline always runs in RAM and activity windows declared
//    by an admin always live in RAM; without VERANTH_BASELINE_FILE /
//    VERANTH_ACTIVITY_FILE they are simply gone on restart. With a
//    file, state is per-guild keyed, written atomically at mode
//    0600, throttled so a raid cannot turn joins into disk writes,
//    and a corrupt file fails CLOSED at startup. Expired activity
//    windows (and their roster hashes + used-entry hashes) are
//    pruned on load and on every join/declare/list/flush, and the
//    pruned state is persisted, so hashes do not outlive the window
//    just because nobody cleared them by hand.
//  - Baseline state holds hourly aggregates only (no user ids, no
//    names). Activity state holds roster hashes only (see
//    bot/activity-mode.js). deleteGuild() erases both for one guild.
import { randomBytes } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, renameSync,
  statSync, unlinkSync, writeFileSync
} from 'node:fs';
import { dirname } from 'node:path';
import {
  assessBaseline, createBaselineState, observeJoin,
  parseBaselineState, serializeBaselineState
} from './baseline.js';
import {
  createActivityWindow, matchActivityJoin, parseActivityWindow,
  serializeActivityWindow
} from './activity-mode.js';
import { BOT_DIR, resolveLogger, resolvePassRegistryPath } from './config.js';
import { resolveLocale, t } from './i18n.js';
import { duplicateJsonKey } from './pass-registry.js';
import { snowflakeCreatedMs } from './signals.js';

export const BATCH_CONTEXT_VERSION = 1;
export const BASELINE_WINDOW_MS = 60 * 60 * 1000;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_GUILDS = 10000;
const MAX_WINDOWS_PER_GUILD = 20;
// Global activity budget (written by Muse, red-team route 1):
// per-guild caps alone let 20 windows x 10,000 roster hashes in
// ONE guild (~18 MB of hash strings) and unbounded guilds multiply
// that past a 256 MB free host. These caps bound the whole bot:
// at most 2,000 windows and 250,000 roster+source hashes total
// (hash strings + Set indexes stay in the tens of MB), and one
// guild may hold at most 5,000 hashes (2% of the budget), so no
// single server can starve or OOM the rest. Declarations past a
// cap are refused whole, never partially stored; existing
// windows are never evicted to make room for another guild.
export const ACTIVITY_MAX_WINDOWS_TOTAL = 2000;
export const ACTIVITY_MAX_HASHES_TOTAL = 250000;
export const ACTIVITY_MAX_HASHES_PER_GUILD = 5000;
export const ACTIVITY_MAX_WINDOWS_PER_GUILD = MAX_WINDOWS_PER_GUILD;
const MAX_USED_ROSTER_HASHES = 20000;
const MAX_USED_ROSTER_HASHES_TOTAL = 100000;
const PERSIST_THROTTLE_MS = 30000;
const SNOWFLAKE_RE = /^[1-9]\d{16,19}$/;
const ACTION_RANK = { allow: 0, challenge: 1, review: 2, block: 3 };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round3 = v => Math.round(v * 1000) / 1000;
const isPlainObject = v => Boolean(v) && typeof v === 'object'
  && !Array.isArray(v);
const isSnowflake = v => typeof v === 'string' && SNOWFLAKE_RE.test(v);

// Harm-family review drivers (written by Muse): measured harm
// evidence — upheld reports/abuse, scope violation, behavior
// change/takeover, measured beneficiary concentration — is not
// batch evidence, so a baseline/activity factor below 1 must never
// talk it down. Thresholds mirror the engine's own review drivers
// (src/engine.js: harmEvidence = reports >= 2 i.e. abuseRisk >= 36,
// abuseRisk >= 70, or scopeViolation >= 0.62; review at
// scopeViolationRisk >= 62 / takeoverRisk >= 82; beneficiary and
// behavior-change reasons at >= 62). Beneficiary concentration
// only counts as harm when it was actually measured: on
// join-only evidence it is derived from the cohort itself, i.e.
// part of the batch component the factor is allowed to dampen.
const HARM_REASON_CODES = new Set([
  'reports-upheld', 'scope-violation', 'behavior-change',
  'takeover-recovery-review', 'agent-out-of-scope',
  'agent-verified-but-abused'
]);
const finiteOr0 = v => (Number.isFinite(v) ? v : 0);

/** True when measured harm evidence is driving this assessment. */
export function harmDrivenReview(assessment) {
  const safe = isPlainObject(assessment) ? assessment : {};
  if (safe.harmEvidence === true || safe.takeoverRecovery === true) {
    return true;
  }
  if (finiteOr0(safe.abuseRisk) >= 36
    || finiteOr0(safe.scopeViolationRisk) >= 62
    || finiteOr0(safe.scopeViolationScore) >= 0.62
    || finiteOr0(safe.behaviorChange) >= 62
    || finiteOr0(safe.behaviorChangeScore) >= 0.62
    || finiteOr0(safe.takeoverRisk) >= 82) {
    return true;
  }
  const measuredBeneficiary = safe.joinOnlyEvidence !== true
    && finiteOr0(safe.beneficiaryConcentration) >= 62;
  if (measuredBeneficiary) return true;
  const reasons = Array.isArray(safe.reasons) ? safe.reasons.slice(0, 50) : [];
  return reasons.some(reason => {
    const code = isPlainObject(reason) ? reason.code : null;
    return HARM_REASON_CODES.has(code)
      || (code === 'beneficiary-concentration'
        && safe.joinOnlyEvidence !== true);
  });
}

/**
 * Apply a batch factor to an assessment. Only coordinationRisk (the
 * batch/cohort component) is multiplied; every other score is copied
 * unchanged. Action movement is deliberately asymmetric:
 *  - raising: allow -> challenge (adjusted coordination >= 50) or
 *    review (>= 68); challenge -> review (>= 68). Never block.
 *  - lowering: review -> challenge only, and only when the review
 *    is actually batch/cohort-driven (coordination at/above the 68
 *    review threshold, the engine's cluster review path, or an
 *    explicit batch-coordination reason), the adjusted coordination
 *    falls below 68, no floor (guard / Pass) holds the action up,
 *    and no measured harm evidence is driving the review (written
 *    by Muse: a class roster or a normal baseline explains a
 *    batch, it does not excuse upheld reports, scope violation, or
 *    a measured beneficiary). A flagged suggestion never becomes
 *    allow here, and block never moves.
 * `floorAction` / `capAction` bound the result (guard floors, proven
 * Pass caps). Returns { assessment, factor, originalCoordinationRisk,
 * adjustedCoordinationRisk, actionChanged, harmDriven, batchDriven,
 * dampeningHeld } where dampeningHeld is null, 'harm-evidence', or
 * 'not-batch-driven' when a sub-1 factor would have lowered the
 * review but was not allowed to.
 */
export function applyBatchFactor(assessment, factor, {
  floorAction = null, capAction = null
} = {}) {
  const safe = isPlainObject(assessment) ? assessment : {};
  const f = Number.isFinite(factor) ? clamp(factor, 0.5, 3) : 1;
  const original = Number.isFinite(safe.coordinationRisk)
    ? clamp(safe.coordinationRisk, 0, 100) : 0;
  const adjusted = Math.round(clamp(original * f, 0, 100) * 10) / 10;
  const action = Object.hasOwn(ACTION_RANK, safe.recommendedAction)
    ? safe.recommendedAction : 'review';
  let next = action;
  const harmDriven = harmDrivenReview(safe);
  // Batch/cohort-driven review: coordination itself crossed the
  // review threshold, or the engine's cluster path did
  // (clusterRisk >= 74 + cumulativeEvidence >= 70 + coordination
  // >= 58), or a bot batch-coordination guard reason is present.
  const batchDriven = original >= 68
    || (finiteOr0(safe.clusterRisk) >= 74
      && finiteOr0(safe.cumulativeEvidence) >= 70 && original >= 58)
    || (Array.isArray(safe.reasons) && safe.reasons.slice(0, 50)
      .some(reason => isPlainObject(reason)
        && reason.code === 'batch-coordination'));
  let dampeningHeld = null;
  if (f > 1 && action !== 'block') {
    if (adjusted >= 68 && ACTION_RANK[next] < ACTION_RANK.review) {
      next = 'review';
    } else if (adjusted >= 50 && next === 'allow') {
      next = 'challenge';
    }
  } else if (f < 1 && action === 'review' && adjusted < 68) {
    if (harmDriven) dampeningHeld = 'harm-evidence';
    else if (!batchDriven) dampeningHeld = 'not-batch-driven';
    else next = 'challenge';
  }
  if (floorAction && Object.hasOwn(ACTION_RANK, floorAction)
    && ACTION_RANK[next] < ACTION_RANK[floorAction]) {
    next = floorAction;
  }
  if (capAction && Object.hasOwn(ACTION_RANK, capAction)
    && ACTION_RANK[next] > ACTION_RANK[capAction]
    && ACTION_RANK[action] <= ACTION_RANK[capAction]) {
    // A cap (e.g. proven Pass) only stops the factor from raising
    // past it; it never lowers an action the engine already chose.
    next = capAction;
  }
  return {
    assessment: {
      ...safe,
      coordinationRisk: adjusted,
      recommendedAction: next
    },
    factor: round3(f),
    originalCoordinationRisk: original,
    adjustedCoordinationRisk: adjusted,
    actionChanged: next !== action,
    originalAction: action,
    adjustedAction: next,
    harmDriven,
    batchDriven,
    dampeningHeld
  };
}

function corruptError(locale, what, detail) {
  return new Error(t(locale,
    `The ${what} file is corrupted or unreadable (${detail}), so the bot refuses to start instead of silently forgetting it. The file was not changed. Fix it, or move it aside to start again.`,
    `${what}檔損壞或讀不到（${detail}），bot 拒絕啟動，不會默默忘掉它。檔案沒有被改動。請修好它，或先移到旁邊重新開始。`));
}

function loadJsonFile(path, locale, what, byteBudget = MAX_FILE_BYTES) {
  if (!existsSync(path)) return null;
  let text;
  try {
    const stat = statSync(path);
    if (!stat.isFile()) throw corruptError(locale, what, 'not a file');
    if (stat.size > byteBudget) {
      throw corruptError(locale, what, 'file too large');
    }
    text = readFileSync(path, 'utf8');
  } catch (err) {
    if (err.message.includes('corrupted or unreadable')
      || err.message.includes('損壞或讀不到')) throw err;
    throw corruptError(locale, what, 'read failed');
  }
  if (duplicateJsonKey(text) !== null) {
    throw corruptError(locale, what, 'duplicate JSON key');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw corruptError(locale, what, 'not JSON');
  }
}

function persistJsonFile(path, payload, byteBudget = MAX_FILE_BYTES) {
  // Compact JSON + persist-time byte budget (audit 2027-01-01):
  // never write a file the loader would refuse on restart.
  const text = JSON.stringify(payload) + '\n';
  if (Buffer.byteLength(text, 'utf8') > byteBudget) {
    const err = new Error(
      `state file byte budget exceeded (${byteBudget}); not written`);
    err.code = 'byte-budget';
    throw err;
  }
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, path);
    try { chmodSync(path, 0o600); } catch { /* Windows: best effort */ }
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
}

const observationOf = (entry, nowMs) => {
  const member = isPlainObject(entry?.member) ? entry.member : entry;
  const user = isPlainObject(member?.user) ? member.user : {};
  return {
    id: String(user.id ?? entry?.id ?? ''),
    guildId: String(member?.guild_id ?? entry?.guildId ?? ''),
    joinedAtMs: Number.isFinite(entry?.joinedAtMs)
      ? entry.joinedAtMs : nowMs,
    hasAvatar: typeof user.avatar === 'string' && user.avatar.length > 0
  };
};

/**
 * Create the per-guild baseline + activity context.
 * deps: { baselineFile, activityFile, locale, log, errorLog, baseDir,
 *         rosterKey } — files null/empty = RAM only (default).
 * rosterKey, when set, is the activity roster HMAC key; it is never
 * stored (see bot/activity-mode.js).
 */
export function createBatchContext({
  baselineFile = null, activityFile = null, locale = 'en',
  log, errorLog, baseDir = BOT_DIR, rosterKey = null,
  maxFileBytes = MAX_FILE_BYTES
} = {}) {
  const byteBudget = Number.isInteger(maxFileBytes) && maxFileBytes >= 256
    ? Math.min(maxFileBytes, MAX_FILE_BYTES) : MAX_FILE_BYTES;
  const loc = resolveLocale(locale);
  const safeLog = resolveLogger(log, console.log);
  const safeError = resolveLogger(errorLog, console.error);
  const baselinePath = typeof baselineFile === 'string'
    && baselineFile.trim()
    ? resolvePassRegistryPath(baselineFile.trim(), baseDir) : null;
  const activityPath = typeof activityFile === 'string'
    && activityFile.trim()
    ? resolvePassRegistryPath(activityFile.trim(), baseDir) : null;
  const baselines = new Map(); // guildId -> baseline state (LRU order)
  const activities = new Map(); // guildId -> [activity window state]
  // Used-entry hashes keyed per guild+window (written by Muse):
  // activity ids are only unique inside a guild, so keying by id
  // alone let one guild's joins/deletion consume another's seats.
  const usedRoster = new Map(); // `${guildId}:${activityId}` -> Set<hash>
  // Roster entry kinds per declared window, for match candidate
  // filtering (see activity-mode candidateKinds). Windows loaded
  // from disk have no entry here: kinds unknown, match tries all.
  const windowKinds = new Map(); // `${guildId}:${activityId}` -> Set<kind>
  let totalWindows = 0;
  let totalHashes = 0;
  let totalUsedHashes = 0;
  // Earliest window end: pruneExpiredActivity is called on every
  // join, so it must be O(1) while nothing has expired instead of
  // scanning every guild's windows per join (route 1).
  let earliestWindowEndMs = Infinity;
  let baselineDirty = false;
  let activityDirty = false;
  let lastBaselinePersistMs = 0;
  const windowKey = (guildId, id) => `${guildId}:${id}`;
  const hashCountOf = w => w.rosterHashes.length + w.sourceHashes.length;
  function trackWindow(w) {
    totalWindows++;
    totalHashes += hashCountOf(w);
    if (w.endsAtMs < earliestWindowEndMs) {
      earliestWindowEndMs = w.endsAtMs;
    }
  }
  function untrackWindow(w) {
    totalWindows--;
    totalHashes -= hashCountOf(w);
    const key = windowKey(w.guildId, w.id);
    const used = usedRoster.get(key);
    if (used) {
      totalUsedHashes -= used.size;
      usedRoster.delete(key);
    }
    windowKinds.delete(key);
    // earliestWindowEndMs may now be stale-low: the next prune
    // scans once and recomputes it. Never stale-high.
  }
  function guildHashCount(guildId, exceptId = null) {
    let n = 0;
    for (const w of activities.get(guildId) ?? []) {
      if (w.id !== exceptId) n += hashCountOf(w);
    }
    return n;
  }

  if (baselinePath) {
    const parsed = loadJsonFile(baselinePath, loc, 'baseline', byteBudget);
    if (parsed !== null) {
      if (!isPlainObject(parsed)
        || parsed.version !== BATCH_CONTEXT_VERSION
        || !isPlainObject(parsed.guilds)) {
        throw corruptError(loc, 'baseline', 'unexpected shape');
      }
      const entries = Object.entries(parsed.guilds);
      if (entries.length > MAX_GUILDS) {
        throw corruptError(loc, 'baseline', 'too many guilds');
      }
      for (const [guildId, raw] of entries) {
        if (!isSnowflake(guildId)) {
          throw corruptError(loc, 'baseline', 'bad guild id');
        }
        const state = parseBaselineState(raw, loc);
        if (state.guildId !== guildId) {
          throw corruptError(loc, 'baseline', 'guild mismatch');
        }
        baselines.set(guildId, state);
      }
      safeLog(t(loc,
        `[VERANTH] Loaded join baselines for ${baselines.size} guild(s) from ${baselinePath}.`,
        `[VERANTH] 已從 ${baselinePath} 載入 ${baselines.size} 個伺服器的加入基準線。`));
    }
  }
  if (activityPath) {
    const parsed = loadJsonFile(activityPath, loc, 'activity', byteBudget);
    if (parsed !== null) {
      if (!isPlainObject(parsed)
        || parsed.version !== BATCH_CONTEXT_VERSION
        || !Array.isArray(parsed.windows)
        || parsed.windows.length > ACTIVITY_MAX_WINDOWS_TOTAL) {
        throw corruptError(loc, 'activity', 'unexpected shape');
      }
      for (const raw of parsed.windows) {
        const windowState = parseActivityWindow(raw, loc);
        const list = activities.get(windowState.guildId) ?? [];
        if (list.length >= MAX_WINDOWS_PER_GUILD) {
          throw corruptError(loc, 'activity', 'too many windows');
        }
        if (list.some(w => w.id === windowState.id)) {
          throw corruptError(loc, 'activity', 'duplicate window id');
        }
        list.push(windowState);
        activities.set(windowState.guildId, list);
        trackWindow(windowState);
      }
      // Hash budget is enforced after the expired-window prune
      // below: a file full of already-ended windows must not
      // refuse startup, but live windows past the budget fail
      // closed like any other corrupt/oversized state.
      safeLog(t(loc,
        `[VERANTH] Loaded ${parsed.windows.length} activity window(s) from ${activityPath} (roster hashes only).`,
        `[VERANTH] 已從 ${activityPath} 載入 ${parsed.windows.length} 個活動時間窗（只有名單雜湊）。`));
    }
  }
  // Expired windows loaded from disk are deleted (hashes included)
  // and the pruned file written back, not kept until someone asks.
  pruneExpiredActivity(Date.now());
  if (totalHashes > ACTIVITY_MAX_HASHES_TOTAL
    || [...activities.keys()].some(
      gid => guildHashCount(gid) > ACTIVITY_MAX_HASHES_PER_GUILD)) {
    throw corruptError(loc, 'activity', 'too many roster hashes');
  }

  function persistBaseline(nowMs, { force = false } = {}) {
    if (!baselinePath || !baselineDirty) return true;
    if (!force && nowMs - lastBaselinePersistMs < PERSIST_THROTTLE_MS) {
      return false; // throttled: a raid must not become disk writes
    }
    // Trim least-recently-used guild baselines until the file
    // fits the byte budget (audit 2027-01-01): an evicted guild
    // cold-starts (factor 1); writing an unloadable file would
    // brick every guild instead.
    let guilds = Object.create(null);
    for (const [guildId, state] of baselines) {
      guilds[guildId] = serializeBaselineState(state);
    }
    let payload = { version: BATCH_CONTEXT_VERSION, guilds };
    if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > byteBudget) {
      const sizes = [...baselines.keys()].map(gid => [gid,
        Buffer.byteLength(JSON.stringify(guilds[gid]), 'utf8')
        + gid.length + 4]);
      let total = Buffer.byteLength(JSON.stringify(payload), 'utf8');
      for (const [gid, size] of sizes) {
        if (total <= byteBudget || baselines.size <= 1) break;
        baselines.delete(gid);
        delete guilds[gid];
        total -= size;
      }
      payload = { version: BATCH_CONTEXT_VERSION, guilds };
      safeError(t(loc,
        '⚠️ The baseline file hit its byte budget; least-recently-used guild baselines were trimmed so the file stays loadable. Trimmed guilds cold-start.',
        '⚠️ 基準線檔達到位元組上限；已修剪最久未用的伺服器基準線，讓檔案保持可載入。被修剪的伺服器會冷啟動。'));
    }
    try {
      persistJsonFile(baselinePath, payload, byteBudget);
      baselineDirty = false;
      lastBaselinePersistMs = nowMs;
      return true;
    } catch {
      safeError(t(loc,
        '⚠️ The baseline file could not be written; baselines keep working in memory and the write is retried later. Check the file path and permissions.',
        '⚠️ 基準線檔寫不進去；基準線先在記憶體運作，稍後會重試寫入。請檢查檔案路徑與權限。'));
      return false;
    }
  }

  function persistActivity() {
    if (!activityPath || !activityDirty) return true;
    const windows = [];
    for (const list of activities.values()) {
      for (const w of list) windows.push(serializeActivityWindow(w));
    }
    try {
      persistJsonFile(activityPath,
        { version: BATCH_CONTEXT_VERSION, windows }, byteBudget);
      activityDirty = false;
      return true;
    } catch {
      safeError(t(loc,
        '⚠️ The activity file could not be written; declared windows keep working in memory. Check the file path and permissions.',
        '⚠️ 活動檔寫不進去；已宣告的活動先在記憶體運作。請檢查檔案路徑與權限。'));
      return false;
    }
  }

  /**
   * Delete expired activity windows, their roster hashes, and the
   * used-entry hashes (written by Muse). Called on load and on
   * every join/declare/list/flush; the pruned state is persisted so
   * an expired window's hashes do not sit in the file forever just
   * because the bot was idle or off when it ended. Returns the
   * number of windows removed.
   */
  function pruneExpiredActivity(nowMs) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    // O(1) fast path (route 1): nothing can have expired before
    // the earliest window end, so a join never scans all guilds.
    if (now <= earliestWindowEndMs) return 0;
    let removed = 0;
    let nextEarliest = Infinity;
    for (const [guildId, list] of activities) {
      const kept = [];
      for (const w of list) {
        if (w.endsAtMs < now) {
          untrackWindow(w);
          removed++;
        } else {
          kept.push(w);
          if (w.endsAtMs < nextEarliest) nextEarliest = w.endsAtMs;
        }
      }
      if (kept.length) activities.set(guildId, kept);
      else activities.delete(guildId);
    }
    earliestWindowEndMs = nextEarliest;
    if (removed > 0) {
      activityDirty = true;
      persistActivity();
    }
    return removed;
  }

  function baselineStateFor(guildId) {
    let state = baselines.get(guildId);
    if (state) {
      baselines.delete(guildId); // LRU refresh: active guilds stay
      baselines.set(guildId, state);
      return state;
    }
    if (baselines.size >= MAX_GUILDS) {
      // Evict the least recently used guild's baseline (route 1)
      // instead of refusing every new guild forever while idle
      // guilds squat the cap. The evicted guild cold-starts
      // (factor 1, adjusts nothing) on its next join.
      baselines.delete(baselines.keys().next().value);
      baselineDirty = true;
    }
    state = createBaselineState({ guildId });
    baselines.set(guildId, state);
    return state;
  }

  // Suspicious first claim (audit 2027-01-01): a brand-new
  // account with no avatar / pending screening claiming a seat
  // is exactly the seat-stealing shape. Its consumption is
  // marked contested so the real member's later match is
  // allowed with a warning instead of permanently denied.
  function joinLooksSuspicious(join, nowMs) {
    if (join?.suspicious === true) return true;
    const created = snowflakeCreatedMs(String(join?.accountId ?? ''));
    if (created == null) return false;
    const ageDays = (nowMs - created) / 86400000;
    return ageDays <= 7
      && (join?.hasAvatar === false || join?.pending === true);
  }
  function matchActivity(guildId, join, nowMs, { consumeRoster = true } = {}) {
    const windows = activities.get(guildId) ?? [];
    let best = null;
    for (const windowState of windows) {
      let result;
      try {
        result = matchActivityJoin(windowState, join, {
          nowMs, rosterKey, locale: loc,
          candidateKinds: windowKinds.get(
            windowKey(guildId, windowState.id)) ?? null
        });
      } catch { continue; }
      if (!result.matched) {
        if (!best) best = result;
        continue;
      }
      if (result.matchedRosterHash && consumeRoster) {
        const usedKey = windowKey(guildId, result.activityId);
        let used = usedRoster.get(usedKey);
        if (!used) {
          used = new Map(); // hash -> {count, suspicious}
          usedRoster.set(usedKey, used);
        }
        const prior = used.get(result.matchedRosterHash);
        if (prior && prior.suspicious && prior.count === 1) {
          prior.count += 1;
          result = {
            ...result, rosterContested: true,
            warnings: [...(result.warnings ?? []),
              'roster-entry-contested'],
            reasons: [...result.reasons,
              { code: 'roster-entry-contested',
                label: t(loc,
                  'This roster entry was first claimed by a suspicious-looking join (new account, no avatar or pending), so this repeat match is allowed with a warning instead of permanently denying the real roster member. Admins: check both joins; prefer account-id rosters.',
                  '這個名單項目先被一個看起來可疑的加入冒用（新帳號、沒頭像或待審核），所以這次重複符合以警告方式允許，不永久拒絕名單本人。管理員請檢查這兩次加入；優先用帳號 ID 名單。') }]
          };
        } else if (prior
          || used.size >= MAX_USED_ROSTER_HASHES
          || totalUsedHashes >= MAX_USED_ROSTER_HASHES_TOTAL) {
          // Capacity full also fails closed (route 1). The
          // reused result is alert-visible (rosterReused +
          // warning + reset hint): if this is the real member,
          // an earlier join may have stolen their seat/name.
          result = {
            ...result, matched: false, effect: 'none', batchFactor: 1,
            rosterReused: true,
            warnings: [...(result.warnings ?? []),
              'roster-entry-reused'],
            reasons: [...result.reasons.filter(
              r => r.code !== 'batch-dampened'),
            { code: 'roster-entry-reused',
              label: t(loc,
                'This roster entry was already used by an earlier join (or the used-entry record is full); no dampening for the repeat. If this is the real roster member, their seat/name may have been claimed earlier — an admin can reset used roster entries (/veranth activity-clear roster-only) or redeclare with account ids.',
                '這個名單項目已被先前的加入使用（或已用紀錄已滿），重複者不降低警戒。如果這位才是名單本人，座號／名字可能已被冒用——管理員可重置已用名單（/veranth activity-clear roster-only），或改用帳號 ID 重新宣告。') }]
          };
          if (!best?.matched) best = result;
          continue;
        } else {
          used.set(result.matchedRosterHash, {
            count: 1, suspicious: joinLooksSuspicious(join, nowMs)
          });
          totalUsedHashes++;
        }
      }
      if (!best?.matched || result.batchFactor < best.batchFactor) {
        best = result;
      }
    }
    return best;
  }

  /**
   * Assess one join against baseline + activity, then (unless
   * observe:false) record it into the baseline. The order is the
   * contract: assess first, observe second.
   * join: { guildId, member, joins (recent entries incl. self),
   *         inviteCode?, nowMs, observe }
   */
  function assessJoin({
    guildId, member, joins = [], inviteCode = null,
    nowMs = Date.now(), observe = true
  } = {}) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    pruneExpiredActivity(now);
    const gid = String(guildId ?? '');
    if (!isSnowflake(gid)) {
      return {
        guildId: gid, factor: 1, baseline: null, activity: null,
        baselineFactor: 1, activityFactor: 1
      };
    }
    const state = baselineStateFor(gid);
    const current = (Array.isArray(joins) ? joins : [])
      .filter(e => Number.isFinite(e?.joinedAtMs)
        && now - e.joinedAtMs >= 0
        && now - e.joinedAtMs <= BASELINE_WINDOW_MS)
      .slice(-1000)
      .map(e => observationOf(e, now));
    if (!current.length && member) {
      current.push(observationOf(
        { member, joinedAtMs: now }, now));
    }
    let baseline = null;
    if (state) {
      try {
        baseline = assessBaseline(state, current, {
          nowMs: now, windowMs: BASELINE_WINDOW_MS, locale: loc
        });
      } catch { baseline = null; }
    }
    const user = isPlainObject(member?.user) ? member.user : {};
    const activity = matchActivity(gid, {
      guildId: gid,
      joinedAtMs: now,
      accountId: String(user.id ?? ''),
      name: typeof user.username === 'string' ? user.username : null,
      // Written by Muse: presented names so seat/name rosters match
      // the real join path (global display name + server nick).
      globalName: typeof user.global_name === 'string' ? user.global_name : null,
      nick: typeof member?.nick === 'string' ? member.nick : null,
      hasAvatar: typeof user.avatar === 'string' && user.avatar.length > 0,
      pending: member?.pending === true,
      inviteCode
    }, now, { consumeRoster: observe });
    const baselineFactor = baseline?.anomalyFactor ?? 1;
    const activityFactor = activity?.matched ? activity.batchFactor : 1;
    const factor = round3(clamp(baselineFactor * activityFactor, 0.5, 3));
    if (observe && state && member) {
      try {
        const next = observeJoin(state,
          observationOf({ member, joinedAtMs: now }, now), now);
        baselines.set(gid, next);
        baselineDirty = true;
        persistBaseline(now);
      } catch { /* baseline memory is best-effort, never breaks a join */ }
    }
    return {
      guildId: gid, factor, baseline, activity,
      baselineFactor, activityFactor
    };
  }

  return {
    baselineFile: baselinePath,
    activityFile: activityPath,
    assessJoin,
    /** Recheck-time assessment: never observes, never consumes roster. */
    assessOnly(args) {
      return assessJoin({ ...args, observe: false });
    },
    /**
     * Declare (or replace, same id) an activity window for one guild.
     * Roster/source plaintext is hashed by activity-mode.js and never
     * stored. Returns a summary without hashes.
     */
    declareActivity(guildId, declaration = {}) {
      // Prune as of now, not as of a future start (route 1):
      // declaring next week's event must not delete windows that
      // are still active today. A past startsAtMs (test clocks,
      // backdated declarations) keeps the old prune point.
      pruneExpiredActivity(Number.isFinite(declaration?.startsAtMs)
        ? Math.min(declaration.startsAtMs, Date.now()) : Date.now());
      const gid = String(guildId ?? '');
      const windowState = createActivityWindow({
        ...declaration, guildId: gid, rosterKey, locale: loc
      });
      const existingList = activities.get(gid) ?? [];
      const replaced = existingList.find(w => w.id === windowState.id);
      const list = existingList.filter(w => w.id !== windowState.id);
      if (list.length >= MAX_WINDOWS_PER_GUILD) {
        throw new Error(t(loc,
          `Too many activity windows for this server (limit ${MAX_WINDOWS_PER_GUILD}); clear one first. Nothing was declared.`,
          `這個伺服器的活動時間窗太多（上限 ${MAX_WINDOWS_PER_GUILD}），請先清除一個。沒有宣告任何活動。`));
      }
      // Fair-share + global budgets (route 1), checked before
      // anything is stored; a replaced window frees its hashes.
      const newHashes = hashCountOf(windowState);
      if (guildHashCount(gid, windowState.id) + newHashes
        > ACTIVITY_MAX_HASHES_PER_GUILD) {
        throw new Error(t(loc,
          `This server's activity rosters are too large (limit ${ACTIVITY_MAX_HASHES_PER_GUILD} roster entries per server across all windows); clear a window or declare a smaller roster. Nothing was declared.`,
          `這個伺服器的活動名單太大（每個伺服器所有時間窗合計上限 ${ACTIVITY_MAX_HASHES_PER_GUILD} 筆）；請先清除一個時間窗或宣告較小的名單。沒有宣告任何活動。`));
      }
      if (!replaced && totalWindows + 1 > ACTIVITY_MAX_WINDOWS_TOTAL) {
        throw new Error(t(loc,
          `The bot's activity-window capacity is full (${ACTIVITY_MAX_WINDOWS_TOTAL} windows across all servers); try again after some windows end. Nothing was declared, and no other server's window was removed.`,
          `bot 的活動時間窗容量已滿（所有伺服器合計 ${ACTIVITY_MAX_WINDOWS_TOTAL} 個）；等一些時間窗結束後再試。沒有宣告任何活動，也沒有移除其他伺服器的時間窗。`));
      }
      if (totalHashes - (replaced ? hashCountOf(replaced) : 0)
        + newHashes > ACTIVITY_MAX_HASHES_TOTAL) {
        throw new Error(t(loc,
          `The bot's activity roster capacity is full (${ACTIVITY_MAX_HASHES_TOTAL} roster entries across all servers); try again after some windows end. Nothing was declared, and no other server's window was removed.`,
          `bot 的活動名單容量已滿（所有伺服器合計 ${ACTIVITY_MAX_HASHES_TOTAL} 筆）；等一些時間窗結束後再試。沒有宣告任何活動，也沒有移除其他伺服器的時間窗。`));
      }
      // Byte-budget pre-check (audit 2027-01-01): refuse a
      // declaration whose persisted form would exceed the load
      // cap, before anything is stored.
      if (activityPath) {
        const prospective = [];
        for (const [gid2, list2] of activities) {
          for (const w of list2) {
            if (gid2 === gid && w.id === windowState.id) continue;
            prospective.push(serializeActivityWindow(w));
          }
        }
        prospective.push(serializeActivityWindow(windowState));
        const bytes = Buffer.byteLength(JSON.stringify(
          { version: BATCH_CONTEXT_VERSION, windows: prospective }),
          'utf8');
        if (bytes > byteBudget) {
          throw new Error(t(loc,
            `This activity declaration would exceed the activity file byte budget (${byteBudget}); declare a smaller roster or clear a window first. Nothing was declared.`,
            `這個活動宣告會超過活動檔位元組上限（${byteBudget}）；請宣告較小的名單或先清除一個時間窗。沒有宣告任何活動。`));
        }
      }
      if (replaced) untrackWindow(replaced);
      list.push(windowState);
      activities.set(gid, list);
      trackWindow(windowState);
      // Remember which roster kinds were declared so matching
      // never hashes candidates that cannot match (route 1).
      const kinds = new Set();
      const rosterEntries = Array.isArray(declaration.roster)
        ? declaration.roster : [];
      for (const entry of rosterEntries) {
        kinds.add(isPlainObject(entry)
          ? (entry.kind ?? declaration.rosterKind ?? 'roster')
          : (declaration.rosterKind ?? 'roster'));
      }
      if (kinds.size) {
        windowKinds.set(windowKey(gid, windowState.id), kinds);
      }
      activityDirty = true;
      persistActivity();
      return {
        id: windowState.id, guildId: gid,
        startsAtMs: windowState.startsAtMs,
        endsAtMs: windowState.endsAtMs,
        rosterCount: windowState.rosterHashes.length,
        sourceCount: windowState.sourceHashes.length,
        batchFactor: windowState.batchFactor
      };
    },
    listActivity(guildId, nowMs = Date.now()) {
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      pruneExpiredActivity(now);
      return (activities.get(String(guildId ?? '')) ?? []).map(w => ({
        id: w.id, guildId: w.guildId,
        startsAtMs: w.startsAtMs, endsAtMs: w.endsAtMs,
        active: now >= w.startsAtMs && now <= w.endsAtMs,
        rosterCount: w.rosterHashes.length,
        sourceCount: w.sourceHashes.length,
        batchFactor: w.batchFactor
      }));
    },
    clearActivity(guildId, id = null) {
      const gid = String(guildId ?? '');
      const list = activities.get(gid) ?? [];
      const kept = id == null ? [] : list.filter(w => w.id !== id);
      const removed = list.length - kept.length;
      if (removed > 0) {
        // Used-entry hashes die with the window (route 1): they
        // used to leak here and pre-consume a redeclared window.
        for (const w of list) if (!kept.includes(w)) untrackWindow(w);
        if (kept.length) activities.set(gid, kept);
        else activities.delete(gid);
        activityDirty = true;
        persistActivity();
      }
      return removed;
    },
    /**
     * Admin override (audit 2027-01-01): forget which roster
     * entries were used (all windows for the guild, or one id),
     * keeping the windows themselves. For seat/name stealing:
     * the real member can match again after a reset.
     */
    resetActivityRoster(guildId, id = null) {
      const gid = String(guildId ?? '');
      let cleared = 0;
      for (const [key, used] of [...usedRoster]) {
        if (!key.startsWith(`${gid}:`)) continue;
        if (id != null && key !== windowKey(gid, id)) continue;
        cleared += used.size;
        totalUsedHashes -= used.size;
        usedRoster.delete(key);
      }
      return cleared;
    },
    baselineStatus(guildId) {
      const state = baselines.get(String(guildId ?? ''));
      if (!state) return null;
      const joins = state.buckets.reduce((n, b) => n + b.joins, 0);
      return { guildId: state.guildId, joins, buckets: state.buckets.length };
    },
    /** Erase one guild's baseline + activity windows (delete-data). */
    deleteGuild(guildId) {
      const gid = String(guildId ?? '');
      const hadBaseline = baselines.delete(gid);
      const windows = activities.get(gid) ?? [];
      for (const w of windows) untrackWindow(w);
      const hadActivity = activities.delete(gid);
      if (hadBaseline) {
        baselineDirty = true;
        persistBaseline(Date.now(), { force: true });
      }
      if (hadActivity) {
        activityDirty = true;
        persistActivity();
      }
      return { baseline: hadBaseline, activityWindows: windows.length };
    },
    /** Force any throttled writes out (bot stop). */
    flush(nowMs = Date.now()) {
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      pruneExpiredActivity(now);
      persistBaseline(now, { force: true });
      persistActivity();
    },
    /** Delete expired activity windows + hashes now (written by Muse). */
    pruneExpiredActivity,
    /** Test/reset helper: forget RAM state, files untouched. */
    resetMemory() {
      baselines.clear();
      activities.clear();
      usedRoster.clear();
      windowKinds.clear();
      totalWindows = 0;
      totalHashes = 0;
      totalUsedHashes = 0;
      earliestWindowEndMs = Infinity;
      baselineDirty = false;
      activityDirty = false;
    },
    stats() {
      return {
        baselineGuilds: baselines.size,
        activityGuilds: activities.size,
        activityWindows: totalWindows,
        activityHashes: totalHashes,
        activityUsedHashes: totalUsedHashes,
        baselineFileEnabled: Boolean(baselinePath),
        activityFileEnabled: Boolean(activityPath)
      };
    }
  };
}
