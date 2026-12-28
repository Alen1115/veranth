// Input validation for the VERANTH developer prototype. No dependencies.
//
// AUDIT FIXES (2026-12-27):
// - H1: self-filled authorizationStatus:'verified' / proofLevel
//   'signed'|'platform-verified' are stripped to 'declared' /
//   'self-declared'. Only an agent object branded by the internal
//   credential verification path (see src/engine.js) keeps verified /
//   out-of-scope status through normalization.
// - M5: dataCompleteness is computed from actually-present fields; a
//   self-reported value can only lower it.
// - L3: integer counts, sane ranges, activeDays vs accountAgeDays,
//   strict agent field types (revoked must be boolean, expiresAt must
//   parse, principal/agent ids and scopes non-empty and bounded),
//   length caps, unknown-field warnings for typo detection.
// - L7 (hashIdentifier HMAC/normalization) lives in src/index.js, owned
//   by the integrator; nothing to duplicate here.
// - Credential binding: account.requestedScope names the action under
//   assessment and is carried into the normalized account so the
//   engine can judge it against the brand's single bound scope. When
//   omitted it is filled from the brand (or the agent object), never
//   invented. Branded agent fields (credentialId / requestedScope /
//   verifiedAt / status) are normalized from the frozen brand and
//   the engine's live judgment (stale/revoked brands show as such).
import {
  VERIFICATION_SCORE, computeDataCompleteness,
  __brandAgentAuthorization, __getAgentAuthorizationBrand,
  agentAuthorizationStatus
} from './engine.js';

export const SIGNAL_FIELDS = Object.freeze([
  'accountAgeDays','activeDays','cadenceRegularity','contentSimilarity',
  'sharedHashClusterSize','networkClustering','verificationLevel',
  'behaviorEntropy','syncScore','reportsUpheld','appealsApproved',
  'appealsRejected','dataCompleteness','behaviorChangeScore',
  'scopeViolationScore','signalConflictScore','goalCoordinationScore',
  'longWindowCoordination','dataFreshness','beneficiaryConcentration',
  'templateFamilyScore','lifecycleSyncScore'
]);
export const UNIT_FIELDS = Object.freeze([
  'cadenceRegularity','contentSimilarity','networkClustering','behaviorEntropy',
  'syncScore','dataCompleteness','behaviorChangeScore','scopeViolationScore',
  'signalConflictScore','goalCoordinationScore','longWindowCoordination',
  'dataFreshness','beneficiaryConcentration','templateFamilyScore','lifecycleSyncScore'
]);
export const COUNT_FIELDS = Object.freeze([
  'accountAgeDays','activeDays','sharedHashClusterSize',
  'reportsUpheld','appealsApproved','appealsRejected'
]);
export const EVENT_TYPES = Object.freeze([
  'account.created','community.joined','content.posted','invite.sent',
  'reward.claimed','report.filed','appeal.submitted','agent.action'
]);
export const GROUP_FIELDS = Object.freeze(
  ['hashGroup','contentGroup','syncGroup','goalGroup','longWindowGroup']);
const UNIT_FIELD_SET = new Set(UNIT_FIELDS);
const COUNT_FIELD_SET = new Set(COUNT_FIELDS);
const SIGNAL_FIELD_SET = new Set(SIGNAL_FIELDS);

// Sane upper bounds (L3/M9): reject absurd values instead of scoring them.
const COUNT_LIMITS = {
  accountAgeDays: 36525,      // ~100 years
  activeDays: 36525,
  sharedHashClusterSize: 1000000,
  reportsUpheld: 100000,
  appealsApproved: 100000,
  appealsRejected: 100000
};
const MAX_ID_LENGTH = 128;
const MAX_DISPLAY_NAME_LENGTH = 200;
const MAX_GROUP_ID_LENGTH = 256;
const MAX_SCOPES = 32;
const MAX_SCOPE_LENGTH = 64;
const ACCOUNT_FIELDS = [
  'id','displayName','platform','declaredType','signals','agent','groups',
  // The action scope under assessment; the engine judges it against
  // the credential brand itself (audit: credential binding).
  'requestedScope',
  ...GROUP_FIELDS
];
const AGENT_FIELDS = [
  'principalId','agentId','scopes','proofLevel','expiresInDays',
  'expiresAt','revoked','authorizationStatus','untrustedClaim',
  // Display/binding fields set by agentFromVerification; for branded
  // agents the frozen brand snapshot overrides whatever is here.
  'credentialId','requestedScope','verifiedAt'
];
const GROUP_ALIASES = ['hash','content','sync','goal','longWindow'];
const PROOF_LEVELS = ['self-declared','platform-verified','signed','cryptographically-signed'];
const AUTHORIZATION_STATUSES = ['none','declared','verified','expired','revoked','out-of-scope'];

/**
 * Stable machine-readable error codes (IMPROVEMENTS #19). Integrators
 * branch on `code`, never on the human-readable message. Every error
 * item leaving the SDK carries one of these; the thrown error itself
 * carries `code: 'VERANTH_VALIDATION_FAILED'` unless a more specific
 * code is assigned by the caller.
 */
export const VERANTH_ERROR_CODES = Object.freeze([
  'VERANTH_VALIDATION_FAILED', 'VERANTH_INVALID_OPTION',
  'VERANTH_ASSESSMENT_FAILED', 'VERANTH_FEEDBACK_STORE_FULL',
  'VERANTH_DUPLICATE_FEEDBACK',
  'required', 'unknown_field', 'invalid_type', 'invalid_enum',
  'invalid_value', 'out_of_range', 'too_large', 'duplicate'
]);

/** Infer the stable code for one {path, message} validation error. */
export function errorCodeFor(path, message) {
  const m = String(message ?? '');
  if (/unknown .*(field|column|option)/.test(m)) return 'unknown_field';
  if (/could not be read/.test(m)) return 'invalid_type';
  if (/too many|at most|too long|too large|exceeds/.test(m)) return 'too_large';
  if (/duplicate/.test(m)) return 'duplicate';
  if (/^required/.test(m)) return 'required';
  if (/must be one of|must be none\||must be web\||must be human\||must be self-declared\||must be 'shadow'|must be 'open'/.test(m)) return 'invalid_enum';
  if (/between|must not be negative|must not exceed|out of|within/.test(m)) return 'out_of_range';
  if (/must be an? (object|array|string|boolean|finite number|integer|non-empty string)/.test(m)) return 'invalid_type';
  return 'invalid_value';
}

/** Return copies of error items guaranteed to carry a stable `code`. */
export function withErrorCodes(errors) {
  if (!Array.isArray(errors)) return errors;
  // Bound echoed paths/messages: an unknown-field name can be megabytes
  // of attacker text and must not ride into logs/responses unbounded.
  return errors.slice(0, 100).map(e => {
    const path = String(e?.path ?? '').slice(0, 256);
    const message = String(e?.message ?? '').slice(0, 500);
    return { path, message,
      code: typeof e?.code === 'string' ? e.code : errorCodeFor(path, message) };
  });
}

export class VeranthValidationError extends Error {
  constructor(errors) {
    const coded = withErrorCodes(Array.isArray(errors) ? errors : []);
    super('VERANTH validation failed: ' + coded.map(e => `${e.path}: ${e.message}`).join('; '));
    this.name = 'VeranthValidationError';
    this.code = 'VERANTH_VALIDATION_FAILED';
    this.errors = coded;
    // Plain-language guidance for integrators (and the humans reading
    // their logs): what happened, and what to do next. Branch on
    // `code` / errors[].code in code, never on message text.
    this.hint = '輸入資料有問題，已拒絕評估（不會因此放行）。' +
      '請看 errors 裡每一項的 path（哪個欄位）和 code（問題類型），修正後再送；' +
      '訊號必須由你的伺服器計算，不要直接接受使用者填的值。' +
      ' (Input was rejected and not assessed; fix each errors[].path and retry.)';
  }
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
// Control / bidi-override / zero-width characters have no place in ids:
// they forge log lines, spoof admin UI, and split one identity into two
// visually identical ones. Padding is rejected for the same reason
// (' a' vs 'a' duplicate evasion); callers trim before submitting.
export const UNSAFE_TEXT_RE =
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/;
export const hasUnsafeTextChars = v =>
  typeof v === 'string' && UNSAFE_TEXT_RE.test(v);
const isNonEmptyString = (v, max) =>
  typeof v === 'string' && v.length > 0 && v.length <= max &&
  v.trim() === v && !UNSAFE_TEXT_RE.test(v);
/** Identifier safe for logs, CSV export and downstream matching:
 *  strict string plus no spreadsheet-formula leading character. */
export const isSafeIdentifier = (v, max) =>
  isNonEmptyString(v, max) && !'=+@|%-'.includes(v[0]);
/** Spreadsheet-formula leading character, ignoring leading spaces
 *  (audit round 4): "=cmd", " =cmd" and "  @SUM(...)" all execute or
 *  misparse when a display name / scope is exported to CSV. Applied
 *  to free-text-ish fields (displayName, scopes, requestedScope)
 *  that are not strict identifiers. */
export const hasFormulaLeadingChar = v => {
  if (typeof v !== 'string') return false;
  const t = v.replace(/^ +/, '');
  return t.length > 0 && '=+@|%-'.includes(t[0]);
};
const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;
/** Strict ISO-8601 timestamp check. Date.parse alone silently
 *  normalizes impossible calendar dates (2026-02-31 -> Mar 3) and
 *  overflow times, so components are range-checked against the real
 *  calendar (including leap years) before parsing. */
export const isIsoTimestampString = v => {
  if (typeof v !== 'string' || v.length > 64) return false;
  const m = ISO_TIMESTAMP_RE.exec(v);
  if (!m) return false;
  const year = +m[1], month = +m[2], day = +m[3];
  const hour = +m[4], minute = +m[5], second = m[6] === undefined ? 0 : +m[6];
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30,
    31, 31, 30, 31, 30, 31][month - 1];
  if (day < 1 || day > daysInMonth) return false;
  if (m[7] !== 'Z') {
    const off = m[7].replace(':', '');
    const offHour = +off.slice(1, 3), offMinute = +off.slice(3, 5);
    if (offHour > 14 || offMinute > 59 || (offHour === 14 && offMinute > 0)) {
      return false;
    }
  }
  return Number.isFinite(Date.parse(v));
};
/** Field names that must never ride along in account/event/feedback
 *  payloads, at any nesting depth: a private key in an unknown or
 *  nested field is rejected loudly instead of being stripped/echoed,
 *  so the caller learns their secret leaked into the wrong place. */
const PRIVATE_KEY_FIELD_RE =
  /^(private[-_]?key|secret[-_]?key|signing[-_]?key|seed[-_]?phrase|mnemonic)$/i;
export function findPrivateKeyField(value, maxDepth = 8) {
  const seen = new Set();
  let budget = 512;
  const walk = (v, depth, path) => {
    if (!v || typeof v !== 'object' || depth > maxDepth || budget-- <= 0) {
      return null;
    }
    if (seen.has(v)) return null;
    seen.add(v);
    // Enumerate with an early stop instead of Object.keys(): a hostile
    // object/array with millions of keys must not amplify into a huge
    // key array before the 128-key scan cap applies (audit round 4).
    // Arrays are scanned by index up to the same cap, without ever
    // materializing their key list.
    const keys = [];
    try {
      if (Array.isArray(v)) {
        const n = Math.min(v.length, 128);
        for (let i = 0; i < n; i++) keys.push(String(i));
      } else {
        for (const key in v) {
          if (!Object.prototype.hasOwnProperty.call(v, key)) continue;
          keys.push(key);
          if (keys.length >= 128) break;
        }
      }
    } catch { return null; }
    for (const key of keys) {
      const childPath = path ? `${path}.${key}` : key;
      if (PRIVATE_KEY_FIELD_RE.test(key)) return childPath.slice(0, 256);
      let child;
      try { child = v[key]; } catch { continue; }
      const found = walk(child, depth + 1, childPath);
      if (found) return found;
    }
    return null;
  };
  return walk(value, 0, '');
}
/** Read an object's own enumerable keys exactly once into a plain
 *  snapshot (getter TOCTOU defense). Throws on hostile getters/proxies;
 *  callers convert that into a validation error. */
export function snapshotObject(obj, maxKeys = 64, knownFields = [],
    { knownOnly = false } = {}) {
  // Length/enumeration caps BEFORE materializing a key list (audit
  // round 4): Object.keys() on a million-element array/object
  // amplified memory before the maxKeys check ever ran. Arrays are
  // rejected on length alone; plain objects are enumerated with an
  // early stop at maxKeys + 1 own enumerable keys.
  if (Array.isArray(obj) && obj.length > maxKeys) return null;
  const keys = [];
  if (!knownOnly) {
    for (const key in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
      keys.push(key);
      if (keys.length > maxKeys) return null;
    }
  }
  // Known fields are read explicitly even when non-enumerable (class
  // getters live on the prototype): enumerability must not decide
  // whether e.g. a revocation flag exists.
  for (const k of knownFields) {
    if (!keys.includes(k) && k in obj) keys.push(k);
  }
  const out = {};
  for (const k of keys) {
    // Fast path assignment; only __proto__ needs defineProperty so it
    // becomes an own data property instead of setting the prototype.
    if (k === '__proto__') {
      Object.defineProperty(out, k,
        { value: obj[k], enumerable: true, writable: true, configurable: true });
    } else {
      out[k] = obj[k];
    }
  }
  return out;
}
const NON_ASCII_RE = /[^\x00-\x7f]/;
/** NFC-normalize, skipping the (already-NFC) pure-ASCII fast path. */
export const normalizeNfc = v =>
  (NON_ASCII_RE.test(v) ? v.normalize('NFC') : v);
const unreadable = path => ({
  ok: false,
  errors: withErrorCodes([{ path,
    message: 'input could not be read (getter/proxy threw)' }]),
  warnings: [], value: null
});

/** Validate a signals object (or an account containing `.signals`). */
export function validateAccountSignals(input) {
  try {
    const r = validateAccountSignalsInner(input);
    return { ...r, errors: withErrorCodes(r.errors),
      warnings: withErrorCodes(r.warnings) };
  } catch { return unreadable('signals'); }
}
function validateAccountSignalsInner(input) {
  const raw = isObject(input) && isObject(input.signals) ? input.signals : input;
  const errors = [];
  if (!isObject(raw)) {
    return { ok: false, errors: [{ path: 'signals', message: 'must be an object' }], warnings: [], value: null };
  }
  const signals = snapshotObject(raw, 64, SIGNAL_FIELDS);
  if (!signals) {
    return { ok: false, errors: [{ path: 'signals', message: 'too many fields' }],
      warnings: [], value: null };
  }
  const value = {};
  for (const field of SIGNAL_FIELDS) {
    if (signals[field] === undefined) continue;
    const v = signals[field];
    if (field === 'verificationLevel') {
      if (typeof v !== 'string' ||
          !Object.prototype.hasOwnProperty.call(VERIFICATION_SCORE, v)) {
        errors.push({ path: `signals.${field}`, message: 'must be one of none|email|phone|oauth|community' });
      } else value[field] = v;
    } else if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push({ path: `signals.${field}`, message: 'must be a finite number' });
    } else if (UNIT_FIELD_SET.has(field) && (v < 0 || v > 1)) {
      errors.push({ path: `signals.${field}`,
          message: `must be between 0 and 1 (got ${v}); signals are 0..1 scores computed by your server` });
    } else if (COUNT_FIELD_SET.has(field)) {
      if (!Number.isInteger(v)) {
        errors.push({ path: `signals.${field}`, message: 'must be an integer count' });
      } else if (v < 0) {
        errors.push({ path: `signals.${field}`, message: 'must not be negative' });
      } else if (field === 'sharedHashClusterSize' && v < 1) {
        errors.push({ path: `signals.${field}`, message: 'must be at least 1' });
      } else if (v > COUNT_LIMITS[field]) {
        errors.push({ path: `signals.${field}`, message: `must be at most ${COUNT_LIMITS[field]}` });
      } else {
        value[field] = v + 0; // normalize -0
      }
    } else {
      value[field] = v + 0;
    }
  }
  for (const key of Object.keys(signals)) {
    if (!SIGNAL_FIELD_SET.has(key)) {
      errors.push({ path: `signals.${key}`, message: 'unknown signal field' });
    }
  }
  // An account cannot have been active on more days than it has existed
  // (+1 for the signup day itself: age 0, activeDays 1 is legitimate).
  if (typeof value.accountAgeDays === 'number' && typeof value.activeDays === 'number'
      && value.activeDays > value.accountAgeDays + 1) {
    errors.push({ path: 'signals.activeDays',
      message: 'must not exceed accountAgeDays + 1; check the account age/activity computation' });
  }
  // M5: completeness from actual fields; self-report can only lower it.
  const computed = computeDataCompleteness(value);
  value.dataCompleteness = typeof value.dataCompleteness === 'number'
    ? Math.min(value.dataCompleteness, computed)
    : computed;
  return { ok: errors.length === 0, errors, warnings: [], value: errors.length === 0 ? value : null };
}

/** Validate and normalize one account input for assessment. */
export function validateAccount(input) {
  try {
    const r = validateAccountInner(input);
    return { ...r, errors: withErrorCodes(r.errors),
      warnings: withErrorCodes(r.warnings) };
  } catch { return unreadable('account'); }
}
function validateAccountInner(rawInput) {
  const errors = [];
  const warnings = [];
  if (!isObject(rawInput)) {
    return { ok: false, errors: [{ path: 'account', message: 'must be an object' }], warnings, value: null };
  }
  // Snapshot once: every field below is read from the snapshot, so a
  // getter cannot validate as one account and assess as another. The
  // agent object reference is kept for the brand lookup; its fields are
  // snapshotted separately.
  const input = snapshotObject(rawInput, 64, ACCOUNT_FIELDS);
  if (!input) {
    return { ok: false, errors: [{ path: 'account', message: 'too many fields' }],
      warnings, value: null };
  }
  for (const key of Object.keys(input)) {
    if (!ACCOUNT_FIELDS.includes(key)) {
      warnings.push({ path: key, message: 'unknown account field (ignored; check for typos)' });
    }
  }
  const pkPath = findPrivateKeyField(input);
  if (pkPath) {
    errors.push({ path: pkPath,
      message: 'private key material must never be sent in an account payload; remove it and rotate the key if it left your server' });
  }
  if (!isSafeIdentifier(input.id, MAX_ID_LENGTH)) {
    errors.push({ path: 'id',
      message: `required non-empty string (max ${MAX_ID_LENGTH} chars, no control/invisible characters or formula-leading character)` });
  }
  if (input.displayName !== undefined &&
      (typeof input.displayName !== 'string' ||
       input.displayName.length > MAX_DISPLAY_NAME_LENGTH ||
       UNSAFE_TEXT_RE.test(input.displayName) ||
       hasFormulaLeadingChar(input.displayName))) {
    errors.push({ path: 'displayName',
      message: `must be a string (max ${MAX_DISPLAY_NAME_LENGTH} chars, no control/invisible characters, no spreadsheet-formula leading character = + @ | % - even after spaces)` });
  }
  if (input.platform !== undefined && !['web','discord','forum','marketplace','other'].includes(input.platform)) {
    errors.push({ path: 'platform', message: 'must be web|discord|forum|marketplace|other' });
  }
  if (input.declaredType !== undefined && !['human','agent','unknown'].includes(input.declaredType)) {
    errors.push({ path: 'declaredType', message: 'must be human|agent|unknown' });
  }
  if (input.requestedScope !== undefined && input.requestedScope !== null &&
      (!isNonEmptyString(input.requestedScope, MAX_SCOPE_LENGTH) ||
       hasFormulaLeadingChar(input.requestedScope))) {
    errors.push({ path: 'requestedScope',
      message: `must be a non-empty string (max ${MAX_SCOPE_LENGTH} chars, no formula-leading character) naming the action scope under assessment` });
  }
  const sig = validateAccountSignals(input.signals ?? {});
  errors.push(...sig.errors);

  let agent = null;
  let requestedScope = isNonEmptyString(input.requestedScope, MAX_SCOPE_LENGTH)
    ? input.requestedScope : null;
  if (input.agent !== undefined && input.agent !== null) {
    if (!isObject(input.agent)) {
      errors.push({ path: 'agent', message: 'must be an object or null' });
    } else {
      const agentRef = input.agent;
      const a = snapshotObject(agentRef, 64, AGENT_FIELDS);
      if (!a) {
        errors.push({ path: 'agent', message: 'too many fields' });
      } else {
      for (const key of Object.keys(a)) {
        if (!AGENT_FIELDS.includes(key)) {
          warnings.push({ path: `agent.${key}`, message: 'unknown agent field (ignored; check for typos)' });
        }
      }
      if (a.principalId !== undefined && !isSafeIdentifier(a.principalId, MAX_ID_LENGTH)) {
        errors.push({ path: 'agent.principalId', message: `must be a non-empty string (max ${MAX_ID_LENGTH} chars)` });
      }
      if (a.agentId !== undefined && !isSafeIdentifier(a.agentId, MAX_ID_LENGTH)) {
        errors.push({ path: 'agent.agentId', message: `must be a non-empty string (max ${MAX_ID_LENGTH} chars)` });
      }
      if (Array.isArray(a.scopes) && a.scopes.length <= MAX_SCOPES) {
        a.scopes = Array.from(a.scopes); // snapshot elements once
      }
      if (a.scopes !== undefined &&
          (!Array.isArray(a.scopes) || a.scopes.length > MAX_SCOPES ||
           a.scopes.some(s => !isNonEmptyString(s, MAX_SCOPE_LENGTH) ||
             hasFormulaLeadingChar(s)) ||
           new Set(a.scopes).size !== a.scopes.length)) {
        // Duplicate scopes are rejected, not silently deduped: the
        // account/credential schemas declare uniqueItems, and the
        // runtime now actually enforces it (audit round 4).
        errors.push({ path: 'agent.scopes',
          message: `must be an array of at most ${MAX_SCOPES} unique non-empty strings (max ${MAX_SCOPE_LENGTH} chars each, no formula-leading character)` });
      }
      if (a.proofLevel !== undefined && !PROOF_LEVELS.includes(a.proofLevel)) {
        errors.push({ path: 'agent.proofLevel', message: 'must be self-declared|platform-verified|signed|cryptographically-signed' });
      }
      if (a.authorizationStatus !== undefined &&
          !AUTHORIZATION_STATUSES.includes(a.authorizationStatus)) {
        errors.push({ path: 'agent.authorizationStatus',
          message: 'must be none|declared|verified|expired|revoked|out-of-scope' });
      }
      if (a.untrustedClaim !== undefined && typeof a.untrustedClaim !== 'boolean') {
        errors.push({ path: 'agent.untrustedClaim', message: 'must be a boolean' });
      }
      if (a.revoked !== undefined && typeof a.revoked !== 'boolean') {
        errors.push({ path: 'agent.revoked', message: 'must be a boolean' });
      }
      if (a.expiresInDays !== undefined &&
          (typeof a.expiresInDays !== 'number' || !Number.isFinite(a.expiresInDays) ||
           Math.abs(a.expiresInDays) > 3650)) {
        errors.push({ path: 'agent.expiresInDays', message: 'must be a finite number within ±3650' });
      }
      if (a.expiresAt !== undefined && !isIsoTimestampString(a.expiresAt)) {
        errors.push({ path: 'agent.expiresAt', message: 'must be a valid ISO-8601 timestamp string' });
      }
      if (a.credentialId !== undefined && !isSafeIdentifier(a.credentialId, MAX_ID_LENGTH)) {
        errors.push({ path: 'agent.credentialId', message: `must be a non-empty string (max ${MAX_ID_LENGTH} chars)` });
      }
      if (a.requestedScope !== undefined &&
          (!isNonEmptyString(a.requestedScope, MAX_SCOPE_LENGTH) ||
           hasFormulaLeadingChar(a.requestedScope))) {
        errors.push({ path: 'agent.requestedScope',
          message: `must be a non-empty string (max ${MAX_SCOPE_LENGTH} chars, no formula-leading character)` });
      }
      if (a.verifiedAt !== undefined && !isIsoTimestampString(a.verifiedAt)) {
        errors.push({ path: 'agent.verifiedAt', message: 'must be a valid ISO-8601 timestamp string' });
      }

      // H1 trust boundary: only an internally branded agent object keeps
      // verified / out-of-scope. Everything else is a claim: proofLevel
      // is normalized to self-declared and a claimed 'verified' status
      // is downgraded to 'declared' (flagged so the engine can explain).
      const brand = __getAgentAuthorizationBrand(agentRef);
      if (brand) {
        // The action under assessment defaults to the one scope the
        // verification was bound to; an explicit account-level
        // requestedScope wins and is re-judged by the engine.
        if (requestedScope === null) requestedScope = brand.requestedScope;
        agent = {
          principalId: brand.principalId,
          agentId: brand.agentId,
          scopes: brand.scopes.slice(),
          proofLevel: 'signed',
          // Brand expiry is authoritative; raw expiresInDays/expiresAt
          // from a possibly-mutated object must not extend it.
          expiresAt: brand.expiresAt,
          revoked: a.revoked === true,
          // Live judgment (freshness / revocation registry / scope),
          // not the status frozen at verification time.
          authorizationStatus: agentAuthorizationStatus(
            { agent: agentRef, requestedScope }),
          credentialId: brand.credentialId,
          requestedScope: brand.requestedScope ?? undefined,
          verifiedAt: brand.verifiedAt !== null
            ? new Date(brand.verifiedAt).toISOString() : undefined
        };
        __brandAgentAuthorization(agent, brand);
      } else {
        if (requestedScope === null &&
            isNonEmptyString(a.requestedScope, MAX_SCOPE_LENGTH)) {
          requestedScope = a.requestedScope;
        }
        agent = {
          principalId: typeof a.principalId === 'string' ? a.principalId : 'unknown',
          agentId: typeof a.agentId === 'string' ? a.agentId
            : (typeof input.id === 'string' ? input.id : 'unknown'),
          scopes: Array.isArray(a.scopes) ? [...new Set(a.scopes)] : [],
          proofLevel: 'self-declared',
          expiresInDays: typeof a.expiresInDays === 'number' ? a.expiresInDays : undefined,
          expiresAt: typeof a.expiresAt === 'string' ? a.expiresAt : undefined,
          revoked: a.revoked === true,
          // An agent object exists, so claiming 'none' does not erase
          // it (audit round 4): normalize to 'declared' so the
          // unverified-agent guard cannot be bypassed by self-report.
          authorizationStatus: a.authorizationStatus === 'verified' ||
              a.authorizationStatus === 'none'
            ? 'declared'
            : (typeof a.authorizationStatus === 'string' ? a.authorizationStatus : undefined),
          untrustedClaim: a.untrustedClaim === true ||
            a.authorizationStatus === 'verified' ||
            ['signed', 'platform-verified', 'cryptographically-signed'].includes(a.proofLevel)
            ? true : undefined,
          // Unbranded credentialId/verifiedAt are claims, dropped;
          // requestedScope is kept so the engine can judge the action
          // against even the claimed scopes (safe direction only).
          requestedScope: isNonEmptyString(a.requestedScope, MAX_SCOPE_LENGTH)
            ? a.requestedScope : undefined
        };
      }
      }
    }
  }

  if (input.groups !== undefined && !isObject(input.groups)) {
    errors.push({ path: 'groups', message: 'must be an object when present' });
  }
  const groupsRaw = isObject(input.groups)
    ? snapshotObject(input.groups, 64, [...GROUP_FIELDS, ...GROUP_ALIASES]) : {};
  const groups = groupsRaw ?? {};
  if (!groupsRaw) errors.push({ path: 'groups', message: 'too many fields' });
  for (const key of Object.keys(groups)) {
    if (!GROUP_FIELDS.includes(key) && !GROUP_ALIASES.includes(key)) {
      warnings.push({ path: `groups.${key}`, message: 'unknown group field (ignored; check for typos)' });
    }
  }
  const groupValue = {};
  const groupAliases = { hashGroup: 'hash', contentGroup: 'content', syncGroup: 'sync', goalGroup: 'goal', longWindowGroup: 'longWindow' };
  for (const field of GROUP_FIELDS) {
    const candidates = [input[field], groups[field], groups[groupAliases[field]]]
      .filter(v => v !== undefined && v !== null && v !== '');
    const distinct = [...new Set(candidates.map(
      v => (typeof v === 'string' ? normalizeNfc(v) : v)))];
    if (distinct.length > 1) {
      errors.push({ path: field,
        message: 'conflicting group ids supplied via multiple aliases' });
      groupValue[field] = null;
      continue;
    }
    const v = candidates[0];
    if (v !== undefined && typeof v !== 'string') {
      errors.push({ path: field, message: 'must be a string group id or null' });
    } else if (typeof v === 'string' && !isSafeIdentifier(v, MAX_GROUP_ID_LENGTH)) {
      errors.push({ path: field,
        message: `group id must be 1-${MAX_GROUP_ID_LENGTH} chars with no control/invisible characters or formula-leading character` });
    } else {
      groupValue[field] = typeof v === 'string' ? normalizeNfc(v) : null;
    }
  }

  if (errors.length > 0) return { ok: false, errors, warnings, value: null };
  return {
    ok: true,
    errors: [],
    warnings,
    value: {
      id: input.id,
      // Empty/whitespace-only displayName falls back to id (the
      // account schema already promised this; runtime kept '').
      displayName: typeof input.displayName === 'string' &&
          input.displayName.trim().length > 0 ? input.displayName : input.id,
      platform: input.platform ?? 'web',
      declaredType: input.declaredType ?? (agent ? 'agent' : 'unknown'),
      signals: sig.value,
      agent,
      requestedScope,
      ...groupValue
    }
  };
}

// Recognized event metadata and its expected type (audit M17/L3).
const METADATA_STRING_FIELDS = [
  'hashedNetworkId','templateId','targetId','beneficiaryId',
  'syncGroupId','goalGroupId','longWindowGroupId'
];
const METADATA_BOOLEAN_FIELDS = ['inScope','reportUpheld','appealApproved'];
const MAX_METADATA_KEYS = 32;
// Aligned with VERANTH_LIMITS.maxMetadataStringLength (was 512 here,
// 256 there — audit round 4 schema/limits inconsistency).
const MAX_METADATA_STRING_LENGTH = 256;
// 2100-01-01: rejects absurd timestamps (e.g. 1e20) as validation
// errors instead of letting Date throw a RangeError downstream.
const MAX_EVENT_TIMESTAMP_MS = 4102444800000;

/** Validate one account event. */
export function validateEvent(event) {
  try {
    const r = validateEventInner(event);
    return { ...r, errors: withErrorCodes(r.errors),
      warnings: withErrorCodes(r.warnings) };
  } catch { return unreadable('event'); }
}
function validateEventInner(rawEvent) {
  const errors = [];
  const warnings = [];
  if (!isObject(rawEvent)) {
    return { ok: false, errors: [{ path: 'event', message: 'must be an object' }], warnings, value: null };
  }
  const event = snapshotObject(rawEvent, 64,
    ['type', 'accountId', 'timestamp', 'metadata']);
  if (!event) {
    return { ok: false, errors: [{ path: 'event', message: 'too many fields' }],
      warnings, value: null };
  }
  for (const key of Object.keys(event)) {
    if (!['type', 'accountId', 'timestamp', 'metadata'].includes(key)) {
      errors.push({ path: key, message: 'unknown event field' });
    }
  }
  if (!EVENT_TYPES.includes(event.type)) {
    errors.push({ path: 'type', message: `must be one of ${EVENT_TYPES.join('|')}` });
  }
  if (!isSafeIdentifier(event.accountId, MAX_ID_LENGTH)) {
    errors.push({ path: 'accountId',
      message: `required non-empty string (max ${MAX_ID_LENGTH} chars, no control/invisible characters or formula-leading character)` });
  }
  const ts = typeof event.timestamp === 'string'
    ? (isIsoTimestampString(event.timestamp) ? Date.parse(event.timestamp) : NaN)
    : (typeof event.timestamp === 'number' ? event.timestamp : NaN);
  if (!Number.isFinite(ts) || ts < 0 || ts > MAX_EVENT_TIMESTAMP_MS) {
    errors.push({ path: 'timestamp', message: 'required ISO-8601 string or epoch milliseconds within a sane range' });
  }
  let metadata = {};
  if (event.metadata !== undefined && !isObject(event.metadata)) {
    errors.push({ path: 'metadata', message: 'must be an object when present' });
  } else if (isObject(event.metadata)) {
    const md = snapshotObject(event.metadata, MAX_METADATA_KEYS,
      [...METADATA_STRING_FIELDS, ...METADATA_BOOLEAN_FIELDS, 'verificationLevel']);
    if (!md) {
      errors.push({ path: 'metadata', message: `at most ${MAX_METADATA_KEYS} keys` });
    } else {
      const pkPath = findPrivateKeyField(md);
      if (pkPath) {
        errors.push({ path: `metadata.${pkPath}`,
          message: 'private key material must never be sent in event metadata; remove it and rotate the key if it left your server' });
      }
      // Allowlist: only metadata aggregateEvents reads survives
      // normalization. Unknown keys (rawIp, rawEmail, free text...)
      // are dropped here at every layer, never stored or echoed.
      metadata = {};
      for (const field of [...METADATA_STRING_FIELDS,
          ...METADATA_BOOLEAN_FIELDS, 'verificationLevel']) {
        if (md[field] !== undefined) metadata[field] = md[field];
      }
      if (md.verificationLevel !== undefined &&
          (typeof md.verificationLevel !== 'string' ||
           !Object.prototype.hasOwnProperty.call(VERIFICATION_SCORE, md.verificationLevel))) {
        errors.push({ path: 'metadata.verificationLevel',
          message: 'must be one of none|email|phone|oauth|community' });
      }
      for (const field of METADATA_STRING_FIELDS) {
        if (md[field] !== undefined && !isSafeIdentifier(md[field], MAX_GROUP_ID_LENGTH)) {
          errors.push({ path: `metadata.${field}`,
            message: `must be a non-empty string (max ${MAX_GROUP_ID_LENGTH} chars, no control/invisible characters or formula-leading character)` });
        }
      }
      for (const field of METADATA_BOOLEAN_FIELDS) {
        if (md[field] !== undefined && typeof md[field] !== 'boolean') {
          errors.push({ path: `metadata.${field}`, message: 'must be a boolean' });
        }
      }
      // Unknown metadata is dropped by the allowlist above; it is
      // still type-bounded here so a nested/unbounded payload is a
      // loud validation error instead of silently riding through
      // aggregation (audit round 4: a private key nested at any
      // depth inside an unknown metadata object must error, never
      // be silently stripped — the depth check is simply "no
      // nested objects/arrays at all"). The returned metadata is
      // our snapshot copy, never the caller's object.
      for (const [key, v] of Object.entries(md)) {
        if (v !== null && !['string','number','boolean'].includes(typeof v)) {
          errors.push({ path: `metadata.${key}`,
            message: 'must be a string, number, boolean, or null; nested objects/arrays in metadata are rejected, not stripped (check for private key material)' });
        } else if (typeof v === 'string' &&
            (v.length > MAX_METADATA_STRING_LENGTH || UNSAFE_TEXT_RE.test(v))) {
          errors.push({ path: `metadata.${key}`, message: `string too long (max ${MAX_METADATA_STRING_LENGTH} chars) or contains control/invisible characters` });
        } else if (typeof v === 'number' && !Number.isFinite(v)) {
          errors.push({ path: `metadata.${key}`, message: 'must be a finite number' });
        }
      }
    }
  }
  if (errors.length > 0) return { ok: false, errors, warnings, value: null };
  return {
    ok: true,
    errors: [],
    warnings,
    value: {
      type: event.type,
      accountId: event.accountId,
      timestamp: new Date(ts).toISOString(),
      metadata
    }
  };
}
