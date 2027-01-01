# VERANTH Architecture Plan (historical)

> Written by Muse (Built with Muse).

> [Documentation index](docs/INDEX.md) · [README (English)](README.md) · [Traditional Chinese](ARCHITECTURE.zh-TW.md)

> **Historical document.** This is the original planning record from
> 2026-12-26. VERANTH has since been published as open source (Apache-2.0;
> current release v0.14.1). For the current state, `README.md`,
> `BENCHMARK.md`, and `docs/API.md` govern — fields, scope, and status
> statements below may lag the implementation, and on conflict those
> documents and the code win. Ideas floated below such as a paid hosted
> cloud offering were **not adopted**: no payments and no contracts.
> ⚠️ **Stale-status warning (2027-01-01):** the "no hosted service /
> self-hosting only" framing in this historical plan is **out of date**.
> The official hosted bot is live and free on a free host and the
> operator holds its guilds' data (see `docs/OFFICIAL_BOT.md`,
> `docs/PRIVACY.md`, and `SECURITY.md`); self-hosting remains available
> for full control. Nothing below describes the current deployment.

## 0. Conclusions from deep reflection

VERANTH must not become "an impressive-looking dashboard with fake scores inside". The internal-test version must first prove four things:

1. **The judgment logic holds up**: every score decomposes into signals, weights, and reasons.
2. **It does not ban real people carelessly**: with insufficient data or ambiguity, route to challenge or human review, never straight to blocking.
3. **It can tell legitimate AI apart**: an authorized AI agent is not the enemy; unauthorized, coordinated manipulation is the risk.
4. **It catches networks, not just single accounts**: account farms show up in relationships and synchronized behavior, not only in single-account data.

Implementation order is therefore: **data model -> scoring engine -> decision policy -> evaluation method -> interface**. The interface comes last, to avoid building a pretty shell first and forcing logic to fit.

## 1. Problem definition

Platforms face four kinds of accounts every day:

- Normal real users
- Newly registered but legitimate users
- Bots, fake accounts, and coordinated account farms
- AI agents: some authorized by real people, some unauthorized or impersonating real people

VERANTH's job is not to declare "this is a bot", but to answer:

- How trustworthy is this account?
- How automated is it?
- Is it acting in coordination with other accounts?
- What level of identity assurance does it have?
- If it is an AI agent, who authorized it, what may it do, when does it expire, and can it be revoked?
- Should the platform next allow, challenge-verify, human-review, or block?
- Why? Is the evidence sufficient? How does a misjudged account appeal?

### Non-goals

- No CAPTCHA
- No KYC / identity-document verification
- No face, iris, or other biometrics
- No public shaming or labeling of accounts
- No claim of 100% detection
- The internal-test version connects to no real platform, collects no real people's data, and uploads nothing

## 2. Core user flows

### Admin review

1. The admin sees pending accounts and risk summaries.
2. Opening an account shows scores, reasons, relationship network, and historical signals.
3. The system recommends allow/challenge/review/block; the admin can override.
4. Every decision is written to the audit log.

### Attack scenario simulation

1. Choose a scenario: normal community, Discord raid, giveaway farm, authorized agent group.
2. The system generates or loads synthetic accounts.
3. Adjust thresholds and see false positives, misses, and action changes in real time.

### Appeals

1. A flagged account files an appeal.
2. The admin reviews the original reasons and supplementary evidence.
3. Approve or reject the appeal; the result writes back to trust state and leaves a record.

### Import / export

1. Import JSON account signals locally.
2. The system validates format, scores, and shows errors.
3. Export JSON/CSV review reports. All done locally.

## 3. Data model

### Account

- `id`: platform-internal account ID
- `displayName`
- `createdAt`
- `platform`: discord / forum / web / marketplace, etc.
- `verificationLevel`: none / email / phone / oauth / community-vouched, etc.
- `declaredType`: human / agent / unknown (only a declaration, not a fact)

### SignalEvent

Account behavior events, such as signup, posting, commenting, joining a community, inviting, claiming rewards, being reported, appealing.

- `accountId`
- `type`
- `timestamp`
- `metadata`: only the minimum data needed for judgment

### AccountSignals (scoring input)

- Account age and activity history
- Activity cadence regularity
- Content similarity
- Shared device/IP hash clusters
- Relationship-network clustering
- Verification level
- Behavior diversity / entropy
- Report and appeal history
- Agent authorization state and scope

Privacy principle: devices and IPs are used only as salted-hash cluster identifiers, never stored raw; the internal-test version uses synthetic data only.

### AgentAuthorization

- `principalId`: the authorizing person or organization
- `agentId`
- `scopes`: the range of actions it may perform
- `expiresAt`
- `revokedAt`
- `proofLevel`: self-declared / platform-verified / cryptographically-signed

Key point: **declaring yourself an authorized agent does not count**; proof levels must be distinguished.

### Cluster

A group of accounts that may be acting in coordination, plus the evidence forming the cluster: shared hashes, synchronized activity, content similarity, relationship density.

### Assessment (scoring output)

- `trustScore` 0-100
- `automationRisk` 0-100
- `coordinationRisk` 0-100
- `identityAssurance` 0-100
- `agentAuthorization`: none / declared / verified / revoked / expired
- `confidence` 0-100: whether the data suffices to support the judgment
- `reasons[]`: reason codes, explanations, direction of impact, and strength
- `recommendedAction`: allow / challenge / review / block

### Decision / Appeal / AuditEvent

- The admin's final decision and override reason
- Appeal state, supplementary evidence, review outcome
- Audit records for all important actions

## 4. Scoring architecture

Scoring is split into four layers, avoiding a single black-box total:

### Layer 1: signal normalization

Convert raw signals into comparable 0-1 features and mark missing data. Missing data does not mean guilt; it only lowers confidence.

### Layer 2: sub-scores

- **Automation Risk**: overly regular cadence, low behavior diversity, abnormal activity times, etc.
- **Coordination Risk**: cluster size, synchronization, content similarity, shared hashes, relationship density.
- **Identity Assurance**: account age, verification level, community vouching, stable history.
- **Abuse History**: upheld reports, violations, appeal outcomes.

### Layer 3: trust synthesis

Trust Score is a weighted synthesis of sub-scores, with protection rules:

- An authorized agent with sufficient proof level is not heavily penalized for automation itself.
- Only high coordination risk with high confidence can reach blocking.
- With low confidence, the maximum action is challenge or review, never direct blocking.
- No single signal can decide a block alone; multiple signals must corroborate each other.

### Layer 4: decision policy

Scenario thresholds turn scores into actions:

- `allow`: low risk or clearly authorized
- `challenge`: extra verification needed
- `review`: ambiguous or insufficient data
- `block`: high coordination, high automation, high confidence, corroborated by multiple pieces of evidence

Every decision must include reasons. No reasons, no score.

## 5. Clusters and relationship graph

The internal-test version uses explainable graph methods, not a black-box model first:

- Nodes: accounts
- Edges: shared hashes, content similarity, synchronized activity, invite relationships, interaction relationships
- Edge weights: evidence strength
- Clusters: candidate clusters found via connected components and weight thresholds
- Display: relationship graph and list dual views; on small screens, list first, graph secondary (responsive layout implemented; not yet tested on a real phone or with a screen reader)

A production version can later evaluate community-detection algorithms and graph models, but explainable evidence must be retained.

## 6. Evaluation method

The internal-test version uses synthetic data with known labels, validating logic only and claiming no real-world accuracy.

### Synthetic populations

- Normal real users
- Newly registered legitimate users
- Lone spam bots
- Coordinated fake-account farms
- Authorized AI agents
- Unauthorized AI agents
- Ambiguous accounts

### Metrics

- Precision: share of flagged accounts that really are a problem
- Recall: share of problem accounts caught
- False Positive Rate: share of real people falsely flagged
- Authorized-agent false-ban rate
- Share of ambiguous accounts routed to review rather than blocking
- Score calibration: whether high risk scores really correspond to high problem rates

### Acceptance thresholds (internal test)

- Normal real users and authorized agents are not directly blocked.
- Coordinated farm clusters are clearly flagged with cluster evidence identified.
- Ambiguous cases go to challenge/review, not hard bans.
- Every action has a readable reason.
- Rerunning the same data at the same evaluation time, with the same
  configuration and version, gives identical results (deterministic
  given the clock). Time-dependent checks — credential expiry and
  verification freshness — can legitimately change a result as time
  passes, so "same data, later" is not guaranteed identical.
- Fully offline, no data exfiltration, responsive layout for small and large screens (real-phone and screen-reader testing not yet done — do not claim it as verified).

## 7. Internal-test system architecture

A single `index.html`, but internally modular:

1. **Synthetic Data**: fixed-seed generation of synthetic accounts and labels.
2. **Scoring Engine**: pure-function scoring; signals in, Assessment out.
3. **Graph Engine**: builds edges, finds clusters, computes coordination evidence.
4. **Policy Engine**: thresholds and action decisions.
5. **Evaluation**: metrics and scenario simulation.
6. **State / Audit**: review, appeals, overrides, and records.
7. **Import / Export**: local JSON import, JSON/CSV export.
8. **UI**: dashboard, account list, details, relationship graph, scenario controls.

### Offline decision

The internal-test version is recommended **fully offline**: no CDN, no external images, no tracking. A trust product should not secretly phone home, and local testing is most reliable this way. Icons use inline SVG; styles use hand-written CSS.

This deliberately differs from the usual Tailwind/Lucide CDN habit for websites; if the user prefers a CDN version, it can be adjusted.

## 8. Future production architecture (out of internal-test scope)

- SDK/API: website, Discord, and forum plugin integration
- Event Ingestion: receiving signup and behavior events
- Feature Store: account features and history
- Graph Service: cross-account relationships and clusters
- Scoring Service: rules + models, retaining reason output
- Policy Engine: per-platform thresholds and actions
- Dashboard / Appeal: admin review and appeals
- Shared Intelligence: privacy-friendly cross-community risk intelligence
- Open Core: engine, SDK, plugins, and benchmark open-sourced
- Cloud: real-time intelligence, advanced models, and hosted admin as paid offerings

Before production, additionally handle: multi-tenant isolation, permissions, data retention, encryption, auditing, abuse prevention, platform API terms, and regional privacy laws.

## 9. Security, privacy, and false-positive risk

- Data minimization: collect only signals needed for judgment.
- Hashed identifiers: device/IP raw values are not stored; salted per tenant.
- Retention periods: signals and records need expiry and deletion mechanisms.
- False-positive protection: no blocking on low confidence, appeals mandatory, admins can override.
- System abuse: prevent anyone from using VERANTH to mass-label or harass accounts.
- Rule leakage: layer the open-source core apart from private cloud signals, so attackers cannot bypass purely by the rules.
- Legal risk: a score is a risk recommendation, not a verdict of fact; copy and contracts must say so clearly.

## 10. Implementation phases and gates

### Phase A: architecture confirmation (current)

The user confirms this architecture and the key trade-offs.

### Phase B: engine first

Synthetic data, scoring engine, clusters, policy, evaluation metrics; write test cases for representative accounts first.

### Phase C: interface

Dashboard, list, details, relationship graph, scenario simulation, appeals, import/export. Black-and-white, understated, minimal, responsive.

### Phase D: self-verification

Logic tests, scenario tests, offline tests, small/large-screen layout checks (real phone and screen reader still untested), no black screen, no broken images, metric reporting.

### Phase E: user internal test

Deliver local files and a test checklist; iterate on feedback.

### Phase F: talk about uploading only after completion

Only once the user confirms completion do we discuss GitHub, website, open-source scope, and trademark/domain registration.

## 11. Trade-offs needing user confirmation

Recommended defaults below; the user may change them:

1. **First scenario**: simulate Discord community + website signup together; do not lock into a single platform.
2. **Offline first**: fully offline single file, no CDN.
3. **Threshold attitude**: conservative; do not ban real people carelessly; ambiguity goes to review.
4. **Data**: synthetic data first to validate logic; do not touch real people's data.
5. **Uploading**: discuss only after completion and user confirmation.
