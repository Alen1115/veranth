# VERANTH Developer Integration

> Written by Muse (Built with Muse).

> [Documentation index](INDEX.md) · [README (English)](../README.md) · [Quickstart](QUICKSTART.md) · [Traditional Chinese](DEVELOPER.zh-TW.md)

> Open source (Apache-2.0, v0.14.2): published on npm as `veranth` (`npm install veranth`), no hosted API, calibrated on synthetic data.
> The goal is to prove that "an external developer can integrate locally in 10 minutes and get explainable scores",
> not to claim production readiness. Start with **shadow mode (recommendations only: record them, enforce nothing)**; do not start by banning people.
>
> **Honest limits**: synthetic metrics are not real-world accuracy (96.6% is the
> synthetic figure at a 52% problem-account rate among labeled accounts; at a realistic 1% rate it converts to about 21.0%, and about 19 of every 1000
> normal newcomers get a soft challenge). A farm that dilutes the five coordination signals (to about 0.38 or below) still passes, and at about 0.45 cells of 3 or fewer still pass while cells of 4 or more are challenged (old, verified, diverse accounts; other combinations differ) — it can still
> slip through (known-rules floor). Integration order: shadow recording -> `recordFeedback` against
> admin decisions -> inspect false-flag slices (which normal people get flagged) -> only then discuss enforce (actually applying actions).

## 0. Prerequisites

- Node.js 20 or later (built-in modules only, zero external dependencies, no `npm install` needed)
  - Windows: download the LTS installer from nodejs.org and click through; then open PowerShell and run `node --version` to confirm.
  - After cloning (below), right-click empty space in the folder and choose "Open terminal here" (or `cd` to the folder in PowerShell), then run the commands below.
- This project, cloned from GitHub (no zip download needed):

```bash
git clone https://github.com/Alen1115/veranth.git
cd veranth
```

## 1. Run tests and examples (2 minutes)

```bash
npm test
npm run examples
```

The five examples demonstrate website signup, Discord join (mock = fake-data demo, no token needed),
agent authorization credentials (issue / verify / revoke / out-of-scope), the signal pipeline (event CSV/JSON to signals),
and VERANTH Pass (three AIs enter a community; `npm run example:pass`).
Pass notes for integrators: a pass is only for a Discord **bot
account** in the bot flow (regular accounts never take the Pass
path; not yet validated end to end on real Discord); attestations
bind the exact agent name and permission pack (`agentDisplayName`
+ `permissionPack` required when signing — no transplanting to a
bigger pack or a renamed agent); challenges are community-issued
with fresh random nonces (never caller-chosen) and verifiers
must pass `issuedNonces` as full challenge records
(`{nonce, communityId, action, agentId, issuedAt, expiresAt}` —
a bare nonce Set fails closed as `pass-issued-challenge-unbound`)
so self-minted/pre-signed proofs are refused; names matching the official-name word list (English,
Traditional/Simplified Chinese, some Japanese terms — scope in
PASS_SPEC.md) anywhere never allow unattested, and a non-match is
not a guarantee against impersonation.
Full guide: [VERANTH_PASS.md](VERANTH_PASS.md).

## 2. Minimal integration (3 minutes)

Save this as an `.mjs` file in the project root and run it (`./src/index.js` is relative to the project root):

Using the npm package in your own project instead? Run `npm install veranth`
and change only the import line to `from "veranth"` — everything else in
this example is identical. Honestly, the npm package is the **SDK only
(no bot, no examples, no demo pages)**; for those, download the whole
repository.

```js
import { createVeranthClient, explain } from './src/index.js'; // npm: from "veranth"

const veranth = createVeranthClient({
  policy: 'balanced',   // conservative | balanced | high-recall
  mode: 'shadow',       // start in shadow: record recommendations, enforce nothing
  failMode: 'closed',   // signup/reward flows should use closed: failure -> review (never auto-block); open only for low-risk flows
  locale: 'en'          // reason-line language: 'en' (default) | 'zh-TW'
});

const assessment = veranth.assessAccountSafe({
  id: 'user-123',
  platform: 'web',
  declaredType: 'human',
  signals: {
    accountAgeDays: 0,
    activeDays: 1,
    cadenceRegularity: 0.3,      // 0-1, higher = more machine-like rhythm
    contentSimilarity: 0.15,     // 0-1, content similarity to other accounts
    sharedHashClusterSize: 1,    // shared device/IP hash cluster size (after hashing)
    networkClustering: 0.2,      // 0-1, relationship-network clustering
    verificationLevel: 'email',  // none|email|phone|oauth|community
    behaviorEntropy: 0.75,       // 0-1, behavior diversity
    syncScore: 0.1,              // 0-1, synchronized activity
    reportsUpheld: 0,
    dataCompleteness: 0.55,      // missing data only lowers confidence; it does not prove guilt
    dataFreshness: 0.95
  }
});

console.log(assessment.recommendedAction); // allow | challenge (verify more first) | review (admin looks personally) | block (block recommended)
console.log(assessment.effectiveAction);   // always allow in shadow mode
console.log(explain(assessment).join('\n')); // client locale ('en' default)
// One-off override: explain(assessment, { locale: 'zh-TW' })
```

**Language:** reason lines are English by default
(`createVeranthClient({ locale: 'en' })`, or omit it); use
`locale: 'zh-TW'` for Traditional Chinese, or override one call with
`explain(assessment, { locale: 'zh-TW' })`. Codes stay English.

## 3. Batches and clusters (raids / giveaway farms)

Coordination is invisible one account at a time; scoring a batch together reveals clusters and the batch review queue:

```js
const batch = veranth.assessBatch(accounts); // accounts: AccountInput[]
console.log(batch.summary);      // allow/challenge/review/block counts
console.log(batch.clusters);     // clusters, evidence, clusterRisk
console.log(batch.reviewQueue);  // admins review "units", not account by account
```

Cluster evidence comes from shared group ids (hash first; never send raw IP/device ids):

```js
import { hashIdentifier } from './src/index.js';
// The salt (the secret string protecting the hash) is a per-tenant secret; keep it in a secret manager, never hard-code it
const hashGroup = hashIdentifier(rawIp, { salt: process.env.VERANTH_HASH_SALT, purpose: 'ip' }); // HMAC-SHA256, purpose domain-separates ip/device/email hashes
```


Two batch semantics to get right:

- **Join-only cap**: when none of `reportsUpheld`,
  `scopeViolationScore`, `behaviorChangeScore`,
  `beneficiaryConcentration`, `sharedHashClusterSize` is present, the
  evidence is join-time traits only and recommendations cap at review.
  Supplying any one of them — **including a measured 0** — counts as
  "measured beyond join" and can unlock block. Never fill an
  unmeasured beyond-join field with a default 0; omit it.
- **`assessBatchSafe` memory**: chunking (1,000/chunk, 100,000 total)
  bounds per-chunk cluster work, not memory — inputs, validated
  accounts, and all assessments live in memory at once. Split very
  large imports yourself and stream results out in slices.

## 4. Events to signals (prototype)

If your platform already has an event stream, the prototype aggregator converts single-account events into signals;
cross-account signals (shared hash cluster size, network clustering, long-window coordination) are still computed by the platform.

```js
import { aggregateEvents } from './src/index.js';

const { signals, groups } = aggregateEvents([
  { type: 'account.created', accountId: 'user-123',
    timestamp: '2026-12-01T00:00:00Z',
    metadata: { verificationLevel: 'email', hashedNetworkId: hashGroup } },
  { type: 'content.posted', accountId: 'user-123',
    timestamp: '2026-12-20T00:00:00Z',
    metadata: { templateId: 'promo-a', targetId: 'reward:x' } }
]);
const assessment = veranth.assessAccountSafe({ id: 'user-123', signals, groups });
```

Event types: `account.created`, `community.joined`, `content.posted`,
`invite.sent`, `reward.claimed`, `report.filed`, `appeal.submitted`, `agent.action`.

If you only have an event export and no signals yet, use the signal-pipeline prototype (unvalidated on real data):
`parseEventsCsv` / `parseEventsJson` parse the export -> `eventsToAccounts`
aggregates per account (unmeasurable signals are omitted and listed in `report[].missingSignals`;
omission only lowers confidence, it does not prove innocence) -> `assessBatchSafe` scores the batch. Run
`npm run example:signals` directly, or with your own file:
`node examples/signal-pipeline/index.js my.csv`. CSV requires
`type,accountId,timestamp`; hash identifiers first and never export raw IP/email;
wrong columns error out and stop rather than computing garbage.
Hard caps apply during the scan: 32 MiB text, 50,000 rows, 1,000
accounts, 4,096 chars/field, fields/row capped at the known
columns (`too_large`); window bigger exports. Expected output and error cases:
example 4 in `../examples/README.md`.


Per-account cap: `aggregateEvents` takes at most 10,000 events for
one account per call (`VERANTH_LIMITS.maxEventsPerAggregate`); window
long histories (e.g. last 30-90 days) before aggregating.

## 5. Agent authorization

Legitimate AI agents should not be treated as farms; declarations do not count — verify identity, signature, scope, expiry, and revocation, per action:

```js
import { createAgentIssuer, agentFromVerification } from './src/index.js';

const issuer = createAgentIssuer(); // prototype: keys in memory, no registry/rotation/HSM (dedicated key-storage hardware)
const credential = issuer.issue({
  principalId: 'principal-alice', agentId: 'agent-1',
  scopes: ['reply', 'schedule'],
  expiresAt: new Date(Date.now() + 180 * 86400000).toISOString()
});
// expectedAgentId is REQUIRED: the agent id YOUR server expects for
// this account. Never copy it from the credential — that would let a
// credential issued to another agent be replayed here. Missing is
// invalid (agent-expected-id-required); mismatch is invalid
// (agent-id-mismatch). Old calls without it now fail closed.
// revocations is REQUIRED too (written by Muse): pass the current
// list, [] when nothing is revoked. Omitting it is invalid
// (agent-revocations-missing), never a silent "nothing revoked".
const verification = issuer.verify(credential, {
  scope: 'reply', expectedAgentId: 'agent-1', revocations: [] });
// verification.status: verified | declared | expired | revoked | out-of-scope | invalid | none
const assessment = veranth.assessAccount({
  id: 'agent-1', declaredType: 'agent', signals,
  agent: agentFromVerification(verification), // pass the object itself
  requestedScope: 'reply' // the action being assessed; engine judges scope
});
```

Rules that keep the binding meaningful:

- One verification protects **one scope for 5 minutes**
  (`AGENT_VERIFICATION_TTL_MS`). Re-verify per action; a cached result
  reused for another scope (`agent-scope-mismatch`) or after 5 minutes
  (`agent-verification-stale`) is downgraded to `declared`.
- The engine judges out-of-scope from `requestedScope` itself; you do
  not need to raise `scopeViolationScore` by hand for that.
- Pass a fresh `revocations` list on every verify. Once a verify in
  this process finds a credential revoked, earlier cached results for
  that credential stop protecting immediately; across processes the
  5-minute TTL bounds the window.

Full example: `node examples/agent-authorization/index.js`.

## 6. From shadow to enforce

1. **Shadow (default)**: record `recommendedAction` and reasons; compare against admins' actual decisions.
2. Inspect false-positive slices: are shared-network real users, AI-assisted real users, or new users being challenged en masse?
3. Tune the policy preset: `conservative` for fewer false flags, `high-recall` for more review during an attack.
4. Only after confirming appeal and human-override processes exist, switch to `mode: 'enforce'`,
   and enforce only challenge/review first; reserve block for multi-evidence, high-confidence cases.

## 7. Common mistakes

- Sending raw IP/email/device ids -> `hashIdentifier` first; send only group ids.
- Describing the Risk Score as "X% likely a fake account" -> it is a ranking score, not a probability.
- Starting with enforce + block -> shadow first, keep an appeal channel.
- Scoring single accounts to catch farms -> use `assessBatch` for clusters and the batch queue.
- Letting agents self-declare authorization -> verify signature and scope; declarations earn no protection.
- Verifying without `expectedAgentId`, or copying it from the credential -> the id must come from your server's expectation for the account, or another agent's credential replays cleanly.
- Caching a verification result across actions/time -> it binds one scope for 5 minutes; re-verify per action and set `requestedScope`.
- Feeding client-supplied JSON straight into assessment -> signals and agent state must be computed/verified by your backend.
- Rendering `explain()` / reason text with `innerHTML` -> always `textContent`, to avoid XSS (executing user input as code).
- Using `failMode: 'open'` for signup/reward flows -> bad data gets allowed; use `'closed'` to route to review.
- `hashIdentifier` complaining the salt is too weak -> salts need 16+ characters with character diversity
  (32+ random characters in a secret manager recommended); a single repeated character is rejected.
- `assessBatch` complaining about more than 1000 -> split the batch, or use `assessBatchSafe` chunking
  (but cross-chunk clusters become invisible; keep raid batches in one batch where possible).
- Duplicate ids / bad records failing the whole batch -> `assessBatch` is all-or-nothing;
  for per-record fallback (bad records go to review, never random bans), use `assessBatchSafe` and inspect `errors[]`.
- Seeing recommended block but effective allow and assuming it is broken -> that is shadow mode; compare against admin decisions with `recordFeedback` first; do not rush to enforce.
- Attaching the `agentFromVerification()` object to a different account, accepting one from the client, or caching it -> it is a bearer object: protection follows the object. Bind it server-side to the exact verified account/agent, one scope, 5 minutes.
- Exporting assessments/reasons to CSV without escaping -> display names/reason text can start with `=`, `+`, `-`, `@` (formula injection in spreadsheets) or contain commas/quotes/newlines. Quote cells and prefix formula-leading text with a single quote.

More: `API.md`, `PRIVACY_SECURITY.md`, `../schemas/`.
