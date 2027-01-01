// VERANTH type definitions (Apache-2.0, written by Muse).
// Mirrors src/index.js and schemas/*.schema.json. Limits below refer to
// VERANTH_LIMITS in src/index.js.
import type { KeyObject } from 'node:crypto';

export type PolicyName = 'conservative' | 'balanced' | 'high-recall';
/** Language of human-readable output (reason text, riskBand, cluster
 *  evidence, explain lines). English by default everywhere in the
 *  SDK; 'zh-TW' is Traditional Chinese. Branch on codes/actions,
 *  never on localized text. (Written by Muse.) */
export type VeranthLocale = 'en' | 'zh-TW';
/** Localized risk band: en low|medium-low|high|very-high, or the
 *  zh-TW equivalents, matching the locale the assessment was
 *  produced with. Null on fallback assessments. */
export type RiskBand =
  | 'low' | 'medium-low' | 'high' | 'very-high'
  | '低' | '中低' | '高' | '極高';
export type ClientMode = 'shadow' | 'enforce';
export type FailMode = 'open' | 'closed';
export type Action = 'allow' | 'challenge' | 'review' | 'block';
export type VerificationLevel = 'none' | 'email' | 'phone' | 'oauth' | 'community';
export type Platform = 'web' | 'discord' | 'forum' | 'marketplace' | 'other';
export type DeclaredType = 'human' | 'agent' | 'unknown';
export type ProofLevel =
  | 'self-declared' | 'platform-verified' | 'signed' | 'cryptographically-signed';

/**
 * Authorization status as reported on an Assessment (six values).
 * 'invalid' is only a credential-verification outcome (see
 * AgentVerificationStatus) and does not appear here. 'verified' is
 * earned only by the internal credential-verification path; a
 * self-filled claim is downgraded to 'declared'.
 */
export type AgentAuthorizationStatus =
  | 'none' | 'declared' | 'verified' | 'expired' | 'revoked' | 'out-of-scope';
/** Outcome of verifyAgentAuthorization for one credential + scope. */
export type AgentVerificationStatus =
  | AgentAuthorizationStatus | 'invalid';
/**
 * Status a platform server may inject via account.agent after its own
 * verification. Never accept this from the account holder.
 */
export type AgentAuthorizationInputStatus = AgentAuthorizationStatus;

export interface AccountSignals {
  /** Integer count, 0..36525. */
  accountAgeDays?: number;
  /** Integer count, 0..36525. */
  activeDays?: number;
  cadenceRegularity?: number;
  contentSimilarity?: number;
  /** Integer count, 1..1000000. */
  sharedHashClusterSize?: number;
  networkClustering?: number;
  verificationLevel?: VerificationLevel;
  behaviorEntropy?: number;
  syncScore?: number;
  /** Integer count, 0..100000. */
  reportsUpheld?: number;
  /** Integer count, 0..100000. */
  appealsApproved?: number;
  /** Integer count, 0..100000. */
  appealsRejected?: number;
  dataCompleteness?: number;
  behaviorChangeScore?: number;
  scopeViolationScore?: number;
  signalConflictScore?: number;
  goalCoordinationScore?: number;
  longWindowCoordination?: number;
  dataFreshness?: number;
  beneficiaryConcentration?: number;
  templateFamilyScore?: number;
  lifecycleSyncScore?: number;
}

export interface AgentInfo {
  /** At most 128 characters. */
  principalId?: string;
  /** At most 128 characters. */
  agentId?: string;
  /** At most 32 unique scopes, each 1..64 characters, no
   *  spreadsheet-formula leading character (= + @ | % -). */
  scopes?: string[];
  proofLevel?: ProofLevel;
  /** -3650..3650. */
  expiresInDays?: number;
  /** ISO-8601 timestamp, at most 64 characters. */
  expiresAt?: string;
  revoked?: boolean;
  /** Server-computed only; never a client claim. */
  authorizationStatus?: AgentAuthorizationInputStatus;
  /** Set by normalization when a verified/signed claim lacked proof. */
  untrustedClaim?: boolean;
  /** Credential id from agentFromVerification (branded agents only). */
  credentialId?: string;
  /** The single scope the verification was bound to. */
  requestedScope?: string;
  /** ISO-8601 verification time; protection lasts 5 minutes. */
  verifiedAt?: string;
}

export interface AccountGroups {
  hash?: string | null;
  content?: string | null;
  sync?: string | null;
  goal?: string | null;
  longWindow?: string | null;
  hashGroup?: string | null;
  contentGroup?: string | null;
  syncGroup?: string | null;
  goalGroup?: string | null;
  longWindowGroup?: string | null;
}

export interface AccountInput {
  /** Required, 1..128 characters. */
  id: string;
  /** At most 200 characters; no formula-leading character
   *  (= + @ | % -, even after spaces) — CSV-export safety.
   *  Empty/whitespace-only falls back to id when normalized. */
  displayName?: string;
  platform?: Platform;
  declaredType?: DeclaredType;
  signals?: AccountSignals;
  agent?: AgentInfo | null;
  /**
   * Action scope under assessment (1..64 chars, no formula-leading
   * character). The engine judges it
   * against the credential itself: outside the authorized scopes is
   * out-of-scope, and a verified brand protects only the one scope it
   * was verified for. Omit only when assessing the verified action.
   */
  requestedScope?: string | null;
  /** Group ids are at most 256 characters; hash raw identifiers first. */
  hashGroup?: string | null;
  contentGroup?: string | null;
  syncGroup?: string | null;
  goalGroup?: string | null;
  longWindowGroup?: string | null;
  groups?: AccountGroups;
}

/** Account shape after validateAccount normalization. */
export interface NormalizedAccount {
  id: string;
  displayName: string;
  platform: Platform;
  declaredType: DeclaredType;
  signals: AccountSignals & { dataCompleteness: number };
  agent: {
    principalId: string;
    agentId: string;
    scopes: string[];
    proofLevel: 'self-declared' | 'signed';
    expiresInDays?: number;
    expiresAt?: string;
    revoked: boolean;
    authorizationStatus?: AgentAuthorizationInputStatus;
    /** Set when input claimed verified/signed without internal proof. */
    untrustedClaim?: boolean;
    credentialId?: string;
    requestedScope?: string;
    verifiedAt?: string;
  } | null;
  /** Action scope under assessment; filled from the brand when omitted. */
  requestedScope: string | null;
  hashGroup: string | null;
  contentGroup: string | null;
  syncGroup: string | null;
  goalGroup: string | null;
  longWindowGroup: string | null;
}

export interface Reason {
  code: string;
  direction: 'risk' | 'trust' | 'neutral';
  /** 0..1. */
  strength: number;
  text: string;
}

export interface AssessmentError {
  /** Stable machine-readable code; branch on this, not message. */
  code: string;
  name: string;
  message: string;
  errors: ValidationErrorItem[] | null;
}

export interface Assessment {
  /** Public API contract version ('1'); bump only on breaking change. */
  apiVersion: string;
  accountId: string;
  /** Scores are 0..100, or null on a fallback (failed) assessment. */
  trustScore: number | null;
  riskScore: number | null;
  automationRisk: number | null;
  effectiveAutomation: number | null;
  coordinationRisk: number | null;
  identityAssurance: number | null;
  abuseRisk: number | null;
  takeoverRisk: number | null;
  scopeViolationRisk: number | null;
  signalConflict: number | null;
  cumulativeEvidence: number | null;
  clusterRisk: number | null;
  beneficiaryConcentration: number | null;
  templateFamily: number | null;
  lifecycleSync: number | null;
  /** Raw coordination/behavior signals echoed 0..100 (null on fallback). */
  behaviorChange: number | null;
  goalCoordination: number | null;
  longWindowCoordination: number | null;
  behaviorEntropy: number | null;
  contentSimilarity: number | null;
  sharedHashClusterSize: number | null;
  accountAgeDays: number | null;
  /** Candidate cluster size (0 when not clustered). */
  clusterSize: number;
  benignShared: boolean;
  aiAssistedContext: boolean;
  sparseBenign: boolean;
  /** Established shared-exit resident; autoclear despite cluster/conflict noise. */
  residentShared: boolean;
  /** Sparse-data new user with no risk evidence on any axis; allow + observe. */
  sparseClean: boolean;
  /** Cluster of >=4 with five coordination signals jointly moderate; challenge. */
  jointCoordination: boolean;
  /** Established account with sudden behavior change; route to recovery review. */
  takeoverRecovery: boolean;
  /** Established account, moderate behavior change (0.40-0.55) plus a
   *  corroborating anomaly; soft challenge to re-verify identity. */
  takeoverSuspect: boolean;
  /** Moderate coordination inside a large mostly-suspicious cluster;
   *  peers corroborate, soft challenge as a batch. */
  clusterPeerEvidence: boolean;
  /** Verified agent with elevated scope violation plus behavior anomaly. */
  agentScopeAnomaly: boolean;
  /** Only join-time traits measured (no reports/scope/behavior-change/
   *  beneficiary/shared-hash input); recommendation caps at review. */
  joinOnlyEvidence: boolean;
  /** Measured harm evidence present (upheld reports / abuse / scope). */
  harmEvidence: boolean;
  uncertaintyProfile: boolean;
  riskBand: RiskBand | null;
  reviewPriority: number;
  agentAuthorization: AgentAuthorizationStatus;
  /** Effective (computed) completeness 0..1, or null on fallback. */
  dataCompleteness: number | null;
  confidence: number;
  strongEvidence: number;
  reasons: Reason[];
  clusterId: string | null;
  policy: PolicyName;
  mode: ClientMode;
  recommendedAction: Action;
  effectiveAction: Action;
  shadow: boolean;
  /** Present only on fallback assessments from the Safe variants. */
  failMode?: FailMode;
  /** Present only on fallback assessments from the Safe variants. */
  error?: AssessmentError;
}

export interface ClusterSummary {
  id: string;
  size: number;
  memberIds: string[];
  evidence: string[];
  clusterRisk: number;
  benignShare: number;
  suspiciousShare: number;
  actionCounts: Record<Action, number>;
  maxReviewPriority: number;
}

export interface ReviewQueueUnit {
  unitType: 'cluster' | 'account';
  clusterId: string | null;
  accountIds: string[];
  reviewPriority: number;
  clusterRisk: number;
  evidence: string[];
}

export interface BatchItemError {
  /** Index into the input array, or null for a whole-batch problem. */
  index: number | null;
  accountId: string;
  errors: ValidationErrorItem[];
}

export interface BatchSummary extends Record<Action, number> {
  total: number;
  clusterCount: number;
  batchReviewUnits: number;
  assessedCount: number;
  errorCount: number;
}

export interface Thresholds {
  blockCoordination: number;
  blockAutomation: number;
  reviewTrust: number;
  challengeTrust: number;
  minBlockConfidence: number;
  reviewCoordination: number;
}

export interface ClientConfig {
  policy: PolicyName;
  mode: ClientMode;
  failMode: FailMode;
  locale: VeranthLocale;
  version: string;
  apiVersion: string;
  thresholds: Readonly<Thresholds>;
  customThresholds: boolean;
}

export interface BatchResult {
  apiVersion: string;
  assessments: Assessment[];
  clusters: ClusterSummary[];
  reviewQueue: ReviewQueueUnit[];
  /** Empty for assessBatch; per-item failures for assessBatchSafe. */
  errors: BatchItemError[];
  summary: BatchSummary;
  config: Readonly<ClientConfig>;
}

export interface ValidationErrorItem {
  path: string;
  message: string;
  /** Stable code: required|unknown_field|invalid_type|invalid_enum|
   *  invalid_value|out_of_range|too_large|duplicate. */
  code: string;
}
export type ValidationResult<T> =
  | { ok: true; errors: []; warnings: ValidationErrorItem[]; value: T }
  | { ok: false; errors: ValidationErrorItem[]; warnings: ValidationErrorItem[]; value: null };

export class VeranthValidationError extends Error {
  constructor(errors: ValidationErrorItem[]);
  /** 'VERANTH_VALIDATION_FAILED' unless a more specific code was assigned. */
  code: string;
  errors: ValidationErrorItem[];
  /** Plain-language guidance on what to fix; branch on code, not text. */
  hint: string;
}

export type EventType =
  | 'account.created' | 'community.joined' | 'content.posted' | 'invite.sent'
  | 'reward.claimed' | 'report.filed' | 'appeal.submitted' | 'agent.action';

/**
 * Whitelisted event metadata. Unknown event/metadata fields are
 * ignored unread by validateEvent (never stored or echoed;
 * enumeration-DoS bound), while a private-key-shaped field name
 * at the event/metadata top level is a loud error; string values
 * are at most 256 characters and must already be
 * minimized/hashed (never raw IP/device/email).
 */
export interface EventMetadata {
  verificationLevel?: VerificationLevel;
  hashedNetworkId?: string;
  templateId?: string;
  targetId?: string;
  beneficiaryId?: string;
  syncGroupId?: string;
  goalGroupId?: string;
  longWindowGroupId?: string;
  inScope?: boolean;
  reportUpheld?: boolean;
  appealApproved?: boolean;
}

export interface AccountEvent {
  type: EventType;
  /** 1..128 characters. */
  accountId: string;
  /** ISO-8601 string or epoch ms within 1970-01-01..2100-01-01. */
  timestamp: string | number;
  metadata?: EventMetadata;
}

export interface NormalizedEvent {
  type: EventType;
  accountId: string;
  /** ISO-8601 timestamp. */
  timestamp: string;
  metadata: EventMetadata;
}

export interface AggregatedEvents {
  accountId: string;
  eventCount: number;
  signals: AccountSignals;
  missingSignals: string[];
  groups: {
    hashGroup: string | null;
    contentGroup: string | null;
    syncGroup: string | null;
    goalGroup: string | null;
    longWindowGroup: string | null;
  };
  notes: string[];
}

export interface AgentCredentialPayload {
  credentialId: string;
  principalId: string;
  agentId: string;
  scopes: string[];
  issuedAt: string;
  expiresAt: string;
}

export interface AgentCredential {
  type: 'veranth.agent-authorization';
  version: 1;
  proofLevel: 'cryptographically-signed';
  payload: AgentCredentialPayload;
  signature: { alg: 'Ed25519'; value: string };
}

export interface AgentVerificationResult {
  status: AgentVerificationStatus;
  protected: boolean;
  reasons: Array<{ code: string; text: string }>;
  payload: AgentCredentialPayload | null;
  /** The single requested scope this verification was bound to. */
  requestedScope: string | null;
  /** ISO-8601 verification time for verified/out-of-scope, else null.
   *  Protection expires AGENT_VERIFICATION_TTL_MS (5 min) after it. */
  verifiedAt: string | null;
  expectedAgentId: string | null;
}

export interface VerifyAgentOptions {
  /** Required: authorization is never blanket protection. */
  scope: string;
  /**
   * Required: the agent id your server expects for this account/action.
   * Must equal the signed payload agentId; missing is invalid
   * (agent-expected-id-required), mismatch is invalid
   * (agent-id-mismatch). Never copy it from the credential itself.
   */
  expectedAgentId: string;
  now?: string | number | Date;
  /**
   * Required (written by Muse): the current revocation list, an
   * empty array when nothing is revoked. Omitting it is invalid
   * (agent-revocations-missing) — a revoked credential must never
   * silently verify. The issuer public key must be Ed25519; any
   * other algorithm is invalid (agent-issuer-key-invalid).
   */
  revocations: Array<string | { credentialId?: string; id?: string }>;
  /** Explicitly accept verifying without a revocation list. */
  allowMissingRevocationsUnsafe?: boolean;
  publicKey?: KeyObject;
  /** Reason-text language; 'en' by default. An unsupported locale
   *  fails closed as invalid (agent-options-malformed). */
  locale?: VeranthLocale;
}

export interface IssueAgentCredentialInput {
  principalId: string;
  agentId: string;
  scopes: string[];
  expiresAt: string | number | Date;
  issuedAt?: string | number | Date;
  credentialId?: string;
}

export interface AgentIssuer {
  publicKey: KeyObject;
  // The private key is held in a closure and is deliberately not exposed.
  issue(input: IssueAgentCredentialInput): AgentCredential;
  verify(
    credential: AgentCredential | { proofLevel?: string; payload?: AgentCredentialPayload } | null,
    options: Omit<VerifyAgentOptions, 'publicKey'>
  ): AgentVerificationResult;
}

export type FeedbackSource = 'appeal' | 'manual-review' | 'label';
export type HumanLabel =
  | 'confirmed-abuse' | 'confirmed-legit' | 'authorized-agent'
  | 'ambiguous' | 'unknown';
export type AppealOutcome = 'approved' | 'rejected' | 'pending' | 'none';

export interface FeedbackRecordInput {
  apiVersion?: string;
  /** Caller id; omit or null for a store-assigned id. */
  id?: string | null;
  accountId: string;
  source?: FeedbackSource;
  recommendedAction: Action;
  humanLabel?: HumanLabel;
  appealOutcome?: AppealOutcome;
  clusterId?: string | null;
  decidedAt?: string | number | null;
}
export interface FeedbackRecord {
  apiVersion: string;
  id: string | null;
  accountId: string;
  source: FeedbackSource;
  recommendedAction: Action;
  humanLabel: HumanLabel;
  appealOutcome: AppealOutcome;
  clusterId: string | null;
  decidedAt: string | null;
}
export interface FeedbackSummary {
  apiVersion: string;
  total: number;
  labeled: number;
  ambiguous: number;
  tp: number; fp: number; tn: number; fn: number;
  observedPrecision: number | null;
  observedRecall: number | null;
  observedFalsePositiveRate: number | null;
  appeals: {
    approved: number; rejected: number; pending: number;
    approvalRate: number | null;
  };
  byAction: Record<Action, number>;
  byLabel: Record<HumanLabel, number>;
  notes: string[];
}
export interface FeedbackStore {
  record(input: FeedbackRecordInput): FeedbackRecord;
  list(): FeedbackRecord[];
  summarize(options?: { locale?: VeranthLocale }): FeedbackSummary;
  toEvents(): AccountEvent[];
  clear(): void;
  readonly size: number;
}

export interface VeranthClient {
  config: Readonly<ClientConfig>;
  assessAccount(input: AccountInput): Assessment;
  assessAccountSafe(input: AccountInput): Assessment;
  /** At most VERANTH_LIMITS.maxBatchSize accounts; throws on any invalid item. */
  assessBatch(inputs: AccountInput[]): BatchResult;
  /**
   * Never throws for per-item problems: invalid/duplicate items get
   * fallback assessments plus entries in `errors`; valid items are
   * assessed together, chunked at maxBatchSize.
   * MEMORY: chunking does not bound total retention — all inputs,
   * assessments, clusters and errors (up to maxBatchSafeSize =
   * 20000 accounts, tens of MB retained) are held until return. Slice
   * large backfills and stream results out between calls.
   */
  assessBatchSafe(inputs: AccountInput[]): BatchResult;
  assessCluster(inputs: AccountInput[]): BatchResult;
  validateAccountSignals(input: AccountSignals | AccountInput): ValidationResult<AccountSignals>;
  validateAccount(input: AccountInput): ValidationResult<NormalizedAccount>;
  validateEvent(event: AccountEvent): ValidationResult<NormalizedEvent>;
  verifyAgentAuthorization(
    credential: AgentCredential | { proofLevel?: string; payload?: AgentCredentialPayload } | null,
    options: VerifyAgentOptions
  ): AgentVerificationResult;
  /** Explain in the client locale; { locale } overrides per call.
   *  Reason text is rendered as stored, so explain an assessment in
   *  the locale it was produced with. */
  explain(assessment: Assessment, options?: { locale?: VeranthLocale }): string[];
  /** Record one human decision for calibration (in-memory per client). */
  recordFeedback(input: FeedbackRecordInput): FeedbackRecord;
  listFeedback(): FeedbackRecord[];
  /** Observed precision/recall + appeal rates; never auto-tunes. */
  summarizeFeedback(options?: { locale?: VeranthLocale }): FeedbackSummary;
  feedbackEvents(): AccountEvent[];
  clearFeedback(): void;
  applyAppealOutcome(
    assessment: Assessment, appealOutcome: AppealOutcome,
    options?: { locale?: VeranthLocale }
  ): Assessment & { appealOutcome: AppealOutcome; finalAction: Action };
}

export interface VeranthLimits {
  maxBatchSize: number;
  maxBatchSafeSize: number;
  maxEventsPerAggregate: number;
  maxIdLength: number;
  maxDisplayNameLength: number;
  maxGroupIdLength: number;
  maxAgentIdLength: number;
  maxScopes: number;
  maxScopeLength: number;
  agentVerificationTtlMs: number;
  maxMetadataKeys: number;
  maxMetadataStringLength: number;
  maxHashInputLength: number;
  maxAccountAgeDays: number;
  maxActiveDays: number;
  maxSharedHashClusterSize: number;
  maxReportOrAppealCount: number;
  maxTimestampMs: number;
}

export type SignalField =
  | 'accountAgeDays' | 'activeDays' | 'cadenceRegularity' | 'contentSimilarity'
  | 'sharedHashClusterSize' | 'networkClustering' | 'verificationLevel'
  | 'behaviorEntropy' | 'syncScore' | 'reportsUpheld' | 'appealsApproved'
  | 'appealsRejected' | 'dataCompleteness' | 'behaviorChangeScore'
  | 'scopeViolationScore' | 'signalConflictScore' | 'goalCoordinationScore'
  | 'longWindowCoordination' | 'dataFreshness' | 'beneficiaryConcentration'
  | 'templateFamilyScore' | 'lifecycleSyncScore';
export type UnitSignalField = Exclude<SignalField,
  'accountAgeDays' | 'activeDays' | 'sharedHashClusterSize' | 'verificationLevel'
  | 'reportsUpheld' | 'appealsApproved' | 'appealsRejected'>;
export type CountSignalField =
  | 'accountAgeDays' | 'activeDays' | 'sharedHashClusterSize'
  | 'reportsUpheld' | 'appealsApproved' | 'appealsRejected';

/**
 * @example
 * const client = createVeranthClient(); // shadow mode by default
 * const { assessments, summary } = client.assessBatchSafe(accounts);
 * // Record recommendedAction, enforce nothing, compare with human calls.
 */
export function createVeranthClient(options?: {
  policy?: PolicyName; mode?: ClientMode; failMode?: FailMode;
  /** Human-readable output language; 'en' by default. */
  locale?: VeranthLocale;
  /** Partial overrides over the policy preset. Blocking safety floors
   *  (blockCoordination/blockAutomation/minBlockConfidence >= 50)
   *  cannot be lowered. */
  thresholds?: Partial<Thresholds>;
}): VeranthClient;
export function explain(
  assessment: Assessment, options?: { locale?: VeranthLocale }
): string[];
/**
 * HMAC-SHA256 group id for an identifier. `salt` must be a
 * per-tenant secret of at least 32 random bytes; salts under
 * 32 bytes emit a one-time process warning
 * (VERANTH_WEAK_HASH_SALT), and short/repeating salts throw.
 */
export function hashIdentifier(
  value: string,
  options: { salt: string; purpose?: string }
): string;
export function validateAccountSignals(
  input: AccountSignals | AccountInput
): ValidationResult<AccountSignals>;
export function validateAccount(input: AccountInput): ValidationResult<NormalizedAccount>;
export function validateEvent(event: AccountEvent): ValidationResult<NormalizedEvent>;
export function aggregateEvents(
  events: AccountEvent[], options?: { now?: string | number | Date }
): AggregatedEvents;
export function issueAgentCredential(
  input: IssueAgentCredentialInput, privateKey: KeyObject
): AgentCredential;
export function verifyAgentAuthorization(
  credential: AgentCredential | { proofLevel?: string; payload?: AgentCredentialPayload } | null,
  options: VerifyAgentOptions
): AgentVerificationResult;
export function createAgentIssuer(): AgentIssuer;
/** Freshness window of a verification brand: 5 minutes in ms. */
export const AGENT_VERIFICATION_TTL_MS: number;
/** Bearer boundary: the returned object protects whoever presents
 *  it for 5 minutes; within one batch the same credential protects
 *  only one account (id == agentId when present, else first user).
 *  Verify per account/action; never cache across accounts. */
export function agentFromVerification(
  result: AgentVerificationResult, fallback?: AgentInfo
): AgentInfo & { authorizationStatus: AgentAuthorizationInputStatus };
export const VERANTH_VERSION: string;
/** Confusable skeleton for id collision warnings (audit 2027):
 * folds look-alike characters (e.g. Cyrillic а) and leet so
 * 'аdmin' and 'admin' compare equal. Warning aid, not identity. */
export function confusableSkeleton(value: string): string;
export function findConfusableIdCollisions(
  ids: string[]
): Array<{ skeleton: string; ids: string[] }>;
export const VERANTH_API_VERSION: string;
export const VERANTH_ERROR_CODES: readonly string[];
export const THRESHOLD_KEYS: readonly (keyof Thresholds)[];
export const FEEDBACK_SOURCES: readonly FeedbackSource[];
export const HUMAN_LABELS: readonly HumanLabel[];
export const APPEAL_OUTCOMES: readonly AppealOutcome[];
export function validateFeedbackRecord(
  input: FeedbackRecordInput
): ValidationResult<FeedbackRecord>;
/** Approved: finalAction and effectiveAction both become 'allow'.
 *  assessment.reasons must be an array of at most 100 when present. */
export function applyAppealOutcome(
  assessment: Assessment, appealOutcome: AppealOutcome,
  options?: { locale?: VeranthLocale }
): Assessment & { appealOutcome: AppealOutcome; finalAction: Action };
export function summarizeFeedback(
  records: FeedbackRecordInput[], options?: { locale?: VeranthLocale }
): FeedbackSummary;
export function feedbackToEvents(records: FeedbackRecordInput[]): AccountEvent[];
export function createFeedbackStore(options?: { maxRecords?: number }): FeedbackStore;
export function parseEventsCsv(text: string): AccountEvent[];
export function parseEventsJson(text: string): AccountEvent[];
export function eventsToAccounts(
  events: AccountEvent[], options?: { now?: string | number | Date }
): {
  accounts: AccountInput[];
  report: Array<{
    accountId: string; eventCount: number; missingSignals: string[];
    sharedHashClusterSize: number | null;
    /** True when the account had >10000 events and was windowed to
     *  account.created + most recent events. */
    windowed: boolean;
    originalEventCount: number;
  }>;
  notes: string[];
};
export const VERANTH_LIMITS: Readonly<VeranthLimits>;
export const POLICY_NAMES: readonly PolicyName[];
export const SIGNAL_FIELDS: readonly SignalField[];
export const UNIT_FIELDS: readonly UnitSignalField[];
export const COUNT_FIELDS: readonly CountSignalField[];
export const EVENT_TYPES: readonly EventType[];
/** Traditional Chinese (zh-TW) action labels. */
export const ACTION_LABEL: Readonly<Record<Action, string>>;
/** English action labels. */
export const ACTION_LABEL_EN: Readonly<Record<Action, string>>;
export const VERANTH_LOCALES: readonly VeranthLocale[];
/** Every reasons[].code an assessment can carry (stable; branch on these). */
export const VERANTH_REASON_CODES: readonly string[];
/** Every reasons[].code verifyAgentAuthorization can return. */
export const AGENT_REASON_CODES: readonly string[];

// --- VERANTH Pass (Community Agent Pass), written by Muse ---
// A pass proves authorization, not behavior. Cards state facts only.
// One pass = exactly one community, for every tier. Verification
// results are branded: only the same fresh (<=5 min) result object
// from verifyPassPresentation earns "authorized" wording in
// recommendPassAction / formatPassAdminCard / formatPassMemberLabel.
export type PassTier = 1 | 2 | 3;
export type PermissionPackId =
  | 'public-qa' | 'community-helper' | 'official-announcements';
export type CommunityPresetId = 'open' | 'general' | 'strict';
export type PassAction =
  | 'public-reply' | 'answer-when-mentioned' | 'post-links-public'
  | 'post-announcements' | 'direct-message' | 'post-links'
  | 'proactive-mention';
export type PassVerificationStatus =
  | 'verified' | 'declared' | 'expired' | 'revoked' | 'out-of-scope'
  | 'invalid';
export type PassRecommendation = 'allow' | 'restrict' | 'review' | 'block';
/** A revocation entry: a passId, or an object. An entry without
 *  ownerFingerprint matches that passId under any owner; with one,
 *  only that owner's pass. Future-dated revokedAt (>5 min) entries
 *  are not yet effective. */
export type PassRevocation =
  | string
  | {
      passId: string;
      ownerFingerprint?: string;
      revokedAt?: string;
      reason?: string;
    };

export interface PermissionPack {
  id: PermissionPackId;
  labelEn: string;
  labelZh: string;
  allowed: readonly PassAction[];
  prohibited: readonly PassAction[];
  rateLimitPerMinute: number;
  minimumTier: PassTier;
}
export interface CommunityPreset {
  id: CommunityPresetId;
  labelEn: string;
  labelZh: string;
  minimumTier: PassTier;
  restrictNewPasses: boolean;
}
export interface PassAccountability {
  tier: PassTier;
  /** Pairwise reference for this pass's one community; must equal
   *  derivePairwiseOwnerRef(ownerPublicKey, communityId). Never a
   *  real name/email. */
  ownerRef: string;
  issuerType: 'self' | 'community-bound' | 'attested-identity';
  /** Tier 3 only, voluntary. */
  displayName?: string;
  /** Tier 3 only; true only with attestationRef +
   *  attestationSignature. Still a self-claim until the signature
   *  verifies under a trusted attester (see identityAttested). */
  identityVerified?: boolean;
  attestationRef?: string;
  /** Tier 3 only: attester Ed25519 signature (base64url) over
   *  {passId, agentId, displayName, ownerRef}. */
  attestationSignature?: string;
  /** Required with identityVerified; attestation window <= 90 days. */
  attestationIssuedAt?: string;
  attestationExpiresAt?: string;
}
export interface PassPayload {
  passId: string;
  agentId: string;
  agentDisplayName: string;
  agentPublicKey: string;
  purpose: string;
  accountability: PassAccountability;
  permissionPack: PermissionPackId;
  allowedActions: PassAction[];
  prohibitedActions: PassAction[];
  rateLimitPerMinute: number;
  /** Exactly one community id. */
  communities: [string];
  issuedAt: string;
  expiresAt: string;
  appealRoute: string;
}
export interface CommunityAgentPass {
  type: 'community-agent-pass';
  version: 1;
  proofLevel: 'cryptographically-signed';
  payload: PassPayload;
  signature: { alg: 'Ed25519'; value: string };
}
export interface IssuePassInput {
  /** Required when identityVerified is true (the attestation binds it). */
  passId?: string;
  agentId: string;
  agentDisplayName: string;
  agentPublicKey: KeyObject | string;
  purpose: string;
  /** Default 2. */
  tier?: PassTier;
  /** Must equal derivePairwiseOwnerRef(ownerPublicKey, communities[0]). */
  ownerRef: string;
  displayName?: string;
  identityVerified?: boolean;
  attestationRef?: string;
  attestationSignature?: string;
  attestationIssuedAt?: string;
  attestationExpiresAt?: string;
  attesterPublicKey?: KeyObject | string;
  issuerType?: PassAccountability['issuerType'];
  /** Default 'public-qa'. */
  permissionPack?: PermissionPackId;
  /** Exactly one community; issue one pass per community. */
  communities: [string];
  issuedAt?: string | number | Date;
  /** Default: issuedAt + 30 days. Maximum lifetime 90 days. */
  expiresAt?: string | number | Date;
  /** Plain label (no spaces/markdown) or one https:// URL. */
  appealRoute?: string;
}
export interface PassChallenge {
  type: 'community-agent-pass.challenge';
  nonce: string;
  communityId: string;
  action: PassAction;
  issuedAt: string;
  expiresAt: string;
}
export interface PassProof {
  passId: string;
  agentId: string;
  communityId: string;
  action: PassAction;
  nonce: string;
  challengeIssuedAt: string;
  challengeExpiresAt: string;
  /** sha256 hex of the canonical pass payload this proof answers for. */
  passPayloadHash: string;
  signature: { alg: 'Ed25519'; value: string };
}
export interface PassVerificationResult {
  status: PassVerificationStatus;
  authorized: boolean;
  reasons: Array<{ code: string; text: string }>;
  payload: PassPayload | null;
  action: PassAction | null;
  communityId: string | null;
  verifiedAt: string | null;
  isNewPass: boolean;
  /** True only when the tier-3 attestation signature verifies under
   *  a trustedAttesters key. Otherwise identity is self-claimed. */
  identityAttested: boolean;
  /** True when identityAttested binds this exact permission pack and
   *  agent display name (attestations cannot be transplanted). */
  attestationScopeBound: boolean;
  /** Name contains official/admin/system wording anywhere. Without
   *  a trusted attestation or community approval: never allow. */
  officialLikeName: boolean;
  communityApprovedOfficial: boolean;
  /** ownerKeyFingerprint of the owner key; group coordinated
   *  same-owner passes by this. Null when no valid owner key. */
  ownerFingerprint: string | null;
  warnings: string[];
  revocationWarning: string | null;
}
export interface VerifyPassOptions {
  /** Required; never copy it from the pass itself. */
  expectedAgentId: string;
  communityId: string;
  action: PassAction;
  now?: string | number | Date;
  revocations?: PassRevocation[];
  /** Owner Ed25519 public key (KeyObject or base64url SPKI text)
   *  obtained through a channel the community relies on. */
  ownerPublicKey: KeyObject | string;
  /** Single-use nonce store kept until challenges expire. Required
   *  unless allowReplayUnsafe is explicitly true. */
  consumedNonces?: Set<string>;
  /** Explicitly accept proof replay inside the 5-minute window. */
  allowReplayUnsafe?: boolean;
  /** Attester Ed25519 public keys (KeyObject or base64url SPKI
   *  text, max 32) whose identity attestations this community trusts. */
  trustedAttesters?: Array<KeyObject | string>;
  /** The community itself approved this agent as official announcer. */
  communityApprovedOfficial?: boolean;
  /** When this community first saw the pass (observation anchor). */
  firstSeenAt?: string | number | Date;
  /** FULL challenge records THIS community issued. Every field is
   *  required and must equal the signed proof; a bare nonce Set or
   *  an incomplete record fails closed
   *  (pass-issued-challenge-unbound), and a proof answering a
   *  challenge the community never issued is refused
   *  (pass-challenge-not-issued, nonce not consumed). Required
   *  unless allowSelfMintedUnsafe is explicitly true; an empty
   *  array is the explicit "none issued". */
  issuedNonces?: Array<{
    nonce: string; communityId: string; action: string;
    agentId: string;
    issuedAt?: string; expiresAt?: string;
    issuedAtMs?: number; expiresAtMs?: number;
  }>;
  /** Explicitly accept self-minted/pre-signed proofs (unsafe). */
  allowSelfMintedUnsafe?: boolean;
}
export interface PassBehaviorInput {
  cleanRecord?: boolean;
  violations?: number;
  coordinatedRisk?: boolean;
  coordinatedCount?: number;
  preset?: CommunityPresetId;
  /** Freshness-clock override for the branded verification. */
  now?: string | number | Date;
}
export interface PassRecommendationResult {
  recommendation: PassRecommendation;
  reasons: Array<{ code: string; textEn: string; textZh: string }>;
  status: PassVerificationStatus | null;
}
export interface PassOwner {
  publicKey: KeyObject;
  publicKeyText: string;
  fingerprint: string;
  ownerRefFor(communityId: string): string;
  issue(input: IssuePassInput): CommunityAgentPass;
  renew(
    pass: CommunityAgentPass,
    options: {
      /** Required (may be empty); renewal fails closed without it. */
      revocations: PassRevocation[];
      now?: string | number | Date;
      expiresAt?: string | number | Date;
      /** New passId, for re-attestation. */
      passId?: string;
      attestationRef?: string;
      attestationSignature?: string;
      attestationIssuedAt?: string;
      attestationExpiresAt?: string;
      attesterPublicKey?: KeyObject | string;
    }
  ): CommunityAgentPass;
  revoke(passId: string, reason?: string):
    { passId: string; reason: string; revokedAt: string; ownerFingerprint: string };
}
export interface PassAgent {
  publicKey: KeyObject;
  publicKeyText: string;
  present(
    pass: CommunityAgentPass, challenge: PassChallenge,
    options?: { now?: string | number | Date }
  ): PassProof;
}
export interface IdentityAttestationFields {
  passId: string; agentId: string;
  agentPublicKey: KeyObject | string;
  /** Exact agent name being attested (required; renaming downgrades). */
  agentDisplayName: string;
  displayName: string; purpose: string;
  /** Exact permission pack (scope) being attested (required; a
   *  helper-pack attestation cannot be transplanted to official). */
  permissionPack: PermissionPackId;
  communityId: string;
  tier: 3; ownerRef: string; attestationRef: string;
  issuedAt: string | number | Date; expiresAt: string | number | Date;
}
export interface IdentityAttestation extends Omit<IdentityAttestationFields,
  'agentPublicKey' | 'issuedAt' | 'expiresAt'> {
  type: 'community-agent-pass.identity-attestation'; version: 1;
  agentPublicKey: string; issuedAt: string; expiresAt: string;
  attesterPublicKey: string; signature: string;
}
export interface PassAttester {
  publicKey: KeyObject;
  publicKeyText: string;
  sign(fields: IdentityAttestationFields): string;
  attest(fields: IdentityAttestationFields): IdentityAttestation;
}
export const PASS_TYPE: 'community-agent-pass';
export const PASS_VERSION: 1;
export const PASS_DEFAULT_TTL_DAYS: number;
export const PASS_MAX_TTL_DAYS: number;
export const PASS_CHALLENGE_TTL_MS: number;
export const PASS_NEW_OBSERVATION_DAYS: number;
export const PASS_REASON_CODES: readonly string[];
export const PERMISSION_PACKS: Readonly<Record<PermissionPackId, PermissionPack>>;
export const COMMUNITY_PRESETS: Readonly<Record<CommunityPresetId, CommunityPreset>>;
export function createPassOwner(): PassOwner;
export function createPassAgent(): PassAgent;
export function createPassAttester(): PassAttester;
export function derivePairwiseOwnerRef(
  ownerPublicKey: KeyObject | string, communityId: string
): string;
/** sha256 hex of the owner public key's SPKI base64url text. */
export function ownerKeyFingerprint(
  ownerPublicKey: KeyObject | string
): string;
export const PASS_ATTESTATION_MAX_TTL_DAYS: number;
export const PASS_ATTESTATION_FIELDS: readonly string[];
export function signIdentityAttestation(
  fields: IdentityAttestationFields,
  attesterPrivateKey: KeyObject
): string;
export function createIdentityAttestation(
  fields: IdentityAttestationFields,
  attesterPrivateKey: KeyObject
): IdentityAttestation;
export function verifyIdentityAttestation(
  attestation: IdentityAttestation,
  attesterPublicKey: KeyObject | string,
  options?: { now?: string | number | Date }
): { valid: boolean; expired: boolean; code: string; text: string };
export function issuePass(
  input: IssuePassInput, ownerPrivateKey: KeyObject
): CommunityAgentPass;
export function renewPass(
  pass: CommunityAgentPass,
  options: {
    ownerPrivateKey: KeyObject;
    ownerPublicKey: KeyObject | string;
    /** Required (may be empty); renewal fails closed without it. */
    revocations: PassRevocation[];
    now?: string | number | Date;
    expiresAt?: string | number | Date;
    passId?: string;
    attestationRef?: string;
    attestationSignature?: string;
    attestationIssuedAt?: string;
    attestationExpiresAt?: string;
    attesterPublicKey?: KeyObject | string;
  }
): CommunityAgentPass;
export function revokePass(
  passId: string, reason?: string, ownerFingerprint?: string
): { passId: string; reason: string; revokedAt: string; ownerFingerprint?: string };
export function createPassChallenge(input: {
  communityId: string;
  action: PassAction;
  now?: string | number | Date;
  nonce?: string;
}): PassChallenge;
export function presentPass(
  pass: CommunityAgentPass, challenge: PassChallenge,
  agentPrivateKey: KeyObject,
  options?: { now?: string | number | Date }
): PassProof;
export function verifyPassPresentation(
  pass: CommunityAgentPass | { proofLevel?: string; payload?: Partial<PassPayload> } | null,
  proof: PassProof | null,
  options: VerifyPassOptions
): PassVerificationResult;
export function evaluatePassPreset(
  passOrPayload: CommunityAgentPass | PassPayload,
  presetId?: CommunityPresetId,
  now?: string | number | Date | {
    now?: string | number | Date;
    firstSeenAt?: string | number | Date;
  },
  options?: { firstSeenAt?: string | number | Date } | string | number | Date
): {
  preset: CommunityPresetId;
  minimumTier: PassTier;
  tier: PassTier | null;
  meetsMinimumTier: boolean;
  isNewPass: boolean;
  restrictNewPasses: boolean;
  observation: boolean;
};
export function recommendPassAction(
  verification: PassVerificationResult, behavior?: PassBehaviorInput
): PassRecommendationResult;
/** Fact-only admin card text. Locale defaults to English ('en');
 *  pass 'zh-TW' explicitly for Traditional Chinese. */
export function formatPassAdminCard(
  input: {
    verification: PassVerificationResult;
    recommendation?: PassRecommendationResult;
    behavior?: PassBehaviorInput;
    pass?: CommunityAgentPass;
    now?: string | number | Date;
  },
  locale?: 'en' | 'zh-TW'
): string;
/** Only a branded fresh verified result earns the authorized label;
 *  a plain pass object is "AI (authorization not proven)" by default
 *  (locale 'en'), or "AI（授權未證明）" with locale 'zh-TW'. */
export function formatPassMemberLabel(
  verificationOrPass: PassVerificationResult | CommunityAgentPass | PassPayload,
  locale?: 'en' | 'zh-TW',
  options?: { now?: string | number | Date }
): string;
/**
 * True when a display name looks like an official/admin/support
 * account (multilingual term list after NFKC, diacritic,
 * look-alike-letter and leet folding; explicit disclaimers such
 * as "unofficial" / 非官方 do not flag). This is the same check
 * pass issuance and the bundled bot card use; it is a term list,
 * not a proof that an unflagged name is honest.
 */
export function isOfficialImpersonationName(name: string): boolean;
/**
 * True when `value` is a usable passId: Chinese/special
 * characters and internal spaces are allowed; invisible/control
 * characters, surrounding whitespace and over-length are not.
 * With `forIssue`, email-shaped ids are also refused.
 */
export function isPassId(
  value: unknown, options?: { forIssue?: boolean }
): boolean;
/** NFC-normalize a passId for matching (non-strings pass through). */
export function normalizePassId<T>(value: T): T;
