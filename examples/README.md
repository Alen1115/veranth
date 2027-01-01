# Examples: How to Run Them and What to Expect

> Written by Muse (Built with Muse).

> [Documentation index](../docs/INDEX.md) · [Quickstart](../docs/QUICKSTART.md) · [Developer integration](../docs/DEVELOPER.md) · [繁體中文](README.zh-TW.md)
> Everything here is mock / synthetic data: no tokens, no network, and nobody
> actually gets banned. The default is shadow mode (recommend only, never
> enforce). Output is written in plain language, with the English code in
> parentheses for developers to cross-reference (allow, challenge = extra
> verification first, review = a moderator looks personally, block = block
> recommendation); general readers can ignore the codes. **Language:
> English by default** — set `VERANTH_LOCALE=zh-TW` before running for
> Traditional Chinese (`VERANTH_LOCALE=en` or unset is English; the same
> switch applies to the bot mock test, `node bot/mock-test.js`). Every
> example ends with a "✅ done" line plus a next step, in the selected
> language — seeing it means it worked. Written by Muse.

## How to run

Prerequisite: Node.js 20+, run from the project root (the level with
`package.json`); no `npm install` needed.

```powershell
# Windows PowerShell (Shift+right-click in an empty part of the folder, "Open in Terminal")
npm run examples          # run all five
npm run example:web       # website signup only
npm run example:discord   # Discord joins only (mock)
npm run example:agent     # agent authorization only
npm run example:signals   # signal pipeline only (event CSV -> signals -> batch recommendations)
npm run example:pass      # VERANTH Pass only (three AIs enter a community)
```

The commands are the same on macOS/Linux. If Chinese text renders as garbled
characters, run `chcp 65001` first or use Windows Terminal.
**Language switch:** output is English by default. For Traditional
Chinese, set `VERANTH_LOCALE=zh-TW` first — PowerShell
`$env:VERANTH_LOCALE="zh-TW"; npm run examples`; bash
`VERANTH_LOCALE=zh-TW npm run examples`. `VERANTH_LOCALE=en` (or
unset) is English. The bot mock test uses the same switch:
`VERANTH_LOCALE=zh-TW node bot/mock-test.js`.
Switching the run mode (only affects the examples' mock actions; still fake data):
PowerShell `$env:VERANTH_MODE="enforce"; npm run example:web`;
bash `VERANTH_MODE=enforce npm run example:web`.

## Expected output (excerpted from a real run; re-verified on v0.14.0, 2027-01-01)

Numbers may differ slightly with random salts/timestamps; the **direction of
each recommendation** should match. Seeing "suggested block suggestion /
effective allow" is recommend-only mode working as intended, not a bug.
The programs print **English by default**; set `VERANTH_LOCALE=zh-TW` for
Traditional Chinese with English action codes (see the
[Traditional Chinese examples README](README.zh-TW.md) for that output).

### 1. Website signup `example:web`

Shows: a recommendation at signup time, HTTP returning only `next` (no scores
or reasons), and bad input returning 400 without creating an account.

```text
--- Normal human ---
HTTP 201 → create the account (create-account) (suggested allow (allow) / effective allow (allow))
  trust 82.4 | automation (higher = riskier) 15.7 | coordination risk (higher = riskier) 2 | identity assurance 84 | confidence 60

--- New legitimate user ---
HTTP 201 → create the account (create-account) (suggested allow (allow) / effective allow (allow))

--- Suspected coordinated signup (single-account view) ---
HTTP 201 → create the account (create-account) (suggested block suggestion (block) / effective allow (allow))
  trust 36 | automation (higher = riskier) 88.1 | coordination risk (higher = riskier) 89.2 | identity assurance 8.6 | confidence 78.7
  [risk] Shares the same device/network exit with 13 other accounts (compared by hash; raw values are not stored). (shared-hash)
  [risk] Long-window cumulative evidence is high (88): shared goal, beneficiary concentration, template family, or lifecycle sync corroborate each other. (cumulative-evidence-v03)

--- Bad input (demo: 400, no account created) ---
HTTP 400 → ask them to fix the input (no account created) (fix-request) (suggested admin review in person (review) / effective allow (allow))
```

### 2. Discord joins `example:discord` (the wedge scenario)

Shows: joining one by one hides coordination; **batch scoring** reveals the
cluster, the moderator reviews just 1 unit, and real people on a shared
network aren't punished by association.

```text
--- Raid batch (12 coordinated accounts + 2 shared-network humans) ---
Batch summary: 14 accounts → allow 2, extra verification 0, admin review 0, block suggestion 12; 1 cluster(s), admins review 1 unit(s) (not 14 people one by one)
Cluster cluster-f530f672c53ee8e5bfe5e5da84a7fb5a: 14 accounts, cluster risk 76.9 (0-100, higher is riskier), evidence: long-window coordinated activity, shared device/IP hash, shared goal/task window, similar content, synchronized activity; in-cluster actions: allow 2, extra verification 0, admin review 0, block suggestion 12 (per account, no group punishment)
Batch review queue (admins review units, not accounts):
  cluster unit cluster-f530f672c53ee8e5bfe5e5da84a7fb5a (14 accounts, review priority 52.5, higher first)
Shared-network humans (not punished by association): dorm-real-1=allow (allow), dorm-real-2=allow (allow)
  [shadow: suggestion only] member-normal: suggested allow (allow); nothing was actually done
```

(The cluster id is derived from the member account ids, so a different
batch shows a different id.)

### 3. Agent authorization `example:agent`

Shows: issuing/verifying/revoking authorization credentials; in-scope
automation isn't heavily penalized, out-of-scope behavior loses protection.
(Prototype key management — do not ship as-is.)

```text
--- In-scope action: reply ---
Verification: authorization proven (verified), authorization at assessment: verified → suggested allow (allow) (trust 83.8, higher is better)
  [risk] Activity cadence is overly regular (0.85), unlike natural use. (cadence-regular)
  [trust] AI agent authorization is proven (principal principal-alice, requested scope reply); automated action inside the authorized scope is not penalized. (agent-verified)

--- Out-of-scope action: transfer-funds (not authorized) ---
Verification: outside the authorized scope (out-of-scope), authorization at assessment: out-of-scope → suggested extra verification first (soft, no block) (challenge) (trust 83.8, higher is better)
```

### 4. Signal pipeline `example:signals`

Shows: aggregating an event export (CSV/JSON) into account signals, then
batch-scoring them. This is a prototype pipeline for integrators who "only
have event logs, no signals yet"
(`parseEventsCsv` / `parseEventsJson` -> `eventsToAccounts` -> `assessBatchSafe`),
**not validated on real data**; signals that can't be measured are simply
omitted, lowering completeness and confidence — never fabricated. The
export is judged as of its own latest event unless you pass a later
reference time in code, so the bundled demo does not drift as calendar
time moves on.

```text
VERANTH signal pipeline example: 365 events → 11 accounts (shadow mode: recorded only, nothing enforced)
  dorm-1: 32 events, shared-hash cluster size 3 (accounts sharing one hashed network id), missing: beneficiary concentration, scope violation score, network clustering, sync activity
  farm-1: 39 events, shared-hash cluster size 6 (accounts sharing one hashed network id), missing: scope violation score, network clustering, sync activity
Suggested actions (shadow mode: everyone is effectively allowed; compare with human decisions first):
  dorm-1: allow (allow) (trust 81 higher is better, confidence 44.2, data completeness 0.62) — Account age 656 days, with a long stable history.
  farm-1: extra verification first (soft, no block) (challenge) (trust 61.7 higher is better, confidence 58.1, data completeness 0.65) — Behavior diversity is low and the pattern is single-track, like following one template.
  new-1: extra verification first (soft, no block) (challenge) (trust 54 higher is better, confidence 4, data completeness 0.08) — The account is very new (0 days) with little history; new does not mean guilty.
Summary: 11 accounts → allow 4, extra verification 7, admin review 0, block suggestion 0; 2 cluster(s).
Batch review units: 0 (no group needs batch review in this export)
```

Three things to take away: the shared-network dorm accounts are allowed (no
guilt by association); the farm accounts get a soft challenge for one-note
behavior (not a ban); and the data-poor new account has confidence of only 4,
so it gets challenged rather than judged harshly.
To use your own data: `node examples/signal-pipeline/index.js my.csv`
(or `my.json`). Required CSV columns are `type,accountId,timestamp`; the only
other allowed columns are those in the bundled `events.csv` header.
Identifiers must be hashed first — **never export raw IPs / device ids /
emails** — and wrong columns error out immediately (see the error cases below).

### 5. VERANTH Pass `example:pass`

Shows: one evening, three AIs try to enter one Discord community. A
tier-2 helper whose authorization is proven but who has no behavior
record yet is restricted for observation first; a fake
"free giveaway assistant" with only a claim and a screenshot, trying
to DM links, is blocked; twenty genuine same-owner tier-1 passes are
verified one by one, then restricted as a coordinated pattern (in the
bot, the first one or two same-owner joins may be allowed before the
pattern triggers at 3+ within 10 minutes, with a retroactive alert;
a slow drip can evade it). Then an honest appeal scene (a real new
human flagged by mistake, admin allows after appeal), a self-claimed
tier-3 identity shown as self-claimed next to an attested one,
and a separate pass for the same kind of helper verifying on a web
forum — one pass per community. Cards print in the selected
language (English by default; `VERANTH_LOCALE=zh-TW` for Traditional
Chinese); the member label and buttons are text for the
admin to apply manually. A pass proves authorization, not behavior.
Guide: [../docs/VERANTH_PASS.md](../docs/VERANTH_PASS.md); spec:
[../docs/PASS_SPEC.md](../docs/PASS_SPEC.md).

```text
Guide Helper is an authorized AI, bound to one community; the owner member account is not verified (any ownerMemberId in the registry was recorded by an admin, not proven to be the owner).
May: reply in public, answer when mentioned, post links in public channels. May not: send direct messages, proactively mention members. At most 5 actions per minute.
Authorization proven, but there is no behavior record yet: restrict and observe.
Recommendation: Restrict first. The admin makes the final call.
Free Giveaway Helper claims to be authorized, but that was not proven. … Recommendation: Block.
Verified one by one: 20/20 passes and real-time proofs check out. … Recommendation: Restrict first.
```

## Error cases (try them on purpose; confirm it never bans anyone by accident)

| Scenario | Actual behavior (real run, 2026-12-30) | In plain language |
|---|---|---|
| Website signup sends bad input | HTTP 400 -> `fix-request`, no account created, recommendation: review | Bad data goes to a human; not auto-blocked, not waved through |
| `web-signup --serve` without `VERANTH_HASH_SALT` set | Refuses to start (exit 1) and explains a random salt of 32+ characters is required | No secret key, no server — so hashes can't be reversed |
| Signal-pipeline CSV has a wrong column | Reports `unknown column` plus the missing required columns (exit 1); produces no recommendations | Wrong columns stop the run; no guessing, no forced scoring |
| Signal-pipeline file path is wrong | Reports `ENOENT` (exit 1) | Check the path first; the engine isn't broken |
| Switching to `VERANTH_MODE=enforce` | Only affects the examples' mock action records; still fake data | The examples never actually ban anyone; real integrations also start in shadow |
| Agent credential expired / revoked / out of scope / tampered | Protection lapses; action escalates to challenge/review (see example 3) | Claims don't count; any failed check means no authorization protection |

## Where do the signal numbers come from? (Not magic numbers)

The signals in examples 1–3 (`cadenceRegularity: 0.9` and the like) are
**hand-written synthetic assumptions**, simulating a state where "the platform
has already computed signals from events." Example 4 is a signal-pipeline
prototype that can aggregate an event export into some signals, but
cross-account signals (long-window coordination, beneficiary concentration,
etc.) mostly still have to be computed by the platform itself, and the
pipeline has not been validated on real data — synthetic examples running
smoothly doesn't mean a real community would be scored accurately. At a
realistic 1% rate, converted precision is about 21.0% (96.6% is at 52% of labeled accounts; 30 ambiguous excluded from precision/recall, all flagged), and roughly 38 of every
1,000 normal new members get a soft challenge; a farm that suppresses
coordination signals or splits into small clusters may still slip through
(the known-rules floor). So the integration order is always: shadow first and
compare against moderator decisions, then talk about enforce.
For field definitions and estimation guidance, see
[../docs/DEVELOPER.md](../docs/DEVELOPER.md) and
[../schemas/account-signals.schema.json](../schemas/account-signals.schema.json).

Supplement (re-run and updated on v0.14.0, 2027-01-01): 96.6% is the synthetic figure at 52% of labeled accounts being problem-account
rate **among labeled accounts** (360 total, 330 labeled, 30 ambiguous
excluded from precision/recall and all flagged as challenges); program
output is English by default (`VERANTH_LOCALE=zh-TW` for Traditional
Chinese with English action codes).
