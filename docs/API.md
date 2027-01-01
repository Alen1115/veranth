# VERANTH API Reference (v0.14.0)

> Written by Muse (Built with Muse).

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

## Public exports (complete list)

Everything `import ... from "veranth"` (or `./src/index.js` in this
repository) exposes. If it is not in this table, it is not public API.
Detail for each entry is in the section named in the last column.

| Export | What it is for | Detail |
|---|---|---|
| `createVeranthClient` | Create the SDK client (policy/mode/failMode/locale) | createVeranthClient |
| `explain` | Human-readable reason lines for an assessment (`explain(assessment, {locale})`) | explain |
| `hashIdentifier` | HMAC-hash an identifier into a group id | hashIdentifier |
| `validateAccount` | Validate/normalize one account input | Validation functions |
| `validateAccountSignals` | Validate a signals object | Validation functions |
| `validateEvent` | Validate one event (metadata whitelist/strip) | Validation functions |
| `aggregateEvents` | Aggregate one account's events into signals/groups | aggregateEvents |
| `parseEventsCsv` | Parse an event CSV export (capped) | Event export to accounts |
| `parseEventsJson` | Parse an event JSON export (capped) | Event export to accounts |
| `eventsToAccounts` | Turn parsed events into assessable accounts | Event export to accounts |
| `validateFeedbackRecord` | Validate one human-feedback record | Human feedback |
| `applyAppealOutcome` | Resolve an assessment against an appeal outcome | Human feedback |
| `summarizeFeedback` | Observed precision/recall from feedback records | Human feedback |
| `feedbackToEvents` | Convert decided appeals into aggregateEvents-ready events | Human feedback |
| `createFeedbackStore` | In-memory feedback store used by the client | Human feedback |
| `createAgentIssuer` | In-memory Ed25519 issuer for agent credentials | Agent authorization |
| `issueAgentCredential` | Sign an agent authorization credential | Agent authorization |
| `verifyAgentAuthorization` | Verify a credential for one scope + expected agent | Agent authorization |
| `agentFromVerification` | Convert a verification result into account.agent | Agent authorization |
| `createPassOwner` | Owner key helper; owner.issue/revoke/renew | VERANTH Pass |
| `createPassAgent` | Agent key helper; agent.present(pass, challenge) | VERANTH Pass |
| `createPassAttester` | Attester key helper for tier-3 identity | VERANTH Pass |
| `issuePass` | Issue a signed pass (standalone form of owner.issue) | VERANTH Pass |
| `renewPass` | Renew a pass (revocation list required) | VERANTH Pass |
| `revokePass` | Build a revocation record for a pass | VERANTH Pass |
| `createPassChallenge` | Mint a fresh 5-minute community challenge | VERANTH Pass |
| `presentPass` | Sign a real-time proof answering a challenge | VERANTH Pass |
| `verifyPassPresentation` | Verify pass + proof, failing closed | VERANTH Pass |
| `recommendPassAction` | Combine verification + behavior into a recommendation | VERANTH Pass |
| `evaluatePassPreset` | Check a pass against a community preset | VERANTH Pass |
| `derivePairwiseOwnerRef` | Per-community owner reference from owner public key | VERANTH Pass |
| `ownerKeyFingerprint` | Stable sha256 grouping key for one owner public key (same key = same fingerprint everywhere; communities group same-owner passes by it, never by ownerRef) | VERANTH Pass |
| `signIdentityAttestation` | Sign a tier-3 identity attestation (exact name+pack) | VERANTH Pass |
| `createIdentityAttestation` | Build an identity attestation object | VERANTH Pass |
| `verifyIdentityAttestation` | Verify an identity attestation signature/window | VERANTH Pass |
| `formatPassAdminCard` | Fact-only admin card text from a verification | VERANTH Pass |
| `formatPassMemberLabel` | Member label text from a verification | VERANTH Pass |
| `VeranthValidationError` | Validation error class (branch on error.code) | Errors and versioning |
| `VERANTH_VERSION` | Package version string | Errors and versioning |
| `VERANTH_API_VERSION` | API contract version string | Errors and versioning |
| `VERANTH_ERROR_CODES` | Frozen list of stable error codes | Errors and versioning |
| `VERANTH_REASON_CODES` | Frozen list of assessment reason codes | Reason codes |
| `AGENT_REASON_CODES` | Frozen list of agent-verification reason codes | Reason codes |
| `PASS_REASON_CODES` | Frozen list of pass-verification reason codes | Reason codes |
| `VERANTH_LIMITS` | Hard input limits enforced by the SDK | client.assessBatch |
| `POLICY_NAMES` | Policy preset names | createVeranthClient |
| `THRESHOLD_KEYS` | Threshold field names | createVeranthClient |
| `ACTION_LABEL` | Plain-language label per action (Traditional Chinese) | Action and display reminders |
| `ACTION_LABEL_EN` | Plain-language label per action (English) | Action and display reminders |
| `VERANTH_LOCALES` | Supported locale codes (`en`, `zh-TW`) | explain |
| `SIGNAL_FIELDS` | All signal field names | client.assessAccount |
| `UNIT_FIELDS` | Signal fields scaled 0-1 | client.assessAccount |
| `COUNT_FIELDS` | Signal fields that are counts/days | client.assessAccount |
| `EVENT_TYPES` | Accepted event type names | Validation functions |
| `FEEDBACK_SOURCES` | Feedback source enum values | Human feedback |
| `HUMAN_LABELS` | Human label enum values | Human feedback |
| `APPEAL_OUTCOMES` | Appeal outcome enum values | Human feedback |
| `AGENT_VERIFICATION_TTL_MS` | Freshness window of an agent verification (5 min) | Agent authorization |
| `PERMISSION_PACKS` | Pass permission pack definitions | VERANTH Pass |
| `COMMUNITY_PRESETS` | Community preset definitions (open/general/strict) | VERANTH Pass |
| `PASS_TYPE` | Pass type identifier string | VERANTH Pass |
| `PASS_VERSION` | Pass format version | VERANTH Pass |
| `PASS_DEFAULT_TTL_DAYS` | Default pass lifetime in days (30) | VERANTH Pass |
| `PASS_MAX_TTL_DAYS` | Maximum pass lifetime in days (90) | VERANTH Pass |
| `PASS_CHALLENGE_TTL_MS` | Challenge/proof freshness window (5 min) | VERANTH Pass |
| `PASS_NEW_OBSERVATION_DAYS` | New-pass observation window in days (7) | VERANTH Pass |
| `PASS_ATTESTATION_MAX_TTL_DAYS` | Maximum identity-attestation lifetime in days (90) | VERANTH Pass |
| `PASS_ATTESTATION_FIELDS` | Fields covered by an attestation signature | VERANTH Pass |
| `isOfficialImpersonationName` | Whether a name matches the official-name word list | VERANTH Pass |
| `isPassId` | Whether a value is a valid pass id | VERANTH Pass |
| `normalizePassId` | NFC-normalize a pass id for revocation matching | VERANTH Pass |

## createVeranthClient(options)

Complete snippet you can run as-is after `npm install veranth` (from a
clone of this repository, import from `"./src/index.js"` instead,
adjusting the relative path to where your script lives):

```js
import { createVeranthClient } from "veranth";

const veranth = createVeranthClient({
  policy: 'balanced',  // 'conservative' | 'balanced' | 'high-recall'
  mode: 'shadow',      // 'shadow' (default, record only) | 'enforce' (apply recommendations)
  failMode: 'closed',  // signup/reward/privilege-escalation flows should use 'closed' (failure -> review, never auto-block); 'open' only for low-risk, availability-first flows
  locale: 'en'         // reason-line language: 'en' (default, English) | 'zh-TW' (Traditional Chinese)
})
```

Policy presets (carried over from the v0.3 dashboard thresholds):

| Preset | Orientation | Synthetic benchmark reference |
|---|---|---|
| conservative | Fewer false flags, limited staff | Precision (share of flagged accounts that really are a problem) 97.2%, Recall (share of real problems caught) 99.4%, Batch (batch review units share) 13.9% |
| balanced | Default, batch review + high-harm first | Precision 96.6%, Recall 100.0%, Batch 14.2% |
| high-recall | During an attack, more challenges and review | Precision 95.6%, Recall 100.0%, FPR 5.1%, Batch 15.6% |

> ⚠️ **Read the 96.6% above honestly**: it is a **synthetic** figure
> measured when problem accounts make up 52% of **labeled** accounts
> (360 total, 330 labeled, 30 ambiguous excluded from precision/recall,
> all flagged as challenges) — it is **not real-world accuracy**. At a
> realistic 1% problem rate the same figures convert to about **21.0%**
> precision, with about 38 of every 1,000 normal newcomers challenged.
> Never quote 96.6% without this base rate; full math in
> `../BENCHMARK.md`.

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
| `confidence` | How much the data supports the judgment, including evidence independence (below); low confidence never blocks |
| `strongEvidence` | Count of independent evidence families scoring >= 0.55 (not reason lines); block gates need >= 3 |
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

**Evidence families (deduplication)**: correlated signals are grouped into
families — automation (cadence/entropy), timing (sync/long-window/lifecycle),
content (similarity/template), goal (coordination/beneficiary), network
(clustering/shared-hash), harm (reports/scope violation), change (behavior
change); identity (age/active days/verification) is trust-side. Inside one
family the second signal adds only 30% of the remaining headroom and the
third 12%, so stacking correlated join traits cannot manufacture strength.
`strongEvidence` counts independent families at >= 0.55, and `confidence`
is scaled by evidence independence: few measured families or only 1-2 strong
families cap confidence below block grade; only >= 3 strong families with
>= 7 measured families can reach it. Join-only evidence still caps at
review — deduplication makes that cap harder to stack past, never easier.
Bot-side batch factor / recheck / feedback / activity behavior is documented
in `../bot/SETUP.md`; those are bot internals, not npm public exports.
Written by Muse.


**Join-only evidence semantics**: if none of the beyond-join axes is
measured — `reportsUpheld`, `scopeViolationScore`, `behaviorChangeScore`,
`beneficiaryConcentration`, `sharedHashClusterSize` all absent — the
evidence is join-time traits only and the recommendation caps at review
(`join-only-evidence-cap`), however raid-like the join pattern looks.
Presence means "your platform actually measured this axis": supplying
any one of those fields, **including a measured 0**, makes the account
no longer join-only. So never fill in a beyond-join field you did not
measure (a defaulted 0 counts as measured and can unlock block);
omit unmeasured fields instead.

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
`errors[]`; valid accounts are assessed together (internally chunked, 1000 per chunk, total limit 20000).
The signal-pipeline example (`examples/signal-pipeline/`) uses this.
Cost: clusters spanning a chunk boundary are invisible; send raid batches in one batch where possible.


Memory cost: chunking bounds the cluster computation per chunk, **not**
total memory. The whole input array, every validated account, and every
assessment are held in memory at once, so a 20,000-account call needs
memory proportional to 20,000 accounts + assessments. For very large
imports, split the input yourself and process/stream the results in
slices instead of relying on one giant `assessBatchSafe` call.

## Validation functions

- `validateAccountSignals(signalsOrAccount)` -> `{ok, errors, value}`
- `validateAccount(input)` -> normalized account or error list.
  Only known account/signal/agent/group fields are read; unknown
  fields are ignored unread (never stored or echoed), no matter how
  many the object carries — enumerating them to warn about typos
  cost O(keys) per call and made a million-key object a CPU
  amplifier. A misspelled field name therefore drops that field
  silently (for signals/agent claims that only lowers
  completeness/trust); check names against the schema/SDK types.
  A private-key-shaped top-level field name (`privateKey`,
  `seedPhrase`, `mnemonic`, ...) still errors loudly. String fields
  reject control, bidi, format, and tag characters (including
  U+2066–U+2069 isolates, U+061C, U+180E, U+00AD, U+034F, and
  U+E0000–U+E007F tags) and lone surrogates. Ordinary emoji pass,
  including a presentation selector (U+FE0E/U+FE0F) immediately
  after a visible character and ZWJ strictly inside an emoji
  sequence (family/profession/flag emoji); a standalone selector
  or a ZWJ splitting letters is rejected. The JSON schemas mirror
  this set and are stricter in one place: they reject ZWJ emoji
  sequences the runtime display-name check accepts, so
  schema-valid implies runtime-valid, not the reverse. An id or
  display name that merely *looks* like a reserved role word after
  confusable folding (Cyrillic-аdmin, ADMIN, adm1n) stays a
  distinct valid id but earns a validation **warning** — compare
  confusable skeletons across your own roster if impersonation
  matters; a finite fold table is a warning aid, not a proof.
  Error paths/messages have CR/LF and other log-unsafe characters
  replaced so a hostile field name cannot forge a log line.
- `validateEvent(event)` -> event type / accountId / timestamp checks.
  Only known event/metadata fields are read; unknown fields are
  ignored unread (never stored or echoed), no matter how many the
  object carries — same enumeration-DoS bound as `validateAccount`
  above. A misspelled field name therefore drops that
  field/metadata silently (less evidence, lower completeness);
  check names against the schema/SDK types, or run
  `schemas/event.schema.json` at your boundary for strict typo
  rejection. A private-key-shaped field name at the top level of
  the event or its metadata (`privateKey`, `seedPhrase`, ...)
  still errors loudly. Wrong-typed known keys are errors.

Event types: `account.created`, `community.joined`, `content.posted`,
`invite.sent`, `reward.claimed`, `report.filed`, `appeal.submitted`, `agent.action`.

## aggregateEvents(events, {now})

Aggregates single-account events into prototype signals and group ids. This is not a feature store;
cross-account signals (shared hash cluster size, network clustering, synchronization) are still computed by the platform.
Metadata holds only already-minimized/hashed values (`hashedNetworkId`, `templateId`,
`targetId`, `verificationLevel`, `inScope`, `reportUpheld`, `appealApproved`, etc.).


Per-account event cap: one `aggregateEvents` call accepts at most
10,000 events (`VERANTH_LIMITS.maxEventsPerAggregate`), and all events
must share one `accountId`. Window longer histories (for example the
most recent 30-90 days) before aggregating instead of sending a
lifetime of events.

## Event export to accounts (signal-pipeline prototype)

- `parseEventsCsv(text)` / `parseEventsJson(text)` -> array of events.
  Required CSV columns: `type,accountId,timestamp`; the only other allowed columns are
  `verificationLevel,hashedNetworkId,templateId,targetId,beneficiaryId,
  syncGroupId,goalGroupId,longWindowGroupId,inScope,reportUpheld,
  appealApproved`; unknown columns or missing required columns throw `VeranthValidationError`
  (with per-column explanations). The CSV `timestamp` cell must be an
  ISO-8601 timestamp string (e.g. `2026-01-01T00:00:00Z`);
  epoch-millisecond numbers are only accepted in JSON/object input,
  not as CSV cell text. Never export raw IP/device id/email; hash first.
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
  Only known record fields are read; unknown fields (free text /
  personal data) are ignored unread and never stored or echoed —
  same enumeration-DoS bound as `validateAccount`. A
  private-key-shaped field name still errors loudly.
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
  shown as self-claimed. Unknown or personal-data fields throw.
  Anyone holding the owner public key can compute `ownerRef` in any
  community — use a different owner key per community to prevent
  linking.
- `createPassChallenge({communityId, action})` -> five-minute
  challenge with a fresh 32-byte random nonce (never caller-chosen;
  passing `nonce` throws); `agent.present(pass, challenge)` ->
  signed real-time proof. Official/admin/system wording anywhere
  in an unattested name is refused at issuance and never allows —
  within the known word list (English, Traditional/Simplified
  Chinese, some Japanese terms; see PASS_SPEC.md for scope — a
  non-match is not a guarantee against impersonation).
- `verifyPassPresentation(pass, proof, {expectedAgentId, communityId,
  action, now, revocations, ownerPublicKey, consumedNonces,
  issuedNonces, trustedAttesters, communityApprovedOfficial,
  firstSeenAt})` — pass `issuedNonces` as an array of **full
  challenge records** `{nonce, communityId, action, agentId,
  issuedAt, expiresAt}` (`issuedAtMs`/`expiresAtMs` millisecond
  numbers accepted instead of the ISO strings) for the challenges
  **your community issued**, stored when you issued each challenge:
  self-minted/pre-signed proofs are then refused
  (`pass-challenge-not-issued`, nonce not consumed). A bare Set or
  array of nonce strings, or a record missing any bound field,
  fails closed as `pass-issued-challenge-unbound` — a nonce alone
  does not bind expiry/community/action/agent, because whoever
  received the challenge could re-sign it later with fresh
  timestamps. Result also carries `officialLikeName` and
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
  member label. **These two helpers default to English**
  (`locale = 'en'`) — pass `'zh-TW'` explicitly for Traditional
  Chinese. (The bot and demo pass the selected language, so their
  cards follow `VERANTH_LOCALE`, English by default.) Pass the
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


Verification inputs that are **required, not optional**:
`revocations` (the community's current revocation list) and
`issuedNonces` (the challenges your community actually issued) must be
passed on every `verifyPassPresentation` call, together with
`consumedNonces`. Omitting any of them fails closed — the result never
earns allow — because without them a revoked pass or a self-minted /
pre-signed proof cannot be distinguished from a genuine one. An empty
array is a valid explicit "none issued"; leaving the option out is
not, and neither is a bare nonce Set (see `pass-issued-challenge-unbound`
above). Migration: when you call `createPassChallenge`, store the
whole challenge plus the `agentId` it was issued for, and pass those
records back — do not store only `challenge.nonce`.
Clock skew: a pass `issuedAt` up to 5 minutes in the future is
tolerated as clock skew; further in the future is rejected. Keep
issuer and verifier clocks NTP-synced rather than relying on the skew
allowance. Tier-2 labels: a tier-2 pass claims binding to the owner's
community account, but unless your community itself verified that
binding (for example it recorded `ownerMemberId` through its own
process), the member label/card must present that member as
**unverified** — do not display tier 2 as proof of who the owner is.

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
Revocation: **`revocations` is required on every verify** (written by
Muse) — pass the current list, an empty array when nothing is revoked.
Omitting it is `invalid` (`agent-revocations-missing`), never a silent
"nothing revoked"; only an explicit `allowMissingRevocationsUnsafe: true`
accepts that risk. Once a verify in this process discovers a credential is
revoked, every earlier verification result/agent object for that
`credentialId` stops protecting immediately, and later verifies with an
empty list still report `revoked`. Across processes, the 5-minute TTL
bounds how long a cached result can outlive a revocation.
**Algorithm binding:** the signing/verification key itself must be
Ed25519. `issueAgentCredential` refuses RSA/ECDSA/Ed448 private keys, and
verify refuses a non-Ed25519 (or small-order Ed25519) issuer public key
(`agent-issuer-key-invalid`) however the credential's `alg` label reads —
an RSA-512 signature is 64 bytes and used to verify under an "Ed25519"
label, and RSA-512 is factorable.


**The agent object is a bearer object — bind it to the account.**
The object `agentFromVerification()` returns carries the protection;
whoever's assessment it is attached to gets that protection. Your
server must attach it only to the exact account/agent it verified
(`expectedAgentId` from your own records), keep it server-side, and
never accept an agent object (or a serialized copy of one) from the
client, move it between accounts, or cache it across actions/time
(5-minute freshness, one scope). Cloning/serializing drops the brand
and the protection with it — that is deliberate, not a bug to work
around by trusting the plain fields.

## explain(assessment, {locale}?) -> string[]

Human-readable explanation lines for admin UIs / audit logs.

**Language:** reason lines are in **English by default**. Set it once
on the client — `createVeranthClient({ locale: 'en' })` (default) or
`createVeranthClient({ locale: 'zh-TW' })` for Traditional Chinese —
and `explain(assessment)` / `client.explain(assessment)` follow the
client locale. Override a single call with
`explain(assessment, { locale: 'zh-TW' })` (or `'en'`). Action and
reason codes stay English in both languages; branch on codes, never
on the human-readable text.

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
Trust (examples): `agent-verified`, `shared-network-autoclear`,
`sparse-benign`, `long-history`, `strong-verification`,
`appeal-approved`, `no-anomaly`.
Neutral (examples): `agent-verified-but-abused`,
`agent-scope-mismatch`, `agent-verification-stale`,
`shared-network-protected`, `ai-assisted-context`,
`agent-declared-only`, `agent-unverified-action`, `signal-conflict`,
`new-account`, `low-data`, `stale-signals`, `assessment-failed`.
(`cluster-member` above is risk normally, but neutral when the only
evidence is a shared hash or the shared network looks benign.)
The full frozen list is exported as
`VERANTH_REASON_CODES` (agent verification: `AGENT_REASON_CODES`,
pass: `PASS_REASON_CODES`).
Also: `agent-credential-shared` (one verified credential used for
several accounts in a batch; only one keeps protection),
`sparse-large-cluster` (sparse-clean allow withheld inside a large
cluster), `join-only-evidence-cap` (join-time traits alone cap at
review), `takeover-recovery-review` (compromised-account
recovery routing), `takeover-suspect-challenge` (established
account, moderate behavior change plus a corroborating anomaly;
soft challenge to re-verify identity; assessment flag
`takeoverSuspect`), and `cluster-peer-evidence` (moderate
coordination inside a large mostly-suspicious cluster; soft
challenge as a batch; assessment flag `clusterPeerEvidence`).
Both flags are additive assessment fields; neither ever blocks
or downgrades a review-qualifying account. Pass verification without the required inputs
returns `pass-revocations-missing` / `pass-issued-nonces-missing`, and
an unbound (bare-nonce or incomplete) issued record returns
`pass-issued-challenge-unbound`; `allowSelfMintedUnsafe:true` is the
explicit, unsafe opt-out for `issuedNonces` only.

## Errors and versioning

- Input errors: `VeranthValidationError` (`code:
  'VERANTH_VALIDATION_FAILED'`), with per-field `{path, message,
  code}` in `errors[]`. Per-field codes: `required`,
  `unknown_field`, `invalid_type`, `invalid_enum`, `invalid_value`,
  `out_of_range`, `too_large`, `duplicate`.
- Configuration errors (invalid policy/mode/failMode/locale/options):
  `TypeError` with `code: 'VERANTH_INVALID_OPTION'`. Other stable
  codes: `VERANTH_ASSESSMENT_FAILED`, `VERANTH_FEEDBACK_STORE_FULL`,
  `VERANTH_DUPLICATE_FEEDBACK`. The frozen list is exported as
  `VERANTH_ERROR_CODES`; branch on `code`, never on message text.
- Version `0.14.0` (`VERANTH_VERSION`): no compatibility promise
  before 1.0; the API may change. A deprecation policy is still to
  be defined.

## Action and display reminders

- `challenge` is a soft-action menu (delayed privileges, rate limits, extra verification, observation period, reward hold),
  not a CAPTCHA; the platform must choose the combination and set deadlines and appeal methods. See `CHALLENGE_MENU.md`.
- `failMode`: signup, reward claims, privilege escalation, and similar flows should use `'closed'` (failure -> review, never auto-block),
  so attackers cannot bypass checks with deliberately bad data; `'open'` only for low-risk, availability-first flows, with error-rate monitoring.
- Always render `explain()` and `reasons[].text` with `textContent`, **never `innerHTML`**:
  reason text may contain user input such as account names, and innerHTML becomes an XSS (executing user input as code) entry point.
- Exporting assessments/reasons to CSV (your own export code, or a
  spreadsheet-bound report): escape every text cell — quote cells
  containing commas/quotes/newlines (doubling inner quotes) **and**
  neutralize spreadsheet-formula leading characters (`=`, `+`, `-`,
  `@`, tab/CR, including after leading whitespace) by prefixing a
  single quote. Account ids already reject formula-leading characters,
  but display names and reason text are user-influenced and can start
  with one; an unescaped export opened in a spreadsheet can execute
  as a formula.

- Synthetic base-rate reminder: Precision 96.6% is the synthetic figure at a 52% problem-account rate **among labeled accounts** (360 total, 330 labeled, 30 ambiguous excluded from precision/recall and all flagged as challenges)
  and is not real-world accuracy; at 1% it converts to about 21.0%, with about 24 of every 1000 newcomers challenged
  (about 19 of them normal people, i.e. about 19 of every 1000 normal newcomers get a soft challenge).
  Hard FP 0.0% (all 3 false flags are soft challenges); rerun with `npm run benchmark`.
  Cite the base rate and FPR alongside any public figure; see `../BENCHMARK.md`.
- Known-rules floor: a farm that reads the rules and dilutes the five coordination signals to about 0.38 or below
  still passes, and at about 0.45 cells of 3 or fewer still pass while cells of 4 or more are challenged
  (measured with old, verified, behaviorally diverse accounts; other signal combinations differ).
  Detection effectiveness drops after weights/thresholds are public; do not present
  synthetic recall as a real-world guarantee (see `../BENCHMARK.md`).
