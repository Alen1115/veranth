# VERANTH Quickstart (10 minutes)

> [Documentation index](INDEX.md) · [README (English)](../README.md) · [Traditional Chinese](QUICKSTART.zh-TW.md)
> Status: open source (Apache-2.0, v0.10.1), synthetic practice data. Default is shadow mode: recommend only, enforce nothing.
> Attribution: VERANTH was written by Muse (Built with Muse).
> Note: language is **English by default** everywhere — SDK reason lines
> (`createVeranthClient({ locale: 'en' })`, or omit it), examples/mock
> test (`VERANTH_LOCALE=en`, or unset), bot cards, and the demo pages
> (on-page language switch). For Traditional Chinese use
> `locale: 'zh-TW'` / `VERANTH_LOCALE=zh-TW` / the demo switch.
>
> **Honest limits (read before you run anything)**: synthetic metrics are not real-world
> accuracy. The synthetic 98.3% precision is at a 52% problem-account rate among labeled accounts (30 ambiguous excluded from precision/recall, all flagged as challenges);
> at a realistic 1% rate the same figures imply about 34.7% precision, and
> about 19 of every 1000 normal newcomers get a soft challenge (not a ban).
> A farm that reads the rules and dilutes coordination signals to about 0.38 or
> below, or splits into groups of 5 or fewer, can still pass (known-rules
> floor). Always start in shadow mode (recommendations only); do not enforce
> bans directly. Full conversion: `../BENCHMARK.md`.

Get the code first: `git clone https://github.com/Alen1115/veranth.git` (repository: https://github.com/Alen1115/veranth),
then enter the `veranth` folder. (Already have the folder? Skip this.)

## Route A: no install, just look (2 minutes)

1. In the project root, double-click `home.html` for the landing page, then `simulation/index.html` to play the 10-minute simulation (simplified demo; its formulas differ from the main engine). Demo pages open in **English by default**; use the on-page language switch for Traditional Chinese. Honestly, the responsive small-screen layout is implemented but **not yet tested on a real phone or with a screen reader**.
2. Double-click `index.html` for the main dashboard, switch to the hardest batch (adversarial test), and click accounts to see reasons.
   Works offline, no account needed.

## Route B: run the SDK examples (5 minutes)

The SDK is the toolkit developers embed in their own code; this route just runs the bundled examples to see the output. No coding required.

Prerequisite: Node.js 20 or later (zero external dependencies; no `npm install` needed).

Windows: install the LTS (long-term support) release from nodejs.org (next, next, finish). In the project folder,
Shift+right-click and choose "Open terminal here", or open PowerShell and `cd` into the project folder, then:

```powershell
node --version      # should show v20 or later
npm test            # expected: tests 524 / pass 524 / fail 0
npm run examples    # expected output below and in ../examples/README.md
npm run example:pass # VERANTH Pass demo (bot accounts only; guide: VERANTH_PASS.md)
```

macOS/Linux: `cd` into the project folder in a terminal and run the same four commands.

### Expected output (excerpt, re-run 2026-12-28; batch lines verbatim below)

Example output is in **English by default** (`VERANTH_LOCALE=en`, or unset); set `VERANTH_LOCALE=zh-TW` before running for Traditional Chinese (PowerShell: `$env:VERANTH_LOCALE="zh-TW"` first; bash: `VERANTH_LOCALE=zh-TW npm run examples`). The excerpt below is glossed in English; the two batch lines are quoted verbatim from the zh-TW output:

```text
--- Normal real user ---
HTTP 201 -> create-account (recommended allow / effective allow)
  trust 82.4 | automation risk (higher = more dangerous) 15 | coordination risk (higher = more dangerous) 2 | identity assurance 84 | confidence 60

--- Suspected coordinated signup (single-account view) ---
HTTP 201 -> create-account (recommended block / effective allow)  <- shadow mode: recorded, not enforced

批次摘要：共 14 個帳號 → 放行 2、先多驗證 0、管理員親自看 0、阻擋建議 12；群集 1 個，管理員只要看 1 個單位（不用逐個看 14 人）
共用網路真人處置（不連坐）： dorm-real-1＝放行（allow）、dorm-real-2＝放行（allow）
```

(Verbatim batch lines; gloss: 14 accounts → allow 2, challenge 0,
review 0, block-recommended 12; 1 cluster, 1 unit to review.)

"Recommended block / effective allow" is not a bug: shadow mode records the recommendation without enforcing it. Each example ends with a "✅ done" line plus a next step; seeing it means success.
Full expected output and what each example demonstrates: [../examples/README.md](../examples/README.md).

### Troubleshooting

| Symptom | Fix |
|---|---|
| `node` is not recognized as an internal or external command | Node is not installed properly, or the terminal was not reopened; reopen PowerShell and retry |
| `npm test` cannot find files | You are not in the project root (the folder containing `package.json`) |
| Garbled Chinese characters | Run `chcp 65001` in PowerShell first, or use Windows Terminal |
| Numbers differ slightly from the docs | Normal: examples use a random salt (the secret string protecting the hash) and timestamps; check the action direction (allow / block-recommended) |
| `ERR_MODULE_NOT_FOUND` / cannot find `src/index.js` | Your Route C `.mjs` file is not in the project root; move it there, or fix the import path to point at `src/index.js` |
| `--serve` exits immediately, complaining about missing `VERANTH_HASH_SALT` | By design: the demo server refuses to start without a salt. Set a random salt of 32+ characters (PowerShell: `$env:VERANTH_HASH_SALT="your-random-string"`) and rerun; never write this secret into a file you upload |
| Signal pipeline reports `unknown column` / `required column ... is missing` | Your CSV columns are wrong: `type,accountId,timestamp` are required, and the only other allowed columns are those in the bundled `events.csv` header; never export raw IP/email — hash first |
| Signal pipeline reports `ENOENT` | Wrong file path, or not in the current folder; use a full path, or `cd` to the file's folder first |
| `VERANTH_MODE=enforce npm ...` does nothing / errors in PowerShell | That is bash syntax. In PowerShell, set `$env:VERANTH_MODE="enforce"` first, then run the command (mock examples only; bans nobody) |
| Bot fails to start but examples run | The bot needs Node 22+ (SDK examples need 20+); check `node --version` and upgrade the LTS if too old |

## Route C: integrate into your own code (3-minute minimum)

Save this as an `.mjs` file in the project root and run it (`./src/index.js` is relative to the project root;
adjust the path if the file lives elsewhere):

Using the npm package in your own project instead? Run `npm install veranth`
and change only the import line to `from "veranth"` — everything else in
this example is identical. Honestly, the npm package is the **SDK only
(no bot, no examples, no demo pages)**; for those, download the whole
repository (clone or ZIP from GitHub).

```js
import { createVeranthClient, explain } from './src/index.js'; // npm: from "veranth"

const veranth = createVeranthClient({
  policy: 'balanced',   // conservative | balanced | high-recall
  mode: 'shadow',       // start in shadow: record recommendations only
  failMode: 'closed',   // assessment failure -> review, never auto-block
  locale: 'en'          // reason-line language: 'en' (default) | 'zh-TW'
});

const assessment = veranth.assessAccountSafe({
  id: 'user-123', platform: 'web', declaredType: 'human',
  signals: { accountAgeDays: 0, activeDays: 1, cadenceRegularity: 0.3,
    contentSimilarity: 0.15, sharedHashClusterSize: 1, networkClustering: 0.2,
    verificationLevel: 'email', behaviorEntropy: 0.75, syncScore: 0.1,
    reportsUpheld: 0, dataCompleteness: 0.55, dataFreshness: 0.95 }
});

console.log(assessment.recommendedAction); // allow | challenge | review | block
console.log(assessment.effectiveAction);   // always allow in shadow mode
console.log(explain(assessment).join('\n')); // client locale ('en' default)
// One-off override: explain(assessment, { locale: 'zh-TW' })
```

Expected output (actually run 2026-12-27): the first two lines are each
`allow` on its own line (allow = let through; recommended allow, and in
shadow mode effectively allow too), followed by plain-language reasons
including the sparse-but-benign note (sparse data but no coordination
evidence; lean allow and keep watching).
If the first two lines are not both `allow`, check for typos in signal field names.

How each signal is computed, batch scoring, event aggregation, and agent credentials: [DEVELOPER.md](DEVELOPER.md);
full API: [API.md](API.md); privacy floor: [PRIVACY_SECURITY.md](PRIVACY_SECURITY.md).
**Be aware**: core coordination signals currently must mostly be derived by the integrator from their own events; a signal-pipeline prototype exists (`examples/signal-pipeline/`, `eventsToAccounts`) but is still a prototype, unvalidated on real data.
Read the boundaries in [DEVELOPER.md](DEVELOPER.md) before integrating, and do not jump straight to enforce mode.

## Route D: run the Discord bot in the cloud 24/7 (recommended for real use)

The bot is a background worker, not a website (it opens no port). For a real community, do not keep an admin's terminal open:

1. Follow steps 1-5 of [../bot/SETUP.md](../bot/SETUP.md): create the bot, get the token,
   enable SERVER MEMBERS INTENT, turn **Public Bot** off (so only you can
   add the bot to a server), invite it to the server, prepare the private
   admin channel (add the bot itself and your reviewer role with View + Send +
   Embed allowed; `@everyone` denied View), then copy the admin channel ID
   **and the server ID** (right-click the server name → Copy Server ID;
   Developer Mode on).
   ⚠️ That channel must be private, meant only for
   moderators/reviewers: cards contain member names, scores, and
   reasons — never use a public channel such as `#general`. Honestly,
   the program only proves `@everyone` is explicitly denied View
   Channel (and logs the roles allowed to view); it cannot prove only
   moderators can see it, so the admin must check who holds an allowed
   role before starting.
2. Deploy per [CLOUD_DEPLOY.md](CLOUD_DEPLOY.md): Railway (easiest), Render Background Worker, Fly.io, an Oracle free VM, or your own VPS.
   Set **all three required** environment variables on the platform —
   `DISCORD_BOT_TOKEN`, `VERANTH_ADMIN_CHANNEL_ID`, and `VERANTH_GUILD_ID`
   (the server ID from step 1; required, the bot is bound to that one
   server) — never in code or an uploaded `.env`.
   Start command: `node bot/index.js` (Node 22+, zero dependencies); example configs
   `Dockerfile` / `Procfile` / `render.yaml` / `fly.toml` are in the project root.
3. Check the platform logs for the "✅ VERANTH bot online" line, then stop your local copy (run exactly one instance).

Local terminal runs (SETUP step 7, `launch.html`) are for testing only: closing the window takes the bot offline.
Cloud costs and free-tier limits (sleeping, quotas) are stated honestly in [CLOUD_DEPLOY.md](CLOUD_DEPLOY.md).
Shadow only applies in the cloud too: suggestion cards only, no kicks, no bans.
Optional: `VERANTH_MEMORY_FILE` (off by default) keeps minimal join traits
for 7 days so restarts resume the cohort and slow cross-day drips score as
one group; most cloud filesystems are wiped on restart, so it mainly helps
on your own machine/VPS. See [../bot/SETUP.md](../bot/SETUP.md) Step 6.
