// VERANTH core engine — extracted faithfully from the v0.3 internal dashboard
// (index.html: Scoring Engine + Graph Engine + Policy Engine).
// Deterministic, dependency-free, no network calls. Published as part of
// the open-source `veranth` npm package (Apache-2.0); synthetic
// calibration, not production accuracy.
//
// Audit fixes (2026-12-27, see internal/AUDIT.md): H1/H2 trust boundary, H4 O(n) peer stats +
// batch cap, M5 completeness computed from actual fields, M16 safe-batch /
// fallback / explain helpers for the SDK layer, L4 appeal offset cap.
// Locale (en / zh-TW) for reason text, riskBand, cluster evidence and
// explain lines: SDK defaults to English, engine defaults stay zh-TW
// for the synced dashboard (written by Muse).
// NOTE: index.html carries a synced copy of this exact file between the
// BEGIN/END SYNCED ENGINE markers. Never edit that copy by hand; edit this
// file and run `npm run sync:dashboard` (src/sync-dashboard-engine.js).
// tests/dashboard-parity.test.js fails if the two diverge (audit M8 /
// IMPROVEMENTS #1, #26).
// NaN-safe clamp: a NaN signal/cluster value must degrade to the low
// bound, never propagate into trustScore (comparisons with NaN are all
// false, which used to fall through recommendAction to 'allow').
function clamp(v, lo, hi){
  if (typeof v !== 'number' || Number.isNaN(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}
function round1(v){
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  return Math.round(v * 10) / 10 + 0; // normalize -0
}
const NON_ASCII_RE = /[^\x00-\x7f]/;
const normalizeNfc = v => (NON_ASCII_RE.test(v) ? v.normalize('NFC') : v);
const UNSAFE_TEXT_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g;
function displayText(v, max){
  const t = String(v ?? '').replace(UNSAFE_TEXT_RE, ' ');
  return t.length > max ? t.slice(0, max) + '…' : t;
}

/** Hard cap for one assessBatch call (audit H4). Split larger inputs into
 *  chunks of at most this size; note cluster detection then only sees each
 *  chunk, so prefer chunking by community / time window. */
const MAX_BATCH_ACCOUNTS = 10000;

/** Public API contract version, stamped on every assessment (including
 *  fallbacks) so integrators can pin parsing to a shape. Bump only on a
 *  breaking output change; additive fields do not bump it. */
const VERANTH_API_VERSION = '1';

/* ============================================================
   0b. Locale — human-readable text language (written by Muse)
   ============================================================
   Reason text, riskBand, cluster evidence and explain() lines are
   produced in one of two locales: 'en' or 'zh-TW'. The public SDK
   (src/index.js) defaults to 'en' and always passes its locale in
   explicitly. Engine-level defaults stay 'zh-TW' so the synced
   single-file dashboard (index.html, Traditional Chinese UI) keeps
   its exact current wording when it calls assessAll(accounts,
   thresholds) with no locale. An unsupported locale is a loud
   TypeError, never a silent fallback: a typo'd locale must not
   quietly ship the wrong language to an admin page. Branch on
   reasons[].code, not on text, in either language. */
const VERANTH_LOCALES = Object.freeze(['en', 'zh-TW']);
function resolveLocale(locale, fallback = 'zh-TW'){
  if (locale === undefined || locale === null) return fallback;
  if (locale === 'en' || locale === 'zh-TW') return locale;
  throw new TypeError(
    "locale must be 'en' or 'zh-TW' (got " +
    (typeof locale === 'string' ? JSON.stringify(locale.slice(0, 32)) : typeof locale) + ')');
}

/* ============================================================
   1. Trust boundary — unforgeable internal authorization brand
   ============================================================
   A self-declared `authorizationStatus:'verified'` or
   `proofLevel:'signed'/'platform-verified'` in input data (JSON, form
   posts, dashboard import) must NEVER earn verified protection (H1).
   Only objects produced by the internal credential verification path
   (src/agent.js verifyAgentAuthorization -> agentFromVerification) are
   branded here, keyed by object identity in a WeakMap. The brand cannot
   be created from JSON, does not survive structuredClone / spread /
   JSON round-trips, and stores a frozen snapshot so mutating the agent
   object after branding cannot widen scopes or change the principal.
   Integrators: pass the agentFromVerification() result object itself
   into the assessment input; do not clone or serialize it first.

   AUDIT FIX (agent credential binding): a credential brand is bound to
   ONE requested scope and to the moment of verification
   (verifiedAt). It protects only an assessment of that same scope
   (account.requestedScope; when omitted, the brand's scope is the
   action under assessment) and only for AGENT_VERIFICATION_TTL_MS;
   after that the engine downgrades it to 'declared' and the caller
   must re-verify. The engine itself judges out-of-scope from
   requestedScope vs the credential scopes — callers no longer need
   (and must not rely on) raising scopeViolationScore by hand.
   Revocation registry: when verifyAgentAuthorization discovers a
   credential is revoked, its credentialId is registered here and
   every earlier brand for that credential in this process stops
   protecting immediately. Cross-process, the short TTL bounds how
   long a cached brand can outlive a revocation. Brands without
   verifiedAt/credentialId are dashboard synthetic demo agents only
   (never produced by the credential path, which always stamps
   both); they keep the pre-existing behaviour so the synthetic
   dashboard/benchmark do not decay while the page sits open.

   BEARER BOUNDARY (audit round 4): a branded agent object is a
   bearer token inside its 5-minute freshness window. The engine
   cannot tell which platform account the caller *meant* it for —
   account.id and brand.agentId live in different namespaces for
   some integrators (platform user id vs agent name), so equality
   is NOT required. What the engine does enforce: within one batch,
   the same credential (same credentialId, or the same branded
   object for synthetic brands) protects only ONE account — the
   account whose id equals brand.agentId when present, otherwise
   the first account using it. Every other account in the batch is
   downgraded to 'declared' with an 'agent-credential-shared'
   reason. Across separate calls the caller owns the binding:
   verify per account/action, pass expectedAgentId from your own
   session state (never from the credential), and never cache one
   verified object across accounts. */
const AGENT_VERIFICATION_TTL_MS = 5 * 60 * 1000;
const AGENT_VERIFICATION_CLOCK_SKEW_MS = 60 * 1000;
const agentBrand = new WeakMap();
const verificationBrand = new WeakMap();
const revokedCredentialIds = new Set();
/** Internal: called by src/agent.js once a signature-valid credential
 *  is found revoked. Permanent for the process: a revoked credential
 *  is re-issued under a new credentialId, never un-revoked. */
function __revokeCredential(credentialId){
  if (typeof credentialId === 'string' && credentialId) {
    revokedCredentialIds.add(credentialId);
  }
}
function __isCredentialRevoked(credentialId){
  return typeof credentialId === 'string' &&
    revokedCredentialIds.has(credentialId);
}
function brandSnapshot(info){
  // Slice BEFORE filter (audit round 4): filtering a hostile
  // million-entry scopes array allocated before the cap applied.
  const scopes = Array.isArray(info?.scopes)
    ? info.scopes.slice(0, 32).filter(s => typeof s === 'string' && s.length > 0) : [];
  const requestedScope = typeof info?.requestedScope === 'string' &&
      info.requestedScope.length > 0 && info.requestedScope.length <= 64
    ? info.requestedScope
    // Dashboard synthetic brands carry no requested scope; their first
    // authorized scope is the action under assessment.
    : (info?.status === 'verified' ? (scopes[0] ?? null) : null);
  return Object.freeze({
    status: info?.status,
    principalId: typeof info?.principalId === 'string' && info.principalId ? info.principalId : 'unknown',
    agentId: typeof info?.agentId === 'string' && info.agentId ? info.agentId : 'unknown',
    scopes: Object.freeze(scopes),
    expiresAt: typeof info?.expiresAt === 'string' ? info.expiresAt : undefined,
    credentialId: typeof info?.credentialId === 'string' ? info.credentialId : undefined,
    requestedScope,
    verifiedAt: typeof info?.verifiedAt === 'number' &&
      Number.isFinite(info.verifiedAt) ? info.verifiedAt : null
  });
}
/** Internal: called only by src/agent.js after real signature verification. */
function __brandAgentAuthorization(agent, info){
  if (agent && typeof agent === 'object' &&
      (info?.status === 'verified' || info?.status === 'out-of-scope')) {
    agentBrand.set(agent, brandSnapshot(info));
  }
  return agent;
}
function __getAgentAuthorizationBrand(agent){
  return agent && typeof agent === 'object' ? (agentBrand.get(agent) ?? null) : null;
}
/** Internal: brands a verifyAgentAuthorization() result so a forged
 *  `{status:'verified', payload:{...}}` object cannot be laundered
 *  through agentFromVerification(). */
function __brandVerificationResult(result, info){
  if (result && typeof result === 'object' &&
      (info?.status === 'verified' || info?.status === 'out-of-scope')) {
    verificationBrand.set(result, brandSnapshot(info));
  }
  return result;
}
function __getVerificationBrand(result){
  return result && typeof result === 'object' ? (verificationBrand.get(result) ?? null) : null;
}

/* ============================================================
   1b. Data completeness — computed, never merely self-reported (M5)
   ============================================================
   Core signals weigh 1, advanced (v0.3) signals weigh 0.5, and
   dataCompleteness itself never counts. The effective completeness is
   min(reported, computed): claiming completeness:1 with no actual
   signals yields 0, and omitting the advanced coordination signals
   lowers confidence instead of looking benign. */
const CORE_SIGNAL_FIELDS = Object.freeze([
  'accountAgeDays','activeDays','cadenceRegularity','contentSimilarity',
  'sharedHashClusterSize','networkClustering','verificationLevel',
  'behaviorEntropy','syncScore','reportsUpheld','appealsApproved',
  'appealsRejected','dataFreshness'
]);
const ADVANCED_SIGNAL_FIELDS = Object.freeze([
  'behaviorChangeScore','scopeViolationScore','signalConflictScore',
  'goalCoordinationScore','longWindowCoordination','beneficiaryConcentration',
  'templateFamilyScore','lifecycleSyncScore'
]);
const UNIT_SIGNAL_SET = new Set([
  'cadenceRegularity','contentSimilarity','networkClustering','behaviorEntropy',
  'syncScore','dataFreshness','behaviorChangeScore','scopeViolationScore',
  'signalConflictScore','goalCoordinationScore','longWindowCoordination',
  'beneficiaryConcentration','templateFamilyScore','lifecycleSyncScore'
]);
function signalValueCounts(field, v){
  // Presence of a garbage value (NaN, string, out-of-range) is not data:
  // counting it inflated completeness/confidence and lifted the trust cap.
  if (field === 'verificationLevel') {
    return typeof v === 'string' &&
      Object.prototype.hasOwnProperty.call(VERIFICATION_SCORE, v);
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  return UNIT_SIGNAL_SET.has(field) ? (v >= 0 && v <= 1) : v >= 0;
}
function computeDataCompleteness(signals){
  if (!signals || typeof signals !== 'object' || Array.isArray(signals)) return 0;
  let present = 0;
  for (const f of CORE_SIGNAL_FIELDS) {
    if (signalValueCounts(f, signals[f])) present += 1;
  }
  for (const f of ADVANCED_SIGNAL_FIELDS) {
    if (signalValueCounts(f, signals[f])) present += 0.5;
  }
  const total = CORE_SIGNAL_FIELDS.length + ADVANCED_SIGNAL_FIELDS.length * 0.5;
  return Math.round((present / total) * 1000) / 1000;
}

/* ============================================================
   2. Scoring Engine — 純函式，輸入帳號訊號，輸出 Assessment
   ============================================================ */
const VERIFICATION_SCORE = Object.freeze({ none: 0, email: 0.35, phone: 0.6, oauth: 0.7, community: 0.9 });
const VERIFICATION_LABEL = Object.freeze({ none: '未驗證', email: 'Email', phone: '手機', oauth: 'OAuth', community: '社群擔保' });
const VERIFICATION_LABEL_EN = Object.freeze({ none: 'unverified', email: 'Email', phone: 'phone', oauth: 'OAuth', community: 'community vouching' });

/** Full authorization judgment for one account. `nowMs` is injectable
 *  for tests; production callers omit it and get the wall clock.
 *  Returns { status, brand, requestedScope, stale, scopeMismatch,
 *  revokedByRegistry } — status is the six-value assessment enum;
 *  the flags let scoreAccount explain *why* protection was withheld. */
function agentAuthorizationDetail(account, nowMs){
  const now = typeof nowMs === 'number' && Number.isFinite(nowMs)
    ? nowMs : Date.now();
  const a = account?.agent;
  const requestedRaw = account?.requestedScope;
  if (!a || typeof a !== 'object' || Array.isArray(a)) {
    // A self-declared agent with no agent object is still an
    // unproven agent (audit round 4): 'declared', not 'none', so
    // the unverified-agent automation guard applies to it.
    return { status: account?.declaredType === 'agent' ? 'declared' : 'none',
      brand: null, requestedScope: null };
  }
  // Snapshot fields once: a getter must not present one status to the
  // expiry check and another to the brand check.
  const revoked = a.revoked;
  const expiresInDays = a.expiresInDays;
  const expiresAt = a.expiresAt;
  const claimed = a.authorizationStatus;
  const claimedScopes = Array.isArray(a.scopes)
    ? a.scopes.slice(0, 32).filter(s => typeof s === 'string' && s.length > 0)
    : [];
  // Branded (really verified) credentials: the frozen brand snapshot is
  // authoritative for expiry, scope and freshness. Mutating the agent
  // object after verification must not revive, extend or widen it.
  const brand = __getAgentAuthorizationBrand(a);
  if (revoked === true) {
    return { status: 'revoked', brand,
      requestedScope: brand ? brand.requestedScope : null };
  }
  if (brand) {
    if (brand.credentialId && revokedCredentialIds.has(brand.credentialId)) {
      return { status: 'revoked', brand, requestedScope: brand.requestedScope,
        revokedByRegistry: true };
    }
    if (brand.expiresAt !== undefined) {
      const exp = Date.parse(brand.expiresAt);
      if (!Number.isFinite(exp)) {
        return { status: 'declared', brand, requestedScope: brand.requestedScope };
      }
      if (exp <= now) {
        return { status: 'expired', brand, requestedScope: brand.requestedScope };
      }
    }
    // Freshness: credential brands protect for at most
    // AGENT_VERIFICATION_TTL_MS after verification. A verifiedAt in
    // the future (beyond clock skew) is not yet valid either. Both
    // downgrade to 'declared' — re-verify, do not cache protection.
    if (brand.verifiedAt !== null) {
      const age = now - brand.verifiedAt;
      if (age > AGENT_VERIFICATION_TTL_MS ||
          age < -AGENT_VERIFICATION_CLOCK_SKEW_MS) {
        return { status: 'declared', brand,
          requestedScope: brand.requestedScope, stale: true };
      }
    }
    // The engine judges the requested scope itself. Omitting
    // account.requestedScope means "the action this brand was
    // verified for"; stating a different action re-judges it here,
    // with no dependence on a caller-raised scopeViolationScore.
    const assessedScope = requestedRaw === undefined || requestedRaw === null
      ? brand.requestedScope : requestedRaw;
    if (typeof assessedScope !== 'string' || assessedScope.length === 0 ||
        assessedScope.length > 64) {
      return { status: 'declared', brand, requestedScope: null,
        scopeMismatch: true };
    }
    if (!brand.scopes.includes(assessedScope)) {
      return { status: 'out-of-scope', brand, requestedScope: assessedScope };
    }
    if (assessedScope !== brand.requestedScope) {
      // Inside the credential scopes but not the one scope this
      // verification was bound to: protection is withheld until the
      // caller re-verifies for that scope.
      return { status: 'declared', brand, requestedScope: assessedScope,
        scopeMismatch: true };
    }
    if (brand.status === 'verified' && brand.scopes.length > 0) {
      return { status: 'verified', brand, requestedScope: assessedScope };
    }
    return { status: 'declared', brand, requestedScope: assessedScope };
  }
  if (typeof expiresInDays === 'number' && Number.isFinite(expiresInDays)
      && expiresInDays < 0) {
    return { status: 'expired', brand: null, requestedScope: null };
  }
  if (expiresAt !== undefined && expiresAt !== null) {
    const exp = typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
    if (!Number.isFinite(exp)) {
      return { status: 'declared', brand: null, requestedScope: null };
    }
    if (exp <= now) return { status: 'expired', brand: null, requestedScope: null };
  }
  // Safe-direction self-reports are honoured (claiming them only hurts the
  // claimant); 'verified' claims are downgraded to 'declared'.
  if (claimed === 'out-of-scope') {
    return { status: 'out-of-scope', brand: null,
      requestedScope: typeof requestedRaw === 'string' ? requestedRaw : null };
  }
  if (claimed === 'expired' || claimed === 'revoked') {
    return { status: claimed, brand: null, requestedScope: null };
  }
  // Unbranded agent + a stated requested scope outside even its claimed
  // scopes: the engine calls it out-of-scope itself (safe direction —
  // claimed scopes are never trusted to *grant* anything).
  if (requestedRaw !== undefined && requestedRaw !== null) {
    if (typeof requestedRaw !== 'string' || requestedRaw.length === 0 ||
        requestedRaw.length > 64) {
      return { status: 'declared', brand: null, requestedScope: null,
        scopeMismatch: true };
    }
    if (!claimedScopes.includes(requestedRaw)) {
      return { status: 'out-of-scope', brand: null, requestedScope: requestedRaw };
    }
  }
  // An agent object claiming authorizationStatus:'none' does not
  // erase itself (audit round 4): that self-report used to bypass
  // the unverified-agent automation guard entirely. Any present
  // agent object without proof is 'declared'.
  return { status: 'declared', brand: null,
    requestedScope: typeof requestedRaw === 'string' ? requestedRaw : null };
}
function agentAuthorizationStatus(account, nowMs){
  return agentAuthorizationDetail(account, nowMs).status;
}
const AGENT_STATUS_LABEL = Object.freeze({
  none: '沒有 AI 代理授權', declared: '僅宣稱授權（未證明）', verified: '授權已證明',
  expired: '授權已過期', revoked: '授權已撤銷', 'out-of-scope': '授權範圍外'
});
const AGENT_STATUS_LABEL_EN = Object.freeze({
  none: 'no AI agent authorization', declared: 'authorization claimed only (not proven)',
  verified: 'authorization proven', expired: 'authorization expired',
  revoked: 'authorization revoked', 'out-of-scope': 'outside the authorized scope'
});

function snapshotSignals(signals){
  if (!signals || typeof signals !== 'object' || Array.isArray(signals)) return {};
  // Unrolled field reads (hot path: every account in every batch).
  // Each field is still read exactly once, preserving getter safety.
  return {
    accountAgeDays: signals.accountAgeDays,
    activeDays: signals.activeDays,
    cadenceRegularity: signals.cadenceRegularity,
    contentSimilarity: signals.contentSimilarity,
    sharedHashClusterSize: signals.sharedHashClusterSize,
    networkClustering: signals.networkClustering,
    verificationLevel: signals.verificationLevel,
    behaviorEntropy: signals.behaviorEntropy,
    syncScore: signals.syncScore,
    reportsUpheld: signals.reportsUpheld,
    appealsApproved: signals.appealsApproved,
    appealsRejected: signals.appealsRejected,
    dataCompleteness: signals.dataCompleteness,
    dataFreshness: signals.dataFreshness,
    behaviorChangeScore: signals.behaviorChangeScore,
    scopeViolationScore: signals.scopeViolationScore,
    signalConflictScore: signals.signalConflictScore,
    goalCoordinationScore: signals.goalCoordinationScore,
    longWindowCoordination: signals.longWindowCoordination,
    beneficiaryConcentration: signals.beneficiaryConcentration,
    templateFamilyScore: signals.templateFamilyScore,
    lifecycleSyncScore: signals.lifecycleSyncScore
  };
}
/* ============================================================
   2b. Evidence families — dedupe correlated signals (written by Muse)
   ============================================================
   Many signals are re-expressions of one underlying observation:
   beneficiaryConcentration is derived from goal coordination,
   templateFamily from content similarity, lifecycleSync from sync,
   peer averages repeat the same goal/long-window values, and
   cumulativeEvidence used to be fed back into coordinationRisk.
   Counting each re-expression at full weight let one observation
   stack into "strong evidence" several times over — exactly how a
   legitimate class/orientation crowd (one join burst, one name
   template) could look like many independent proofs.

   Signals are therefore grouped into evidence families:
     automation  cadenceRegularity, behaviorEntropy
     timing      syncScore, longWindowCoordination, lifecycleSync
     content     contentSimilarity, templateFamily
     goal        goalCoordination, beneficiaryConcentration
     network     networkClustering, shared-hash cluster
     harm        reports/appeals (abuseRisk), scopeViolation
     change      behaviorChange
     identity    account age / active days / verification (trust side)
   Within a family, extra signals add only a diminishing margin
   (evidenceFamilyScore: 2nd signal 30% of its remaining headroom,
   3rd 12%). Across families, corroboration is what raises the
   score: cumulative/coordination carry an explicit cross-family
   term (familyCorroboration) instead of re-adding an aggregate
   that already contains the same signals. strongEvidence counts
   independent families at/above 0.55, not reason lines, and
   confidence is discounted when the measured/strong evidence is
   concentrated in few families. Join-only evidence still caps at
   review (see joinOnlyEvidence below); family dedupe only makes
   that cap harder to reach by stacking, never easier to block. */
function evidenceFamilyScore(values){
  const sorted = (Array.isArray(values) ? values : [])
    .map(v => clamp(typeof v === 'number' && Number.isFinite(v) ? v : 0, 0, 1))
    .sort((a, b) => b - a);
  if (sorted.length === 0) return 0;
  let score = sorted[0];
  if (sorted.length > 1) score += 0.30 * sorted[1] * (1 - sorted[0]);
  if (sorted.length > 2) {
    score += 0.12 * sorted[2] * (1 - sorted[0]) * (1 - sorted[1]);
  }
  return clamp(score, 0, 1);
}
/** Cross-family corroboration: based on the average of the two
 *  weakest family scores, rescaled so corroboration only starts
 *  once those weakest families are themselves above a moderate
 *  0.30. One strong family alone corroborates nothing (the weakest
 *  families stay low), moderate-everywhere legit accounts (shared
 *  dorm exits, AI-assisted users) gain no corroboration points,
 *  and a single unmeasured axis does not zero the term either. */
function familyCorroboration(familyScores){
  const sorted = (Array.isArray(familyScores) ? familyScores : [])
    .map(v => clamp(typeof v === 'number' && Number.isFinite(v) ? v : 0, 0, 1))
    .sort((a, b) => a - b);
  if (sorted.length < 2) return 0;
  const weakestPair = (sorted[0] + sorted[1]) / 2;
  return clamp((weakestPair - 0.30) / 0.70, 0, 1);
}
function scoreAccount(account, clusterInfo, locale){
  const en = resolveLocale(locale) === 'en';
  if (!account || typeof account !== 'object' || Array.isArray(account)) {
    throw new TypeError('scoreAccount requires an account object');
  }
  // Read every signal exactly once into a plain snapshot: getter-backed
  // signals must not show completeness one value and scoring another.
  const s = snapshotSignals(account.signals);
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const cadence = clamp(num(s.cadenceRegularity, 0.4), 0, 1);
  const contentSim = clamp(num(s.contentSimilarity, 0.3), 0, 1);
  const entropy = clamp(num(s.behaviorEntropy, 0.5), 0, 1);
  const sync = clamp(num(s.syncScore, 0.2), 0, 1);
  const network = clamp(num(s.networkClustering, 0.2), 0, 1);
  const hashSize = clamp(num(s.sharedHashClusterSize, 1), 1, 1000000);
  const ageDays = clamp(num(s.accountAgeDays, 0), 0, 36525);
  const activeDays = clamp(num(s.activeDays, 0), 0, 36525);
  const reports = clamp(num(s.reportsUpheld, 0), 0, 100000);
  const appealsOk = clamp(num(s.appealsApproved, 0), 0, 100000);
  const appealsNo = clamp(num(s.appealsRejected, 0), 0, 100000);
  // M5: completeness is computed from actually-present fields and the
  // self-reported value can only lower it, never raise it.
  const computedCompleteness = computeDataCompleteness(s);
  const completeness = typeof s.dataCompleteness === 'number' && isFinite(s.dataCompleteness)
    ? Math.min(clamp(s.dataCompleteness, 0, 1), computedCompleteness)
    : computedCompleteness;
  const freshness = clamp(num(s.dataFreshness, 0.85), 0, 1);
  const conflict = clamp(num(s.signalConflictScore, 0.15), 0, 1);
  const behaviorChange = clamp(num(s.behaviorChangeScore, 0), 0, 1);
  const scopeViolation = clamp(num(s.scopeViolationScore, 0), 0, 1);
  const goalCoordination = clamp(num(s.goalCoordinationScore, 0), 0, 1);
  const longWindow = clamp(num(s.longWindowCoordination, 0), 0, 1);
  const beneficiaryInput = clamp(num(s.beneficiaryConcentration, 0), 0, 1);
  const templateInput = clamp(num(s.templateFamilyScore, 0), 0, 1);
  const lifecycleInput = clamp(num(s.lifecycleSyncScore, 0), 0, 1);
  const verif = Object.prototype.hasOwnProperty.call(VERIFICATION_SCORE, s.verificationLevel)
    ? VERIFICATION_SCORE[s.verificationLevel] : 0;

  const ageScore = clamp(Math.log10(ageDays + 1) / 3, 0, 1);
  const historyScore = clamp(activeDays / 180, 0, 1);
  const appealTrust = appealsOk + appealsNo > 0 ? appealsOk / (appealsOk + appealsNo) : 0.5;
  const identityAssurance = 100 * (0.35 * ageScore + 0.35 * verif + 0.20 * historyScore + 0.10 * appealTrust);
  // L4: approved appeals can offset at most 30 points; a large appeal
  // count must not wash a serious abuse record down to zero.
  const abuseRisk = clamp(reports * 18 + appealsNo * 10 - Math.min(appealsOk * 8, 30), 0, 100);

  /* 共用網路保護：身分穩定、行為多樣、內容不像複製時，共用雜湊大幅折減。
     宿舍/公司出口是正常生活型態，不是農場證據。 */
  const sharedNetworkContext = identityAssurance >= 42 && entropy >= 0.45 && contentSim <= 0.55;
  const rawHashScore = clamp((hashSize - 1) / 8, 0, 1);
  const hashScore = sharedNetworkContext ? rawHashScore * 0.18 : rawHashScore;

  /* Automation family (cadence + entropy). Content similarity is
     primarily content-family evidence counted in coordination, so
     here it keeps only a discounted weight (0.10, was 0.20)
     instead of being counted at full weight in both places. */
  const automationRisk = 100 * (0.48 * cadence + 0.42 * (1 - entropy)
    + 0.10 * contentSim);
  /* v0.3 累積弱證據：共同目標、受益者集中、模板家族、生命週期同步與同儕長窗證據。
     真人代操不靠自動化訊號，靠「多人長期朝同一受益目標行動」辨識。 */
  const peer = (clusterInfo && clusterInfo.peer) || {};
  const cnum = (v, hi) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, hi) : 0);
  const suspiciousShare = cnum(clusterInfo?.suspiciousShare, 1);
  const clusterBeneficiary = cnum(clusterInfo?.beneficiaryShare, 1)
    * clamp(suspiciousShare / 0.75, 0, 1) * clamp(0.35 + 0.65 * clamp(goalCoordination / 0.65, 0, 1), 0, 1);
  const clusterTemplate = cnum(clusterInfo?.templateShare, 1)
    * clamp(suspiciousShare / 0.75, 0, 1) * clamp(0.35 + 0.65 * clamp(contentSim / 0.65, 0, 1), 0, 1);
  const clusterLifecycle = cnum(clusterInfo?.lifecycleShare, 1)
    * clamp(suspiciousShare / 0.75, 0, 1) * clamp(0.35 + 0.65 * clamp(sync / 0.65, 0, 1), 0, 1);
  const beneficiaryConcentration = Math.max(beneficiaryInput,
    clamp(num(peer.beneficiaryConcentration, 0), 0, 1) * clamp(0.30 + 0.70 * clamp(goalCoordination / 0.65, 0, 1), 0, 1),
    clusterBeneficiary);
  const templateFamily = Math.max(templateInput,
    clamp(num(peer.templateFamily, 0), 0, 1) * clamp(0.30 + 0.70 * clamp(contentSim / 0.65, 0, 1), 0, 1),
    clusterTemplate);
  const lifecycleSync = Math.max(lifecycleInput,
    clamp(num(peer.lifecycleSync, 0), 0, 1) * clamp(0.30 + 0.70 * clamp(sync / 0.65, 0, 1), 0, 1),
    clusterLifecycle);
  /* Derived beneficiary/template/lifecycle values saturate toward
     1 whenever a cluster share is 1 — they re-express cluster
     membership, not an independent measurement. Evidence
     aggregation therefore uses them at a 0.7 discount, while a
     platform-measured input value keeps full weight. The raw
     derived values are still reported on the assessment. */
  const beneficiaryEvidence = Math.max(
    beneficiaryInput, beneficiaryConcentration * 0.7);
  const templateEvidence = Math.max(templateInput, templateFamily * 0.7);
  const lifecycleEvidence = Math.max(lifecycleInput, lifecycleSync * 0.7);
  /* Cumulative evidence, family-deduped: beneficiary (derived from
     goal) and lifecycle (derived from sync/long-window) keep only a
     discounted weight, peer goal/long-window averages are dropped
     (they already enter through the derived beneficiary/template/
     lifecycle values above), and the freed weight goes to an
     explicit cross-family corroboration term across the goal,
     timing and content families. One family alone therefore caps
     well below the old stacked total; three families agreeing is
     what lifts cumulative evidence into review territory. */
  const goalFamily = evidenceFamilyScore([goalCoordination, beneficiaryEvidence]);
  const timingCumulativeFamily = evidenceFamilyScore([longWindow, lifecycleEvidence]);
  const contentFamily = evidenceFamilyScore([contentSim, templateEvidence]);
  const cumulativeEvidence = 100 * clamp(
    0.24 * goalCoordination + 0.22 * longWindow + 0.12 * beneficiaryEvidence
    + 0.13 * templateEvidence + 0.09 * lifecycleEvidence
    + 0.24 * familyCorroboration(
      [goalFamily, timingCumulativeFamily, contentFamily]), 0, 1);
  const clusterRisk = cnum(clusterInfo?.clusterRisk, 100);
  const benignShared = sharedNetworkContext && goalCoordination < 0.50 && longWindow < 0.55
    && cumulativeEvidence < 42 && reports === 0;
  /* Threshold 50 (was 55 before content was discounted in the
     automation family): the automation scale shifted down for
     content-heavy AI-assisted users, and losing this context on a
     cliff edge flagged exactly the legit users it protects. */
  const aiAssistedContext = automationRisk >= 50 && goalCoordination < 0.45 && longWindow < 0.45
    && cumulativeEvidence < 40 && abuseRisk < 20 && identityAssurance >= 50 && scopeViolation < 0.3;
  const sparseBenign = completeness >= 0.25 && completeness < 0.62
    && goalCoordination < 0.42 && longWindow < 0.42
    && cumulativeEvidence < 38 && abuseRisk < 20 && scopeViolation < 0.3 && behaviorChange < 0.45;
  const sharedDiscount = benignShared;
  const effectiveSync = sharedDiscount ? sync * 0.36 : sync;
  const effectiveNetwork = sharedDiscount ? network * 0.46 : network;
  /* Coordination, family-deduped: cumulativeEvidence is an aggregate
     of these same goal/timing/content signals, so feeding it back
     in counted them twice. Its weight now goes to cross-family
     corroboration across timing/content/goal/network: stacking
     re-expressions of one family cannot substitute for independent
     families agreeing. */
  const timingFamily = evidenceFamilyScore(
    [effectiveSync, longWindow, lifecycleEvidence]);
  const networkFamily = evidenceFamilyScore([effectiveNetwork, hashScore]);
  const baseCoordination = 100 * (
    0.16 * hashScore + 0.13 * effectiveSync + 0.14 * contentSim + 0.12 * effectiveNetwork
    + 0.16 * longWindow + 0.16 * goalCoordination
    + 0.13 * familyCorroboration(
      [timingFamily, contentFamily, goalFamily, networkFamily]));
  /* 群集層級證據有上限地傳播：混合群集真人不連坐，農場成員因同儕證據被補強。 */
  const individualCoordinationEvidence = clamp(
    0.34 * goalCoordination + 0.30 * longWindow + 0.18 * contentSim + 0.18 * network, 0, 1);
  let clusterPropagation = benignShared || aiAssistedContext ? 0.12
    : clamp(0.30 + 0.70 * individualCoordinationEvidence, 0.30, 1);
  if (cnum(clusterInfo?.benignShare, 1) >= 0.45 && individualCoordinationEvidence < 0.45)
    clusterPropagation *= 0.45;
  const clusterBoost = Math.max(0, clusterRisk - 42) * 0.42 * clusterPropagation;
  const coordinationRisk = clamp(baseCoordination + clusterBoost, 0, 100);
  /* Change family (behavior change + conflict). Sync is primarily
     timing-family evidence counted in coordination, so here it
     keeps only a discounted weight (0.08, was 0.12). */
  const takeoverRisk = 100 * (0.72 * behaviorChange + 0.20 * conflict
    + 0.08 * sync);
  const scopeViolationRisk = 100 * scopeViolation;

  const agentRef = account.agent;
  const requestedScope = account.requestedScope;
  const authDetail = agentAuthorizationDetail(
    { agent: agentRef, requestedScope, declaredType: account.declaredType });
  // Batch credential-reuse guard (audit round 4): assessAll marks
  // every non-owner account sharing one branded credential in the
  // batch; protection is withheld (downgraded to 'declared') there.
  const credentialShared = clusterInfo?.agentCredentialShared === true;
  const authStatus = credentialShared && authDetail.status === 'verified'
    ? 'declared' : authDetail.status;
  const verifiedAgent = authStatus === 'verified';
  /* 授權保護只涵蓋範圍內行為；越界時保護逐步失效 */
  let effectiveAutomation = automationRisk;
  if (verifiedAgent){
    const protection = scopeViolation >= 0.65 ? 0.75 : (scopeViolation >= 0.4 ? 0.5 : 0.25);
    effectiveAutomation = automationRisk * protection;
  } else if (aiAssistedContext && coordinationRisk < 42){
    /* AI 輔助真人情境：自動化高但無協同/濫用且身分穩定，不當農場處理 */
    effectiveAutomation = automationRisk * 0.40;
  }

  const rawTrustScore = clamp(
    100 - (0.22 * effectiveAutomation + 0.38 * coordinationRisk
           + 0.13 * abuseRisk + 0.08 * (100 - identityAssurance)
           + 0.10 * takeoverRisk + 0.09 * scopeViolationRisk), 0, 100);
  // M5: missing signals must not look like a good account. With no data
  // trust is capped at 50 (challenge territory, never block); the cap
  // lifts as real signal coverage grows.
  const trustScore = Math.min(rawTrustScore, 50 + 50 * completeness);
  /* 信心同時受完整度、新鮮度與訊號衝突影響；衝突不證明有罪，只降低把握。
     Evidence independence (written by Muse): completeness counts
     fields, but ten fields re-expressing one family are not ten
     independent observations. Confidence is therefore discounted
     when few families were actually measured, or when the strong
     risk evidence sits in a single family (the other families
     cannot corroborate it — and if they were measured clean, that
     is evidence against, so the discount is smaller). It is raised
     only when at least three independent families are strong AND
     at least seven families were measured, so join-only data
     (identity/automation/timing/content/goal/network = 6) keeps
     its completeness ceiling and never gains block-grade
     confidence from stacking join traits. */
  const measuredFamilies = [
    ['accountAgeDays', 'activeDays', 'verificationLevel'],
    ['cadenceRegularity', 'behaviorEntropy'],
    ['syncScore', 'longWindowCoordination', 'lifecycleSyncScore'],
    ['contentSimilarity', 'templateFamilyScore'],
    ['goalCoordinationScore', 'beneficiaryConcentration'],
    ['networkClustering', 'sharedHashClusterSize'],
    ['reportsUpheld', 'appealsApproved', 'appealsRejected', 'scopeViolationScore'],
    ['behaviorChangeScore']
  ].filter(fields => fields.some(f => signalValueCounts(f, s[f]))).length;
  const harmFamily = evidenceFamilyScore([abuseRisk / 100, scopeViolation]);
  const riskFamilyScores = [
    automationRisk / 100, timingFamily, contentFamily, goalFamily,
    networkFamily, harmFamily, behaviorChange
  ];
  const strongFamilyCount = riskFamilyScores.filter(v => v >= 0.55).length;
  let independenceFactor = 1;
  if (measuredFamilies <= 2) independenceFactor *= 0.85;
  else if (measuredFamilies === 3) independenceFactor *= 0.93;
  if (strongFamilyCount === 1) {
    independenceFactor *= measuredFamilies >= 5 ? 0.94 : 0.85;
  } else if (strongFamilyCount === 2) {
    independenceFactor *= 0.97;
  }
  const corroborationBonus =
    strongFamilyCount >= 3 && measuredFamilies >= 7 ? 4 : 0;
  const confidence = clamp(
    (completeness * 100 - conflict * 26 - (1 - freshness) * 16)
      * independenceFactor + corroborationBonus, 4, 100);

  /* 聯合協同證據：大群集中五個協同訊號（共同目標、長窗、受益者、模板、
     生命週期）同時中等等級，本身就是證據——知規則攻擊者把每個訊號
     稀釋到單一門檻下，聯合型態仍可辨識。只導向挑戰，永不單獨封鎖。 */
  const clusterSize = Math.floor(cnum(clusterInfo?.size, MAX_BATCH_ACCOUNTS));
  /* Cell size 4 (was 6, written by Muse): splitting a farm into
     cells of 4-5 used to evade joint evidence at ~0.45 coordination.
     Four accounts with all five signals jointly moderate is already
     a coordination pattern, not a coincidence of friends; cells of
     <=3 still evade (measured floor in BENCHMARK.md). Soft route
     only, and resident/benign autoclear below still requires
     !jointCoordination, so a dorm cluster reaching all five
     moderate signals is challenged, never blocked, on this alone. */
  const jointCoordination = clusterSize >= 4
    && goalCoordination >= 0.40 && longWindow >= 0.40
    && beneficiaryConcentration >= 0.40 && templateFamily >= 0.40
    && lifecycleSync >= 0.40;
  /* Cluster peer evidence (written by Muse): a slow-farm member can
     dilute its own goal/long-window signals to moderate levels and
     look individually allow-able, while sitting in a large cluster
     whose members are mostly suspicious by their own signals
     (suspiciousShare: goal/long/content/scope over threshold;
     benignShare: established, diverse, low-coordination members).
     When the cluster composition itself is mostly suspicious and
     this account still carries moderate goal + long-window +
     cumulative evidence, the peers corroborate it — challenge
     (batch-verifiable), never block. A mixed dorm cluster
     (benignShare >= 0.30 or suspiciousShare < 0.60) does not
     trigger this, so shared-exit residents are not punished by
     association. Verified agents are exempt: an authorized fleet
     is supposed to act together inside its scope. */
  const clusterPeerEvidence = !verifiedAgent
    && clusterSize >= 12 && clusterRisk >= 52
    && suspiciousShare >= 0.60
    && cnum(clusterInfo?.benignShare, 1) < 0.30
    && cumulativeEvidence >= 30 && coordinationRisk >= 29
    && goalCoordination >= 0.35 && longWindow >= 0.34;
  /* 共用出口常駐真人：身分已建立、行為多樣、內容不像複製、共同目標與
     受益者證據未達農場等級時，不因群集/衝突雜訊被挑戰。防 mimicry：
     共同目標、長窗、累積證據、受益者集中與群集風險任一偏高即不適用，
     聯合協同證據存在時亦不適用。 */
  const residentShared = hashSize >= 4 && identityAssurance >= 55 && entropy >= 0.42
    && contentSim <= 0.62 && goalCoordination < 0.55 && longWindow < 0.60
    && cumulativeEvidence < 54 && beneficiaryConcentration < 0.68
    && clusterRisk < 62 && abuseRisk < 12 && takeoverRisk < 45
    && behaviorChange < 0.40 && scopeViolation < 0.38
    && trustScore >= 60 && coordinationRisk < 68 && completeness >= 0.35
    && !jointCoordination && !clusterPeerEvidence
    && authStatus !== 'verified' && authStatus !== 'out-of-scope';
  /* 資料稀疏但乾淨的新用戶：有些基本訊號（完整度 ≥0.15，全空或偽造
     完整度不算），且協同/濫用/突變/越界五軸皆無風險證據，傾向放行
     並持續觀察。老帳號資料稀疏不適用（那是訊號衝突情境，另行挑戰）。 */
  const sparseCleanBase = completeness >= 0.15 && completeness < 0.62
    && cumulativeEvidence < 10 && goalCoordination < 0.20 && longWindow < 0.25
    && behaviorChange < 0.25 && takeoverRisk < 40 && abuseRisk < 20
    && scopeViolation < 0.15 && trustScore >= 58 && coordinationRisk < 35
    && ageDays <= 90 && authStatus === 'none'
    && conflict < 0.85 && freshness >= 0.2
    && (verif > 0 || ageDays >= 3);
  /* 大群集稀疏帳號不適用 sparseClean（audit round 4）：1000 個同
     hashGroup 的稀疏新帳號各自看都乾淨，合起來就是農場型態。
     cluster 或共用雜湊群 ≥20 時降為挑戰；小群集維持原行為。 */
  const largeCluster = clusterSize >= 20 || hashSize >= 20;
  const sparseClean = sparseCleanBase && !largeCluster;
  const sparseLargeCluster = sparseCleanBase && largeCluster;
  /* 疑似被盜：身分已建立的老帳號行為突變，應進帳號復原/重新驗證
     （人工審核），不是只給軟挑戰。身分未建立者突變不單獨送審核。 */
  const takeoverRecovery = behaviorChange >= 0.55 && identityAssurance >= 60;
  /* Corroborated moderate change (written by Muse): an established
     account whose behavior changed moderately (0.40-0.55, below the
     recovery-review line) used to be allowed outright when trust
     still looked fine — exactly the held-out compromised accounts
     the benchmark missed. Moderate change alone is also a returning
     user on a new device, so it only routes to a soft challenge
     (re-verify identity) when an independent anomaly corroborates:
     scope-violation signs, high signal conflict, or a sudden shift
     to regular, low-diversity cadence. Never review/block on this
     alone; >= 0.55 stays recovery review above. Verified agents
     have their own scope-anomaly path and are exempt here. */
  const takeoverSuspect = !verifiedAgent && !takeoverRecovery
    && identityAssurance >= 60
    && behaviorChange >= 0.40 && behaviorChange < 0.55
    && (scopeViolation >= 0.15 || conflict >= 0.45
      || (cadence >= 0.70 && entropy <= 0.50));
  /* 授權 Agent 低越界 + 行為異常：越界分數未達既有門檻，但突變/衝突
     同時出現時，授權保護不應直接放行。範圍內且行為乾淨者不受影響。 */
  const agentScopeAnomaly = verifiedAgent
    && (scopeViolation >= 0.40
      || (scopeViolation > 0.25
        && (takeoverRisk >= 35 || behaviorChange >= 0.35 || conflict >= 0.55)));
  /* Join-only evidence cap (audit #4): when every beyond-join axis is
     unmeasured — no upheld reports, no scope violation, no behavior
     change, no measured beneficiary, no shared device/IP hash — the
     evidence is join-time traits only (account age, name template,
     avatar, join burst; e.g. the Discord bot, which omits exactly
     these fields instead of inventing them). Join traits are also
     what a legitimate class / orientation / fan-event crowd looks
     like, so they cap at review: block requires additional measured
     harm evidence. Presence means "the platform actually measured
     this axis" (a measured 0 counts); supplying fields you did not
     measure to unlock block is fabricating completeness, the same
     dishonesty M5 guards against. Derived beneficiary/template
     values (from goal/content groups) do NOT count as measured:
     only the input fields below do. */
  const joinOnlyEvidence =
    !signalValueCounts('reportsUpheld', s.reportsUpheld)
    && !signalValueCounts('scopeViolationScore', s.scopeViolationScore)
    && !signalValueCounts('behaviorChangeScore', s.behaviorChangeScore)
    && !signalValueCounts('beneficiaryConcentration', s.beneficiaryConcentration)
    && !signalValueCounts('sharedHashClusterSize', s.sharedHashClusterSize);
  const harmEvidence = reports >= 2 || abuseRisk >= 70 || scopeViolation >= 0.62;

  const reasons = [];
  const add = (code, direction, strength, text) => reasons.push({ code, direction, strength: round1(strength), text });
  if (cadence >= 0.75) add('cadence-regular', 'risk', cadence, en ? 'Activity cadence is overly regular (' + cadence.toFixed(2) + '), unlike natural use.' : '活動節奏過度規律（' + cadence.toFixed(2) + '），不像自然使用。');
  if (entropy <= 0.30) add('low-entropy', 'risk', 1 - entropy, en ? 'Behavior diversity is low; the action pattern is uniform, like following one template.' : '行為多樣性低，動作模式單一，像照同一個模板做事。');
  if (contentSim >= 0.70) add('content-similar', 'risk', contentSim, en ? 'Content is highly similar to other accounts (' + contentSim.toFixed(2) + ').' : '內容與其他帳號高度相似（' + contentSim.toFixed(2) + '）。');
  if (hashSize >= 4 && !sharedNetworkContext) add('shared-hash', 'risk', hashScore, en ? 'Shares the same device/network exit with ' + (hashSize - 1) + ' other accounts (compared by hash; raw values are not stored).' : '與 ' + (hashSize - 1) + ' 個帳號共用同一個裝置／網路出口（已用雜湊比對，不存原始值）。');
  if (hashSize >= 4 && sharedNetworkContext) add('shared-network-protected', 'neutral', 0.45,
    en ? 'Shares a network exit with ' + (hashSize - 1) + ' other accounts, but identity is stable, behavior is varied, and content does not look copied; a shared network alone is not farm evidence.'
       : '與 ' + (hashSize - 1) + ' 個帳號共用網路出口，但身分穩定、行為多樣、內容不像複製；共用網路本身不列為農場證據。');
  if (sync >= 0.70) add('sync-activity', 'risk', sync, en ? 'Acts in sync with other accounts (sync score ' + sync.toFixed(2) + ').' : '與其他帳號同步活動（同步分數 ' + sync.toFixed(2) + '）。');
  if (network >= 0.65) add('network-cluster', 'risk', network, en ? 'Relationship network is highly clustered (' + network.toFixed(2) + '), suggesting coordinated action.' : '關係網絡高度聚集（' + network.toFixed(2) + '），疑似成群行動。');
  if (longWindow >= 0.60 && goalCoordination >= 0.55) add('cumulative-weak-evidence', 'risk',
    (longWindow + goalCoordination) / 2,
    en ? 'Not visible in a short window, but long-window signs of acting together plus a shared goal add up to evidence.'
       : '短時間看不出來，但長時間一起行動的跡象與共同目標疊在一起，累積成證據。');
  else if (goalCoordination >= 0.75) add('goal-coordination', 'risk', goalCoordination,
    en ? 'Acts toward the same goal/task window as other accounts (' + goalCoordination.toFixed(2) + '), even though the operating cadence looks human.'
       : '與其他帳號朝同一目標/任務窗口行動（' + goalCoordination.toFixed(2) + '），即使操作節奏像真人。');
  if (cumulativeEvidence >= 55) add('cumulative-evidence-v03', 'risk', cumulativeEvidence / 100,
    en ? 'Long-window cumulative evidence is high (' + Math.round(cumulativeEvidence) + '): shared goal, beneficiary concentration, template family, or lifecycle sync corroborate each other.'
       : '長窗累積證據偏高（' + Math.round(cumulativeEvidence) + '）：共同目標、受益者集中、模板家族或生命週期同步互相印證。');
  if (beneficiaryConcentration >= 0.62) add('beneficiary-concentration', 'risk', beneficiaryConcentration,
    en ? 'Actions from many accounts concentrate on the same beneficiary target (concentration ' + beneficiaryConcentration.toFixed(2) + ').'
       : '多個帳號的行動集中指向同一受益目標（集中度 ' + beneficiaryConcentration.toFixed(2) + '）。');
  if (templateFamily >= 0.62) add('template-family', 'risk', templateFamily,
    en ? 'Content belongs to the same template family (' + templateFamily.toFixed(2) + '), even though individual texts are not identical.'
       : '內容屬於同一模板家族（' + templateFamily.toFixed(2) + '），即使單篇文字不完全相同。');
  if (benignShared) add('shared-network-autoclear', 'trust', 0.62,
    en ? 'Shared network, but shared-goal and long-window evidence are low with no abuse record; this matches a normal dorm/company exit pattern, so it is downgraded automatically.'
       : '共用網路但共同目標與長窗證據低、無濫用紀錄，符合宿舍／公司出口的正常型態，自動降級處理。');
  if (sparseBenign && !sparseLargeCluster) add('sparse-benign', 'trust', 0.5,
    en ? 'Little data, but no evidence of acting together, abuse, or sudden behavior change; do not burden a new user — lean allow and keep watching.'
       : '資料不多，但沒有一起行動、濫用或行為突變的證據；不要為難新用戶，傾向放行並持續觀察。');
  if (residentShared) add('shared-network-resident', 'trust', 0.6,
    en ? 'Long-standing account on a shared network: stable identity, varied behavior, no fake-account-group evidence; do not extra-verify just for sharing a network.'
       : '共用網路的常駐帳號：身分穩定、行為多樣，沒有假帳號群的證據，不因為共用網路就多驗證他。');
  if (sparseClean) add('sparse-clean-allow', 'trust', 0.55,
    en ? 'Little data (completeness ' + Math.round(completeness * 100) + '%), but no evidence of acting together, abuse, sudden change, or scope violation; allow and keep watching instead of burdening a new user for having little data.'
       : '資料不多（完整度 ' + Math.round(completeness * 100) + '%），但沒有一起行動、濫用、突變或越界證據；放行並持續觀察，不因為資料少就為難新用戶。');
  if (sparseLargeCluster) add('sparse-large-cluster', 'neutral', 0.65,
    en ? 'Little data and no risk evidence on its own, but part of a cluster/shared exit of ' + Math.max(clusterSize, hashSize)
      + ' accounts; a batch of sparse new accounts is a farm pattern — extra-verify first, neither allow nor block outright.'
    : '資料不多且單看沒有風險證據，但屬於 ' + Math.max(clusterSize, hashSize)
    + ' 個帳號的大群集／共用出口；整批稀疏新帳號是農場型態，先多驗證，不直接放行也不阻擋。');
  if (jointCoordination) add('joint-coordination-evidence', 'risk', 0.5,
    en ? 'Part of ' + clusterSize + ' accounts acting together: shared goal, long-window sync, and name-template signs appear at the same time; weak alone, together they are coordination evidence — extra-verify first.'
       : '屬於 ' + clusterSize + ' 個一起行動的帳號，共同目標、長時間同步、名字模板等跡象同時出現；單看一項不強，合起來就是一起行動的證據，先多驗證。');
  if (joinOnlyEvidence && !harmEvidence
      && (coordinationRisk >= 48 || cumulativeEvidence >= 55))
    add('join-only-evidence-cap', 'neutral', 0.6,
      en ? 'Only public join-time traits are visible so far (account age, name template, avatar, join speed), with no measured harm evidence yet (upheld reports, scope violation, behavior change, who benefits, and device/network hashes cannot be measured). A class, orientation, or fan event joining in a batch looks like this too, so this caps at human review and never directly suggests blocking; reassess if harm evidence appears later.'
         : '目前只有加入當下的公開特徵（帳號年齡、名字模板、頭像、加入速度），還沒有實際危害證據（檢舉成立、越界行為、行為突變、誰受益、裝置／網路雜湊都量不到）。班級、迎新、粉絲活動整批加入也會長這樣，所以最高送管理員親自看，不直接建議阻擋；之後出現危害證據可再重新評估。');
  if (clusterSize >= 4){
    const evidenceScore = typeof clusterInfo.evidenceScore === 'number'
      && Number.isFinite(clusterInfo.evidenceScore)
      ? clamp(clusterInfo.evidenceScore, 0, 1) : 0.6;
    const evidenceList = Array.isArray(clusterInfo.evidence)
      ? clusterInfo.evidence.filter(e => typeof e === 'string').slice(0, 8)
          .map(e => displayText(e, 64)) : [];
    const onlyHash = evidenceList.length === 1 &&
      (String(evidenceList[0]).includes('雜湊') || String(evidenceList[0]).includes('hash'));
    let strength = onlyHash ? Math.min(0.45, evidenceScore)
      : Math.max(clamp(0.35 * clamp(clusterSize / 14, 0, 1) + 0.65 * evidenceScore, 0, 1),
          clamp(clusterRisk / 100, 0, 1));
    if (benignShared) strength = Math.min(strength, 0.45);
    add('cluster-member', (onlyHash || benignShared) ? 'neutral' : 'risk', strength,
      en ? 'Part of ' + clusterSize + ' accounts that may be acting together (evidence: '
        + evidenceList.join(', ')
        + '). This group may mix real people and fake accounts; do not punish everyone in it.'
      : '屬於 ' + clusterSize + ' 個可能一起行動的帳號（證據：' + evidenceList.join('、')
      + '）。這一組可能混著真人與假帳號，不能全員連坐。');
  }
  if (reports >= 2) add('reports-upheld', 'risk', clamp(reports / 6, 0, 1), en ? 'Has ' + reports + ' upheld report(s).' : '有 ' + reports + ' 次檢舉成立紀錄。');
  if (behaviorChange >= 0.62) add('behavior-change', 'risk', behaviorChange,
    en ? 'Behavior pattern changed suddenly (change score ' + behaviorChange.toFixed(2) + '); rule out account takeover or transfer.'
       : '行為模式突然改變（突變分數 ' + behaviorChange.toFixed(2) + '），需排除帳號被盜或轉手。');
  if (takeoverRecovery) add('takeover-recovery-review', 'risk', behaviorChange,
    en ? 'Established account with a sudden behavior change (change score ' + behaviorChange.toFixed(2) + '), possibly taken over or transferred; route to account recovery / re-verification (human review), not a soft challenge.'
       : '身分已建立的老帳號行為突變（突變分數 ' + behaviorChange.toFixed(2) + '），疑似被盜或轉手；進帳號復原/重新驗證流程（人工審核），不以軟挑戰代替。');
  if (takeoverSuspect) add('takeover-suspect-challenge', 'risk', behaviorChange,
    en ? 'Established account with a moderate sudden behavior change (change score ' + behaviorChange.toFixed(2) + ') plus a corroborating anomaly (scope-violation signs, conflicting signals, or a shift to regular low-diversity cadence); possibly taken over, transferred, or just back on a new device — extra-verify identity first, neither allow outright nor block.'
       : '身分已建立的老帳號行為中度突變（突變分數 ' + behaviorChange.toFixed(2) + '），且有其他異常佐證（越界跡象、線索矛盾，或節奏突然變規律單一）；可能被盜、轉手，也可能只是換裝置回來——先多驗證身分，不直接放行也不阻擋。');
  if (clusterPeerEvidence) add('cluster-peer-evidence', 'risk', 0.55,
    en ? 'Part of ' + clusterSize + ' accounts acting together where most members carry suspicious coordination signs of their own, and this account still shows moderate shared-goal and long-window evidence; the peers corroborate each other — extra-verify as a batch first, do not block on this alone.'
       : '屬於 ' + clusterSize + ' 個一起行動的帳號，其中多數成員本身就有可疑的協同跡象，這個帳號也有中等的共同目標與長時間同步證據；同儕互相印證——先整批多驗證，不單憑這一點阻擋。');
  if (agentScopeAnomaly && scopeViolation < 0.4) add('agent-scope-anomaly', 'neutral', 0.6,
    en ? 'AI agent authorization is proven, but scope-violation signs are elevated and behavior is anomalous; extra-verify the scope first, neither allow nor block outright.'
       : 'AI 代理授權已證明，但越界跡象偏高且行為異常；先多驗證確認範圍，不直接放行也不阻擋。');
  if (scopeViolation >= 0.45) add('scope-violation', 'risk', scopeViolation,
    en ? 'Behavior exceeds the authorized/expected scope (violation score ' + scopeViolation.toFixed(2) + '); valid authorization does not protect out-of-scope abuse.'
       : '行為超出授權/預期範圍（越界分數 ' + scopeViolation.toFixed(2) + '）；授權有效不保護越界濫用。');
  if (conflict >= 0.55) add('signal-conflict', 'neutral', conflict,
    en ? 'Signals conflict with each other, lowering confidence; lean extra-verify or human review instead of hard-blocking.'
       : '線索互相矛盾，把握降低，傾向先多驗證或請管理員親自看，不硬封。');
  const agentBrandInfo = authDetail.brand;
  const agentPrincipal = displayText(agentBrandInfo?.principalId
    ?? (typeof agentRef?.principalId === 'string' ? agentRef.principalId : 'unknown'), 64);
  const rawScopes = agentBrandInfo?.scopes
    ?? (Array.isArray(agentRef?.scopes)
      ? agentRef.scopes.slice(0, 32).filter(x => typeof x === 'string') : []);
  const agentScopes = rawScopes.slice(0, 3).map(x => displayText(x, 64));
  if (rawScopes.length > 3) agentScopes.push('+' + (rawScopes.length - 3));
  const assessedScopeText = typeof authDetail.requestedScope === 'string'
    ? displayText(authDetail.requestedScope, 64) : null;
  if (authStatus === 'verified' && scopeViolation < 0.4) add('agent-verified', 'trust', 0.9,
    en ? 'AI agent authorization is proven (principal ' + agentPrincipal + ', requested scope '
      + (assessedScopeText || agentScopes.join('/')) + '); automated action inside the authorized scope is not penalized.'
    : 'AI 代理授權已證明（授權者 ' + agentPrincipal + '，本次動作範圍 '
    + (assessedScopeText || agentScopes.join('/')) + '），在授權範圍內自動做事不重罰。');
  if (authStatus === 'verified' && scopeViolation >= 0.4) add('agent-verified-but-abused', 'neutral', 0.65,
    en ? 'The AI agent authorization itself is proven, but behavior looks out of scope; authorization protection is weakened and a human should review the scope and principal accountability.'
       : 'AI 代理授權本身已證明，但行為疑似越界；授權保護已減弱，需管理員看範圍與授權者責任。');
  if (authStatus === 'out-of-scope') add('agent-out-of-scope', 'risk', 0.8,
    en ? 'This action is outside the authorized scope (requested scope ' + (assessedScopeText || 'unspecified')
      + ', principal ' + agentPrincipal
      + ', authorized scopes ' + (agentScopes.join('/') || 'none') + '); out-of-scope action gets no authorization protection and must not be allowed outright.'
    : '此動作超出授權範圍（要求範圍 ' + (assessedScopeText || '未明')
    + '，授權者 ' + agentPrincipal
    + '，授權範圍 ' + (agentScopes.join('/') || '無') + '）；越界動作不享有授權保護，不得直接放行。');
  if (credentialShared && authDetail.status === 'verified')
    add('agent-credential-shared', 'risk', 0.75,
      en ? 'The same verified AI agent credential is shared by multiple different accounts in this batch; authorization protection goes to only one account, and this account is treated as unproven. Re-verify per account; do not cache verification results across accounts.'
         : '同一張已驗證的 AI 代理憑證在這一批被多個不同帳號共用；授權保護只給其中一個帳號，這個帳號以未證明處理。請逐帳號重新驗證，不要跨帳號快取驗證結果。');
  if (authDetail.stale) add('agent-verification-stale', 'neutral', 0.7,
    en ? 'AI agent authorization verification is older than the 5-minute freshness limit, so protection no longer applies; re-verify the credential instead of caching the old result.'
       : 'AI 代理授權驗證已超過 5 分鐘新鮮度上限，保護失效；請重新驗證憑證，不要快取舊的驗證結果。');
  if (authDetail.scopeMismatch) add('agent-scope-mismatch', 'neutral', 0.7,
    en ? 'The requested scope does not match the single scope bound at credential verification, so protection no longer applies; re-verify for this requested scope.'
       : '本次動作範圍與憑證驗證時綁定的單一範圍不一致，保護失效；請針對本次動作範圍重新驗證。');
  if (authStatus === 'declared' && agentRef && !agentBrandInfo
      && (agentRef.untrustedClaim === true
        || agentRef.authorizationStatus === 'verified'
        || agentRef.proofLevel === 'signed'
        || agentRef.proofLevel === 'platform-verified'
        || agentRef.proofLevel === 'cryptographically-signed')) {
    add('agent-claim-untrusted', 'neutral', 0.7,
      en ? 'The self-filled "verified/signed" claim in the input was not checked by internal credential verification and is not trusted; authorization is treated as unproven.'
         : '輸入自填的「已驗證／已簽章」宣稱未經內部憑證驗證，不予採信；授權狀態以未證明處理。');
  }
  if (!verifiedAgent && automationRisk >= 62 && coordinationRisk < 35 && abuseRisk < 20 && identityAssurance >= 55)
    add('ai-assisted-context', 'neutral', 0.55,
      en ? 'Bot-like signals are high, but there is no evidence of acting together or abuse and identity is stable; this may be a real person using AI assistance — do not convict for looking like a bot.'
         : '像機器人的線索偏高，但沒有一起行動或濫用證據、身分穩定，可能是真人用 AI 輔助；不因為像機器人就定罪。');
  if (authStatus === 'declared' && !authDetail.stale && !authDetail.scopeMismatch
      && !(credentialShared && authDetail.status === 'verified'))
    add('agent-declared-only', 'neutral', 0.6, en ? 'Authorization is only claimed, not proven; no authorization protection applies.' : '僅宣稱經授權、未提出證明，不享有授權保護。');
  if (authStatus === 'expired') add('agent-expired', 'risk', 0.7, en ? 'AI agent authorization has expired; authorization protection no longer applies.' : 'AI 代理授權已過期，失去授權保護。');
  if (authStatus === 'revoked') add('agent-revoked', 'risk', 0.85, en ? 'AI agent authorization has been revoked; authorization protection no longer applies.' : 'AI 代理授權已被撤銷，失去授權保護。');
  if (ageDays >= 365) add('long-history', 'trust', ageScore, en ? 'Account age is ' + ageDays + ' days, with a long stable history.' : '帳號年齡 ' + ageDays + ' 天，具長期穩定歷史。');
  if (verif >= 0.7) add('strong-verification', 'trust', verif, en
    ? 'Verification level is high (' + (Object.prototype.hasOwnProperty.call(VERIFICATION_LABEL_EN, s.verificationLevel) ? VERIFICATION_LABEL_EN[s.verificationLevel] : 'unknown') + ').'
    : '驗證等級高（' + (Object.prototype.hasOwnProperty.call(VERIFICATION_LABEL, s.verificationLevel) ? VERIFICATION_LABEL[s.verificationLevel] : '未知') + '）。');
  if (ageDays < 7 && !verifiedAgent) add('new-account', 'neutral', 0.4, en ? 'Account is very new (' + ageDays + ' days) with limited history evidence, but new does not mean guilty.' : '帳號很新（' + ageDays + ' 天），歷史證據有限，但新不等於有罪。');
  if (completeness < 0.25) add('insufficient-data', 'neutral', 1 - completeness,
    en ? 'Available signals are severely insufficient (completeness ' + Math.round(completeness * 100) + '%); trust cannot be judged yet — extra-verify first, do not block outright.'
       : '可用線索嚴重不足（完整度 ' + Math.round(completeness * 100) + '%），還不能判定可信；先多驗證，不直接封鎖。');
  else if (completeness < 0.6) add('low-data', 'neutral', 1 - completeness, en ? 'Available signals are insufficient (completeness ' + Math.round(completeness * 100) + '%); confidence is reduced.' : '可用線索不足（完整度 ' + Math.round(completeness * 100) + '%），判斷把握降低。');
  if (freshness < 0.55) add('stale-signals', 'neutral', 1 - freshness, en ? 'Signals are delayed or stale (freshness ' + Math.round(freshness * 100) + '%); judgment should be more conservative.' : '線索延遲或過舊（新鮮度 ' + Math.round(freshness * 100) + '%），判斷應更保守。');
  if (reasons.length === 0) add('no-anomaly', 'trust', 0.5, en ? 'No obvious anomaly found.' : '沒發現明顯異常。');

  /* strongEvidence counts independent evidence families at/above
     0.55 (automation/timing/content/goal/network/harm/change), not
     reason lines: five reasons re-expressing one join burst are one
     strong family, and block gates require at least three. */
  const strongEvidence = strongFamilyCount;

  return {
    apiVersion: VERANTH_API_VERSION,
    accountId: account.id,
    trustScore: round1(trustScore),
    riskScore: round1(100 - trustScore),
    automationRisk: round1(automationRisk),
    effectiveAutomation: round1(effectiveAutomation),
    coordinationRisk: round1(coordinationRisk),
    identityAssurance: round1(identityAssurance),
    abuseRisk: round1(abuseRisk),
    takeoverRisk: round1(takeoverRisk),
    scopeViolationRisk: round1(scopeViolationRisk),
    signalConflict: round1(conflict * 100),
    cumulativeEvidence: round1(cumulativeEvidence),
    clusterRisk: round1(clusterRisk),
    beneficiaryConcentration: round1(beneficiaryConcentration * 100),
    templateFamily: round1(templateFamily * 100),
    lifecycleSync: round1(lifecycleSync * 100),
    behaviorChange: round1(behaviorChange * 100),
    goalCoordination: round1(goalCoordination * 100),
    longWindowCoordination: round1(longWindow * 100),
    behaviorEntropy: round1(entropy * 100),
    contentSimilarity: round1(contentSim * 100),
    sharedHashClusterSize: hashSize,
    accountAgeDays: ageDays,
    clusterSize,
    benignShared, aiAssistedContext, sparseBenign,
    residentShared, sparseClean, jointCoordination,
    takeoverRecovery, takeoverSuspect, clusterPeerEvidence,
    agentScopeAnomaly,
    joinOnlyEvidence, harmEvidence,
    uncertaintyProfile: completeness < 0.62 && conflict >= 0.50 && network >= 0.42 && cadence >= 0.50,
    riskBand: en
      ? ((100 - trustScore) < 20 ? 'low' : ((100 - trustScore) < 35 ? 'medium-low' : ((100 - trustScore) < 50 ? 'high' : 'very-high')))
      : ((100 - trustScore) < 20 ? '低' : ((100 - trustScore) < 35 ? '中低' : ((100 - trustScore) < 50 ? '高' : '極高'))),
    reviewPriority: round1(clamp((100 - trustScore) * 0.55 + coordinationRisk * 0.22
      + Math.max(takeoverRisk, scopeViolationRisk) * 0.15 + abuseRisk * 0.08, 0, 100)
      * (0.45 + 0.55 * clamp(confidence / 100, 0, 1))),
    agentAuthorization: authStatus,
    dataCompleteness: Math.round(completeness * 1000) / 1000,
    confidence: round1(confidence),
    strongEvidence,
    reasons
  };
}

/* ============================================================
   3. Graph Engine — 邊、候選群集、群集證據
   ============================================================ */
const EDGE_TYPES = Object.freeze([
  Object.freeze({ key: 'hashGroup', weight: 0.9, evidence: '共用裝置/IP 雜湊', evidenceEn: 'shared device/IP hash' }),
  Object.freeze({ key: 'syncGroup', weight: 0.8, evidence: '同步活動', evidenceEn: 'synchronized activity' }),
  Object.freeze({ key: 'contentGroup', weight: 0.7, evidence: '內容相似', evidenceEn: 'similar content' }),
  Object.freeze({ key: 'goalGroup', weight: 0.45, evidence: '共同目標/任務窗口', evidenceEn: 'shared goal/task window' }),
  Object.freeze({ key: 'longWindowGroup', weight: 0.5, evidence: '長時間一起行動', evidenceEn: 'long-window coordinated activity' })
]);

function buildGraph(accounts, locale){
  const en = resolveLocale(locale) === 'en';
  if (!Array.isArray(accounts)) throw new TypeError('buildGraph requires an accounts array');
  if (accounts.length > MAX_BATCH_ACCOUNTS) {
    throw new RangeError(
      `VERANTH batch too large: ${accounts.length} accounts exceeds the ` +
      `${MAX_BATCH_ACCOUNTS}-account limit per assessBatch call. Split the ` +
      'input into chunks (ideally by community or time window) and assess ' +
      'each chunk separately; cluster detection only sees within a chunk.');
  }
  // Snapshot each account once (id, group ids, signals): getter-backed
  // accounts must not change identity/groups between graph and scoring,
  // and NFC-equivalent ids are the same identity for duplicate purposes.
  const snapped = accounts.map(a => {
    if (!a || typeof a !== 'object' || Array.isArray(a) ||
        typeof a.id !== 'string' || a.id.length === 0) {
      throw new TypeError('every account requires a non-empty string id');
    }
    const snap = { id: a.id, signals: snapshotSignals(a.signals), agent: a.agent,
      requestedScope: a.requestedScope,
      declaredType: a.declaredType === 'agent' ? 'agent'
        : (a.declaredType === 'human' ? 'human' : 'unknown') };
    for (const t of EDGE_TYPES) {
      const g = a[t.key];
      snap[t.key] = typeof g === 'string' && g.length > 0 ? normalizeNfc(g) : null;
    }
    return snap;
  });
  accounts = snapped;
  const byId = new Map();
  const seenNfc = new Set();
  for (const a of accounts) {
    const key = normalizeNfc(a.id);
    if (seenNfc.has(key)) throw new Error(`duplicate account id "${displayText(a.id, 128)}"`);
    seenNfc.add(key);
    byId.set(a.id, a);
  }
  const sig = (a, field, d) => {
    const v = a.signals ? a.signals[field] : null;
    if (typeof v !== 'number' || !isFinite(v)) return d;
    // Unit signals are clamped: goalCoordinationScore:999 must not push
    // cluster averages/risk out of range (or negative to whitewash).
    return UNIT_SIGNAL_SET.has(field) ? clamp(v, 0, 1) : Math.max(0, v);
  };
  const edgeMap = new Map();
  const addEdge = (a, b, weight, evidence) => {
    if (a === b) return;
    // Length-prefixed pair key: collision-free for ids containing
    // separators, cheaper than JSON.stringify on this hot path.
    const key = a < b ? a.length + ':' + a + b : b.length + ':' + b + a;
    const existing = edgeMap.get(key);
    if (existing){
      /* 多種弱證據疊加而非只取最大值：共同目標+長窗+模板可形成可審核群集。 */
      existing.weight = clamp(1 - (1 - existing.weight) * (1 - weight), 0, 0.98);
      if (!existing.evidence.includes(evidence)) existing.evidence.push(evidence);
    } else {
      edgeMap.set(key, { source: a, target: b, weight, evidence: [evidence] });
    }
  };
  /* H4: per-group aggregates are precomputed in ONE pass, so peer stats
     are O(1) per account instead of scanning every peer (was O(n^2) when
     a whole raid shared one group). Peer averages are now taken over the
     relevant group (goal peers for goal evidence, content peers for
     template evidence, ...), which also stops a shared hash exit alone
     from importing a farm's goal evidence onto dorm-mates. */
  const groupStats = new Map(); // typeKey -> Map(groupId -> stats)
  for (const type of EDGE_TYPES){
    const groups = new Map();
    for (const acct of accounts){
      const g = acct[type.key];
      if (!g || typeof g !== 'string') continue;
      let st = groups.get(g);
      if (!st){
        st = { ids: [], count: 0, sumGoal: 0, sumLong: 0, sumContent: 0, sumSync: 0 };
        groups.set(g, st);
      }
      st.ids.push(acct.id);
      st.count += 1;
      st.sumGoal += sig(acct, 'goalCoordinationScore', 0);
      st.sumLong += sig(acct, 'longWindowCoordination', 0);
      st.sumContent += sig(acct, 'contentSimilarity', 0);
      st.sumSync += sig(acct, 'syncScore', 0);
    }
    groupStats.set(type.key, groups);
    for (const st of groups.values()){
      const ids = st.ids;
      if (ids.length < 2) continue;
      const evidence = en ? type.evidenceEn : type.evidence;
      for (let i = 1; i < ids.length; i++) addEdge(ids[i - 1], ids[i], type.weight, evidence);
      for (let i = 2; i < ids.length; i++) addEdge(ids[0], ids[i], type.weight, evidence);
    }
  }
  const edges = Array.from(edgeMap.values());

  const parent = new Map(accounts.map(a => [a.id, a.id]));
  const find = x => { while (parent.get(x) !== x){ parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  for (const e of edges){
    if (e.weight < 0.55) continue;
    const ra = find(e.source), rb = find(e.target);
    if (ra !== rb) parent.set(ra, rb);
  }
  const components = new Map();
  for (const acct of accounts){
    const root = find(acct.id);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(acct.id);
  }

  const identityProxy = a => {
    const verif = a.signals && Object.prototype.hasOwnProperty.call(VERIFICATION_SCORE, a.signals.verificationLevel) ? VERIFICATION_SCORE[a.signals.verificationLevel] : 0;
    const age = clamp(Math.log10(Math.max(0, sig(a, 'accountAgeDays', 0)) + 1) / 3, 0, 1);
    return 100 * (0.55 * verif + 0.45 * age);
  };
  const maxGroupShare = (members, key) => {
    const counts = new Map();
    let max = 0;
    for (const a of members){
      if (typeof a[key] !== 'string' || !a[key]) continue;
      const c = (counts.get(a[key]) || 0) + 1;
      counts.set(a[key], c);
      if (c > max) max = c;
    }
    return members.length ? max / members.length : 0;
  };

  /* 同儕證據：即使帳號不在大群集，也能從共同目標/長窗/內容群組取得累積訊號。
     全部由預計算群組統計 O(1) 取得（排除自己）。 */
  const statFor = (acct, key) => {
    const g = acct[key];
    return g && typeof g === 'string' ? (groupStats.get(key).get(g) ?? null) : null;
  };
  const peerAvg = (st, sumField, selfValue) =>
    st && st.count > 1 ? (st[sumField] - selfValue) / (st.count - 1) : 0;
  const peerByAccount = new Map();
  for (const acct of accounts){
    const goalSt = statFor(acct, 'goalGroup');
    const longSt = statFor(acct, 'longWindowGroup');
    const contentSt = statFor(acct, 'contentGroup');
    const syncSt = statFor(acct, 'syncGroup');
    const hashSt = statFor(acct, 'hashGroup');
    const goalPeers = goalSt ? goalSt.count : 0;
    const contentPeers = contentSt ? contentSt.count : 0;
    const syncPeers = syncSt ? syncSt.count : 0;
    const avgGoalPeers = peerAvg(goalSt, 'sumGoal', sig(acct, 'goalCoordinationScore', 0));
    peerByAccount.set(acct.id, {
      peerCount: Math.max(0,
        (goalSt?.count ?? 1) - 1, (longSt?.count ?? 1) - 1,
        (contentSt?.count ?? 1) - 1, (syncSt?.count ?? 1) - 1,
        (hashSt?.count ?? 1) - 1),
      avgGoal: goalSt ? avgGoalPeers
        : peerAvg(longSt, 'sumGoal', sig(acct, 'goalCoordinationScore', 0)),
      avgLongWindow: longSt
        ? peerAvg(longSt, 'sumLong', sig(acct, 'longWindowCoordination', 0))
        : peerAvg(goalSt, 'sumLong', sig(acct, 'longWindowCoordination', 0)),
      beneficiaryConcentration: goalPeers >= 4
        ? clamp(0.42 + 0.58 * clamp((goalPeers - 4) / 10, 0, 1), 0, 1)
          * clamp(0.55 + 0.45 * avgGoalPeers, 0, 1)
        : 0,
      templateFamily: contentPeers >= 4
        ? clamp(0.40 + 0.60 * clamp((contentPeers - 4) / 10, 0, 1), 0, 1)
          * clamp(0.55 + 0.45 * peerAvg(contentSt, 'sumContent', sig(acct, 'contentSimilarity', 0)), 0, 1)
        : 0,
      lifecycleSync: syncPeers >= 4
        ? clamp(0.40 + 0.60 * clamp((syncPeers - 4) / 10, 0, 1), 0, 1)
          * clamp(0.55 + 0.45 * peerAvg(syncSt, 'sumSync', sig(acct, 'syncScore', 0)), 0, 1)
        : 0
    });
  }

  /* Cluster edge evidence aggregated in a single pass over edges
     (was: every cluster scanning every edge). */
  const clusterAgg = new Map();
  for (const e of edges){
    const root = find(e.source);
    if (root !== find(e.target)) continue;
    let agg = clusterAgg.get(root);
    if (!agg){
      agg = { evidenceSet: new Set(), weightSum: 0, internalEdges: 0, multiEvidenceEdges: 0 };
      clusterAgg.set(root, agg);
    }
    e.evidence.forEach(ev => agg.evidenceSet.add(ev));
    agg.weightSum += e.weight;
    agg.internalEdges += 1;
    if (e.evidence.length >= 2) agg.multiEvidenceEdges += 1;
  }

  const clusters = [];
  const clusterByAccount = new Map();
  // Cluster ids are a hash of the SORTED member ids: the same cluster
  // gets the same id regardless of input order or which other
  // clusters are present (sequential ids renumbered on reorder, so
  // feedback recorded against cluster-1 pointed at a different group
  // after a reshuffle). Four FNV-1a lanes with distinct seeds give a
  // 128-bit id without a crypto dependency (dashboard parity).
  const clusterIdFor = sortedIds => {
    const lanes = [0x811c9dc5, 0x01000193, 0x9e3779b1, 0x85ebca6b];
    const joined = sortedIds.map(id => id.length + ':' + id).join('\0');
    for (let lane = 0; lane < 4; lane++){
      let h = lanes[lane] >>> 0;
      for (let i = 0; i < joined.length; i++){
        h ^= joined.charCodeAt(i) + lane;
        h = Math.imul(h, 0x01000193) >>> 0;
        h ^= h >>> 13;
      }
      lanes[lane] = h >>> 0;
    }
    return 'cluster-' + lanes.map(h => h.toString(16).padStart(8, '0')).join('');
  };
  for (const [root, memberIds] of components){
    if (memberIds.length < 3) continue;
    memberIds.sort();
    const members = memberIds.map(id => byId.get(id)).filter(Boolean);
    const agg = clusterAgg.get(root)
      ?? { evidenceSet: new Set(), weightSum: 0, internalEdges: 0, multiEvidenceEdges: 0 };
    const { evidenceSet, weightSum, internalEdges, multiEvidenceEdges } = agg;
    const avgWeight = internalEdges ? weightSum / internalEdges : 0;
    const evidenceScore = clamp(
      0.50 * avgWeight
      + 0.28 * clamp(evidenceSet.size / 5, 0, 1)
      + 0.22 * (internalEdges ? multiEvidenceEdges / internalEdges : 0), 0, 1);
    // Single pass over members for every cluster aggregate (was eight
    // avg() reduces plus two filters, each re-reading every signal).
    // Summation order per field is unchanged, so results are identical.
    let sumGoal = 0, sumLong = 0, sumContent = 0, sumSync = 0;
    let sumNetwork = 0, sumEntropy = 0, sumIdentity = 0;
    let benignCount = 0, suspiciousCount = 0;
    for (const a of members) {
      const goal = sig(a, 'goalCoordinationScore', 0);
      const long = sig(a, 'longWindowCoordination', 0);
      const content = sig(a, 'contentSimilarity', 0);
      const entropy = sig(a, 'behaviorEntropy', 0.5);
      const identity = identityProxy(a);
      sumGoal += goal; sumLong += long; sumContent += content;
      sumSync += sig(a, 'syncScore', 0);
      sumNetwork += sig(a, 'networkClustering', 0);
      sumEntropy += entropy; sumIdentity += identity;
      if (identity >= 42 && sig(a, 'behaviorEntropy', 0) >= 0.52
          && goal < 0.48 && long < 0.52
          && sig(a, 'reportsUpheld', 0) === 0) benignCount += 1;
      if (goal >= 0.55 || long >= 0.60 || content >= 0.68
          || sig(a, 'scopeViolationScore', 0) >= 0.55) suspiciousCount += 1;
    }
    const nMembers = Math.max(1, members.length);
    const avgGoal = sumGoal / nMembers;
    const avgLong = sumLong / nMembers;
    const avgContent = sumContent / nMembers;
    const avgSync = sumSync / nMembers;
    const avgNetwork = sumNetwork / nMembers;
    const avgEntropy = sumEntropy / nMembers;
    const avgIdentity = sumIdentity / nMembers;
    const beneficiaryShare = maxGroupShare(members, 'goalGroup');
    const templateShare = maxGroupShare(members, 'contentGroup');
    const lifecycleShare = maxGroupShare(members, 'syncGroup');
    const benignShare = benignCount / nMembers;
    const suspiciousShare = suspiciousCount / nMembers;
    /* Cluster risk, family-deduped (written by Muse): group shares
       (beneficiary/template/lifecycle) re-express the same group
       membership behind the member averages, and suspiciousShare
       re-counts goal/long/content thresholds, so share weights are
       discounted (0.07/0.05/0.04 -> 0.04/0.03/0.02), suspiciousShare
       is dropped, and the freed weight goes to cross-family
       corroboration across the primary member averages
       (goal/long-window/content/network). evidenceScore already
       rewards multiple edge types, i.e. multiple families linking
       the cluster. */
    const clusterRisk = clamp(100 * (
      0.20 * evidenceScore + 0.17 * avgGoal + 0.16 * avgLong
      + 0.11 * avgContent + 0.09 * avgSync + 0.08 * avgNetwork
      + 0.04 * beneficiaryShare + 0.03 * templateShare
      + 0.02 * lifecycleShare
      + 0.10 * familyCorroboration([avgGoal, avgLong, avgContent, avgNetwork]))
      - benignShare * 18 - clamp(avgIdentity - 55, 0, 45) * 0.08, 0, 100);
    const cluster = {
      id: clusterIdFor(memberIds), memberIds: memberIds.slice(),
      size: memberIds.length, evidence: Array.from(evidenceSet).sort(),
      evidenceScore: round1(evidenceScore * 100) / 100,
      clusterRisk: round1(clusterRisk),
      benignShare: round1(benignShare * 100) / 100,
      suspiciousShare: round1(suspiciousShare * 100) / 100,
      beneficiaryShare: round1(beneficiaryShare * 100) / 100,
      templateShare: round1(templateShare * 100) / 100,
      lifecycleShare: round1(lifecycleShare * 100) / 100,
      avgGoal: round1(avgGoal * 100) / 100,
      avgLongWindow: round1(avgLong * 100) / 100
    };
    clusters.push(cluster);
    for (const id of memberIds) clusterByAccount.set(id, cluster);
  }
  clusters.sort((a, b) => a.id < b.id ? -1 : (a.id > b.id ? 1 : 0));
  return { edges, clusters, clusterByAccount, peerByAccount, accounts };
}

/* ============================================================
   4. Policy Engine — 門檻與處置，保守優先
   ============================================================ */
const DEFAULT_THRESHOLDS = Object.freeze({
  blockCoordination: 70, blockAutomation: 65,
  reviewTrust: 42, challengeTrust: 62, minBlockConfidence: 60,
  reviewCoordination: 68
});
const POLICY_PRESETS = Object.freeze({
  conservative: Object.freeze({
    name: '保守（少誤傷）', desc: '審核人力有限、真人體驗優先；漏判較多',
    thresholds: Object.freeze({ blockCoordination: 74, blockAutomation: 70, reviewTrust: 38,
      challengeTrust: 58, minBlockConfidence: 66, reviewCoordination: 72 })
  }),
  balanced: Object.freeze({
    name: '平衡（預設）', desc: '一群一起審 + 高危害優先；兼顧抓到比例與人力',
    thresholds: Object.freeze(Object.assign({}, DEFAULT_THRESHOLDS))
  }),
  highRecall: Object.freeze({
    name: '抓更多（多審核）', desc: '攻擊期間使用；抓更多，但挑戰與審核負擔上升',
    thresholds: Object.freeze({ blockCoordination: 66, blockAutomation: 60, reviewTrust: 48,
      challengeTrust: 68, minBlockConfidence: 55, reviewCoordination: 58 })
  })
});
const ACTION_LABEL = Object.freeze({ allow: '放行', challenge: '先多驗證（不封鎖）', review: '管理員親自看', block: '阻擋建議' });
const ACTION_LABEL_EN = Object.freeze({ allow: 'allow', challenge: 'challenge first (do not block)', review: 'human review', block: 'block recommendation' });

function recommendAction(assessment, thresholds){
  const t = { ...DEFAULT_THRESHOLDS };
  if (thresholds && typeof thresholds === 'object') {
    for (const k of Object.keys(DEFAULT_THRESHOLDS)) {
      const v = thresholds[k];
      if (typeof v === 'number' && Number.isFinite(v)) t[k] = clamp(v, 0, 100);
    }
  }
  const a = assessment || {};
  // Non-finite core scores are a data failure, not innocence: soft-route
  // to challenge (never allow, never block on broken numbers).
  if (![a.trustScore, a.coordinationRisk, a.effectiveAutomation, a.confidence]
      .every(v => typeof v === 'number' && Number.isFinite(v))) {
    return 'challenge';
  }
  const verifiedAgent = a.agentAuthorization === 'verified';
  const cumulative = a.cumulativeEvidence || 0;
  const clusterRisk = a.clusterRisk || 0;

  const highConflict = a.signalConflict >= 65;
  const coordinatedBlock =
    a.coordinationRisk >= t.blockCoordination &&
    a.effectiveAutomation >= t.blockAutomation &&
    a.confidence >= t.minBlockConfidence &&
    a.strongEvidence >= 3 &&
    a.trustScore < 40 && !highConflict;
  const abusiveSpamBlock =
    a.effectiveAutomation >= 88 && a.abuseRisk >= 70 &&
    a.confidence >= Math.max(t.minBlockConfidence, 65) &&
    a.strongEvidence >= 3 && a.trustScore < 35 && !highConflict;
  const scopeAbuseBlock =
    a.scopeViolationRisk >= 82 && a.abuseRisk >= 70 &&
    a.confidence >= Math.max(t.minBlockConfidence, 70) &&
    a.strongEvidence >= 3 && a.trustScore < 35 && !highConflict;
  if (coordinatedBlock || abusiveSpamBlock || scopeAbuseBlock) {
    // Audit #4: join-time traits alone never block. A legitimate
    // class/orientation/fan crowd joining at once is indistinguishable
    // from a raid on join traits; block needs measured harm evidence
    // (upheld reports / scope violation / abuse) or fuller beyond-join
    // signals. Cap at review so a human still sees the whole cluster
    // immediately — this does not slow raid response, it only refuses
    // to call join traits proof of harm.
    if (a.joinOnlyEvidence && !a.harmEvidence) return 'review';
    return 'block';
  }

  // H2: a credential used outside its authorized scope is never allowed,
  // even if the caller forgot to raise scopeViolationScore. Challenge by
  // default; review when the violation itself looks severe. Never block
  // on scope alone.
  if (a.agentAuthorization === 'out-of-scope') {
    return a.scopeViolationRisk >= 62 ? 'review' : 'challenge';
  }
  /* 授權 Agent 低越界 + 行為異常不得放行：越界分數未達既有挑戰門檻
     （42），但突變/衝突同時出現時先挑戰；越界嚴重者送審核。
     範圍內且行為乾淨的授權 Agent 不受影響，仍走下方快速放行。 */
  if (verifiedAgent && a.agentScopeAnomaly) {
    return a.scopeViolationRisk >= 62 ? 'review' : 'challenge';
  }
  /* 疑似被盜老帳號進復原流程：身分已建立 + 行為突變 → 人工審核
     （帳號復原/重新驗證），不以軟挑戰代替；永不因此直接阻擋。 */
  if (a.takeoverRecovery) return 'review';
  /* 共同目標與長窗協同雙雙極高（>=85）本身即強協同證據：不得被其他
     乾淨訊號稀釋到放行。軟處置挑戰，永不因此阻擋；授權 Agent 不受影響。 */
  if (!verifiedAgent && (a.goalCoordination || 0) >= 85
      && (a.longWindowCoordination || 0) >= 85) return 'challenge';
  /* 授權明確、範圍內、無協同/濫用/突變：放行。越界不放行。 */
  if (verifiedAgent && a.scopeViolationRisk < 35 && a.takeoverRisk < 50
      && a.coordinationRisk < 50 && a.abuseRisk < 30) return 'allow';
  /* 資料稀疏但五軸皆無風險證據的新用戶：放行並持續觀察（shadow
     記錄照常）。全空訊號完整度為 0，不符合 sparseClean，仍挑戰。 */
  if (a.sparseClean) return 'allow';
  /* 共用出口常駐真人：不因群集/衝突雜訊挑戰。mimicry 防護在
     residentShared 定義內（共同目標/受益者/群集風險/聯合證據）。 */
  if (a.residentShared) return 'allow';
  // M5: severely insufficient data is challenged, not waved through as a
  // good account and not blocked either (low confidence never blocks).
  const completeness = typeof a.dataCompleteness === 'number' ? a.dataCompleteness : 1;
  if (!verifiedAgent && completeness < 0.25) {
    return (a.scopeViolationRisk >= 62 || a.takeoverRisk >= 82
      || a.trustScore < t.reviewTrust) ? 'review' : 'challenge';
  }

  /* v0.3 自動清除：共用網路、AI 輔助、資料稀疏但無協同/濫用證據者，
     不佔人工審核名額；理由已寫入 assessment，可申訴也可稽核。 */
  if (!verifiedAgent && a.uncertaintyProfile && a.trustScore < 76
      && a.scopeViolationRisk < 62 && a.takeoverRisk < 78) return 'challenge';
  const autoClearContext = a.benignShared || a.aiAssistedContext || a.sparseBenign;
  /* 大群集稀疏帳號（audit round 4）：sparseClean 已排除 ≥20 群集，
     autoClear 的 sparseBenign 路徑也要堵，否則整批稀疏農場仍放行。
     常駐真人（residentShared）與共用網路自動清除（benignShared，
     身分已建立）不受影響。 */
  const largeClusterSparse = !verifiedAgent
    && ((a.clusterSize || 0) >= 20 || (a.sharedHashClusterSize || 0) >= 20)
    && completeness < 0.62 && !a.residentShared && !a.benignShared;
  if (autoClearContext && !largeClusterSparse && !a.jointCoordination && !a.clusterPeerEvidence && !a.takeoverSuspect && completeness >= 0.35 && a.trustScore >= 60 && a.coordinationRisk < 56
      && cumulative < 54 && a.abuseRisk < 12 && a.takeoverRisk < 52
      && (a.signalConflict < 58 || a.trustScore >= 68) && a.scopeViolationRisk < 38
      && !(a.sparseBenign && !a.benignShared && !a.aiAssistedContext && (a.signalConflict >= 70 || a.identityAssurance >= 45))) return 'allow';

  /* 模稜兩可/高衝突低信心：永遠軟路由，不因分數好看就放行，也不硬封。 */
  if (!verifiedAgent && a.confidence < 38 && a.signalConflict >= 62
      && (a.trustScore < 72 || a.signalConflict >= 72) && a.scopeViolationRisk < 62 && a.takeoverRisk < 78) return 'challenge';

  /* 人工審核只給高預期危害：越界、被盜、高濫用、強群集或極低信任。
     中等協同先挑戰並進批次群集佇列，不逐帳號消耗審核人力。 */
  if (a.scopeViolationRisk >= 62) return 'review';
  if (a.takeoverRisk >= 82) return 'review';
  if (a.trustScore < t.reviewTrust) return 'review';
  if (a.coordinationRisk >= t.reviewCoordination && cumulative >= 52) return 'review';
  if (clusterRisk >= 74 && cumulative >= 70 && a.coordinationRisk >= 58) return 'review';
  if (a.abuseRisk >= 80 && a.effectiveAutomation >= 72) return 'review';
  if (a.effectiveAutomation >= 82 && !verifiedAgent
      && (a.identityAssurance < 42 || a.abuseRisk >= 42 || a.coordinationRisk >= 48)) return 'review';

  if (a.takeoverRisk >= 56) return 'challenge';
  if (a.scopeViolationRisk >= 42) return 'challenge';
  /* 中度突變 + 佐證異常（takeoverSuspect）：軟挑戰重新驗證身分，
     不直接放行、永不因此審核/阻擋。群集同儕證據
     （clusterPeerEvidence）：多數成員本身可疑的大群集 + 本人中等
     協同證據，整批軟挑戰；混合宿舍群集不觸發（定義內已排除）。
     兩者都排在人工審核規則之後：本來就該審核的帳號不因這兩條
     被降級成挑戰；放行路徑（resident/autoClear）已在定義與
     autoClear 條件中排除這兩種證據。 */
  if (a.takeoverSuspect) return 'challenge';
  if (a.clusterPeerEvidence) return 'challenge';
  /* Thresholds recalibrated to the family-deduped scales (written
     by Muse): cumulativeEvidence and clusterRisk no longer stack
     re-expressions of the same observation, so both run several
     points lower for the same underlying evidence — most visibly
     for slow/human farms whose beneficiary/template/lifecycle
     values are derived, not measured. Keeping the old cut-offs
     silently converted that dedupe into missed slow farms.
     Resident/benign shared-network accounts return allow above,
     before these paths, so mixed-cluster dorm residents are not
     re-flagged by the lower cut-offs. Soft route only: challenge,
     never block. */
  if (a.coordinationRisk >= 45 && cumulative >= 45) return 'challenge';
  if (clusterRisk >= 49 && cumulative >= 36 && a.coordinationRisk >= 38
      && (a.beneficiaryConcentration || 0) >= 58) return 'challenge';
  if (clusterRisk >= 60 && cumulative >= 38 && a.coordinationRisk >= 42) return 'challenge';
  if (a.trustScore < t.challengeTrust) return 'challenge';
  if (a.confidence < 35 && a.trustScore < 70) return 'challenge';
  /* 聯合協同證據：大群集五訊號同時中等等級（知規則稀釋型態），
     即使信任分數好看也先挑戰；軟處置，永不因此阻擋。 */
  if (a.jointCoordination) return 'challenge';
  /* 大群集稀疏帳號最後防線：不因單看乾淨就放行（見上方定義）。 */
  if (largeClusterSparse) return 'challenge';
  return 'allow';
}

function assessAll(accounts, thresholds, locale){
  const resolvedLocale = resolveLocale(locale);
  const graph = buildGraph(accounts, resolvedLocale); // enforces array shape + batch cap
  const results = new Map();
  /* Credential-reuse guard (audit round 4): one branded credential
     protects only one account per batch. Group accounts by
     credentialId (validateAccount re-brands a fresh object per
     account, so object identity alone would miss reuse through
     the SDK client); synthetic dashboard brands without a
     credentialId group by object identity. Owner = the account
     whose id equals brand.agentId when present (the common
     integration), else the first account using the credential —
     account.id is NOT required to equal agentId, so integrators
     with different id namespaces keep working for one account. */
  const credentialUsers = new Map(); // key -> [{id, agentId}]
  for (const account of graph.accounts){
    const brand = __getAgentAuthorizationBrand(account.agent);
    if (!brand || brand.status !== 'verified') continue;
    const key = brand.credentialId
      ? 'cred:' + brand.credentialId : account.agent;
    if (!credentialUsers.has(key)) credentialUsers.set(key, []);
    credentialUsers.get(key).push({ id: account.id, agentId: brand.agentId });
  }
  const sharedCredentialAccounts = new Set();
  for (const users of credentialUsers.values()){
    if (users.length < 2) continue;
    const owner = users.find(u => u.id === u.agentId) ?? users[0];
    for (const u of users) {
      if (u.id !== owner.id) sharedCredentialAccounts.add(u.id);
    }
  }
  // Score the exact snapshots the graph saw (getter-backed caller
  // objects cannot change identity/signals between the two phases).
  for (const account of graph.accounts){
    const cluster = graph.clusterByAccount.get(account.id);
    const clusterInfo = Object.assign({}, cluster || {}, {
      peer: graph.peerByAccount.get(account.id),
      agentCredentialShared: sharedCredentialAccounts.has(account.id)
    });
    const scored = scoreAccount(account, clusterInfo, resolvedLocale);
    scored.clusterId = cluster ? cluster.id : null;
    scored.recommendedAction = recommendAction(scored, thresholds);
    // SDK guards live here (not only in src/index.js decorate) so the
    // dashboard, the benchmark and the SDK client give the same action
    // for the same account. applySdkGuards is idempotent, so the SDK
    // layer re-applying it changes nothing.
    results.set(account.id, applySdkGuards(scored, account, resolvedLocale));
  }
  return { graph, assessments: results };
}

/* ============================================================
   5. Safe-batch / fallback / explain helpers (audit M16)
   ============================================================
   These live in the engine so the dashboard and tests share the
   exact safe-batch / fallback / explain semantics. The SDK layer
   (src/index.js) has its own client-facing versions with chunking
   and review queues; the fallback assessment shape is kept
   field-for-field identical between the two (audit round 4). */

function safeAccountId(id){
  if (typeof id === 'string' && id.length > 0) {
    return id.slice(0, 128).replace(UNSAFE_TEXT_RE, ' ');
  }
  if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  return 'unknown';
}

/** Fallback assessment on failure. Validation errors NEVER fail open
 *  (an attacker must not bypass checks by sending malformed input);
 *  they route to human review. Other internal errors follow failMode.
 *  Failure never blocks. accountId is always a string. */
function fallbackAssessment(accountId, error, config = {}){
  const en = resolveLocale(config.locale) === 'en';
  const mode = config.mode === 'enforce' ? 'enforce' : 'shadow';
  const policy = typeof config.policy === 'string' ? config.policy : 'balanced';
  const failMode = config.failMode === 'closed' ? 'closed' : 'open';
  let errName; let errMessage; let errErrors; let errCode;
  try {
    errName = error?.name; errMessage = error?.message;
    errErrors = error?.errors; errCode = error?.code;
  } catch { /* hostile error object: fall through with defaults */ }
  const isValidation = errName === 'VeranthValidationError' || Array.isArray(errErrors);
  const recommendedAction = (isValidation || failMode === 'closed') ? 'review' : 'allow';
  // Field-for-field the same shape as the SDK fallback in
  // src/index.js and schemas/assessment.schema.json (audit round 4:
  // this dual-track fallback used to omit a dozen required fields,
  // report dataCompleteness 0 instead of null, and echo unbounded
  // error items without stable codes).
  const clean = (v, max) => String(v ?? '').slice(0, max).replace(UNSAFE_TEXT_RE, ' ');
  let errors = null;
  if (Array.isArray(errErrors)) {
    try {
      errors = errErrors.slice(0, 50).map(e => ({
        path: clean(e?.path, 256),
        message: clean(e?.message, 500),
        code: typeof e?.code === 'string' ? e.code : 'invalid_value'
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
      name: typeof errName === 'string' ? clean(errName, 128) : 'Error',
      message: typeof errMessage === 'string' ? clean(errMessage, 500) : 'assessment failed',
      errors
    },
    reasons: [{
      code: 'assessment-failed', direction: 'neutral', strength: 1,
      text: isValidation
        ? (en ? 'Input validation failed: route to human review; malformed input is neither allowed outright nor auto-blocked.'
              : '輸入驗證失敗：送人工審核，不因資料格式錯誤直接放行，也不自動阻擋。')
        : (failMode === 'closed'
          ? (en ? 'Assessment failed: route to human review; do not auto-block.'
                : '評估失敗：送人工審核，不自動阻擋。')
          : (en ? 'Assessment failed: allow for now and record the error; do not punish the user for a system failure.'
                : '評估失敗：先放行並記錄錯誤，不因系統故障懲罰用戶。'))
    }]
  };
}

/** SDK policy guards shared with src/index.js decorate(): keep the
 *  shared-network autoclear note honest, and never auto-allow an
 *  unverified/expired/revoked agent doing automated actions. */
function applySdkGuards(assessment, account, locale){
  const en = resolveLocale(locale) === 'en';
  let recommendedAction = assessment.recommendedAction;
  let reasons = assessment.reasons;
  let hashSize = 1;
  try { hashSize = account?.signals?.sharedHashClusterSize ?? 1; } catch { hashSize = 1; }
  if (!(typeof hashSize === 'number' && hashSize >= 4)) {
    reasons = reasons.filter(r => r.code !== 'shared-network-autoclear');
  }
  if (recommendedAction === 'allow' &&
      ['declared', 'expired', 'revoked', 'out-of-scope'].includes(assessment.agentAuthorization) &&
      assessment.automationRisk >= 55) {
    recommendedAction = 'challenge';
    reasons = [...reasons, {
      code: 'agent-unverified-action', direction: 'neutral', strength: 0.7,
      text: en ? 'AI agent authorization is unproven or no longer valid, yet it is acting automatically; extra-verify first, do not block outright.'
               : 'AI 代理授權未證明／已失效卻在自動做事，先多驗證，不直接阻擋。'
    }];
  }
  return { ...assessment, reasons, recommendedAction };
}

/** Batch assessment where one bad input does not sink the whole batch
 *  (raid-time robustness, M16). Valid accounts are still assessed
 *  together so cluster evidence is preserved; invalid / duplicate
 *  inputs get a review fallback in-place and an entry in `errors`.
 *  options: { thresholds, validateAccount, mode, policy, failMode, locale }
 *  validateAccount is injected by the SDK layer to avoid an import
 *  cycle; without it, inputs are assumed already validated.
 *  MEMORY: the whole input list, every assessment (with reasons)
 *  and the cluster graph are retained until return; this core caps
 *  at MAX_BATCH_ACCOUNTS (10000). The SDK assessBatchSafe accepts
 *  up to 100000 by chunking assessment, but still retains all
 *  inputs + assessments + clusters in memory — see its JSDoc. */
function assessBatchSafeCore(inputs, options = {}){
  if (!Array.isArray(inputs)) {
    throw new TypeError('assessBatchSafe requires an accounts array');
  }
  // Cheap guard first: a hostile/huge batch is rejected on length
  // alone, before any per-account work. A Proxy whose length getter
  // throws is a safe failure (one review fallback), never a throw
  // out of the Safe variant and never a fail-open allow.
  let inputLength;
  try { inputLength = inputs.length; } catch {
    const err = { name: 'VeranthValidationError',
      message: 'input could not be read',
      errors: [{ path: 'accounts', message: 'input could not be read (getter/proxy threw)' }] };
    const fallback = fallbackAssessment('unknown', err,
      { mode: 'shadow', policy: 'balanced', failMode: 'closed' });
    return { assessments: [fallback],
      errors: [{ index: null, accountId: 'unknown', errors: err.errors }],
      clusters: [],
      summary: { total: 1, allow: 0, challenge: 0, review: 1, block: 0 } };
  }
  if (inputLength > MAX_BATCH_ACCOUNTS) {
    throw new RangeError(
      `VERANTH batch too large: ${inputLength} accounts exceeds the ` +
      `${MAX_BATCH_ACCOUNTS}-account limit per assessBatch call. Split the ` +
      'input into chunks (ideally by community or time window) and assess ' +
      'each chunk separately; cluster detection only sees within a chunk.');
  }
  let inputList;
  try { inputList = Array.from(inputs); } catch {
    const err = { name: 'VeranthValidationError',
      message: 'input could not be read',
      errors: [{ path: 'accounts', message: 'input could not be read (getter/proxy threw)' }] };
    const fallback = fallbackAssessment('unknown', err,
      { mode: 'shadow', policy: 'balanced', failMode: 'closed' });
    return { assessments: [fallback],
      errors: [{ index: null, accountId: 'unknown', errors: err.errors }],
      clusters: [],
      summary: { total: 1, allow: 0, challenge: 0, review: 1, block: 0 } };
  }
  let mode = 'shadow', policy = 'balanced', failMode = 'closed';
  let validateFn = null, thresholds, rawLocale;
  try {
    mode = options.mode === 'enforce' ? 'enforce' : 'shadow';
    policy = typeof options.policy === 'string' ? options.policy : 'balanced';
    failMode = options.failMode;
    validateFn = typeof options.validateAccount === 'function'
      ? options.validateAccount : null;
    thresholds = options.thresholds;
    rawLocale = options.locale;
  } catch { /* unreadable options: shadow + fail-closed defaults */ }
  // An unsupported locale is a programmer error, not per-item bad
  // input: fail loudly instead of silently shipping one language.
  const locale = resolveLocale(rawLocale);
  const config = { mode, policy, failMode, locale };
  const assessments = new Array(inputList.length);
  const errors = [];
  const valid = []; // { index, account }
  const seen = new Set();
  inputList.forEach((input, index) => {
   try {
    let account = input;
    if (validateFn) {
      const r = validateFn(input);
      if (!r?.ok) {
        const err = {
          name: 'VeranthValidationError',
          message: 'VERANTH validation failed',
          errors: Array.isArray(r?.errors) ? r.errors : []
        };
        assessments[index] = fallbackAssessment(input?.id, err, config);
        errors.push({ index, accountId: safeAccountId(input?.id), errors: err.errors });
        return;
      }
      account = r.value;
    }
    if (!account || typeof account.id !== 'string' || account.id.length === 0) {
      const err = { name: 'VeranthValidationError', message: 'missing account id',
        errors: [{ path: 'id', message: 'required non-empty string' }] };
      assessments[index] = fallbackAssessment(input?.id, err, config);
      errors.push({ index, accountId: safeAccountId(input?.id), errors: err.errors });
      return;
    }
    if (seen.has(normalizeNfc(account.id))) {
      const err = { name: 'VeranthValidationError', message: 'duplicate account id',
        errors: [{ path: 'accounts', message: `duplicate account id "${account.id}"` }] };
      assessments[index] = fallbackAssessment(account.id, err, config);
      errors.push({ index, accountId: account.id, errors: err.errors });
      return;
    }
    seen.add(normalizeNfc(account.id));
    valid.push({ index, account });
   } catch {
    // Hostile getter/proxy input: isolate it as a validation failure
    // (review), never sink the batch and never fail open.
    const err = { name: 'VeranthValidationError',
      message: 'input could not be read',
      errors: [{ path: 'account', message: 'input could not be read (getter/proxy threw)' }] };
    let rawId; try { rawId = input?.id; } catch { rawId = undefined; }
    assessments[index] = fallbackAssessment(rawId, err, config);
    errors.push({ index, accountId: safeAccountId(rawId), errors: err.errors });
   }
  });
  const { graph, assessments: byId } = assessAll(valid.map(v => v.account), thresholds, locale);
  for (const { index, account } of valid) {
    const guarded = applySdkGuards(byId.get(account.id), account, locale);
    assessments[index] = {
      ...guarded, policy, mode,
      effectiveAction: mode === 'shadow' ? 'allow' : guarded.recommendedAction,
      shadow: mode === 'shadow'
    };
  }
  const summary = { total: assessments.length, allow: 0, challenge: 0, review: 0, block: 0 };
  for (const a of assessments) {
    if (Object.prototype.hasOwnProperty.call(summary, a.recommendedAction)) {
      summary[a.recommendedAction] += 1;
    }
  }
  return { assessments, errors, clusters: graph.clusters, summary };
}

/** Defensive explain(): tolerates malformed assessments (missing or
 *  non-array reasons, null reason entries, unknown actions, NaN scores)
 *  instead of crashing or printing misleading lines. Reason text is
 *  flattened to one line so it is safe for audit logs. Callers rendering
 *  into HTML must still use textContent, never innerHTML. */
function explainAssessment(assessment, locale){
  const en = resolveLocale(locale) === 'en';
  if (!assessment || typeof assessment !== 'object' || Array.isArray(assessment)) {
    throw new TypeError('explain requires an assessment object');
  }
  const flat = v => displayText(v, 1000);
  const action = assessment.recommendedAction;
  const lines = [];
  // Labels follow the requested locale; reason text is rendered as
  // stored, so explain an assessment in the locale it was produced
  // with (the SDK client does this automatically).
  lines.push(en
    ? 'Recommended action: ' + (Object.prototype.hasOwnProperty.call(ACTION_LABEL_EN, action) ? ACTION_LABEL_EN[action] : 'unknown result')
      + (assessment.shadow ? ' (shadow mode: recorded only, not enforced)' : '')
    : '建議結果：' + (Object.prototype.hasOwnProperty.call(ACTION_LABEL, action) ? ACTION_LABEL[action] : '未知結果')
      + (assessment.shadow ? '（只建議模式：只記錄，不執行）' : ''));
  const parts = [];
  const part = (label, v) => {
    if (typeof v === 'number' && Number.isFinite(v)) parts.push(label + ' ' + v);
  };
  part(en ? 'trust' : '信任', assessment.trustScore);
  part(en ? 'automation (higher = riskier)' : '像機器人程度（越高越危險）', assessment.automationRisk);
  part(en ? 'coordination risk (higher = riskier)' : '一起行動風險（越高越危險）', assessment.coordinationRisk);
  part(en ? 'identity assurance' : '身分可信程度', assessment.identityAssurance);
  part(en ? 'confidence' : '判斷把握', assessment.confidence);
  if (parts.length > 0) lines.push(parts.join(en ? ' | ' : '｜'));
  const reasons = Array.isArray(assessment.reasons) ? assessment.reasons.slice(0, 50) : [];
  for (const reason of reasons) {
    if (!reason || typeof reason !== 'object' || typeof reason.text !== 'string') continue;
    const mark = en
      ? (reason.direction === 'risk' ? 'risk'
        : (reason.direction === 'trust' ? 'trust' : 'neutral'))
      : (reason.direction === 'risk' ? '風險'
        : (reason.direction === 'trust' ? '信任' : '中性'));
    const code = typeof reason.code === 'string' && reason.code ? flat(reason.code) : 'unknown';
    lines.push('[' + mark + '] ' + flat(reason.text) + ' (' + code + ')');
  }
  return lines;
}

export {
  clamp, round1, VERIFICATION_SCORE, VERIFICATION_LABEL, VERIFICATION_LABEL_EN,
  agentAuthorizationStatus, AGENT_STATUS_LABEL, AGENT_STATUS_LABEL_EN, scoreAccount,
  EDGE_TYPES, buildGraph, DEFAULT_THRESHOLDS, POLICY_PRESETS,
  ACTION_LABEL, ACTION_LABEL_EN, recommendAction, assessAll,
  VERANTH_LOCALES, resolveLocale,
  MAX_BATCH_ACCOUNTS, CORE_SIGNAL_FIELDS, ADVANCED_SIGNAL_FIELDS,
  computeDataCompleteness, fallbackAssessment, assessBatchSafeCore,
  explainAssessment, applySdkGuards, safeAccountId,
  __brandAgentAuthorization, __getAgentAuthorizationBrand,
  __brandVerificationResult, __getVerificationBrand, VERANTH_API_VERSION,
  AGENT_VERIFICATION_TTL_MS, agentAuthorizationDetail,
  __revokeCredential, __isCredentialRevoked,
  evidenceFamilyScore, familyCorroboration
};
