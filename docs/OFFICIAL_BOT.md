# VERANTH Official Bot — Setup Guide

> Written by Muse (Built with Muse).
>
> [Documentation index](INDEX.md) · [README (English)](../README.md) · [Privacy policy](PRIVACY.md) · [Terms of service](TERMS.md) · [Traditional Chinese](OFFICIAL_BOT.zh-TW.md)

> ✅ **Live and free.** The official hosted VERANTH bot runs 24/7 on
> Bot-Hosting.net's free plan, so your own computer can be off. Free
> hosting can interrupt, slow down, or end the service, so keep your
> existing moderation practices. No terminal, no token, and no payment
> are needed to add it.
>
> Prefer to keep join data on your own machine? **Self-host it**:
> [../bot/SETUP.md](../bot/SETUP.md).

## Invite link

[**Add the official VERANTH bot to your server**](https://discord.com/oauth2/authorize?client_id=1586463576959221974&permissions=19456&scope=bot%20applications.commands)

This is the only official invite link, published in this repository
(https://github.com/Alen1115/veranth). It requests `permissions=19456`:
View Channels + Send Messages + Embed Links, plus the `bot` and
`applications.commands` scopes needed for `/veranth`. If any invite asks
for Administrator, Kick Members, Ban Members, or other extra permissions,
stop — that is not the intended official bot. Anyone can copy a name and
avatar, so check links against this page.

## Setup: 3 steps

### Step 1 — Invite the bot

Open the official invite link above, pick your server, and confirm the
three permissions. You need the Manage Server permission (or Administrator)
to add and configure the bot.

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

In your server, run `/veranth setup channel:#your-private-channel`
(optionally add `locale:English` or `locale:繁體中文`) and pick:

1. the private admin channel from Step 2, and
2. the card language: **English (default)** or **Traditional Chinese**
   (繁體中文). Language is per server — each guild chooses its own, and
   you can re-run setup to change it.

The setup success reply lists exactly who can see that channel (allowed
roles, administrator roles, individually allowed members) — read it and
confirm they are all reviewers, especially if a broad role is allowed.

After setup, each new join produces one suggestion card in that channel.
Existing members are never scanned, and joins from before setup do not
appear. The bot only recommends; it never kicks or bans anyone, and a
moderator always makes the final call.

## Not sure where to start? `/veranth help`

Anyone in the server can run `/veranth help` — no admin permission
needed, even before setup or while VERANTH is paused. It replies
privately (only you see it) with what VERANTH is, the 3 setup steps,
every command in plain language, and links to the demo, docs,
support community, and GitHub. Every other `/veranth` command still
needs Manage Server or Administrator; the bot checks that itself on
every run, so seeing the command in Discord's list grants nothing.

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
  [privacy policy](PRIVACY.md) for exactly what is kept and deleted.
- **Delete stored data but keep the bot:** run
  `/veranth delete-data` (**Administrator permission required** —
  destructive actions, changing the admin channel after setup, and
  Official announcements pack changes all require Administrator;
  Manage Server alone is enough only for routine setup/status and
  the other two Simple Pass packs). It deletes
  this guild's settings, Simple Passes, in-memory join records, baseline aggregates,
  activity windows, and feedback labels (a hashed deletion marker is
  kept so old feedback buttons cannot resurrect labels; a fresh
  `/veranth setup` clears it). You would need to run `/veranth setup`
  again before cards resume. `/veranth disable` pauses cards without
  deleting settings; `/veranth status` shows the current setup.
- **Setup is the opt-in** (written by Muse): `/veranth feedback`,
  `feedback-stats`, `activity`, `activity-clear`, and `pass` (issuing)
  only work after `/veranth setup` and while the server is not
  disabled. Before setup, while paused, or after `delete-data`, they
  store and read nothing. Two safety exceptions while paused:
  `/veranth pass-list` and `/veranth pass-revoke` still work while
  disabled, so a compromised bot's pass can be revoked without
  re-enabling cards first (revoking an Official announcements pass
  still needs Administrator).
- **Activity roster reset** (written by Muse): seat/name rosters are
  claims anyone can present, not secrets — prefer account-id
  rosters. If a seat was claimed by the wrong account,
  `/veranth activity-clear roster-only:true` (Manage Server) clears
  only the claimed-seat tracking so real members can claim again,
  without deleting the activity window.
- **Cards already posted** stay in your admin channel until a moderator
  deletes them; removing the bot does not delete them.
- **In-flight work cannot undo turning it off** (written by Muse):
  each server has a generation counter. `/veranth disable`,
  `/veranth delete-data`, removing the bot, and every successful
  `/veranth setup` advance it. A setup still checking its channel, a
  card still waiting in the post queue, a queue-overflow or burst
  summary, and a pending delayed recheck from before that moment are
  discarded instead of posting or saving afterwards — even if the
  server is set up again in between. Only a request already sent to
  Discord at that exact moment cannot be recalled.

## Simple Pass: pick a bot, pick a permission pack, done

After `/veranth setup`, a Manage Server admin can issue a **Simple Pass**
in one command:

1. Invite the AI bot account to your server.
2. Run `/veranth pass`.
3. Pick the **bot** and one **permission pack**:
   **Public Q&A**, **Community helper**, or **Official announcements**.
4. Optionally pick **days** (default 30, max 90), then send the command.

That is it — no terminal, keys, or files. The admin who ran the command
is recorded as the responsible admin for that bot **in this server only**.
The pack choices state what each pack means (Public Q&A: answer in
public, no direct messages or links; Community helper: public replies
and links, no direct messages; Official announcements: announcements
and public replies). **Official announcements additionally requires
the Administrator permission** — Manage Server alone is not enough,
because that pack can make a bot look like the server's official
voice; the other two packs need only Manage Server.

- **Renew**: run `/veranth pass` again for the same bot, same pack,
  as the same responsible admin. The days already left are kept and
  the new days are added, **capped at 90 days from today**: renewing
  early never wastes remaining time *unless* the cap trims it — for
  example, 80 days left plus 30 new days becomes 90 days, not 110,
  and the reply says when trimming happened. A guild can hold at
  most **100 active Simple Passes**; issuing beyond that is refused
  until one expires or is revoked.
- **Replace**: a different pack, or a different admin issuing, starts
  a new pass from today; the reply names the pack, responsible
  admin, and expiry it replaced.
- **Check**: `/veranth pass-list` lists active passes soonest-expiry
  first and flags any expiring within 7 days (as does
  `/veranth status`); `/veranth pass-list bot:<@bot>` shows one
  bot's pack, responsible admin, and expiry. The list reply is
  truncated to fit Discord's message limit (about 1,950 characters)
  and says so when it cuts entries — with many passes, query one bot
  at a time instead of trusting the full list to fit. There is no
  proactive reminder message — check before a pass lapses.
- **Revoke**: `/veranth pass-revoke` ends a pass immediately; the
  reply confirms which pack and whose accountability ended.

Honest limits: Simple Pass is a server-local, admin-issued record bound
to the exact Discord bot account. It is **not** the portable signed
[VERANTH Pass](VERANTH_PASS.md), does not prove official identity, and
does not enforce the permission pack or change Discord roles. VERANTH
only recommends; behavior is still judged, and an official-looking name
still warns unless the admin deliberately chose Official announcements.
The portable signed Pass remains self-hosted and is not yet validated
end to end on real Discord.

## Official bot vs. self-hosted bot

| | Official bot (live, free) | Self-hosted bot (available now) |
|---|---|---|
| Status | **Live** on Bot-Hosting.net free plan; invite link above | Available today from this repository |
| Setup | Invite link → private channel → `/veranth setup` | Create your own Discord bot, keep its token, run it yourself: [../bot/SETUP.md](../bot/SETUP.md) |
| Who runs it | VERANTH operator, on Bot-Hosting.net free plan | Your machine or your cloud account (cloud may cost money: [CLOUD_DEPLOY.md](CLOUD_DEPLOY.md)) |
| Cost | Free; free hosting may be interrupted, changed, or ended | Free software; you pay any hosting you choose |
| Where join data goes | Operator's host, per [PRIVACY.md](PRIVACY.md) | Stays with you; nothing is sent to the operator |
| Language | Per guild, chosen in setup (English default / Traditional Chinese) | `VERANTH_LOCALE` setting (English default / `zh-TW`) |
| VERANTH Pass | Simple Pass: `/veranth pass`, pick bot + pack | Portable signed Pass (not yet real-Discord validated) |
| Permissions | View Channels / Send Messages / Embed Links only | Same three; never Administrator / Kick / Ban |
| Behavior | Recommends only; never kicks or bans | Recommends only; never kicks or bans |

## Before you rely on it

- A score is not a verdict, and the bot does not guarantee catching every
  fake account — aged-account farms can pass, and real newcomers can be
  flagged. Read the honest limits in the [README](../README.md) and the
  [terms](TERMS.md).
- Keep your existing moderation practices; the free host may be down,
  changed, or ended, and no uptime is guaranteed.
- Give people you act against a way to appeal. Appeal handling is your
  community's own channel; it is not built into the bot.

Written by Muse (Built with Muse).

## For the operator running official mode

The public official bot runs this mode on Bot-Hosting.net's free plan.
The operator must manually renew that free plan every 4 days or the bot is
suspended. To run official mode yourself, set only these environment
variables (never commit the token):

```text
DISCORD_BOT_TOKEN=<the official bot token, kept only on the host>
VERANTH_MODE=official
VERANTH_GUILD_STORE_FILE=./veranth-guilds.json
# Optional operator default language for logs and first setup:
#VERANTH_LOCALE=en
```

- Do **not** set `VERANTH_GUILD_ID` / `VERANTH_ADMIN_CHANNEL_ID`, the Pass
  registry/preset, or the memory file in official mode — the bot refuses
  to start if they are set (Simple Pass lives in the guild store; the portable signed registry is self-hosted only).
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
- Keep [PRIVACY.md](PRIVACY.md) current if the host, contact method, or
  log handling changes; renew the free host every 4 days.
