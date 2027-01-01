# VERANTH Official Bot — Privacy Policy

> Written by Muse (Built with Muse).
>
> [Documentation index](INDEX.md) · [README (English)](../README.md) · [Official bot setup](OFFICIAL_BOT.md) · [Terms of service](TERMS.md) · [Traditional Chinese](PRIVACY.zh-TW.md)

> The official VERANTH bot is live and free, hosted on
> Bot-Hosting.net's free plan. This page describes how that hosted bot
> handles data. It is not legal advice.

## Two different setups — read the one you use

| | Official bot (live, free) | Self-hosted bot (available now) |
|---|---|---|
| Who runs the bot | The VERANTH operator, on a host the operator chooses | You (the community admin), on your own machine or your own cloud account |
| Where join data is processed | On the operator's host | On your machine / your cloud account |
| Does the VERANTH operator receive your server's data? | Yes — only the items listed under "What the official bot collects" | No. Nothing is sent to the VERANTH operator unless you choose to send it yourself (for example in a bug report) |
| Who controls retention and deletion | The operator, following this policy | You. See [../bot/SETUP.md](../bot/SETUP.md) and [PRIVACY_SECURITY.md](PRIVACY_SECURITY.md) |

The rest of this page is about the **official bot only**. If you self-host,
this policy does not describe your setup; you are responsible for telling
your own members what your bot stores.

## What the official bot collects

Only public join-time signals and the settings needed to run in your server
(a Discord server is called a "guild" in Discord's API):

- **Guild settings**: the guild ID, the private admin channel you pick during
  setup, the card language you choose (English or Traditional Chinese),
  whether cards are enabled, the Discord user ID of the admin who last
  configured it (`configuredBy`), and when it was created/last updated.
- **Simple Pass records** (only when an admin issues one): the Discord
  bot account ID, the responsible admin's Discord user ID, the permission
  pack, and issue/expiry times, stored per guild in the guild settings
  file. Revoking removes the record; `/veranth delete-data` deletes all
  of that guild's Simple Passes. Expired passes never authorize.
- **Join signals for people who join after setup** — the complete list of
  join-time fields the bot reads from Discord's join event: Discord user
  ID; username, global display name (including whether one is set at
  all), and server nickname if one is set (all presented names are
  checked for scam-lure words and name templates); whether the account
  has an avatar (and the avatar reference Discord provides; identical
  avatar references across a join wave are compared, in RAM only);
  account age (derived from the account creation date Discord exposes);
  the time they joined your guild; whether membership screening is
  still pending (`pending`); whether Discord flags the account as a
  bot; the account's public badge flags (`public_flags`, for example
  staff/partner/early-supporter badges); and the legacy discriminator
  value if Discord still provides one. Nothing else about the account
  is read at join time.
- **Derived results**: the recommendation card the bot posts in your private
  admin channel (scores and plain-language reasons), short-lived join
  memory used to notice a wave of accounts joining together, and
  provisional-card recheck records held in memory for up to 24 hours.
- **Per-guild baseline and activity data — always processed in RAM**:
  baseline aggregates (hourly counters of join volume and trait shares;
  no user ids or names) are computed for every guild whether or not the
  operator enables a file, and activity windows an admin declares (time
  window plus HMAC-hashed roster entries; roster plaintext is not stored,
  though short seat numbers are low-entropy and could be guessed by
  someone holding the state file) live in RAM when declared. The
  operator's file settings only control whether these survive a restart.
  Admin feedback labels (guild/account/reviewer ids, label,
  recommendation, risk score, timestamps; no usernames or free text) are
  the exception: they exist only if the operator enables the feedback file.
- **Operational logs**: records needed to keep the bot running and debug
  failures. These logs **do contain names**: each join logs the joining
  member's display name and the recommendation, and channel-privacy
  checks log guild, channel, and role names plus who can see the admin
  channel; setup/disable/delete-data log guild, channel, and admin user
  IDs. Treat console logs as member data, not as anonymous telemetry.

Existing members are not scanned. Only joins that happen after setup produce
cards.

## What the official bot does not collect

- **No message content** — the bot does not read, store, or score what anyone
  writes, in channels or in DMs.
- **No IP addresses, device identifiers, or location.**
- **No identity documents, real names, email addresses, or passwords.**
- **No face or biometric recognition, and no KYC** (identity verification).
- **No payment information** — the official bot is free and collects
  no payment information.

The bot also has **no kick or ban permission** and cannot remove anyone. It
only posts recommendation cards for moderators; a human always decides.

## Why this data is used

- To score a new join and explain the recommendation to your moderators.
- To notice coordinated join waves (many similar accounts arriving together).
- To remember each guild's channel and language settings.
- To operate, secure, and debug the service.

Data is **not sold**, not used for advertising, and not used to build
profiles of people across servers. Join data from one guild is not shown to
another guild.

## How long data is kept

- **Guild settings** are kept while the bot is in your guild. They are
  deleted when the bot is removed from the guild or when an admin runs
  `/veranth delete-data`.
- **Join memory**: the join cohort used to spot waves covers roughly
  the last 2 hours and lives in RAM; provisional-card recheck
  records also live in RAM for up to 24 hours. A restart forgets both.
  They are not a permanent history of your members.
- **Baseline / activity / feedback**: baseline hourly aggregates are
  retained for 28 days by default (in RAM, and across restarts only if
  the operator enabled the baseline file; a restart without the file
  forgets them). Declared activity windows last at most 31 days; when a
  window ends, its roster hashes and used-entry hashes are deleted the
  next time the bot processes a join, declaration, status/list, flush,
  or restart — if the bot is off or idle past the end, the hashes remain
  in the activity file until it next runs. Feedback labels exist only
  with the feedback file: pending random-audit samples stop counting as
  pending after 30 days (the record remains until re-sampled, labelled,
  or deleted), while admin feedback labels are kept until
  `/veranth delete-data` or bot removal deletes them. Deleting feedback
  leaves a hashed deletion marker (no plaintext guild id, no label
  data) so old feedback buttons cannot resurrect labels; a fresh
  `/veranth setup` clears that marker.
- **Recommendation cards** live in your Discord admin channel. Discord holds
  them, not the bot's database, and they stay until a moderator deletes them
  — removing the bot does **not** delete cards already posted. If that
  channel is ever made public, its whole history becomes visible, so clear
  it before changing its permissions.
- **Operational logs**: the free host keeps console logs (which contain
  display names and recommendations, as above) for operating and
  debugging the bot. No separate long-term log archive is kept by
  VERANTH; the host's own retention is governed by Bot-Hosting.net.

## How to delete your data

1. **Remove the bot from your guild.** This stops all further collection and
   triggers deletion of your guild settings.
2. **Run `/veranth delete-data`**
   to delete your guild's settings, in-memory join records, baseline
   aggregates, activity windows, and feedback labels while keeping the
   bot installed (the hashed deletion marker above remains until a
   fresh setup);
   you would need to run setup again before cards resume.
3. **Delete recommendation cards** in your admin channel yourself — only
   your moderators can delete messages in your server.
4. **Contact the operator** for anything the above does not cover via
   the [VERANTH Discord community](https://discord.gg/54aWSUnhWD)
   (#support) or a GitHub issue — but never post personal data, tokens,
   or card screenshots publicly; ask for a private channel first.

Individual members who believe a card about them is wrong should contact
their own server's moderators first: moderators control the cards and make
every decision. The bot's score is a recommendation, not a verdict of fact.

## Sharing and subprocessors

Data is shared only with the infrastructure needed to run the bot: Discord
(which delivers join events and hosts the cards) and Bot-Hosting.net,
the free host that runs the official bot. The exact server region is
assigned by that host and is not controlled by VERANTH. Data is not sold
or shared for marketing.

## Changes to this policy

If this policy changes, the change will be announced in this
repository and in the bot's setup flow before it takes effect for existing
guilds. Removing the bot remains available at any time if you do not agree
with a change.

## Related documents

- [OFFICIAL_BOT.md](OFFICIAL_BOT.md) — official bot setup and invite link
- [TERMS.md](TERMS.md) — terms of service
- [PRIVACY_SECURITY.md](PRIVACY_SECURITY.md) — privacy and security floor for
  every deployment, including self-hosted
- [FAQ.md](FAQ.md) — plain-language questions about false positives and appeals

Written by Muse (Built with Muse).
