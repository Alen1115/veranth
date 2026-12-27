# VERANTH Quickstart (10 minutes)

> [README.md](README.md) · 繁體中文：[docs/QUICKSTART.zh-TW.md](docs/QUICKSTART.zh-TW.md)
> Status: open source (Apache-2.0, v0.7.3), synthetic practice data.
> Default is shadow mode: recommend only, enforce nothing.
> Note: CLI output prints Traditional Chinese with English action codes; configuration and pass-cli errors are bilingual (Chinese plus an English `EN:` sentence).
> Attribution: VERANTH was written by Muse (Built with Muse).
>
> **Honest limits (read first)**: synthetic metrics are not real-world
> accuracy. The synthetic 98.3% precision is at a 52% problem-account rate among labeled accounts (30 ambiguous excluded from precision/recall, all flagged as challenges);
> at a realistic 1% rate the same figures imply about 34.7% precision, and
> about 19 of every 1,000 normal newcomers get a soft challenge (not a ban).
> A farm that reads the rules and dilutes coordination signals to ~0.38 or
> below, or splits into groups of 5 or fewer, can still pass (known-rules
> floor). Always start in shadow mode; do not enforce bans directly.

Get the code first: `git clone https://github.com/Alen1115/veranth.git` (repository: https://github.com/Alen1115/veranth),
then enter the `veranth` folder. (Already have the folder? Skip this.)

## Route A: no install, just look (2 minutes)

1. Open `home.html` (landing) in a browser, then `simulation/index.html` to play the 10-minute simulation
   (simplified demo; its formulas differ from the main engine).
2. Open `index.html` (main dashboard), switch to the adversarial v0.3 scenario,
   and click accounts to see reasons. Works offline, no account needed.

## Route B: run the SDK examples (5 minutes)

Prerequisite: Node.js 20+ (zero external dependencies; no `npm install` needed).

Windows: install the LTS from nodejs.org (next, next, finish). In the project
folder, Shift+right-click → "Open terminal here", or open PowerShell and `cd`
into the project folder, then:

```powershell
node --version      # should show v20 or later
npm test            # expected: tests 388 / pass 388 / fail 0
npm run examples    # expected output below and in examples/README.md
npm run example:pass # VERANTH Pass demo (bot accounts only; guide: docs/VERANTH_PASS.md)
```

macOS/Linux: `cd` into the project folder in a terminal and run the same three
commands.

### Expected output (excerpt, verbatim, re-run 2026-12-28)

Verbatim program output (Traditional Chinese; gloss below the block):

```text
批次摘要：共 14 個帳號 → 放行 2、先多驗證 0、管理員親自看 0、阻擋建議 12；群集 1 個，管理員只要看 1 個單位（不用逐個看 14 人）
群集 cluster-1：14 人，群集風險 79.1（0–100，越高越危險），證據：共用裝置/IP 雜湊、同步活動、內容相似、共同目標/任務窗口、長時間一起行動；群內處置：放行 2、先多驗證 0、管理員親自看 0、阻擋建議 12（逐帳號算，不整群連坐）
批次審核佇列（管理員看單位，不逐帳號看）：
  群集單位 cluster-1（14 人，審核優先序 51.8，越高越先看）
共用網路真人處置（不連坐）： dorm-real-1＝放行（allow）、dorm-real-2＝放行（allow）
```

Gloss: 14 accounts → allow 2, challenge 0, review 0, block-recommended
12; 1 cluster, 1 unit to review; shared-network real users allowed.

"Recommended block / effective allow" is not a bug — that is shadow mode.
Each example ends with a "✅ 跑完了" (done) line plus a next step; seeing it means success.
Full expected output and what each example demonstrates:
[examples/README.md](examples/README.md).

### Troubleshooting

| Symptom | Fix |
|---|---|
| `node` is not recognized | Node not installed, or terminal not reopened; reopen PowerShell |
| `npm test` cannot find files | You are not in the project root (the folder with `package.json`) |
| Garbled Chinese characters | Run `chcp 65001` first, or use Windows Terminal |
| Numbers differ slightly from docs | Normal: examples use a random salt/timestamps; check the action direction |
| `ERR_MODULE_NOT_FOUND` / cannot find `src/index.js` | Your Route C `.mjs` file is not in the project root; move it there or fix the import path |
| `--serve` exits immediately about `VERANTH_HASH_SALT` | By design: the demo server refuses to start without a salt. Set a 32+ character random salt (PowerShell: `$env:VERANTH_HASH_SALT="..."`); never commit it |
| Signal pipeline: `unknown column` / `required column ... is missing` | Your CSV header is wrong: `type,accountId,timestamp` are required and only the bundled `events.csv` columns are allowed; hash identifiers, never export raw IP/email |
| Signal pipeline: `ENOENT` | Wrong file path; use a full path or `cd` to the file's folder |
| `VERANTH_MODE=enforce npm ...` fails in PowerShell | That is bash syntax. In PowerShell set `$env:VERANTH_MODE="enforce"` first (mock examples only; bans nobody) |
| Bot fails to start but examples run | The bot needs Node 22+ (SDK examples need 20+); check `node --version` |

## Route C: integrate into your code (3-minute minimum)

Save this as an `.mjs` file in the project root and run it (`./src/index.js`
is relative to the project root; adjust the path elsewhere):

```js
import { createVeranthClient, explain } from './src/index.js';

const veranth = createVeranthClient({
  policy: 'balanced',   // conservative | balanced | high-recall
  mode: 'shadow',       // start in shadow: record recommendations only
  failMode: 'closed'    // assessment failure -> review, never auto-block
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
console.log(explain(assessment).join('\n'));
```

Expected output (actually run 2026-12-27): first line `allow`, second line
`allow` (shadow), then plain-language reasons in Traditional Chinese
including the sparse-but-benign note. If the first lines differ, check for
typos in signal field names.

How each signal is computed, batch scoring, event aggregation, and agent
credentials: [docs/DEVELOPER.md](docs/DEVELOPER.md); full API:
[docs/API.md](docs/API.md); privacy floor:
[docs/PRIVACY_SECURITY.md](docs/PRIVACY_SECURITY.md).
**Be aware**: core coordination signals currently must mostly be derived by the
integrator from their own events; a signal-pipeline prototype exists
(`examples/signal-pipeline/`, `eventsToAccounts`) but is unvalidated on real data.
Read the boundaries in DEVELOPER.md before even considering enforce mode.

## Route D: run the Discord bot in the cloud 24/7 (recommended for real use)

The bot is a background worker, not a website (it opens no port). For a real
community, do not keep a local terminal open:

1. Follow steps 1-5 of [bot/SETUP.md](bot/SETUP.md): create the
   bot, get the token, enable SERVER MEMBERS INTENT, invite it with only
   View Channels + Send Messages + Embed Links, prepare the private admin
   channel (add the bot itself and your reviewer role with View + Send +
   Embed allowed; `@everyone` denied View), then copy the admin channel ID
   **and the server ID** (right-click the server name → Copy Server ID;
   Developer Mode on).
   ⚠️ That channel must be private and moderators-only: cards contain member
   names, scores, and reasons — never use a public channel such as
   `#general`, and confirm `@everyone` cannot see it before starting.
2. Deploy per [docs/CLOUD_DEPLOY.md](docs/CLOUD_DEPLOY.md): Railway (easiest), Render
   Background Worker, Fly.io, an Oracle free VM, or your own VPS. Set **all
   three required** environment variables on the platform —
   `DISCORD_BOT_TOKEN`, `VERANTH_ADMIN_CHANNEL_ID`, and `VERANTH_GUILD_ID`
   (the server ID from step 1; required, the bot is bound to that one
   server) — never in code or an uploaded `.env`. Start command: `node bot/index.js`
   (Node 22+, zero dependencies); example configs `Dockerfile` / `Procfile`
   / `render.yaml` / `fly.toml` are in the repo root.
3. Check the platform logs for `✅ VERANTH bot 上線`, then stop your local
   copy — run exactly one instance, or every card appears twice.

Local terminal runs (SETUP step 7, `launch.html`) are for testing only:
closing the window takes the bot offline. Cloud costs and free-tier limits
(sleeping, quotas) are stated honestly in CLOUD_DEPLOY.md. Shadow only
applies in the cloud too: suggestion cards only, no kicks, no bans.
Optional: `VERANTH_MEMORY_FILE` (off by default) keeps minimal join traits
for 7 days so restarts resume the cohort and slow cross-day drips score as
one group; most cloud filesystems are wiped on restart, so it mainly helps
on your own machine/VPS. See [bot/SETUP.md](bot/SETUP.md) Step 6.
