# VERANTH Official Bot — Privacy Policy (Draft)

> Written by Muse (Built with Muse).
>
> [Documentation index](INDEX.md) · [README (English)](../README.md) · [Official bot draft](OFFICIAL_BOT.md) · [Terms draft](TERMS.md) · [Traditional Chinese](PRIVACY.zh-TW.md)

> ⚠️ **Draft — not yet in effect.** The official VERANTH bot is **not public
> yet**: there is no public invite link and no cloud host has been registered
> for it, and no launch date or launch form has been decided. This page
> describes the intended data handling for a possible future hosted
> offer so it can be reviewed before any launch. It must be re-checked
> against the actual implementation, the chosen host, and applicable
> law before the bot is offered to anyone, and the undecided items
> below (contact method, log retention, host/region) must be decided
> and published first. Until then, nobody should rely on this draft
> as a live policy.
> This is not legal advice.

## Two different setups — read the one you use

| | Official bot (not launched; form undecided) | Self-hosted bot (available now) |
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
  setup, and the card language you choose (English or Traditional Chinese).
- **Join signals for people who join after setup**: Discord user ID,
  username / display name, whether the account has an avatar (and the avatar
  reference Discord provides), account age (derived from the account creation
  date Discord exposes), and the time they joined your guild.
- **Derived results**: the recommendation card the bot posts in your private
  admin channel (scores and plain-language reasons), short-lived join
  memory used to notice a wave of accounts joining together, and
  provisional-card recheck records held in memory for up to 24 hours.
- **Optional per-guild stores, only if the operator enables them**:
  baseline aggregates (hourly counters of join volume and trait shares;
  no user ids or names stored), admin feedback labels (guild/account/
  reviewer ids, label, recommendation, risk score, timestamps; no
  usernames or free text), and declared activity windows (time window
  plus HMAC-hashed roster entries; roster plaintext is not stored,
  though short seat numbers are low-entropy and could be guessed by
  someone holding the state file).
- **Operational logs**: minimal records needed to keep the bot running and
  debug failures (for example, that a card was posted or an error occurred).

Existing members are not scanned. Only joins that happen after setup produce
cards.

## What the official bot does not collect

- **No message content** — the bot does not read, store, or score what anyone
  writes, in channels or in DMs.
- **No IP addresses, device identifiers, or location.**
- **No identity documents, real names, email addresses, or passwords.**
- **No face or biometric recognition, and no KYC** (identity verification).
- **No payment information** — no hosted offer, price, or payment
  collection exists today.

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
  `/veranth delete-data` (implemented; not yet validated on real
  Discord — see below).
- **Join memory**: the join cohort used to spot waves covers roughly
  the last 30 minutes and lives in RAM; provisional-card recheck
  records also live in RAM for up to 24 hours. A restart forgets both.
  They are not a permanent history of your members.
- **Optional stores** (only if the operator enables them): baseline
  hourly aggregates are retained for 28 days by default; declared
  activity windows last at most 31 days; pending random-audit samples
  expire after 30 days, while admin feedback labels are kept until
  `/veranth delete-data` or bot removal deletes them. Deleting feedback
  leaves a hashed deletion marker (no plaintext guild id, no label
  data) so old feedback buttons cannot resurrect labels; a fresh
  `/veranth setup` clears that marker.
- **Recommendation cards** live in your Discord admin channel. Discord holds
  them, not the bot's database, and they stay until a moderator deletes them
  — removing the bot does **not** delete cards already posted. If that
  channel is ever made public, its whole history becomes visible, so clear
  it before changing its permissions.
- **Operational logs**: no host exists yet, so no log retention period
  has been decided. ⚠️ The exact period must be stated here, in plain
  numbers, before any launch — this draft must not go live without it.

## How to delete your data

1. **Remove the bot from your guild.** This stops all further collection and
   triggers deletion of your guild settings.
2. **Run `/veranth delete-data`** (implemented; not yet validated on real Discord)
   to delete your guild's settings, in-memory join records, baseline
   aggregates, activity windows, and feedback labels while keeping the
   bot installed (the hashed deletion marker above remains until a
   fresh setup);
   you would need to run setup again before cards resume.
3. **Delete recommendation cards** in your admin channel yourself — only
   your moderators can delete messages in your server.
4. **Contact the operator** for anything the above does not cover.
   ⚠️ No private contact method has been decided or published yet;
   one must be published here before any launch. Until then, do not
   post personal data in a public issue to ask for deletion.

Individual members who believe a card about them is wrong should contact
their own server's moderators first: moderators control the cards and make
every decision. The bot's score is a recommendation, not a verdict of fact.

## Sharing and subprocessors

Data is shared only with the infrastructure needed to run the bot: Discord
(which delivers join events and hosts the cards) and the cloud host the
operator chooses. ⚠️ The chosen host has not been registered yet; its name
and data region must be named here before public launch. Data is not sold
or shared for marketing.

## Changes to this policy

If this policy changes after launch, the change will be announced in this
repository and in the bot's setup flow before it takes effect for existing
guilds. Removing the bot remains available at any time if you do not agree
with a change.

## Related documents

- [OFFICIAL_BOT.md](OFFICIAL_BOT.md) — official bot setup draft (not public yet)
- [TERMS.md](TERMS.md) — terms of service draft
- [PRIVACY_SECURITY.md](PRIVACY_SECURITY.md) — privacy and security floor for
  every deployment, including self-hosted
- [FAQ.md](FAQ.md) — plain-language questions about false positives and appeals

Written by Muse (Built with Muse).
