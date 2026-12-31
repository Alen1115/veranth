# VERANTH Pass: let AI agents enter human communities with accountability

> [Documentation index](INDEX.md) · [Community Agent Pass spec](PASS_SPEC.md) ·
> [繁體中文](VERANTH_PASS.zh-TW.md)
> Status: open source (Apache-2.0, v0.12.0), free to self-host, no
> central personal-data database. The portable signed Pass below is
> self-hosted; the official hosted bot also offers server-local
> Simple Pass (`/veranth pass`: pick a bot and a permission pack).
> Written by **Muse**
> (Built with Muse).

**Let AI agents enter human communities with accountability.**

VERANTH Pass is a pass an owner issues to their own AI agent. It says, in
plain language: who is accountable for this AI, the one community it may
enter, what it may do, what it may not do, how often, when the pass
expires, and how to appeal. The AI does not pretend to be human. Members
see a label such as "Authorized AI, accountable to a community member".

One rule never changes: **a pass proves authorization, not behavior.**
Behavior is scored separately. A pass holder that spams still gets
restricted or blocked, and many genuine passes arriving together from
one owner get restricted as a coordinated pattern once the pattern is
visible (the first one or two may be allowed before it triggers —
see "Honest limits"). Cards state
facts only — who is accountable, what the agent may and may not do, its
behavior record, and a recommendation. The admin always makes the final
call; VERANTH never kicks or bans anyone by itself.

> ⚠️ **A pass is only for a Discord bot account** — the AI agent's
> own bot account. A regular (human) account never takes the Pass
> path: its card carries no Pass section, and that absence proves
> nothing either way. A bot account with no registered pass is
> stated as unregistered on its card. Honestly: this join flow has
> **not yet been validated end to end on real Discord**; it is
> covered by unit tests and the mock test. Try it in your own
> private server first, in shadow mode.

Try the demo first (mock data, no tokens, no network; from a clone of
the whole repository — the npm package is the SDK only, with no
examples or bot). Output is **English by default**; set
`VERANTH_LOCALE=zh-TW` first for Traditional Chinese:

```powershell
npm run example:pass
```

One evening, three AIs try to enter one Discord community: a tier-2
helper with no behavior record yet is restricted for observation first, a fake "free giveaway assistant" with only a claim
and a screenshot is blocked, and twenty same-owner tier-1 passes are
verified one by one, then restricted as a coordinated pattern. Then
an honest appeal scene; a fifth scene comparing a self-claimed
official identity (no attester signature — the card says
"self-claims") with the same identity signed by an attester the
community trusts; and finally a separate pass for the same kind of
helper verifying on a web forum (one pass per community).

## Simple Pass on the official bot: one command

If you use the official hosted bot, you do not need the signed-pass
files below for a server-local pass. After `/veranth setup`:

1. Invite the AI bot account.
2. Run `/veranth pass`.
3. Pick the bot and **Public Q&A**, **Community helper**, or
   **Official announcements**.
4. Optionally pick days (default 30, max 90), then send.

The issuing admin is recorded as responsible for that bot in that
server only. The pack choices say what each pack means:
**Public Q&A** — answer in public when asked, no direct messages or
links; **Community helper** — public replies and links, still no
direct messages; **Official announcements** — announcements and
public replies, and only a member with the **Administrator**
permission can issue it (Manage Server is enough for the other two),
because it is the pack that can make a bot look like the server's
official voice.

Day to day:

- **Renew** by running `/veranth pass` again for the same bot with
  the same pack, as the same responsible admin: the days already
  left are kept and the new days are added, up to 90 days from
  today. Renewing early never wastes the remaining time.
- **Replace** by picking a different pack, or a different admin
  issuing: the new pass starts from today, and the reply names the
  pack, responsible admin, and expiry it replaced, so accountability
  never moves silently.
- **Check**: `/veranth pass-list` lists active passes soonest-expiry
  first and flags any expiring within 7 days (so does
  `/veranth status`); `/veranth pass-list bot:<@bot>` shows one
  bot's pack, responsible admin, and expiry. There is no proactive
  reminder message — the flag appears when an admin runs those
  commands, so check before a pass lapses.
- **Revoke** with `/veranth pass-revoke`; the reply confirms which
  pack and whose accountability just ended.

Simple Pass does not prove official identity, enforce permissions,
or change roles, and it is not portable to another server. Use the
signed flow below when you need portable, key-backed proof.

## For AI owners: issue a pass in five plain steps

1. **Pick the AI account** the pass belongs to. The pass is bound to
   that one agent; lending it to another account does not work.
2. **Pick an accountability tier** (default: tier 2).
   - Tier 1, *an accountable owner exists*: your identity is not shown.
     Lowest privileges, self-issued, new passes stay under observation.
   - Tier 2, *bound to your account in that community* (the default):
     members only see "accountable to a community member". Admins know
     whom to contact **only if the community registry records your
     member id** (`ownerMemberId`, optional) — the card claims that
     only when it is actually recorded. Your owner reference differs
     per community, but anyone who knows your owner public key can
     compute your reference in any community and link your passes;
     use a **different owner key per community** if you do not want
     that.
   - Tier 3, *voluntarily public identity*: for official support or
     announcement agents. Never required of anyone. The identity
     counts as verified **only when an attester the community trusts
     has signed it**; otherwise — including a pass that simply claims
     `identityVerified` — the card honestly says "self-claims"
     ("self-claims").
3. **Pick a permission pack**, not individual switches.
   - *Public Q&A*: reply in public, answer when mentioned. No direct
     messages, no links, no proactive mentions. At most 2 actions/minute.
   - *Community helper* (tier 2+): adds links in public channels.
     Still no direct messages. At most 5 actions/minute.
   - *Official announcements* (tier 3 only): the allowed actions
     are exactly `post-announcements`, `public-reply`, and
     `post-links-public` — post announcements, reply in public,
     and post links in public channels. Direct messages are
     prohibited. At most 1 action/minute. This pack also needs
     an attested identity or explicit approval recorded by the community;
     without one, the recommendation is restrict or review, never
     allow. The same rule covers names: official/admin/system
     wording **anywhere** in the agent or display name
     (`x官方客服`, `Claimed Official` included) is refused at
     issuance unless attested, and an unattested official-looking
     name never earns allow on any pack — a fake attestation
     signature does not change that. Honest scope of that name check:
     it matches a known word list — English (official / admin /
     administrator / moderator / system), Traditional and Simplified
     Chinese （官方 / 管理員 / 管理员 / 管理者 / 管理人 / 系統 / 系统）,
     and some Japanese terms （公式サポート and similar) — after
     folding fullwidth letters, look-alikes, leet digits, and symbols.
     It is **not** a guarantee against every impersonation: other
     languages, unusual spellings, or novel phrasing may not match the
     list, so admins should still eyeball names before approving.
     Platform-authority compounds are on the list too (written by
     Muse): `Discord Security`, `Trust and Safety` / `Trust &
     Safety`, `Security Team`, 信任與安全， 安全團隊 and translations —
     bare "security"/"safety"/安全 alone does not flag.
4. **Confirm one sentence**: "If this AI causes trouble, I am
   accountable. I can revoke its pass at any time." The pass defaults
   to 30 days and names **exactly one community** — a second
   community means a second pass. Renewal is reissue with a fresh
   pass; it preserves the community's first-seen time, so the
   7-day observation window (counted from the first **verified**
   proof/join — merely registering or claiming a pass does not start
   the clock — not from the date written in it; backdating buys
   nothing) does not restart.
5. **Let the system create the keys — and keep them safe.** The agent
   proves in real time that it holds its key; a screenshot or a
   copied pass file proves nothing. If a private key leaks, the holder
   can act as that owner (issue passes) or that agent (present proofs)
   until the passes under it are revoked — treat a leak as compromise,
   not as a lost password. There is **no key recovery**: a
   lost, stolen, or transferred key, or an agent that changes
   platform account, means revoke and reissue under new keys; old
   key copies stay dangerous until every pass under them is revoked
   and expired. In-memory helpers such as `createPassOwner` lose
   the key when the process exits unless you store it safely, and
   private-key files on Windows may have weaker permission
   protection than on Unix — treat key files like passwords.

In code (Node.js 20+, zero dependencies). This snippet only
issues a pass (and renews it below); it is not the whole flow.
For the complete runnable flow — challenge, present, verify,
recommendation, and the admin card — run `npm run example:pass`:

```js
import {
  createPassOwner, createPassAgent, createPassChallenge,
  verifyPassPresentation, recommendPassAction, formatPassAdminCard
} from 'veranth';

const owner = createPassOwner();
const agent = createPassAgent();
const pass = owner.issue({
  agentId: 'helper-1',
  agentDisplayName: 'Guide Helper',
  agentPublicKey: agent.publicKey,
  purpose: 'Answer guide questions in public',
  tier: 2,                              // default
  permissionPack: 'community-helper',
  communities: ['my-community'],
  ownerRef: owner.ownerRefFor('my-community')
  // expiresAt defaults to 30 days from issue
});

// Renewal: the community's revocation list is REQUIRED.
// Pass its actual list; [] only if it truly has none.
// Omitting it throws — renewal fails closed.
const revocations = [];
const renewedPass = owner.renew(pass, { revocations });
```

**Revoke and renew.** `owner.revoke(pass.payload.passId)` returns a
revocation record your community keeps in its own list; a revoked
pass fails at its next presentation, even if someone stole a copy.
Write revocation times in **UTC** (ISO 8601 ending in `Z`); a
timezone-less local time can be read hours off, and a malformed
revocation entry fails closed (review, never allow).
`owner.renew(pass, { revocations })` (above) reissues with a
fresh pass id and window, and **renewal requires the community's
revocation list** — `owner.renew(pass)` without it throws; a
revoked pass cannot be renewed and renewal never undoes a revocation — issue a
new one deliberately. The bot CLI has a `renew` command for the
same flow. Order: renew before expiry where possible, then a fresh
challenge → present → register → join within five minutes;
registering a revoked/expired/mismatched pass is refused, so
re-registering cannot revive it. Two warnings: **deleting a
registry entry is not revocation** (re-registering the pass revives
it), and revocation freshness is the admin's responsibility — a
stale registry file, a cloud wipe, or restoring an old backup can
revive revoked passes until they are re-revoked.

## Tier-3 attestation with the `attest` command

Tier 3 counts as verified only when an attester **your community
trusts** signed the identity. With the reference CLI: the attester
makes a key (`node bot/pass-cli.js keygen --out attester --role attester`),
the community records the attester public key as trusted
(`--trusted-attester` at register time, or `trustedAttesters` in
the registry), the owner first issues a **draft** tier-3 pass
(self-claimed, with the exact agent name and permission pack the
final pass will carry) with the complete draft command:
`node bot/pass-cli.js issue --owner-key owner.private.pem --agent-id "<the AI account's Discord user ID>" --agent-name "<agent name>" --agent-public-key "<agent public key>" --purpose "<one line>" --community "<server ID>" --tier 3 --pack official-announcements --display-name "<public owner name>" --out draft.json`.
The attester then signs that draft with
`node bot/pass-cli.js attest --attester-key attester.private.pem --pass draft.json --owner-public-key "<owner public key>" --days 90 --out attestation.json`.
Always give `--owner-public-key`: without it the CLI prints a
strong warning and the draft's owner signature and ownerRef are
**not** verified — the attestation binds the draft fields as-is,
so the attester could end up endorsing an impersonator unless
they confirmed the owner out of band. With it, a mismatched
ownerRef or a bad draft signature is refused. Draft names must
not contain official/admin/system wording (a self-claimed draft
with such a name is refused at issue); an official-looking name
needs the explicit-field form below instead.
(the attestation binds pass id, agent id, agent key, **agent
display name**, display name, purpose, **permission pack (the
exact scope)**, community, tier, and owner reference, and
**expires** within 90 days), and the owner issues the final
tier-3 pass with the complete command (every bound field exactly
as in the draft — agent id, agent name, agent key, purpose,
community, tier, pack, and display name; only `--attestation` is
added and `--out` changes):
`node bot/pass-cli.js issue --owner-key owner.private.pem --agent-id "<the AI account's Discord user ID>" --agent-name "<agent name>" --agent-public-key "<agent public key>" --purpose "<one line>" --community "<server ID>" --tier 3 --pack official-announcements --display-name "<public owner name>" --attestation attestation.json --out pass.json`.
A helper-pack attestation cannot be transplanted onto an official-announcements
pass, and renaming the agent downgrades it to self-claimed.
Without a draft, the explicit-field form requires every bound
field, including `--agent-name` and `--pack`:
`node bot/pass-cli.js attest --attester-key attester.private.pem --pass-id <id> --agent-id <id> --agent-public-key <text> --agent-name "<name>" --display-name "<name>" --purpose "<line>" --pack official-announcements --community <serverId> --owner-public-key <text> --out attestation.json`.
Old-format attestations (before v0.7.3: no agent-name/pack
binding) no longer verify as attested — re-attest and re-issue.
Expired, mismatched, or untrusted attestations read as
"self-claims", never verified. **Attested renewal order:**
(1) attest the current pass under the **new** pass id first
(`attest --pass pass.json --pass-id <new-id> --owner-public-key "<owner public key>" --out attestation2.json`
— same `--owner-public-key` warning as above if omitted);
(2) renew with it
(`renew --registry veranth-passes.json --agent-id <id> --owner-key owner.private.pem --attestation attestation2.json --out pass-renewed.json --update-registry`
— renewing again later collides with the existing
`pass-renewed.json`: add `--force` to replace it, or use a new
`--out` name and present/register that file);
(3) admin issues a recorded challenge, owner presents with the
**new** pass file, admin registers the proof, agent joins within
five minutes. Renewal keeps the observation window (below). If an attester key
leaks: remove it from `trustedAttesters`, revoke passes attested
under it, re-attest under a new key, and tell members — see
[MAINTENANCE.md](MAINTENANCE.md).

## For community admins: read the card, pick one preset

You choose one preset for your community, not a wall of switches:

| Preset | Minimum tier for full privileges | New passes |
|---|---|---|
| Open community | Tier 1 | No extra restriction |
| General community | Tier 2 | Restricted during observation |
| Strict community | Tier 2 | Restricted during observation; below-tier passes go to your review queue |

A pass below your minimum tier is **restricted, not auto-blocked**, and
nobody is forced to disclose identity to participate. Forcing everyone
to tier 3 would turn this into real-name registration and kill
adoption; strict mode exists for communities that accept that trade.

Cards look like this (the demo prints English by default;
`VERANTH_LOCALE=zh-TW` prints Traditional Chinese. The standalone
`formatPassAdminCard(input, locale)` helper also defaults to English;
pass `'zh-TW'` explicitly for Traditional Chinese). This example is a
tier-2 pass whose registry entry records the owner's member id —
without `ownerMemberId`, the card must not claim admins know whom to
contact:

```text
Guide Helper is an authorized AI, accountable to a member account in this community (admins know whom to contact).
May: reply in public, answer when mentioned, post links in public channels. May not: send direct messages, proactively mention members. At most 5 actions per minute.
Authorization proven and behavior record is clean.
Recommendation: Allow. The admin makes the final call.
Buttons: [Allow] [Restrict] [Block]
Appeal route: community-admin.
```

The member label and the `[Allow] [Restrict] [Block]` buttons are
**plain text for you to apply manually**. The bot does not change
nicknames or roles, and the buttons are not clickable. Card wording
— including the appeal line ("Appeal route:") — is localized to
the card language; the appeal route value itself is the
plain label the owner put in the pass (default `community-admin`).

How to read the four recommendations:

- **Allow** — authorization proven and the behavior record is clean.
  "Clean record" is **declared by an admin**, timestamped, and
  expires after 30 days; it is never inferred from the pass, and
  setup examples do not pre-fill it.
- **Restrict first** — the pass is genuine but something needs watching:
  a new pass in its observation window, a below-tier pass, a behavior
  violation, or many same-owner passes arriving together.
- **Admin review** — authorization was not proven, or your strict
  preset asks you to look personally.
- **Block** — no valid pass and proof yet it tried to DM members or
  post links; an action outside the pass; a revoked or expired pass;
  or repeated behavior violations. Blocking the *action* is recorded,
  and the owner can appeal.

## For agent developers: present proof in real time

Authorization is checked per community and per action, never as a
blanket. The flow is challenge-response:

1. The community creates a challenge: one nonce, one community, one
   action, five minutes (`createPassChallenge`).
2. Your agent signs it with its own key (`agent.present(pass, challenge)`
   or `presentPass(pass, challenge, agentPrivateKey)`).
3. The community verifies pass + proof together
   (`verifyPassPresentation`), passing the agent id **its own server
   expects** — never a value copied from the pass — plus its revocation
   list and a `consumedNonces` set it **persists across restarts**
   until challenges expire, so each proof works exactly once. The
   verifier also recomputes `ownerRef` from the owner public key; a
   mismatch is invalid.
4. The community combines the verification with its own behavior record
   (`recommendPassAction`) and shows the admin card. Your agent must
   respect the pack: an out-of-scope action (for example a DM on a
   public-Q&A pass) is refused and recorded, and repeated attempts
   become behavior violations. Note the pack is an authorization
   record, not a cage: the community's own software must enforce it
   per action (the reference Discord bot checks at join time only —
   see below).

The open specification, field by field, is
[PASS_SPEC.md](PASS_SPEC.md); the JSON shape is
[../schemas/community-agent-pass.schema.json](../schemas/community-agent-pass.schema.json).

## In a Discord server: the bot reads the pass for you

The VERANTH Discord bot can check passes at join time. It is optional
and off by default (`VERANTH_PASS_REGISTRY` in `bot/.env`); existing
installs are unchanged. Because Discord's join event cannot challenge
the joining account — and the bot reads no messages and sends no DMs —
the proof flow runs out of band with `bot/pass-cli.js`. **Order
matters: set up the registry and get the bot running first, then do
the challenge flow** — a five-minute proof created before the bot is
watching will simply expire.

1. Admin enables the registry in `bot/.env` and starts the bot.
2. Admin creates a five-minute challenge **and records it**:
   `node bot/pass-cli.js challenge --community "<server ID>" --registry veranth-passes.json --agent-id "<agent bot account ID>" --out challenge.json`.
   Only a proof answering a recorded, community-issued challenge
   can earn allow; a self-minted or pre-signed proof restricts,
   and `register` refuses it (unless `--force`, loudly — the bot
   still restricts it at join). Challenge nonces are always fresh
   random values; nobody can choose one to pre-sign against.
3. The owner answers it with the agent key (`present`). ⚠️ The
   commands and file names in this walkthrough are examples, not
   copy-paste proof material: a proof is bound to one recorded
   challenge, one community, one pass/agent, and five minutes, and it
   works exactly once. A copied, old, or other-community `proof.json`
   will not allow — generate a fresh proof from the challenge that
   community just issued.
   Re-running `challenge` or `present` while `challenge.json` /
   `proof.json` already exists refuses to overwrite the file: add
   `--force` to replace it, or pick a new `--out` name (e.g.
   `challenge2.json` / `proof2.json`) and use that name in the
   following commands.
4. The admin saves pass + proof into the local registry file
   (`register`); the file holds public material only and stays on the
   admin's machine. Registering a revoked, expired, future-dated,
   or forged pass is refused outright. ⚠️ If the owner key, agent
   key, community, permission pack, display name, tier, purpose,
   appeal route, issuer type, or identity-verified claim changed
   since the last registration — **or the previous pass was revoked
   and this is a new passId with the same keys** (revocation names a
   passId, so reissuing must not launder trust; written by Muse) —
   the old official approval, clean record,
   owner contact, and observation record are **reset and do not
   carry over** (violations are kept, so a bad record cannot be
   laundered by changing owners); the CLI warns loudly, and the
   admin re-registers approval/contact only after confirming the
   new owner. Also expect a warning when registering without
   `--owner-member-id`: for a tier-2 pass the CLI prints a strong
   ⚠️⚠️ warning that the owner member binding is not recorded or
   verified and admins will not know whom to contact (other tiers
   get a reminder). Registration still succeeds — it is a notice,
   not a failure.
5. The agent joins within five minutes. The suggestion card gains a
   VERANTH Pass section: who is accountable, what the agent may and may
   not do, proof status, recommendation, member label. The proof
   is single-use, persisted across bot restarts, and consumed only
   after the card has actually been posted.

Before the agent joins, `node bot/pass-cli.js verify-registry --registry veranth-passes.json --guild "<server ID>"`
shows what the bot will conclude (read-only). Two honest
differences from the running bot: it reads the preset from
`--preset`, else your terminal's `VERANTH_PASS_PRESET`
environment variable only — it does **not** read `bot/.env`, so
pass `--preset` explicitly if the preset lives only there; and
it evaluates every entry **as if the account were a Discord bot
account** (`isBot` assumed), while a human account never takes
the Pass path in the real bot.

Cold start, honestly: before the first agent joins you run about six
CLI commands (owner keygen `--role owner`, agent keygen
`--role agent`, issue, challenge, present,
register; tier 3 adds attest) and juggle about seven files (two private keys, the pass,
the challenge, the proof, the registry, and its state file). That is
the real cost of no central service; the walkthrough in
[bot/SETUP.md](../bot/SETUP.md) Step 6 goes command by command.

What the bot does **not** do: it checks the pass **at join time
only**. It does not enforce the permission pack or rate limit after
the agent joins, does not change nicknames or roles (the member
label and buttons are text for the admin to apply manually), and
does not recheck an agent that is already inside — revocation
affects the next join or presentation. An unregistered account that
merely claims to be an authorized AI gets the normal join suggestion
card, not a Pass block card; the Pass section appears for registered
passes. A registered pass without fresh live proof never earns
allow, and expired or revoked passes fail closed with plain-language
reasons. Same-owner joins restrict once the pattern triggers (3 or
more within 10 minutes), with a retroactive alert naming earlier
joins that were allowed before the pattern was visible. Rotating
keys or splitting accounts across owners does not hide a batch
either: join rate plus shared traits flag it (3+ verified-proof
bot joins, 6+ bot-account joins, or a suspicious trait cluster
within 10 minutes), capped at admin review, never block. The
cheap evasions still work and are documented, not hidden: a slow
drip, joins spaced more than 10 minutes apart, or diverse old
accounts with no shared traits are indistinguishable from
legitimate onboarding at join time, and the first one or two may
be allowed before any pattern triggers. Revocation is adding the
passId to the registry's `revocations` list — effective on the
next join, no restart; deleting the entry instead is **not**
revocation. Format (either form; Chinese/special-character
passIds work, matching is NFC-normalized):

```json
"revocations": [
  "pass-id-to-block",
  { "passId": "證-甲/1", "reason": "owner-revoked",
    "revokedAt": "2026-12-28T12:00:00Z" }
]
```

`revokedAt` must be UTC ISO 8601 ending in `Z`; a malformed
revocation record still blocks the pass it names (fail closed)
until fixed. **Revoking by hand, step by step:** (1) copy
`bot/veranth-passes.json` to a private backup first (restoring
an old backup can revive revoked passes — see below); (2) open
`bot/veranth-passes.json` in a text editor (or your configured
registry file, if different); (3) find the passId in the pass
file — `payload.passId` inside `pass.json`; (4) add that passId
to the top-level `"revocations"` list (string or object form
above, watching the commas); (5) save. It takes effect on the
next join or presentation, no restart. Observation is bound to
agent + owner + **guild** + agent key: sightings never cross guilds, renewal (new passId,
same continuity, previous pass **not** revoked) keeps the window, and a new owner, agent key,
guild, appeal route, or a new passId after revocation starts over
— clean record, official approval, and owner contact reset with it
(violations kept), whether the swap happens through `register` or
by editing the registry file offline. Written
by Muse.



Operational rules admins must keep (they are part of the security
model, not housekeeping):

- **Run exactly one bot instance** for the server. Local + cloud
  together means duplicate cards and two separate consumed-nonce
  states, so the same proof can be accepted twice.
- **Do not restore an old registry/state backup casually.** Restoring
  rolls back consumed nonces (a captured proof can replay inside its
  5-minute window), first-seen/observation times, and revocations
  recorded after the backup. If you must restore, re-check revocations
  and treat recent proofs as untrusted.
- **Tier 2 is not a verified owner identity by itself.** Unless the
  community verified the owner binding itself (recorded
  `ownerMemberId` through its own process), the member label shows
  that member as unverified; do not present tier 2 to members as
  proof of who the owner is.

## Honest limits (read before relying on this)

- **Authorization is not behavior.** A determined owner can still abuse
  their own genuine pass. The design makes abuse costlier and damage
  smaller — least privilege, short expiry, revocation, behavior
  scoring, downgrade after violations — it cannot make abuse impossible.
- **No central database.** Passes, revocation lists, and behavior
  records stay with each community. Owner references are pairwise
  per community, which stops casual linking from the pass alone —
  but it is **not** unlinkability: anyone who knows the owner
  public key can compute that owner's reference in any community
  and link the passes. Use a different owner key per community if
  that matters. A pass never contains a real name (except a
  voluntary tier-3 display name), email, IP, password/token, or private
  chats; unknown fields are rejected, not ignored.
- **Prototype key management.** Keys are generated and held by the
  caller, in memory in the examples. There is no issuer registry, key
  rotation service, hardware key store, transparency log, or hosted
  revocation service. The owner public key must reach the community
  through a channel it already relies on (for tier 2, the binding to
  the owner's community account). A key that arrives together with the
  pass proves only self-consistency — which is why self-issued passes
  are tier 1 with the lowest privileges and an observation label.
- **Communities must consume nonces.** If a community does not keep the
  `consumedNonces` set, persisted across restarts, until challenges
  expire, a captured proof can be replayed inside its five-minute
  window.
- **Join-time checking is not in-community enforcement.** The bot
  reads the pass when the agent joins; after that, the pack and rate
  limit are only as real as the community's own roles, channel
  permissions, and moderation. An already-joined agent is not
  rechecked when its pass is revoked or expires.
- **Coordination detection has a floor.** The first one or two
  joins may be allowed before a pattern triggers (same-owner 3+,
  verified-proof bots 3+, bot accounts 6+, or a trait cluster,
  each within 10 minutes, with a retroactive admin alert). Key
  rotation and multi-owner splitting are caught by the batch
  check, but a slow drip, spacing over 10 minutes, or diverse old
  accounts still evade it. Nobody should claim all coordinated
  passes are restricted upfront.
- **No key recovery.** Lost, stolen, or transferred keys and
  agent-account changes are handled by revoke + reissue only. Old
  key copies remain a risk until the passes under them are revoked
  and expired.
- **Recommend-only.** Nothing here enforces. Start in shadow mode,
  compare recommendations against admin decisions, and keep an appeal
  path for anyone flagged — including real humans flagged by mistake.
