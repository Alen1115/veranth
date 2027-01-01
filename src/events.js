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
  validateEvent, VeranthValidationError, snapshotObject,
  isIsoTimestampString, sanitizeErrorText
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
  try { opts = snapshotObject(options, 16, ['now']); } catch {
    throw new VeranthValidationError(
      [{ path: 'options', message: 'input could not be read (getter/proxy threw)' }]);
  }
  if (!opts) {
    throw new VeranthValidationError([{ path: 'options', message: 'too many fields' }]);
  }
  for (const key of Object.keys(opts)) {
    if (key !== 'now') {
      throw new VeranthValidationError(
        [{ path: `options.${sanitizeErrorText(String(key).slice(0, 64))}`, message: 'unknown option' }]);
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
  // Calendar-day age (audit round 4): activeDays counts distinct UTC
  // calendar days, so age must use the same unit. Elapsed-24h floor
  // age let activeDays exceed accountAgeDays + 1 (created 23:59,
  // active three calendar days within 25 hours), and the aggregate
  // output was then rejected by our own validateAccountSignals.
  const dayOf = ts => Math.floor(ts / 86400000);
  const accountAgeDays = Math.min(36525,
    Math.max(0, dayOf(effectiveNow) - dayOf(firstTs)));
  // Clamp as a belt-and-braces invariant (future-event clock skew
  // across midnight): aggregate output must always pass validation.
  const activeDays = Math.min(accountAgeDays + 1,
    new Set(sortedTs.map(dayOf)).size);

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

  /* Share denominators + evidence preservation (audit round 4 +
     2027-01-01): a mode share over only the metadata-bearing events
     is dilution-blind in one direction (3 template events among
     10000 posts read as contentSimilarity 1.0), and a share over
     all relevant events is dilution-blind in the other (10
     concentrated template/target/beneficiary posts followed by 100
     benign posts read as omitted or 0.09 — benign volume erased
     concentrated harm evidence). Shares therefore combine three
     views and keep the strongest:
       overall  modal count / relevant events (the honest share)
       windowed best modal share inside any 20-relevant-event
                window containing >= 5 modal events (concentrated
                bursts survive later benign volume)
       count    a graded floor from the modal count itself
                (>= 5 modal events: count/(count+20), capped 0.5),
                so repeated identical evidence cannot wash to ~0
     Omission still applies when evidence is truly sparse: fewer
     than 3 bearing events, or coverage under 10% with no
     concentrated/count evidence (3 templates among 10000 posts
     stays omitted, not 1.0 and not a count floor). */
  const relevantEvents = (field, types) => sorted.filter(
    e => types.includes(e.type) || e.metadata[field]);
  const shareSignal = (field, types) => {
    const relevant = relevantEvents(field, types);
    const values = relevant.map(e => e.metadata[field]).filter(Boolean);
    if (values.length < 3 || relevant.length === 0) return null;
    const mode = modeOf(values);
    const overall = mode.count / relevant.length;
    let windowed = 0;
    if (mode.count >= 5) {
      const W = 20;
      let inWindow = 0;
      for (let i = 0; i < relevant.length; i++) {
        if (relevant[i].metadata[field] === mode.value) inWindow += 1;
        if (i >= W && relevant[i - W].metadata[field] === mode.value) {
          inWindow -= 1;
        }
        // Full windows only: a growing partial window at the start
        // would read the first 10 concentrated events as share 1.0
        // regardless of what follows.
        if (i + 1 >= W && inWindow >= 5) {
          windowed = Math.max(windowed, inWindow / W);
        }
      }
    }
    const countFloor = mode.count >= 5
      ? Math.min(0.5, mode.count / (mode.count + 20)) : 0;
    if (values.length / relevant.length < 0.1
        && windowed === 0 && countFloor === 0) return null;
    return round2(Math.max(overall, windowed, countFloor));
  };
  const GOAL_TYPES = ['content.posted', 'invite.sent', 'reward.claimed',
    'agent.action'];

  const templates = sorted.map(e => e.metadata.templateId).filter(Boolean);
  const templateMode = modeOf(templates);
  const contentSimilarity = shareSignal('templateId', ['content.posted']);
  if (contentSimilarity !== null) {
    signals.contentSimilarity = contentSimilarity;
  } else {
    omit('contentSimilarity');
  }

  const goalCoordination = shareSignal('targetId', GOAL_TYPES);
  if (goalCoordination !== null) {
    signals.goalCoordinationScore = goalCoordination;
  } else {
    omit('goalCoordinationScore');
  }
  // Beneficiary concentration is separate evidence from goal targeting;
  // it is only computed from explicit beneficiaryId metadata so the
  // same targetId share is not double-counted as two signals.
  const beneficiaryConcentration = shareSignal('beneficiaryId', GOAL_TYPES);
  if (beneficiaryConcentration !== null) {
    signals.beneficiaryConcentration = beneficiaryConcentration;
  } else {
    omit('beneficiaryConcentration');
  }

  const agentActions = sorted.filter(e => e.type === 'agent.action');
  if (agentActions.length > 0) {
    const outOfScope = agentActions.filter(e => e.metadata.inScope === false).length;
    /* Scope violations are harm counts, not just shares (audit
       2027-01-01): 1 out-of-scope action among 99 in-scope read as
       0.01 — diluted to nothing. Keep the strongest of the overall
       share, the best 20-action window share, and a graded count
       floor (1 violation ~0.18, saturating ~0.45): a single mistake
       in a long clean history stays well under challenge/review
       scope thresholds, but it no longer vanishes, and repeated
       violations cannot be washed out by benign volume. */
    let windowedScope = 0;
    let inWindow = 0;
    for (let i = 0; i < agentActions.length; i++) {
      if (agentActions[i].metadata.inScope === false) inWindow += 1;
      if (i >= 20 && agentActions[i - 20].metadata.inScope === false) {
        inWindow -= 1;
      }
      if (agentActions.length <= 20 || i + 1 >= 20) {
        windowedScope = Math.max(windowedScope,
          inWindow / Math.min(agentActions.length, 20));
      }
    }
    const countFloor = outOfScope > 0
      ? 0.45 * (1 - Math.exp(-outOfScope / 2)) : 0;
    signals.scopeViolationScore = round2(Math.max(
      outOfScope / agentActions.length, windowedScope, countFloor));
  } else {
    omit('scopeViolationScore');
  }

  /* verificationLevel provenance (audit 2027-01-01): latest-wins let
     one final event upgrade an account to community vouching with
     no corroboration. The first observation sets the level; after
     that, a change (up or down) requires two consecutive
     observations of the new level. A single stray/forged event in
     the stream cannot move verification either way. */
  signals.verificationLevel = (() => {
    let current = null;
    let pending = null;
    let pendingCount = 0;
    for (const e of sorted) {
      const level = e.metadata.verificationLevel;
      if (!level) continue;
      if (current === null) { current = level; continue; }
      if (level === current) { pending = null; pendingCount = 0; continue; }
      if (level === pending) {
        pendingCount += 1;
        if (pendingCount >= 2) {
          current = level; pending = null; pendingCount = 0;
        }
      } else {
        pending = level; pendingCount = 1;
      }
    }
    return current ?? 'none';
  })();
  /* Harm counts are lifetime counts over the supplied events and
     are never diluted by benign volume. A count is emitted only
     when its observation system actually appears in the events
     (audit 2027-01-01 join-only fix): with no report.filed events,
     reportsUpheld is omitted — a pipeline-filled 0 must not read
     as measured harm evidence or unlock block. Report events with
     none upheld emit a measured 0. Same for appeals. */
  const reportEvents = sorted.filter(e => e.type === 'report.filed');
  if (reportEvents.length > 0) {
    signals.reportsUpheld = reportEvents.filter(
      e => e.metadata.reportUpheld === true).length;
  } else {
    omit('reportsUpheld');
  }
  const appealEvents = sorted.filter(e => e.type === 'appeal.submitted');
  if (appealEvents.length > 0) {
    signals.appealsApproved = appealEvents.filter(
      e => e.metadata.appealApproved === true).length;
    signals.appealsRejected = appealEvents.filter(
      e => e.metadata.appealApproved === false).length;
  } else {
    omit('appealsApproved');
    omit('appealsRejected');
  }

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

  /* Group assignment minimum share (audit round 4) + count floor
     (audit 2027-01-01): one stray group id among 100 events used to
     assign cluster membership, so activity groups require the modal
     value on at least 10% of all events, at least 25% of
     field-bearing events, and at least 2 occurrences (3 for content
     templates). But share-only assignment is dilutable: 10
     concentrated template posts followed by 100 benign posts lost
     their content group entirely. A modal count >= 10 with >= 25%
     of bearing events therefore assigns the group regardless of
     total share — concentrated evidence survives benign volume,
     while a stray or sparse minority still does not assign.
     hashGroup is an identity attribute, not an activity share —
     exports commonly stamp hashedNetworkId only on
     account.created — so it requires a strict majority of
     hash-bearing observations instead of a share of all events;
     a single signup observation still assigns, but 1 farm-hash
     observation among many own-network observations does not. */
  const groupMode = (field, { minCount = 2, minTotalShare = 0.1,
      minBearingShare = 0.25 } = {}) => {
    const values = sorted.map(e => e.metadata[field]).filter(Boolean);
    if (values.length === 0) return null;
    const mode = modeOf(values);
    if (mode.count < minCount) return null;
    if (mode.count >= 10) return mode.value; // concentrated count floor
    if (mode.count / values.length < minBearingShare) return null;
    if (mode.count / sorted.length < minTotalShare) return null;
    return mode.value;
  };
  const hashValues = sorted.map(e => e.metadata.hashedNetworkId).filter(Boolean);
  const hashMode = modeOf(hashValues);
  const hashGroup = hashMode && hashMode.count / hashValues.length > 0.5
    ? hashMode.value : null;
  const contentGroupValue = templateMode && templateMode.count >= 3 &&
      (templateMode.count >= 10 ||
        (templateMode.count / templates.length >= 0.25 &&
         templateMode.count / sorted.length >= 0.1))
    ? `template:${templateMode.value}` : null;

  return {
    accountId,
    eventCount: sorted.length,
    signals,
    missingSignals,
    groups: {
      hashGroup,
      // Content group only when one template actually repeats (>=3)
      // at a meaningful share, and it is the most frequent template,
      // not merely the first.
      contentGroup: contentGroupValue,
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
      'beneficiaryConcentration requires beneficiaryId metadata; targetId alone only feeds goalCoordinationScore.',
      'accountAgeDays/activeDays are UTC calendar days; template/target/beneficiary shares keep the strongest of overall, windowed, and count-floor evidence so benign volume cannot erase concentrated evidence, and are omitted only when truly sparse; group ids require a minimum share or a concentrated count floor (hashGroup: majority of hash observations); reportsUpheld/appeals are omitted when no report/appeal events were observed; verificationLevel changes require two consecutive observations.'
    ]
  };
}
