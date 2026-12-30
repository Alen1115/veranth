// Agent authorization credential prototype (Ed25519 via Node built-ins).
//
// PROTOTYPE KEY MANAGEMENT: keys are generated/held by the caller in memory.
// There is no issuer registry, key rotation, HSM, transparency log, or hosted
// revocation service. Do not treat this as production identity infrastructure.
// Credentials are bearer tokens: within their lifetime they can be replayed,
// and revocation is only as fresh as the list the caller supplies. The
// verification *result* is not a bearer token, though: it is bound to
// one expected agent id, one requested scope, and a 5-minute freshness
// window (see below), and a revocation discovered in this process
// invalidates earlier results for the same credential immediately.
//
// AUDIT FIXES (2026-12-27):
// - H1/H2: verification results and the agent objects derived from them
//   are branded by object identity (src/engine.js); forged
//   {status:'verified'} objects earn nothing, and out-of-scope keeps its
//   own status so the engine can refuse to allow it.
// - M3: malformed options fail closed ('invalid'), never open: bad
//   revocations type, unparseable `now`, and a missing scope all refuse
//   protection instead of silently skipping the check.
// - M4: strict credential field checks (non-empty ids/scopes, string
//   credentialId, issuedAt not in the future, expiresAt after issuedAt,
//   max 366-day lifetime), domain-separated signing input, and the
//   issuer private key is held in a closure, not exposed on the object.
//   NOTE: domain separation changes the signed bytes, so credentials
//   issued by older builds no longer verify; re-issue them.
// - Credential binding: `expectedAgentId` is REQUIRED and must equal
//   the signed payload agentId (missing -> 'agent-expected-id-required',
//   mismatch -> 'agent-id-mismatch', both invalid/fail closed), so a
//   credential issued to agent A cannot be presented for agent B.
//   The brand binds the single requested scope + verifiedAt; the
//   engine withholds protection for any other scope and after
//   AGENT_VERIFICATION_TTL_MS (5 minutes). Discovering a revocation
//   registers the credentialId in the engine, invalidating every
//   earlier brand for it in this process; the TTL bounds the same
//   window across processes. BREAKING: pre-existing verify calls
//   without expectedAgentId now return invalid — pass the agent id
//   your server expects for this account/action, never a value taken
//   from the credential itself.
// - Algorithm binding (red-team route 3, written by Muse): the
//   signing/verification key itself must be Ed25519, checked on the
//   KeyObject, not just the credential's `alg` label. Before this,
//   an RSA-512 key produced a 64-byte signature that verified under
//   the RSA public key while the credential claimed Ed25519 — and
//   RSA-512 is factorable, so anyone could forge. RSA/ECDSA/Ed448
//   keys are refused at issue and at verify.
// - `revocations` is REQUIRED at verify (red-team route 3, written
//   by Muse; same rule as Pass): omitting it used to silently mean
//   "nothing revoked" and verify. Pass the current list (an empty
//   array when there is none), or explicitly pass
//   allowMissingRevocationsUnsafe:true to accept that a revoked
//   credential may verify. BREAKING: verify calls without
//   revocations now return invalid ('agent-revocations-missing').
import {
  generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify,
  randomUUID, createPrivateKey, createPublicKey
} from 'node:crypto';
import {
  __brandAgentAuthorization, __brandVerificationResult, __getVerificationBrand,
  __revokeCredential, __isCredentialRevoked, agentAuthorizationStatus,
  AGENT_VERIFICATION_TTL_MS, resolveLocale
} from './engine.js';

export { AGENT_VERIFICATION_TTL_MS };
import {
  isSafeIdentifier, isIsoTimestampString, snapshotObject,
  findPrivateKeyField, findPrivateKeyFieldName, sanitizeErrorText
} from './validate.js';
import { canonicalJson } from './internal.js';

const CREDENTIAL_TYPE = 'veranth.agent-authorization';
const CREDENTIAL_VERSION = 1;
// Domain separation: signatures are only valid for this exact purpose.
const SIGNING_DOMAIN = 'veranth.agent-authorization.v1\n';
const MAX_CREDENTIAL_LIFETIME_MS = 366 * 86400000;
const CLOCK_SKEW_MS = 5 * 60000;
const MAX_ID_LENGTH = 128;
const MAX_SCOPES = 32;
const MAX_SCOPE_LENGTH = 64;

// Canonical JSON is shared with src/pass.js via src/internal.js
// (one implementation, byte-identical signing output; written by
// Muse).
function signingBytes(payload) {
  return Buffer.from(SIGNING_DOMAIN + canonicalJson(payload));
}
const isNonEmptyString = (v, max) => isSafeIdentifier(v, max);
function validScopes(scopes) {
  return Array.isArray(scopes) && scopes.length >= 1 && scopes.length <= MAX_SCOPES
    && scopes.every(s => isNonEmptyString(s, MAX_SCOPE_LENGTH));
}
function parseTime(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  // Strict calendar check: Date.parse alone normalizes 2026-02-31.
  if (typeof v === 'string') {
    return isIsoTimestampString(v) ? Date.parse(v) : NaN;
  }
  return NaN;
}

/** Algorithm binding (red-team route 3, written by Muse): only an
 *  Ed25519 key may sign or verify, whatever the credential's `alg`
 *  label claims. KeyObjects are checked directly; PEM/DER strings
 *  and buffers are parsed first so an RSA PEM cannot slip through
 *  as an untyped blob. Anything else returns null (fail closed).
 *  Small-order Ed25519 points are also refused for verification:
 *  a signature under a small-order public key can be forged
 *  without any private key (same check as src/pass.js). */
function ed25519PrivateKey(value) {
  try {
    const key = (value && typeof value === 'object' &&
        value.type === 'private')
      ? value
      : (typeof value === 'string' || Buffer.isBuffer(value))
        ? createPrivateKey(value) : null;
    return key && key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch { return null; }
}
function ed25519PublicKey(value) {
  try {
    let key = null;
    if (value && typeof value === 'object' && value.type === 'public') {
      key = value;
    } else if (value && typeof value === 'object' &&
        value.type === 'private') {
      // A private key passed where a public key belongs: derive
      // the public half rather than verifying with the private
      // object (and never echo it back).
      key = createPublicKey(value);
    } else if (typeof value === 'string' || Buffer.isBuffer(value)) {
      key = createPublicKey(value);
    }
    if (!key || key.asymmetricKeyType !== 'ed25519') return null;
    const der = key.export({ type: 'spki', format: 'der' });
    const cacheKey = der.toString('base64url');
    if (usablePointCache.has(cacheKey)) return key;
    if (!isUsableEd25519Point(der.subarray(der.length - 32))) {
      return null;
    }
    if (usablePointCache.size >= 1024) usablePointCache.clear();
    usablePointCache.add(cacheKey);
    return key;
  } catch { return null; }
}
const usablePointCache = new Set();
// Reject small-order / off-curve Ed25519 points ([8]P = identity):
// with such a public key anyone can forge a verifying signature.
// Plain curve arithmetic, mirroring src/pass.js (written by Muse).
const ED_P = (1n << 255n) - 19n;
const ED_D = (() => {
  const mod = a => ((a % ED_P) + ED_P) % ED_P;
  const inv = a => {
    let r = 1n; let b = mod(a); let e = ED_P - 2n;
    while (e > 0n) {
      if (e & 1n) r = (r * b) % ED_P;
      b = (b * b) % ED_P; e >>= 1n;
    }
    return r;
  };
  return mod(-121665n * inv(121666n));
})();
function isUsableEd25519Point(raw) {
  try {
    if (!Buffer.isBuffer(raw) || raw.length !== 32) return false;
    const mod = a => ((a % ED_P) + ED_P) % ED_P;
    const inv = a => {
      let r = 1n; let b = mod(a); let e = ED_P - 2n;
      while (e > 0n) {
        if (e & 1n) r = (r * b) % ED_P;
        b = (b * b) % ED_P; e >>= 1n;
      }
      return r;
    };
    const pow = (a, e) => {
      let r = 1n; let b = mod(a);
      while (e > 0n) {
        if (e & 1n) r = (r * b) % ED_P;
        b = (b * b) % ED_P; e >>= 1n;
      }
      return r;
    };
    let y = 0n;
    for (let i = 31; i >= 0; i -= 1) y = (y << 8n) | BigInt(raw[i]);
    const xSign = (y >> 255n) & 1n;
    y &= (1n << 255n) - 1n;
    if (y >= ED_P) return false;
    const y2 = (y * y) % ED_P;
    const x2 = mod((y2 - 1n) * inv(ED_D * y2 + 1n));
    let x = pow(x2, (ED_P + 3n) / 8n);
    if ((x * x) % ED_P !== x2) {
      x = (x * pow(2n, (ED_P - 1n) / 4n)) % ED_P;
      if ((x * x) % ED_P !== x2) return false;
    }
    if (x === 0n && xSign === 1n) return false;
    if ((x & 1n) !== xSign) x = ED_P - x;
    const add = ([x1, y1], [x2p, y2p]) => {
      const t = mod(ED_D * x1 * x2p * y1 * y2p);
      return [
        mod((x1 * y2p + x2p * y1) * inv(1n + t)),
        mod((y1 * y2p + x1 * x2p) * inv(1n - t))
      ];
    };
    let point = [x, y];
    point = add(point, point);
    point = add(point, point);
    point = add(point, point); // [8]P
    return !(point[0] === 0n && point[1] === 1n);
  } catch { return false; }
}

export function createAgentIssuer() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  // M4: privateKey stays in this closure; it is not a property of the
  // returned object, so logging/serializing the issuer cannot leak it.
  return {
    publicKey,
    issue(input) { return issueAgentCredential(input, privateKey); },
    verify(credential, options = {}) {
      // Bounded snapshot instead of spreading the caller's options
      // (red-team M2 residual): a spread enumerates/reads every
      // key and getter unbounded. verifyInner re-checks unknown
      // keys and the key cap, so a snapshot failure forwards the
      // original object for its fail-closed verdict.
      let snap = null;
      try {
        if (options && typeof options === 'object' &&
            !Array.isArray(options)) {
          snap = snapshotObject(options, 16,
            ['scope', 'expectedAgentId', 'now', 'revocations',
             'allowMissingRevocationsUnsafe', 'publicKey', 'locale']);
        }
      } catch { snap = null; }
      return verifyAgentAuthorization(credential,
        snap ? { ...snap, publicKey } : options);
    }
  };
}

/**
 * Issue a signed agent-authorization credential.
 * input: { principalId, agentId, scopes, expiresAt, issuedAt?, credentialId? }
 * Throws TypeError on any malformed field (fail closed at issuance).
 */
export function issueAgentCredential(rawInput, rawPrivateKey) {
  // Algorithm binding (red-team route 3, written by Muse): an
  // RSA-512 (or ECDSA/Ed448) key must never mint a credential that
  // claims alg Ed25519.
  const privateKey = ed25519PrivateKey(rawPrivateKey);
  if (!privateKey) {
    throw new TypeError('issueAgentCredential requires an Ed25519 private key');
  }
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new TypeError('issueAgentCredential requires an input object');
  }
  let input;
  try { input = snapshotObject(rawInput, 64,
      ['principalId', 'agentId', 'scopes', 'expiresAt', 'issuedAt', 'credentialId']); } catch {
    throw new TypeError('issueAgentCredential input could not be read');
  }
  if (!input) throw new TypeError('issueAgentCredential input has too many fields');
  if (findPrivateKeyField(input)) {
    throw new TypeError(
      'issueAgentCredential input must not contain private key material; ' +
      'pass the key as the separate argument and rotate it if it was logged');
  }
  for (const key of Object.keys(input)) {
    if (!['principalId', 'agentId', 'scopes', 'expiresAt', 'issuedAt',
      'credentialId'].includes(key)) {
      throw new TypeError(
        `issueAgentCredential unknown field "${sanitizeErrorText(String(key).slice(0, 64))}"`);
    }
  }
  if (Array.isArray(input.scopes) && input.scopes.length <= MAX_SCOPES) {
    input.scopes = Array.from(input.scopes);
  }
  if (!isNonEmptyString(input.principalId, MAX_ID_LENGTH) ||
      !isNonEmptyString(input.agentId, MAX_ID_LENGTH)) {
    throw new TypeError('issueAgentCredential requires non-empty principalId and agentId strings');
  }
  if (!validScopes(input.scopes)) {
    throw new TypeError(
      `issueAgentCredential requires 1-${MAX_SCOPES} non-empty scope strings`);
  }
  if (input.credentialId !== undefined && !isNonEmptyString(input.credentialId, MAX_ID_LENGTH)) {
    throw new TypeError('issueAgentCredential credentialId must be a non-empty string');
  }
  if ((typeof input.issuedAt === 'string' && !isIsoTimestampString(input.issuedAt)) ||
      (typeof input.expiresAt === 'string' && !isIsoTimestampString(input.expiresAt))) {
    throw new TypeError('issueAgentCredential timestamps must be ISO-8601 strings');
  }
  const issuedAtMs = input.issuedAt === undefined ? Date.now() : parseTime(input.issuedAt);
  const expiresAtMs = parseTime(input.expiresAt);
  if (!Number.isFinite(issuedAtMs)) {
    throw new TypeError('issueAgentCredential requires a valid issuedAt timestamp');
  }
  if (!Number.isFinite(expiresAtMs)) {
    throw new TypeError('issueAgentCredential requires a valid expiresAt ISO timestamp');
  }
  if (issuedAtMs > Date.now() + CLOCK_SKEW_MS) {
    throw new TypeError('issueAgentCredential issuedAt must not be in the future');
  }
  if (expiresAtMs <= issuedAtMs) {
    throw new TypeError('issueAgentCredential expiresAt must be after issuedAt');
  }
  if (expiresAtMs - issuedAtMs > MAX_CREDENTIAL_LIFETIME_MS) {
    throw new TypeError('issueAgentCredential lifetime must not exceed 366 days');
  }
  const payload = {
    credentialId: input.credentialId ?? randomUUID(),
    principalId: input.principalId,
    agentId: input.agentId,
    scopes: [...new Set(input.scopes)],
    issuedAt: new Date(issuedAtMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString()
  };
  let signature;
  try {
    signature = cryptoSign(null, signingBytes(payload), privateKey).toString('base64url');
  } catch {
    throw new TypeError('issueAgentCredential requires a valid Ed25519 private key');
  }
  return {
    type: CREDENTIAL_TYPE,
    version: CREDENTIAL_VERSION,
    proofLevel: 'cryptographically-signed',
    payload,
    signature: { alg: 'Ed25519', value: signature }
  };
}

const MAX_REVOCATIONS = 100000;
/** Snapshot + shape-check the revocations option once. Returns a Set of
 *  revoked ids, or null when malformed (caller must fail closed rather
 *  than treat it as "nothing revoked"). `undefined` also returns
 *  null here: revocations is required (red-team route 3, written by
 *  Muse), and the caller turns a missing list into
 *  'agent-revocations-missing' unless the caller explicitly passed
 *  allowMissingRevocationsUnsafe:true. */
function snapshotRevocations(revocations) {
  if (revocations === undefined) return null;
  if (!Array.isArray(revocations) || revocations.length > MAX_REVOCATIONS) {
    return null;
  }
  const out = new Set();
  for (const r of Array.from(revocations)) {
    if (typeof r === 'string') {
      if (!r) return null;
      out.add(r);
    } else if (r && typeof r === 'object' && !Array.isArray(r)) {
      // Known-fields-only (red-team M2 residual): only the id is
      // read, so a revocation entry carrying many extra keys still
      // revokes instead of enumerating O(keys) or failing the whole
      // list on the key cap.
      const snap = snapshotObject(r, 8, ['credentialId', 'id'],
        { knownOnly: true });
      if (!snap) return null;
      const id = snap.credentialId ?? snap.id;
      if (typeof id !== 'string' || id.length === 0) return null;
      out.add(id);
    } else {
      return null;
    }
  }
  return out;
}

/**
 * Verify a credential for one expected agent and one requested scope.
 * `expectedAgentId`, `scope`, and `revocations` are all REQUIRED:
 * without the agent id your server expects, a credential issued to
 * someone else could be replayed for this account; without a scope
 * there is no action to authorize; without the revocation list a
 * revoked credential would silently verify (pass an empty array
 * when nothing is revoked, or allowMissingRevocationsUnsafe:true
 * to explicitly accept that risk). Any of them missing is invalid,
 * never blanket protection. The issuer public key must be Ed25519;
 * any other algorithm is invalid however the credential labels
 * itself (written by Muse).
 * Returns { status, protected, reasons, payload, requestedScope,
 * verifiedAt, expectedAgentId } where status is one of
 * verified | declared | expired | revoked | out-of-scope | invalid | none.
 * Only `verified` (signature valid, agent id matches, in scope,
 * unexpired, unrevoked) is protected, and only for that one scope
 * for AGENT_VERIFICATION_TTL_MS after `verifiedAt`. Malformed
 * options/credentials fail closed as 'invalid'.
 * Options, credential, payload and signature are snapshotted exactly
 * once and unknown fields are rejected, so getter-backed objects cannot
 * present signed scopes to the signature check and wider scopes to the
 * scope check (TOCTOU), and deep/circular extra fields cannot reach the
 * canonicalizer.
 */
export function verifyAgentAuthorization(credential, options = {}) {
  const reasons = [];
  const meta = { requestedScope: null, verifiedAt: null, expectedAgentId: null };
  const done = (status, payload = null, brandInfo = null) => {
    const result = { status, protected: status === 'verified', reasons, payload,
      requestedScope: meta.requestedScope, verifiedAt: meta.verifiedAt,
      expectedAgentId: meta.expectedAgentId };
    if ((status === 'verified' || status === 'out-of-scope') && payload && brandInfo) {
      __brandVerificationResult(result, brandInfo);
    }
    return result;
  };
  const invalid = (code, text, payload = null) => {
    reasons.push({ code, text });
    return done('invalid', payload);
  };
  try {
    return verifyInner(credential, options, reasons, done, invalid, meta);
  } catch {
    // Hostile getter/proxy anywhere in the inputs: fail closed.
    return invalid('agent-credential-malformed',
      'Credential or options could not be read.');
  }
}

function verifyInner(credential, rawOptions, reasons, done, invalid, meta) {
  if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
    return invalid('agent-options-malformed', 'Verification options must be an object.');
  }
  const options = snapshotObject(rawOptions, 16,
    ['scope', 'expectedAgentId', 'now', 'revocations',
     'allowMissingRevocationsUnsafe', 'publicKey', 'locale']);
  if (!options) {
    return invalid('agent-options-malformed', 'Verification options have too many fields.');
  }
  for (const key of Object.keys(options)) {
    if (!['scope', 'expectedAgentId', 'now', 'revocations',
        'allowMissingRevocationsUnsafe', 'publicKey', 'locale'].includes(key)) {
      // A typo like `revocation:` must not silently skip revocation.
      return invalid('agent-options-malformed',
        `Unknown verification option "${sanitizeErrorText(String(key).slice(0, 64))}".`);
    }
  }
  // Locale for reason text (written by Muse): 'en' by default,
  // 'zh-TW' for Traditional Chinese. An unsupported locale fails
  // closed like every other malformed option. Developer-facing
  // malformed-input messages stay English in both locales.
  let en;
  try {
    en = resolveLocale(options.locale, 'en') === 'en';
  } catch {
    return invalid('agent-options-malformed',
      "locale must be 'en' or 'zh-TW'.");
  }
  if (!isNonEmptyString(options.scope, MAX_SCOPE_LENGTH)) {
    return invalid('agent-scope-required',
      'A requested scope is required; authorization is never blanket protection.');
  }
  meta.requestedScope = options.scope;
  if (!isNonEmptyString(options.expectedAgentId, MAX_ID_LENGTH)) {
    return invalid('agent-expected-id-required',
      'expectedAgentId is required: pass the agent id your server expects ' +
      'for this account/action so a credential issued to another agent ' +
      'cannot be replayed here. Never copy it from the credential itself.');
  }
  meta.expectedAgentId = options.expectedAgentId;
  const now = options.now === undefined ? Date.now() : parseTime(options.now);
  if (!Number.isFinite(now) || now < 0) {
    return invalid('agent-now-invalid', 'Verification time (now) is not a valid timestamp.');
  }
  if (options.allowMissingRevocationsUnsafe !== undefined &&
      typeof options.allowMissingRevocationsUnsafe !== 'boolean') {
    return invalid('agent-options-malformed',
      'allowMissingRevocationsUnsafe must be a boolean.');
  }
  // Revocations required (red-team route 3, written by Muse):
  // omitting the list must never silently mean "nothing revoked".
  if (options.revocations === undefined &&
      options.allowMissingRevocationsUnsafe !== true) {
    return invalid('agent-revocations-missing',
      'revocations is required: pass the current revocation list ' +
      '(an empty array when nothing is revoked) so a revoked ' +
      'credential cannot silently verify. Only pass ' +
      'allowMissingRevocationsUnsafe:true if you explicitly accept ' +
      'that risk.');
  }
  const revokedIds = options.revocations === undefined
    ? new Set() : snapshotRevocations(options.revocations);
  if (revokedIds === null) {
    return invalid('agent-revocations-malformed',
      'revocations must be an array of credential ids or {credentialId} objects.');
  }

  if (!credential) {
    reasons.push({ code: 'agent-none', text: 'No agent authorization credential presented.' });
    return done('none');
  }
  if (typeof credential !== 'object' || Array.isArray(credential)) {
    return invalid('agent-credential-malformed', 'Credential must be an object.');
  }
  const cred = snapshotObject(credential, 16,
    ['type', 'version', 'proofLevel', 'payload', 'signature']);
  if (!cred) return invalid('agent-credential-malformed', 'Credential has too many fields.');
  // Declared-only claims never earn protection.
  if (cred.proofLevel === 'self-declared' || !cred.signature || !cred.payload) {
    // Known-fields-only (red-team M2 residual): a declared payload
    // is attacker-presented and only allowlisted fields are echoed
    // below, so unknown fields are never enumerated or read. A
    // private-key-shaped field name still fails loudly via the
    // fixed-name probe.
    const rawPayload = (cred.payload && typeof cred.payload === 'object' &&
      !Array.isArray(cred.payload))
      ? snapshotObject(cred.payload, 16,
          ['credentialId', 'principalId', 'agentId', 'scopes',
           'issuedAt', 'expiresAt'], { knownOnly: true }) : null;
    if (rawPayload && findPrivateKeyFieldName(cred.payload)) {
      return invalid('agent-credential-malformed',
        'Credential payload must not contain private key material.');
    }
    // Echo only allowlisted, type-checked payload fields: returning
    // the raw declared payload leaked unknown/nested fields (incl.
    // private keys) back into results and logs.
    let p = null;
    if (rawPayload) {
      p = {};
      for (const field of ['credentialId', 'principalId', 'agentId',
          'issuedAt', 'expiresAt']) {
        if (typeof rawPayload[field] === 'string') p[field] = rawPayload[field];
      }
      if (Array.isArray(rawPayload.scopes)) {
        try {
          // Slice before filter/Array.from (audit round 4): a huge
          // scopes array must not amplify before the cap applies.
          p.scopes = rawPayload.scopes.slice(0, MAX_SCOPES)
            .filter(x => typeof x === 'string');
        } catch { p.scopes = []; }
      }
    }
    if (p && typeof p.agentId === 'string' && p.agentId &&
        p.agentId !== options.expectedAgentId) {
      return invalid('agent-id-mismatch',
        `Declared credential names agent "${sanitizeErrorText(String(p.agentId).slice(0, 128))}", ` +
        `not the expected agent "${options.expectedAgentId}".`, p);
    }
    reasons.push({ code: 'agent-declared-only', text: en
      ? 'Authorization is only claimed, with no verifiable proof presented; no authorization protection applies.'
      : '僅宣稱經授權、未提出可驗證證明，不享有授權保護。' });
    return done('declared', p);
  }
  for (const key of Object.keys(cred)) {
    if (!['type', 'version', 'proofLevel', 'payload', 'signature'].includes(key)) {
      return invalid('agent-credential-malformed', 'Credential has unknown fields.');
    }
  }
  if (typeof cred.payload !== 'object' || Array.isArray(cred.payload) ||
      typeof cred.signature !== 'object' || Array.isArray(cred.signature)) {
    return invalid('agent-credential-malformed', 'Credential structure is malformed.');
  }
  const payload = snapshotObject(cred.payload, 16,
    ['credentialId', 'principalId', 'agentId', 'scopes', 'issuedAt', 'expiresAt']);
  const signature = snapshotObject(cred.signature, 8, ['alg', 'value']);
  if (!payload || !signature) {
    return invalid('agent-credential-malformed', 'Credential structure is malformed.');
  }
  for (const key of Object.keys(payload)) {
    if (!['credentialId', 'principalId', 'agentId', 'scopes', 'issuedAt',
      'expiresAt'].includes(key)) {
      return invalid('agent-credential-malformed', 'Credential payload has unknown fields.');
    }
  }
  for (const key of Object.keys(signature)) {
    if (!['alg', 'value'].includes(key)) {
      return invalid('agent-credential-malformed', 'Credential signature has unknown fields.');
    }
  }
  if (Array.isArray(payload.scopes) && payload.scopes.length <= MAX_SCOPES) {
    payload.scopes = Array.from(payload.scopes);
  }
  const sigBytes = typeof signature.value === 'string' &&
    /^[A-Za-z0-9_-]{86}$/.test(signature.value)
    ? Buffer.from(signature.value, 'base64url') : null;
  if (cred.type !== CREDENTIAL_TYPE || cred.version !== CREDENTIAL_VERSION ||
      cred.proofLevel !== 'cryptographically-signed' ||
      !isNonEmptyString(payload.credentialId, MAX_ID_LENGTH) ||
      !isNonEmptyString(payload.principalId, MAX_ID_LENGTH) ||
      !isNonEmptyString(payload.agentId, MAX_ID_LENGTH) ||
      !validScopes(payload.scopes) ||
      // Hand-crafted signed credentials with duplicate scopes are
      // malformed (schema uniqueItems; audit round 4). Issuance
      // dedupes its input, so only foreign/hand-made payloads hit
      // this. Checked before signature verification, fail closed.
      new Set(payload.scopes).size !== payload.scopes.length ||
      !isIsoTimestampString(payload.issuedAt) ||
      !isIsoTimestampString(payload.expiresAt) ||
      signature.alg !== 'Ed25519' ||
      !sigBytes || sigBytes.length !== 64 ||
      sigBytes.toString('base64url') !== signature.value) {
    return invalid('agent-credential-malformed', 'Credential structure is malformed.', payload);
  }
  const issuedAtMs = Date.parse(payload.issuedAt);
  const expiresAtMs = Date.parse(payload.expiresAt);
  if (!Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs) ||
      expiresAtMs <= issuedAtMs ||
      expiresAtMs - issuedAtMs > MAX_CREDENTIAL_LIFETIME_MS) {
    return invalid('agent-credential-malformed',
      'Credential issuedAt/expiresAt are invalid or exceed the maximum lifetime.', payload);
  }
  if (!options.publicKey) {
    return invalid('agent-issuer-key-missing',
      'No issuer public key supplied; signature cannot be verified.', payload);
  }
  // Algorithm binding (red-team route 3, written by Muse): the
  // key itself must be Ed25519. An RSA-512 public key previously
  // verified a 64-byte RSA signature under an "Ed25519" label, and
  // RSA-512 is factorable. Non-Ed25519 (or small-order Ed25519)
  // keys are invalid, never a fallback algorithm.
  const issuerPublicKey = ed25519PublicKey(options.publicKey);
  if (!issuerPublicKey) {
    return invalid('agent-issuer-key-invalid',
      'Issuer public key is not a usable Ed25519 public key; ' +
      'other algorithms are refused however the credential labels ' +
      'itself.', payload);
  }
  let signatureOk = false;
  try {
    signatureOk = cryptoVerify(
      null, signingBytes(payload), issuerPublicKey, sigBytes);
  } catch { signatureOk = false; }
  if (!signatureOk) {
    return invalid('agent-signature-invalid', 'Credential signature does not verify.', payload);
  }
  // Identity binding, checked only on the signature-verified payload:
  // the credential must have been issued to the agent the caller
  // expects, not merely to somebody.
  if (payload.agentId !== options.expectedAgentId) {
    return invalid('agent-id-mismatch',
      `Credential was issued to agent "${payload.agentId}", not the expected ` +
      `agent "${options.expectedAgentId}"; refusing to protect this account.`,
      payload);
  }
  if (issuedAtMs > now + CLOCK_SKEW_MS) {
    return invalid('agent-not-yet-valid', 'Credential issuedAt is in the future.', payload);
  }
  if (revokedIds.has(payload.credentialId) ||
      __isCredentialRevoked(payload.credentialId)) {
    // Registering makes every earlier brand for this credential in
    // this process stop protecting at once (cached-object
    // invalidation); later verifies stay revoked even if a caller
    // forgets to pass the revocation list again.
    __revokeCredential(payload.credentialId);
    reasons.push({ code: 'agent-revoked', text: en
      ? 'AI agent authorization has been revoked; authorization protection no longer applies.'
      : 'AI 代理授權已被撤銷，失去授權保護。' });
    return done('revoked', payload);
  }
  if (expiresAtMs <= now) {
    reasons.push({ code: 'agent-expired', text: en
      ? 'AI agent authorization has expired; authorization protection no longer applies.'
      : 'AI 代理授權已過期，失去授權保護。' });
    return done('expired', payload);
  }
  // From here the result is branded, bound to this one requested
  // scope and to verifiedAt=now (5-minute freshness in the engine).
  meta.verifiedAt = new Date(now).toISOString();
  const brandInfo = status => ({ status, ...payload,
    requestedScope: options.scope, verifiedAt: now });
  if (!payload.scopes.includes(options.scope)) {
    reasons.push({
      code: 'agent-out-of-scope',
      text: `Requested scope "${options.scope}" is outside authorized scopes [${payload.scopes.join(', ')}]; authorization does not protect this action.`
    });
    return done('out-of-scope', payload, brandInfo('out-of-scope'));
  }
  reasons.push({
    code: 'agent-verified',
    text: en
      ? `AI agent authorization is proven (principal ${payload.principalId}, agent ${payload.agentId}, ` +
        `requested scope ${options.scope}; protection covers only this scope, for 5 minutes after verification).`
      : `AI 代理授權已證明（授權者 ${payload.principalId}，代理 ${payload.agentId}，` +
        `本次動作範圍 ${options.scope}；保護僅限此範圍、驗證後 5 分鐘內）。`
  });
  return done('verified', payload, brandInfo('verified'));
}

/** Convert a verification result into the account.agent shape the engine
 *  reads. Only a result actually produced by verifyAgentAuthorization
 *  (branded by identity, with a frozen payload snapshot) can yield a
 *  verified / out-of-scope agent; a forged or cloned result object is
 *  downgraded to declared. Pass the result object itself, unmodified,
 *  and assess promptly with account.requestedScope set to the action
 *  being performed: the brand protects only its bound scope and only
 *  for 5 minutes after verification, and a revocation discovered in
 *  this process invalidates it immediately. The returned
 *  authorizationStatus already reflects that live judgment.
 *  BEARER BOUNDARY (audit round 4): the returned object is a bearer
 *  token inside that window — whoever presents it in an assessment
 *  gets the protection. Within one assessBatch, the same credential
 *  protects only one account (the account whose id equals the
 *  credential agentId when present, otherwise the first user; other
 *  accounts are downgraded with reason 'agent-credential-shared').
 *  Across separate calls the engine cannot detect reuse, so bind
 *  verification to your own session/account state: verify per
 *  account and action with expectedAgentId from your server, never
 *  cache one verified object across accounts. account.id is not
 *  required to equal agentId (different id namespaces are fine). */
export function agentFromVerification(result, fallback = {}) {
  let fb = {};
  try {
    // Known-fields-only (red-team M2 residual): only these three
    // fallback fields are ever read.
    fb = (fallback && typeof fallback === 'object' && !Array.isArray(fallback))
      ? (snapshotObject(fallback, 16,
          ['principalId', 'agentId', 'scopes'], { knownOnly: true }) ?? {}) : {};
  } catch { fb = {}; }
  const brand = __getVerificationBrand(result);
  if (brand) {
    const agent = {
      principalId: brand.principalId,
      agentId: brand.agentId,
      scopes: brand.scopes.slice(),
      proofLevel: 'signed',
      expiresAt: brand.expiresAt,
      revoked: false,
      authorizationStatus: brand.status,
      credentialId: brand.credentialId,
      requestedScope: brand.requestedScope ?? undefined,
      verifiedAt: brand.verifiedAt !== null
        ? new Date(brand.verifiedAt).toISOString() : undefined
    };
    __brandAgentAuthorization(agent, brand);
    // Live judgment: stale (>5 min) or since-revoked brands must not
    // even *display* as verified; the engine re-judges at assessment.
    agent.authorizationStatus = agentAuthorizationStatus(
      { agent, requestedScope: brand.requestedScope });
    return agent;
  }
  let payload = {};
  let claimed;
  let requestedScope;
  try {
    const rawPayload = result?.payload;
    payload = (rawPayload && typeof rawPayload === 'object' &&
      !Array.isArray(rawPayload))
      ? (snapshotObject(rawPayload, 16,
          ['principalId', 'agentId', 'scopes', 'expiresAt'],
          { knownOnly: true }) ?? {}) : {};
    if (Array.isArray(payload.scopes) && payload.scopes.length <= MAX_SCOPES) {
      payload.scopes = Array.from(payload.scopes);
    }
    claimed = result?.status;
    requestedScope = result?.requestedScope;
  } catch { payload = {}; claimed = undefined; requestedScope = undefined; }
  // Safe-direction statuses pass through; a claimed 'verified' without
  // the internal brand is just a declaration.
  const status = ['none','declared','expired','revoked','out-of-scope'].includes(claimed)
    ? claimed : 'declared';
  return {
    principalId: isNonEmptyString(payload.principalId, MAX_ID_LENGTH) ? payload.principalId
      : (isNonEmptyString(fb.principalId, MAX_ID_LENGTH) ? fb.principalId : 'unknown'),
    agentId: isNonEmptyString(payload.agentId, MAX_ID_LENGTH) ? payload.agentId
      : (isNonEmptyString(fb.agentId, MAX_ID_LENGTH) ? fb.agentId : 'unknown'),
    scopes: validScopes(payload.scopes) ? payload.scopes.slice()
      : (Array.isArray(fb.scopes)
        ? fb.scopes.slice(0, MAX_SCOPES)
            .filter(s => isNonEmptyString(s, MAX_SCOPE_LENGTH))
        : []),
    proofLevel: 'self-declared',
    expiresAt: typeof payload.expiresAt === 'string' &&
      Number.isFinite(Date.parse(payload.expiresAt)) ? payload.expiresAt : undefined,
    revoked: status === 'revoked',
    authorizationStatus: status,
    requestedScope: isNonEmptyString(requestedScope, MAX_SCOPE_LENGTH)
      ? requestedScope : undefined
  };
}
