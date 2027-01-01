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
//   length caps. (Unknown account/signal/agent/group fields used to
//   warn for typo detection; red-team M2 showed enumerating a
//   million-key object costs O(keys) in V8 even with an early stop,
//   so validateAccount now reads known fields only and ignores
//   unknown fields unread — see validateAccountInner. The M2
//   residual applied the same bound to validateEvent/event
//   metadata and feedback records; signed structures and
//   integrator options keep strict unknown-field rejection under a
//   key cap, because there a typo must fail closed.)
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

// Error text is log-bound: attacker-controlled field names ride in
// error paths/messages (unknown field "x\nFAKE LOG LINE"), so control
// characters (including CR/LF), bidi/zero-width spoofing characters,
// and lone surrogates are replaced before any error item leaves the
// SDK — a validation error must never forge a second log line
// (log injection, red-team M2 Low, written by Muse).
const ERROR_TEXT_UNSAFE_RE =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0d\ufeff\uffa0\ufff0-\ufffb]|\udb40[\udc00-\udc7f\udd00-\uddef]|(?<![^\s\ufe0e\ufe0f])[\ufe0e\ufe0f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
/** Replace log-unsafe characters in error text with U+FFFD. */
export const sanitizeErrorText = v =>
  String(v ?? '').replace(ERROR_TEXT_UNSAFE_RE, '\ufffd');

/** Return copies of error items guaranteed to carry a stable `code`. */
export function withErrorCodes(errors) {
  if (!Array.isArray(errors)) return errors;
  // Bound echoed paths/messages: an unknown-field name can be megabytes
  // of attacker text and must not ride into logs/responses unbounded.
  // Sanitize after slicing so a slice that cuts a surrogate pair in
  // half cannot leave a lone surrogate at the boundary either.
  return errors.slice(0, 100).map(e => {
    const path = sanitizeErrorText(String(e?.path ?? '').slice(0, 256));
    const message = sanitizeErrorText(String(e?.message ?? '').slice(0, 500));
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
// Control / bidi / format / tag characters have no place in ids or
// display names: they forge log lines, spoof admin UI, and split one
// identity into two visually identical ones (audit 2027-01-01,
// written by Muse). The set covers, beyond C0/C1 controls:
// soft hyphen U+00AD, combining grapheme joiner U+034F, Arabic
// letter mark U+061C, Hangul/Khmer fillers U+115F/U+1160/U+17B4/
// U+17B5, Mongolian vowel separator U+180E, zero-width and bidi
// marks U+200B-U+200F, bidi embeddings/overrides U+202A-U+202E,
// word joiner / invisible operators / bidi isolates / deprecated
// format controls U+2060-U+206F, braille blank U+2800, Hangul
// filler U+3164, variation selectors U+FE00-U+FE0D, BOM U+FEFF,
// halfwidth filler U+FFA0, specials U+FFF0-U+FFF8, language/tag
// characters U+E0000-U+E007F and variation-selector supplement
// U+E0100-U+E01EF (the last two written as surrogate pairs so the
// pattern needs no u flag and schemas can mirror it). Lone
// surrogates are rejected too (red-team M2 Low): they are not valid
// Unicode text and let two different byte strings claim to be one
// id. Padding is rejected for the same reason (' a' vs 'a'
// duplicate evasion); callers trim first.
//
// Deliberate allowances for legitimate names (decided 2027-01-01):
// - Ordinary emoji and other astral characters pass.
// - U+FE0E/U+FE0F (text/emoji presentation selectors, as in a heart
//   followed by U+FE0F) pass only immediately after a visible
//   character; a standalone or doubled selector is invisible
//   padding and is rejected.
// - U+200D (ZWJ) is rejected by UNSAFE_TEXT_RE itself, but
//   hasUnsafeTextChars — the policy check every caller should use —
//   allows it strictly inside an emoji sequence (pictograph, flag,
//   skin-tone or presentation selector on the left, pictograph or
//   flag on the right), so family/profession/flag emoji in a
//   display name pass while a ZWJ splitting letters does not.
export const UNSAFE_TEXT_RE =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0d\ufeff\uffa0\ufff0-\ufffb]|\udb40[\udc00-\udc7f\udd00-\uddef]|(?<![^\s\ufe0e\ufe0f])[\ufe0e\ufe0f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const EMOJI_ZWJ_RE =
  /(?<=\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{1F3FB}-\u{1F3FF}\uFE0E\uFE0F])\u200D(?=\p{Extended_Pictographic}|\p{Regional_Indicator})/gu;
export const hasUnsafeTextChars = v =>
  typeof v === 'string' &&
  UNSAFE_TEXT_RE.test(v.replace(EMOJI_ZWJ_RE, ''));
const isNonEmptyString = (v, max) =>
  typeof v === 'string' && v.length > 0 && v.length <= max &&
  v.trim() === v && !hasUnsafeTextChars(v);

// Confusable skeleton (audit 2027-01-01, written by Muse): fold an
// id/name to the shape a human reads — NFKC, lowercase, diacritic
// stripping, Cyrillic/Greek/Armenian/Latin look-alike folding, common
// leet folding, then drop everything that is not a letter or digit.
// Two ids with the same skeleton (admin vs Cyrillic-аdmin vs ADMIN
// vs adm1n) are visually confusable; they stay distinct ids (the
// platform owns id uniqueness), but validateAccount warns when an
// id or display name's skeleton is a reserved role word, and
// integrators can compare skeletons across their own roster with
// findConfusableIdCollisions. This is a warning aid with a finite
// fold table, not a proof that two names cannot be confused.
const SKELETON_FOLD = {
  '\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p',
  '\u0441': 'c', '\u0445': 'x', '\u0456': 'i', '\u0458': 'j',
  '\u04bb': 'h', '\u0455': 's', '\u0443': 'y', '\u0432': 'b',
  '\u043a': 'k', '\u043c': 'm', '\u043d': 'h', '\u0442': 't',
  '\u043f': 'n', '\u044f': 'r', '\u044d': 'e',
  '\u03b1': 'a', '\u03b2': 'b', '\u03b3': 'r', '\u03b5': 'e',
  '\u03b7': 'n', '\u03b8': 'o', '\u03b9': 'i', '\u03ba': 'k',
  '\u03bc': 'u', '\u03bd': 'v', '\u03bf': 'o', '\u03c0': 'n',
  '\u03c1': 'p', '\u03c3': 'o', '\u03c4': 't', '\u03c5': 'u',
  '\u03c7': 'x', '\u03c9': 'w', '\u03c2': 'c', '\u03f2': 'c',
  '\u03f3': 'j', '\u0585': 'o', '\u0578': 'n', '\u057d': 'u',
  '\u0251': 'a', '\u0131': 'i', '\u0142': 'l', '\u00f8': 'o',
  '\u0111': 'd', '\u0127': 'h', '\u0167': 't', '\u0192': 'f',
  '\u0269': 'i', '\u0254': 'c', '\u0259': 'e',
  '0': 'o', '3': 'e', '4': 'a', '5': 's', '7': 't', '1': 'i',
  '$': 's', '@': 'a', '\u20ac': 'e', '+': 't', '!': 'i', '|': 'i'
};
const SKELETON_FOLD_RE = new RegExp(
  '[' + Object.keys(SKELETON_FOLD).join('') + ']', 'g');
export function confusableSkeleton(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFKC').toLowerCase()
    .normalize('NFD').replace(/\p{Mn}/gu, '').normalize('NFC')
    .replace(SKELETON_FOLD_RE, ch => SKELETON_FOLD[ch] ?? ch)
    .replace(/[^\p{L}\p{N}]+/gu, '');
}
/** Groups of distinct ids (2+) sharing one confusable skeleton.
 *  Returns [{skeleton, ids}] with input order preserved; exact
 *  duplicates of one id are not a collision. Bounded input. */
export function findConfusableIdCollisions(ids) {
  if (!Array.isArray(ids) || ids.length > 100000) return [];
  const bySkeleton = new Map();
  for (const id of ids) {
    if (typeof id !== 'string' || id.length > 256) continue;
    const skeleton = confusableSkeleton(id);
    if (!skeleton) continue;
    if (!bySkeleton.has(skeleton)) bySkeleton.set(skeleton, []);
    const group = bySkeleton.get(skeleton);
    if (!group.includes(id)) group.push(id);
  }
  return [...bySkeleton.entries()]
    .filter(([, group]) => group.length > 1)
    .map(([skeleton, group]) => ({ skeleton, ids: group }));
}
const RESERVED_SKELETONS = new Set([
  'admin', 'administrator', 'official', 'system', 'moderator',
  'staff', 'support', 'verified', 'discord', 'veranth'
]);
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
// Fixed spellings of the names above (case variants included), probed
// with `in` checks instead of enumeration: validateAccount reads only
// known fields (see snapshotObject knownOnly), so a private-key-shaped
// top-level field would otherwise be silently ignored instead of
// loudly rejected. Probing a fixed list is O(list), never O(object).
const PRIVATE_KEY_FIELD_NAMES = Object.freeze([
  'privateKey', 'private_key', 'private-key', 'PrivateKey', 'PRIVATE_KEY',
  'secretKey', 'secret_key', 'secret-key', 'SecretKey', 'SECRET_KEY',
  'signingKey', 'signing_key', 'signing-key', 'SigningKey', 'SIGNING_KEY',
  'seedPhrase', 'seed_phrase', 'seed-phrase', 'SeedPhrase', 'SEED_PHRASE',
  'mnemonic', 'Mnemonic', 'MNEMONIC'
]);
/** Return the private-key-shaped field name present on `obj` (own or
 *  inherited, enumerable or not), or null. Never enumerates `obj`. */
export function findPrivateKeyFieldName(obj) {
  if (!obj || typeof obj !== 'object') return null;
  for (const name of PRIVATE_KEY_FIELD_NAMES) {
    if (name in obj) return name;
  }
  return null;
}
export function findPrivateKeyField(value, maxDepth = 8) {
  const seen = new Set();
  let budget = 512;
  const walk = (v, depth, path) => {
    if (!v || typeof v !== 'object' || depth > maxDepth || budget-- <= 0) {
      return null;
    }
    if (seen.has(v)) return null;
    seen.add(v);
    // Enumerate with an early stop instead of Object.keys(): this
    // bounds the allocated key array and the number of values read
    // (audit round 4). It does NOT make scanning a hostile plain
    // object cheap — V8 builds the enumeration cache for a
    // dictionary-mode object up front, so for-in over a million-key
    // object costs O(keys) even when breaking after 128 (measured
    // ~0.4s at 1M keys, red-team M2). Callers that must bound cost
    // against attacker-sized objects must not enumerate them at all:
    // validateAccount probes fixed field names instead (see
    // findPrivateKeyFieldName) and only passes small snapshots here.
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
  // Two modes, honestly distinguished (red-team M2, written by
  // Muse):
  // - knownOnly: reads only the named known fields via `in` checks.
  //   Cost is O(knownFields) no matter how many other keys the object
  //   carries — a million-key account object validates in well under
  //   a millisecond. Unknown fields are never read, stored, or
  //   echoed; the price is that unknown-field (typo) detection is
  //   impossible in this mode, because detecting unknown keys
  //   requires enumerating all of them.
  // - enumerating (default): plain objects are enumerated with an
  //   early stop at maxKeys + 1 own enumerable keys, which bounds the
  //   allocated key list and values read, but NOT total cost: V8
  //   builds the enumeration cache for a dictionary-mode object up
  //   front, so for-in over a million-key object is O(keys) even
  //   when breaking after 65 (measured ~0.4s at 1M keys). Use this
  //   mode only where unknown-field rejection is worth that cost and
  //   the object is not attacker-sized, or accept the linear cost.
  // Arrays are rejected on length alone in both modes.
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
  // Known-fields-only snapshot (red-team M2): enumerating a hostile
  // million-key signals object costs O(keys) in V8 even with an early
  // stop, so unknown signal fields are ignored unread instead of
  // reported. A typo'd signal name therefore drops that signal
  // (lowering dataCompleteness/confidence — the safe direction), it
  // does not error; integrators should check names against
  // SIGNAL_FIELDS / the schema. A private-key-shaped field name is
  // still rejected loudly via the fixed-name probe.
  const signals = snapshotObject(raw, 64, SIGNAL_FIELDS, { knownOnly: true });
  if (!signals) {
    return { ok: false, errors: [{ path: 'signals', message: 'too many fields' }],
      warnings: [], value: null };
  }
  const pkName = findPrivateKeyFieldName(raw);
  if (pkName) {
    errors.push({ path: `signals.${pkName}`,
      message: 'private key material must never be sent in an account payload; remove it and rotate the key if it left your server' });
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
  // Unknown signal fields: ignored unread (knownOnly snapshot above).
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
  // Snapshot once, known fields only: every field below is read from
  // the snapshot, so a getter cannot validate as one account and
  // assess as another. The agent object reference is kept for the
  // brand lookup; its fields are snapshotted separately.
  // Known-only is a deliberate DoS bound (red-team M2, written by
  // Muse): enumerating an attacker-sized object to detect unknown
  // fields costs O(keys) in V8 even with an early stop (~0.4s at 1M
  // keys, measured), so unknown account/agent/group/signal fields
  // are now ignored unread — never stored or echoed — instead of
  // warned about. The price is typo detection: a misspelled field
  // name silently drops that field (for signals/agent claims that
  // only lowers completeness/trust, the safe direction). Check field
  // names against the schema/SDK types. A private-key-shaped field
  // name at the top level of account/signals/agent/groups is still
  // rejected loudly via the fixed-name probe (O(list), no
  // enumeration); secret material buried inside an unknown nested
  // object is never read at all.
  const input = snapshotObject(rawInput, 64, ACCOUNT_FIELDS,
    { knownOnly: true });
  if (!input) {
    return { ok: false, errors: [{ path: 'account', message: 'too many fields' }],
      warnings, value: null };
  }
  const pkName = findPrivateKeyFieldName(rawInput);
  if (pkName) {
    errors.push({ path: pkName,
      message: 'private key material must never be sent in an account payload; remove it and rotate the key if it left your server' });
  }
  if (!isSafeIdentifier(input.id, MAX_ID_LENGTH)) {
    errors.push({ path: 'id',
      message: `required non-empty string (max ${MAX_ID_LENGTH} chars, no control/invisible characters or formula-leading character)` });
  }
  if (input.displayName !== undefined &&
      (typeof input.displayName !== 'string' ||
       input.displayName.length > MAX_DISPLAY_NAME_LENGTH ||
       hasUnsafeTextChars(input.displayName) ||
       hasFormulaLeadingChar(input.displayName))) {
    errors.push({ path: 'displayName',
      message: `must be a string (max ${MAX_DISPLAY_NAME_LENGTH} chars, no control/invisible characters, no spreadsheet-formula leading character = + @ | % - even after spaces)` });
  }
  // Confusable-skeleton warning (audit 2027-01-01): an id or display
  // name that merely LOOKS like a reserved role word (Cyrillic-аdmin,
  // ADMIN, adm1n) stays a distinct, valid id — the platform owns id
  // uniqueness — but the integrator is told, because a human admin
  // reading a card can be fooled by the shape. Warning, never error.
  for (const [field, value] of [['id', input.id],
      ['displayName', input.displayName]]) {
    if (typeof value === 'string' && value.length <= 256 &&
        RESERVED_SKELETONS.has(confusableSkeleton(value))) {
      warnings.push({ path: field,
        message: 'looks like a reserved role word after confusable folding (look-alike letters, case, or leet); verify this is not impersonation before trusting the name' });
    }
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
      const a = snapshotObject(agentRef, 64, AGENT_FIELDS,
        { knownOnly: true });
      if (!a) {
        errors.push({ path: 'agent', message: 'too many fields' });
      } else {
      const agentPkName = findPrivateKeyFieldName(agentRef);
      if (agentPkName) {
        errors.push({ path: `agent.${agentPkName}`,
          message: 'private key material must never be sent in an account payload; remove it and rotate the key if it left your server' });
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
          // Length-guarded: building a Set from a hostile
          // million-element scopes array before returning the
          // validation error would reintroduce the amplification
          // the length cap exists to prevent (red-team M2).
          scopes: Array.isArray(a.scopes) && a.scopes.length <= MAX_SCOPES
            ? [...new Set(a.scopes)] : [],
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
    ? snapshotObject(input.groups, 64, [...GROUP_FIELDS, ...GROUP_ALIASES],
        { knownOnly: true }) : {};
  const groups = groupsRaw ?? {};
  if (!groupsRaw) errors.push({ path: 'groups', message: 'too many fields' });
  if (isObject(input.groups)) {
    const groupsPkName = findPrivateKeyFieldName(input.groups);
    if (groupsPkName) {
      errors.push({ path: `groups.${groupsPkName}`,
        message: 'private key material must never be sent in an account payload; remove it and rotate the key if it left your server' });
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
// Known metadata string fields are capped at MAX_GROUP_ID_LENGTH
// (256, aligned with VERANTH_LIMITS.maxMetadataStringLength).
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
  // Known-fields-only snapshot (red-team M2 residual, written by
  // Muse): same bound as validateAccount. Enumerating an
  // attacker-sized event/metadata object to detect unknown fields
  // costs O(keys) in V8 even with an early stop, so unknown event
  // and metadata fields are ignored unread — never stored or
  // echoed. The price is typo detection: a misspelled field drops
  // that field/metadata (less evidence, lower completeness — the
  // safe direction); check names against the schema/SDK types, or
  // run schemas/event.schema.json at your boundary for strict
  // rejection. A private-key-shaped field name at the top level of
  // the event or its metadata still errors loudly via the
  // fixed-name probe (O(list), no enumeration); secret material
  // buried inside an unknown nested object is never read at all.
  const event = snapshotObject(rawEvent, 64,
    ['type', 'accountId', 'timestamp', 'metadata'], { knownOnly: true });
  if (!event) {
    return { ok: false, errors: [{ path: 'event', message: 'too many fields' }],
      warnings, value: null };
  }
  const eventPkName = findPrivateKeyFieldName(rawEvent);
  if (eventPkName) {
    errors.push({ path: eventPkName,
      message: 'private key material must never be sent in an event payload; remove it and rotate the key if it left your server' });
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
      [...METADATA_STRING_FIELDS, ...METADATA_BOOLEAN_FIELDS, 'verificationLevel'],
      { knownOnly: true });
    if (!md) {
      errors.push({ path: 'metadata', message: `at most ${MAX_METADATA_KEYS} keys` });
    } else {
      const pkName = findPrivateKeyFieldName(event.metadata);
      if (pkName) {
        errors.push({ path: `metadata.${pkName}`,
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
      // Unknown metadata fields are ignored unread (knownOnly
      // snapshot above): never stored, echoed, or type-checked, so
      // a nested/oversized unknown value cannot amplify cost or
      // ride into aggregation. Known fields are type-checked above.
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
