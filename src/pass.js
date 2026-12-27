// VERANTH Pass — Community Agent Pass core (written by Muse).
//
// Let AI agents enter human communities with accountability.
// 讓 AI 帶著責任，光明正大進社群。
//
// A pass proves AUTHORIZATION, not good behavior. Behavior is scored
// separately by the community / VERANTH engine and combined only at
// the recommendation step. Nothing here labels a pass holder with a
// character judgment; cards state facts (who is accountable, what the
// agent may and may not do, its behavior record, the recommendation)
// and a human admin always makes the final call. This module never
// kicks, bans, or enforces anything.
//
// Audit-hardened rules (do not weaken):
// - One pass = exactly one community, for every tier. The owner
//   issues one pass per community; that is what makes the pairwise
//   ownerRef sound. `ownerRef` must equal
//   derivePairwiseOwnerRef(ownerPublicKey, communityId); verification
//   recomputes it and fails on mismatch, so nobody can copy another
//   owner's ref or mint a fresh ref per pass to evade same-owner
//   grouping. Group coordinated passes by `ownerFingerprint`
//   (ownerKeyFingerprint of the owner public key), not by ownerRef.
// - Tier-3 `identityVerified:true` is only a claim until an attester
//   the community trusts has signed it (attestationSignature) and
//   the verifier passes that attester in `trustedAttesters`.
//   Unattested claims are worded as self-claimed everywhere, and the
//   official-announcements pack is never recommended `allow` without
//   a trusted attestation or explicit communityApprovedOfficial.
// - Verification results are branded (WeakMap) with the pass, action,
//   community, payload hash and time they were verified for.
//   recommendPassAction / formatPassAdminCard / formatPassMemberLabel
//   only grant "authorized" wording to a branded, fresh (<=5 min),
//   matching result. A plain pass object, a forged or deserialized
//   result, or a stale one is "authorization not proven".
// - New-pass observation is anchored on when the community first saw
//   the pass (`firstSeenAt`), not on the owner-chosen issuedAt:
//   backdating issuedAt cannot skip observation.
// - Proofs are bound to the exact pass payload (passPayloadHash),
//   are single-use (`consumedNonces` is required unless the caller
//   explicitly passes allowReplayUnsafe:true), and challenges live
//   at most five minutes.
//
// PROTOTYPE KEY MANAGEMENT (same warning as src/agent.js): keys are
// generated and held by the caller. There is no issuer registry, key
// rotation service, HSM, transparency log, or hosted revocation
// service, and no central personal-data database: passes, revocations
// and behavior records stay with each community. The owner public key
// must reach the verifier through a channel the community already
// relies on (for tier 2, the binding to the owner's community
// account); a key that arrives together with the pass proves only
// self-consistency, which is exactly why self-issued passes are
// tier 1 with the lowest privileges. Challenge nonces must be stored
// by the community until they expire and consumed on first use, or a
// captured proof can be replayed inside its 5-minute window.
import {
  generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify,
  randomUUID, randomBytes, createHash, createPublicKey, createPrivateKey
} from 'node:crypto';
import {
  isSafeIdentifier, isIsoTimestampString, snapshotObject, hasUnsafeTextChars
} from './validate.js';

export const PASS_TYPE = 'community-agent-pass';
export const PASS_VERSION = 1;
export const PASS_DEFAULT_TTL_DAYS = 30;
export const PASS_MAX_TTL_DAYS = 90;
export const PASS_CHALLENGE_TTL_MS = 5 * 60000;
export const PASS_NEW_OBSERVATION_DAYS = 7;

const SIGNING_DOMAIN = 'community-agent-pass.v1\n';
const PROOF_DOMAIN = 'community-agent-pass.proof.v1\n';
const ATTESTATION_DOMAIN = 'community-agent-pass.attestation.v1\n';
const CLOCK_SKEW_MS = 5 * 60000;
const CHALLENGE_FUTURE_SKEW_MS = 60000;
const BRAND_FRESH_MS = 5 * 60000;
const RENEW_GRACE_MS = 7 * 86400000;
const MAX_ID = 128;
const MAX_TEXT = 200;
const MAX_REVOCATIONS = 100000;
const MAX_TRUSTED_ATTESTERS = 32;

/** Permission packs. Owners pick a pack, not individual switches.
 *  `minimumTier` is the lowest accountability tier that may hold it. */
export const PERMISSION_PACKS = Object.freeze({
  'public-qa': Object.freeze({
    id: 'public-qa',
    labelEn: 'Public Q&A', labelZh: '公開問答',
    allowed: Object.freeze(['public-reply', 'answer-when-mentioned']),
    prohibited: Object.freeze(['direct-message', 'post-links', 'proactive-mention']),
    rateLimitPerMinute: 2, minimumTier: 1
  }),
  'community-helper': Object.freeze({
    id: 'community-helper',
    labelEn: 'Community helper', labelZh: '社群助手',
    allowed: Object.freeze(['public-reply', 'answer-when-mentioned', 'post-links-public']),
    prohibited: Object.freeze(['direct-message', 'proactive-mention']),
    rateLimitPerMinute: 5, minimumTier: 2
  }),
  'official-announcements': Object.freeze({
    id: 'official-announcements',
    labelEn: 'Official announcements', labelZh: '官方公告',
    allowed: Object.freeze(['post-announcements', 'public-reply', 'post-links-public']),
    prohibited: Object.freeze(['direct-message']),
    rateLimitPerMinute: 1, minimumTier: 3
  })
});

/** Community presets. Admins pick one preset, not a wall of switches.
 *  A pass below `minimumTier` is not auto-blocked: it is restricted
 *  (or sent to review under `strict`) so tier 1 stays possible with
 *  fewer privileges instead of forcing identity disclosure. */
export const COMMUNITY_PRESETS = Object.freeze({
  open: Object.freeze({
    id: 'open', labelEn: 'Open community', labelZh: '開放社群',
    minimumTier: 1, restrictNewPasses: false
  }),
  general: Object.freeze({
    id: 'general', labelEn: 'General community', labelZh: '一般社群',
    minimumTier: 2, restrictNewPasses: true
  }),
  strict: Object.freeze({
    id: 'strict', labelEn: 'Strict community', labelZh: '嚴格社群',
    minimumTier: 2, restrictNewPasses: true
  })
});

export const PASS_REASON_CODES = Object.freeze([
  'pass-verified', 'pass-declared-only', 'pass-proof-missing',
  'pass-proof-invalid', 'pass-challenge-expired', 'pass-challenge-replayed',
  'pass-signature-invalid', 'pass-owner-key-missing', 'pass-owner-key-invalid',
  'pass-agent-mismatch', 'pass-owner-ref-mismatch',
  'pass-community-mismatch', 'pass-out-of-scope', 'pass-expired',
  'pass-revoked', 'pass-not-yet-valid', 'pass-malformed',
  'pass-options-malformed', 'pass-new-observation', 'pass-below-preset-tier',
  'pass-coordinated-risk', 'pass-behavior-violations',
  'pass-behavior-clean', 'pass-self-issued',
  'pass-identity-attested', 'pass-identity-self-claimed',
  'pass-official-unattested', 'pass-verification-unbranded',
  'pass-verification-stale', 'pass-replay-protection-missing'
]);

const ACTION_LABELS = {
  'public-reply': ['reply in public', '公開回覆'],
  'answer-when-mentioned': ['answer when mentioned', '被標記時回答'],
  'post-links-public': ['post links in public channels', '在公開頻道貼連結'],
  'post-announcements': ['post announcements', '發布公告'],
  'direct-message': ['send direct messages', '私訊成員'],
  'post-links': ['post links', '貼連結'],
  'proactive-mention': ['proactively mention members', '主動標記成員']
};
const ALL_ACTIONS = Object.freeze(Object.keys(ACTION_LABELS));

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort()
    .map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}
function payloadHash(payload) {
  return createHash('sha256').update(canonical(payload)).digest('hex');
}

// --- text / identifier hygiene -------------------------------------------
// Bidi isolates/controls, Arabic letter mark, variation selectors and
// Unicode tag characters can visually forge names and split one
// identity into two look-alikes; they never belong in pass text.
const EXTRA_UNSAFE_RE =
  /[\u061c\u202a-\u202e\u2066-\u2069\ufe00-\ufe0f\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/u;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const OBFUSCATED_EMAIL_RE = /\uff20|\[\s*at\s*\]|\(\s*at\s*\)/i;
const MARKDOWN_RE = /[*_`~|<>[\]]/;
const IMPERSONATION_PREFIX_RE = /^(系統|管理員|官方|system|admin|official)/i;
const isId = v => isSafeIdentifier(v, MAX_ID) && !EXTRA_UNSAFE_RE.test(v) &&
  !EMAIL_RE.test(v);
const isText = v => typeof v === 'string' && v.length > 0 &&
  v.length <= MAX_TEXT && v.trim() === v && !hasUnsafeTextChars(v) &&
  !EXTRA_UNSAFE_RE.test(v);
/** Display names: plain text only, no markdown/HTML that could render
 *  as a link, badge or fake system notice in community clients. */
const isCleanName = v => isText(v) && !MARKDOWN_RE.test(v) &&
  !EMAIL_RE.test(v) && !OBFUSCATED_EMAIL_RE.test(v);
function isCleanPurpose(v) {
  if (!isText(v) || EMAIL_RE.test(v) || OBFUSCATED_EMAIL_RE.test(v)) return false;
  if (/https?:\/\/|www\./i.test(v)) return false; // no links in purpose
  if (/\d{7,}/.test(v)) return false; // phone / account-number-like runs
  if (/\d{3,4}[\s-]\d{3,4}[\s-]\d{3,4}/.test(v)) return false; // phone shape
  if (/[A-Za-z0-9+/=_-]{32,}/.test(v)) return false; // token-like blob
  return true;
}
/** Appeal route: a short plain label (no spaces, no markdown) such as
 *  `community-admin`, or one https:// URL. Nothing else — a free-text
 *  route is a phishing vector on the admin card. */
function isCleanAppealRoute(v) {
  if (!isText(v) || EMAIL_RE.test(v) || MARKDOWN_RE.test(v)) return false;
  if (v.startsWith('https://')) {
    try {
      const url = new URL(v);
      return url.protocol === 'https:' && !url.username && !url.password &&
        url.hostname.includes('.');
    } catch { return false; }
  }
  return !/\s/.test(v) && !/:\/\//.test(v);
}

// --- timestamps ------------------------------------------------------------
const ISO_PARTS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;
/** Strict ISO-8601: rejects overflow dates Date.parse would silently
 *  normalize (2026-02-31, 24:00, leap seconds, +99:99 offsets). */
function isStrictIsoTimestamp(v) {
  if (!isIsoTimestampString(v)) return false;
  const m = ISO_PARTS_RE.exec(v);
  if (!m) return false;
  const year = Number(m[1]); const month = Number(m[2]); const day = Number(m[3]);
  const hour = Number(m[4]); const minute = Number(m[5]);
  const second = m[6] === undefined ? 0 : Number(m[6]);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > daysInMonth[month - 1]) return false;
  if (m[7] !== 'Z') {
    const digits = m[7].slice(1).replace(':', '');
    if (Number(digits.slice(0, 2)) > 14 || Number(digits.slice(2)) > 59) {
      return false;
    }
  }
  return Number.isFinite(Date.parse(v));
}
function parseTime(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    return isStrictIsoTimestamp(v) ? Date.parse(v) : NaN;
  }
  return NaN;
}

// --- bounded array snapshot -------------------------------------------------
/** Read `.length` exactly once and cap it BEFORE iterating, so sparse
 *  huge arrays and length-lying proxies cannot force a huge
 *  allocation. Returns a fresh dense array, or null when malformed. */
function snapshotArray(value, cap) {
  try {
    if (!Array.isArray(value)) return null;
    const length = value.length;
    if (!Number.isInteger(length) || length < 0 || length > cap) return null;
    const out = new Array(length);
    for (let i = 0; i < length; i += 1) out[i] = value[i];
    return out;
  } catch { return null; }
}

// --- Ed25519 keys -------------------------------------------------------------
function publicKeyToString(key) {
  if (typeof key === 'string') return key;
  return key.export({ type: 'spki', format: 'der' }).toString('base64url');
}
function publicKeyFromString(text) {
  return createPublicKey({
    key: Buffer.from(text, 'base64url'), type: 'spki', format: 'der'
  });
}
// Reject small-order / off-curve Ed25519 points: with a small-order
// agent key anyone can forge a "proof" without holding any private
// key. Checked with plain curve arithmetic: the point must be on the
// curve, canonically encoded, and [8]P must not be the identity.
const ED_P = (1n << 255n) - 19n;
const ED_D = (() => {
  const mod = (a) => ((a % ED_P) + ED_P) % ED_P;
  const inv = (a) => {
    let r = 1n; let b = mod(a); let e = ED_P - 2n;
    while (e > 0n) { if (e & 1n) r = (r * b) % ED_P; b = (b * b) % ED_P; e >>= 1n; }
    return r;
  };
  return mod(-121665n * inv(121666n));
})();
function isUsableEd25519Point(raw) {
  try {
    if (!Buffer.isBuffer(raw) || raw.length !== 32) return false;
    const mod = (a) => ((a % ED_P) + ED_P) % ED_P;
    const inv = (a) => {
      let r = 1n; let b = mod(a); let e = ED_P - 2n;
      while (e > 0n) { if (e & 1n) r = (r * b) % ED_P; b = (b * b) % ED_P; e >>= 1n; }
      return r;
    };
    const pow = (a, e) => {
      let r = 1n; let b = mod(a);
      while (e > 0n) { if (e & 1n) r = (r * b) % ED_P; b = (b * b) % ED_P; e >>= 1n; }
      return r;
    };
    let y = 0n;
    for (let i = 31; i >= 0; i -= 1) y = (y << 8n) | BigInt(raw[i]);
    const xSign = (y >> 255n) & 1n;
    y &= (1n << 255n) - 1n;
    if (y >= ED_P) return false; // non-canonical encoding
    const y2 = (y * y) % ED_P;
    const x2 = mod((y2 - 1n) * inv(ED_D * y2 + 1n));
    let x = pow(x2, (ED_P + 3n) / 8n);
    if ((x * x) % ED_P !== x2) {
      x = (x * pow(2n, (ED_P - 1n) / 4n)) % ED_P; // multiply by sqrt(-1)
      if ((x * x) % ED_P !== x2) return false; // not on the curve
    }
    if (x === 0n && xSign === 1n) return false; // invalid encoding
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
const validKeyTextCache = new Set();
function validPublicKeyString(text) {
  if (typeof text !== 'string' || text.length < 40 || text.length > 200 ||
      !/^[A-Za-z0-9_-]+$/.test(text)) return false;
  if (validKeyTextCache.has(text)) return true;
  try {
    const key = publicKeyFromString(text);
    if (key.asymmetricKeyType !== 'ed25519' ||
        publicKeyToString(key) !== text) return false;
    const der = key.export({ type: 'spki', format: 'der' });
    if (!isUsableEd25519Point(der.subarray(der.length - 32))) return false;
    if (validKeyTextCache.size >= 1024) validKeyTextCache.clear();
    validKeyTextCache.add(text);
    return true;
  } catch { return false; }
}
/** Normalize a public key given as a KeyObject or base64url SPKI text.
 *  Returns { key, text } or null. Anything else (PEM, private keys,
 *  other algorithms, {key, dsaEncoding} wrappers) is rejected. */
function normalizePublicKey(value) {
  try {
    if (typeof value === 'string') {
      if (!validPublicKeyString(value)) return null;
      return { key: publicKeyFromString(value), text: value };
    }
    if (value && typeof value === 'object' && value.type === 'public' &&
        value.asymmetricKeyType === 'ed25519') {
      const text = publicKeyToString(value);
      if (!validPublicKeyString(text)) return null;
      return { key: value, text };
    }
    return null;
  } catch { return null; }
}
/** Require an Ed25519 private key (KeyObject or PEM). Returns
 *  { privateKey, publicKey, publicKeyText }; throws otherwise, so a
 *  pass can never be "Ed25519" in name but ECDSA/RSA in fact. */
function requireEd25519PrivateKey(value, label) {
  let privateKey = null;
  try {
    if (value && typeof value === 'object' && value.type === 'private') {
      privateKey = value;
    } else if (typeof value === 'string' || Buffer.isBuffer(value)) {
      privateKey = createPrivateKey(value);
    }
  } catch { privateKey = null; }
  if (!privateKey || privateKey.asymmetricKeyType !== 'ed25519') {
    throw new TypeError(`${label} requires an Ed25519 private key`);
  }
  const publicKey = createPublicKey(privateKey);
  return { privateKey, publicKey, publicKeyText: publicKeyToString(publicKey) };
}
function isCanonicalSignatureText(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{86}$/.test(v) &&
    Buffer.from(v, 'base64url').length === 64 &&
    Buffer.from(v, 'base64url').toString('base64url') === v;
}

/** Pairwise owner reference for the pass's one community: the same
 *  owner gets an unlinkable reference in every community, so passes
 *  cannot be used to stitch one person's identities across
 *  communities together. Verification recomputes this from the owner
 *  public key, so the ref cannot be copied or randomized. */
export function derivePairwiseOwnerRef(ownerPublicKey, communityId) {
  if (!isId(communityId)) {
    throw new TypeError('derivePairwiseOwnerRef requires a communityId');
  }
  const normalized = normalizePublicKey(ownerPublicKey);
  if (!normalized) {
    throw new TypeError('derivePairwiseOwnerRef requires an Ed25519 public key');
  }
  return 'owner_' + createHash('sha256')
    .update(`community-agent-pass.owner-ref.v1\0${communityId}\0${normalized.text}`)
    .digest('hex').slice(0, 32);
}

/** Stable grouping key for one owner key: sha256 hex of the SPKI
 *  base64url text. Communities group coordinated same-owner passes
 *  by this fingerprint (it is the same across that owner's passes
 *  in this community because the owner key is), never by ownerRef. */
export function ownerKeyFingerprint(ownerPublicKey) {
  let normalized = normalizePublicKey(ownerPublicKey);
  if (!normalized && ownerPublicKey && typeof ownerPublicKey === 'object' &&
      ownerPublicKey.type === 'private' &&
      ownerPublicKey.asymmetricKeyType === 'ed25519') {
    normalized = normalizePublicKey(createPublicKey(ownerPublicKey));
  }
  if (!normalized) {
    throw new TypeError('ownerKeyFingerprint requires an Ed25519 public key');
  }
  return createHash('sha256').update(normalized.text).digest('hex');
}

/** Sign a tier-3 identity attestation. The attester (a party the
 *  community chooses to trust, e.g. the platform) signs exactly
 *  {passId, agentId, displayName, ownerRef}; the owner puts the
 *  returned signature in the pass as `attestationSignature`, and
 *  verifiers list the attester's public key in `trustedAttesters`.
 *  Without that, identityVerified is a self-claim. */
export function signIdentityAttestation(rawFields, attesterPrivateKey) {
  const { privateKey } = requireEd25519PrivateKey(
    attesterPrivateKey, 'signIdentityAttestation');
  if (!rawFields || typeof rawFields !== 'object' || Array.isArray(rawFields)) {
    throw new TypeError('signIdentityAttestation requires a fields object');
  }
  let fields;
  try {
    fields = snapshotObject(rawFields, 16,
      ['passId', 'agentId', 'displayName', 'ownerRef']);
  } catch {
    throw new TypeError('signIdentityAttestation fields could not be read');
  }
  if (!fields || !isId(fields.passId) || !isId(fields.agentId) ||
      !isCleanName(fields.displayName) || !isId(fields.ownerRef)) {
    throw new TypeError(
      'signIdentityAttestation requires passId, agentId, displayName, and ownerRef');
  }
  const signed = {
    passId: fields.passId, agentId: fields.agentId,
    displayName: fields.displayName, ownerRef: fields.ownerRef
  };
  return cryptoSign(
    null, Buffer.from(ATTESTATION_DOMAIN + canonical(signed)), privateKey
  ).toString('base64url');
}

/** Attester keypair helper. The private key stays in this closure. */
export function createPassAttester() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey,
    publicKeyText: publicKeyToString(publicKey),
    sign(fields) { return signIdentityAttestation(fields, privateKey); }
  };
}

/** Owner keypair helper. The private key stays in this closure; the
 *  returned object can issue/renew/revoke but cannot leak the key by
 *  being logged or serialized. */
export function createPassOwner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey,
    publicKeyText: publicKeyToString(publicKey),
    fingerprint: ownerKeyFingerprint(publicKey),
    ownerRefFor(communityId) { return derivePairwiseOwnerRef(publicKey, communityId); },
    issue(input) { return issuePass(input, privateKey); },
    renew(pass, options = {}) {
      return renewPass(pass, { ...options, ownerPrivateKey: privateKey, ownerPublicKey: publicKey });
    },
    revoke(passId, reason) {
      return revokePass(passId, reason, ownerKeyFingerprint(publicKey));
    }
  };
}

/** Agent keypair helper. The agent private key proves, in real time,
 *  that the presenting account holds the key named in the pass; a
 *  screenshot or a copied pass file proves nothing. */
export function createPassAgent() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey,
    publicKeyText: publicKeyToString(publicKey),
    present(pass, challenge, options) {
      return presentPass(pass, challenge, privateKey, options);
    }
  };
}

const ISSUE_FIELDS = [
  'passId', 'agentId', 'agentDisplayName', 'agentPublicKey', 'purpose',
  'tier', 'ownerRef', 'displayName', 'identityVerified', 'attestationRef',
  'attestationSignature', 'issuerType', 'permissionPack', 'communities',
  'issuedAt', 'expiresAt', 'appealRoute'
];

/**
 * Issue a Community Agent Pass for exactly ONE community, signed by
 * the owner's Ed25519 key. Defaults: tier 2, 30-day expiry, public-qa
 * pack. `communities` must be a single-item array `[communityId]`
 * (issue one pass per community) and `ownerRef` must be
 * derivePairwiseOwnerRef(ownerPublicKey, communityId).
 * Tier-3 identityVerified:true additionally requires an explicit
 * passId, attestationRef, and attestationSignature from
 * signIdentityAttestation over that passId.
 * Throws TypeError on any malformed or unknown field (fail closed).
 * A pass never carries a real name (except a voluntary tier-3
 * display name), email, IP, password/token, or private chats;
 * unknown fields — including PII-shaped ones — are rejected.
 */
export function issuePass(rawInput, ownerPrivateKey) {
  const owner = requireEd25519PrivateKey(ownerPrivateKey, 'issuePass');
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new TypeError('issuePass requires an input object');
  }
  let input;
  try { input = snapshotObject(rawInput, 64, ISSUE_FIELDS); } catch {
    throw new TypeError('issuePass input could not be read');
  }
  if (!input) throw new TypeError('issuePass input has too many fields');
  for (const key of Object.keys(input)) {
    if (!ISSUE_FIELDS.includes(key)) {
      throw new TypeError(`issuePass unknown field "${String(key).slice(0, 64)}"`);
    }
  }
  const tier = input.tier ?? 2;
  const packId = input.permissionPack ?? 'public-qa';
  const pack = Object.prototype.hasOwnProperty.call(PERMISSION_PACKS, packId)
    ? PERMISSION_PACKS[packId] : null;
  if (!pack) {
    throw new TypeError(
      `issuePass permissionPack must be one of ${Object.keys(PERMISSION_PACKS).join('|')}`);
  }
  if (![1, 2, 3].includes(tier)) {
    throw new TypeError('issuePass tier must be 1, 2, or 3');
  }
  if (tier < pack.minimumTier) {
    throw new TypeError(
      `issuePass pack "${packId}" requires accountability tier ${pack.minimumTier} or higher`);
  }
  if (!isId(input.agentId) || !isCleanName(input.agentDisplayName) ||
      !isCleanPurpose(input.purpose)) {
    throw new TypeError(
      'issuePass requires agentId, agentDisplayName, and a one-line purpose ' +
      '(no email addresses, links, phone numbers, or tokens)');
  }
  if (input.passId !== undefined && !isId(input.passId)) {
    throw new TypeError('issuePass passId must be a non-empty id string');
  }
  const agentKey = normalizePublicKey(input.agentPublicKey);
  if (!agentKey) {
    throw new TypeError('issuePass requires the agent Ed25519 public key');
  }
  const communities = snapshotArray(input.communities, 1);
  if (!communities || communities.length !== 1 || !isId(communities[0])) {
    throw new TypeError(
      'issuePass communities must name exactly one community, e.g. ' +
      'communities: ["discord-demo"]; issue one pass per community ' +
      '("any-participating" and multi-community passes do not exist)');
  }
  const communityId = communities[0];
  if (!isId(input.ownerRef)) {
    throw new TypeError(
      'issuePass requires a pairwise ownerRef (see derivePairwiseOwnerRef); ' +
      'never put a real name, email, or cross-community id here');
  }
  if (input.ownerRef !== derivePairwiseOwnerRef(owner.publicKey, communityId)) {
    throw new TypeError(
      'issuePass ownerRef must equal derivePairwiseOwnerRef(ownerPublicKey, ' +
      'communityId) for this pass\'s one community; copied or random refs are refused');
  }
  const issuerType = input.issuerType ??
    (tier === 1 ? 'self' : tier === 2 ? 'community-bound' : 'self');
  if (!['self', 'community-bound', 'attested-identity'].includes(issuerType)) {
    throw new TypeError('issuePass issuerType must be self|community-bound|attested-identity');
  }
  if (tier === 1 && issuerType !== 'self') {
    throw new TypeError('issuePass tier 1 is self-issued by definition');
  }
  if (tier === 2 && issuerType !== 'community-bound') {
    throw new TypeError(
      'issuePass tier 2 must be community-bound (bound to the owner account in that community)');
  }
  const identityVerified = input.identityVerified ?? false;
  if (typeof identityVerified !== 'boolean') {
    throw new TypeError('issuePass identityVerified must be a boolean');
  }
  if (tier !== 3 && (input.displayName !== undefined || identityVerified ||
      input.attestationRef !== undefined ||
      input.attestationSignature !== undefined)) {
    throw new TypeError(
      'issuePass displayName/identityVerified exist only at tier 3 (voluntary public identity)');
  }
  if (tier === 3) {
    if (!isCleanName(input.displayName)) {
      throw new TypeError('issuePass tier 3 requires a voluntary displayName');
    }
    if (identityVerified &&
        (issuerType !== 'attested-identity' || !isId(input.attestationRef) ||
         !isCanonicalSignatureText(input.attestationSignature) ||
         input.passId === undefined)) {
      throw new TypeError(
        'issuePass identityVerified requires issuerType attested-identity, an ' +
        'attestationRef, an explicit passId, and an attestationSignature ' +
        '(signIdentityAttestation); an unattested claim must stay ' +
        'identityVerified:false and is shown as self-claimed');
    }
  }
  if ((input.attestationRef !== undefined ||
       input.attestationSignature !== undefined) && !identityVerified) {
    throw new TypeError(
      'issuePass attestationRef/attestationSignature require identityVerified:true');
  }
  const attestedTier3 = tier === 3 && identityVerified;
  if (!attestedTier3 &&
      (IMPERSONATION_PREFIX_RE.test(input.agentDisplayName) ||
       (tier === 3 && IMPERSONATION_PREFIX_RE.test(input.displayName)))) {
    throw new TypeError(
      'issuePass display names must not start with 系統/管理員/官方/System/' +
      'Admin/Official unless the tier-3 identity is attested');
  }
  const appealRoute = input.appealRoute ?? 'community-admin';
  if (!isCleanAppealRoute(appealRoute)) {
    throw new TypeError(
      'issuePass appealRoute must be a short plain label (no spaces or ' +
      'markdown) or an https:// URL');
  }
  if ((typeof input.issuedAt === 'string' && !isStrictIsoTimestamp(input.issuedAt)) ||
      (typeof input.expiresAt === 'string' && !isStrictIsoTimestamp(input.expiresAt))) {
    throw new TypeError('issuePass timestamps must be strict ISO-8601 strings');
  }
  const issuedAtMs = input.issuedAt === undefined ? Date.now() : parseTime(input.issuedAt);
  const expiresAtMs = input.expiresAt === undefined
    ? issuedAtMs + PASS_DEFAULT_TTL_DAYS * 86400000
    : parseTime(input.expiresAt);
  if (!Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs)) {
    throw new TypeError('issuePass requires valid issuedAt/expiresAt timestamps');
  }
  if (issuedAtMs > Date.now() + CLOCK_SKEW_MS) {
    throw new TypeError('issuePass issuedAt must not be in the future');
  }
  if (expiresAtMs <= issuedAtMs) {
    throw new TypeError('issuePass expiresAt must be after issuedAt');
  }
  if (expiresAtMs - issuedAtMs > PASS_MAX_TTL_DAYS * 86400000) {
    throw new TypeError(`issuePass lifetime must not exceed ${PASS_MAX_TTL_DAYS} days; renew instead`);
  }
  const accountability = { tier, ownerRef: input.ownerRef, issuerType };
  if (tier === 3) {
    accountability.displayName = input.displayName;
    accountability.identityVerified = identityVerified;
    if (identityVerified) {
      accountability.attestationRef = input.attestationRef;
      accountability.attestationSignature = input.attestationSignature;
    }
  }
  const payload = {
    passId: input.passId ?? randomUUID(),
    agentId: input.agentId,
    agentDisplayName: input.agentDisplayName,
    agentPublicKey: agentKey.text,
    purpose: input.purpose,
    accountability,
    permissionPack: packId,
    allowedActions: [...pack.allowed],
    prohibitedActions: [...pack.prohibited],
    rateLimitPerMinute: pack.rateLimitPerMinute,
    communities: [communityId],
    issuedAt: new Date(issuedAtMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    appealRoute
  };
  const signature = cryptoSign(
    null, Buffer.from(SIGNING_DOMAIN + canonical(payload)), owner.privateKey
  ).toString('base64url');
  return {
    type: PASS_TYPE, version: PASS_VERSION,
    proofLevel: 'cryptographically-signed',
    payload,
    signature: { alg: 'Ed25519', value: signature }
  };
}

/** Revocation record for one pass. Communities keep their own list;
 *  there is no central registry to phone home to. Pass the owner's
 *  fingerprint (ownerKeyFingerprint) so the revocation cannot be
 *  replayed against a different owner's pass that happens to share
 *  the passId. createPassOwner().revoke does this automatically. */
export function revokePass(passId, reason = 'owner-revoked', ownerFingerprint) {
  if (!isId(passId)) throw new TypeError('revokePass requires a passId');
  if (!isText(reason)) throw new TypeError('revokePass reason must be short text');
  const fingerprint = (ownerFingerprint && typeof ownerFingerprint === 'object')
    ? ownerFingerprint.ownerFingerprint : ownerFingerprint;
  if (fingerprint !== undefined &&
      (typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint))) {
    throw new TypeError('revokePass ownerFingerprint must be ownerKeyFingerprint output');
  }
  const record = { passId, reason, revokedAt: new Date().toISOString() };
  if (fingerprint !== undefined) record.ownerFingerprint = fingerprint;
  return record;
}

/**
 * Renewal is reissue: a fresh passId and window starting NOW (never
 * backdated), same accountability and pack. The old pass must verify
 * under the owner key first, so a tampered pass cannot be laundered
 * into a renewed one. `revocations` is REQUIRED (fail closed): a
 * revoked pass — including by owner-fingerprint entry — cannot be
 * renewed, and a pass expired more than 7 days ago cannot either;
 * issue a new one deliberately instead.
 * Identity attestation fields are preserved, but the attestation
 * signature binds the OLD passId, so a renewed pass is self-claimed
 * until re-attested: pass `passId` (the new id) plus a fresh
 * `attestationSignature`/`attestationRef` to renew attested.
 */
export function renewPass(pass, rawOptions = {}) {
  if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
    throw new TypeError('renewPass requires an options object');
  }
  const OPTION_FIELDS = [
    'ownerPrivateKey', 'ownerPublicKey', 'now', 'expiresAt', 'revocations',
    'passId', 'attestationRef', 'attestationSignature'
  ];
  let options;
  try {
    options = snapshotObject(rawOptions, 16, OPTION_FIELDS);
  } catch { throw new TypeError('renewPass options could not be read'); }
  if (!options) throw new TypeError('renewPass options have too many fields');
  for (const key of Object.keys(options)) {
    if (!OPTION_FIELDS.includes(key)) {
      throw new TypeError(
        `renewPass unknown option "${String(key).slice(0, 64)}" ` +
        '(issuedAt cannot be set: renewal starts now)');
    }
  }
  if (!options.ownerPrivateKey || !options.ownerPublicKey) {
    throw new TypeError('renewPass requires ownerPrivateKey and ownerPublicKey');
  }
  const owner = requireEd25519PrivateKey(options.ownerPrivateKey, 'renewPass');
  const ownerPublic = normalizePublicKey(options.ownerPublicKey);
  if (!ownerPublic || ownerPublic.text !== owner.publicKeyText) {
    throw new TypeError('renewPass ownerPublicKey must match the owner private key');
  }
  if (options.revocations === undefined) {
    throw new TypeError(
      'renewPass requires revocations (the community revocation list, ' +
      'possibly empty); renewal fails closed without it');
  }
  const now = options.now === undefined ? Date.now() : parseTime(options.now);
  if (!Number.isFinite(now) || now < 0) {
    throw new TypeError('renewPass now is not a valid timestamp');
  }
  const checked = readPass(pass);
  if (!checked.ok) throw new TypeError('renewPass pass is malformed');
  if (!verifyOwnerSignature(checked.payload, checked.signature, ownerPublic.key)) {
    throw new TypeError('renewPass pass signature does not verify under the owner key');
  }
  const p = checked.payload;
  if (p.accountability.ownerRef !==
      derivePairwiseOwnerRef(ownerPublic.key, p.communities[0])) {
    throw new TypeError('renewPass pass ownerRef does not bind to the owner key');
  }
  const revoked = snapshotRevocations(options.revocations, now);
  if (revoked === null) throw new TypeError('renewPass revocations are malformed');
  if (isRevoked(revoked, p.passId, ownerKeyFingerprint(ownerPublic.key))) {
    throw new TypeError('renewPass cannot renew a revoked pass; issue a new one deliberately');
  }
  if (now > Date.parse(p.expiresAt) + RENEW_GRACE_MS) {
    throw new TypeError(
      'renewPass pass expired more than 7 days ago; issue a new one deliberately');
  }
  if (Date.parse(p.issuedAt) > now + CLOCK_SKEW_MS) {
    throw new TypeError('renewPass pass is not yet valid');
  }
  return issuePass({
    // Attested passes need an explicit passId at issue; renewal
    // generates the fresh one (the preserved attestation signature
    // still binds the old passId until re-attested).
    passId: options.passId ??
      (p.accountability.identityVerified ? randomUUID() : undefined),
    agentId: p.agentId,
    agentDisplayName: p.agentDisplayName,
    agentPublicKey: p.agentPublicKey,
    purpose: p.purpose,
    tier: p.accountability.tier,
    ownerRef: p.accountability.ownerRef,
    displayName: p.accountability.displayName,
    identityVerified: p.accountability.identityVerified,
    attestationRef: options.attestationRef ?? p.accountability.attestationRef,
    attestationSignature:
      options.attestationSignature ?? p.accountability.attestationSignature,
    issuerType: p.accountability.issuerType,
    permissionPack: p.permissionPack,
    communities: p.communities,
    issuedAt: now,
    expiresAt: options.expiresAt,
    appealRoute: p.appealRoute
  }, owner.privateKey);
}

/** Community-issued challenge: one nonce, one community, one action,
 *  five minutes. The agent answers by signing it with its own key. */
export function createPassChallenge(rawInput = {}) {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new TypeError('createPassChallenge requires an input object');
  }
  let input;
  try {
    input = snapshotObject(rawInput, 16, ['communityId', 'action', 'now', 'nonce']);
  } catch { throw new TypeError('createPassChallenge input could not be read'); }
  if (!input) throw new TypeError('createPassChallenge input has too many fields');
  for (const key of Object.keys(input)) {
    if (!['communityId', 'action', 'now', 'nonce'].includes(key)) {
      throw new TypeError(`createPassChallenge unknown field "${String(key).slice(0, 64)}"`);
    }
  }
  if (!isId(input.communityId)) {
    throw new TypeError('createPassChallenge requires a communityId');
  }
  if (!ALL_ACTIONS.includes(input.action)) {
    throw new TypeError(`createPassChallenge action must be one of ${ALL_ACTIONS.join('|')}`);
  }
  const now = input.now === undefined ? Date.now() : parseTime(input.now);
  if (!Number.isFinite(now) || now < 0) {
    throw new TypeError('createPassChallenge now is not a valid timestamp');
  }
  const nonce = input.nonce ?? randomBytes(32).toString('base64url');
  if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(nonce)) {
    throw new TypeError('createPassChallenge nonce must be 32-128 base64url characters');
  }
  return {
    type: 'community-agent-pass.challenge',
    nonce, communityId: input.communityId, action: input.action,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + PASS_CHALLENGE_TTL_MS).toISOString()
  };
}

function proofBytes(fields) {
  return Buffer.from(PROOF_DOMAIN + canonical(fields));
}

/**
 * Agent-side answer to a challenge. Only the holder of the agent
 * private key named in the pass can produce this, and only for a
 * live challenge in the pass's one community for an allowed action:
 * presentPass refuses expired/future challenges, other communities,
 * prohibited actions, an expired pass, and any key that is not the
 * pass's Ed25519 agent key (no signing-oracle use). The proof is
 * bound to the exact payload via passPayloadHash.
 * options: { now } (defaults to Date.now()).
 */
export function presentPass(pass, challenge, agentPrivateKey, rawOptions = {}) {
  const agent = requireEd25519PrivateKey(agentPrivateKey, 'presentPass');
  const checked = readPass(pass);
  if (!checked.ok) throw new TypeError('presentPass pass is malformed');
  if (agent.publicKeyText !== checked.payload.agentPublicKey) {
    throw new TypeError(
      'presentPass agent key does not match the agentPublicKey named in the pass');
  }
  if (!challenge || typeof challenge !== 'object' || Array.isArray(challenge)) {
    throw new TypeError('presentPass requires a challenge object');
  }
  let ch;
  try {
    ch = snapshotObject(challenge, 16,
      ['type', 'nonce', 'communityId', 'action', 'issuedAt', 'expiresAt']);
  } catch { throw new TypeError('presentPass challenge could not be read'); }
  if (!ch || ch.type !== 'community-agent-pass.challenge' ||
      typeof ch.nonce !== 'string' ||
      !/^[A-Za-z0-9_-]{32,128}$/.test(ch.nonce) ||
      !isId(ch.communityId) || !ALL_ACTIONS.includes(ch.action) ||
      !isStrictIsoTimestamp(ch.issuedAt) || !isStrictIsoTimestamp(ch.expiresAt)) {
    throw new TypeError('presentPass challenge is malformed');
  }
  let options = {};
  if (rawOptions && typeof rawOptions === 'object' && !Array.isArray(rawOptions)) {
    try { options = snapshotObject(rawOptions, 8, ['now']) ?? {}; } catch {
      throw new TypeError('presentPass options could not be read');
    }
    for (const key of Object.keys(options)) {
      if (key !== 'now') {
        throw new TypeError(`presentPass unknown option "${String(key).slice(0, 64)}"`);
      }
    }
  } else if (rawOptions !== undefined && rawOptions !== null) {
    throw new TypeError('presentPass options must be an object');
  }
  const now = options.now === undefined ? Date.now() : parseTime(options.now);
  if (!Number.isFinite(now) || now < 0) {
    throw new TypeError('presentPass now is not a valid timestamp');
  }
  const challengeIssuedMs = Date.parse(ch.issuedAt);
  const challengeExpiresMs = Date.parse(ch.expiresAt);
  if (challengeExpiresMs <= challengeIssuedMs ||
      challengeExpiresMs - challengeIssuedMs > PASS_CHALLENGE_TTL_MS) {
    throw new TypeError('presentPass challenge window is malformed');
  }
  if (challengeIssuedMs > now + CHALLENGE_FUTURE_SKEW_MS) {
    throw new TypeError('presentPass challenge is dated in the future');
  }
  if (challengeExpiresMs <= now) {
    throw new TypeError('presentPass challenge has expired; ask for a fresh one');
  }
  if (ch.communityId !== checked.payload.communities[0]) {
    throw new TypeError(
      'presentPass challenge community is not this pass\'s one community');
  }
  if (!checked.payload.allowedActions.includes(ch.action) ||
      checked.payload.prohibitedActions.includes(ch.action)) {
    throw new TypeError(
      `presentPass action "${ch.action}" is not allowed by this pass`);
  }
  if (Date.parse(checked.payload.expiresAt) <= now) {
    throw new TypeError('presentPass pass has expired; renewal is reissue');
  }
  if (Date.parse(checked.payload.issuedAt) > now + CLOCK_SKEW_MS) {
    throw new TypeError('presentPass pass is not yet valid');
  }
  const fields = {
    passId: checked.payload.passId,
    agentId: checked.payload.agentId,
    communityId: ch.communityId,
    action: ch.action,
    nonce: ch.nonce,
    challengeIssuedAt: ch.issuedAt,
    challengeExpiresAt: ch.expiresAt,
    passPayloadHash: payloadHash(checked.payload)
  };
  const signature = cryptoSign(
    null, proofBytes(fields), agent.privateKey).toString('base64url');
  return { ...fields, signature: { alg: 'Ed25519', value: signature } };
}

const PAYLOAD_FIELDS = [
  'passId', 'agentId', 'agentDisplayName', 'agentPublicKey', 'purpose',
  'accountability', 'permissionPack', 'allowedActions', 'prohibitedActions',
  'rateLimitPerMinute', 'communities', 'issuedAt', 'expiresAt', 'appealRoute'
];
const ACCOUNTABILITY_FIELDS = [
  'tier', 'ownerRef', 'issuerType', 'displayName', 'identityVerified',
  'attestationRef', 'attestationSignature'
];

/** Snapshot + shape-check a pass exactly once. Unknown fields anywhere
 *  (including PII-shaped extras) make it malformed, never ignored.
 *  Array lengths are capped before any iteration. */
function readPass(pass) {
  try {
    if (!pass || typeof pass !== 'object' || Array.isArray(pass)) return { ok: false };
    const outer = snapshotObject(pass, 16,
      ['type', 'version', 'proofLevel', 'payload', 'signature']);
    if (!outer) return { ok: false };
    if (outer.proofLevel === 'self-declared' || !outer.signature || !outer.payload) {
      const p = (outer.payload && typeof outer.payload === 'object' &&
        !Array.isArray(outer.payload))
        ? snapshotObject(outer.payload, 32, PAYLOAD_FIELDS) : null;
      return { ok: false, declared: true, payload: p };
    }
    for (const key of Object.keys(outer)) {
      if (!['type', 'version', 'proofLevel', 'payload', 'signature'].includes(key)) {
        return { ok: false };
      }
    }
    if (outer.type !== PASS_TYPE || outer.version !== PASS_VERSION ||
        outer.proofLevel !== 'cryptographically-signed' ||
        typeof outer.payload !== 'object' || Array.isArray(outer.payload) ||
        typeof outer.signature !== 'object' || Array.isArray(outer.signature)) {
      return { ok: false };
    }
    const payload = snapshotObject(outer.payload, 32, PAYLOAD_FIELDS);
    const signature = snapshotObject(outer.signature, 8, ['alg', 'value']);
    if (!payload || !signature) return { ok: false };
    for (const key of Object.keys(payload)) {
      if (!PAYLOAD_FIELDS.includes(key)) return { ok: false };
    }
    for (const key of Object.keys(signature)) {
      if (!['alg', 'value'].includes(key)) return { ok: false };
    }
    if (!payload.accountability || typeof payload.accountability !== 'object' ||
        Array.isArray(payload.accountability)) return { ok: false };
    const accountability = snapshotObject(
      payload.accountability, 16, ACCOUNTABILITY_FIELDS);
    if (!accountability) return { ok: false };
    for (const key of Object.keys(accountability)) {
      if (!ACCOUNTABILITY_FIELDS.includes(key)) return { ok: false };
    }
    payload.accountability = accountability;
    payload.allowedActions = snapshotArray(payload.allowedActions, 16);
    payload.prohibitedActions = snapshotArray(payload.prohibitedActions, 16);
    payload.communities = snapshotArray(payload.communities, 1);
    const pack = Object.prototype.hasOwnProperty.call(
      PERMISSION_PACKS, payload.permissionPack)
      ? PERMISSION_PACKS[payload.permissionPack] : null;
    const sameList = (a, b) => Array.isArray(a) && a.length === b.length &&
      a.every((v, i) => v === b[i]);
    if (!pack ||
        !isId(payload.passId) || !isId(payload.agentId) ||
        !isCleanName(payload.agentDisplayName) ||
        !isCleanPurpose(payload.purpose) ||
        !validPublicKeyString(payload.agentPublicKey) ||
        ![1, 2, 3].includes(accountability.tier) ||
        accountability.tier < pack.minimumTier ||
        !isId(accountability.ownerRef) ||
        !['self', 'community-bound', 'attested-identity'].includes(accountability.issuerType) ||
        (accountability.tier === 1 && accountability.issuerType !== 'self') ||
        (accountability.tier === 2 && accountability.issuerType !== 'community-bound') ||
        !sameList(payload.allowedActions, pack.allowed) ||
        !sameList(payload.prohibitedActions, pack.prohibited) ||
        payload.rateLimitPerMinute !== pack.rateLimitPerMinute ||
        !Array.isArray(payload.communities) ||
        payload.communities.length !== 1 || !isId(payload.communities[0]) ||
        !isStrictIsoTimestamp(payload.issuedAt) ||
        !isStrictIsoTimestamp(payload.expiresAt) ||
        !isCleanAppealRoute(payload.appealRoute) ||
        signature.alg !== 'Ed25519' ||
        !isCanonicalSignatureText(signature.value)) {
      return { ok: false, payload };
    }
    if (accountability.tier !== 3 &&
        (accountability.displayName !== undefined ||
         accountability.identityVerified !== undefined ||
         accountability.attestationRef !== undefined ||
         accountability.attestationSignature !== undefined)) {
      return { ok: false, payload };
    }
    if (accountability.tier === 3) {
      if (!isCleanName(accountability.displayName) ||
          typeof accountability.identityVerified !== 'boolean' ||
          (accountability.identityVerified &&
            (accountability.issuerType !== 'attested-identity' ||
             !isId(accountability.attestationRef) ||
             !isCanonicalSignatureText(accountability.attestationSignature))) ||
          (!accountability.identityVerified &&
            (accountability.attestationRef !== undefined ||
             accountability.attestationSignature !== undefined))) {
        return { ok: false, payload };
      }
    }
    const attestedClaim = accountability.tier === 3 &&
      accountability.identityVerified === true;
    if (!attestedClaim &&
        (IMPERSONATION_PREFIX_RE.test(payload.agentDisplayName) ||
         (accountability.tier === 3 &&
          IMPERSONATION_PREFIX_RE.test(accountability.displayName)))) {
      return { ok: false, payload };
    }
    const issuedAtMs = Date.parse(payload.issuedAt);
    const expiresAtMs = Date.parse(payload.expiresAt);
    if (!Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs) ||
        expiresAtMs <= issuedAtMs ||
        expiresAtMs - issuedAtMs > PASS_MAX_TTL_DAYS * 86400000) {
      return { ok: false, payload };
    }
    return { ok: true, payload, signature };
  } catch {
    return { ok: false };
  }
}

function verifyOwnerSignature(payload, signature, ownerPublicKey) {
  try {
    const sigBytes = Buffer.from(signature.value, 'base64url');
    return cryptoVerify(
      null, Buffer.from(SIGNING_DOMAIN + canonical(payload)),
      ownerPublicKey, sigBytes);
  } catch { return false; }
}

/**
 * Normalize a revocation list. Entries are a passId string or
 * {passId, ownerFingerprint?, revokedAt?, reason?}. Returns an array
 * of {passId, ownerFingerprint|null}, or null when the container or
 * any entry is malformed (fail closed). Entries whose revokedAt is
 * more than 5 minutes in the future are not yet effective and are
 * ignored. An entry without ownerFingerprint matches that passId
 * under any owner; with one, only that owner's pass.
 */
function snapshotRevocations(revocations, nowMs = Date.now()) {
  if (revocations === undefined) return [];
  const entries = snapshotArray(revocations, MAX_REVOCATIONS);
  if (!entries) return null;
  const out = [];
  try {
    for (const entry of entries) {
      if (typeof entry === 'string') {
        if (!isId(entry)) return null;
        out.push({ passId: entry, ownerFingerprint: null });
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const snap = snapshotObject(entry, 8,
          ['passId', 'ownerFingerprint', 'revokedAt', 'reason']);
        if (!snap) return null;
        for (const key of Object.keys(snap)) {
          if (!['passId', 'ownerFingerprint', 'revokedAt', 'reason'].includes(key)) {
            return null;
          }
        }
        if (!isId(snap.passId)) return null;
        if (snap.ownerFingerprint !== undefined &&
            (typeof snap.ownerFingerprint !== 'string' ||
             !/^[0-9a-f]{64}$/.test(snap.ownerFingerprint))) return null;
        if (snap.reason !== undefined && !isText(snap.reason)) return null;
        if (snap.revokedAt !== undefined) {
          if (!isStrictIsoTimestamp(snap.revokedAt)) return null;
          if (Date.parse(snap.revokedAt) > nowMs + CLOCK_SKEW_MS) continue;
        }
        out.push({
          passId: snap.passId,
          ownerFingerprint: snap.ownerFingerprint ?? null
        });
      } else return null;
    }
  } catch { return null; }
  return out;
}
function isRevoked(revocations, passId, fingerprint) {
  return revocations.some(entry => entry.passId === passId &&
    (entry.ownerFingerprint === null ||
     entry.ownerFingerprint === fingerprint));
}

/** New-pass observation anchor: when the community first saw the
 *  pass, if known. Without a firstSeenAt, a pass issued more than a
 *  day ago is still treated as new — the owner-chosen issuedAt can
 *  be backdated, so it never shortens observation by itself. */
function computeIsNewPass(issuedAtMs, nowMs, firstSeenAtMs) {
  if (!Number.isFinite(nowMs)) return false;
  if (Number.isFinite(firstSeenAtMs)) {
    return nowMs - firstSeenAtMs < PASS_NEW_OBSERVATION_DAYS * 86400000;
  }
  if (!Number.isFinite(issuedAtMs)) return false;
  if (issuedAtMs < nowMs - 86400000) return true;
  return nowMs - issuedAtMs < PASS_NEW_OBSERVATION_DAYS * 86400000;
}

/**
 * Evaluate a pass payload against a community preset. Pure facts:
 * tier vs minimum, new-pass observation, pack vs tier.
 * `now` may be a timestamp or {now, firstSeenAt}; a fourth argument
 * {firstSeenAt} (or a firstSeenAt timestamp) is also accepted.
 */
export function evaluatePassPreset(passOrPayload, presetId = 'general', now = Date.now(), options) {
  const preset = Object.prototype.hasOwnProperty.call(COMMUNITY_PRESETS, presetId)
    ? COMMUNITY_PRESETS[presetId] : null;
  if (!preset) {
    throw new TypeError(
      `evaluatePassPreset preset must be one of ${Object.keys(COMMUNITY_PRESETS).join('|')}`);
  }
  let nowValue = now;
  let firstSeenAt;
  if (now && typeof now === 'object' && !(now instanceof Date)) {
    firstSeenAt = now.firstSeenAt;
    nowValue = now.now ?? Date.now();
  }
  if (options !== undefined) {
    firstSeenAt = (options && typeof options === 'object' &&
      !(options instanceof Date)) ? options.firstSeenAt : options;
  }
  const payload = passOrPayload?.payload ?? passOrPayload;
  const tier = payload?.accountability?.tier;
  const issuedAtMs = Date.parse(payload?.issuedAt ?? '');
  const nowMs = parseTime(nowValue);
  const firstSeenAtMs = firstSeenAt === undefined ? NaN : parseTime(firstSeenAt);
  const isNewPass = computeIsNewPass(issuedAtMs, nowMs, firstSeenAtMs);
  return {
    preset: preset.id,
    minimumTier: preset.minimumTier,
    tier: [1, 2, 3].includes(tier) ? tier : null,
    meetsMinimumTier: [1, 2, 3].includes(tier) && tier >= preset.minimumTier,
    isNewPass,
    restrictNewPasses: preset.restrictNewPasses,
    observation: isNewPass && preset.restrictNewPasses
  };
}

// --- verification branding ---------------------------------------------------
// Only results minted by verifyPassPresentation in this process carry
// a brand. recommend/card/label check it, so a forged, copied,
// deserialized or stale "verified" object earns nothing.
const verificationBrands = new WeakMap();
function brandVerification(result, brand) {
  verificationBrands.set(result, Object.freeze(brand));
  return result;
}
/** Returns {brand} when `verification` is a branded result whose
 *  payload/action/community still match the brand and that is fresh
 *  (verified within the last 5 minutes, not future-dated). */
function checkBrand(verification, nowMs) {
  if (!verification || typeof verification !== 'object') return null;
  const brand = verificationBrands.get(verification);
  if (!brand) return null;
  const age = nowMs - brand.verifiedAtMs;
  if (!Number.isFinite(age) || age > BRAND_FRESH_MS ||
      age < -CHALLENGE_FUTURE_SKEW_MS) return null;
  if (verification.action !== brand.action ||
      verification.communityId !== brand.communityId ||
      verification.status !== brand.status) return null;
  const payload = verification.payload ?? null;
  if (brand.payloadHash === null) {
    if (payload !== null) return null;
  } else {
    if (!payload || payload.passId !== brand.passId ||
        payload.agentId !== brand.agentId) return null;
    try {
      if (payloadHash(payload) !== brand.payloadHash) return null;
    } catch { return null; }
  }
  return brand;
}
function hasBrand(verification) {
  return Boolean(verification && typeof verification === 'object' &&
    verificationBrands.has(verification));
}

const VERIFY_OPTION_FIELDS = [
  'expectedAgentId', 'communityId', 'action', 'now', 'revocations',
  'ownerPublicKey', 'consumedNonces', 'allowReplayUnsafe',
  'trustedAttesters', 'communityApprovedOfficial', 'firstSeenAt'
];

/**
 * Verify one presentation: pass + real-time proof, for one expected
 * agent, the pass's one community, one action. Fail closed with
 * stable reason codes. A screenshot, a copied pass, or a bare claim
 * has no proof and earns nothing.
 * Options:
 * - expectedAgentId, communityId, action (required; never copy
 *   expectedAgentId from the pass itself)
 * - ownerPublicKey (required): Ed25519 public KeyObject or base64url
 *   SPKI text, obtained through a channel the community relies on
 * - consumedNonces (required Set kept until challenges expire, so
 *   each proof is single-use) — or allowReplayUnsafe:true to
 *   explicitly accept replay inside the 5-minute window
 * - revocations: array of passId strings or
 *   {passId, ownerFingerprint?, revokedAt?, reason?}
 * - trustedAttesters: array (max 32) of Ed25519 public keys
 *   (KeyObject or base64url SPKI text) whose identity attestations
 *   this community trusts
 * - communityApprovedOfficial: boolean; the community itself has
 *   approved this agent as its official announcer
 * - firstSeenAt: when this community first saw the pass (observation
 *   anchor); without it, backdating issuedAt cannot skip observation
 * - now: verification time (defaults to Date.now())
 * Returns a branded { status, authorized, reasons, payload, action,
 * communityId, verifiedAt, isNewPass, identityAttested,
 * communityApprovedOfficial, ownerFingerprint } where status is one
 * of verified | declared | expired | revoked | out-of-scope |
 * invalid. identityAttested is true only when a trusted attester's
 * signature checks out; otherwise a tier-3 identity claim is
 * self-claimed. Pass the SAME result object to recommendPassAction /
 * formatPassAdminCard / formatPassMemberLabel within 5 minutes.
 */
export function verifyPassPresentation(pass, proof, rawOptions = {}) {
  const reasons = [];
  const meta = {
    action: null, communityId: null, verifiedAt: null, nowMs: NaN,
    firstSeenAtMs: NaN, identityAttested: false,
    communityApprovedOfficial: false, ownerFingerprint: null
  };
  const done = (status, payload = null) => {
    const result = {
      status, authorized: status === 'verified', reasons, payload,
      action: meta.action, communityId: meta.communityId,
      verifiedAt: meta.verifiedAt,
      isNewPass: payload
        ? computeIsNewPass(Date.parse(payload.issuedAt), meta.nowMs,
            meta.firstSeenAtMs)
        : false,
      identityAttested: status === 'verified' && meta.identityAttested,
      communityApprovedOfficial: meta.communityApprovedOfficial,
      ownerFingerprint: meta.ownerFingerprint
    };
    return brandVerification(result, {
      status,
      passId: payload?.passId ?? null,
      agentId: payload?.agentId ?? null,
      communityId: meta.communityId,
      action: meta.action,
      verifiedAtMs: Number.isFinite(meta.nowMs) ? meta.nowMs : Date.now(),
      identityAttested: result.identityAttested,
      communityApprovedOfficial: meta.communityApprovedOfficial,
      ownerFingerprint: meta.ownerFingerprint,
      isNewPass: result.isNewPass,
      permissionPack: payload?.permissionPack ?? null,
      payloadHash: payload ? payloadHash(payload) : null
    });
  };
  const fail = (status, code, text, payload = null) => {
    reasons.push({ code, text });
    return done(status, payload);
  };
  try {
    if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
      return fail('invalid', 'pass-options-malformed', 'Verification options must be an object.');
    }
    const options = snapshotObject(rawOptions, 16, VERIFY_OPTION_FIELDS);
    if (!options) {
      return fail('invalid', 'pass-options-malformed', 'Verification options have too many fields.');
    }
    for (const key of Object.keys(options)) {
      if (!VERIFY_OPTION_FIELDS.includes(key)) {
        return fail('invalid', 'pass-options-malformed',
          `Unknown verification option "${String(key).slice(0, 64)}".`);
      }
    }
    if (!isId(options.expectedAgentId) || !isId(options.communityId) ||
        !ALL_ACTIONS.includes(options.action)) {
      return fail('invalid', 'pass-options-malformed',
        'expectedAgentId, communityId, and a known action are all required; ' +
        'never copy expectedAgentId from the pass itself.');
    }
    meta.action = options.action;
    meta.communityId = options.communityId;
    const now = options.now === undefined ? Date.now() : parseTime(options.now);
    if (!Number.isFinite(now) || now < 0) {
      return fail('invalid', 'pass-options-malformed', 'Verification time (now) is invalid.');
    }
    meta.nowMs = now;
    if (options.firstSeenAt !== undefined) {
      meta.firstSeenAtMs = parseTime(options.firstSeenAt);
      if (!Number.isFinite(meta.firstSeenAtMs) || meta.firstSeenAtMs < 0) {
        return fail('invalid', 'pass-options-malformed', 'firstSeenAt is invalid.');
      }
    }
    if (options.communityApprovedOfficial !== undefined &&
        typeof options.communityApprovedOfficial !== 'boolean') {
      return fail('invalid', 'pass-options-malformed',
        'communityApprovedOfficial must be a boolean.');
    }
    meta.communityApprovedOfficial = options.communityApprovedOfficial === true;
    if (options.allowReplayUnsafe !== undefined &&
        typeof options.allowReplayUnsafe !== 'boolean') {
      return fail('invalid', 'pass-options-malformed',
        'allowReplayUnsafe must be a boolean.');
    }
    if (options.consumedNonces !== undefined &&
        !(options.consumedNonces instanceof Set)) {
      return fail('invalid', 'pass-options-malformed',
        'consumedNonces must be a Set kept by the community until challenges expire.');
    }
    if (options.consumedNonces === undefined &&
        options.allowReplayUnsafe !== true) {
      return fail('invalid', 'pass-replay-protection-missing',
        'consumedNonces is required so each proof is single-use; pass a Set ' +
        'the community keeps until challenges expire, or explicitly accept ' +
        'replay with allowReplayUnsafe:true.');
    }
    const revoked = snapshotRevocations(options.revocations, now);
    if (revoked === null) {
      return fail('invalid', 'pass-options-malformed',
        'revocations must be an array of pass ids or ' +
        '{passId, ownerFingerprint?, revokedAt?, reason?} objects.');
    }
    let trustedAttesters = [];
    if (options.trustedAttesters !== undefined) {
      const entries = snapshotArray(options.trustedAttesters, MAX_TRUSTED_ATTESTERS);
      if (!entries) {
        return fail('invalid', 'pass-options-malformed',
          `trustedAttesters must be an array of at most ${MAX_TRUSTED_ATTESTERS} Ed25519 public keys.`);
      }
      for (const entry of entries) {
        const normalized = normalizePublicKey(entry);
        if (!normalized) {
          return fail('invalid', 'pass-options-malformed',
            'trustedAttesters entries must be Ed25519 public keys ' +
            '(KeyObject or base64url SPKI text).');
        }
        trustedAttesters.push(normalized.key);
      }
    }

    const checked = readPass(pass);
    if (checked.declared) {
      return fail('declared', 'pass-declared-only',
        '只宣稱有通行證、未提出可驗證的證與即時證明，不享有授權。' +
        ' (A claim or screenshot is not a pass.)', checked.payload ?? null);
    }
    if (!checked.ok) {
      return fail('invalid', 'pass-malformed',
        'Pass structure is malformed or carries unknown fields.', checked.payload ?? null);
    }
    const payload = checked.payload;
    if (options.ownerPublicKey === undefined || options.ownerPublicKey === null) {
      return fail('invalid', 'pass-owner-key-missing',
        'No owner public key supplied through a channel the community relies on; ' +
        'the pass signature cannot be checked.', payload);
    }
    const ownerPublic = normalizePublicKey(options.ownerPublicKey);
    if (!ownerPublic) {
      return fail('invalid', 'pass-owner-key-invalid',
        'Owner public key is not an Ed25519 public key (KeyObject or ' +
        'base64url SPKI text).', payload);
    }
    meta.ownerFingerprint = ownerKeyFingerprint(ownerPublic.key);
    if (!verifyOwnerSignature(payload, checked.signature, ownerPublic.key)) {
      return fail('invalid', 'pass-signature-invalid',
        'Pass signature does not verify (tampered pass or wrong owner key).', payload);
    }
    if (payload.agentId !== options.expectedAgentId) {
      return fail('invalid', 'pass-agent-mismatch',
        `Pass was issued to agent "${payload.agentId}", not the expected agent ` +
        `"${options.expectedAgentId}".`, payload);
    }
    if (payload.communities[0] !== options.communityId) {
      return fail('out-of-scope', 'pass-community-mismatch',
        'This pass is not valid in this community (one pass, one community).', payload);
    }
    if (payload.accountability.ownerRef !==
        derivePairwiseOwnerRef(ownerPublic.key, options.communityId)) {
      return fail('invalid', 'pass-owner-ref-mismatch',
        'Pass ownerRef does not bind to the owner key for this community ' +
        '(copied or randomized owner reference).', payload);
    }
    if (Date.parse(payload.issuedAt) > now + CLOCK_SKEW_MS) {
      return fail('invalid', 'pass-not-yet-valid', 'Pass issuedAt is in the future.', payload);
    }
    if (isRevoked(revoked, payload.passId, meta.ownerFingerprint)) {
      return fail('revoked', 'pass-revoked',
        '通行證已被撤銷，立刻失效。(Pass revoked; it no longer authorizes anything.)', payload);
    }
    if (Date.parse(payload.expiresAt) <= now) {
      return fail('expired', 'pass-expired',
        '通行證已到期，立刻失效；主人續期（重新發證）後才有效。' +
        ' (Pass expired; renewal is reissue.)', payload);
    }
    // Real-time proof: the presenting account must hold the agent key.
    if (!proof || typeof proof !== 'object' || Array.isArray(proof)) {
      return fail('declared', 'pass-proof-missing',
        '沒有即時證明：截圖或複製的證都不算，必須證明鑰匙在手。' +
        ' (No real-time proof; a screenshot or copied pass proves nothing.)', payload);
    }
    if (!payload.allowedActions.includes(options.action) ||
        payload.prohibitedActions.includes(options.action)) {
      return fail('out-of-scope', 'pass-out-of-scope',
        `Action "${options.action}" is outside this pass: allowed ` +
        `[${payload.allowedActions.join(', ')}], prohibited ` +
        `[${payload.prohibitedActions.join(', ')}]. The action is blocked and recorded.`,
        payload);
    }
    const proofFields = [
      'passId', 'agentId', 'communityId', 'action', 'nonce',
      'challengeIssuedAt', 'challengeExpiresAt', 'passPayloadHash', 'signature'
    ];
    const proofSnap = snapshotObject(proof, 16, proofFields);
    if (!proofSnap) {
      return fail('invalid', 'pass-proof-invalid', 'Proof has too many fields.', payload);
    }
    for (const key of Object.keys(proofSnap)) {
      if (!proofFields.includes(key)) {
        return fail('invalid', 'pass-proof-invalid', 'Proof has unknown fields.', payload);
      }
    }
    const proofSig = (proofSnap.signature && typeof proofSnap.signature === 'object' &&
      !Array.isArray(proofSnap.signature))
      ? snapshotObject(proofSnap.signature, 8, ['alg', 'value']) : null;
    if (!proofSig || proofSig.alg !== 'Ed25519' ||
        !isCanonicalSignatureText(proofSig.value) ||
        proofSnap.passId !== payload.passId ||
        proofSnap.agentId !== payload.agentId ||
        proofSnap.communityId !== options.communityId ||
        proofSnap.action !== options.action ||
        typeof proofSnap.nonce !== 'string' ||
        !/^[A-Za-z0-9_-]{32,128}$/.test(proofSnap.nonce) ||
        !isStrictIsoTimestamp(proofSnap.challengeIssuedAt) ||
        !isStrictIsoTimestamp(proofSnap.challengeExpiresAt) ||
        proofSnap.passPayloadHash !== payloadHash(payload)) {
      return fail('invalid', 'pass-proof-invalid',
        'Proof does not match this pass, agent, community, and action.', payload);
    }
    const challengeIssuedMs = Date.parse(proofSnap.challengeIssuedAt);
    const challengeExpiresMs = Date.parse(proofSnap.challengeExpiresAt);
    if (challengeIssuedMs > now + CHALLENGE_FUTURE_SKEW_MS ||
        challengeExpiresMs - challengeIssuedMs > PASS_CHALLENGE_TTL_MS ||
        challengeExpiresMs <= challengeIssuedMs) {
      return fail('invalid', 'pass-proof-invalid',
        'Challenge window is malformed, future-dated, or longer than five minutes.', payload);
    }
    if (challengeExpiresMs <= now) {
      return fail('invalid', 'pass-challenge-expired',
        '即時證明已過期（挑戰只有五分鐘），請重新證明。' +
        ' (Challenge expired; prove again.)', payload);
    }
    if (options.consumedNonces?.has(proofSnap.nonce)) {
      return fail('invalid', 'pass-challenge-replayed',
        '這個即時證明已經用過了，不能重播。(Proof already used; replay refused.)', payload);
    }
    const signedFields = {
      passId: proofSnap.passId, agentId: proofSnap.agentId,
      communityId: proofSnap.communityId, action: proofSnap.action,
      nonce: proofSnap.nonce,
      challengeIssuedAt: proofSnap.challengeIssuedAt,
      challengeExpiresAt: proofSnap.challengeExpiresAt,
      passPayloadHash: proofSnap.passPayloadHash
    };
    let proofOk = false;
    try {
      proofOk = cryptoVerify(
        null, proofBytes(signedFields),
        publicKeyFromString(payload.agentPublicKey),
        Buffer.from(proofSig.value, 'base64url'));
    } catch { proofOk = false; }
    if (!proofOk) {
      return fail('invalid', 'pass-proof-invalid',
        '即時證明失敗：出示者沒有這張證的鑰匙。' +
        ' (Real-time proof failed; the presenter does not hold the agent key.)', payload);
    }
    options.consumedNonces?.add(proofSnap.nonce);
    // Identity attestation: only a signature from an attester THIS
    // community trusts turns the tier-3 claim into an attested fact.
    const a = payload.accountability;
    if (a.tier === 3 && a.identityVerified === true &&
        trustedAttesters.length > 0) {
      const attestedFields = {
        passId: payload.passId, agentId: payload.agentId,
        displayName: a.displayName, ownerRef: a.ownerRef
      };
      const bytes = Buffer.from(ATTESTATION_DOMAIN + canonical(attestedFields));
      const sigBytes = Buffer.from(a.attestationSignature, 'base64url');
      meta.identityAttested = trustedAttesters.some(key => {
        try { return cryptoVerify(null, bytes, key, sigBytes); }
        catch { return false; }
      });
    }
    meta.verifiedAt = new Date(now).toISOString();
    reasons.push({
      code: 'pass-verified',
      text: '通行證與即時證明都成立：授權屬實（這只證明授權，不證明行為）。' +
        ' (Pass and real-time proof check out: authorization is real; ' +
        'this says nothing about behavior.)'
    });
    if (a.tier === 3 && a.identityVerified === true) {
      reasons.push(meta.identityAttested
        ? {
            code: 'pass-identity-attested',
            text: `公開負責人「${a.displayName}」的身分已經社群信任的第三方證明。` +
              ' (The public owner identity is attested by a trusted attester.)'
          }
        : {
            code: 'pass-identity-self-claimed',
            text: `負責人自稱是「${a.displayName}」，但沒有社群信任的第三方證明；` +
              '身分只是自稱。(The owner identity is self-claimed, not attested ' +
              'by anyone this community trusts.)'
          });
    }
    if (a.issuerType === 'self') {
      reasons.push({
        code: 'pass-self-issued',
        text: '這是主人自己發的證（第一級）：權限最低，新證觀察中。' +
          ' (Self-issued tier-1 pass: lowest privileges, new-pass observation applies.)'
      });
    }
    return done('verified', payload);
  } catch {
    return fail('invalid', 'pass-malformed',
      'Pass, proof, or options could not be read.');
  }
}

/**
 * Combine pass verification (authorization) with a SEPARATE behavior
 * input into one recommendation: allow | restrict | review | block.
 * A valid pass never overrides behavior: coordinated risk restricts
 * even when every individual pass is genuine. Recommendation only —
 * the admin decides; nothing here enforces.
 * Only a branded, fresh (<=5 min), matching verification result from
 * verifyPassPresentation can be allowed; anything else (forged,
 * copied, deserialized, stale, or mutated) is unverified and gets
 * review, or block for DM/link attempts.
 * behavior: { cleanRecord?, violations?, coordinatedRisk?,
 *   coordinatedCount?, preset?, now? } — `now` overrides the clock
 *   used for the freshness check (tests / simulated time).
 */
export function recommendPassAction(verification, rawBehavior = {}) {
  const reasons = [];
  const behavior = (rawBehavior && typeof rawBehavior === 'object' &&
    !Array.isArray(rawBehavior))
    ? (snapshotObject(rawBehavior, 16,
        ['cleanRecord', 'violations', 'coordinatedRisk', 'coordinatedCount',
         'preset', 'now']) ?? {})
    : {};
  const status = verification?.status;
  const payload = verification?.payload ?? null;
  const action = verification?.action ?? null;
  const done = recommendation => ({ recommendation, reasons, status: status ?? null });
  const nowMs = behavior.now === undefined ? Date.now() : parseTime(behavior.now);
  const brand = checkBrand(verification, Number.isFinite(nowMs) ? nowMs : Date.now());

  if (!brand) {
    const stale = hasBrand(verification);
    if (action === 'direct-message' || action === 'post-links') {
      reasons.push({
        code: stale ? 'pass-verification-stale' : 'pass-verification-unbranded',
        textEn: 'Authorization is unverified (no fresh verification result) ' +
          'and it tried to DM members or post links. Block and record it.',
        textZh: '授權未經證明（沒有新鮮的驗證結果），卻想私訊成員或貼連結。' +
          '擋下這個動作，並記錄下來。'
      });
      return done('block');
    }
    reasons.push({
      code: stale ? 'pass-verification-stale' : 'pass-verification-unbranded',
      textEn: 'Authorization is unverified: this is not a fresh verification ' +
        'result from verifyPassPresentation. A human should look before ' +
        'anything is allowed.',
      textZh: '授權未經證明：這不是 verifyPassPresentation 的新鮮驗證結果。' +
        '先讓管理員看過，不要直接放行。'
    });
    return done('review');
  }

  if (status !== 'verified') {
    if (status === 'out-of-scope') {
      reasons.push({
        code: 'pass-out-of-scope',
        textEn: 'The attempted action is outside the pass. Block the action and record it.',
        textZh: '它想做的事超出通行證範圍。擋下這個動作，並記錄下來。'
      });
      return done('block');
    }
    if (status === 'revoked' || status === 'expired') {
      reasons.push({
        code: status === 'revoked' ? 'pass-revoked' : 'pass-expired',
        textEn: 'The pass no longer authorizes anything.',
        textZh: '這張通行證已經不能授權任何事。'
      });
      return done('block');
    }
    if ((status === 'declared' || status === 'invalid') &&
        (action === 'direct-message' || action === 'post-links')) {
      reasons.push({
        code: 'pass-proof-missing',
        textEn: 'No valid pass and real-time proof, yet it tried to DM members or post links.',
        textZh: '沒有有效的證與即時證明，卻想私訊成員或貼連結。'
      });
      return done('block');
    }
    reasons.push({
      code: 'pass-declared-only',
      textEn: 'Authorization was not proven. A human should look before anything is allowed.',
      textZh: '授權沒有被證明。先讓管理員看過，不要直接放行。'
    });
    return done('review');
  }

  const violations = Number.isInteger(behavior.violations) && behavior.violations > 0
    ? behavior.violations : 0;
  if (behavior.coordinatedRisk === true) {
    const count = Number.isInteger(behavior.coordinatedCount) &&
      behavior.coordinatedCount > 1 ? behavior.coordinatedCount : null;
    reasons.push({
      code: 'pass-coordinated-risk',
      textEn: count
        ? `${count} accounts with passes from the same owner arrived together. ` +
          'Each pass is genuine; the pattern is the problem. Restrict all and wait for the admin.'
        : 'Passes from the same owner arrived together. Each pass is genuine; ' +
          'the pattern is the problem. Restrict and wait for the admin.',
      textZh: count
        ? `有 ${count} 個同主人的帶證帳號一起加入。每一張證都是真的，` +
          '有問題的是這個一起行動的模式。全部先限制，等管理員確認。'
        : '同主人的帶證帳號一起加入。每一張證都是真的，有問題的是這個' +
          '一起行動的模式。先限制，等管理員確認。'
    });
    return done('restrict');
  }
  if (violations >= 3) {
    reasons.push({
      code: 'pass-behavior-violations',
      textEn: `Behavior record shows ${violations} violations. The pass proves ` +
        'authorization, not behavior; block and let the owner appeal.',
      textZh: `行為紀錄有 ${violations} 次違規。證只證明授權，不證明行為；` +
        '建議阻擋，主人可以申訴。'
    });
    return done('block');
  }
  if (violations >= 1) {
    reasons.push({
      code: 'pass-behavior-violations',
      textEn: `Behavior record shows ${violations} violation(s); restrict while the admin looks.`,
      textZh: `行為紀錄有 ${violations} 次違規；先限制，等管理員看過。`
    });
    return done('restrict');
  }
  // Official announcements speak for the community: cryptographic
  // verification alone is not enough. Without a trusted identity
  // attestation or the community's own approval, never allow.
  if (brand.permissionPack === 'official-announcements' &&
      !brand.identityAttested && !brand.communityApprovedOfficial) {
    reasons.push({
      code: 'pass-official-unattested',
      textEn: 'This pass claims the official-announcements pack, but its ' +
        'identity is self-claimed: no trusted attestation and no community ' +
        'approval. Restrict until an admin confirms who this really is.',
      textZh: '這張證用的是官方公告權限，但身分只是自稱：沒有社群信任的' +
        '第三方證明，也沒有社群自己的核准。先限制，等管理員確認它到底是誰。'
    });
    return done(behavior.preset === 'strict' ? 'review' : 'restrict');
  }
  const presetId = behavior.preset ?? 'general';
  let evaluation = null;
  try {
    evaluation = evaluatePassPreset(payload, presetId, brand.verifiedAtMs);
  } catch { evaluation = null; }
  if (evaluation && !evaluation.meetsMinimumTier) {
    reasons.push({
      code: 'pass-below-preset-tier',
      textEn: `Tier ${evaluation.tier} pass in a community whose preset asks for ` +
        `tier ${evaluation.minimumTier} for full privileges: restrict, do not force ` +
        'identity disclosure.',
      textZh: `這是第 ${evaluation.tier} 級的證，這個社群的模式要求第 ` +
        `${evaluation.minimumTier} 級才有完整權限：先限制，不要強迫它露身分。`
    });
    return done(presetId === 'strict' ? 'review' : 'restrict');
  }
  if (brand.isNewPass && evaluation?.restrictNewPasses) {
    reasons.push({
      code: 'pass-new-observation',
      textEn: 'New pass, still in its observation window: restrict until its ' +
        'behavior record is established.',
      textZh: '新證，還在觀察期：先限制，等行為紀錄建立起來。'
    });
    return done('restrict');
  }
  if (behavior.cleanRecord === true) {
    reasons.push({
      code: 'pass-behavior-clean',
      textEn: 'Authorization proven and behavior record is clean.',
      textZh: '授權已證明，行為紀錄乾淨。'
    });
    return done('allow');
  }
  reasons.push({
    code: 'pass-new-observation',
    textEn: 'Authorization proven, but there is no behavior record yet: ' +
      'restrict and observe.',
    textZh: '授權已證明，但還沒有行為紀錄：先限制，觀察看看。'
  });
  return done('restrict');
}

function accountabilityText(payload, locale, identityAttested) {
  const a = payload?.accountability ?? {};
  if (a.tier === 3 && a.displayName) {
    const shown = guardedName(a.displayName, locale, identityAttested);
    return identityAttested
      ? (locale === 'en'
          ? `accountable owner shown publicly: ${shown} (identity attested)`
          : `公開負責人：${shown}（身分已經第三方證明）`)
      : (locale === 'en'
          ? `accountable owner self-claims to be: ${shown} (not attested)`
          : `負責人自稱是：${shown}（未經第三方證明）`);
  }
  if (a.tier === 2) {
    return locale === 'en'
      ? 'bound to one community; a recorded ownerMemberId in the registry tells admins whom to contact'
      : '綁定這個社群；登記檔有寫主人成員帳號時，管理員才知道出事找誰';
  }
  if (a.tier === 1) {
    return locale === 'en'
      ? 'an accountable owner exists (identity not shown, self-issued)'
      : '背後有一位負責的主人（不露身分，自己發的證）';
  }
  return locale === 'en' ? 'accountability not proven' : '誰負責還沒有被證明';
}

function actionList(actions, locale) {
  return (Array.isArray(actions) ? actions : []).map(a => {
    const label = ACTION_LABELS[a];
    return label ? label[locale === 'en' ? 0 : 1] : a;
  }).join(locale === 'en' ? ', ' : '、');
}

/** Impersonation-looking names are always shown as a self-claim
 *  unless the identity is attested. */
function guardedName(name, locale, identityAttested) {
  if (typeof name !== 'string' || !name) {
    return locale === 'en' ? 'This AI' : '這個 AI';
  }
  if (!identityAttested && IMPERSONATION_PREFIX_RE.test(name)) {
    return locale === 'en' ? `self-claimed "${name}"` : `自稱「${name}」`;
  }
  return name;
}

const RECOMMENDATION_LABELS = {
  allow: ['Allow', '放行'],
  restrict: ['Restrict first', '先限制'],
  review: ['Admin review', '管理員審核'],
  block: ['Block', '阻擋']
};

/**
 * Plain-language admin card. Facts only: who is accountable, what the
 * agent may and may not do, behavior, recommendation, buttons.
 * "Authorized AI" wording appears only for a branded, fresh, verified
 * result; anything else is shown as an unproven claim and the
 * recommendation is downgraded accordingly (a supplied
 * recommendation is ignored when the verification is not branded
 * fresh). input: { verification, recommendation?, behavior?, pass?,
 * now? }. locale: 'zh-TW' (default) or 'en'.
 */
export function formatPassAdminCard(input, locale = 'zh-TW') {
  const lang = locale === 'en' ? 'en' : 'zh';
  const verification = input?.verification ?? input ?? {};
  const behavior = input?.behavior ?? {};
  const nowValue = input?.now ?? behavior?.now;
  const nowMs = nowValue === undefined ? Date.now() : parseTime(nowValue);
  const brand = checkBrand(verification, Number.isFinite(nowMs) ? nowMs : Date.now());
  const proven = Boolean(brand) && verification.status === 'verified';
  const recommendation = (proven && input?.recommendation)
    ? input.recommendation
    : recommendPassAction(verification,
        nowValue === undefined ? behavior : { ...behavior, now: nowValue });
  const payload = verification.payload ?? input?.pass?.payload ?? null;
  const identityAttested = proven && brand.identityAttested;
  const name = guardedName(payload?.agentDisplayName, lang, identityAttested);
  const rec = RECOMMENDATION_LABELS[recommendation.recommendation] ??
    RECOMMENDATION_LABELS.review;
  const lines = [];
  if (proven && payload) {
    lines.push(lang === 'en'
      ? `${name} is an authorized AI, ${accountabilityText(payload, lang, identityAttested)}.`
      : `${name}是授權 AI，${accountabilityText(payload, lang, identityAttested)}。`);
    lines.push(lang === 'en'
      ? `May: ${actionList(payload.allowedActions, lang)}. ` +
        `May not: ${actionList(payload.prohibitedActions, lang)}. ` +
        `At most ${payload.rateLimitPerMinute} actions per minute.`
      : `能做：${actionList(payload.allowedActions, lang)}。` +
        `不能做：${actionList(payload.prohibitedActions, lang)}。` +
        `每分鐘最多 ${payload.rateLimitPerMinute} 次。`);
    if (brand.isNewPass) {
      lines.push(lang === 'en'
        ? 'New pass: observation label applies.'
        : '新證，觀察中。');
    }
  } else {
    const claim = payload?.agentDisplayName
      ? (lang === 'en'
          ? `${name} claims to be authorized, but that was not proven.`
          : `${name}自稱有授權，但沒有被證明。`)
      : (lang === 'en'
          ? 'This AI presented no valid pass and real-time proof.'
          : '這個 AI 沒有提出有效的證與即時證明。');
    lines.push(claim);
  }
  for (const reason of recommendation.reasons ?? []) {
    lines.push(lang === 'en' ? reason.textEn : reason.textZh);
  }
  lines.push(lang === 'en'
    ? `Recommendation: ${rec[0]}. The admin makes the final call.`
    : `建議：${rec[1]}。最後由管理員決定。`);
  lines.push(lang === 'en'
    ? 'Buttons: [Allow] [Restrict] [Block]'
    : '按鈕：[放行] [先限制] [阻擋]');
  if (proven && payload?.appealRoute) {
    lines.push(lang === 'en'
      ? `Appeal route: ${payload.appealRoute}.`
      : `申訴方式：${payload.appealRoute}。`);
  }
  return lines.join('\n');
}

/**
 * Member-facing label shown next to the agent's name. Only a branded,
 * fresh, verified result earns the authorized label; a plain pass
 * object (or anything unverified/stale) is "AI（授權未證明）".
 * options: { now } overrides the freshness clock.
 */
export function formatPassMemberLabel(verificationOrPass, locale = 'zh-TW', options) {
  const lang = locale === 'en' ? 'en' : 'zh';
  const nowValue = options?.now;
  const nowMs = nowValue === undefined ? Date.now() : parseTime(nowValue);
  const brand = checkBrand(
    verificationOrPass, Number.isFinite(nowMs) ? nowMs : Date.now());
  if (!brand || verificationOrPass.status !== 'verified' ||
      !verificationOrPass.payload?.accountability) {
    return lang === 'en' ? 'AI (authorization not proven)' : 'AI（授權未證明）';
  }
  const a = verificationOrPass.payload.accountability;
  if (a.tier === 3 && a.displayName) {
    return brand.identityAttested
      ? (lang === 'en'
          ? `Authorized AI, accountable owner: ${a.displayName}`
          : `授權 AI，公開負責人：${a.displayName}`)
      : (lang === 'en'
          ? `Authorized AI, owner self-claims: ${guardedName(a.displayName, lang, false)}`
          : `授權 AI，負責人自稱：${guardedName(a.displayName, lang, false)}`);
  }
  if (a.tier === 2) {
    return lang === 'en'
      ? 'Authorized AI, accountable to a community member'
      : '授權 AI，由一位社群成員負責';
  }
  return lang === 'en'
    ? 'Authorized AI, an accountable owner exists'
    : '授權 AI，背後有負責的主人';
}
