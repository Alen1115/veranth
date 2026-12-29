# VERANTH Official Bot — Terms of Service (Draft)

> Written by Muse (Built with Muse).
>
> [Documentation index](INDEX.md) · [README (English)](../README.md) · [Official bot draft](OFFICIAL_BOT.md) · [Privacy draft](PRIVACY.md) · [Traditional Chinese](TERMS.zh-TW.md)

> ⚠️ **Draft — not yet in effect.** The official VERANTH bot is **not public
> yet**: there is no public invite link and no cloud host has been registered
> for it, and no launch date or launch form has been decided. These
> draft terms describe the intended rules for a possible future hosted
> offer and must be reviewed — including against applicable law and
> Discord's terms — before the bot is offered to anyone. Nobody should rely
> on this draft as live terms. This is not legal advice.

## What the official bot is

VERANTH is an account-trust **recommendation** tool. When someone joins your
Discord server (guild), the bot posts a suggestion card in a private admin
channel you choose: a plain-language recommendation with reasons, meant to
help a moderator decide. That is all it does.

- **A human always decides.** The bot never kicks, bans, times out, or
  restricts anyone, and it is not given the permissions to do so.
- **A score is not a verdict.** A flagged account may be a normal newcomer.
  At realistic problem-account rates most flags can be false alarms (see the
  base-rate warning in the [README](../README.md)), so treat every card as
  "worth a second look", never as proof that someone is a fake account.
- **No guarantee of catching fake accounts.** The bot sees public join-time
  signals only. Aged-account farms and attackers who dilute their
  coordination signals can pass; some real users will be flagged. VERANTH
  does not promise any detection rate or accuracy in your server. Synthetic
  benchmark numbers do not represent real-world accuracy.

## No launch decision yet — expect interruptions if it ever launches

- No hosted offer, price, or launch form exists today. No payment is
  taken and no paid tier is promised; if a hosted offer is ever made,
  its cost (if any) will be stated before signup.
- Any future hosted offer would be provided **as is**, with no uptime
  guarantee. It may be slow, down, changed, paused, or ended entirely
  without compensation. Do not make it your community's only line of defense; keep
  your existing moderation practices.
- Features may change between versions. In particular, **VERANTH Pass is not
  part of the official bot's first version**; if you need Pass, self-host
  (see [OFFICIAL_BOT.md](OFFICIAL_BOT.md) for the comparison).

## Permissions — least privilege, on purpose

The official bot asks only for:

- **View Channels** — to see joins and the admin channel you pick.
- **Send Messages** — to post suggestion cards.
- **Embed Links** — suggestion cards are embeds; without this they do not
  render.

It does **not** ask for Administrator, Kick Members, or Ban Members, and you
should not grant them. If an invite page ever asks for more than the three
permissions above, stop — that is not the intended official bot.

Only add the bot to a server you administer, and point it at a **private**
admin channel. Honestly, the program can only check that `@everyone` is
explicitly denied View Channel; it cannot prove only moderators can see the
channel. Who holds an allowed role is your responsibility to check, and
cards already posted stay in that channel until you delete them.

## Your responsibilities

- You must have permission to add bots to the server and to moderate it.
- Moderation decisions are yours. Provide people you act against a way to
  appeal, and do not publicly label someone a fake account based on a card.
- Follow Discord's Terms of Service and Community Guidelines; using VERANTH
  does not exempt your server from them.
- Tell your members, in plain language, that a recommendation bot reviews
  new joins in a private moderator channel (see [PRIVACY.md](PRIVACY.md)
  for what it collects).

## Abuse and impersonation

- Do not use the bot to harass, stalk, or build lists of people, and do not
  use its cards as public accusations.
- Do not try to evade, overload, or extract data about other guilds from the
  service; one guild's data is never shown to another.
- **Impersonation warning:** anyone can copy a name and avatar. The only
  official invite link is the one published in this repository
  (https://github.com/Alen1115/veranth) — and **no such link exists yet**.
  If someone sends you a "VERANTH official bot" invite today, it is not
  official; do not add it, and check the repository before trusting any
  future link. The same applies to anyone asking for payment, tokens, or
  passwords in VERANTH's name: no payment is being collected today and the operator will never
  ask for your bot token or password.

The operator may remove the bot from, or refuse service to, a guild that
abuses the service or breaks these terms.

## Data

What the official bot collects, how long it keeps it, and how to delete it
are described in the [privacy policy draft](PRIVACY.md). Removing the bot
from your guild stops collection and triggers deletion of your guild
settings; cards already posted in your channel remain yours to delete.

## Liability boundary

To the fullest extent permitted by applicable law, the official bot is
provided without warranties of any kind, and the operator is not liable for
moderation decisions you make, accounts you allow or remove, downtime, or
losses arising from relying on a recommendation card. Nothing in these draft
terms limits liability that cannot be limited under applicable law.

The open-source code itself is licensed under Apache-2.0 (see
[../LICENSE](../LICENSE)); that license governs the code, and these terms
govern the hosted official bot service. Self-hosting is governed by the
license, not by these terms.

## Changes

If these terms change after launch, the change will be announced in this
repository and in the bot's setup flow before it takes effect for existing
guilds. Continuing to keep the bot in your guild after a change takes effect
means you accept it; removing the bot is always available if you do not.

Written by Muse (Built with Muse).
