English · [繁體中文](README.zh-TW.md)

# VERANTH

<img src="https://raw.githubusercontent.com/Alen1115/veranth/main/assets/logo.svg" alt="VERANTH — Account Trust Infrastructure (logo A: a person inside the network)" width="320">

`Open source · Apache-2.0` `Recommend-only (shadow)` `Offline demo` `Free self-hosted (cloud may cost)` `716 tests passing` `Built with Muse`

**For moderators of mid-sized Discord communities: when a raid or a
fake-account farm floods in, you should not have to review accounts one by
one.** VERANTH groups a batch of new accounts, so **14 accounts become
1 unit to review** — with a plain-language recommendation and reasons for
each account. It only recommends; it never bans anyone, and a moderator
always makes the final call.

**Start here:**

- ▶ **See it first (no install):** [online demo](https://alen1115.github.io/veranth/home.html) — synthetic practice data, nothing to download.
- 🛠 **Moderators (available now):** [install the bot](bot/SETUP.md) in your own server (self-hosted, recommend-only).
- ☁️ **Official hosted bot (live, free):** [**add VERANTH to your server**](https://discord.com/oauth2/authorize?client_id=1586463576959221974&permissions=19456&scope=bot%20applications.commands),
  create a private admin channel, then run `/veranth setup` and pick that
  channel + card language. It asks only for View Channels, Send Messages,
  and Embed Links — never Administrator, Kick, or Ban. Full steps:
  [docs/OFFICIAL_BOT.md](docs/OFFICIAL_BOT.md); privacy/terms:
  [docs/PRIVACY.md](docs/PRIVACY.md), [docs/TERMS.md](docs/TERMS.md).
  It runs 24/7 on a free host, so brief interruptions are possible.
  Anyone can run `/veranth help` in the server for setup steps and
  every command in plain language (private reply, no admin needed).
- 👩‍💻 **Developers:** [quickstart](docs/QUICKSTART.md) — SDK (a code library you plug into your own project) on npm, zero dependencies.
- 💬 **Community:** [Join the VERANTH Discord community](https://discord.gg/54aWSUnhWD) — latest updates, questions, and discussion. (This is the community server invite, not the official-bot invite above.)

**VERANTH Pass** lets an authorized AI agent enter a community with a named
human accountable for it — [guide](docs/VERANTH_PASS.md). On the official
bot, **Simple Pass** is one command: `/veranth pass`, pick the bot and a
permission pack, done (server-local, default 30 days).

> **Honest scope, up front (read before the pitch below):**
> - **Batch vs. real bot:** "14 accounts → 1 unit to review" is the
>   SDK/dashboard batch view. The real Discord bot posts **one card per
>   join** (with "this wave" context); a burst **summary card is added
>   only from the 12th join within 60 seconds** (one summary per 25
>   aggregated joins, within 10 seconds). It does not collapse a raid
>   into one card from the first join.
> - **Aged-account farms can slip through:** 12 accounts aged 400+ days
>   with avatars and diverse names may **all be allowed** (12/12 in the
>   bot join benchmark) — on join traits they look like old friends.
>   Join-time evidence alone caps the recommendation at review; it
>   **never recommends block** without beyond-join harm evidence.
> - **The portable signed VERANTH Pass is not yet validated end to end on real Discord**
>   (unit tests + mock test only) — try it in your own private server
>   first, not in a live community.
> - **The npm package contains the SDK only — no bot, no examples, no
>   demo pages.** To run the Discord bot (or the examples/demo), download
>   the whole repository (clone or ZIP from GitHub); `npm install
>   veranth` alone will not give you a bot.
> - **Language:** English is the default for bot cards, SDK reason
>   lines, examples/mock test, demo pages, and the standalone SDK
>   helpers `formatPassAdminCard` / `formatPassMemberLabel`;
>   Traditional Chinese is one switch away (`'zh-TW'` /
>   `VERANTH_LOCALE=zh-TW`). Written by Muse.

![VERANTH product showcase illustration: 14 accounts join in one batch, the moderator reviews 1 cluster unit, 2 shared-network real users are allowed](https://raw.githubusercontent.com/Alen1115/veranth/main/assets/showcase.svg)

*The image above is an **illustration drawn from the example run below, not a
screenshot**, and the data is synthetic practice data. Synthetic metrics do not
represent real-world accuracy (about 21.0% precision at a 1% problem rate; see
the base-rate warning below). Brand assets and logo rules:
[assets/README.md](https://github.com/Alen1115/veranth/blob/main/assets/README.md). FAQ:
[docs/FAQ.md](https://github.com/Alen1115/veranth/blob/main/docs/FAQ.md).*

## What a real card looks like

<img src="https://raw.githubusercontent.com/Alen1115/veranth/main/assets/real-card-en.svg" alt="English rendering of a real VERANTH suggestion card from a live Discord server: recommend allow, trust 81, bot-like 14, coordinated risk 5, with plain-language reasons" width="420">

*This is an **English rendering of a real card from a live Discord
server** — same account, same scores (trust 81, bot-like 14, coordinated
risk 5), translated word for word; since v0.8.0 the bot posts cards in
English by default (`VERANTH_LOCALE=zh-TW` for Traditional Chinese), and
the original screenshot is in the
[Traditional Chinese README](README.zh-TW.md). A new account joined and
the bot posted the card in the private admin channel, meant only for
moderators, so the person who joined does not see their own card —
honestly, the program only proves `@everyone` is explicitly denied
View Channel (and logs the roles allowed to view); it cannot prove
only moderators can see it, so who holds an allowed role is the
admin's responsibility to check. The card explains itself in
plain language and only recommends; a human decides. (Built with Muse.)*

## 30-second example

12 coordinated raid accounts + 2 real users on a shared dorm network join in one
batch. Below is an **excerpt** of the default English output of
`npm run example:discord` (from a clone of this repository —
`npm install veranth` alone does not include the examples or the bot;
download the whole repository for those). For Traditional Chinese set
`VERANTH_LOCALE=zh-TW` first (PowerShell: `$env:VERANTH_LOCALE="zh-TW"`;
bash: `VERANTH_LOCALE=zh-TW npm run example:discord`). The cluster id is
derived from the member account ids, so a different batch shows a
different id:

```text
Batch summary: 14 accounts → allow 2, extra verification 0, admin review 0, block suggestion 12; 1 cluster(s), admins review 1 unit(s) (not 14 people one by one)
Cluster cluster-f530f672c53ee8e5bfe5e5da84a7fb5a: 14 accounts, cluster risk 76.9 (0-100, higher is riskier), evidence: long-window coordinated activity, shared device/IP hash, shared goal/task window, similar content, synchronized activity; in-cluster actions: allow 2, extra verification 0, admin review 0, block suggestion 12 (per account, no group punishment)
Batch review queue (admins review units, not accounts):
  cluster unit cluster-f530f672c53ee8e5bfe5e5da84a7fb5a (14 accounts, review priority 52.5, higher first)
Shared-network humans (not punished by association): dorm-real-1=allow (allow), dorm-real-2=allow (allow)
```

**14 accounts → 1 unit to review**, and every recommendation carries
reasons. Honest scope: appeal and moderator override are **not built
into the Discord bot** — you can practice them in the offline
dashboard (`index.html`) and record decisions through the SDK
feedback API, but your community must provide its own appeal channel
(a form or a moderator people can message). Run it yourself:
`npm run example:discord` (from a clone of this repository; output is
English by default, as in the excerpt above — set
`VERANTH_LOCALE=zh-TW` for Traditional Chinese; each example ends with a "✅ done"
confirmation line plus a next step, in the selected language — that
means it worked) (expected output:
[examples/README.md](https://github.com/Alen1115/veranth/blob/main/examples/README.md)).

## Status and honest limits

> Status: **open source (Apache-2.0), free to self-host** (v0.14.2; running
> the bot on a cloud platform may cost money — see [docs/CLOUD_DEPLOY.md](https://github.com/Alen1115/veranth/blob/main/docs/CLOUD_DEPLOY.md)).
> Practice data is synthetic, the demo pages run offline, and the
> official hosted bot is live and free on a free host (brief interruptions
> possible; setup: [docs/OFFICIAL_BOT.md](docs/OFFICIAL_BOT.md));
> self-hosting remains available for full control. No payment and no contracts. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Traditional Chinese: [README.zh-TW.md](README.zh-TW.md)
> Attribution: VERANTH was written by **Muse** (Built with Muse).

## ⚠️ Read the base-rate warning before any accuracy number

The synthetic benchmark is 52% problem accounts **of labeled accounts**; real communities are far lower.
Those numbers measure the **full-signal synthetic engine** (measured
beneficiary, shared device/IP hash, upheld reports, behavior change, and
other signals a real platform may not have). They are **not** Discord-bot
numbers: the bot sees join-time public signals only (see "Bot signal scope"
below), so never quote synthetic recall as bot recall.
Using the synthetic recall (100.0%) and false-positive rate (3.8%) illustratively:
at a **1%** problem rate, only about **21.0%** of flagged accounts are actually
problem accounts, and about **19 of every 1,000 normal newcomers get challenged**
(a soft action — delayed permissions / extra verification / rate limit /
observation; not a ban, not a CAPTCHA; see
[docs/CHALLENGE_MENU.md](https://github.com/Alen1115/veranth/blob/main/docs/CHALLENGE_MENU.md)).
At 0.1% the precision is about 5.0%. **Synthetic metrics do not represent
real-world accuracy.** Full math: [BENCHMARK.md](https://github.com/Alen1115/veranth/blob/main/BENCHMARK.md).
This is why the default is shadow mode: recommend only, never enforce.
Known-rules floor (measured setup: old, verified, behaviorally diverse
accounts with the five coordination signals moved together): diluting
those signals to about 0.38 or below still passes entirely, and at
about 0.45 splitting into cells of 3 or fewer still passes while cells
of 4 or more are challenged — other signal combinations differ, so
never claim it catches every fake account
(see [BENCHMARK.md](https://github.com/Alen1115/veranth/blob/main/BENCHMARK.md)).

## Who are you? Start here

> ⚠️ **Upgrading the bot from v0.4.x to v0.5.0? Two things are now required.**
> Add `VERANTH_GUILD_ID` (your server ID) to the bot config, and make sure
> the suggestion channel is a private channel that `@everyone` cannot
> see. Honestly, the program only proves `@everyone` is explicitly
> denied View Channel (and logs the roles allowed to view); it cannot
> prove only moderators can see it — who holds an allowed role is the
> admin's responsibility to check. If either requirement is missing,
> the bot will refuse to post
> cards — that is the safety guard working, not a bug. Details:
> [bot/SETUP.md](https://github.com/Alen1115/veranth/blob/main/bot/SETUP.md) and [CHANGELOG.md](CHANGELOG.md).

For moderators: once the bot is connected, only people who join **after**
that point appear on suggestion cards, under their real names from your own
community. Existing members are never scanned and never appear, and the
made-up names from the demo pages never appear either. By default the
bot writes nothing to disk and forgets joins on restart; an **optional
memory file** (off by default, `VERANTH_MEMORY_FILE`) can keep minimal
join traits on your own machine for 7 days so slow cross-day fake-account
drips are scored as one cohort — raw names and the token are never
stored. That is not "nothing is kept anywhere": suggestion cards stay
in your Discord admin channel until you delete them, terminal/cloud
logs keep what the bot printed, and the optional Pass registry + its
state file persist on the admin's machine. Details:
[bot/SETUP.md](https://github.com/Alen1115/veranth/blob/main/bot/SETUP.md) Step 6 and [docs/FAQ.md](https://github.com/Alen1115/veranth/blob/main/docs/FAQ.md) Q4.

| You are | Start with |
|---|---|
| A community moderator | [simulation/README.md](https://github.com/Alen1115/veranth/blob/main/simulation/README.md) (play the simulation) → [bot/SETUP.md](https://github.com/Alen1115/veranth/blob/main/bot/SETUP.md) (self-host the bot); for real use run the bot in the cloud 24/7: [docs/CLOUD_DEPLOY.md](https://github.com/Alen1115/veranth/blob/main/docs/CLOUD_DEPLOY.md) |
| A developer integrating the SDK | [docs/QUICKSTART.md](https://github.com/Alen1115/veranth/blob/main/docs/QUICKSTART.md) → [docs/DEVELOPER.md](https://github.com/Alen1115/veranth/blob/main/docs/DEVELOPER.md) → [docs/API.md](https://github.com/Alen1115/veranth/blob/main/docs/API.md) |
| Just want to try it (no install) | Open `simulation/index.html` (10-min simulation) → then `index.html` (dashboard) |
| Evaluating trust / privacy | [docs/FAQ.md](https://github.com/Alen1115/veranth/blob/main/docs/FAQ.md) (plain-language Q&A) → [BENCHMARK.md](https://github.com/Alen1115/veranth/blob/main/BENCHMARK.md), [docs/PRIVACY_SECURITY.md](https://github.com/Alen1115/veranth/blob/main/docs/PRIVACY_SECURITY.md), [SECURITY.md](https://github.com/Alen1115/veranth/blob/main/SECURITY.md) |
| Contributing / maintenance pace | [CONTRIBUTING.md](https://github.com/Alen1115/veranth/blob/main/CONTRIBUTING.md), [docs/MAINTENANCE.md](https://github.com/Alen1115/veranth/blob/main/docs/MAINTENANCE.md) |
| Full document map | [docs/INDEX.md](https://github.com/Alen1115/veranth/blob/main/docs/INDEX.md) |

Documentation is in English, with Traditional Chinese versions alongside
(`*.zh-TW.md`). The demo pages (`home.html`, `index.html`,
`simulation/index.html`, `launch.html`) **open in English by default
and have a language switch** to Traditional Chinese — use the switch
on the page; no setting or reload trick is needed.

## Open it (no install)

Fastest: the [online demo](https://alen1115.github.io/veranth/home.html)
(synthetic practice data; the same pages as below, hosted on GitHub Pages).

Offline instead? Get the code first (or download the ZIP from the same page):
`git clone https://github.com/Alen1115/veranth.git`, then enter the `veranth` folder.
Repository: https://github.com/Alen1115/veranth

> **Download warnings — what is normal?** VERANTH ships no `.exe`/`.msi`
> installer and no install scripts, so the normal paths show **no**
> "unknown publisher" warning: the online demo (nothing to download),
> `git clone`, and `npm install veranth` (tested: installs clean, zero
> dependencies). Two warnings can still appear, and both are expected:
> (1) If you downloaded the **ZIP** from GitHub and double-click
> `bot/start.bat` on Windows, SmartScreen may say "Windows protected
> your PC / unknown publisher" — that is because a `.bat` file from the
> internet is unsigned (we do not buy a code-signing certificate; the
> project is free and open source). It does **not** mean a virus was
> found. To continue: click **More info → Run anyway** — but only if
> the ZIP came from the official repository above. You can also skip
> `start.bat` entirely and start the bot from a terminal
> (`node bot/index.js`), which does not trigger SmartScreen.
> (2) Your browser may ask whether to keep a downloaded ZIP
> ("this type of file can harm your computer") — choose **Keep** only
> for files from the official GitHub repository or npm package page
> (https://www.npmjs.com/package/veranth). **Stop and delete the file**
> if it came from anywhere else, if it asks for administrator rights,
> or if the name is not `veranth` / `veranth-main`.
> (3) Windows **Smart App Control** is stricter:
> if it is on, opening this project's files may be blocked outright
(unsigned files), with no
> "Run anyway" button at all. Turning it off avoids the block but
> lowers your PC's protection. On updated Windows (2026 updates)
> it can be turned back on; on older builds turning it back on may
> require resetting Windows — so update Windows first, and do not
> turn it off just for this. First use the terminal path (`node bot/index.js`),
> which avoids the block; only if a file is still blocked should
> you decide for yourself whether turning it off is worth it.
> Written by Muse.

1. Open `home.html` (landing) or `index.html` (dashboard) in any modern browser. Both work fully offline.
2. First time: play `simulation/index.html` (~10 minutes;
   [simulation/README.md](https://github.com/Alen1115/veranth/blob/main/simulation/README.md)). It is a simplified demo with
   different formulas from the main engine — do not infer engine behavior from it.
3. The demo pages have a responsive layout for small screens (pair the
   relationship graph with the account list there) — honestly, that
   layout has **not yet been tested on a real phone or with a screen
   reader**, so treat phone use as untested, not guaranteed.

Use the SDK in your own project (Node.js 20+):

```bash
npm install veranth
```

Honestly: the npm package is the **SDK only — it contains no Discord
bot, no examples, and no demo pages**. For the bot/examples/demo,
download the whole repository (clone or ZIP from GitHub) instead.

Releases publish to npm automatically via Trusted Publishing (OIDC) — no npm token is stored anywhere.

```js
import { createVeranthClient, explain } from "veranth";

const veranth = createVeranthClient({
  policy: 'balanced',   // conservative | balanced | high-recall
  mode: 'shadow',       // start in shadow: record recommendations only
  failMode: 'closed',   // assessment failure -> review, never auto-block
  locale: 'en'          // reason-line language: 'en' (default) | 'zh-TW'
});

// Signals are computed by YOUR server from your own events — never
// accept them from the registrant. Missing fields only lower confidence.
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

That prints `allow` twice (recommended allow; in shadow mode effectively
allow too), then plain-language reasons. **Language:** reason lines are
in **English by default** (`locale: 'en'`, or omit it); pass
`locale: 'zh-TW'` to `createVeranthClient({...})` for Traditional
Chinese, or override a single call with
`explain(assessment, { locale: 'zh-TW' })`. Action/reason codes stay
English in both languages. Full API:
[docs/API.md](https://github.com/Alen1115/veranth/blob/main/docs/API.md); batch scoring and agent credentials:
[docs/DEVELOPER.md](https://github.com/Alen1115/veranth/blob/main/docs/DEVELOPER.md).

Package page: https://www.npmjs.com/package/veranth

Developers working from this repository (Node.js 20+, zero external dependencies, no `npm install` needed):

```powershell
# Windows PowerShell: Shift+right-click in the project folder -> "Open terminal here", or cd in
node --version
npm test            # 716 tests (716/716 passing)
npm run benchmark   # re-run the synthetic benchmark (see BENCHMARK.md)
npm run examples    # web signup / Discord join (mock) / agent authorization / signal pipeline / VERANTH Pass
```

Same four commands on macOS/Linux. Expected output and troubleshooting:
[docs/QUICKSTART.md](https://github.com/Alen1115/veranth/blob/main/docs/QUICKSTART.md) and [examples/README.md](https://github.com/Alen1115/veranth/blob/main/examples/README.md).

## Positioning: one wedge first

The first wedge is **batch-review time savings for mid-sized Discord communities
(~1,000–20,000 members)**: join events are concentrated, cluster signals are
easiest to obtain, and moderators already have a review workflow to compare
against. Distinguishing authorized AI agents is a capability of the same engine,
not today's headline pain. Explicitly not: CAPTCHA, KYC, biometrics, anti-AI,
a cloud API, or payments. The one hosting exception is the official
hosted bot, now live free on a free host
([docs/OFFICIAL_BOT.md](docs/OFFICIAL_BOT.md)); everything else stays
self-hosted, which is what keeps this maintainable by one person.

## Principles

- **Don't ban real people on weak evidence**: insufficient or conflicting signals
  → challenge or review, never a direct block.
- **Shared networks are not evidence of guilt**: dorm/company egress is judged
  together with identity, content, and common targets.
- **Legitimate AI is not the enemy**: a proven, in-scope authorized agent is not
  heavily penalized for automation; out-of-scope abuse loses that protection.
- **Automation alone never convicts**; **old accounts get compromised** — age
  does not whitewash behavior changes.
- **Every action needs reasons**, and flagged users need an appeal path.
  Scores are risk recommendations, not verdicts of fact.

## VERANTH Pass: authorized AI, with accountability

**Let AI agents enter human communities with accountability.**
VERANTH Pass (open spec: [Community Agent Pass](https://github.com/Alen1115/veranth/blob/main/docs/PASS_SPEC.md)) is a
pass an owner issues to their own AI agent: who is accountable, the one
community it may enter (one pass per community), what it may and may
not do, how often, when it expires (30 days by default), and how to
appeal. Identity is tiered and each community chooses: tier 1 an
accountable owner exists (identity not shown), tier 2 bound to the
owner's account in that community (the default; admins know whom to
contact only when the registry records the owner's member id), tier 3
voluntarily public identity for official agents, never forced — and
counted as verified only when an attester the community trusts signed
it, otherwise the card says "self-claims". Owners pick one of three
permission packs — public Q&A, community helper, official
announcements (the last also needs attested identity or explicit
community approval) — and admins pick one preset: open, general, or
strict.

A pass proves **authorization, not behavior**: behavior is scored
separately, coordinated same-owner passes are restricted once the
pattern triggers even when every pass is genuine (the first one or
two may be allowed before it does; a slow drip can evade it), and a
screenshot or claim without real-time proof earns nothing. Cards
state facts only, and the admin makes the final call; the member
label and buttons are text for the admin to apply manually. No
central personal-data database; passes and revocations stay with
each community. The Discord bot checks passes **at join time only**
(optional local registry, off by default; proof flow via
`bot/pass-cli.js` — a registered pass without fresh live proof never
earns allow, and the pack/rate limit are not enforced after joining).
Run the demo (`npm run example:pass`, from a clone of this repository): one evening, three AIs try to
enter a Discord community, then a separate pass verifies on a web
forum.
Tier-3 identity is attested with the `attest` command in
`bot/pass-cli.js` (bound to the exact agent name **and permission
pack**, and expiring; a helper-pack attestation cannot be
transplanted to official announcements, and expired or mismatched
attestations read as self-claimed). The 7-day observation window
starts at the first **verified** proof answering a challenge the
community issued and recorded (`pass-cli challenge --registry
--agent-id`) — not at registration, and a self-minted/pre-signed
proof restricts instead of allowing. Renewal keeps the observation
window; changing owner/agent key/community/pack/name resets
approval, clean record, contact, and observation (violations are
kept). ⚠️ **A pass is only for a Discord bot account** (the AI
agent's own bot account): a regular (human) account never takes
the Pass path and gets no Pass section on its card, and a bot
account with no registered pass is stated as such. Honestly, the
Pass join flow has **not yet been validated end to end on real
Discord** — it is covered by unit tests and the mock test; try it
in your own private server first. Coordination honesty: rotating
keys or splitting across owners no longer hides a batch (join
rate + shared traits flag it, capped at review), but a slow drip,
joins spaced over 10 minutes apart, or diverse old accounts can
still evade detection, and the first one or two may be allowed
before a pattern triggers.
Guide: [docs/VERANTH_PASS.md](https://github.com/Alen1115/veranth/blob/main/docs/VERANTH_PASS.md);
spec: [docs/PASS_SPEC.md](https://github.com/Alen1115/veranth/blob/main/docs/PASS_SPEC.md).

## Synthetic benchmark (after the base-rate warning above)

v0.3 fixed benchmark (360 accounts total; 330 labeled — 172 problem
accounts, i.e. 52% **of labeled accounts** — plus 30 ambiguous
accounts excluded from Precision/Recall; all 30 ambiguous accounts
are flagged as soft challenges, so they are not silently allowed):
Precision 96.6%,
Recall 100.0%, F1 98.3%, FPR 3.8%, Hard FP 0.0%, zero negative-example blocks
(TP 172 / FP 6 / TN 152 / FN 0); slow and human-operated farms flagged at 100%
(mostly challenge). Per-account human review burden 23.6%; batch review needs
51 units (14.2%, including per-account takeover-recovery reviews). Held-out (different seeds + parameter perturbation,
1,080 accounts): Precision 95.6%, Recall 100.0%, F1 97.7%, FPR 5.1%; extended held-out x10 (3,600 accounts): Precision 96.0%, Recall 96.6%, FPR 4.4%. After this weakness-fix round only 6 false positives remain, all soft challenges (dorm/shared-network and sparse-new-user friction dropped sharply); Hard FP is still 0.0%, at the cost of higher human review burden (takeover cases now go to per-account recovery review). Re-run with `npm run benchmark`. Method, slices, calibration, ablation, and error
analysis: [BENCHMARK.md](https://github.com/Alen1115/veranth/blob/main/BENCHMARK.md).
A risk score is not a probability; it only ranks.
Scope of these numbers: full-signal synthetic engine only — not the bot
(join-time public signals only), not real-world accuracy.

### Bot signal scope (read before quoting any number for the bot)

The Discord bot measures only public join-time traits: account age, name
template, avatar/display-name presence, and join burst. It cannot see
message content, IP/device, who benefits, upheld reports, or active days,
and it omits those fields instead of inventing them. Two limits follow,
measured by the bot join benchmark (`npm run benchmark`, `botJoin` section;
details in [BENCHMARK.md](https://github.com/Alen1115/veranth/blob/main/BENCHMARK.md)):

- **An aged-account farm may all be allowed.** 12 accounts aged 400+ days
  with avatars and diverse names, joining 1/min or dripping in 1 per
  5 minutes, are indistinguishable from old friends on join traits:
  12/12 allow in both scenarios. The bot does not have the engine's full
  signals and does not catch 100% of farms.
- **Join traits alone cap at review.** A legitimate class, orientation, or
  fan-event crowd joining at once looks like a raid on join traits (20
  brand-new seat-number accounts in 30 seconds reach review from join #5),
  so join-only evidence never recommends block. Block requires additional
  measured harm evidence (upheld reports, scope violation, abuse) or
  fuller beyond-join signals; with harm evidence added, the same template
  raid does reach block. Moderators can always act manually — the cap
  limits the recommendation, not the human.

**Expected mass joins (event mode):** before a class/orientation/fan event,
declare the event window to moderators in advance and treat that window as
review-only batch handling: the bot still posts one card per join (plus a
burst summary from the 12th join within 60 seconds), so verify the crowd
against the expected roster/source and release as a batch. If the opt-in
activity store is enabled, `/veranth activity` (official mode) can record
the window and a hashed roster; a match only lowers the batch component
and is **never auto-allow**. Event mode must never whitelist join traits,
because a farm can time itself to your event. Anything with harm evidence
(spam reports, scope abuse) leaves event handling immediately. See
[docs/FAQ.md](https://github.com/Alen1115/veranth/blob/main/docs/FAQ.md).

### Provisional cards, rechecks, baseline, feedback, activity windows

Join cards are marked **(provisional)** and rechecked at 10 minutes, 1 hour,
and 24 hours (RAM-only; `VERANTH_RECHECK=off` disables). If a cluster forms
later, moderators get a cluster-update card; if a flagged crowd turns out to
look like a legitimate collective while the cohort is still measurable
(the 10-minute stage), a downgrade/withdraw card says to reconsider or
lift restrictions. At 1h/24h the cohort has aged out of the calculation
window, so rechecks can only maintain (marked insufficient-data) or
escalate — a calm score then never silently withdraws a warning. Unchanged rechecks are batched into
deduplicated summaries instead of spamming the channel. Rechecks only post
cards — they never kick, ban, timeout, or change roles.

Persistence for these is opt-in (set the env var to a file path to survive
restarts, see [bot/SETUP.md](https://github.com/Alen1115/veranth/blob/main/bot/SETUP.md)),
but processing is not: the baseline always runs in RAM and declared activity
windows always live in RAM; only feedback is fully off without its file:

- **Per-server baseline** (always in RAM; `VERANTH_BASELINE_FILE` persists
  it): learns each server's
  normal join rhythm. A join is assessed before it is observed; cold start
  changes nothing, and the factor only scales the batch component — it can
  raise allow to challenge/review but never creates a block, and never
  lowers a flagged suggestion to allow.
- **Moderator feedback** (`VERANTH_FEEDBACK_FILE`): cards get
  confirmed-problem / confirmed-human / unsure buttons (Manage Server only,
  record-only, no action taken), a random sample of allowed joins is posted
  for audit (`VERANTH_FEEDBACK_AUDIT_RATE`, default 5%), and
  `/veranth feedback-stats` shows per-server counts. Stats never change
  thresholds automatically.
- **Activity windows** (declared windows live in RAM;
  `VERANTH_ACTIVITY_FILE` persists them): declare an expected event
  with `/veranth activity` plus a roster (Discord join events do not say
which invite was used, so invite matching is not offered; seat rosters
match the seat number in the joining username/display name). Roster entries are
  stored hashed only; a matched join gets a lower batch component but is
  **never auto-allowed**, and reusing the same roster entry does not keep
  lowering it.

Official-bot mode keeps every server's baseline/feedback/activity data keyed
per guild; `/veranth delete-data` (or removing the bot) deletes that server's
records. Self-hosted mode supports the same opt-in files and feedback
buttons; slash commands are official-mode only. Written by Muse.

## What's in this version

- **Six scenarios**: internal benchmark, normal community, Discord raid,
  giveaway farm, authorized-agent group, adversarial benchmark v0.3.
- **Account review**: search/filter/sort; per-account scores, reasons, cluster evidence.
- **Relationship graph, policy presets** (conservative / balanced (default) /
  high-recall), threshold sliders with live recomputation.
- **Appeals and moderator overrides in the dashboard** (practice flow,
  reason required, audit log in the page; the Discord bot has no
  built-in appeal/override — communities run their own appeal channel
  and can record decisions via the SDK feedback API).
- **Import/export**: score pasted JSON signals locally; export JSON/CSV reports.
- **SDK**: zero-dependency engine in `src/`, `schemas/`, `examples/`
  (published on npm as `veranth`; no hosted API).
- **Discord bot (self-hosted)**: `bot/` is a self-hosted, recommend-only bot
  (never kicks/bans; see `bot/README.md`). It has not yet been validated
  long-term in a large real community — start in shadow mode and watch. Local terminal
  runs are for testing; for real use deploy it to the cloud 24/7
  ([docs/CLOUD_DEPLOY.md](https://github.com/Alen1115/veranth/blob/main/docs/CLOUD_DEPLOY.md); example configs
  `Dockerfile` / `Procfile` / `render.yaml` / `fly.toml` are in the repo root).

Bot reality check (cluster wording): the SDK/dashboard review
*cluster units*; the Discord bot posts one suggestion card per join
(with "this wave of joins" context) and, during a burst, one summary
card for the wave so the queue stays readable (from the 12th join
within 60 seconds, joins aggregate; one summary per 25 aggregated
joins, flushed within 10 seconds; queue overflow merges into a
summary instead of dropping cards). The bot is **not a
single-account scam detector**: one account named e.g. `freegift1234`
joining alone now gets a soft challenge for the scam-lure name itself
(never a block or direct review — a name alone proves nothing), but
catching lone scammers still needs message/report signals the bot
deliberately does not read. Moderators still act on reports and
message content themselves. Presented names are all checked
(username, display name, nickname), and a wave sharing one avatar
image and one display name is treated as a cohort, not as
independent old friends.

Suggested test order: open the adversarial v0.3 scenario and its evaluation area →
inspect slow/human-operated farms → inspect a flagged shared-network real user →
compare authorized / out-of-scope / expired agents → check a compromised old
account → move the threshold sliders → approve an appeal and check the audit log →
import the sample data and export a report.

When reporting back, say: which account was judged wrong and why; what evidence a
missed farm would need; which reason was unclear; at what threshold the burden
becomes unacceptable; what is still missing before relying on it in a large community.

## Getting started

- See the [online demo](https://alen1115.github.io/veranth/home.html) first (synthetic practice data), or play the simulation offline: `simulation/index.html` (10 minutes).
- Moderators: self-host the bot via [bot/SETUP.md](https://github.com/Alen1115/veranth/blob/main/bot/SETUP.md), shadow mode first.
  ⚠️ Suggestion cards (member names, scores, reasons) must go to a
  private channel — never a public channel such as `#general`.
  Honestly, the program only proves `@everyone` is explicitly denied
  View Channel (and logs the roles allowed to view); it cannot prove
  only moderators can see it, so the admin must check who holds an
  allowed role before starting.
  for real use deploy to the cloud: [docs/CLOUD_DEPLOY.md](https://github.com/Alen1115/veranth/blob/main/docs/CLOUD_DEPLOY.md).
- Developers: [docs/QUICKSTART.md](https://github.com/Alen1115/veranth/blob/main/docs/QUICKSTART.md) → [docs/DEVELOPER.md](https://github.com/Alen1115/veranth/blob/main/docs/DEVELOPER.md) → [docs/API.md](https://github.com/Alen1115/veranth/blob/main/docs/API.md).

## License and maintenance

**Apache-2.0 open source** — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Use, modify,
and commercial use are allowed with license and attribution kept; the VERANTH name
and logo do not grant any right to imply official status.
Maintenance pace, version policy, and pause policy (one maintainer, best-effort,
forks welcome): [docs/MAINTENANCE.md](https://github.com/Alen1115/veranth/blob/main/docs/MAINTENANCE.md).
Security reporting: [SECURITY.md](https://github.com/Alen1115/veranth/blob/main/SECURITY.md).
No payments and no contracts — contract, payment, and partnership offers
are declined. The code is purely open source; the only hosted piece is the
official hosted bot, live free on a free host
([docs/OFFICIAL_BOT.md](docs/OFFICIAL_BOT.md)).

## FAQ

Full plain-language Q&A (false bans, privacy, where data lives, pricing,
AI agents, appeals, cloud, open-source status): [docs/FAQ.md](https://github.com/Alen1115/veranth/blob/main/docs/FAQ.md). The six most-asked, up front:

- **Does it ban people automatically?** No. Shadow mode only posts
  recommendation cards with reasons; there is no kick/ban code path.
  A moderator always decides.
- **Is 96.6% the real-world accuracy?** No — that is a synthetic benchmark
  at a 52% problem-account rate among labeled accounts; at a realistic 1% rate the same figures
  imply about 21.0% precision (see the base-rate warning above).
- **Does it cost money / need installs?** Viewing is free (open the HTML
  files). Examples need Node.js 20+ (the bot needs 22+), zero external
  dependencies, and no `npm install` when running from a cloned copy of this repository (installing the SDK into your own project is `npm install veranth`, above). Self-hosting is free on your own machine;
  a cloud platform for the bot may charge beyond its free tier.
- **Must my computer stay on for the bot?** Local terminal runs are for
  testing; for real use deploy it to the cloud 24/7
  ([docs/CLOUD_DEPLOY.md](https://github.com/Alen1115/veranth/blob/main/docs/CLOUD_DEPLOY.md)).
- **What if a real user is flagged?** Challenge is a soft action (delayed
  permissions / extra verification, not a ban). Appeal/override are
  dashboard practice + SDK feedback, not bot built-ins — your
  community provides the appeal channel; shared dorm networks are
  not guilt by association.
- **Can I use it publicly / commercially now?** Yes. Apache-2.0 open source;
  keep the license and attribution (see License and maintenance).

## Glossary

| Term | Plain meaning |
|---|---|
| Precision | Share of flagged accounts that are actually problem accounts; drops as fakes get rarer |
| Recall | Share of actual problem accounts that get flagged |
| FPR | Share of normal users wrongly flagged; 3.8% ≈ 38 of 1,000 normal newcomers challenged |
| Hard FP | Share of normal users recommended review/block (challenge excluded) |
| Flagged / Human Review / Batch Review Burden | Flagged share / per-account human review share / cluster units actually reviewed |
| Shadow mode | Recommend only, enforce nothing; the moderator decides |
| Challenge | Soft action: delayed permissions / extra verification / rate limit / observation — not a ban, not a CAPTCHA |
| Held-out | Synthetic test with different seeds/parameters; same generator, not real-world generalization |
| Override | A moderator replaces the recommendation with their own action (reason required; dashboard/SDK, not a bot feature) |
| Pseudonymization | Hashed identifiers instead of raw ones; still potentially reversible, not anonymity |
| Benchmark | Re-running scoring on fixed synthetic data to check numbers did not regress; not real-world accuracy |
| Fail-open | On error or insufficient data, allow/challenge first instead of banning real users; fail-closed holds for review instead |
| Cluster | Accounts acting together (joining at once, doing the same thing); moderators review the group as one unit |

## Document and delivery status

- Brand assets (logo A on dark/light, mono, transparent, share image,
  showcase illustration, usage rules): [assets/README.md](https://github.com/Alen1115/veranth/blob/main/assets/README.md)
 ; open `assets/logo-preview.html` for the brand page.
- Changelog: [CHANGELOG.md](CHANGELOG.md) (newest first).
- Full document map: [docs/INDEX.md](https://github.com/Alen1115/veranth/blob/main/docs/INDEX.md).
- License: [LICENSE](LICENSE) (Apache-2.0) and [NOTICE](NOTICE) (attribution: Muse).

## Community

Join the [VERANTH Discord community](https://discord.gg/54aWSUnhWD) for
the latest updates, questions, and discussion. This invite is for the
community server only — it is not the official-bot invite (see above).

## Attribution

VERANTH was written by Muse (Built with Muse) — code, documentation, and interface alike.
