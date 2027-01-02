// VERANTH developer integration SDK — public API.
//
// Open source (Apache-2.0), published on npm as `veranth`; no hosted
// API, synthetic calibration (see BENCHMARK.md). The core is
// deterministic and makes no network calls. Shadow mode is the intended starting point: record the
// recommendation, enforce nothing, compare against human decisions.
//
// Trust boundary: account signals and agent authorization status must be
// computed by the integrating platform's server. Never accept them from
// the account holder / registrant (see internal/AUDIT.md H1). This module adds
// input-size/shape limits around the core validators; it does not make
// client-supplied claims trustworthy.
import { createHmac } from 'node:crypto';
import {
  assessAll, POLICY_PRESETS, ACTION_LABEL, ACTION_LABEL_EN,
  DEFAULT_THRESHOLDS, VERANTH_API_VERSION, VERANTH_LOCALES, resolveLocale
} from './engine.js';
import {
  validateAccount as validateAccountCore,
  validateAccountSignals as validateAccountSignalsCore,
  validateEvent as validateEventCore,
  VeranthValidationError, VERANTH_ERROR_CODES, errorCodeFor, withErrorCodes,
  SIGNAL_FIELDS, UNIT_FIELDS, COUNT_FIELDS, EVENT_TYPES,
  hasUnsafeTextChars, snapshotObject, normalizeNfc,
  findPrivateKeyFieldName, isIsoTimestampString, sanitizeErrorText,
  confusableSkeleton, findConfusableIdCollisions
} from './validate.js';
import {
  validateFeedbackRecord, applyAppealOutcome, summarizeFeedback,
  feedbackToEvents, createFeedbackStore,
  FEEDBACK_SOURCES, HUMAN_LABELS, APPEAL_OUTCOMES
} from './feedback.js';
import { parseEventsCsv, parseEventsJson, eventsToAccounts } from './signals.js';
import {
  verifyAgentAuthorization as verifyAgentAuthorizationCore,
  issueAgentCredential, createAgentIssuer, agentFromVerification,
  AGENT_VERIFICATION_TTL_MS
} from './agent.js';
import { aggregateValidatedEvents } from './events.js';
import {
  PERMISSION_PACKS, COMMUNITY_PRESETS, PASS_TYPE, PASS_VERSION,
  PASS_DEFAULT_TTL_DAYS, PASS_MAX_TTL_DAYS, PASS_CHALLENGE_TTL_MS,
  PASS_NEW_OBSERVATION_DAYS, PASS_REASON_CODES,
  PASS_ATTESTATION_MAX_TTL_DAYS, PASS_ATTESTATION_FIELDS,
  createPassOwner, createPassAgent, createPassAttester, derivePairwiseOwnerRef,
  ownerKeyFingerprint, signIdentityAttestation,
  createIdentityAttestation, verifyIdentityAttestation,
  issuePass, renewPass, revokePass, createPassChallenge, presentPass,
  verifyPassPresentation, evaluatePassPreset, recommendPassAction,
  formatPassAdminCard, formatPassMemberLabel,
  // Helpers the bundled bot already depends on (bot/card.js,
  // bot/pass-registry.js, bot/pass-cli.js import them from
  // src/pass.js): public here too so integrators building the
  // same checks use the one shared implementation instead of
  // copying it (audit item 13, written by Muse).
  isOfficialImpersonationName, isPassId, normalizePassId
} from './pass.js';

export {
  VeranthValidationError, VERANTH_ERROR_CODES, VERANTH_API_VERSION,
  issueAgentCredential, createAgentIssuer, agentFromVerification,
  AGENT_VERIFICATION_TTL_MS,
  ACTION_LABEL, ACTION_LABEL_EN, VERANTH_LOCALES,
  SIGNAL_FIELDS, UNIT_FIELDS, COUNT_FIELDS, EVENT_TYPES,
  validateFeedbackRecord, applyAppealOutcome, summarizeFeedback,
  feedbackToEvents, createFeedbackStore,
  FEEDBACK_SOURCES, HUMAN_LABELS, APPEAL_OUTCOMES,
  parseEventsCsv, parseEventsJson, eventsToAccounts,
  PERMISSION_PACKS, COMMUNITY_PRESETS, PASS_TYPE, PASS_VERSION,
  PASS_DEFAULT_TTL_DAYS, PASS_MAX_TTL_DAYS, PASS_CHALLENGE_TTL_MS,
  PASS_NEW_OBSERVATION_DAYS, PASS_REASON_CODES,
  PASS_ATTESTATION_MAX_TTL_DAYS, PASS_ATTESTATION_FIELDS,
  createPassOwner, createPassAgent, createPassAttester, derivePairwiseOwnerRef,
  ownerKeyFingerprint, signIdentityAttestation,
  createIdentityAttestation, verifyIdentityAttestation,
  issuePass, renewPass, revokePass, createPassChallenge, presentPass,
  verifyPassPresentation, evaluatePassPreset, recommendPassAction,
  formatPassAdminCard, formatPassMemberLabel,
  isOfficialImpersonationName, isPassId, normalizePassId,
  confusableSkeleton, findConfusableIdCollisions
};

export const VERANTH_VERSION = '0.14.2';

/** Every `reasons[].code` an assessment can carry. Branch on these
 *  stable codes in your UI/logs; `reasons[].text` is human wording and
 *  may be rephrased. Direction/strength are on each reason object. */
export const VERANTH_REASON_CODES = Object.freeze([
  'cadence-regular', 'low-entropy', 'content-similar', 'shared-hash',
  'shared-network-protected', 'sync-activity', 'network-cluster',
  'cumulative-weak-evidence', 'goal-coordination', 'cumulative-evidence-v03',
  'beneficiary-concentration', 'template-family', 'shared-network-autoclear',
  'sparse-benign', 'shared-network-resident', 'sparse-clean-allow',
  'sparse-large-cluster',
  'joint-coordination-evidence', 'join-only-evidence-cap', 'cluster-member', 'reports-upheld',
  'behavior-change', 'takeover-recovery-review', 'takeover-suspect-challenge',
  'cluster-peer-evidence', 'agent-scope-anomaly',
  'scope-violation', 'signal-conflict', 'agent-verified',
  'agent-verified-but-abused', 'agent-out-of-scope', 'agent-claim-untrusted',
  'agent-verification-stale', 'agent-scope-mismatch', 'agent-credential-shared',
  'ai-assisted-context', 'agent-declared-only', 'agent-expired',
  'agent-revoked', 'long-history', 'strong-verification', 'new-account',
  'insufficient-data', 'low-data', 'stale-signals', 'no-anomaly',
  'agent-unverified-action', 'appeal-approved', 'assessment-failed'
]);
/** Every `reasons[].code` verifyAgentAuthorization can return. */
export const AGENT_REASON_CODES = Object.freeze([
  'agent-none', 'agent-declared-only', 'agent-verified', 'agent-expired',
  'agent-revoked', 'agent-out-of-scope', 'agent-credential-malformed',
  'agent-signature-invalid', 'agent-issuer-key-missing',
  'agent-issuer-key-invalid', 'agent-revocations-missing',
  'agent-not-yet-valid', 'agent-scope-required', 'agent-now-invalid',
  'agent-options-malformed', 'agent-revocations-malformed',
  'agent-expected-id-required', 'agent-id-mismatch'
]);
export const POLICY_NAMES = Object.freeze(['conservative', 'balanced', 'high-recall']);

/**
 * Hard input limits enforced by this SDK entry point and mirrored in
 * schemas/*.schema.json. They bound memory/CPU for hostile or buggy
 * callers; they are not trust thresholds. assessBatch rejects batches
 * above maxBatchSize (public batch cap; engine is linear but capped for safety); assessBatchSafe
 * chunks instead, at the cost of not seeing clusters across chunks.
 */
export const VERANTH_LIMITS = Object.freeze({
  maxBatchSize: 1000,
  // assessBatchSafe chunks internally but the total is still capped so
  // a hostile caller cannot force unbounded allocation. WARNING: the
  // cap is not a memory guarantee — a 20000-account call retains
  // every input, normalized account, assessment (with reasons),
  // cluster and review-queue entry until it returns (audit round 4;
  // measured ~1 KB retained per sparse account, ~20-80 MB at the
  // cap, more with richer signals/reasons, plus transient chunk
  // graphs). For large backfills, call assessBatchSafe in slices
  // to hold (e.g. 1000-10000) and stream results out between calls;
  // note clusters/credential-reuse spanning slices are not seen.
  maxBatchSafeSize: 20000,
  maxEventsPerAggregate: 10000,
  maxIdLength: 128,
  maxDisplayNameLength: 200,
  maxGroupIdLength: 256,
  maxAgentIdLength: 128,
  maxScopes: 32,
  maxScopeLength: 64,
  // A verification protects only its bound scope for this long.
  agentVerificationTtlMs: AGENT_VERIFICATION_TTL_MS,
  maxMetadataKeys: 32,
  maxMetadataStringLength: 256,
  maxHashInputLength: 1024,
  maxAccountAgeDays: 36525,
  maxActiveDays: 36525,
  maxSharedHashClusterSize: 1000000,
  maxReportOrAppealCount: 100000,
  // Event timestamps: epoch ms within [1970-01-01, 2100-01-01).
  maxTimestampMs: 4102444800000
});

// Only metadata keys aggregateEvents actually reads. Anything else is
// stripped by validateEvent below so raw identifiers / free text cannot
// ride along into storage or logs through this API.
const EVENT_METADATA_KEYS = new Set([
  'verificationLevel', 'hashedNetworkId', 'templateId', 'targetId', 'beneficiaryId',
  'syncGroupId', 'goalGroupId', 'longWindowGroupId',
  'inScope', 'reportUpheld', 'appealApproved'
]);

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const err = (path, message) => ({ path, message, code: errorCodeFor(path, message) });

/** Validate a signals object (or an account containing `.signals`). */
export function validateAccountSignals(input) {
  return validateAccountSignalsCore(input);
}

/** Validate and normalize one account input, with SDK size limits.
 *  Unknown account/signal/agent/group fields are ignored unread
 *  (red-team M2, written by Muse): detecting them requires
 *  enumerating every key, which costs O(keys) in V8 even with an
 *  early stop, so a million-key account object was a ~0.4s CPU
 *  amplifier per call. Reading only known fields bounds the cost
 *  regardless of object size. The price is typo detection — a
 *  misspelled field name silently drops that field (for signals and
 *  agent claims that only lowers completeness/trust, never raises
 *  it) — so check field names against the schema/SDK types.
 *  Private-key-shaped top-level field names still error loudly. */
export function validateAccount(input) {
  return validateAccountCore(input);
}

function timestampMs(value) {
  if (typeof value === 'number') return value;
  // Strict calendar check: Date.parse alone normalizes 2026-02-31
  // to Mar 3 and accepts non-ISO strings like "Jan 1 2026".
  if (isIsoTimestampString(value)) return Date.parse(value);
  return NaN;
}

function timestampInRange(ms) {
  return Number.isFinite(ms) && ms >= 0 && ms <= VERANTH_LIMITS.maxTimestampMs;
}

/**
 * Validate one account event, with metadata whitelist checks.
 * Unknown event/metadata fields are ignored unread (red-team M2
 * residual, written by Muse): enumerating an attacker-sized
 * object to detect them costs O(keys) in V8 even with an early
 * stop, so only known fields are read and unknown fields are
 * never stored or echoed. A misspelled field therefore drops
 * that field/metadata silently (less evidence — the safe
 * direction); check names against the schema/SDK types, or run
 * schemas/event.schema.json at your boundary for strict typo
 * rejection. A private-key-shaped field name at the top level of
 * the event or its metadata still errors loudly. Wrong-typed
 * known keys are errors. The event and its metadata are
 * snapshotted exactly once (getter TOCTOU defense) and hostile
 * objects return a validation error instead of throwing.
 */
export function validateEvent(event) {
  const unreadable = { ok: false,
    errors: [err('event', 'input could not be read (getter/proxy threw)')],
    warnings: [], value: null };
  if (!isObject(event)) {
    return { ok: false, errors: [err('event', 'must be an object')], warnings: [], value: null };
  }
  let snap;
  try { snap = snapshotObject(event, 64,
      ['type', 'accountId', 'timestamp', 'metadata'],
      { knownOnly: true }); } catch { return unreadable; }
  if (!snap) {
    return { ok: false, errors: [err('event', 'too many fields')],
      warnings: [], value: null };
  }
  const eventPkName = findPrivateKeyFieldName(event);
  if (eventPkName) {
    return { ok: false,
      errors: [err(eventPkName,
        'private key material must never be sent in an event payload; remove it and rotate the key if it left your server')],
      warnings: [], value: null };
  }
  let metadata = {};
  if (snap.metadata !== undefined) {
    if (!isObject(snap.metadata)) {
      return { ok: false,
        errors: [err('metadata', 'must be an object when present')],
        warnings: [], value: null };
    }
    let md;
    try { md = snapshotObject(snap.metadata, VERANTH_LIMITS.maxMetadataKeys,
        [...EVENT_METADATA_KEYS], { knownOnly: true }); }
    catch { return unreadable; }
    if (!md) {
      return { ok: false,
        errors: [err('metadata',
          `must contain at most ${VERANTH_LIMITS.maxMetadataKeys} keys`)],
        warnings: [], value: null };
    }
    const pkName = findPrivateKeyFieldName(snap.metadata);
    if (pkName) {
      return { ok: false,
        errors: [err(`metadata.${pkName}`,
          'private key material must never be sent in event metadata; remove it and rotate the key if it left your server')],
        warnings: [], value: null };
    }
    // Only whitelisted metadata survives; unknown fields were
    // never read (knownOnly snapshot above), so raw identifiers /
    // free text / nested objects cannot ride into storage or logs.
    metadata = md;
  }
  const core = validateEventCore({
    type: snap.type, accountId: snap.accountId,
    timestamp: snap.timestamp, metadata
  });
  return { ...core, errors: withErrorCodes(core.errors),
    warnings: withErrorCodes(core.warnings) };
}

/** Snapshot an options object and reject unknown keys: a typo'd option
 *  (failmode, revocation, noww) must fail loudly, never silently fall
 *  back to the permissive default. */
function strictOptions(options, allowed, label) {
  if (!isObject(options)) throw optionError(`${label} options must be an object`);
  let snap;
  try { snap = snapshotObject(options, 16, allowed); } catch {
    throw optionError(`${label} options could not be read`);
  }
  if (!snap) throw optionError(`${label} options have too many fields`);
  for (const key of Object.keys(snap)) {
    if (!allowed.includes(key)) {
      // Sanitize the echoed key: a newline in an option name must
      // not forge a second log line (log injection, red-team M2).
      throw optionError(
        `unknown ${label} option "${sanitizeErrorText(String(key).slice(0, 64))}" ` +
        `(allowed: ${allowed.join('|')})`);
    }
  }
  return snap;
}
function optionError(message) {
  const e = new TypeError(message);
  e.code = 'VERANTH_INVALID_OPTION';
  e.hint = '選項設定有問題（常見原因是拼字錯誤）。請對照訊息裡列出的可用選項修正；' +
    '為了安全，拼錯的選項不會被默默忽略。' +
    ' (Fix the option name/value; unknown options are never silently ignored.)';
  return e;
}

/** SDK locale (written by Muse): human-readable output (reason text,
 *  riskBand, cluster evidence, explain lines) is English by default;
 *  pass locale:'zh-TW' for Traditional Chinese. Anything else is a
 *  loud option error — a typo'd locale never silently falls back. */
function sdkLocale(value, fallback = 'en') {
  try {
    return resolveLocale(value, fallback);
  } catch {
    throw optionError("locale must be 'en' or 'zh-TW'");
  }
}
/** Resolve an optional { locale } options bag against a default. */
function localeOption(rawOptions, fallback, label) {
  if (rawOptions === undefined) return fallback;
  const options = strictOptions(rawOptions, ['locale'], label);
  return sdkLocale(options.locale, fallback);
}

/**
 * Aggregate one account's events into prototype signals + group ids.
 * Events are pre-validated with the whitelisting validateEvent above
 * (the core aggregator's own validation would pass metadata through),
 * and the event count is capped so internal spread/max operations and
 * sorting stay bounded (M9).
 */
export function aggregateEvents(events, rawOptions = {}) {
  let eventsLength;
  try { eventsLength = Array.isArray(events) ? events.length : -1; }
  catch { eventsLength = -1; }
  if (eventsLength <= 0) {
    throw new VeranthValidationError([err('events', 'must be a non-empty array')]);
  }
  if (eventsLength > VERANTH_LIMITS.maxEventsPerAggregate) {
    throw new VeranthValidationError([err('events',
      `must contain at most ${VERANTH_LIMITS.maxEventsPerAggregate} events per aggregate call`)]);
  }
  let options;
  try { options = strictOptions(rawOptions, ['now'], 'aggregateEvents'); }
  catch (e) {
    throw new VeranthValidationError([err('options', e.message)]);
  }
  const nowMs = options.now instanceof Date ? options.now.getTime()
    : timestampMs(options.now);
  if (options.now !== undefined && !timestampInRange(nowMs)) {
    throw new VeranthValidationError([err('now',
      'must be an ISO-8601 timestamp within 1970-01-01..2100-01-01')]);
  }
  let eventList;
  try { eventList = Array.from(events); } catch {
    throw new VeranthValidationError(
      [err('events', 'input could not be read (getter/proxy threw)')]);
  }
  const sanitized = eventList.map((event, i) => {
    const r = validateEvent(event);
    if (!r.ok) {
      throw new VeranthValidationError(r.errors.map(e => ({ ...e, path: `events[${i}].${e.path}` })));
    }
    return r.value;
  });
  return aggregateValidatedEvents(sanitized,
    options.now === undefined ? null : nowMs);
}

function thresholdsFor(policy) {
  const key = policy === 'high-recall' ? 'highRecall' : policy;
  const preset = Object.prototype.hasOwnProperty.call(POLICY_PRESETS, key)
    ? POLICY_PRESETS[key] : null;
  if (!preset) {
    throw optionError(`policy must be one of ${POLICY_NAMES.join('|')}`);
  }
  return { ...preset.thresholds };
}

/**
 * Custom threshold overrides (IMPROVEMENTS #19): partial object merged
 * over the chosen policy preset, validated once at client creation so a
 * typo fails loudly instead of silently changing dispositions.
 * Safety floors are not negotiable: blocking always requires meaningful
 * coordination/automation evidence and at least 50 confidence — low
 * confidence never blocks, no matter how the client is configured.
 * Everything else (challenge/review sensitivity) is the integrator's
 * call, ideally tuned from shadow-mode feedback, not guesswork.
 */
export const THRESHOLD_KEYS = Object.freeze(Object.keys(DEFAULT_THRESHOLDS));
const THRESHOLD_FLOORS = { blockCoordination: 50, blockAutomation: 50, minBlockConfidence: 50 };

function resolveThresholds(policy, overrides) {
  const thresholds = thresholdsFor(policy);
  if (overrides === undefined) return { thresholds, custom: false };
  if (!isObject(overrides)) {
    throw optionError('thresholds must be an object of partial threshold overrides');
  }
  let snap;
  try { snap = snapshotObject(overrides, 16, THRESHOLD_KEYS); }
  catch { throw optionError('thresholds could not be read'); }
  // Key-cap overflow must fail loudly, never silently drop every
  // override and fall back to the preset (red-team M2 residual).
  if (!snap) throw optionError('thresholds have too many fields');
  const entries = Object.entries(snap);
  for (const [key, value] of entries) {
    if (!THRESHOLD_KEYS.includes(key)) {
      throw optionError(
        `unknown threshold "${sanitizeErrorText(String(key).slice(0, 64))}" (allowed: ${THRESHOLD_KEYS.join('|')})`);
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
      throw optionError(`thresholds.${key} must be a finite number between 0 and 100`);
    }
    const floor = THRESHOLD_FLOORS[key];
    if (floor !== undefined && value < floor) {
      throw optionError(
        `thresholds.${key} must be at least ${floor}: low-confidence / weak-evidence ` +
        'blocking is not configurable (challenge or review instead)');
    }
    thresholds[key] = value;
  }
  if (thresholds.reviewTrust >= thresholds.challengeTrust) {
    throw optionError(
      'thresholds.reviewTrust must be below thresholds.challengeTrust ' +
      '(review is the stronger disposition and needs the lower trust cutoff)');
  }
  return { thresholds, custom: entries.length > 0 };
}

/**
 * @example
 * const hashGroup = hashIdentifier(rawIp, { salt: process.env.VERANTH_HASH_SALT, purpose: 'ip' });
 * client.assessAccount({ id, signals, hashGroup });
 *
 * Hash an identifier (IP, device id, email...) before it ever reaches
 * VERANTH signals/groups. Use a per-tenant secret salt of at least 32
 * random bytes from your secret manager, rotate it, and never send the
 * raw value or the salt. HMAC-SHA256 with the salt as key; the value is
 * trimmed and lower-cased so trivial formatting differences do not
 * split one identifier into two groups. Prototype helper only: output
 * is deterministic per salt, so treat it as pseudonymous, not anonymous.
 *
 * Salt strength (v0.7.6 audit, written by Muse): the documented
 * floor is 32 random bytes. Salts under 32 bytes still work (so
 * existing integrations do not break mid-flight) but emit a
 * one-time process warning (code VERANTH_WEAK_HASH_SALT); salts
 * that are a short pattern repeated to reach the length
 * ("abcdabcdabcdabcd") are refused outright, as are salts under
 * 16 characters or with fewer than 8 distinct characters.
 */
let weakSaltWarned = false;
function isRepeatedPatternSalt(salt) {
  // True when the whole salt is one unit of <= 16 chars repeated
  // (possibly truncated at the end): length without entropy.
  for (let unit = 1; unit <= 16 && unit * 2 <= salt.length; unit += 1) {
    let repeated = true;
    for (let i = unit; i < salt.length; i += 1) {
      if (salt[i] !== salt[i % unit]) { repeated = false; break; }
    }
    if (repeated) return true;
  }
  return false;
}
export function hashIdentifier(value, rawOptions = {}) {
  const options = strictOptions(rawOptions, ['salt', 'purpose'], 'hashIdentifier');
  const { salt, purpose } = options;
  if (typeof value !== 'string' || value.trim().length === 0 ||
      value.length > VERANTH_LIMITS.maxHashInputLength ||
      hasUnsafeTextChars(value)) {
    throw new TypeError(
      `hashIdentifier requires a non-empty string value of at most ${VERANTH_LIMITS.maxHashInputLength} characters with no control/invisible characters`);
  }
  if (typeof salt !== 'string' || salt.length < 16 || salt.length > 1024 ||
      new Set(salt).size < 8 || isRepeatedPatternSalt(salt)) {
    throw new TypeError(
      'hashIdentifier requires a per-tenant secret salt of 16-1024 varied, ' +
      'non-repeating characters (use 32+ random bytes; keep it secret)');
  }
  if (!weakSaltWarned && Buffer.byteLength(salt, 'utf8') < 32) {
    weakSaltWarned = true;
    process.emitWarning(
      'hashIdentifier salt is under 32 bytes: use at least 32 random ' +
      'bytes from your secret manager (a short salt lets an attacker ' +
      'who learns one hash brute-force the identifier space). ' +
      'This warning is shown once per process.',
      { code: 'VERANTH_WEAK_HASH_SALT' });
  }
  if (purpose !== undefined &&
      (typeof purpose !== 'string' || purpose.length === 0 ||
       purpose.length > 64 || purpose.trim() !== purpose ||
       hasUnsafeTextChars(purpose))) {
    throw new TypeError(
      'hashIdentifier purpose must be a non-empty string of at most 64 characters');
  }
  // NFC-normalize so composed/decomposed spellings of one identifier do
  // not split into two groups. Lower-casing is deliberate for email/IP
  // style identifiers; do not use this for case-sensitive device ids
  // without accepting that case variants collide. `purpose` domain-
  // separates hashes so an IP hash can never equal a device hash.
  const normalized = normalizeNfc(value.trim()).toLowerCase();
  const input = purpose === undefined ? normalized : `${purpose}\0${normalized}`;
  return 'h_' + createHmac('sha256', salt).update(input).digest('hex').slice(0, 32);
}

function decorate(assessment, { mode, policy, locale }, account) {
  let recommendedAction = assessment.recommendedAction;
  let reasons = assessment.reasons;
  if ((account?.signals?.sharedHashClusterSize ?? 1) < 4) {
    reasons = reasons.filter(r => r.code !== 'shared-network-autoclear');
  }
  // SDK policy guard: an unverified/expired/revoked agent performing
  // automated actions never auto-allows, even if other signals look benign.
  // It is challenged, not blocked — authorization failure is not proof of abuse.
  if (recommendedAction === 'allow' &&
      ['declared', 'expired', 'revoked', 'out-of-scope'].includes(assessment.agentAuthorization) &&
      assessment.automationRisk >= 55) {
    recommendedAction = 'challenge';
    reasons = [...reasons, {
      code: 'agent-unverified-action', direction: 'neutral', strength: 0.7,
      text: locale === 'en'
        ? 'AI agent authorization is unproven or no longer valid, yet it is acting automatically; extra-verify first, do not block outright.'
        : 'AI 代理授權未證明／已失效卻在自動做事，先多驗證，不直接阻擋。'
    }];
  }
  return {
    ...assessment,
    reasons,
    policy,
    mode,
    recommendedAction,
    // Shadow mode never enforces: the platform lets the account proceed
    // and only records what VERANTH would have done.
    effectiveAction: mode === 'shadow' ? 'allow' : recommendedAction,
    shadow: mode === 'shadow'
  };
}

// Fallback ids must always be safe strings (M16): never echo a raw
// non-string, unbounded, or control-character-bearing id into results
// or logs.
const UNSAFE_ID_RE =
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g;
function safeAccountId(value) {
  if (typeof value === 'string' && value.length > 0) {
    return value.slice(0, VERANTH_LIMITS.maxIdLength).replace(UNSAFE_ID_RE, ' ');
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return 'unknown';
}
/** Extract an id for fallback reporting without letting a hostile
 *  getter throw inside the error path itself. */
function rawIdOf(input) {
  try { return isObject(input) ? input.id : undefined; }
  catch { return undefined; }
}

function fallbackAssessment(accountId, error, { mode, policy, failMode, locale }) {
  // On internal/validation failure we never block: fail-open lets the user
  // proceed, fail-closed routes to human review. Both are explicit.
  // Registration / reward flows should use failMode:'closed' (or reject
  // validation errors outright, as the web-signup example does) so bad
  // input cannot fail-open into account creation (M16).
  let errName; let errMessage; let errErrors; let errCode;
  try {
    errName = error?.name; errMessage = error?.message;
    errErrors = error?.errors; errCode = error?.code;
  } catch { /* hostile error object */ }
  const isValidation = errName === 'VeranthValidationError' || Array.isArray(errErrors);
  const recommendedAction = (failMode === 'closed' || isValidation) ? 'review' : 'allow';
  const clean = (v, max) => String(v ?? '').slice(0, max).replace(UNSAFE_ID_RE, ' ');
  const name = typeof errName === 'string' ? clean(errName, 128) : 'Error';
  const message = typeof errMessage === 'string'
    ? clean(errMessage, 500) : 'assessment failed';
  let errors = null;
  if (Array.isArray(errErrors)) {
    try {
      errors = errErrors.slice(0, 50).map(e => ({
        path: clean(e?.path, 256),
        message: clean(e?.message, 500),
        code: typeof e?.code === 'string' ? e.code : errorCodeFor(e?.path, e?.message)
      }));
    } catch { errors = null; }
  }
  return {
    apiVersion: VERANTH_API_VERSION,
    accountId: safeAccountId(accountId),
    trustScore: null, riskScore: null, automationRisk: null,
    effectiveAutomation: null, coordinationRisk: null, identityAssurance: null,
    abuseRisk: null, takeoverRisk: null, scopeViolationRisk: null,
    signalConflict: null, cumulativeEvidence: null, clusterRisk: null,
    beneficiaryConcentration: null, templateFamily: null, lifecycleSync: null,
    behaviorChange: null, goalCoordination: null, longWindowCoordination: null,
    behaviorEntropy: null, contentSimilarity: null,
    sharedHashClusterSize: null, accountAgeDays: null, clusterSize: 0,
    benignShared: false, aiAssistedContext: false, sparseBenign: false,
    residentShared: false, sparseClean: false, jointCoordination: false,
    takeoverRecovery: false, takeoverSuspect: false,
    clusterPeerEvidence: false, agentScopeAnomaly: false,
    joinOnlyEvidence: false, harmEvidence: false,
    uncertaintyProfile: false, riskBand: null, confidence: 0,
    agentAuthorization: 'none', dataCompleteness: null, clusterId: null,
    reviewPriority: recommendedAction === 'review' ? 50 : 0, strongEvidence: 0,
    policy, mode, recommendedAction,
    effectiveAction: mode === 'shadow' ? 'allow' : recommendedAction,
    shadow: mode === 'shadow',
    failMode,
    error: {
      code: typeof errCode === 'string' ? errCode
        : (isValidation ? 'VERANTH_VALIDATION_FAILED' : 'VERANTH_ASSESSMENT_FAILED'),
      name, message, errors
    },
    reasons: [{
      code: 'assessment-failed', direction: 'neutral', strength: 1,
      text: recommendedAction === 'review'
        ? (locale === 'en'
          ? 'Assessment failed or input is invalid: route to human review; do not auto-block, and do not allow bad input through.'
          : '評估失敗或輸入不合法：送人工審核，不自動阻擋，也不因壞輸入放行。')
        : (locale === 'en'
          ? 'Assessment failed: allow for now and record the error; do not punish the user for a system failure.'
          : '評估失敗：先放行並記錄錯誤，不因系統故障懲罰用戶。')
    }]
  };
}

function countActions(list) {
  const counts = { allow: 0, challenge: 0, review: 0, block: 0 };
  for (const a of list) {
    if (Object.prototype.hasOwnProperty.call(counts, a.recommendedAction)) {
      counts[a.recommendedAction] += 1;
    }
  }
  return counts;
}

/**
 * Create a local VERANTH client.
 *
 * @example
 * const client = createVeranthClient(); // shadow mode by default
 * const result = client.assessBatchSafe(accountsFromYourServer);
 * for (const a of result.assessments) {
 *   log(a.accountId, a.recommendedAction, a.reasons.map(r => r.code));
 *   // shadow: a.effectiveAction is always 'allow'; enforce nothing yet
 * }
 * // Human-readable lines for an admin page / audit log:
 * console.log(client.explain(result.assessments[0]).join('\n'));
 *
 * options: { policy='balanced', mode='shadow', failMode='open',
 *   locale='en', thresholds }
 * locale: 'en' (default) or 'zh-TW' — language of reason text,
 * riskBand, cluster evidence and client.explain() lines. Branch on
 * reasons[].code / recommendedAction, never on localized text.
 * thresholds: partial overrides over the policy preset (see
 * resolveThresholds); safety floors for blocking cannot be lowered.
 * Shadow is the default and the intended starting point. failMode only
 * governs assessAccountSafe/assessBatchSafe fallbacks; use 'closed' for
 * registration/reward flows.
 */
export function createVeranthClient(rawOptions = {}) {
  const options = strictOptions(rawOptions,
    ['policy', 'mode', 'failMode', 'thresholds', 'locale'], 'createVeranthClient');
  const policy = options.policy ?? 'balanced';
  const mode = options.mode ?? 'shadow';
  const failMode = options.failMode ?? 'open';
  const locale = sdkLocale(options.locale);
  if (!POLICY_NAMES.includes(policy)) {
    throw optionError(`policy must be one of ${POLICY_NAMES.join('|')}`);
  }
  if (!['shadow', 'enforce'].includes(mode)) throw optionError("mode must be 'shadow' or 'enforce'");
  if (!['open', 'closed'].includes(failMode)) throw optionError("failMode must be 'open' or 'closed'");
  const { thresholds, custom } = resolveThresholds(policy, options.thresholds);
  const feedbackStore = createFeedbackStore();
  const config = Object.freeze({
    policy, mode, failMode, locale, version: VERANTH_VERSION,
    apiVersion: VERANTH_API_VERSION,
    thresholds: Object.freeze({ ...thresholds }),
    customThresholds: custom
  });

  function assessValidatedBatch(accounts) {
    const { graph, assessments } = assessAll(accounts, thresholds, locale);
    // Cluster ids are member hashes; on the (crafted) chance two
    // distinct clusters collide, disambiguate instead of merging
    // their review units.
    const clusterIdByAccount = new Map();
    const seenClusterIds = new Set();
    for (const c of graph.clusters) {
      let id = c.id;
      if (seenClusterIds.has(id)) {
        let n = 2;
        while (seenClusterIds.has(`${id}-${n}`)) n += 1;
        id = `${id}-${n}`;
        c.id = id;
      }
      seenClusterIds.add(id);
      for (const memberId of c.memberIds) clusterIdByAccount.set(memberId, id);
    }
    const decorated = accounts.map(a => {
      const d = decorate(assessments.get(a.id), config, a);
      if (d.clusterId && clusterIdByAccount.has(a.id)) {
        d.clusterId = clusterIdByAccount.get(a.id);
      }
      return d;
    });
    const membersByCluster = new Map();
    for (const a of decorated) {
      if (!a.clusterId) continue;
      if (!membersByCluster.has(a.clusterId)) membersByCluster.set(a.clusterId, []);
      membersByCluster.get(a.clusterId).push(a);
    }
    const clusters = graph.clusters.map(c => {
      const members = membersByCluster.get(c.id) ?? [];
      // Loop instead of Math.max(...spread): a huge cluster must not
      // overflow the call stack (M9).
      let maxReviewPriority = 0;
      for (const m of members) {
        if (typeof m.reviewPriority === 'number' && m.reviewPriority > maxReviewPriority) {
          maxReviewPriority = m.reviewPriority;
        }
      }
      return {
        id: c.id,
        size: c.size,
        memberIds: c.memberIds.slice(),
        evidence: c.evidence.slice(),
        clusterRisk: c.clusterRisk,
        benignShare: c.benignShare,
        suspiciousShare: c.suspiciousShare,
        actionCounts: countActions(members),
        maxReviewPriority
      };
    }).sort((a, b) => b.clusterRisk - a.clusterRisk ||
      (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));

    const clusterById = new Map(clusters.map(c => [c.id, c]));
    const queue = [];
    const queuedClusters = new Set();
    for (const a of decorated) {
      if (a.recommendedAction !== 'review' && a.recommendedAction !== 'block') continue;
      if (a.clusterId) {
        if (queuedClusters.has(a.clusterId)) continue;
        queuedClusters.add(a.clusterId);
        const cluster = clusterById.get(a.clusterId);
        queue.push({
          unitType: 'cluster', clusterId: a.clusterId,
          accountIds: cluster.memberIds,
          reviewPriority: cluster.maxReviewPriority,
          clusterRisk: cluster.clusterRisk,
          evidence: cluster.evidence
        });
      } else {
        queue.push({
          unitType: 'account', clusterId: null, accountIds: [a.accountId],
          reviewPriority: a.reviewPriority, clusterRisk: a.clusterRisk ?? 0,
          evidence: a.reasons.filter(r => r.direction === 'risk').map(r => r.code)
        });
      }
    }
    queue.sort((a, b) => b.reviewPriority - a.reviewPriority ||
      String(a.clusterId ?? a.accountIds[0])
        .localeCompare(String(b.clusterId ?? b.accountIds[0])));
    return { assessments: decorated, clusters, reviewQueue: queue };
  }

  function batchResult(assessments, clusters, reviewQueue, errors) {
    return {
      apiVersion: VERANTH_API_VERSION,
      assessments,
      clusters,
      reviewQueue,
      errors,
      summary: {
        total: assessments.length,
        ...countActions(assessments),
        clusterCount: clusters.length,
        batchReviewUnits: reviewQueue.length,
        // Batch-level failures carry one error and zero assessments;
        // counts must never go negative.
        assessedCount: Math.max(0, assessments.length - errors.length),
        errorCount: errors.length
      },
      config
    };
  }

  function assessBatch(inputs) {
    let inputsLength;
    try { inputsLength = Array.isArray(inputs) ? inputs.length : -1; }
    catch { inputsLength = -1; }
    if (inputsLength < 0) {
      throw new VeranthValidationError(
        [err('accounts', 'must be an array (input could not be read)')]);
    }
    // Cheap guard: reject on length before touching any account.
    if (inputsLength > VERANTH_LIMITS.maxBatchSize) {
      throw new VeranthValidationError([err('accounts',
        `must contain at most ${VERANTH_LIMITS.maxBatchSize} accounts per batch ` +
        '(public batch cap; engine is linear but capped for safety); split the batch or use assessBatchSafe, ' +
        'noting clusters spanning chunks will not be seen')]);
    }
    let inputList;
    try { inputList = Array.from(inputs); } catch {
      throw new VeranthValidationError(
        [err('accounts', 'input could not be read (getter/proxy threw)')]);
    }
    const accounts = inputList.map((input, i) => {
      const r = validateAccount(input);
      if (!r.ok) {
        throw new VeranthValidationError(
          r.errors.map(e => ({ ...e, path: `accounts[${i}].${e.path}` })));
      }
      return r.value;
    });
    const seen = new Set();
    for (const a of accounts) {
      if (seen.has(normalizeNfc(a.id))) {
        throw new VeranthValidationError(
          [err('accounts', `duplicate account id "${safeAccountId(a.id)}"`)]);
      }
      seen.add(normalizeNfc(a.id));
    }
    const { assessments, clusters, reviewQueue } = assessValidatedBatch(accounts);
    return batchResult(assessments, clusters, reviewQueue, []);
  }

  /**
   * Batch variant that never throws for per-item problems (M16): valid
   * accounts are still assessed together (cluster-aware, chunked at
   * maxBatchSize), invalid/duplicate items get a fallback assessment at
   * their original index plus an entry in `errors`. Fallbacks follow
   * failMode and never block. Clusters spanning chunk boundaries are
   * not detected; cluster ids are namespaced per chunk when chunking.
   * MEMORY WARNING (audit round 4): chunking bounds the per-chunk
   * graph, not total retention — all inputs, normalized accounts,
   * assessments, clusters and errors for the whole call (up to
   * maxBatchSafeSize = 20000) are held until return. Measured
   * tens of MB retained at the cap for sparse accounts (more with
   * richer signals); slice large backfills yourself and
   * stream results out between calls.
   */
  function assessBatchSafe(inputs) {
    let inputsLength;
    try { inputsLength = Array.isArray(inputs) ? inputs.length : -1; }
    catch { inputsLength = -1; }
    if (inputsLength < 0) {
      // Non-array or Proxy whose length getter throws: safe failure,
      // never a throw out of the Safe variant, never fail-open.
      const error = new VeranthValidationError(
        [err('accounts', 'must be an array (input could not be read)')]);
      return batchResult([], [], [],
        [{ index: null, accountId: 'unknown', errors: error.errors }]);
    }
    // Cheap guard: reject huge batches on length alone, before
    // validating or assessing a single account.
    if (inputsLength > VERANTH_LIMITS.maxBatchSafeSize) {
      const error = new VeranthValidationError([err('accounts',
        `must contain at most ${VERANTH_LIMITS.maxBatchSafeSize} accounts per assessBatchSafe call; split the input`)]);
      return batchResult([], [], [],
        [{ index: null, accountId: 'unknown', errors: error.errors }]);
    }
    let inputList;
    try { inputList = Array.from(inputs); } catch {
      const error = new VeranthValidationError(
        [err('accounts', 'input could not be read (getter/proxy threw)')]);
      return batchResult([], [], [],
        [{ index: null, accountId: 'unknown', errors: error.errors }]);
    }
    const assessments = new Array(inputList.length);
    const errors = [];
    const valid = [];
    const seen = new Set();
    inputList.forEach((input, index) => {
      let r;
      try { r = validateAccount(input); } catch {
        r = { ok: false, warnings: [], value: null,
          errors: [err('account', 'input could not be read (getter/proxy threw)')] };
      }
      if (!r.ok) {
        const error = new VeranthValidationError(
          r.errors.map(e => ({ ...e, path: `accounts[${index}].${e.path}` })));
        assessments[index] = fallbackAssessment(rawIdOf(input), error, config);
        errors.push({ index, accountId: assessments[index].accountId, errors: error.errors });
        return;
      }
      if (seen.has(normalizeNfc(r.value.id))) {
        const error = new VeranthValidationError(
          [err(`accounts[${index}].id`, `duplicate account id "${safeAccountId(r.value.id)}"`)]);
        assessments[index] = fallbackAssessment(r.value.id, error, config);
        errors.push({ index, accountId: assessments[index].accountId, errors: error.errors });
        return;
      }
      seen.add(normalizeNfc(r.value.id));
      valid.push({ index, account: r.value });
    });

    const clusters = [];
    const reviewQueue = [];
    const chunkCount = Math.ceil(valid.length / VERANTH_LIMITS.maxBatchSize);
    for (let start = 0, chunk = 0; start < valid.length;
         start += VERANTH_LIMITS.maxBatchSize, chunk += 1) {
      const slice = valid.slice(start, start + VERANTH_LIMITS.maxBatchSize);
      try {
        const part = assessValidatedBatch(slice.map(v => v.account));
        const prefix = chunkCount > 1 ? `chunk${chunk + 1}:` : '';
        const rename = id => (id ? prefix + id : id);
        part.assessments.forEach((assessment, i) => {
          assessments[slice[i].index] = prefix
            ? { ...assessment, clusterId: rename(assessment.clusterId) }
            : assessment;
        });
        for (const cluster of part.clusters) {
          clusters.push(prefix ? { ...cluster, id: rename(cluster.id) } : cluster);
        }
        for (const unit of part.reviewQueue) {
          reviewQueue.push(prefix ? { ...unit, clusterId: rename(unit.clusterId) } : unit);
        }
      } catch (error) {
        slice.forEach(({ index, account }) => {
          assessments[index] = fallbackAssessment(account.id, error, config);
          errors.push({
            index, accountId: assessments[index].accountId,
            errors: (() => { try { return Array.isArray(error?.errors) ? error.errors : [err('accounts', 'assessment failed')]; } catch { return [err('accounts', 'assessment failed')]; } })()
          });
        });
      }
    }
    assessments.forEach(assessment => {
      if (assessment?.error && assessment.recommendedAction === 'review') {
        reviewQueue.push({
          unitType: 'account', clusterId: null, accountIds: [assessment.accountId],
          reviewPriority: assessment.reviewPriority, clusterRisk: 0,
          evidence: ['assessment-failed']
        });
      }
    });
    for (let i = 0; i < assessments.length; i++) {
      if (!assessments[i]) {
        const error = new VeranthValidationError(
          [err(`accounts[${i}]`, 'assessment failed')]);
        assessments[i] = fallbackAssessment('unknown', error, config);
        errors.push({ index: i, accountId: 'unknown', errors: error.errors });
      }
    }
    clusters.sort((a, b) => b.clusterRisk - a.clusterRisk ||
      (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));
    reviewQueue.sort((a, b) => b.reviewPriority - a.reviewPriority ||
      String(a.clusterId ?? a.accountIds[0])
        .localeCompare(String(b.clusterId ?? b.accountIds[0])));
    errors.sort((a, b) => (a.index ?? -1) - (b.index ?? -1));
    return batchResult(assessments, clusters, reviewQueue, errors);
  }

  return {
    config,
    /** Assess one account. Throws VeranthValidationError on invalid input. */
    assessAccount(input) {
      return assessBatch([input]).assessments[0];
    },
    /**
     * Assess one account, applying failMode instead of throwing.
     * Validation errors never fail-open: they route to review even with
     * failMode 'open'. failMode only covers internal assessment failures.
     */
    assessAccountSafe(input) {
      try {
        return assessBatch([input]).assessments[0];
      } catch (error) {
        return fallbackAssessment(rawIdOf(input), error, config);
      }
    },
    assessBatch,
    assessBatchSafe,
    /** Alias emphasizing cluster/batch review semantics. */
    assessCluster: assessBatch,
    validateAccountSignals,
    validateAccount,
    validateEvent,
    /** Verify an agent credential; reason text follows the client
     *  locale unless options.locale overrides it. */
    verifyAgentAuthorization(credential, options) {
      return verifyAgentAuthorizationWithLocale(credential, options, locale);
    },
    /** Explain an assessment in the client locale (override with
     *  { locale }). Explain in the locale the assessment was
     *  produced with: reason text is rendered as stored. */
    explain(assessment, options) {
      return explainWithLocale(assessment, options, locale);
    },
    /**
     * Record one human decision (appeal outcome / manual label) for
     * calibration. In-memory per client; export with listFeedback() and
     * persist in your own store. Throws VeranthValidationError (with
     * stable error codes) on invalid or duplicate records.
     */
    recordFeedback(input) { return feedbackStore.record(input); },
    listFeedback() { return feedbackStore.list(); },
    /** Observed precision/recall + appeal rates from recorded feedback.
     *  Reporting only: never changes thresholds automatically. Notes
     *  follow the client locale unless { locale } overrides it. */
    summarizeFeedback(options) {
      return feedbackStore.summarize(
        { locale: localeOption(options, locale, 'summarizeFeedback') });
    },
    /** Decided appeals as aggregateEvents()-compatible events. */
    feedbackEvents() { return feedbackStore.toEvents(); },
    clearFeedback() { feedbackStore.clear(); },
    /** Resolve an assessment against an appeal outcome (approved ->
     *  allow; anything else keeps the original recommendation). The
     *  appended appeal reason follows the client locale unless
     *  { locale } overrides it. */
    applyAppealOutcome(assessment, appealOutcome, options) {
      return applyAppealOutcome(assessment, appealOutcome,
        { locale: localeOption(options, locale, 'applyAppealOutcome') });
    }
  };
}

function sanitizeForLog(value, maxLength) {
  return String(value).slice(0, maxLength).replace(UNSAFE_ID_RE, ' ');
}

/**
 * Verify an agent credential. options.locale ('en' default, or
 * 'zh-TW') selects the language of the returned reason text; an
 * unsupported locale fails closed as 'invalid'
 * (agent-options-malformed), like every other malformed option.
 * Developer-facing malformed-input messages stay English in both
 * locales, matching the rest of the SDK's validation errors.
 */
export function verifyAgentAuthorization(credential, options) {
  return verifyAgentAuthorizationWithLocale(credential, options, 'en');
}
function verifyAgentAuthorizationWithLocale(credential, options, fallbackLocale) {
  if (!isObject(options)) {
    return verifyAgentAuthorizationCore(credential, options);
  }
  let loc;
  try { loc = options.locale; } catch {
    return verifyAgentAuthorizationCore(credential, options);
  }
  if (loc !== undefined) {
    return verifyAgentAuthorizationCore(credential, options);
  }
  // Bounded snapshot instead of spreading the caller's options
  // object (red-team M2 residual): a spread enumerates and reads
  // every key/getter unbounded. The core re-checks unknown keys
  // and the key cap, so a snapshot failure just forwards the
  // original object for its fail-closed verdict.
  let snap = null;
  try {
    snap = snapshotObject(options, 16,
      ['scope', 'expectedAgentId', 'now', 'revocations',
       'allowMissingRevocationsUnsafe', 'publicKey', 'locale']);
  } catch { snap = null; }
  return verifyAgentAuthorizationCore(credential,
    snap ? { ...snap, locale: fallbackLocale } : options);
}

/**
 * Human-readable explanation lines for admin UI / audit logs.
 * options.locale: 'en' (default) or 'zh-TW'. Labels follow the
 * locale; reason text is rendered as stored, so explain an
 * assessment in the locale it was produced with (client.explain
 * does this automatically). Defensive against malformed
 * assessments (M16): unknown actions, non-array reasons, and
 * non-finite scores are rendered safely, and control characters
 * are stripped so a crafted reason cannot forge log lines. When
 * showing these in a web page, insert them with textContent,
 * never innerHTML (L6).
 */
export function explain(rawAssessment, rawOptions) {
  return explainWithLocale(rawAssessment, rawOptions, 'en');
}
function explainWithLocale(rawAssessment, rawOptions, fallbackLocale) {
  const locale = localeOption(rawOptions, fallbackLocale, 'explain');
  const en = locale === 'en';
  if (!isObject(rawAssessment)) {
    throw new TypeError('explain requires an assessment object');
  }
  let assessment;
  try {
    assessment = snapshotObject(rawAssessment, 128,
      ['recommendedAction', 'shadow', 'trustScore', 'automationRisk',
       'coordinationRisk', 'identityAssurance', 'confidence', 'reasons'],
      { knownOnly: true });
  } catch {
    throw new TypeError('explain requires an assessment object');
  }
  if (!assessment) throw new TypeError('explain requires an assessment object');
  const lines = [];
  const action = Object.prototype.hasOwnProperty.call(ACTION_LABEL, assessment.recommendedAction)
    ? assessment.recommendedAction : null;
  lines.push(en
    ? `Recommended action: ${action ? ACTION_LABEL_EN[action] : 'unknown (assessment data incomplete)'}` +
      (assessment.shadow === true ? ' (shadow mode: recorded only, not enforced)' : '')
    : `建議結果：${action ? ACTION_LABEL[action] : '未知（評估資料不完整）'}` +
      (assessment.shadow === true ? '（只建議模式：只記錄，不執行）' : ''));
  const scoreFields = ['trustScore', 'automationRisk', 'coordinationRisk', 'identityAssurance', 'confidence'];
  if (scoreFields.every(f => typeof assessment[f] === 'number' && Number.isFinite(assessment[f]))) {
    lines.push(en
      ? `trust ${assessment.trustScore} | automation (higher = riskier) ${assessment.automationRisk}` +
        ` | coordination risk (higher = riskier) ${assessment.coordinationRisk} | identity assurance ${assessment.identityAssurance}` +
        ` | confidence ${assessment.confidence}`
      : `信任 ${assessment.trustScore}｜像機器人程度（越高越危險） ${assessment.automationRisk}` +
        `｜一起行動風險（越高越危險） ${assessment.coordinationRisk}｜身分可信程度 ${assessment.identityAssurance}` +
        `｜判斷把握 ${assessment.confidence}`);
  }
  let reasonList = [];
  try {
    reasonList = Array.isArray(assessment.reasons)
      ? Array.from(assessment.reasons.slice(0, 50)) : [];
  } catch { reasonList = []; }
  for (const rawReason of reasonList) {
    if (!isObject(rawReason)) continue;
    let reason;
    try {
      reason = snapshotObject(rawReason, 16, ['direction', 'text', 'code'],
        { knownOnly: true });
    } catch { continue; }
    if (!reason) continue;
    const mark = en
      ? (reason.direction === 'risk' ? 'risk'
        : (reason.direction === 'trust' ? 'trust' : 'neutral'))
      : (reason.direction === 'risk' ? '風險'
        : (reason.direction === 'trust' ? '信任' : '中性'));
    const text = typeof reason.text === 'string' ? sanitizeForLog(reason.text, 1000) : '';
    const code = typeof reason.code === 'string' ? sanitizeForLog(reason.code, 128) : 'unknown';
    lines.push(`[${mark}] ${text} (${code})`);
  }
  return lines;
}
