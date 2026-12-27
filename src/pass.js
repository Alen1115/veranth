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
  randomUUID, randomBytes, createHash, createPublicKey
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
const CLOCK_SKEW_MS = 5 * 60000;
const MAX_ID = 128;
const MAX_TEXT = 200;
const MAX_COMMUNITIES = 32;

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
  'pass-signature-invalid', 'pass-owner-key-missing', 'pass-agent-mismatch',
  'pass-community-mismatch', 'pass-out-of-scope', 'pass-expired',
  'pass-revoked', 'pass-not-yet-valid', 'pass-malformed',
  'pass-options-malformed', 'pass-new-observation', 'pass-below-preset-tier',
  'pass-coordinated-risk', 'pass-behavior-violations',
  'pass-behavior-clean', 'pass-self-issued'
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
const isId = v => isSafeIdentifier(v, MAX_ID);
const isText = v => typeof v === 'string' && v.length > 0 &&
  v.length <= MAX_TEXT && v.trim() === v && !hasUnsafeTextChars(v);
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
function parseTime(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Date.parse(v);
  return NaN;
}
function publicKeyToString(key) {
  if (typeof key === 'string') return key;
  return key.export({ type: 'spki', format: 'der' }).toString('base64url');
}
function publicKeyFromString(text) {
  return createPublicKey({
    key: Buffer.from(text, 'base64url'), type: 'spki', format: 'der'
  });
}
function validPublicKeyString(text) {
  if (typeof text !== 'string' || text.length < 40 || text.length > 200 ||
      !/^[A-Za-z0-9_-]+$/.test(text)) return false;
  try {
    const key = publicKeyFromString(text);
    return key.asymmetricKeyType === 'ed25519' &&
      publicKeyToString(key) === text;
  } catch { return false; }
}

/** Pairwise owner reference for one community: the same owner gets an
 *  unlinkable reference in every community, so passes cannot be used
 *  to stitch one person's identities across communities together. */
export function derivePairwiseOwnerRef(ownerPublicKey, communityId) {
  if (!isId(communityId)) {
    throw new TypeError('derivePairwiseOwnerRef requires a communityId');
  }
  let keyText;
  try { keyText = publicKeyToString(ownerPublicKey); } catch {
    throw new TypeError('derivePairwiseOwnerRef requires an Ed25519 public key');
  }
  if (!validPublicKeyString(keyText)) {
    throw new TypeError('derivePairwiseOwnerRef requires an Ed25519 public key');
  }
  return 'owner_' + createHash('sha256')
    .update(`community-agent-pass.owner-ref.v1\0${communityId}\0${keyText}`)
    .digest('hex').slice(0, 32);
}

/** Owner keypair helper. The private key stays in this closure; the
 *  returned object can issue/renew/revoke but cannot leak the key by
 *  being logged or serialized. */
export function createPassOwner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey,
    ownerRefFor(communityId) { return derivePairwiseOwnerRef(publicKey, communityId); },
    issue(input) { return issuePass(input, privateKey); },
    renew(pass, options = {}) {
      return renewPass(pass, { ...options, ownerPrivateKey: privateKey, ownerPublicKey: publicKey });
    },
    revoke(passId, reason) { return revokePass(passId, reason); }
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
    present(pass, challenge) { return presentPass(pass, challenge, privateKey); }
  };
}

const ISSUE_FIELDS = [
  'passId', 'agentId', 'agentDisplayName', 'agentPublicKey', 'purpose',
  'tier', 'ownerRef', 'displayName', 'identityVerified', 'attestationRef',
  'issuerType', 'permissionPack', 'communities', 'issuedAt', 'expiresAt',
  'appealRoute'
];

/**
 * Issue a Community Agent Pass, signed by the owner's key.
 * Defaults: tier 2, 30-day expiry, public-qa pack.
 * Throws TypeError on any malformed or unknown field (fail closed).
 * A pass never carries a real name (except a voluntary tier-3
 * display name), email, IP, password/token, or private chats;
 * unknown fields — including PII-shaped ones — are rejected.
 */
export function issuePass(rawInput, ownerPrivateKey) {
  if (!ownerPrivateKey) {
    throw new TypeError('issuePass requires the owner Ed25519 private key');
  }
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
  if (!isId(input.agentId) || !isText(input.agentDisplayName) ||
      !isText(input.purpose) || EMAIL_RE.test(input.purpose) ||
      EMAIL_RE.test(input.agentDisplayName)) {
    throw new TypeError(
      'issuePass requires agentId, agentDisplayName, and a one-line purpose (no email addresses)');
  }
  if (input.passId !== undefined && !isId(input.passId)) {
    throw new TypeError('issuePass passId must be a non-empty id string');
  }
  let agentPublicKey;
  try { agentPublicKey = publicKeyToString(input.agentPublicKey); } catch {
    throw new TypeError('issuePass requires the agent Ed25519 public key');
  }
  if (!validPublicKeyString(agentPublicKey)) {
    throw new TypeError('issuePass requires the agent Ed25519 public key');
  }
  if (!isId(input.ownerRef)) {
    throw new TypeError(
      'issuePass requires a pairwise ownerRef (see derivePairwiseOwnerRef); ' +
      'never put a real name, email, or cross-community id here');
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
  if (tier !== 3 && (input.displayName !== undefined || identityVerified)) {
    throw new TypeError(
      'issuePass displayName/identityVerified exist only at tier 3 (voluntary public identity)');
  }
  if (tier === 3) {
    if (!isText(input.displayName) || EMAIL_RE.test(input.displayName)) {
      throw new TypeError('issuePass tier 3 requires a voluntary displayName');
    }
    if (identityVerified &&
        (issuerType !== 'attested-identity' || !isId(input.attestationRef))) {
      throw new TypeError(
        'issuePass identityVerified requires issuerType attested-identity and an attestationRef; ' +
        'an unattested claim must stay identityVerified:false and is shown as self-claimed');
    }
  }
  if (input.attestationRef !== undefined && !identityVerified) {
    throw new TypeError('issuePass attestationRef requires identityVerified:true');
  }
  let communities;
  if (input.communities === undefined || input.communities === 'any-participating') {
    communities = 'any-participating';
  } else if (Array.isArray(input.communities) &&
      input.communities.length >= 1 &&
      input.communities.length <= MAX_COMMUNITIES &&
      input.communities.every(isId)) {
    communities = [...new Set(Array.from(input.communities))];
  } else {
    throw new TypeError(
      'issuePass communities must be "any-participating" or 1-32 community ids');
  }
  if (tier === 2 && communities === 'any-participating') {
    throw new TypeError(
      'issuePass tier 2 binds to one community account, so communities must name that community; ' +
      'use tier 1 for an any-participating pass');
  }
  const appealRoute = input.appealRoute ?? 'community-admin';
  if (!isText(appealRoute) || EMAIL_RE.test(appealRoute)) {
    throw new TypeError('issuePass appealRoute must be a short plain-language route (no email)');
  }
  if ((typeof input.issuedAt === 'string' && !isIsoTimestampString(input.issuedAt)) ||
      (typeof input.expiresAt === 'string' && !isIsoTimestampString(input.expiresAt))) {
    throw new TypeError('issuePass timestamps must be ISO-8601 strings');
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
    if (identityVerified) accountability.attestationRef = input.attestationRef;
  }
  const payload = {
    passId: input.passId ?? randomUUID(),
    agentId: input.agentId,
    agentDisplayName: input.agentDisplayName,
    agentPublicKey,
    purpose: input.purpose,
    accountability,
    permissionPack: packId,
    allowedActions: [...pack.allowed],
    prohibitedActions: [...pack.prohibited],
    rateLimitPerMinute: pack.rateLimitPerMinute,
    communities,
    issuedAt: new Date(issuedAtMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    appealRoute
  };
  let signature;
  try {
    signature = cryptoSign(
      null, Buffer.from(SIGNING_DOMAIN + canonical(payload)), ownerPrivateKey
    ).toString('base64url');
  } catch {
    throw new TypeError('issuePass requires a valid owner Ed25519 private key');
  }
  return {
    type: PASS_TYPE, version: PASS_VERSION,
    proofLevel: 'cryptographically-signed',
    payload,
    signature: { alg: 'Ed25519', value: signature }
  };
}

/** Revocation record for one pass. Communities keep their own list;
 *  there is no central registry to phone home to. */
export function revokePass(passId, reason = 'owner-revoked') {
  if (!isId(passId)) throw new TypeError('revokePass requires a passId');
  if (!isText(reason)) throw new TypeError('revokePass reason must be short text');
  return { passId, reason, revokedAt: new Date().toISOString() };
}

/** Renewal is reissue: a fresh passId and window, same accountability
 *  and pack. The old pass must verify under the owner key first, so a
 *  tampered pass cannot be laundered into a renewed one. */
export function renewPass(pass, rawOptions = {}) {
  if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
    throw new TypeError('renewPass requires an options object');
  }
  let options;
  try {
    options = snapshotObject(rawOptions, 16,
      ['ownerPrivateKey', 'ownerPublicKey', 'now', 'expiresAt', 'revocations']);
  } catch { throw new TypeError('renewPass options could not be read'); }
  if (!options || !options.ownerPrivateKey || !options.ownerPublicKey) {
    throw new TypeError('renewPass requires ownerPrivateKey and ownerPublicKey');
  }
  const checked = readPass(pass);
  if (!checked.ok) throw new TypeError('renewPass pass is malformed');
  if (!verifyOwnerSignature(checked.payload, checked.signature, options.ownerPublicKey)) {
    throw new TypeError('renewPass pass signature does not verify under the owner key');
  }
  const revoked = snapshotRevocations(options.revocations);
  if (revoked === null) throw new TypeError('renewPass revocations are malformed');
  if (revoked.has(checked.payload.passId)) {
    throw new TypeError('renewPass cannot renew a revoked pass; issue a new one deliberately');
  }
  const p = checked.payload;
  return issuePass({
    agentId: p.agentId,
    agentDisplayName: p.agentDisplayName,
    agentPublicKey: p.agentPublicKey,
    purpose: p.purpose,
    tier: p.accountability.tier,
    ownerRef: p.accountability.ownerRef,
    displayName: p.accountability.displayName,
    identityVerified: p.accountability.identityVerified,
    attestationRef: p.accountability.attestationRef,
    issuerType: p.accountability.issuerType,
    permissionPack: p.permissionPack,
    communities: p.communities,
    issuedAt: options.now ?? Date.now(),
    expiresAt: options.expiresAt,
    appealRoute: p.appealRoute
  }, options.ownerPrivateKey);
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

/** Agent-side answer to a challenge. Only the holder of the agent
 *  private key named in the pass can produce this. */
export function presentPass(pass, challenge, agentPrivateKey) {
  const checked = readPass(pass);
  if (!checked.ok) throw new TypeError('presentPass pass is malformed');
  if (!challenge || typeof challenge !== 'object' || Array.isArray(challenge)) {
    throw new TypeError('presentPass requires a challenge object');
  }
  let ch;
  try {
    ch = snapshotObject(challenge, 16,
      ['type', 'nonce', 'communityId', 'action', 'issuedAt', 'expiresAt']);
  } catch { throw new TypeError('presentPass challenge could not be read'); }
  if (!ch || ch.type !== 'community-agent-pass.challenge' ||
      typeof ch.nonce !== 'string' || !isId(ch.communityId) ||
      !ALL_ACTIONS.includes(ch.action) ||
      !isIsoTimestampString(ch.issuedAt) || !isIsoTimestampString(ch.expiresAt)) {
    throw new TypeError('presentPass challenge is malformed');
  }
  if (!agentPrivateKey) {
    throw new TypeError('presentPass requires the agent Ed25519 private key');
  }
  const fields = {
    passId: checked.payload.passId,
    agentId: checked.payload.agentId,
    communityId: ch.communityId,
    action: ch.action,
    nonce: ch.nonce,
    challengeIssuedAt: ch.issuedAt,
    challengeExpiresAt: ch.expiresAt
  };
  let signature;
  try {
    signature = cryptoSign(null, proofBytes(fields), agentPrivateKey).toString('base64url');
  } catch {
    throw new TypeError('presentPass requires a valid agent Ed25519 private key');
  }
  return { ...fields, signature: { alg: 'Ed25519', value: signature } };
}

const PAYLOAD_FIELDS = [
  'passId', 'agentId', 'agentDisplayName', 'agentPublicKey', 'purpose',
  'accountability', 'permissionPack', 'allowedActions', 'prohibitedActions',
  'rateLimitPerMinute', 'communities', 'issuedAt', 'expiresAt', 'appealRoute'
];
const ACCOUNTABILITY_FIELDS = [
  'tier', 'ownerRef', 'issuerType', 'displayName', 'identityVerified', 'attestationRef'
];

/** Snapshot + shape-check a pass exactly once. Unknown fields anywhere
 *  (including PII-shaped extras) make it malformed, never ignored. */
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
    if (Array.isArray(payload.allowedActions)) {
      payload.allowedActions = Array.from(payload.allowedActions);
    }
    if (Array.isArray(payload.prohibitedActions)) {
      payload.prohibitedActions = Array.from(payload.prohibitedActions);
    }
    if (Array.isArray(payload.communities)) {
      payload.communities = Array.from(payload.communities);
    }
    const pack = Object.prototype.hasOwnProperty.call(
      PERMISSION_PACKS, payload.permissionPack)
      ? PERMISSION_PACKS[payload.permissionPack] : null;
    const sigBytes = typeof signature.value === 'string' &&
      /^[A-Za-z0-9_-]{86}$/.test(signature.value)
      ? Buffer.from(signature.value, 'base64url') : null;
    const sameList = (a, b) => Array.isArray(a) && a.length === b.length &&
      a.every((v, i) => v === b[i]);
    if (!pack ||
        !isId(payload.passId) || !isId(payload.agentId) ||
        !isText(payload.agentDisplayName) || !isText(payload.purpose) ||
        EMAIL_RE.test(payload.purpose) || EMAIL_RE.test(payload.agentDisplayName) ||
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
        !(payload.communities === 'any-participating' ||
          (Array.isArray(payload.communities) &&
            payload.communities.length >= 1 &&
            payload.communities.length <= MAX_COMMUNITIES &&
            payload.communities.every(isId))) ||
        (accountability.tier === 2 && payload.communities === 'any-participating') ||
        !isIsoTimestampString(payload.issuedAt) ||
        !isIsoTimestampString(payload.expiresAt) ||
        !isText(payload.appealRoute) || EMAIL_RE.test(payload.appealRoute) ||
        signature.alg !== 'Ed25519' || !sigBytes || sigBytes.length !== 64 ||
        sigBytes.toString('base64url') !== signature.value) {
      return { ok: false, payload };
    }
    if (accountability.tier !== 3 &&
        (accountability.displayName !== undefined ||
         accountability.identityVerified !== undefined ||
         accountability.attestationRef !== undefined)) {
      return { ok: false, payload };
    }
    if (accountability.tier === 3) {
      if (!isText(accountability.displayName) ||
          EMAIL_RE.test(accountability.displayName) ||
          typeof accountability.identityVerified !== 'boolean' ||
          (accountability.identityVerified &&
            (accountability.issuerType !== 'attested-identity' ||
             !isId(accountability.attestationRef))) ||
          (!accountability.identityVerified &&
            accountability.attestationRef !== undefined)) {
        return { ok: false, payload };
      }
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

function snapshotRevocations(revocations) {
  if (revocations === undefined) return new Set();
  if (!Array.isArray(revocations) || revocations.length > 100000) return null;
  const out = new Set();
  try {
    for (const r of Array.from(revocations)) {
      if (typeof r === 'string') {
        if (!r) return null;
        out.add(r);
      } else if (r && typeof r === 'object' && !Array.isArray(r)) {
        const snap = snapshotObject(r, 8, ['passId', 'id']);
        if (!snap) return null;
        const id = snap.passId ?? snap.id;
        if (typeof id !== 'string' || !id) return null;
        out.add(id);
      } else return null;
    }
  } catch { return null; }
  return out;
}

/** Evaluate a pass payload against a community preset. Pure facts:
 *  tier vs minimum, new-pass observation, pack vs tier. */
export function evaluatePassPreset(passOrPayload, presetId = 'general', now = Date.now()) {
  const preset = Object.prototype.hasOwnProperty.call(COMMUNITY_PRESETS, presetId)
    ? COMMUNITY_PRESETS[presetId] : null;
  if (!preset) {
    throw new TypeError(
      `evaluatePassPreset preset must be one of ${Object.keys(COMMUNITY_PRESETS).join('|')}`);
  }
  const payload = passOrPayload?.payload ?? passOrPayload;
  const tier = payload?.accountability?.tier;
  const issuedAtMs = Date.parse(payload?.issuedAt ?? '');
  const nowMs = parseTime(now);
  const isNewPass = Number.isFinite(issuedAtMs) && Number.isFinite(nowMs) &&
    nowMs - issuedAtMs < PASS_NEW_OBSERVATION_DAYS * 86400000;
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

const VERIFY_OPTION_FIELDS = [
  'expectedAgentId', 'communityId', 'action', 'now', 'revocations',
  'ownerPublicKey', 'consumedNonces'
];

/**
 * Verify one presentation: pass + real-time proof, for one expected
 * agent, one community, one action. Fail closed with stable reason
 * codes. A screenshot, a copied pass, or a bare claim has no proof
 * and earns nothing. `consumedNonces` (a Set the community keeps
 * until challenges expire) makes each proof single-use.
 * Returns { status, authorized, reasons, payload, action,
 * communityId, verifiedAt, isNewPass } where status is one of
 * verified | declared | expired | revoked | out-of-scope | invalid.
 */
export function verifyPassPresentation(pass, proof, rawOptions = {}) {
  const reasons = [];
  const meta = { action: null, communityId: null, verifiedAt: null };
  const done = (status, payload = null) => ({
    status, authorized: status === 'verified', reasons, payload,
    action: meta.action, communityId: meta.communityId,
    verifiedAt: meta.verifiedAt,
    isNewPass: payload
      ? (meta.nowMs - Date.parse(payload.issuedAt) <
          PASS_NEW_OBSERVATION_DAYS * 86400000)
      : false
  });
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
    const revoked = snapshotRevocations(options.revocations);
    if (revoked === null) {
      return fail('invalid', 'pass-options-malformed',
        'revocations must be an array of pass ids or {passId} objects.');
    }
    if (options.consumedNonces !== undefined &&
        !(options.consumedNonces instanceof Set)) {
      return fail('invalid', 'pass-options-malformed',
        'consumedNonces must be a Set kept by the community until challenges expire.');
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
    if (!options.ownerPublicKey) {
      return fail('invalid', 'pass-owner-key-missing',
        'No owner public key supplied through a channel the community relies on; ' +
        'the pass signature cannot be checked.', payload);
    }
    if (!verifyOwnerSignature(payload, checked.signature, options.ownerPublicKey)) {
      return fail('invalid', 'pass-signature-invalid',
        'Pass signature does not verify (tampered pass or wrong owner key).', payload);
    }
    if (payload.agentId !== options.expectedAgentId) {
      return fail('invalid', 'pass-agent-mismatch',
        `Pass was issued to agent "${payload.agentId}", not the expected agent ` +
        `"${options.expectedAgentId}".`, payload);
    }
    if (payload.communities !== 'any-participating' &&
        !payload.communities.includes(options.communityId)) {
      return fail('out-of-scope', 'pass-community-mismatch',
        'This pass is not valid in this community.', payload);
    }
    if (Date.parse(payload.issuedAt) > now + CLOCK_SKEW_MS) {
      return fail('invalid', 'pass-not-yet-valid', 'Pass issuedAt is in the future.', payload);
    }
    if (revoked.has(payload.passId)) {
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
      'challengeIssuedAt', 'challengeExpiresAt', 'signature'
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
    const proofSigBytes = proofSig && typeof proofSig.value === 'string' &&
      /^[A-Za-z0-9_-]{86}$/.test(proofSig.value)
      ? Buffer.from(proofSig.value, 'base64url') : null;
    if (!proofSig || proofSig.alg !== 'Ed25519' || !proofSigBytes ||
        proofSigBytes.length !== 64 ||
        proofSigBytes.toString('base64url') !== proofSig.value ||
        proofSnap.passId !== payload.passId ||
        proofSnap.agentId !== payload.agentId ||
        proofSnap.communityId !== options.communityId ||
        proofSnap.action !== options.action ||
        typeof proofSnap.nonce !== 'string' ||
        !/^[A-Za-z0-9_-]{32,128}$/.test(proofSnap.nonce) ||
        !isIsoTimestampString(proofSnap.challengeIssuedAt) ||
        !isIsoTimestampString(proofSnap.challengeExpiresAt)) {
      return fail('invalid', 'pass-proof-invalid',
        'Proof does not match this pass, agent, community, and action.', payload);
    }
    const challengeIssuedMs = Date.parse(proofSnap.challengeIssuedAt);
    const challengeExpiresMs = Date.parse(proofSnap.challengeExpiresAt);
    if (challengeIssuedMs > now + CLOCK_SKEW_MS ||
        challengeExpiresMs - challengeIssuedMs > PASS_CHALLENGE_TTL_MS ||
        challengeExpiresMs <= challengeIssuedMs) {
      return fail('invalid', 'pass-proof-invalid',
        'Challenge window is malformed or longer than five minutes.', payload);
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
      challengeExpiresAt: proofSnap.challengeExpiresAt
    };
    let proofOk = false;
    try {
      proofOk = cryptoVerify(
        null, proofBytes(signedFields),
        publicKeyFromString(payload.agentPublicKey), proofSigBytes);
    } catch { proofOk = false; }
    if (!proofOk) {
      return fail('invalid', 'pass-proof-invalid',
        '即時證明失敗：出示者沒有這張證的鑰匙。' +
        ' (Real-time proof failed; the presenter does not hold the agent key.)', payload);
    }
    options.consumedNonces?.add(proofSnap.nonce);
    meta.verifiedAt = new Date(now).toISOString();
    reasons.push({
      code: 'pass-verified',
      text: '通行證與即時證明都成立：授權屬實（這只證明授權，不證明行為）。' +
        ' (Pass and real-time proof check out: authorization is real; ' +
        'this says nothing about behavior.)'
    });
    if (payload.accountability.issuerType === 'self') {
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
 * behavior: { cleanRecord?, violations?, coordinatedRisk?,
 *   coordinatedCount?, preset? }
 */
export function recommendPassAction(verification, rawBehavior = {}) {
  const reasons = [];
  const behavior = (rawBehavior && typeof rawBehavior === 'object' &&
    !Array.isArray(rawBehavior))
    ? (snapshotObject(rawBehavior, 16,
        ['cleanRecord', 'violations', 'coordinatedRisk', 'coordinatedCount', 'preset']) ?? {})
    : {};
  const status = verification?.status;
  const payload = verification?.payload ?? null;
  const action = verification?.action ?? null;
  const done = recommendation => ({ recommendation, reasons, status: status ?? null });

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
  const presetId = behavior.preset ?? 'general';
  let evaluation = null;
  try {
    evaluation = evaluatePassPreset(
      payload, presetId,
      verification.verifiedAt ? Date.parse(verification.verifiedAt) : Date.now());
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
  if (evaluation?.observation) {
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

function accountabilityText(payload, locale) {
  const a = payload?.accountability ?? {};
  if (a.tier === 3 && a.displayName) {
    return a.identityVerified
      ? (locale === 'en'
          ? `accountable owner shown publicly: ${a.displayName} (identity attested)`
          : `公開負責人：${a.displayName}（身分已經第三方證明）`)
      : (locale === 'en'
          ? `accountable owner self-claims to be: ${a.displayName} (not attested)`
          : `負責人自稱是：${a.displayName}（未經第三方證明）`);
  }
  if (a.tier === 2) {
    return locale === 'en'
      ? 'accountable to a member account in this community (admins know whom to contact)'
      : '由這個社群的一位成員負責（管理員知道出事找誰）';
  }
  if (a.tier === 1) {
    return locale === 'en'
      ? 'an accountable owner exists (identity not shown, self-issued)'
      : '背後有一位負責的主人（不露身分，自己發的證）';
  }
  return locale === 'en' ? 'accountability not proven' : '誰負責還沒有被證明';
}

function actionList(actions, locale) {
  return (actions ?? []).map(a => {
    const label = ACTION_LABELS[a];
    return label ? label[locale === 'en' ? 0 : 1] : a;
  }).join(locale === 'en' ? ', ' : '、');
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
 * locale: 'zh-TW' (default) or 'en'.
 */
export function formatPassAdminCard(input, locale = 'zh-TW') {
  const lang = locale === 'en' ? 'en' : 'zh';
  const verification = input?.verification ?? input ?? {};
  const recommendation = input?.recommendation ??
    recommendPassAction(verification, input?.behavior ?? {});
  const payload = verification.payload ?? input?.pass?.payload ?? null;
  const name = payload?.agentDisplayName ??
    (lang === 'en' ? 'This AI' : '這個 AI');
  const rec = RECOMMENDATION_LABELS[recommendation.recommendation] ??
    RECOMMENDATION_LABELS.review;
  const lines = [];
  if (verification.status === 'verified' && payload) {
    lines.push(lang === 'en'
      ? `${name} is an authorized AI, ${accountabilityText(payload, lang)}.`
      : `${name}是授權 AI，${accountabilityText(payload, lang)}。`);
    lines.push(lang === 'en'
      ? `May: ${actionList(payload.allowedActions, lang)}. ` +
        `May not: ${actionList(payload.prohibitedActions, lang)}. ` +
        `At most ${payload.rateLimitPerMinute} actions per minute.`
      : `能做：${actionList(payload.allowedActions, lang)}。` +
        `不能做：${actionList(payload.prohibitedActions, lang)}。` +
        `每分鐘最多 ${payload.rateLimitPerMinute} 次。`);
    if (verification.isNewPass) {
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
  if (payload?.appealRoute) {
    lines.push(lang === 'en'
      ? `Appeal route: ${payload.appealRoute}.`
      : `申訴方式：${payload.appealRoute}。`);
  }
  return lines.join('\n');
}

/** Member-facing label shown next to the agent's name. */
export function formatPassMemberLabel(pass, locale = 'zh-TW') {
  const lang = locale === 'en' ? 'en' : 'zh';
  const payload = pass?.payload ?? pass;
  if (!payload?.accountability) {
    return lang === 'en' ? 'AI (authorization not proven)' : 'AI（授權未證明）';
  }
  const a = payload.accountability;
  if (a.tier === 3 && a.displayName) {
    return a.identityVerified
      ? (lang === 'en'
          ? `Authorized AI, accountable owner: ${a.displayName}`
          : `授權 AI，公開負責人：${a.displayName}`)
      : (lang === 'en'
          ? `Authorized AI, owner self-claims: ${a.displayName}`
          : `授權 AI，負責人自稱：${a.displayName}`);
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
