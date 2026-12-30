# VERANTH bot setup guide (plain language)

> Written by Muse (Built with Muse).

> ⚠️ **Upgrading from v0.4.x?** Since v0.5.0, `VERANTH_GUILD_ID` (your
> server ID) is required in the config, and the suggestion channel must be
> a private channel that `@everyone` cannot see. Honestly, the
> program only proves `@everyone` is explicitly denied View Channel
> (and logs the roles allowed to view); it cannot prove only
> moderators can see it — who holds an allowed role is the admin's
> responsibility to check. If either is missing, the bot refuses to
> post cards — that is the safety guard
> working, not a bug. See Step 5 and Step 6 below.

**Whose names appear on the cards?** Only people who join **after** the bot
is connected. The card shows that new member's real name from your own
community. Members who were already in your server before the bot arrived
are never scanned and never appear on a card, and the made-up names from
the demo pages never appear either.

This bot does exactly one thing: **when someone joins your private server, it
posts a suggestion card in the admin channel** (allow / challenge / review
suggestion, plus a score and the reasons). Join traits alone cap at review:
a block recommendation requires measured harm evidence beyond joining
(upheld reports, scope abuse), which this join-only bot does not collect.

It **cannot kick, ban, or change roles** — those features do not exist in the
code. The final decision is always yours. This is called shadow only
(suggestions-only mode). The score is a risk suggestion, not a verdict that
"this person is a fake account".

> ⚠️ **A VERANTH Pass is only for a Discord bot account** — the
> AI agent's own bot account (separate from this VERANTH bot).
> A regular (human) account never takes the Pass path: its card
> says so and carries no Pass section. A bot account with no
> registered pass is stated as unregistered. Honestly, this flow
> is **not yet validated end to end on real Discord** (unit tests
> + mock test only) — try it in your own private server first.
>
> The bot is also **not a single-account scam detector**: a lone
> account (say `freegift1234`) joining by itself now gets a soft
> challenge for the scam-lure name itself (never a block or direct
> review — a name alone proves nothing). It makes *waves* of joins
> reviewable — per-join cards with "this wave" context, plus one
> burst summary card for a large wave (from the 12th join in
> 60 seconds; one summary per 25 aggregated joins, within
> 10 seconds; overflow merges, never silently drops) — while lone
> scammers remain
> a reports/message-content job for moderators.

For local testing, it costs nothing and needs no packages. You
need: your Discord account, a private server of your own, and Node.js (version 22 or newer) on your
computer. Traditional Chinese version: [SETUP.zh-TW.md](SETUP.zh-TW.md).

This guide is the **local test version**: the bot runs in a terminal on your
computer and goes offline when you close the window, which is fine for a
first try. **For real community use, run the bot in the cloud 24/7** so you
do not need to keep your computer or a terminal open: follow
[docs/CLOUD_DEPLOY.md](../docs/CLOUD_DEPLOY.md) (plain-language steps for
Railway / Render / Fly.io / free VM / VPS). Steps 1–5 (create the bot, get
the token, flip the switch, invite it, get the channel ID) are identical
either way; only where the bot runs and where the token goes differ.

---

## Step 1: Create a bot account

1. Open the Discord Developer Portal in your browser:
   https://discord.com/developers/applications (sign in with your own Discord
   account).
2. Click **New Application** in the top-right, name it `VERANTH`, accept the
   terms, and click Create.
   - 📸 Where it is: the blue "New Application" button in the top-right.
3. Click **Bot** in the left-hand menu.
   - 📸 Where it is: "Bot" in the list on the left.
4. Click **Add Bot** → **Yes, do it!** (skip this if a bot already exists).
5. Optional but recommended — give the bot the VERANTH logo as its avatar
   instead of Discord's default picture, so admins recognize it at a glance.
   Discord only accepts PNG/JPG/GIF uploads (not SVG), so first generate the
   PNG from the project folder (needs Node.js, which Step 7 uses anyway):

   ```text
   node scripts/make-bot-avatar.mjs
   ```

   That writes `assets/bot-avatar.png` (1024×1024, white logo on black;
   source mark: `assets/logo-mark.svg`). Then in the Developer Portal:
   **Bot** page → click the bot's avatar picture → choose
   `assets/bot-avatar.png` → **Save Changes**. Do the same under
   **General Information → App Icon** so the authorization page matches.
   - 📸 Where it is: Bot page, the round picture next to the bot's name.
   - Built with Muse.

## Step 2: Get the token (the bot's key)

1. ⚠️ **Before you copy anything: the token you are about to see is the
   bot's password.** Anyone holding it can impersonate the bot until you
   reset it. Never share it with anyone, and never paste it into a chat,
   a screenshot, or GitHub.
2. On the Bot page, find **Reset Token**, click it, and copy the token that
   appears.
   - 📸 Where it is: the upper half of the Bot page, under the bot's name.
3. ⚠️ **This token is the bot's password.**
   - Never share it with anyone (including us — never share with anyone, period)
   - Never paste it into a chat, a screenshot, or GitHub
   - If it leaks, come back and click Reset Token; the old token stops
     working immediately

## Step 3: Turn on the "see members joining" switch

1. Still on the Bot page, scroll down to **Privileged Gateway Intents**.
2. Turn on the **SERVER MEMBERS INTENT** switch and click **Save Changes**.
   - 📸 Where it is: the lower half of the Bot page, the second of the three
     switches.
3. Leave the other switches off. In particular, do **not** turn on MESSAGE
   CONTENT INTENT — we never read message content.
4. Still on the Bot page, find the **Public Bot** switch and turn it **off**,
   then click **Save Changes**.
   - Why: with Public Bot on, anyone who gets the invite link could add
     your bot to their own server. With it off, only you (the app owner)
     can add it — you can still invite it to your own server in Step 4.
   - 📸 Where it is: on the Bot page, in the authorization settings area.
     If you also see "Requires OAuth2 Code Grant", leave that off too.

## Step 4: Invite the bot to your server

1. In the left-hand menu, click **OAuth2** → **URL Generator**.
2. Under SCOPES, tick **bot**.
3. Under BOT PERMISSIONS, tick only these three:
   - **View Channels**
   - **Send Messages**
   - **Embed Links** — the suggestion card is an embed; without this
     permission, posting to a private admin channel fails (403)
   - ⚠️ Do not tick Administrator, Kick Members, or Ban Members. Least
     privilege means even a bug cannot hurt anyone.
4. Copy the generated link at the bottom, open it in your browser, choose
   your private server, and authorize.
   - 📸 Where it is: the "GENERATED URL" field at the very bottom of the page.

## Step 5: Prepare the admin channel

> ⚠️ **Warning: suggestion cards must go to a private channel meant
> only for moderators/reviewers.** Honestly, the program only proves
> `@everyone` is explicitly denied View Channel (and logs the roles
> allowed to view); it cannot prove only moderators can see it — who
> holds an allowed role is the admin's responsibility to check.
> Each card contains a member's name, score, and the reasons behind the
> suggestion. Never use a public channel such as `#general`. In the
> channel's permission settings, `@everyone` must be explicitly denied
> **View Channel** (the ✕), and only admins/moderators who review
> accounts should be allowed in. The bot checks this itself at startup,
> periodically, and before posting every card: if `@everyone` is not
> explicitly denied View Channel, if the channel is not in the server
> you bound it to, or if it cannot verify the permissions, it **refuses
> to post cards** and logs a plain-language warning instead.
> ⚠️ **If you ever make this channel public later, every old card in it
> (names, scores, reasons) becomes visible to everyone who can then see
> the channel — Discord shows the full history.** Before changing the
> channel to public, delete the old cards first (or keep it private and
> make a new public channel instead).

1. In your server, create a channel only you can see, for example
   `#veranth-suggestions`.
2. **Add the bot itself to that channel** (easy to miss, and the bot cannot
   work without it): open the channel's settings → **Permissions** →
   **Add members or roles**, then add **the VERANTH bot** (or its role) and
   your **reviewer/moderator role**, and set **View Channel ✓ Allow**,
   **Send Messages ✓ Allow**, and **Embed Links ✓ Allow** for both. Keep
   `@everyone` **View Channel ✕ Deny**. Why: denying `@everyone` also shuts
   the bot out unless the bot (or its role) is explicitly allowed — then it
   cannot see the channel or post cards at all.
3. Turn on Developer Mode: Discord Settings → Advanced → **Developer Mode**.
4. Right-click `#veranth-suggestions` → **Copy Channel ID**.
   - 📸 Where it is: "Copy Channel ID" at the bottom of the channel's
     right-click menu.
5. Right-click the server name → **Copy Server ID**. This is **required**:
   the bot is bound to exactly this one server, ignores joins from any
   other server, and the admin channel above must belong to this server.

## Step 6: Fill in the config file

1. In the project's `bot` folder, copy `.env.example` and rename the copy to
   `.env`.
   ⚠️ Windows often hides file extensions, so the renamed file may actually
   become `.env.txt`, which the bot cannot read. First turn on "File name
   extensions" under View in File Explorer and confirm the name really is
   `.env` (not `.env.txt`).
2. Open `.env` in Notepad and fill in three lines:

```
DISCORD_BOT_TOKEN=paste-the-token-from-step-2
VERANTH_ADMIN_CHANNEL_ID=paste-the-channel-ID-from-step-5
VERANTH_GUILD_ID=paste-the-server-ID-from-step-5-required
```

3. Save. `.env` is excluded by gitignore and will not be uploaded. The token
   must never go into code or the repository. ⚠️ **If this file or the
   token ever leaks** (pasted in chat, committed to GitHub, screenshot):
   anyone holding it can impersonate your bot until you act — go to the
   Developer Portal → Bot → **Reset Token** immediately (the old token
   dies at once), put the new token in `.env`, and restart the bot.
4. Spell the keys exactly as above. Since v0.7.2 a misspelled
   `VERANTH_*` key (in `bot/.env` or cloud environment variables) is
   a **loud startup error naming the key**, not a silently ignored
   line — if the bot refuses to start after an upgrade, read the
   error, fix that key's spelling, and restart. Do not delete the
   line to make the error go away unless you meant to turn that
   feature off. Each key may also appear **only once** in `.env`:
   a duplicated key is a loud startup error naming both line
   numbers — the bot never silently uses the later line, so delete
   the copy you do not mean and restart.


### Card language (English by default)

Suggestion cards, warnings, and startup messages are in **English by
default**. For Traditional Chinese, add one line to `bot/.env` (or your
cloud platform's environment variables) and restart the bot:

```
VERANTH_LOCALE=zh-TW
```

`VERANTH_LOCALE=en` is English (same as leaving it unset). Any other
value is a loud startup error naming the key, never a silent fallback.
(Built with Muse.)

### Optional: memory file (off by default)

By default the bot writes **nothing** to disk: recent joins live only in
RAM (30-minute window) and a restart forgets them. If fake accounts in
your community trickle in slowly across days — or the bot restarts often —
you can opt in to a small memory file so a restart resumes the recent-join
cohort and slow cross-day drips are scored as one cohort:

```
VERANTH_MEMORY_FILE=./veranth-memory.json
VERANTH_MEMORY_DAYS=7
VERANTH_MEMORY_MAX_ENTRIES=1000
```

Add those lines to `bot/.env` (or the cloud environment variables) and
restart. Only the first line is needed; days (1–30, default 7) and max
entries (50–5000, default 1000) are optional caps. To turn it off again,
delete the `VERANTH_MEMORY_FILE` line and restart; to erase the records,
delete the file itself.

What is stored, honestly: user ID, join time, and the minimum traits
scoring needs (has avatar / display name, bot flag, public badges,
pending state) plus *derived* name features. **Raw usernames and display
names are not stored** — name template/base are stored as hashes (only
equality matters for grouping), with length / digit-tail / entropy /
pattern-risk numbers. The token is never stored. The file is bound to
your server ID (a file from another server is refused and never
overwritten), entries older than the retention days are deleted
automatically, the file is written with owner-only permissions where the
OS supports it, and a corrupt or unwritable file only logs a warning —
the bot keeps running from RAM. Treat the file as private anyway: do not
upload it, share it, or commit it to git (the default name is gitignored).
On most cloud platforms the filesystem is wiped on redeploy/restart, so
the memory file may not survive there — it helps most on your own
computer or a VPS with a persistent disk. Trade-off: a legitimate group
that joins slowly over days (a club sign-up week) can now be suggested
for review as a slow cohort; join traits alone still cap at review,
never block.

### Optional: VERANTH Pass registry (off by default)

Upgrade note: existing installs are unaffected. Without
`VERANTH_PASS_REGISTRY`, join cards are exactly what they were before
Pass. Turn this on only when an AI agent with a
[VERANTH Pass](../docs/VERANTH_PASS.md) should join your server and you
want the suggestion card to say who is accountable for it and what it
may do. A pass proves authorization, not behavior; the admin still
decides, and the bot still only suggests.

Honest limits first, before the steps:

- Discord's join event cannot challenge the joining account, and this
  bot reads no messages and sends no DMs. So the proof flow happens
  out of band, in plain steps, with `bot/pass-cli.js`.
- The bot checks the pass **at join time only**. It does not enforce
  the permission pack or the rate limit after the agent joins, does
  not change nicknames or roles (the member label and buttons on the
  card are plain text for you to apply manually; the buttons are not
  clickable), and does not recheck an agent that is already inside —
  revocation affects the next join or presentation.
- Cold start, honestly: before the first agent joins you run about
  six CLI commands (owner keygen, agent keygen, issue, challenge,
  present, register) and juggle about seven files (two private keys,
  the pass, the challenge, the proof, the registry, and its state
  file). That is the real cost of having no central service.

**Where to type these commands:** keep the bot running in its own
terminal (Step 7). Open a **second terminal in the project root**
(the folder containing `package.json`, `bot/`, and `docs/`) and run
every `node bot/pass-cli.js ...` command there; key/pass/challenge/
proof files are created in that folder. (`--registry
veranth-passes.json` is the exception: registry paths resolve
relative to the `bot` folder, matching `bot/.env`.)
**Placeholders:** values like `<the AI account's Discord user ID>`
must be replaced **including the angle brackets**, and the examples
below quote them (`"<...>"`) because an unquoted `<...>` is shell
redirection in cmd/PowerShell and the command will fail or read the
wrong file. Replace the whole quoted placeholder with your real
value, keeping the quotes if the value contains spaces.
**Printed next-step commands:** `renew` and `attest` print the
exact next commands with values already quoted, safe to paste
into PowerShell, cmd.exe, or bash as-is (double quotes are used
because single quotes do not quote anything in cmd.exe). If a
file name or id contains `"` `$` `` ` `` `%` or `!`, the tool
refuses to print the command before writing anything — rename
the file to avoid those characters and re-run.

**Order matters: registry and bot running BEFORE the challenge.**
A proof lives five minutes; if you create the challenge before the
bot is watching, it expires unused. Do it in this order:

1. Turn the registry on in `bot/.env` and start the bot (Step 7),
   confirm it is online:

```
VERANTH_PASS_REGISTRY=./veranth-passes.json
```

   - A relative registry path is resolved **relative to the folder
     containing `bot/.env`** (the `bot` folder), not the folder you
     happen to run the command from. `./veranth-passes.json` above
     means `bot/veranth-passes.json`.
   - Preset: if `VERANTH_PASS_PRESET=open|general|strict` is set in
     the environment, it **overrides** the registry file's preset.
     If it is unset (or empty), the registry file's own preset is
     used; only when the registry is silent too does `general`
     apply. Presets: `open` (tier 1 gets full privileges), `general`
     (default; tier 1 restricted, new passes observed), `strict`
     (below-tier passes go to your review queue). Nobody is forced
     to disclose identity: tier 1 always participates with fewer
     privileges.
   - The bot keeps a state file next to the registry
     (`veranth-passes.json.state.json`): consumed proof nonces,
     first-seen times, and recent same-owner joins, so single-use
     proofs, the 7-day observation window, and coordination
     detection survive restarts. Treat it as private, back it up
     **together with the registry**, and do not hand-edit it.
2. The AI owner makes keys and issues a pass (default tier 2, 30 days,
   default pack `public-qa` — pick `community-helper` explicitly if
   the agent may post links). One pass names exactly one community:
   `node bot/pass-cli.js keygen --out owner --role owner`,
   `node bot/pass-cli.js keygen --out agent --role agent`, then
   `node bot/pass-cli.js issue --owner-key owner.private.pem --agent-id "<the AI account's Discord user ID>" --agent-name "<name>" --agent-public-key "<printed public key>" --purpose "<one line>" --community "<your server ID>" --out pass.json`.
   Private key files stay with the owner/agent; never share or upload
   them. ⚠️ **If a private key leaks:** a leaked *owner* key lets anyone
   issue passes in the owner's name, and a leaked *agent* key lets
   anyone present proofs as that agent. There is no undo and no key
   recovery — revoke every pass issued under the leaked key (add the
   passIds to the registry `revocations`, step 5 note below), make fresh
   keys with `keygen`, re-issue, and tell the community admins; old key
   copies stay dangerous until those passes are revoked and expired. `--out` refuses to overwrite an existing file unless you add
   `--force` (private keys are never overwritten, not even with
   `--force` — pick another `--out` name), and unknown flags are
   errors, not silently ignored.
   Tier 3 is never marked attested by default: without an attestation
   signature from an attester your registry lists in
   `trustedAttesters`, the card honestly says the owner self-claims
   (自稱), and an `official-announcements` pass without attested
   identity or your explicit community approval is restricted or
   reviewed, never allowed.
   **Tier-3 attestation flow (`attest` command):** (1) the
   attester your community trusts makes a key
   (`node bot/pass-cli.js keygen --out attester --role attester`)
   and gives you the public key; (2) you record it as trusted when
   registering (`--trusted-attester "<attester public key>"` in
   step 5); (3) the owner first issues a **draft** tier-3 pass
   (self-claimed; agent name and permission pack exactly as the
   final pass will carry) with the complete draft command:
   `node bot/pass-cli.js issue --owner-key owner.private.pem --agent-id "<the AI account's Discord user ID>" --agent-name "<agent name>" --agent-public-key "<agent public key>" --purpose "<one line>" --community "<your server ID>" --tier 3 --pack official-announcements --display-name "<public owner name>" --out draft.json`
   then the attester signs the draft:
   `node bot/pass-cli.js attest --attester-key attester.private.pem --pass draft.json --owner-public-key "<owner public key>" --days 90 --out attestation.json`
   Always give `--owner-public-key`: without it the CLI prints a
   strong warning and the draft's owner signature and ownerRef are
   **not** verified — the attestation binds the draft fields as-is,
   so the attester could end up endorsing an impersonator unless
   they confirmed the owner out of band. With it, a mismatched
   ownerRef or a bad draft signature is refused. Draft names must
   not contain official/admin/system wording (a self-claimed draft
   with such a name is refused at issue); an official-looking name
   needs the explicit-field `attest` form instead (see
   [docs/VERANTH_PASS.md](../docs/VERANTH_PASS.md)).
   (binds pass id, agent id, agent key, **agent name**, display
   name, purpose, **permission pack (exact scope)**, community,
   tier, owner reference; **expires** within 90 days — a
   helper-pack attestation cannot be transplanted to official
   announcements, and renaming the agent downgrades it);
   (4) the owner issues the final tier-3 pass with the complete
   command (every bound field exactly as in the draft — agent id,
   agent name, agent key, purpose, community, tier, pack, and
   display name; only `--attestation` is added and `--out` changes):
   `node bot/pass-cli.js issue --owner-key owner.private.pem --agent-id "<the AI account's Discord user ID>" --agent-name "<agent name>" --agent-public-key "<agent public key>" --purpose "<one line>" --community "<your server ID>" --tier 3 --pack official-announcements --display-name "<public owner name>" --attestation attestation.json --out pass.json`.
   No draft? The explicit-field form needs every bound field,
   including `--agent-name` and `--pack` (see
   `node bot/pass-cli.js --help`). Garbage or expired attestations
   are refused at issue time. An expired, mismatched, or
   untrusted-attester attestation is shown as self-claimed (自稱),
   never verified. **Attested renewal order:** attest under the
   new pass id first (`attest --pass pass.json --pass-id <new-id>
   --owner-public-key "<owner public key>" --out attestation2.json`
   — same `--owner-public-key` warning as above if omitted), then
   `renew ... --attestation attestation2.json --update-registry`,
   then recorded challenge → present with the new pass file →
   register → join within five minutes. Self-attestation (owner signing their own identity)
   proves nothing and must not be listed as trusted.
3. You (the admin) make a five-minute challenge **and record it**:
   `node bot/pass-cli.js challenge --community "<your server ID>" --registry veranth-passes.json --agent-id "<agent bot account ID>" --out challenge.json`
   and give `challenge.json` to the owner. Only a proof answering
   a recorded, community-issued challenge can earn allow; a
   self-minted/pre-signed proof restricts and `register` refuses
   it. Without `--registry` the CLI warns loudly — that challenge
   is not recorded and its proof will not allow. Re-running
   `challenge` while `challenge.json` already exists refuses to
   overwrite it: add `--force` to replace the file, or pick a new
   name (e.g. `--out challenge2.json`) and use that name in the
   `present` command.
4. The owner answers with the agent key:
   `node bot/pass-cli.js present --pass pass.json --challenge challenge.json --agent-key agent.private.pem --out proof.json`
   and gives you `proof.json`. ⚠️ **A proof is not portable and the
   examples here are not copy-paste material:** each proof is bound to
   one recorded challenge, one community (server), one pass/agent, and
   five minutes, and it works exactly once. Copying someone else's
   `proof.json`, reusing an old one, or presenting it to a different
   server will not allow — always generate a fresh proof from the
   challenge that community just issued. Same overwrite rule: re-running
   `present` while `proof.json` already exists refuses — add
   `--force` to replace it, or use a new name (e.g.
   `--out proof2.json`) and register that file instead.
5. You save the registration (public material only):
   `node bot/pass-cli.js register --registry veranth-passes.json --agent-id "<Discord user ID>" --owner-public-key "<owner public key>" --pass pass.json --proof proof.json`
   Notes on the registry entry:
   - `ownerMemberId` (the owner's Discord user ID) is **optional**.
     The card says "admins know whom to contact" only when it is
     recorded; without it, the card only says the pass is bound to a
     member account. Expect a warning if you omit
     `--owner-member-id` (as the command above does): for a tier-2
     pass the CLI prints a strong ⚠️⚠️ warning that the owner member
     binding is not recorded or verified and admins will not know
     whom to contact (other tiers get a reminder). Registration
     still succeeds — the warning is there so you notice, not a
     failure.
   - A clean behavior record is **declared by you**, never inferred
     from the pass and never pre-filled by these examples. Only add
     `--clean-record` when the agent's record really is clean; it is
     timestamped and expires after 30 days.
   - Optional register flags: `--owner-member-id "<Discord user ID>"`
     records whom admins contact (above); `--trusted-attester "<public key text>"` adds an attester your community trusts for
     tier-3 identity; `--community-approved-official` records your
     explicit approval for an official-announcements pass whose
     identity is not attested.
   - ⚠️ `--trusted-attester` trust is community-wide and permanent
     until removed with `--untrust-attester "<public key text>"`.
     Never paste a register command someone else wrote without
     checking whose attester key it trusts.
   - ⚠️ Registering a revoked, expired, future-dated, or forged
     pass is refused outright. If owner key, agent key, community,
     pack, name, tier, or purpose changed since the last
     registration, inherited
     approval / clean record / owner contact / observation are
     **reset with a loud warning** (violations kept); re-register
     approval/contact only after confirming the new owner.
6. The agent joins within five minutes of the proof. The card gains a
   **VERANTH Pass** section: who is accountable, what the agent may and
   may not do, proof status, recommendation, and the member-facing
   label (text for you to apply manually). The proof is single-use,
   persisted across bot restarts, and consumed only after the card
   has actually been posted, so a failed card post does not burn it.
   The bot re-reads the registry file when it changes, so later
   proofs only need steps 3–5 and a join — no restart.

Rules the card follows, no exceptions:

- A registered pass **without fresh live proof never earns allow**.
  The card says the pass is registered and live proof is pending, and
  recommends restrict. A screenshot or a claim earns nothing. An
  unregistered account that merely claims to be an authorized AI
  gets the normal join suggestion card, not a Pass block card.
- The 7-day observation window runs from the first **verified**
  proof/join — merely registering or claiming a pass does not start
  the clock (v0.7.2) — not from when the bot first saw
  the pass, not from the date written in it — backdating `issuedAt`
  is useless. Renewal preserves first-seen; renew with
  `node bot/pass-cli.js renew --registry veranth-passes.json --agent-id "<Discord user ID>" --owner-key owner.private.pem --update-registry`
  (it reads the registry's revocation list first — a revoked pass
  cannot be renewed, and renewal never undoes a revocation — and
  `--update-registry` swaps the entry to the new pass). The new
  pass is written to `pass-renewed-<agentId>.json` unless you give
  `--out`; renewing a second time collides with that existing
  file and refuses to overwrite — add `--force` to replace it, or
  give a new name such as `--out pass-renewed2.json` and use that
  file in the following challenge/present/register steps. Renewal
  order: renew **before** expiry where possible, then challenge →
  present → register the fresh proof → join within five minutes.
  The register step is guarded too: registering a revoked, expired,
  or mismatched pass/proof is refused, so re-registering cannot
  revive a revoked pass.
- Expired, revoked, tampered, or wrong-community passes fail closed
  with a plain-language reason. To revoke, add the passId to the
  registry's `revocations` list — it takes effect on the next join,
  no restart. ⚠️ **Write revocation times in UTC** (ISO 8601 ending
  in `Z`, e.g. `2026-12-28T12:00:00Z`): a local time written
  without a timezone can be read hours off, and a malformed or
  ambiguous revocation entry fails closed (review, never allow)
  until you fix it — check the card reason instead of assuming the
  revocation "did not work". **Deleting the registry entry is not revocation**:
  re-registering the pass revives it. Revocation freshness is your
  responsibility: there is no central service, so a stale registry
  file, a cloud filesystem wipe, or restoring an old backup (of the
  registry or its state file) can revive revoked passes until you
  re-revoke them. After any restore, re-check the revocations list.
  **Revoking by hand, step by step:** (1) First copy
  `bot/veranth-passes.json` to a private backup (e.g.
  `veranth-passes.json.bak`) so a typo can be undone — keep the
  backup private, and remember restoring an old backup can revive
  revoked passes (above). (2) Open `bot/veranth-passes.json` in a
  text editor (if you configured a different registry path in
  `bot/.env`, open that file instead). (3) Find the passId: open
  the pass file (`pass.json`) and read the `passId` value inside
  `payload` — that is, `payload.passId`. (4) In the registry, find
  the top-level `"revocations": [ ... ]` list and add that passId,
  either as a plain string (`"the-pass-id"`) or as an object with
  a reason and a UTC time (format below), watching the commas
  between entries. (5) Save the file. It takes effect on the next
  join or presentation, no restart; do not delete the registry
  entry instead (that is not revocation, above).
- Same-owner joins restrict once the pattern triggers — 3 or more
  within 10 minutes — even when every pass is genuine. Rotating
  keys or splitting across owners is flagged owner-independently
  by batch rate + traits (3+ verified-proof bot joins, 6+ bot
  joins, or a trait cluster in 10 minutes; capped at review).
  Honestly, the first one or two may be allowed before the pattern
  is visible; the bot then posts a retroactive alert naming those
  earlier joins. A slow drip, spacing over 10 minutes, or diverse
  old accounts can evade these checks — documented, not hidden.
  Observation is bound per guild; renewal keeps it, a new owner/
  agent key/guild restarts it. Revocation format:
  `"revocations": ["pass-id", { "passId": "證-甲/1", "reason": "owner-revoked", "revokedAt": "2026-12-28T12:00:00Z" }]`
  (Chinese/special passIds work; matching is NFC).
- Join traits alone still cap at review; a block recommendation from
  the Pass section needs pass evidence beyond joining (revoked,
  expired, tampered, wrong community), never join traits alone.
- If the registry file is corrupt **at startup**, the bot refuses to
  start with a plain-language error (fix the file or the path first).
  If it becomes corrupt or is deleted **while running**, the bot uses
  the last good copy for a 10-minute grace period with any allow
  downgraded to review and no member label; after that, verified
  wording stops entirely (review, no label) until the file is fixed.
  A corrupt state file likewise fails closed to admin review and is
  never overwritten, so you can inspect it. Neither path ever shows
  "verified" wording from data that could not be read.

The registry file is admin-local private config. It contains passes,
owner **public** keys, proofs, and revocations — entries with
private-key-shaped fields are refused — but treat it (and its state
file) as private anyway: do not upload it, share it, or commit it
(the default name `veranth-passes.json` and its state file are
gitignored). Check what the bot will conclude before the agent joins:
`node bot/pass-cli.js verify-registry --registry veranth-passes.json --guild "<your server ID>"`.
Two honest differences from the running bot: (a) `verify-registry`
reads the preset from `--preset`, else the `VERANTH_PASS_PRESET`
**environment variable of your terminal only** — it does **not**
read `bot/.env`. If your preset lives only in `bot/.env`, pass
`--preset open|general|strict` here or the check may use a
different preset than the bot. (b) It evaluates every entry **as
if the account were a Discord bot account** (`isBot` assumed); it
cannot check the real account. A human account never takes the
Pass path in the real bot, whatever this check prints.
On cloud platforms the filesystem may be wiped on redeploy — losing
the registry and state file loses revocations, consumed proofs, and
first-seen records — so the registry helps most on your own computer
or a VPS with a persistent disk. Written by Muse.


## Step 7: Start it

Easiest: double-click **`launch.html`** in the project folder and follow its
one-click copy commands (an offline file; it makes no network requests).
Or open a terminal yourself and run, line by line. First, what is your
project folder called? If you got the code with
`git clone https://github.com/Alen1115/veranth.git`, the folder is named
**`veranth`**; if you downloaded the ZIP from GitHub and unzipped it, the
folder is named **`veranth-main`**. The commands below assume that folder
sits on your Desktop — copy the line that matches how you got the code.
In **cmd** (Win + R, type `cmd`), cloned copy:

```
cd /d "%USERPROFILE%\Desktop\veranth"
node bot/index.js
```

ZIP copy instead: `cd /d "%USERPROFILE%\Desktop\veranth-main"`, then
`node bot/index.js`.

In **PowerShell** the first line is different — `cd /d` and
`%USERPROFILE%` are cmd syntax and fail there. Cloned copy:

```powershell
cd "$env:USERPROFILE\Desktop\veranth"
node bot/index.js
```

ZIP copy instead: `cd "$env:USERPROFILE\Desktop\veranth-main"`, then
`node bot/index.js`.

(The first line steps into the project folder — the project root,
containing `package.json`; if your folder is not on the Desktop,
replace the quoted path with yours. You can
also use `npm run bot`, or double-click the `bot/start.bat`
template. **Windows warning, normal:** if you got the code as a ZIP
from GitHub, double-clicking `bot/start.bat` may trigger SmartScreen
("Windows protected your PC / unknown publisher") because the `.bat`
file is unsigned — we do not buy a code-signing certificate for a
free open-source project, and the warning does not mean a virus was
found. Click **More info → Run anyway** only if the ZIP came from
https://github.com/Alen1115/veranth ; if it came from anywhere else,
or asks for administrator rights, stop and delete it. Running
`node bot/index.js` in a terminal (above) never triggers this
warning, and neither does `git clone` or `npm install veranth`.
Stricter still, Windows **Smart App Control** may block this
project's unsigned files outright when you open them, with no
"Run anyway" button; turning it off lowers
your PC's protection, and while updated Windows (2026 updates)
lets you turn it back on, older builds may require resetting
Windows — update Windows first, prefer the terminal path above,
and only decide for yourself if a file is still blocked.
Pass commands later go in a **second** terminal in the
same project root; leave this bot terminal running.)

Seeing `✅ VERANTH bot online` plus a message saying
suggestion cards will be posted to the admin channel when someone joins
means it worked. The startup log also names the bound server and admin
channel and lists the roles allowed to see that channel — check that
list really is only your reviewers. If instead you see a warning that
cards are paused because the channel is public or could not be
verified, fix the channel permissions as the warning says; the bot
re-checks fresh before the next card (within seconds) and resumes by itself. The bot keeps running; **closing the window or pressing
Ctrl+C takes it offline** — fine for testing on your own server, no
server to rent. While it is offline, people who join get no suggestion
card, and restarting does not backfill cards for them; cards already
posted stay in the admin channel.
If you do not want to keep a terminal open, or this is for a real community,
move the bot to the cloud: [docs/CLOUD_DEPLOY.md](../docs/CLOUD_DEPLOY.md)
(recommended for real use; remember to stop the local copy afterwards, or
every suggestion card will appear twice).

If you would rather not connect to real Discord yet, run the mock test first
to confirm the program works (no token, no network):

```
node bot/mock-test.js
```

The mock test demonstrates **seven** scenarios: three join scenarios
(an old friend joining — allow; a group of old friends joining
together — allow, challenge at most; an extreme raid arriving —
suggestions escalating to review, since join traits alone cap at
review, never block) and three VERANTH Pass scenarios (verified
proof earns allow; registered-but-unproven claim is restricted,
never allowed; twenty genuine same-owner passes are restricted as
a coordinated pattern), plus one join-burst scenario (30 joins in 30
seconds aggregate into summary cards instead of 30 separate cards).
Mock-test output is **English by default**; set
`VERANTH_LOCALE=zh-TW` before running for Traditional Chinese
(PowerShell: `$env:VERANTH_LOCALE="zh-TW"` first; bash:
`VERANTH_LOCALE=zh-TW node bot/mock-test.js`).
Success means both "✅ … mock test finished" lines print, in the
selected language.

## Restarting later (plain language)

- **Once the bot is online, leave it alone**: do not close the terminal
  window (minimizing is fine) and do not shut down or sleep the computer. If
  you see a "connection lost, reconnecting automatically" message, ignore it
  too — it backs off, reconnects, and resumes the previous session by itself.
- **After a shutdown or closing the window**: press Win + R, type `cmd`,
  press Enter to open a terminal, then paste the two lines above **one at a
  time** (paste one, press Enter, then paste the next). Seeing
  `✅ VERANTH bot online` means it is back.
- **To stop it**: press Ctrl+C in the terminal, or just close the window.

## Step 8: Test it

1. Tell your friend clearly first: this is a test on your own server, the bot only
   posts suggestion cards in the admin channel, it will not kick or ban
   them, and they can leave at any time. Then invite them to join (or use an
   alt account).
2. Check whether a suggestion card appears in `#veranth-suggestions`. If it
   does, it works.
3. Reading the card: a higher trust score is better; higher "bot-like" and
   "coordinated-action risk" scores are more dangerous; higher "confidence"
   means more certainty (the data is limited, so the ceiling is not high).
   The card ends with "Admin next step (including appeal reminder)" — just
   follow that section.
4. Note down: Was the suggestion reasonable? Were the reasons understandable?
   Was your friend misjudged?
5. Share the results afterwards by opening a GitHub issue at
   https://github.com/Alen1115/veranth/issues (synthetic data only;
   never paste your token). Quote log lines exactly as printed —
   bot logs are in the selected language (English by default;
   `VERANTH_LOCALE=zh-TW` for Traditional Chinese). Replace
   names/IDs with made-up ones.

## Common problems

> **Language note:** the bot's startup messages, cards, and log
> lines print in **English by default** (success line:
> `✅ VERANTH bot online`). Set `VERANTH_LOCALE=zh-TW` in `bot/.env`
> (or your cloud platform's environment variables) and restart for
> Traditional Chinese; `VERANTH_LOCALE=en` or unset is English.
> If you see Chinese messages, you are in zh-TW mode — quick
> translation of the ones you are most likely to see:
>
> | You see (Chinese) | It means |
> |---|---|
> | 還沒填鑰匙 | `DISCORD_BOT_TOKEN` is not filled in yet (placeholder text counts as empty) |
> | 還沒填管理員頻道 ID | `VERANTH_ADMIN_CHANNEL_ID` is not filled in yet |
> | 還沒填伺服器 ID（必填） | `VERANTH_GUILD_ID` is required and missing |
> | 鑰匙錯誤 | Token is wrong or was reset (Step 2) |
> | 建議卡已暫停 | Cards paused: admin channel is public or unverifiable (Step 5) |
> | ✅ VERANTH bot online | The bot is online — it worked |

- **"node" is not recognized**: Node.js (version 22 or newer) is not
  installed yet, or the terminal was not reopened after installing. Close and
  reopen the terminal, then run the two start lines again.
- **Module or file not found**: usually the folder path is wrong and the
  first line did not land in the project folder. Confirm you can see the
  `bot` folder inside that folder.
- **"SERVER MEMBERS INTENT is not enabled"**: go back to Step 3, turn the
  switch on, save, and restart.
- **"Token error"**: go back to Step 2, Reset Token again, and copy the whole
  string with no extra spaces. Note that resetting kills the old token
  immediately, so a running bot on the old token will disconnect and must be
  restarted with the new one.
- **Channel ID format is wrong**: it should be a string of 17–20 digits, not
  a channel name or a link. Copy it again from Step 5.
- **Server ID missing or format is wrong**: `VERANTH_GUILD_ID` is required
  (the bot watches exactly one server). Right-click the server name →
  Copy Server ID and fill it in; it is also a string of 17–20 digits.
- **Cards paused / refused because the channel is public or unverified**:
  the bot could not confirm `@everyone` is explicitly denied View Channel
  in the admin channel, the channel is not in the bound server, or the
  permission lookup failed. It refuses to post rather than risk putting
  a card where everyone can see it. Fix the channel permissions (Step 5);
  it re-checks fresh before the next card (within seconds), no restart needed.
- **Posting the card fails with 403/404**: 403 means the bot lacks a
  permission in the admin channel (View Channels, Send Messages, and Embed
  Links are all required; private channels most often miss Embed Links);
  404 means the channel ID is wrong or the channel was deleted. 429/5xx
  errors retry automatically — ignore them.
- **Bot is online but posts no card**: first read the log — a privacy
  warning means the channel check above is refusing cards. Otherwise
  check the channel ID is correct and
  the bot has View Channels + Send Messages + Embed Links in that channel;
  you can also run `node bot/mock-test.js` to confirm the program itself is
  fine.
- **Connection lost, reconnecting automatically**: normal; ignore it. It
  backs off and reconnects by itself, including zombie connections where the
  heartbeat stops answering.
- **To stop it**: press Ctrl+C in the terminal, or just close the window.
- **The token may have leaked**: immediately go to the Developer Portal and
  click Reset Token.
- **Changed `.env` or the channel and the bot does not react**: configuration
  is read once at startup. Restart after changing it (locally, Ctrl+C and
  run again; in the cloud, redeploy after changing environment variables).
- **Suggestion cards appear twice**: the bot is running in two places (local
  plus cloud, or two cloud instances). Keep one and stop the other.
- **The card says confidence is low, or the first few raid accounts are
  suggested for allow**: normal. The bot only sees public data at join time
  and evidence has to accumulate; use the card's "this wave of joins" context
  to judge for yourself, and never treat a single card as a conviction or an
  all-clear.
- **A friend joined normally but was suggested for challenge**: a challenge
  is only a soft suggestion (delay permissions / take a closer look); the
  bot does not actually act on them. Note the reason and report it — catching
  exactly these false positives is what testing on your own server first is for.
- **A real person is suggested for review — what now?** (Join traits alone
  cap at review; block requires harm evidence this bot does not collect.) Do not act on
  it right away. Read the card's "Admin next step": check whether it is an
  event, a shared network, or old friends arriving together; judge people
  individually, never punish the whole group, and never publicly call
  someone a fake account. If you do end up restricting or blocking someone,
  tell them the reason category and how to appeal, and reverse the decision
  if it was wrong.
> **Where does the bot's data go?** It only uses public data at join time
  (account age, join rhythm, name, avatar, etc.); it never reads message
  content and never collects private messages, IP addresses, or identity
  documents. By default the join cohort lives only in RAM and is gone
  when the program stops — but suggestion cards stay in your Discord
  admin channel until you delete them, terminal/cloud logs keep what
  was printed, and the optional memory file / Pass registry + state
  file (Step 6, both off by default) persist on your machine. Delete
  old cards and logs on a schedule; see docs/MAINTENANCE.md.
- **A wall of cards during a raid**: work the burst summary card
  first (counts by recommendation, who to look at first), then open
  individual cards only for people you are unsure about. The summary
  never batch-bans or batch-allows anyone.
- **Node is new enough for the examples but the bot fails to start**: the bot
  needs Node 22 or newer (the examples only need 20+). Check with
  `node --version`, upgrade to the current LTS, and restart.

## How it decides (the honest version)

Only **public data at join time** is used; message content is never read:

- Account age (derived from the ID), join rate over 1/10/30 minutes, and the
  regularity of join intervals.
- Shared-trait shares across this wave of joiners: created the same day /
  same week, accounts under 7 days old, no avatar, no display name, still
  pending membership screening, same name template (numeric suffix /
  keywords / length / entropy), bot flag, public badges.
- Grouping signals ("same-target influx / long-window coordination / same
  template") are only filled in when the evidence is sufficient; a group of
  old friends joining together is not treated as a raid just for arriving
  together (challenge at most, never a block suggestion).
- **What cannot be measured is not faked**: message content, IP/device, who
  benefits, report history, and active days cannot be measured, so those
  signals are omitted and the card's "confidence" has a ceiling (about 62).
  In an extreme raid (for example, 8 accounts under a day old with no
  avatars and the same name template within 10 minutes) with consistent
  evidence, the suggestion caps at review: join traits alone never produce
  a block suggestion. Block requires measured harm evidence beyond joining
  (upheld reports, scope abuse), which the bot does not collect — and even
  then it is only a suggestion card; the bot never enforces anything.
- Synthetic calibration is not real-world accuracy. The first few raid
  accounts may be suggested for allow before evidence accumulates; the
  card's "this wave of joins" context lets you spot the pattern yourself.
  The synthetic precision of 98.3% is measured when problem accounts make up
  52% of **labeled** accounts (30 ambiguous accounts excluded from
  precision/recall, all flagged as challenges); at a realistic 1% share the conversion gives about 34.7%, so
  most flagged accounts are normal people — hence soft suggestions only and
  never an automatic ban. A farm that suppresses coordination signals or
  trickles in as groups of 5 or fewer can still slip through (the
  known-rules floor). The bot is a tool that saves review time, not a
  guarantee of catching every fake account.

## Safety rules

- Install it only on your own private server; do not touch other people's
  communities.
- Suggestions only, never automatic enforcement; tell friends before they
  join that this is a test and they can leave at any time.
- No private messages, IP addresses, or identity documents are collected;
  only public join signals are used (account age, join rhythm, name, avatar,
  etc. — see "How it decides").
- By default the join cohort lives only in RAM (local or cloud) and
  is gone when the program stops; cards in Discord and printed logs
  remain until you delete them. The optional memory file stores
  minimal join traits on your own machine only, auto-deletes old
  entries, and can be erased by deleting the file (see Step 6).
- One bot instance serves **one guild**. For a second community, run
  a second bot (its own token, admin channel, registry, and memory
  file) — never point one registry at two servers. There is no
  health endpoint or metrics dashboard; "is it alive" means the
  Discord green dot plus recent log lines (see docs/MAINTENANCE.md).

## Optional S-tier features: rechecks, baseline, feedback, activity windows

Written by Muse. Persistence is opt-in (env vars set to file paths), but
processing is not: the baseline always runs in RAM and declared activity
windows always live in RAM; only feedback is fully off without its file.
Nothing here kicks, bans, timeouts, or changes roles — cards and records only.

### Delayed rechecks (on by default, RAM only)

Join cards are marked **(provisional)**. At 10 minutes, 1 hour, and 24 hours
the bot rechecks with the cohort visible then and posts **(rechecked)**
updates only when something material changed: a cluster formed, risk
escalated, or — at the 10-minute stage, while the cohort is still
measurable — a flagged crowd now looks legitimate (downgrade/withdraw
cards tell moderators to reconsider or lift restrictions). At 1h/24h the
cohort has aged out, so rechecks only maintain (insufficient-data) or
escalate; they never silently withdraw a warning. Unchanged rechecks are
batched into deduplicated summaries. Pending rechecks live in RAM only —
restarting the bot drops them. Disable with `VERANTH_RECHECK=off`.

### Per-server baseline (always in RAM; `VERANTH_BASELINE_FILE` persists it)

```ini
VERANTH_BASELINE_FILE=./veranth-baseline.json
```

Learns each server's normal join rhythm in RAM for every guild (hourly
aggregates, no user ids or names; 28-day retention). Without the file a
restart forgets it; with the file it persists (per-guild keyed, atomic
writes, mode 0600). A join is assessed **before** it is observed, so a raid cannot
teach the baseline to accept itself. Cold start changes nothing; while
warming up it can only raise, never lower. The factor only scales the batch
component: it can raise allow to challenge/review, never creates a block,
and never lowers a flagged suggestion to allow. Delete the file (or use
`/veranth delete-data` in official mode) to erase it.

### Moderator feedback + audit sampling (`VERANTH_FEEDBACK_FILE`)

```ini
VERANTH_FEEDBACK_FILE=./veranth-feedback.json
# VERANTH_FEEDBACK_AUDIT_RATE=0.05
```

Cards get confirmed-problem / confirmed-human / unsure buttons. Only members
with Manage Server (or Administrator) can use them, clicks are bound to the
same guild (self-hosted: also the configured admin channel), and a click
**only records a label** — it never acts on the account. A random sample of
allowed joins (default 5%, `VERANTH_FEEDBACK_AUDIT_RATE` 0-1, 0 disables)
is posted as an audit card so misses become visible. Setting the rate
without the file is a loud startup error, not a silent no-op. Official mode
adds `/veranth feedback` and `/veranth feedback-stats`; stats never change
thresholds automatically. Without the file, buttons/commands/audit are off.

### Activity windows (declared windows live in RAM; `VERANTH_ACTIVITY_FILE` persists them)

```ini
VERANTH_ACTIVITY_FILE=./veranth-activity.json
```

Before a class/orientation/fan event, an admin declares the window in
official mode: `/veranth activity hours:6 roster:student01,student02`
(roster-kind: roster/seat/account/name). Discord join events do not say
which invite was used, so invite matching is not offered; seat rosters
match the seat number in the joining username/display name. Roster values
are stored **hashed only**, per guild. A matched join gets a
lower batch component but is **never auto-allowed**; unmatched joins are
judged normally; reusing the same roster entry does not keep lowering.
`/veranth activity-clear` ends windows early. When a window ends, its
roster hashes and used-entry hashes are deleted the next time the bot
processes a join, declaration, status/list, flush, or restart (if the
bot is off or idle past the end, they remain in the file until it runs). Self-hosted mode has no slash
commands, so activity declarations there come from the official command or
a pre-written activity file. A bare time window with no roster is
rejected — time alone must never whitelist joins.

Capacity and fairness caps (written by Muse), sized so one server
cannot starve or exhaust the shared official bot: at most 20 activity
windows and 5,000 roster entries per server, and at most 2,000 windows
and 250,000 roster entries across all servers; a declaration past a cap
is refused whole and never evicts another server's window. In official
mode `/veranth feedback`, `feedback-stats`, `activity` and
`activity-clear` only work in a server that has run `/veranth setup`
and is not disabled — before setup, while paused, or after
`delete-data` they store and read nothing. Delayed rechecks are capped
at 500 pending per server, each admin channel may hold at most 10
queued cards (its excess merges into its own overflow summary), and a
burst summary that cannot post retries at most 5 times with backoff
before it is dropped with a loud log line instead of retrying forever.

### Official vs self-hosted, deletion

Official mode keeps baseline/feedback/activity records keyed per guild, so
servers cannot see or affect each other. `/veranth delete-data`, removing
the bot from a server, deletes that guild's baseline/activity/feedback
records; disabling (`/veranth disable`) stops cards but keeps history.
Self-hosted: delete the opt-in files to erase the data.
