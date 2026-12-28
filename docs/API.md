# VERANTH API Reference (v0.7.3)

> [Documentation index](INDEX.md) · [README (English)](../README.md) · [Quickstart](QUICKSTART.md) · [Traditional Chinese](API.zh-TW.md)

Open source (Apache-2.0), published on npm as `veranth`
(`npm install veranth`), with no hosted API (there is no cloud service
to call). The following is the local SDK (the
toolkit you embed in your own code) interface. This is a **pre-1.0**
interface: names and fields may still change between minor versions;
incompatible changes are recorded in `../CHANGELOG.md`. Type definitions: `../src/index.d.ts`;
JSON Schema: `../schemas/`.

> **Trust-boundary warning (must read)**: `signals` and agent authorization state (`proofLevel`, `authorizationStatus`,
> scopes, revoked, etc.) **must be computed/verified by the platform backend — never accept values sent by the client or the account holder**.
> Feeding the JSON a registrant POSTs straight into assessment lets them declare themselves "authorized" or fill in low-risk signals.
> Agent protection comes only from backend verification functions (signature, scope, expiry, revocation); declarations do not count.
> The same applies to completeness and similar signals: compute them in the backend from actual fields; do not trust self-reported values.

## createVeranthClient(options)

```js
createVeranthClient({
  policy: 'balanced',  // 'conservative' | 'balanced' | 'high-recall'
  mode: 'shadow',      // 'shadow' (default, record only) | 'enforce' (apply recommendations)
  failMode: 'closed'   // signup/reward/privilege-escalation flows should use 'closed' (failure -> review, never auto-block); 'open' only for low-risk, availability-first flows
})
```

Policy presets (carried over from the v0.3 dashboard thresholds):

| Preset | Orientation | Synthetic benchmark reference |
|---|---|---|
| conservative | Fewer false flags, limited staff | Precision (share of flagged accounts that really are a problem) 98.8%, Recall (share of real problems caught) 99.4%, Batch (batch review units share) 12.5% |
| balanced | Default, batch review + high-harm first | Precision 98.3%, Recall 100.0%, Batch 12.8% |
| high-recall | During an attack, more challenges and review | Precision 97.2%, Recall 100.0%, Batch 13.9% |

Synthetic metrics are not real-world accuracy (see `../BENCHMARK.md`).

## client.assessAccount(input) -> Assessment

Throws `VeranthValidationError` on validation failure (with `errors: [{path, message, code}]` and `error.code === 'VERANTH_VALIDATION_FAILED'`; branch on `code`, never on message text).

Input `AccountInput`:

| Field | Description |
|---|---|
| `id` | Required, platform-internal account id |
| `displayName` / `platform` / `declaredType` | Optional; declaredType is only a declaration |
| `signals` | See the signal list below; missing fields only lower confidence |
| `agent` | `{principalId, agentId, scopes, proofLevel, expiresInDays/expiresAt, revoked}`; use the `agentFromVerification()` result object itself |
| `requestedScope` | Action scope under assessment (e.g. `reply`); the engine judges it against the credential itself. Omit only when assessing the exact action you just verified |
| `hashGroup` / `contentGroup` / `syncGroup` / `goalGroup` / `longWindowGroup` | Cluster-evidence group ids (hash first); or use `groups: {hash, content, sync, goal, longWindow}` |

Signals (0-1 unless noted): `accountAgeDays` (days), `activeDays` (days),
`cadenceRegularity`, `contentSimilarity`, `sharedHashClusterSize` (count),
`networkClustering`, `verificationLevel` (none|email|phone|oauth|community),
`behaviorEntropy`, `syncScore`, `reportsUpheld` (count), `appealsApproved` (count),
`appealsRejected` (count), `dataCompleteness`, `dataFreshness`,
`behaviorChangeScore`, `scopeViolationScore`, `signalConflictScore`,
`goalCoordinationScore`, `longWindowCoordination`, `beneficiaryConcentration`,
`templateFamilyScore`, `lifecycleSyncScore`.

Main output `Assessment` fields:

| Field | Description |
|---|---|
| `trustScore` / `riskScore` | 0-100 ranking scores, not probabilities |
| `automationRisk` / `coordinationRisk` / `identityAssurance` | Sub-scores 0-100 |
| `takeoverRisk` / `scopeViolationRisk` / `cumulativeEvidence` / `clusterRisk` | v0.3 extension sub-scores |
| `confidence` | How much the data supports the judgment; low confidence never blocks |
| `agentAuthorization` | none / declared / verified / expired / revoked / out-of-scope |
| `recommendedAction` | allow / challenge / review / block |
| `effectiveAction` | Always allow in shadow mode; equals the recommendation in enforce mode |
| `reviewPriority` | Review-queue ordering 0-100 |
| `clusterId` | Candidate cluster the account belongs to, or null |
| `reasons[]` | `{code, direction, strength, text}`; every action must have reasons |

Safety invariants: low confidence never blocks, a single signal never blocks, a shared network alone never blocks,
ambiguity goes to challenge/review. An in-scope authorized agent is
**not heavily penalized for automation** — that is not a guarantee of
allow: coordination, abuse, scope-violation, or behavior-change
evidence can still challenge/review/block a verified agent
(`agent-verified-but-abused`), and out-of-scope loses protection.
Unproven/expired/revoked agents performing automated actions get at least challenge (SDK policy guard).

## client.assessAccountSafe(input) -> Assessment

Same as above, but never throws: on failure it returns a fallback assessment per `failMode` (the default behavior on error)
(open -> allow; closed -> review), with an `error` and an `assessment-failed` reason attached.

## client.assessBatch(inputs) / assessCluster(inputs)

Returns `{ assessments, clusters, reviewQueue, summary, config }`.
`clusters[]` includes members, evidence, `clusterRisk`, benign/suspicious shares, and action counts;
`reviewQueue[]` holds batch review units (one unit per cluster), sorted by `reviewPriority`.
Throws `VeranthValidationError` on duplicate account ids or any invalid input.
Single-batch limit: 1000 accounts (`VERANTH_LIMITS.maxBatchSize`); split larger batches,
or use `assessBatchSafe` below (note: chunking hides cross-chunk clusters).

## client.assessBatchSafe(inputs)

Never throws for individual bad records: invalid/duplicate accounts get a fallback assessment and land in
`errors[]`; valid accounts are assessed together (internally chunked, 1000 per chunk, total limit 100000).
The signal-pipeline example (`examples/signal-pipeline/`) uses this.
Cost: clusters spanning a chunk boundary are invisible; send raid batches in one batch where possible.

## Validation functions

- `validateAccountSignals(signalsOrAccount)` -> `{ok, errors, value}`
- `validateAccount(input)` -> normalized account or error list
- `validateEvent(event)` -> event type / accountId / timestamp checks

Event types: `account.created`, `community.joined`, `content.posted`,
`invite.sent`, `reward.claimed`, `report.filed`, `appeal.submitted`, `agent.action`.

## aggregateEvents(events, {now})

Aggregates single-account events into prototype signals and group ids. This is not a feature store;
cross-account signals (shared hash cluster size, network clustering, synchronization) are still computed by the platform.
Metadata holds only already-minimized/hashed values (`hashedNetworkId`, `templateId`,
`targetId`, `verificationLevel`, `inScope`, `reportUpheld`, `appealApproved`, etc.).

## Event export to accounts (signal-pipeline prototype)

- `parseEventsCsv(text)` / `parseEventsJson(text)` -> array of events.
  Required CSV columns: `type,accountId,timestamp`; the only other allowed columns are
  `verificationLevel,hashedNetworkId,templateId,targetId,beneficiaryId,
  syncGroupId,goalGroupId,longWindowGroupId,inScope,reportUpheld,
  appealApproved`; unknown columns or missing required columns throw `VeranthValidationError`
  (with per-column explanations). Never export raw IP/device id/email; hash first.
  Hard caps are enforced **during** the CSV scan (streaming, one row
  at a time): at most 32 MiB of text, 50,000 event rows, 1,000
  accounts, 4,096 characters per field, and no more fields per row
  than known columns — a comma/newline flood is refused with
  `too_large` instead of amplifying into millions of row objects.
  Window the export first if you hit a cap.
- `eventsToAccounts(events, {now})` -> `{accounts, report, notes}`:
  aggregates signals per account and computes shared hash cluster size; `report[].missingSignals`
  lists signals omitted because they could not be measured (omission only lowers completeness/confidence; it does not prove innocence).
  Prototype, unvalidated on real data; full example: example 4 in `../examples/README.md`.

## Human feedback (for shadow comparison; never auto-tunes)

- `client.recordFeedback({accountId, recommendedAction, humanLabel, ...})`
  records the admin's final judgment (`humanLabel`: `confirmed-abuse` /
  `confirmed-legit` / `authorized-agent` / `ambiguous` / `unknown`;
  may also carry `source`, `appealOutcome`, `clusterId`, `decidedAt`).
- `client.summarizeFeedback()` -> observed precision/recall/false-flag rate and appeal
  statistics (null with notes when samples are insufficient); **never auto-adjusts thresholds**.
- `client.listFeedback()` / `client.feedbackEvents()` /
  `client.clearFeedback()`; standalone versions: `createFeedbackStore()`,
  `summarizeFeedback(records)`, `validateFeedbackRecord()`,
  `applyAppealOutcome(assessment, outcome)`.
- Usage: during shadow, record every admin decision, review the summary periodically,
  then decide manually whether to adjust policy — this is the path from synthetic numbers to real evidence.

## VERANTH Pass (Community Agent Pass)

Let AI agents enter human communities with accountability. A pass proves
authorization, not behavior; behavior is scored separately and combined
only in the recommendation. Guide: [VERANTH_PASS.md](VERANTH_PASS.md);
open spec: [PASS_SPEC.md](PASS_SPEC.md).

- `createPassOwner()` / `createPassAgent()` / `createPassAttester()`
  -> in-memory Ed25519 key helpers (private keys stay in closures;
  prototype key management — keys are lost when the process exits
  unless the caller stores them safely, and there is no recovery for
  lost/stolen/transferred keys: revoke and reissue)
- `owner.issue({agentId, agentDisplayName, agentPublicKey, purpose,
  tier = 2, permissionPack = 'public-qa', communities: [oneCommunityId],
  ownerRef})` -> signed pass; expiry defaults to 30 days (maximum 90).
  **One pass per community**: `communities` must contain exactly one
  id, and `ownerRef` must equal
  `derivePairwiseOwnerRef(ownerPublicKey, communityId)` (the verifier
  recomputes it). Tiers: 1 accountable owner exists, 2 community-bound
  (default), 3 voluntarily public identity. Packs: `public-qa`,
  `community-helper` (tier 2+), `official-announcements` (tier 3, plus
  attested identity or explicit community approval, else
  restrict/review). Tier-3 `identityVerified: true` requires
  `issuerType: 'attested-identity'`, an `attestationRef`, an explicit
  `passId`, and an `attestationSignature` from
  `attester.sign({passId, agentId, agentPublicKey, agentDisplayName,
  displayName, purpose, permissionPack, communityId, tier, ownerRef,
  attestationRef, issuedAt, expiresAt})` — `agentDisplayName` and
  `permissionPack` (exact scope) are required; transplanting to a
  bigger pack or renaming the agent downgrades to self-claimed.
  Without a
  signature from an attester the community trusts, the identity is
  shown as self-claimed (自稱). Unknown or personal-data fields throw.
  Anyone holding the owner public key can compute `ownerRef` in any
  community — use a different owner key per community to prevent
  linking.
- `createPassChallenge({communityId, action})` -> five-minute
  challenge with a fresh 32-byte random nonce (never caller-chosen;
  passing `nonce` throws); `agent.present(pass, challenge)` ->
  signed real-time proof. Official/admin/system wording anywhere
  in an unattested name is refused at issuance and never allows.
- `verifyPassPresentation(pass, proof, {expectedAgentId, communityId,
  action, now, revocations, ownerPublicKey, consumedNonces,
  issuedNonces, trustedAttesters, communityApprovedOfficial,
  firstSeenAt})` — pass `issuedNonces` (Set of nonces, or
  `{nonce, communityId?, action?, agentId?}` records) for the
  challenges **your community issued**: self-minted/pre-signed
  proofs are then refused (`pass-challenge-not-issued`, nonce not
  consumed). Result also carries `officialLikeName` and
  `attestationScopeBound`.
  -> branded `{status, authorized, reasons, payload, action,
  communityId, verifiedAt, isNewPass, identityAttested}`; screenshot/
  claim, replay, tamper, expiry, revocation, wrong agent/community,
  ownerRef mismatch, and out-of-scope actions fail closed.
  `consumedNonces` is a `Set` the community persists across restarts
  so each proof is single-use. `firstSeenAt` is the first **verified** presentation time (merely registering/claiming does not start the clock); the 7-day observation window runs from there,
  not from `issuedAt` (backdating is useless).
- `recommendPassAction(verification, {cleanRecord, violations,
  coordinatedRisk, coordinatedCount, preset})` -> allow / restrict /
  review / block with plain-language reasons; coordinated risk restricts
  even when every pass is genuine (in the bot the first one or two
  same-owner joins may be allowed before the pattern triggers at 3+
  within 10 minutes; a slow drip can evade it). `cleanRecord` is
  admin-declared, timestamped, and expires after 30 days. Only a
  fresh branded verification result can earn allow. Batch
  coordination in the bot is owner-independent (key rotation /
  multi-owner splitting flagged by rate+traits, capped at review);
  slow drip, >10-minute spacing, and diverse old accounts evade.
- `formatPassAdminCard({verification, recommendation}, locale)` and
  `formatPassMemberLabel(verification, locale)` -> fact-only card and
  member label in Traditional Chinese (default) or English. Pass the
  **verification result**, not the raw pass: an unverified pass object
  only earns "AI (authorization not proven)". Label and buttons are
  text for the admin to apply manually; nothing here changes
  nicknames or roles, and the pack/rate limit are not enforced by
  these functions — the community enforces per action (the Discord
  bot checks at join time only).
- `owner.revoke(passId)` / `owner.renew(pass, {revocations})` ->
  revocation record / reissued pass. Renewal **requires** the
  community revocation list, a revoked pass cannot be renewed, and
  renewal preserves the community's first-seen time.
  `evaluatePassPreset(pass, preset)` and
  `derivePairwiseOwnerRef(ownerPublicKey, communityId)` for presets and
  per-community owner references

## Agent authorization

- `createAgentIssuer()` -> in-memory Ed25519 (signature algorithm) key pair + `issue` / `verify` (prototype)
- `issueAgentCredential({principalId, agentId, scopes, expiresAt}, privateKey)`
- `verifyAgentAuthorization(credential, {scope, expectedAgentId, now, revocations, publicKey})`
  -> `{status, protected, reasons, payload, requestedScope, verifiedAt, expectedAgentId}`;
  only `verified` is protected
- `agentFromVerification(result)` -> converts to the `account.agent` shape for assessment
  (pass the result object itself; do not clone or serialize it)
- `AGENT_VERIFICATION_TTL_MS` -> freshness window of a verification (5 minutes)

**Credential binding (breaking): `scope` and `expectedAgentId` are both required.**
`expectedAgentId` is the agent id *your server* expects for this account/action and
must equal the signed payload `agentId` — never copy it from the credential itself,
or a credential issued to another agent can be replayed here. Missing/malformed is
`invalid` with reason `agent-expected-id-required`; mismatch is `invalid` with
`agent-id-mismatch`. Pre-existing verify calls without `expectedAgentId` now return
`invalid` instead of `verified`; add the expected id to migrate.

A verification is bound to **one** requested scope and to `verifiedAt`: it protects
only an assessment of that same scope (`account.requestedScope`) and only for
5 minutes. A different in-credential scope needs a fresh verify
(`agent-scope-mismatch`, status `declared`); a stale verification is `declared`
with `agent-verification-stale`. Re-verify per action; do not cache the result
object across actions or time.

Statuses: `verified`, `declared` (declaration only), `expired`, `revoked`,
`out-of-scope`, `invalid` (signature/structure/identity error), `none`.
The engine judges out-of-scope itself from `requestedScope` vs the credential
scopes — you no longer need to raise `scopeViolationScore` by hand for that
(it still measures observed out-of-scope *behavior*).
Revocation: pass a fresh `revocations` list on every verify. Once a verify in
this process discovers a credential is revoked, every earlier verification
result/agent object for that `credentialId` stops protecting immediately, and
later verifies stay `revoked` even without the list. Across processes, the
5-minute TTL bounds how long a cached result can outlive a revocation.

## explain(assessment) -> string[]

Human-readable explanation lines for admin UIs / audit logs.

## hashIdentifier(value, {salt, purpose}) -> string

HMAC-SHA256 hash group id (`h_` + 32 hex chars), keyed by the salt —
not a plain salted hash. The value is trimmed, NFC-normalized, and
lower-cased first (so case variants collide: fine for email/IP-style
identifiers, think before using it for case-sensitive device ids).
Optional `purpose` (e.g. `'ip'`) domain-separates hashes so an IP
hash can never equal a device hash. The salt is 16–1024 characters
with at least 8 distinct characters (use 32+ random bytes), differs
per tenant, and lives in a secret manager; a weak/repeated-character
salt throws `TypeError`. Never send raw IP/device id/email into
VERANTH.

## Reason codes (excerpt)

Direction is per-reason (`risk` | `trust` | `neutral`) — read
`reasons[].direction`, do not infer it from the code name. In
particular `agent-out-of-scope` is **risk**, not trust.
Risk (examples): `cadence-regular`, `low-entropy`, `content-similar`,
`shared-hash`, `sync-activity`, `network-cluster`,
`cumulative-weak-evidence`, `cumulative-evidence-v03`,
`beneficiary-concentration`, `template-family`, `cluster-member`,
`reports-upheld`, `behavior-change`, `scope-violation`,
`agent-out-of-scope`, `agent-expired`, `agent-revoked`.
Trust (examples): `agent-verified`, `shared-network-protected`,
`sparse-benign`, `long-history`, `strong-verification`,
`appeal-approved`.
Neutral (examples): `agent-verified-but-abused`,
`agent-scope-mismatch`, `agent-verification-stale`,
`agent-declared-only`, `agent-unverified-action`, `signal-conflict`,
`new-account`, `low-data`, `stale-signals`, `no-anomaly`,
`assessment-failed`. The full frozen list is exported as
`VERANTH_REASON_CODES` (agent verification: `AGENT_REASON_CODES`,
pass: `PASS_REASON_CODES`).

## Errors and versioning

- Input errors: `VeranthValidationError` (`code:
  'VERANTH_VALIDATION_FAILED'`), with per-field `{path, message,
  code}` in `errors[]`. Per-field codes: `required`,
  `unknown_field`, `invalid_type`, `invalid_enum`, `invalid_value`,
  `out_of_range`, `too_large`, `duplicate`.
- Configuration errors (invalid policy/mode/failMode/options):
  `TypeError` with `code: 'VERANTH_INVALID_OPTION'`. Other stable
  codes: `VERANTH_ASSESSMENT_FAILED`, `VERANTH_FEEDBACK_STORE_FULL`,
  `VERANTH_DUPLICATE_FEEDBACK`. The frozen list is exported as
  `VERANTH_ERROR_CODES`; branch on `code`, never on message text.
- Version `0.7.3` (`VERANTH_VERSION`): no compatibility promise
  before 1.0; the API may change. A deprecation policy is still to
  be defined.

## Action and display reminders

- `challenge` is a soft-action menu (delayed privileges, rate limits, extra verification, observation period, reward hold),
  not a CAPTCHA; the platform must choose the combination and set deadlines and appeal methods. See `CHALLENGE_MENU.md`.
- `failMode`: signup, reward claims, privilege escalation, and similar flows should use `'closed'` (failure -> review, never auto-block),
  so attackers cannot bypass checks with deliberately bad data; `'open'` only for low-risk, availability-first flows, with error-rate monitoring.
- Always render `explain()` and `reasons[].text` with `textContent`, **never `innerHTML`**:
  reason text may contain user input such as account names, and innerHTML becomes an XSS (executing user input as code) entry point.
- Synthetic base-rate reminder: Precision 98.3% is the synthetic figure at a 52% problem-account rate **among labeled accounts** (360 total, 330 labeled, 30 ambiguous excluded from precision/recall and all flagged as challenges)
  and is not real-world accuracy; at 1% it converts to about 34.7%, with about 24 of every 1000 newcomers challenged
  (about 19 of them normal people, i.e. about 19 of every 1000 normal newcomers get a soft challenge).
  Hard FP 0.0% (all 3 false flags are soft challenges); rerun with `npm run benchmark`.
  Cite the base rate and FPR alongside any public figure; see `../BENCHMARK.md`.
- Known-rules floor: a farm that reads the rules and dilutes coordination signals to about 0.38 or below, or splits into groups of 5
  or fewer, can still pass. Detection effectiveness drops after weights/thresholds are public; do not present
  synthetic recall as a real-world guarantee (see `../BENCHMARK.md`).
