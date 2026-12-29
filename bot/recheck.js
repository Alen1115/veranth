// VERANTH Discord bot — delayed recheck (written by Muse).
//
// A join card is a judgment made with the least information the bot
// will ever have: the account just arrived. Ten minutes later a
// cluster may have formed around it; a day later the "raid" may turn
// out to have been a class. So every join card is labelled
// provisional, and the join is re-assessed at 10 minutes, 1 hour and
// 24 hours (configurable stages, injectable timer/now for tests).
//
// Boundaries (deliberate):
//  - Rechecks only post when something material changed: a cluster
//    formed, the suggestion escalated, or an earlier warning should
//    be downgraded/withdrawn (the human-group case — admins who
//    acted on the first card must hear that it softened). Unchanged
//    rechecks are coalesced into one deduped summary per guild and
//    stage instead of one card per join (no flooding).
//  - RAM only: records hold the trimmed member payload the tracker
//    already keeps, capped per tracker; a restart forgets pending
//    rechecks (documented, never silently persisted).
//  - Shadow only, like everything else: recheck cards are advice.
//  - Cohort expiry is not exoneration (written by Muse): the cohort
//    window is 30 minutes, so at the 1h/24h stages the original
//    batch has expired out of the assessment input and coordination
//    collapses on its own. A recheck with insufficient data
//    (cohort expired, or the assessment itself failed) may only
//    maintain or escalate the earlier warning — never downgrade or
//    withdraw it — and the summary/card says the data was
//    insufficient instead of pretending the group turned benign.
import { resolveLocale, t } from './i18n.js';

export const RECHECK_STAGES_MS = Object.freeze([
  10 * 60 * 1000, // 10 minutes
  60 * 60 * 1000, // 1 hour
  24 * 60 * 60 * 1000 // 24 hours
]);
export const RECHECK_MAX_RECORDS = 5000;
// The cohort window the join assessment is computed over (see
// bot/signals.js buildCohortContext). Past it, the original batch is
// no longer in the input, so a calmer recheck score proves nothing
// about that batch (written by Muse).
export const RECHECK_COHORT_WINDOW_MS = 30 * 60 * 1000;

const ACTION_RANK = { allow: 0, challenge: 1, review: 2, block: 3 };
const rank = action => (Object.hasOwn(ACTION_RANK, action)
  ? ACTION_RANK[action] : 2);

/** Bilingual stage label: '10m' | '1h' | '24h' style, plain words. */
export function recheckStageLabel(stageMs, locale = 'en') {
  const loc = resolveLocale(locale);
  const minutes = Math.round(stageMs / 60000);
  if (minutes < 60) {
    return t(loc, `${minutes} minutes`, `${minutes} 分鐘`);
  }
  const hours = Math.round(minutes / 60);
  return t(loc, `${hours} hour${hours === 1 ? '' : 's'}`, `${hours} 小時`);
}

/**
 * Classify one recheck against the judgment admins already saw.
 * initial/current: { action, coordinationRisk, cluster }
 * current may also carry dataSufficient:false / cohortExpired:true
 * when the recheck could not actually re-measure the original
 * cohort (written by Muse): the 30-minute cohort window has
 * expired by the 1h/24h stages, or the assessment failed. Expiry
 * makes coordination collapse by construction, so treating that
 * collapse as a human group turning benign would auto-withdraw
 * real raid warnings. Insufficient data may therefore only
 * maintain or escalate a flagged warning, never downgrade or
 * withdraw it, and the outcome says so honestly.
 * Outcomes:
 *  - 'cluster-formed'  no cluster at join, cluster now (update card)
 *  - 'escalated'       suggestion rose without a new cluster
 *  - 'withdraw'        flagged -> allow (withdraw the warning)
 *  - 'downgrade'       suggestion fell, or coordination collapsed
 *                      while flagged (human-group softening)
 *  - 'insufficient-data' flagged warning held because the recheck
 *                      lacked the data to soften it (summary only,
 *                      labelled as insufficient, never as benign)
 *  - 'unchanged'       nothing material (summary only)
 * actionTo/coordinationTo are the EFFECTIVE judgment after the
 * hold; measuredActionTo/measuredCoordinationTo are what the
 * (possibly data-starved) recheck computed. effectiveCurrent is
 * what the caller must store as the new baseline: a held warning
 * keeps its earlier action/coordination/cluster, so a later stage
 * still compares against the warning admins saw instead of against
 * the collapsed score.
 */
export function classifyRecheck(initial, current) {
  const from = rank(initial?.action);
  const to = rank(current?.action);
  const coordFrom = Number.isFinite(initial?.coordinationRisk)
    ? initial.coordinationRisk : 0;
  const coordTo = Number.isFinite(current?.coordinationRisk)
    ? current.coordinationRisk : 0;
  const clusterFormed = initial?.cluster !== true
    && current?.cluster === true;
  const clusterGone = initial?.cluster === true
    && current?.cluster !== true;
  const dataSufficient = current?.dataSufficient !== false
    && current?.cohortExpired !== true;
  let outcome = 'unchanged';
  if (clusterFormed) outcome = 'cluster-formed';
  else if (to > from) outcome = 'escalated';
  else if (from >= 1 && to === 0) outcome = 'withdraw';
  else if (to < from) outcome = 'downgrade';
  else if (from >= 1 && clusterGone && coordFrom - coordTo >= 15) {
    outcome = 'downgrade';
  } else if (from >= 2 && coordFrom - coordTo >= 30) {
    outcome = 'downgrade';
  }
  // Insufficient data holds a flagged warning exactly where it was:
  // softening outcomes become an honest 'insufficient-data' hold,
  // and even a same-action recheck is labelled insufficient rather
  // than unchanged, because it could not verify the warning either
  // way. Escalation/cluster formation is positive new evidence and
  // still goes through (flagged via dataSufficient for the card).
  const heldDueToInsufficientData = !dataSufficient && from >= 1
    && outcome !== 'cluster-formed' && outcome !== 'escalated';
  if (heldDueToInsufficientData) outcome = 'insufficient-data';
  const effectiveCurrent = heldDueToInsufficientData
    ? {
        action: initial?.action ?? null,
        coordinationRisk: coordFrom,
        cluster: initial?.cluster === true
      }
    : {
        action: current?.action ?? null,
        coordinationRisk: coordTo,
        cluster: current?.cluster === true
      };
  return {
    outcome,
    clusterFormed,
    clusterGone,
    dataSufficient,
    heldDueToInsufficientData,
    actionFrom: initial?.action ?? null,
    actionTo: effectiveCurrent.action,
    measuredActionTo: current?.action ?? null,
    coordinationFrom: coordFrom,
    coordinationTo: effectiveCurrent.coordinationRisk,
    measuredCoordinationTo: coordTo,
    effectiveCurrent,
    // Material outcomes get their own card; unchanged and
    // insufficient-data holds are summary-only (no per-join flood
    // for a warning that did not change).
    material: outcome !== 'unchanged' && outcome !== 'insufficient-data'
  };
}

/**
 * Recheck scheduler: one timer for the whole tracker (never one per
 * join — a raid must not become a timer flood), injectable timer and
 * clock for tests. Records are opaque except { key, guildId,
 * joinedAtMs, stageIndex }; onDue(record, stageMs, nowMs) is awaited
 * per due record, then the record advances to its next stage or is
 * dropped after the last one.
 */
export function createRecheckScheduler({
  enabled = true,
  stagesMs = RECHECK_STAGES_MS,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  now = Date.now,
  onDue = null,
  maxRecords = RECHECK_MAX_RECORDS,
  log = null
} = {}) {
  const stages = (Array.isArray(stagesMs) ? stagesMs : RECHECK_STAGES_MS)
    .filter(v => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b)
    .slice(0, 8);
  const cap = Number.isInteger(maxRecords) && maxRecords >= 1
    ? maxRecords : RECHECK_MAX_RECORDS;
  const records = new Map(); // key -> record (insertion order = LRU)
  let timer = null;
  let running = null;
  let stopped = false;
  const nowMs = () => {
    try {
      const n = typeof now === 'function' ? now() : Date.now();
      return Number.isFinite(n) ? n : Date.now();
    } catch { return Date.now(); }
  };
  const dueAt = record => record.joinedAtMs + stages[record.stageIndex];

  function arm() {
    if (!enabled || stopped || timer || !records.size || !stages.length) {
      return;
    }
    let next = Infinity;
    for (const record of records.values()) {
      next = Math.min(next, dueAt(record));
    }
    const delay = Math.max(0, Math.min(next - nowMs(), 2 ** 31 - 1));
    timer = setTimeoutImpl(() => {
      timer = null;
      runDue(nowMs()).catch(() => {});
    }, delay);
    timer?.unref?.();
  }
  function disarm() {
    if (timer) clearTimeoutImpl(timer);
    timer = null;
  }

  /** Run every record whose stage is due at `atMs`. */
  function runDue(atMs = nowMs()) {
    if (running) return running;
    const at = Number.isFinite(atMs) ? atMs : nowMs();
    running = (async () => {
      const results = [];
      // Process every stage due by `at` (a long sleep / clock jump
      // must not strand later stages). Each pass snapshots due
      // records first: onDue may schedule new joins. Every record
      // advances one stage per pass and stages are finite, so this
      // terminates.
      for (;;) {
      const due = [...records.values()]
        .filter(r => dueAt(r) <= at)
        .sort((a, b) => dueAt(a) - dueAt(b));
      if (!due.length) break;
      for (const record of due) {
        if (!records.has(record.key)) continue; // cancelled mid-run
        const stageMs = stages[record.stageIndex];
        let result = null;
        try {
          result = typeof onDue === 'function'
            ? await onDue(record, stageMs, at) : null;
        } catch {
          // One bad recheck must not lose the rest of the queue.
          if (typeof log === 'function') {
            try { log('[VERANTH] A delayed recheck failed; continuing.'); }
            catch { /* logging never breaks the scheduler */ }
          }
        }
        results.push({ key: record.key, stageMs, result });
        if (!records.has(record.key)) continue;
        record.stageIndex += 1;
        if (record.stageIndex >= stages.length) {
          records.delete(record.key);
        }
      }
      }
      arm();
      return results;
    })();
    // Clear the in-flight marker without swallowing the result.
    running.then(() => { running = null; },
      () => { running = null; });
    return running;
  }

  return {
    enabled: Boolean(enabled && stages.length),
    stagesMs: [...stages],
    /** Schedule (or replace) one join's rechecks. False when off/full. */
    schedule(record) {
      if (!enabled || stopped || !stages.length || !record?.key
        || !Number.isFinite(record.joinedAtMs)) return false;
      if (records.has(record.key)) records.delete(record.key);
      while (records.size >= cap) {
        records.delete(records.keys().next().value); // evict oldest
      }
      records.set(record.key, { ...record, stageIndex: 0 });
      disarm();
      arm();
      return true;
    },
    cancel(key) {
      const had = records.delete(key);
      if (had) { disarm(); arm(); }
      return had;
    },
    cancelGuild(guildId) {
      let removed = 0;
      for (const [key, record] of records) {
        if (String(record.guildId ?? '') === String(guildId ?? '')) {
          records.delete(key);
          removed++;
        }
      }
      if (removed) { disarm(); arm(); }
      return removed;
    },
    runDue,
    pendingCount() { return records.size; },
    nextDueMs() {
      if (!records.size || !stages.length) return null;
      return Math.min(...[...records.values()].map(dueAt));
    },
    stop() {
      stopped = true;
      disarm();
    },
    reset() {
      disarm();
      records.clear();
      stopped = false;
    }
  };
}

/**
 * Summary dedupe: identical guild+stage summaries (same outcome
 * counts and same account set) are posted at most once per window,
 * so repeated flushes or replayed stages cannot flood the channel.
 */
export function createSummaryDeduper({ windowMs = 60 * 60 * 1000 } = {}) {
  const seen = new Map(); // signature -> postedAtMs
  return {
    /** True when this summary is new and may post (records it). */
    claim(signature, nowMs = Date.now()) {
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      const at = seen.get(signature);
      if (at != null && now - at < windowMs) return false;
      seen.set(signature, now);
      if (seen.size > 1000) {
        for (const [key, value] of seen) {
          if (now - value >= windowMs) seen.delete(key);
        }
      }
      return true;
    },
    reset() { seen.clear(); }
  };
}
