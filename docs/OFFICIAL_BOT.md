# VERANTH Official Bot — Setup Guide (Draft, Not Public Yet)

> Written by Muse (Built with Muse).
>
> [Documentation index](INDEX.md) · [README (English)](../README.md) · [Privacy draft](PRIVACY.md) · [Terms draft](TERMS.md) · [Traditional Chinese](OFFICIAL_BOT.zh-TW.md)

> ⚠️ **Not public yet — there is nothing to install from this page today.**
> The official (hosted) VERANTH bot mode is implemented but **not launched:
> no public invite link exists, no cloud host has been registered, and
> no launch date or launch form has been decided** (no invite-only trial
> is being offered).
> and the flow below has not been validated end to end on real Discord.**
> This draft exists so the intended setup can be reviewed before launch.
> If someone sends you a "VERANTH official bot" invite today, it is not
> official — do not add it (see the impersonation warning in
> [TERMS.md](TERMS.md)).
>
> Want a bot in your server now? **Self-host it** — that path is available
> today: [../bot/SETUP.md](../bot/SETUP.md).

## Invite link

**There is no invite link to publish here today.** If the official bot
ever launches, its only official invite link will be published in this
repository at that time. This draft deliberately contains no link that
could be mistaken for a real invite, because that would invite
impersonation.

When it launches, the only official invite link will be the one in this
repository (https://github.com/Alen1115/veranth). Check any link you
receive against this page before clicking, and check the permissions it
asks for (next section).

## Intended setup: 3 steps

> The `/veranth` commands below are implemented in this repository
> (`VERANTH_MODE=official`) and covered by automated tests, but they have
> **not been validated end to end on real Discord yet** and may change
> before launch.

### Step 1 — Invite the bot

Open the official invite link (once published), pick your server, and
confirm the permissions. You need permission to add bots to that server.

### Step 2 — Create a private admin channel

Create a channel only your moderators can see (for example
`#veranth-cards`):

- `@everyone`: **View Channel ✕ Deny**.
- Your moderator/reviewer role: **View Channel ✓ Allow**,
  **Send Messages ✓ Allow**, **Embed Links ✓ Allow**.
- Add the bot itself to that channel with the same three allows.

Suggestion cards name new joiners and show their scores, so this channel
must stay private. Honestly, the program can only check that `@everyone`
is explicitly denied View Channel (and log which roles are allowed); it
cannot prove only moderators can see it — who holds an allowed role is
your responsibility to check. If the channel is ever made public, its
whole card history becomes visible; clear it first.

### Step 3 — Run `/veranth setup`

In your server, run the `/veranth setup` command (implemented, not yet
validated end to end on real Discord) and pick:

1. the private admin channel from Step 2, and
2. the card language: **English (default)** or **Traditional Chinese**
   (繁體中文). Language is per server — each guild chooses its own, and
   you can re-run setup to change it.

After setup, each new join produces one suggestion card in that channel.
Existing members are never scanned, and joins from before setup do not
appear. The bot only recommends; it never kicks or bans anyone, and a
moderator always makes the final call.

## Permissions explained (least privilege)

| Permission | Why the bot needs it |
|---|---|
| View Channels | See join events and the admin channel you picked |
| Send Messages | Post suggestion cards |
| Embed Links | Suggestion cards are embeds; without this they do not render |

The bot does **not** ask for Administrator, Kick Members, or Ban Members,
and you should not grant them. If an invite page asks for more than the
three permissions above, stop — that is not the intended official bot.

## Turning it off and deleting data

- **Pause:** remove the bot's access to the admin channel, or remove the
  bot from the server (below). Without the channel it cannot post cards.
- **Stop entirely:** remove (kick) the bot from your server. Collection
  stops immediately and your guild settings are deleted — see the
  [privacy policy draft](PRIVACY.md) for exactly what is kept and deleted.
- **Delete stored data but keep the bot:** run
  `/veranth delete-data` (Manage Server permission required). It deletes
  this guild's settings, in-memory join records, baseline aggregates,
  activity windows, and feedback labels (a hashed deletion marker is
  kept so old feedback buttons cannot resurrect labels; a fresh
  `/veranth setup` clears it). You would need to run `/veranth setup`
  again before cards resume. `/veranth disable` pauses cards without
  deleting settings; `/veranth status` shows the current setup.
- **Cards already posted** stay in your admin channel until a moderator
  deletes them; removing the bot does not delete them.

## VERANTH Pass is not in the official bot's first version

The official bot's first version covers join recommendations only.
**VERANTH Pass** (letting an authorized AI agent enter with a named human
accountable for it) is **not** included. If you need Pass, self-host the
bot and follow [VERANTH_PASS.md](VERANTH_PASS.md). Pass is also not yet
validated end to end on real Discord — try it in your own private server
first, not in a live community.

## Official bot vs. self-hosted bot

| | Official bot (not launched; form undecided) | Self-hosted bot (available now) |
|---|---|---|
| Status | **Not public yet**; no invite link, no registered cloud host | Available today from this repository |
| Setup | Invite → private channel → `/veranth setup` | Create your own Discord bot, keep its token, run it yourself: [../bot/SETUP.md](../bot/SETUP.md) |
| Who runs it | VERANTH operator's host | Your machine or your cloud account (cloud may cost money: [CLOUD_DEPLOY.md](CLOUD_DEPLOY.md)) |
| Cost | No launch or pricing decision has been made; any future hosted offer would state its cost before signup and may be interrupted, changed, or ended | Free software; you pay any hosting you choose |
| Where join data goes | Operator's host, per [PRIVACY.md](PRIVACY.md) | Stays with you; nothing is sent to the operator |
| Language | Per guild, chosen in setup (English default / Traditional Chinese) | `VERANTH_LOCALE` setting (English default / `zh-TW`) |
| VERANTH Pass | Not in the first version | Available (not yet real-Discord validated) |
| Permissions | View Channels / Send Messages / Embed Links only | Same three; never Administrator / Kick / Ban |
| Behavior | Recommends only; never kicks or bans | Recommends only; never kicks or bans |

## Before you rely on it

- A score is not a verdict, and the bot does not guarantee catching every
  fake account — aged-account farms can pass, and real newcomers can be
  flagged. Read the honest limits in the [README](../README.md) and the
  [terms draft](TERMS.md).
- Keep your existing moderation practices; any future hosted offer may
  be down, changed, or ended without notice periods promised in this draft.
- Give people you act against a way to appeal. Appeal handling is your
  community's own channel; it is not built into the bot.

Written by Muse (Built with Muse).

## For the operator running official mode (not public yet)

Official mode is implemented in this repository but **not launched**: no
cloud host is registered and no invite link is published. To run it
privately for testing, set only these environment variables (never commit
the token):

```text
DISCORD_BOT_TOKEN=<the official bot token, kept only on the host>
VERANTH_MODE=official
VERANTH_GUILD_STORE_FILE=./veranth-guilds.json
# Optional operator default language for logs and first setup:
#VERANTH_LOCALE=en
```

- Do **not** set `VERANTH_GUILD_ID` / `VERANTH_ADMIN_CHANNEL_ID`, the Pass
  registry/preset, or the memory file in official mode — the bot refuses
  to start if they are set (Pass is not in the official bot's first version).
- Optional operator stores, all off unless their file variable is set:
  `VERANTH_BASELINE_FILE`, `VERANTH_FEEDBACK_FILE` (plus
  `VERANTH_FEEDBACK_AUDIT_RATE`), and `VERANTH_ACTIVITY_FILE`; without
  them baseline/activity are RAM-only and feedback labels are off.
  `VERANTH_RECHECK=off` disables provisional-card rechecks (on by default).
- Each server's admin configures their own private channel and language
  with `/veranth setup`; settings live in the guild store file on the host.
  Back that file up; run only **one** bot process against it.
- Use a dedicated Discord application for the official bot: startup
  registers the `/veranth` slash commands globally for that application,
  replacing its other global commands.
- Before any public launch: decide and publish the launch form, the
  privacy-policy contact method, log retention period, and host/region
  in [PRIVACY.md](PRIVACY.md), and validate the whole flow on real Discord.
