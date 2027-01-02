# VERANTH Discord bot (self-hosted, suggestions only)

> Written by Muse (Built with Muse).

A real bot with zero dependencies (nothing to install): Node ≥22's built-in
WebSocket connects straight to the Discord Gateway (Discord's real-time
event channel), and built-in `fetch` posts the suggestion cards. No
discord.js, no `npm install`. For a first install, follow
[SETUP.md](SETUP.md) step by step; this page is the developer summary.
Traditional Chinese version: [README.zh-TW.md](README.zh-TW.md).

Anyone in the server can run `/veranth help` (private reply, no admin
permission): what VERANTH is, setup steps, every command, and links.
Self-hosted mode registers only that help command — setup stays in
`bot/.env`; the admin subcommands belong to official mode.

- Someone joins → public join signals are computed (account age, join rate
  over 1/10/30 minutes plus a 2-hour count-based resemblance
  sub-cohort (dilution/drip resistant), same-cohort same-age share, no-avatar share, name
  templates, pending = has not finished membership screening,
  public_flags = public badges, and more) → VERANTH evaluates in batch (so
  clusters are visible) → a plain-language suggestion card is posted to the
  admin channel, including this wave's join context and the honest limits.
- Join traits alone cap at review: even an extreme raid (many new accounts,
  no avatars, same name template arriving together) is suggested at most
  for review, never block. A block recommendation requires measured harm
  evidence beyond joining (for example upheld reports or scope abuse),
  which the join-only bot does not collect. A group of old friends joining
  together tops out at challenge. Signals that cannot be
  measured (beneficiary, IP, reports, etc.) are omitted, never fabricated,
  so confidence has a ceiling — see "How it decides" in [SETUP.md](SETUP.md).
- **Shadow only (suggestions-only mode)**: the code contains no kick, ban, or
  role-change API calls; it only ever suggests. Cards include the score
  direction, the admin's next step, and an appeal reminder.
- ⚠️ **Private channel only, enforced**: suggestion cards contain member
  names, scores, and reasons. The admin channel must be a private
  channel meant only for admins/moderators — never a public channel
  such as `#general`. Honestly, the program only proves `@everyone`
  is explicitly denied View Channel (and logs the roles allowed to
  view); it cannot prove only moderators can see it — who holds an
  allowed role is the admin's responsibility to check. The bot
  verifies this itself at startup, periodically, and **fresh right
  before posting every card** (the posting path has no cache — TTL 0 —
  and every post and retry forces a fresh check, so a channel turned
  public does not receive the next card): `@everyone` must be
  explicitly denied View Channel, the channel must belong to the
  bound guild, and the roles allowed to view are logged for
  confirmation. Public or unverifiable means no card is posted
  (fail closed). Honest limit: this is a re-check at post time, not
  an absolute guarantee — confirm the logged role list yourself.
- **Bound to one guild**: `VERANTH_GUILD_ID` is required; joins from any
  other guild are ignored. Turn **Public Bot** off in the Developer
  Portal so only you can add the bot to a server (SETUP.md Step 3).
- Minimal permissions: View Channels + Send Messages + Embed Links (the
  suggestion card is an embed; without this permission, posting to a private
  admin channel fails with 403) + SERVER MEMBERS INTENT. MESSAGE
  CONTENT INTENT stays off; message content is never read.
- Robustness: reconnect with backoff and jitter (random spread so clients do
  not all reconnect at once), session resume, heartbeat-ACK zombie
  detection, automatic retry on card-posting 429/5xx, duplicate-join
  de-duplication, memory caps, and plain-language configuration errors.
- The token is read only from `bot/.env` or environment variables; `.env` is
  gitignored and must never be uploaded.

Getting started: follow [SETUP.md](SETUP.md) step by step. For starting and
restarting, see `launch.html` in the project root (an offline single file
with one-click copy commands) or the `bot/start.bat` / `bot/start.sh`
templates, or run `npm run bot`. Running in a local terminal is for testing
only; **for real use, run it in the cloud 24/7** (no terminal to keep open)
— see [../docs/CLOUD_DEPLOY.md](../docs/CLOUD_DEPLOY.md). Example config
files `Dockerfile` / `Procfile` / `render.yaml` / `fly.toml` live in the
project root; the token goes in the platform's environment variables, never
in code.
Mock test (no token, no network; seven scenarios — three join, three
VERANTH Pass, one join-burst summary; success means both
"✅ … mock test finished" lines print; output is **English by
default** — set `VERANTH_LOCALE=zh-TW` for Traditional Chinese,
`VERANTH_LOCALE=en` or unset for English, same switch as the
examples): `node bot/mock-test.js`
During a join burst the bot also posts one summary card for the
wave (counts by recommendation, who to look at first); it never
batch-bans or batch-allows, and join traits alone still cap at
review. It is not a single-account scam detector: a lone
`freegift1234`-style account now gets a soft challenge for the
scam-lure name itself (never a block or direct review), but a name
alone proves nothing and lone scammers still need reports. A misspelled `VERANTH_*` config key is a
loud startup error naming the key, not silently ignored.

## Honest limitations (know these before installing)

- Synthetic calibration is not real-world accuracy: the synthetic precision
  of 96.6% is measured when problem accounts make up 52% of **labeled**
  accounts (30 ambiguous excluded from precision/recall, all flagged
  as challenges); at a
  realistic 1% share the conversion gives about 21.0%, so most flagged
  accounts are normal people. That is why suggestion cards lean on soft
  challenges and never auto-ban (shadow only).
- Signals that cannot be measured (IP, message content, reports,
  beneficiary) are omitted, so the card's "confidence" has a ceiling (about
  62). The first few raid accounts may be suggested for allow before
  evidence accumulates; read the card's "this wave of joins" context.
- A farm that reads the rules, suppresses coordination signals, or trickles
  in as small groups can still slip through (the known-rules floor). The bot
  saves admins review time; it is not a guarantee of catching every fake
  account.
- Version note: the bot needs Node 22+; the SDK examples only need Node 20+.
  Do not install the wrong one.

Optional memory file (off by default): set `VERANTH_MEMORY_FILE` to keep
minimal join traits on your own machine for 7 days so restarts resume the
cohort and slow cross-day drips score as one group. Raw names and the
token are never stored. See [SETUP.md](SETUP.md) Step 6.

Optional VERANTH Pass registry (off by default): set
`VERANTH_PASS_REGISTRY=./veranth-passes.json` (relative paths resolve
relative to the `bot/.env` directory; a state file for consumed
proofs and first-seen times lives next to the registry — keep both
private and back them up together) and joins whose account has a
registered [VERANTH Pass](../docs/VERANTH_PASS.md) get a Pass section
on the suggestion card — who is accountable, what the agent may and
may not do, proof status, recommendation, member label. Preset:
`VERANTH_PASS_PRESET=open|general|strict` in the environment
overrides the registry's preset; unset, the registry's preset is
used (default general). Pass is **only for Discord bot accounts**: a regular (human)
account never takes the Pass path (its card says so, with no Pass
section), and an unregistered bot account is stated as such.
Discord's join event cannot challenge the
joining account, so proof happens out of band with `bot/pass-cli.js`
— **registry and bot running first**, then recorded challenge
(`challenge --registry --agent-id`; self-minted/pre-signed proofs
restrict and `register` refuses them) → present →
register → join within five minutes. Registering a revoked,
expired, or forged pass is refused; changing owner/agent key,
community, pack, or name resets approval/clean record/contact/
observation (violations kept) with a loud warning; renewal keeps
observation, which is bound per guild. This flow is **not yet
validated end to end on real Discord** (unit + mock tests only). Proofs are single-use across
bot restarts and consumed only after the card is posted; a
registered pass without fresh live proof never earns allow.
Honest scope: the bot checks passes **at join time only** — it does
not enforce the permission pack or rate limit after joining, does
not change nicknames/roles (label and buttons are text for the
admin to apply manually), and does not recheck already-joined
agents, so revocation affects the next join or presentation.
Coordinated same-owner joins restrict once the pattern triggers
(3+ within 10 minutes, with a retroactive alert for earlier joins);
key rotation / multi-owner splitting is flagged by batch rate +
traits (capped at review), but a slow drip, spacing over
10 minutes, or diverse old accounts can evade it, the first one
or two may be allowed first, and an unregistered account claiming
to be an authorized AI gets the normal join card, not a Pass
block card. Official-looking names without proven authorization
warn on the card, never allow, and never carry the authorized
label. Deleting a registry entry is not revocation — add the passId
to `revocations`; stale files, cloud wipes, and backup restores can
revive revoked passes. The registry holds public material only
(passes, owner public keys, proofs, revocations) and stays on the
admin's machine. Existing installs without the setting are unchanged.
Full walkthrough: [SETUP.md](SETUP.md) Step 6. Written by Muse.
