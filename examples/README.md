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

## Expected output (excerpted from a real run of v0.7.6, 2026-12-29)

Numbers may differ slightly with random salts/timestamps; the **direction of
each recommendation** should match. Seeing "recommended: block recommendation
/ actual: allow" is recommend-only mode working as intended, not a bug.
(Console wording below is glossed in English. The programs print
**English by default**; set `VERANTH_LOCALE=zh-TW` for Traditional
Chinese with English action codes. Excerpted batch lines are in the
README/Quickstart.)

### 1. Website signup `example:web`

Shows: a recommendation at signup time, HTTP returning only `next` (no scores
or reasons), and bad input returning 400 without creating an account.

```text
--- Normal real person ---
HTTP 201 -> create account (create-account) (recommended: allow / actual: allow)
  Trust 82.4 | Bot-likeness (higher = riskier) 15 | Coordination risk (higher = riskier) 2 | Identity assurance 84 | Confidence 60

--- Newly registered legitimate user ---
HTTP 201 -> create account (create-account) (recommended: allow / actual: allow)   <- sparse data but no coordination evidence; lean allow-and-observe

--- Suspected coordinated signup (single-account view) ---
HTTP 201 -> create account (create-account) (recommended: block recommendation / actual: allow)
  Trust 36.2 | Bot-likeness (higher = riskier) 88.7 | Coordination risk (higher = riskier) 87.6 | Identity assurance 8.6 | Confidence 74.7
  [Risk] Shares one device/network egress with 13 accounts (compared by hash; raw values not stored). (shared-hash)
  [Risk] Long-window accumulated evidence is high (74): shared targets, concentrated beneficiaries, template family or lifecycle sync corroborate each other. (cumulative-evidence-v03)

--- Bad input (demo: 400, no account created) ---
HTTP 400 -> ask them to fix the input (no account created) (fix-request) (recommended: moderator review / actual: allow)  <- failures go to review, never auto-blocked
```

### 2. Discord joins `example:discord` (the wedge scenario)

Shows: joining one by one hides coordination; **batch scoring** reveals the
cluster, the moderator reviews just 1 unit, and real people on a shared
network aren't punished by association.

```text
--- Raid batch (12 coordinated accounts + 2 real people on a shared network) ---
Batch summary: 14 accounts total -> allow 2, challenge 0, moderator review 0, block recommendation 12;
               1 cluster; the moderator only reviews 1 unit (not 14 people one by one)
Cluster cluster-f530f672c53ee8e5bfe5e5da84a7fb5a: 14 people, cluster risk 79.1 (0-100, higher = riskier),
                evidence: similar content, shared target/task window, shared device/IP hash, synchronized activity, long-window coordination
Batch review queue: cluster unit cluster-f530f672c53ee8e5bfe5e5da84a7fb5a (14 people, review priority 51.8, higher = sooner)
Shared-network real people (no guilt by association): dorm-real-1 = allow, dorm-real-2 = allow
[Recommend-only shadow] member-normal: recommended allow; in reality nothing was done
```

(The cluster id is derived from the member account ids, so a different
batch shows a different id.)

### 3. Agent authorization `example:agent`

Shows: issuing/verifying/revoking authorization credentials; in-scope
automation isn't heavily penalized, out-of-scope behavior loses protection.
(Prototype key management — do not ship as-is.)

```text
--- In-scope action: reply ---
Verification result: authorization proven (verified), authorization status at assessment: verified -> recommended action: allow (trust 83.8, higher = better)
  [Risk] Activity rhythm is overly regular (0.85), unlike natural use. (cadence-regular)
  [Trust] AI agent authorization proven (principal principal-alice, this action's scope: reply); automation within scope is not heavily penalized. (agent-verified)

--- Out-of-scope action: transfer-funds (not in the authorized scope) ---
Verification result: out of authorized scope (out-of-scope), authorization status at assessment: out-of-scope -> recommended action: challenge (soft, not a ban) (trust 83.8, higher = better)
```

### 4. Signal pipeline `example:signals`

Shows: aggregating an event export (CSV/JSON) into account signals, then
batch-scoring them. This is a prototype pipeline for integrators who "only
have event logs, no signals yet"
(`parseEventsCsv` / `parseEventsJson` -> `eventsToAccounts` -> `assessBatchSafe`),
**not validated on real data**; signals that can't be measured are simply
omitted, lowering completeness and confidence — never fabricated.

```text
VERANTH signal pipeline: 365 events -> 11 accounts (recommend-only shadow: record only, never enforce)
  dorm-1: 32 events, shared-hash cluster size 3 (accounts sharing one hashed network id), missing: beneficiary concentration, out-of-scope score, relationship-network clustering, synchronized activity
  farm-1: 39 events, shared-hash cluster size 6 (accounts sharing one hashed network id), missing: out-of-scope score, relationship-network clustering, synchronized activity
Recommended actions (recommend-only: actual is always allow; compare against human decisions first):
  dorm-1: allow (trust 81, higher = better; confidence 44.2; data completeness 0.62) — ...
  farm-1: challenge (soft, not a ban) (trust 58.2, higher = better; confidence 57.6; data completeness 0.65) — behavior diversity is low, one-note action pattern, like following one template.
  new-1: challenge (soft, not a ban) (trust 54; confidence 4 ...) — account is very new...
Summary: 11 accounts total -> allow 4, challenge 7, moderator review 0, block recommendation 0; 2 clusters.
Batch review units: 0 (nothing in this batch needs whole-cluster review)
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
tier-3 identity shown as 自稱 (self-claimed) next to an attested one,
and a separate pass for the same kind of helper verifying on a web
forum — one pass per community. Cards print in the selected
language (English by default; `VERANTH_LOCALE=zh-TW` for Traditional
Chinese — the excerpt below is the zh-TW output); the member label
and buttons are text for the
admin to apply manually. A pass proves authorization, not behavior.
Guide: [../docs/VERANTH_PASS.md](../docs/VERANTH_PASS.md); spec:
[../docs/PASS_SPEC.md](../docs/PASS_SPEC.md).

```text
攻略小幫手是授權 AI，綁定這個社群；主人成員帳號未驗證本人（登記檔若有寫，是管理員登記的，未證明那個帳號就是主人）。
能做：公開回覆、被標記時回答、在公開頻道貼連結。不能做：私訊成員、主動標記成員。每分鐘最多 5 次。
授權已證明，但還沒有行為紀錄：先限制，觀察看看。
建議：先限制。最後由管理員決定。
免費抽獎助手自稱有授權，但沒有被證明。…… 建議：阻擋。
20 張證逐張驗證：20/20 張證與即時證明都成立。…… 建議：先限制。
```

## Error cases (try them on purpose; confirm it never bans anyone by accident)

| Scenario | Actual behavior (real run, 2026-12-29) | In plain language |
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
realistic 1% rate, converted precision is about 34.7% (98.3% is at 52% of labeled accounts; 30 ambiguous excluded from precision/recall, all flagged), and roughly 19 of every
1,000 normal new members get a soft challenge; a farm that suppresses
coordination signals or splits into small clusters may still slip through
(the known-rules floor). So the integration order is always: shadow first and
compare against moderator decisions, then talk about enforce.
For field definitions and estimation guidance, see
[../docs/DEVELOPER.md](../docs/DEVELOPER.md) and
[../schemas/account-signals.schema.json](../schemas/account-signals.schema.json).

Supplement (re-run and updated on v0.7.6, 2026-12-29): 98.3% is the synthetic figure at 52% of labeled accounts being problem-account
rate **among labeled accounts** (360 total, 330 labeled, 30 ambiguous
excluded from precision/recall and all flagged as challenges); program
output is English by default (`VERANTH_LOCALE=zh-TW` for Traditional
Chinese with English action codes).
