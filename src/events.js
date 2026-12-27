// Prototype event -> signal aggregation.
//
// This is deliberately small: it shows how a platform could turn its own
// events into VERANTH signals. It is NOT a feature store, stream processor,
// or cross-account graph builder. Cross-account signals (shared hash cluster
// size, network clustering, long-window coordination) still come from the
// integrating platform, which owns the underlying data and consent basis.
//
// AUDIT FIXES (2026-12-27, M17): missing evidence is now OMITTED (and
// listed in `missingSignals`, lowering completeness) instead of being
// filled with benign-looking defaults. Group ids use the mode (most
// frequent value), entropy needs enough events to mean anything,
// beneficiary concentration needs its own beneficiaryId evidence
// instead of double-counting targetId, and `now` / verificationLevel
// are validated instead of producing NaN / garbage output.
import {
  validateEvent, VeranthValidationError, snapshotObject, isIsoTimestampString
} from './validate.js';
import { computeDataCompleteness } from './engine.js';

const clamp01 = v => Math.min(1, Math.max(0, v));
const MAX_EVENTS = 10000;
const round2 = v => Math.round(v * 100) / 100;

/** Most frequent value + its share, or null for an empty list. */
function modeOf(values) {
  if (values.length === 0) return null;
  const counts = new Map();
  let best = null;
  let bestCount = 0;
  for (const v of values) {
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (c > bestCount) { best = v; bestCount = c; }
  }
  return { value: best, count: bestCount, share: bestCount / values.length };
}

/**
 * Aggregate one account's events into prototype signals + group ids.
 * Events must all belong to the same accountId.
 * Recognized metadata (all optional, already-minimized/hashed by caller):
 *   verificationLevel, hashedNetworkId, templateId, targetId,
 *   beneficiaryId, syncGroupId, goalGroupId, longWindowGroupId,
 *   inScope (agent.action), reportUpheld (report.filed),
 *   appealApproved (appeal.submitted)
 * Signals that cannot be measured from the given events are omitted
 * (see `missingSignals`); the engine treats omission as lower
 * completeness/confidence, never as evidence of innocence.
 * options.now: ISO string | epoch ms | Date. When omitted, the latest
 * event time is used for account age and dataFreshness is omitted.
 */
export function aggregateEvents(events, options = {}) {
  let eventsLength;
  try { eventsLength = Array.isArray(events) ? events.length : -1; }
  catch { eventsLength = -1; }
  if (eventsLength <= 0) {
    throw new VeranthValidationError([{ path: 'events', message: 'must be a non-empty array' }]);
  }
  if (eventsLength > MAX_EVENTS) {
    throw new VeranthValidationError([{
      path: 'events',
      message: `at most ${MAX_EVENTS} events per aggregation; window the events first`
    }]);
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new VeranthValidationError([{ path: 'options', message: 'must be an object' }]);
  }
  let opts;
  try { opts = snapshotObject(options, 16); } catch {
    throw new VeranthValidationError(
      [{ path: 'options', message: 'input could not be read (getter/proxy threw)' }]);
  }
  if (!opts) {
    throw new VeranthValidationError([{ path: 'options', message: 'too many fields' }]);
  }
  for (const key of Object.keys(opts)) {
    if (key !== 'now') {
      throw new VeranthValidationError(
        [{ path: `options.${String(key).slice(0, 64)}`, message: 'unknown option' }]);
    }
  }
  let now = null;
  if (opts.now !== undefined) {
    now = opts.now instanceof Date ? opts.now.getTime()
      : (typeof opts.now === 'number' ? opts.now
        : (isIsoTimestampString(opts.now) ? Date.parse(opts.now) : NaN));
    if (!Number.isFinite(now) || now < 0 || now > 4102444800000) {
      throw new VeranthValidationError([{
        path: 'options.now', message: 'must be a valid ISO-8601 string, epoch ms, or Date'
      }]);
    }
  }
  let eventList;
  try { eventList = Array.from(events); } catch {
    throw new VeranthValidationError(
      [{ path: 'events', message: 'input could not be read (getter/proxy threw)' }]);
  }
  const validatedAll = eventList.map((e, i) => {
    const r = validateEvent(e);
    if (!r.ok) {
      throw new VeranthValidationError(r.errors.map(err => ({ ...err, path: `events[${i}].${err.path}` })));
    }
    return r.value;
  });
  return aggregateValidatedEvents(validatedAll, now);
}

/** Internal: aggregate events already normalized by validateEvent.
 *  The SDK entry point pre-validates with its metadata whitelist and
 *  calls this directly, so each event is validated exactly once
 *  instead of twice. `now` is epoch ms or null. */
export function aggregateValidatedEvents(validatedAll, now) {
  const accountId = validatedAll[0].accountId;
  if (validatedAll.some(e => e.accountId !== accountId)) {
    throw new VeranthValidationError([{ path: 'events', message: 'all events must share one accountId' }]);
  }
  // Exact duplicate rows (same type/timestamp/metadata) are export
  // duplication, not independent evidence: counting them inflated
  // appealsApproved/reportsUpheld and cadence/entropy. Dedupe them.
  const seenEvents = new Set();
  const validated = [];
  let duplicatesRemoved = 0;
  for (const e of validatedAll) {
    // Metadata keys are a small whitelist; a sorted join is a stable
    // dedupe key without JSON.stringify per event.
    const md = e.metadata;
    const key = e.type + '\0' + e.timestamp + '\0' +
      Object.keys(md).sort().map(k => k + '=' + md[k]).join('\0');
    if (seenEvents.has(key)) { duplicatesRemoved += 1; continue; }
    seenEvents.add(key);
    validated.push(e);
  }
  // Parse each timestamp exactly once and sort numerically (the old
  // comparator re-parsed both sides on every comparison).
  const stamped = validated.map(e => ({ e, ts: Date.parse(e.timestamp) }));
  stamped.sort((a, b) => a.ts - b.ts);
  const sorted = stamped.map(x => x.e);
  const sortedTs = stamped.map(x => x.ts);
  const latestTs = sortedTs[sortedTs.length - 1];
  // Future events relative to a caller-supplied now are contradictory
  // data (clock/export bug or forgery), not fresh activity: reject
  // beyond a small clock-skew allowance instead of reporting
  // dataFreshness 1 for events that have not happened.
  if (now !== null && latestTs > now + 5 * 60000) {
    throw new VeranthValidationError([{ path: 'events',
      message: 'events must not be in the future relative to options.now' }]);
  }
  const effectiveNow = now ?? latestTs;
  const createdEvents = sorted.filter(e => e.type === 'account.created');
  if (createdEvents.length > 1) {
    throw new VeranthValidationError([{ path: 'events',
      message: 'multiple distinct account.created events for one account' }]);
  }
  const created = createdEvents[0];
  const firstTs = created ? Date.parse(created.timestamp) : sortedTs[0];
  if (created && sortedTs[0] < firstTs) {
    throw new VeranthValidationError([{ path: 'events',
      message: 'events must not precede account.created' }]);
  }
  const accountAgeDays = Math.min(36525,
    Math.max(0, Math.floor((effectiveNow - firstTs) / 86400000)));
  const activeDays = new Set(sortedTs.map(ts => Math.floor(ts / 86400000))).size;

  const signals = { accountAgeDays, activeDays };
  const missingSignals = [];
  const omit = field => missingSignals.push(field);

  // Cadence regularity: low coefficient of variation of inter-event gaps
  // looks machine-regular. Needs >= 4 gaps to say anything; otherwise
  // the signal is omitted, not filled with a neutral-looking default.
  const gaps = [];
  for (let i = 1; i < sortedTs.length; i++) {
    gaps.push(sortedTs[i] - sortedTs[i - 1]);
  }
  if (gaps.length >= 4) {
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
    const cv = mean > 0 ? sd / mean : 0;
    signals.cadenceRegularity = round2(clamp01(1 - Math.min(1, cv)));
  } else {
    omit('cadenceRegularity');
  }

  // Behavior entropy from event-type mix. With very few events the mix
  // is meaningless (one event would read as entropy 0 = "machine-like"),
  // so it is omitted until there are at least 5 events.
  if (sorted.length >= 5) {
    const typeMode = modeOf(sorted.map(e => e.type));
    signals.behaviorEntropy = round2(clamp01(1 - typeMode.share));
  } else {
    omit('behaviorEntropy');
  }

  const templates = sorted.map(e => e.metadata.templateId).filter(Boolean);
  const templateMode = modeOf(templates);
  if (templates.length >= 3) {
    signals.contentSimilarity = round2(templateMode.share);
  } else {
    omit('contentSimilarity');
  }

  const targets = sorted.map(e => e.metadata.targetId).filter(Boolean);
  const targetMode = modeOf(targets);
  if (targets.length >= 3) {
    signals.goalCoordinationScore = round2(targetMode.share);
  } else {
    omit('goalCoordinationScore');
  }
  // Beneficiary concentration is separate evidence from goal targeting;
  // it is only computed from explicit beneficiaryId metadata so the
  // same targetId share is not double-counted as two signals.
  const beneficiaries = sorted.map(e => e.metadata.beneficiaryId).filter(Boolean);
  if (beneficiaries.length >= 3) {
    signals.beneficiaryConcentration = round2(modeOf(beneficiaries).share);
  } else {
    omit('beneficiaryConcentration');
  }

  const agentActions = sorted.filter(e => e.type === 'agent.action');
  if (agentActions.length > 0) {
    const outOfScope = agentActions.filter(e => e.metadata.inScope === false).length;
    signals.scopeViolationScore = round2(outOfScope / agentActions.length);
  } else {
    omit('scopeViolationScore');
  }

  // verificationLevel is validated by validateEvent; latest wins.
  signals.verificationLevel = [...sorted].reverse()
    .map(e => e.metadata.verificationLevel).find(Boolean) ?? 'none';
  // Observed counts: zero here is a measurement, not a guess.
  signals.reportsUpheld = sorted.filter(
    e => e.type === 'report.filed' && e.metadata.reportUpheld === true).length;
  signals.appealsApproved = sorted.filter(
    e => e.type === 'appeal.submitted' && e.metadata.appealApproved === true).length;
  signals.appealsRejected = sorted.filter(
    e => e.type === 'appeal.submitted' && e.metadata.appealApproved === false).length;

  // Cross-account signals cannot be derived from one account's events.
  omit('sharedHashClusterSize');
  omit('networkClustering');
  omit('syncScore');

  // Freshness only when the caller tells us what "now" is; otherwise we
  // would be inventing it from the latest event.
  if (now !== null) {
    const ageDays = Math.max(0, (now - latestTs) / 86400000);
    signals.dataFreshness = round2(clamp01(Math.exp(-ageDays / 14)));
  } else {
    omit('dataFreshness');
  }

  // Completeness: field coverage capped by event volume. The engine
  // additionally takes min(reported, computed), so this cannot inflate.
  signals.dataCompleteness = round2(Math.min(
    computeDataCompleteness(signals), Math.min(1, sorted.length / 40)));

  const groupMode = field => {
    const values = sorted.map(e => e.metadata[field]).filter(Boolean);
    return values.length > 0 ? modeOf(values).value : null;
  };

  return {
    accountId,
    eventCount: sorted.length,
    signals,
    missingSignals,
    groups: {
      hashGroup: groupMode('hashedNetworkId'),
      // Content group only when one template actually repeats (>=3),
      // and it is the most frequent template, not merely the first.
      contentGroup: templateMode && templateMode.count >= 3
        ? `template:${templateMode.value}` : null,
      syncGroup: groupMode('syncGroupId'),
      goalGroup: groupMode('goalGroupId'),
      longWindowGroup: groupMode('longWindowGroupId')
    },
    notes: [
      ...(duplicatesRemoved > 0
        ? [`Removed ${duplicatesRemoved} exact duplicate event row(s); duplicates are not independent evidence.`]
        : []),
      'Prototype aggregation only; cross-account signals remain platform-supplied.',
      'Unmeasurable signals are omitted (see missingSignals) and lower completeness; they are not filled with benign defaults.',
      'beneficiaryConcentration requires beneficiaryId metadata; targetId alone only feeds goalCoordinationScore.'
    ]
  };
}
