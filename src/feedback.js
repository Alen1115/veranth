// Appeal / human-label feedback loop (IMPROVEMENTS #18).
//
// Trial data is useless for calibration unless human decisions flow back
// in a structured form. This module is that intake: validate + normalize
// one feedback record, summarize a set of records into observed
// precision/recall and appeal rates, and convert appeal outcomes back
// into `appeal.submitted` events for aggregateEvents().
//
// Boundaries (deliberate):
// - Records carry ids and enums only — no free-text notes, no raw
//   identifiers beyond the platform's own accountId. Unknown fields
//   are ignored unread (never stored or echoed; red-team M2
//   residual — enumerating an attacker-sized record to reject them
//   costs O(keys) per call), so personal data cannot ride along by
//   accident. A private-key-shaped field name still errors loudly.
// - Summaries NEVER change thresholds automatically. They report what
//   humans decided and suggest a human look; applying a change stays a
//   reviewed, explicit act (shadow first).
// - An approved appeal resolves that account to allow; a rejected appeal
//   keeps the original recommendation. Appeal handling never escalates
//   an account beyond its original recommendation (never to block).
import { randomUUID } from 'node:crypto';
import { VERANTH_API_VERSION, resolveLocale } from './engine.js';
import {
  VeranthValidationError, errorCodeFor, isSafeIdentifier,
  isIsoTimestampString, snapshotObject, normalizeNfc,
  findPrivateKeyFieldName, sanitizeErrorText
} from './validate.js';

export const FEEDBACK_SOURCES = Object.freeze(['appeal', 'manual-review', 'label']);
export const HUMAN_LABELS = Object.freeze([
  'confirmed-abuse', 'confirmed-legit', 'authorized-agent', 'ambiguous', 'unknown'
]);
export const APPEAL_OUTCOMES = Object.freeze(
  ['approved', 'rejected', 'pending', 'none']);
const ACTIONS = ['allow', 'challenge', 'review', 'block'];
const RECORD_FIELDS = new Set([
  'apiVersion', 'id', 'accountId', 'source', 'recommendedAction',
  'humanLabel', 'appealOutcome', 'clusterId', 'decidedAt'
]);
export const MAX_FEEDBACK_RECORDS = 10000;
export const MAX_FEEDBACK_SUMMARY_RECORDS = 100000;

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const err = (path, message) => ({ path, message, code: errorCodeFor(path, message) });

/** Locale for human-readable feedback text (written by Muse):
 *  'en' by default, 'zh-TW' for Traditional Chinese. Unknown option
 *  keys and unsupported locales are loud validation errors. */
function feedbackLocale(rawOptions) {
  if (rawOptions === undefined) return 'en';
  if (!isObject(rawOptions)) {
    throw new VeranthValidationError([err('options', 'must be an object')]);
  }
  let snap;
  try { snap = snapshotObject(rawOptions, 16, ['locale']); } catch {
    throw new VeranthValidationError(
      [err('options', 'input could not be read (getter/proxy threw)')]);
  }
  if (!snap) {
    throw new VeranthValidationError([err('options', 'too many fields')]);
  }
  for (const key of Object.keys(snap)) {
    if (key !== 'locale') {
      throw new VeranthValidationError(
        [err(`options.${sanitizeErrorText(String(key).slice(0, 64))}`,
          'unknown option (allowed: locale)')]);
    }
  }
  try {
    return resolveLocale(snap.locale, 'en');
  } catch {
    throw new VeranthValidationError(
      [err('options.locale', "must be 'en' or 'zh-TW'")]);
  }
}

/**
 * Validate + normalize one feedback record.
 * Required: accountId, recommendedAction (what VERANTH recommended).
 * At least one human signal is required: humanLabel (not 'unknown') or
 * appealOutcome approved/rejected — an empty record teaches nothing.
 */
export function validateFeedbackRecord(rawInput) {
  try {
    return validateFeedbackRecordInner(rawInput);
  } catch {
    return { ok: false, warnings: [], value: null,
      errors: [err('feedback', 'input could not be read (getter/proxy threw)')] };
  }
}
function validateFeedbackRecordInner(rawInput) {
  const errors = [];
  if (!isObject(rawInput)) {
    return { ok: false, errors: [err('feedback', 'must be an object')], warnings: [], value: null };
  }
  // Known-fields-only snapshot (red-team M2 residual, written by
  // Muse): unknown feedback fields are ignored unread — never
  // stored or echoed, so free text / personal data still cannot
  // ride along — instead of enumerated for rejection, which cost
  // O(keys) on an attacker-sized record. A misspelled field drops
  // that field silently (a missing human signal then errors as
  // required, the safe direction); check names against the
  // schema/SDK types. A private-key-shaped field name still
  // errors loudly via the fixed-name probe.
  const input = snapshotObject(rawInput, 64, [...RECORD_FIELDS],
    { knownOnly: true });
  if (!input) {
    return { ok: false, errors: [err('feedback', 'too many fields')],
      warnings: [], value: null };
  }
  const pkName = findPrivateKeyFieldName(rawInput);
  if (pkName) {
    errors.push(err(pkName,
      'private key material must never be sent in a feedback record; remove it and rotate the key if it left your server'));
  }
  if (input.apiVersion !== undefined && input.apiVersion !== VERANTH_API_VERSION) {
    // Never String() an untrusted value into the message: a hostile
    // toString could throw or forge log content.
    errors.push(err('apiVersion',
      `must be "${VERANTH_API_VERSION}" when present`));
  }
  if (!isSafeIdentifier(input.accountId, 128)) {
    errors.push(err('accountId',
      'required non-empty string (max 128 chars, no control/invisible characters or formula-leading character)'));
  }
  // id: null is the normalized "no caller id" value this module
  // itself emits, so it must round-trip (validate -> store/summarize
  // -> validate) instead of failing its own output.
  if (input.id !== undefined && input.id !== null &&
      !isSafeIdentifier(input.id, 128)) {
    errors.push(err('id',
      'must be a non-empty string (max 128 chars, no control/invisible characters or formula-leading character) or null'));
  }
  const source = input.source ?? 'label';
  if (!FEEDBACK_SOURCES.includes(source)) {
    errors.push(err('source', `must be one of ${FEEDBACK_SOURCES.join('|')}`));
  }
  if (!ACTIONS.includes(input.recommendedAction)) {
    errors.push(err('recommendedAction', `must be one of ${ACTIONS.join('|')}`));
  }
  const humanLabel = input.humanLabel ?? 'unknown';
  if (!HUMAN_LABELS.includes(humanLabel)) {
    errors.push(err('humanLabel', `must be one of ${HUMAN_LABELS.join('|')}`));
  }
  const appealOutcome = input.appealOutcome ?? 'none';
  if (!APPEAL_OUTCOMES.includes(appealOutcome)) {
    errors.push(err('appealOutcome', `must be one of ${APPEAL_OUTCOMES.join('|')}`));
  }
  if (humanLabel === 'unknown' && !['approved', 'rejected'].includes(appealOutcome)) {
    errors.push(err('humanLabel',
      'a record needs a human signal: humanLabel or an approved/rejected appealOutcome'));
  }
  if (input.clusterId !== undefined && input.clusterId !== null &&
      !isSafeIdentifier(input.clusterId, 256)) {
    errors.push(err('clusterId',
      'must be a non-empty string (max 256 chars, no control/invisible characters) or null'));
  }
  let decidedAt = null;
  if (input.decidedAt !== undefined && input.decidedAt !== null) {
    const ms = typeof input.decidedAt === 'number' ? input.decidedAt
      : (isIsoTimestampString(input.decidedAt) ? Date.parse(input.decidedAt) : NaN);
    if (!Number.isFinite(ms) || ms < 0 || ms > 4102444800000) {
      errors.push(err('decidedAt', 'must be an ISO-8601 timestamp within 1970-01-01..2100-01-01'));
    } else if (ms > Date.now() + 48 * 3600000) {
      // 48h allowance: timezone/date-line confusion on a human decision
      // timestamp is plausible; weeks in the future is not.
      errors.push(err('decidedAt', 'must not be in the future'));
    } else {
      decidedAt = new Date(ms).toISOString();
    }
  }
  if (errors.length > 0) return { ok: false, errors, warnings: [], value: null };
  return {
    ok: true, errors: [], warnings: [],
    value: {
      apiVersion: VERANTH_API_VERSION,
      id: input.id ?? null,
      accountId: input.accountId,
      source,
      recommendedAction: input.recommendedAction,
      humanLabel,
      appealOutcome,
      clusterId: input.clusterId ?? null,
      decidedAt
    }
  };
}

/**
 * Resolve an assessment against an appeal outcome. Approved -> allow
 * (the human overruled us); rejected/pending/none -> original
 * recommendation unchanged. Never escalates, never blocks on appeal.
 * options.locale ('en' default, or 'zh-TW') selects the language of
 * the appended appeal-approved reason text.
 */
export function applyAppealOutcome(rawAssessment, appealOutcome, rawOptions) {
  const en = feedbackLocale(rawOptions) === 'en';
  let assessment = rawAssessment;
  try {
    if (isObject(rawAssessment)) {
      // Known-fields-only snapshot (audit 2027-01-01): only
      // recommendedAction/reasons are ever read or echoed, so an
      // attacker-sized assessment object is never enumerated
      // (enumerating a million-key object cost ~0.4s per call).
      assessment = snapshotObject(rawAssessment, 128,
        ['recommendedAction', 'effectiveAction', 'reasons'], { knownOnly: true });
    }
  } catch { assessment = null; }
  if (!isObject(assessment) || !ACTIONS.includes(assessment.recommendedAction)) {
    throw new VeranthValidationError(
      [err('assessment.recommendedAction', `must be one of ${ACTIONS.join('|')}`)]);
  }
  if (!APPEAL_OUTCOMES.includes(appealOutcome)) {
    throw new VeranthValidationError(
      [err('appealOutcome', `must be one of ${APPEAL_OUTCOMES.join('|')}`)]);
  }
  // reasons must be an array within the assessment schema cap
  // (maxItems 100) when present (audit round 4): a non-array used
  // to be silently dropped on approval and passed through garbage
  // on rejection.
  const approved = appealOutcome === 'approved';
  if (assessment.reasons !== undefined &&
      (!Array.isArray(assessment.reasons) ||
       assessment.reasons.length > (approved ? 99 : 100))) {
    throw new VeranthValidationError([err('assessment.reasons',
      'must be an array of at most 100 reasons (99 when an approved appeal appends its reason)')]);
  }
  const finalAction = approved ? 'allow' : assessment.recommendedAction;
  return {
    ...assessment,
    appealOutcome,
    finalAction,
    // Approved appeal: effectiveAction follows finalAction (audit
    // round 4) so enforcers reading effectiveAction do not keep
    // enforcing the overruled recommendation. Non-approved outcomes
    // keep the original effectiveAction (shadow stays shadow).
    ...(approved ? { effectiveAction: finalAction } : {}),
    reasons: approved
      ? [...(assessment.reasons ?? []), {
          code: 'appeal-approved', direction: 'trust', strength: 1,
          text: en
            ? 'Appeal upheld: human review overruled the original recommendation and allowed the account; the original recommendation and reasons are kept for calibration.'
            : '申訴成立：人工複核推翻原建議，改為放行；原建議與理由保留供校準。'
        }]
      : (assessment.reasons === undefined
          ? assessment.reasons : [...assessment.reasons])
  };
}

const ratio = (n, d) => (d > 0 ? Math.round((n / d) * 10000) / 10000 : null);

/**
 * Summarize feedback records into calibration evidence. Flagged means
 * recommendedAction !== 'allow'. confirmed-abuse is the positive class;
 * confirmed-legit / authorized-agent are negative; ambiguous / unknown
 * are counted but excluded from precision/recall. Appeal-only records
 * (no label) still count toward appeal rates. Pure function; invalid
 * records throw so bad data cannot silently skew calibration.
 */
function normalizeFeedbackRecords(records) {
  let recordsLength;
  try { recordsLength = Array.isArray(records) ? records.length : -1; }
  catch { recordsLength = -1; }
  if (recordsLength < 0) {
    throw new VeranthValidationError([err('records', 'must be an array')]);
  }
  if (recordsLength > MAX_FEEDBACK_SUMMARY_RECORDS) {
    throw new VeranthValidationError([err('records',
      `must contain at most ${MAX_FEEDBACK_SUMMARY_RECORDS} records`)]);
  }
  let list;
  try { list = Array.from(records); } catch {
    throw new VeranthValidationError(
      [err('records', 'input could not be read (getter/proxy threw)')]);
  }
  const seenIds = new Set();
  const seenAppeals = new Set();
  const validated = list.map((record, i) => {
    const r = validateFeedbackRecord(record);
    if (!r.ok) {
      throw new VeranthValidationError(
        r.errors.map(e => ({ ...e, path: `records[${i}].${e.path}` })));
    }
    if (r.value.id !== null) {
      const key = normalizeNfc(r.value.id);
      if (seenIds.has(key)) {
        throw new VeranthValidationError(
          [err(`records[${i}].id`, 'duplicate feedback id')]);
      }
      seenIds.add(key);
    } else if (r.value.decidedAt !== null &&
        (r.value.appealOutcome === 'approved' ||
         r.value.appealOutcome === 'rejected')) {
      // No-id decided appeals dedupe on accountId+decidedAt+outcome
      // (audit round 4): replaying the same appeal record used to
      // inflate appeal rates and appealsApproved signals.
      const key = normalizeNfc(r.value.accountId) + '\0' +
        r.value.decidedAt + '\0' + r.value.appealOutcome;
      if (seenAppeals.has(key)) {
        throw new VeranthValidationError([err(`records[${i}]`,
          'duplicate feedback record (same accountId + decidedAt + appealOutcome with no id); give distinct decisions distinct ids')]);
      }
      seenAppeals.add(key);
    }
    return r.value;
  });
  /* Dedupe + per-account influence cap (audit 2027-01-01): 100
     identical {raid1, review, confirmed-legit} records read as
     FP=100 / precision 0, and 50 distinct-id replays of one
     approved appeal read as 50 approvals. Calibration counts
     decisions, not replays:
     - Exact decision replays dedupe on account + action + label +
       appeal outcome + source + cluster + decision window (UTC
       day; undated records share one window), regardless of
       caller id. Distinct decisions on distinct days still count.
     - Per-account influence caps at 3 counted records per
       account+label+action and per account+appeal outcome, so
       varying dates cannot launder one account into unbounded
       precision/recall weight either.
     Removed records are reported (duplicatesRemoved), never
     silently hidden, and summaries still never tune thresholds. */
  const seenDecisions = new Set();
  const labelInfluence = new Map();
  const appealInfluence = new Map();
  const kept = [];
  let duplicatesRemoved = 0;
  for (const r of validated) {
    const window = r.decidedAt ? r.decidedAt.slice(0, 10) : 'undated';
    const decisionKey = [normalizeNfc(r.accountId), r.recommendedAction,
      r.humanLabel, r.appealOutcome, r.source,
      r.clusterId ?? '', window].join('\0');
    if (seenDecisions.has(decisionKey)) { duplicatesRemoved += 1; continue; }
    const labelKey = [normalizeNfc(r.accountId), r.humanLabel,
      r.recommendedAction].join('\0');
    const appealKey = r.appealOutcome === 'approved' ||
        r.appealOutcome === 'rejected'
      ? normalizeNfc(r.accountId) + '\0' + r.appealOutcome : null;
    if ((labelInfluence.get(labelKey) ?? 0) >= 3 ||
        (appealKey !== null && (appealInfluence.get(appealKey) ?? 0) >= 3)) {
      duplicatesRemoved += 1;
      continue;
    }
    seenDecisions.add(decisionKey);
    labelInfluence.set(labelKey, (labelInfluence.get(labelKey) ?? 0) + 1);
    if (appealKey !== null) {
      appealInfluence.set(appealKey, (appealInfluence.get(appealKey) ?? 0) + 1);
    }
    kept.push(r);
  }
  return { records: kept, rawTotal: validated.length, duplicatesRemoved };
}

export function summarizeFeedback(records, rawOptions) {
  const en = feedbackLocale(rawOptions) === 'en';
  const { records: normalized, rawTotal, duplicatesRemoved } =
    normalizeFeedbackRecords(records);
  let tp = 0, fp = 0, tn = 0, fn = 0, ambiguous = 0;
  let appealApproved = 0, appealRejected = 0, appealPending = 0;
  const byAction = { allow: 0, challenge: 0, review: 0, block: 0 };
  const byLabel = Object.fromEntries(HUMAN_LABELS.map(l => [l, 0]));
  for (const r of normalized) {
    byAction[r.recommendedAction] += 1;
    byLabel[r.humanLabel] += 1;
    if (r.appealOutcome === 'approved') appealApproved += 1;
    else if (r.appealOutcome === 'rejected') appealRejected += 1;
    else if (r.appealOutcome === 'pending') appealPending += 1;
    const flagged = r.recommendedAction !== 'allow';
    if (r.humanLabel === 'confirmed-abuse') { if (flagged) tp += 1; else fn += 1; }
    else if (r.humanLabel === 'confirmed-legit' || r.humanLabel === 'authorized-agent') {
      if (flagged) fp += 1; else tn += 1;
    } else if (r.humanLabel === 'ambiguous') ambiguous += 1;
  }
  const labeled = tp + fp + tn + fn;
  const notes = [];
  if (labeled < 30) {
    notes.push(en
      ? 'Fewer than 30 labeled samples: treat these numbers as reference only; do not tune thresholds from them.'
      : '已標籤樣本少於 30 筆：數字只供參考，不要據此調整門檻。');
  }
  if (fp > 0 && labeled >= 30) {
    notes.push(en
      ? `${fp} real user(s) were flagged (FP): check the reason distribution before loosening thresholds, then observe in shadow mode first.`
      : `有 ${fp} 筆真人被標記（FP）：先看理由分布再考慮放寬門檻，調整後先 shadow 觀察。`);
  }
  if (fn > 0 && labeled >= 30) {
    notes.push(en
      ? `${fn} confirmed-abuse account(s) were allowed (FN): check for missing cross-account signals instead of only lowering thresholds.`
      : `有 ${fn} 筆確認濫用被放行（FN）：檢查是否缺跨帳號訊號，不要只靠降門檻硬抓。`);
  }
  if (duplicatesRemoved > 0) {
    notes.push(en
      ? `${duplicatesRemoved} duplicate/replay record(s) were deduped and per-account influence capped before counting; calibration counts decisions, not replays.`
      : `${duplicatesRemoved} 筆重複／重播紀錄已在計數前去重並限制單一帳號影響力；校準計算的是決策，不是重播次數。`);
  }
  notes.push(en
    ? 'This summary never changes thresholds automatically; any change should be human-reviewed and validated in shadow mode.'
    : '本摘要不會自動改門檻；任何調整都應人工審核後以 shadow 模式驗證。');
  return {
    apiVersion: VERANTH_API_VERSION,
    total: normalized.length,
    rawTotal,
    duplicatesRemoved,
    labeled,
    ambiguous,
    tp, fp, tn, fn,
    observedPrecision: ratio(tp, tp + fp),
    observedRecall: ratio(tp, tp + fn),
    observedFalsePositiveRate: ratio(fp, fp + tn),
    appeals: {
      approved: appealApproved,
      rejected: appealRejected,
      pending: appealPending,
      approvalRate: ratio(appealApproved, appealApproved + appealRejected)
    },
    byAction,
    byLabel,
    notes
  };
}

/**
 * Convert decided appeals back into aggregateEvents()-compatible events,
 * so appeal history feeds the appealsApproved/appealsRejected signals on
 * the next assessment round. Pending/none appeals produce no event.
 */
export function feedbackToEvents(records) {
  const { records: normalized } = normalizeFeedbackRecords(records);
  const events = [];
  normalized.forEach((value, i) => {
    if (value.appealOutcome !== 'approved' && value.appealOutcome !== 'rejected') return;
    if (!value.decidedAt) {
      throw new VeranthValidationError([err(`records[${i}].decidedAt`,
        'required to convert a decided appeal into an event')]);
    }
    events.push({
      type: 'appeal.submitted',
      accountId: value.accountId,
      timestamp: value.decidedAt,
      metadata: { appealApproved: value.appealOutcome === 'approved' }
    });
  });
  return events;
}

/**
 * Small in-memory feedback store for a pilot/shadow trial. Persistence is
 * the platform's job (export via list()); the cap keeps a runaway caller
 * from growing memory without bound. Duplicate caller ids are rejected
 * so one human decision cannot be counted twice.
 */
export function createFeedbackStore(rawOptions = {}) {
  if (!isObject(rawOptions)) {
    throw new VeranthValidationError([err('options', 'must be an object')]);
  }
  let options;
  try { options = snapshotObject(rawOptions, 16, ['maxRecords']); } catch {
    throw new VeranthValidationError(
      [err('options', 'input could not be read (getter/proxy threw)')]);
  }
  if (!options) {
    throw new VeranthValidationError([err('options', 'too many fields')]);
  }
  for (const key of Object.keys(options)) {
    if (key !== 'maxRecords') {
      throw new VeranthValidationError(
        [err(`options.${sanitizeErrorText(String(key).slice(0, 64))}`, 'unknown option')]);
    }
  }
  const { maxRecords = MAX_FEEDBACK_RECORDS } = options;
  if (!Number.isInteger(maxRecords) || maxRecords < 1 || maxRecords > MAX_FEEDBACK_RECORDS) {
    throw new VeranthValidationError([err('maxRecords',
      `must be an integer between 1 and ${MAX_FEEDBACK_RECORDS}`)]);
  }
  const records = [];
  const ids = new Set();
  const appealKeys = new Set();
  let seq = 0;
  return {
    record(input) {
      const r = validateFeedbackRecord(input);
      if (!r.ok) throw new VeranthValidationError(r.errors);
      // No-id decided-appeal dedupe (audit round 4), checked before
      // an auto id is assigned so replays cannot mint fresh ids.
      let appealKey = null;
      if (r.value.id === null && r.value.decidedAt !== null &&
          (r.value.appealOutcome === 'approved' ||
           r.value.appealOutcome === 'rejected')) {
        appealKey = normalizeNfc(r.value.accountId) + '\0' +
          r.value.decidedAt + '\0' + r.value.appealOutcome;
        if (appealKeys.has(appealKey)) {
          const e = new VeranthValidationError([err('record',
            'duplicate feedback record (same accountId + decidedAt + appealOutcome with no id); give distinct decisions distinct ids')]);
          e.code = 'VERANTH_DUPLICATE_FEEDBACK';
          throw e;
        }
      }
      if (records.length >= maxRecords) {
        const e = new VeranthValidationError([err('records',
          `feedback store is full (${maxRecords}); export and clear before recording more`)]);
        e.code = 'VERANTH_FEEDBACK_STORE_FULL';
        throw e;
      }
      const value = { ...r.value };
      if (value.id === null) {
        // Counter + UUID: a bare fb-<seq> collided with caller ids
        // (record fb-1 by hand, next auto id threw duplicate) and
        // reissued the same ids after clear()/export-import.
        do {
          seq += 1;
          value.id = `fb-${seq}-${randomUUID()}`;
        } while (ids.has(normalizeNfc(value.id)));
      }
      if (ids.has(normalizeNfc(value.id))) {
        const e = new VeranthValidationError(
          [err('id', 'duplicate feedback id')]);
        e.code = 'VERANTH_DUPLICATE_FEEDBACK';
        throw e;
      }
      ids.add(normalizeNfc(value.id));
      if (appealKey !== null) appealKeys.add(appealKey);
      records.push(value);
      return { ...value };
    },
    list() { return records.map(r => ({ ...r })); },
    summarize(options) { return summarizeFeedback(records, options); },
    toEvents() { return feedbackToEvents(records); },
    clear() { records.length = 0; ids.clear(); appealKeys.clear(); },
    get size() { return records.length; }
  };
}
