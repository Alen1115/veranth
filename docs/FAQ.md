# Frequently Asked Questions (FAQ, in plain language)

> [Documentation index](INDEX.md) · [README](../README.md) · [Brand assets](../assets/README.md) · [繁體中文](FAQ.zh-TW.md)

First, the status: VERANTH is **open source (Apache-2.0) and free to
self-host**. The default is recommend-only mode (shadow mode): it only gives
recommendations and reasons, takes no action itself, and a human always makes
the final call. Written by **Muse** (Built with Muse).

## 1. Will it ban people automatically? What if a real person gets wrongly banned?

No. There is no kick/ban functionality in the code — it only posts
recommendation cards for moderators to look at, and the moderator decides
whether to act. Even when a recommendation is wrong, a flagged person usually
meets a "challenge" first — a soft measure (delayed privileges, extra
verification, rate limiting, observation) — not a ban, and your community must provide an appeal path (see question 7; appeal/override are dashboard practice + SDK feedback, not bot built-ins). When data is thin or signals conflict, the
principle is to challenge or review first, not to recommend blocking outright.

## 2. Is 96.6% the real-world accuracy?

No. That number comes from synthetic practice data: 360 accounts
total, 330 labeled (172 problem accounts = 52% **of labeled
accounts**; far higher than in a real community) plus 30 ambiguous
accounts. The ambiguous 30 are excluded from the precision/recall
denominator — and all 30 are flagged as soft challenges, so
excluding them does not hide silent allows; it does mean 96.6% is
not "96.6% of everyone who joined was judged correctly". Converting the same figures
to a more realistic rate: when problem accounts are 1%, only about 21.0% of
flagged people are actually a problem, and roughly 19 out of every 1,000
normal new members get challenged (a soft measure, not a ban). That's exactly
why it defaults to recommend-only and takes no action itself. See the full
conversion in [../BENCHMARK.md](../BENCHMARK.md), under "Start with the base rate."

## 3. Does it read my messages? What about privacy?

It does not read DMs, does not read message content, does not collect ID
documents, does no face/biometric recognition, and does not require real
names. What it looks at are signals from the moment of joining/registering:
account age, join rhythm, whether names follow the same template, whether a
crowd is flooding in at once, and the like. The Discord bot version only looks
at public data available at join time. Identifiers (IP, device, etc.) are
hashed into codes before use; hashing is pseudonymization, not full anonymity,
and the documentation says so honestly. Suggestion cards stay in your
private admin channel until you delete them (honestly, the program
only proves `@everyone` is explicitly denied View Channel and logs
the roles allowed to view; it cannot prove only moderators can see
the channel — who holds an allowed role is the admin's
responsibility to check) — if that channel is ever
made public, its full history (names, scores, reasons) becomes visible,
so clear it before changing it to public. See
[PRIVACY_SECURITY.md](PRIVACY_SECURITY.md) for details.

## 4. Where does the data live? Is it uploaded anywhere?

The dashboard/SDK upload nothing. The official hosted bot is live and
free (see [OFFICIAL_BOT.md](OFFICIAL_BOT.md)); if you use it, only the
join signals listed in [PRIVACY.md](PRIVACY.md) go to its free host. The dashboard is an offline
single file, and imported data is scored only inside your own browser.
For the bot, "memory only" needs correcting: by default its join
cohort lives in RAM and is forgotten on restart, **but** suggestion
cards (member name, score, reasons) stay in your Discord admin
channel until you delete them, terminal/cloud logs keep whatever
the bot printed, the optional memory file (off by default) persists
minimal join traits on your machine, the optional baseline/feedback/
activity stores persist per-server aggregates, labels, and hashed
rosters, and the optional Pass registry plus its state file persist
passes, proofs, revocations, and first-seen records on the admin's
machine. Set a deletion routine
for cards and logs (see docs/MAINTENANCE.md). Exported review
reports are files in your hands — guard them the way you'd guard
personal data. All practice data is synthetic; there is no real
user data in this repo.

## 5. Does it cost money? Will it charge later?

The software is free: double-click an HTML file to see the interface, and
running the examples only needs Node.js, with zero external dependencies.
The official hosted bot is free, with no payments to this project
and no paid tier. One honest exception: if you run the self-hosted
bot 24/7 on a cloud platform, that platform may charge you beyond its
free tier — that money goes to the platform, not to VERANTH (see
[CLOUD_DEPLOY.md](CLOUD_DEPLOY.md)). Contract, payment, and partnership
offers are declined; no silent charges will start.

## 6. Will AI agents be treated as fake accounts?

No — telling them apart is one of the things it's built to do. An authorized
AI agent acting within its authorized scope is not heavily penalized just for
being automated; but if it steps out of bounds (doing things outside its
authorization), that protection disappears and it's challenged or reviewed
like any other account. Automation alone isn't a conviction; what matters is
whether it's authorized and whether its behavior makes sense.

## 7. If I'm wrongly flagged, how do I appeal?

By design there must be an appeal channel that a real human reads: a
restricted person should know what they're restricted from, for how long, and
the reason category (for example, "new account + joined at the same time as a
crowd of accounts"), without being publicly labeled a fake account. If an
appeal succeeds, the restriction is lifted and the wrong label is corrected or
deleted; moderator overrides require a stated reason, and everything goes into
the audit log. Soft challenge restrictions themselves must also expire
automatically — see [CHALLENGE_MENU.md](CHALLENGE_MENU.md). Appeal and
override are **not built into the Discord bot**: practice them in the
offline dashboard, record decisions with the SDK feedback API, and
give members a real channel your community runs (a form or a
moderator they can message).

## 8. Does the bot have to keep my computer on? Can it run in the cloud?

Running it in a local terminal is only suitable for testing. For real use,
put it in the cloud to run 24 hours a day so your computer doesn't have to
stay on — see the guide in [CLOUD_DEPLOY.md](CLOUD_DEPLOY.md) (including
free-tier steps). Keep the bot token only in your own cloud/computer settings;
don't send it to anyone and don't write it into code. The cloud account is
*yours*. Or skip hosting entirely: the [official hosted bot](https://discord.com/oauth2/authorize?client_id=1586463576959221974&permissions=19456&scope=bot%20applications.commands)
is live and free — invite it, create a private admin channel, and run
`/veranth setup` (see [OFFICIAL_BOT.md](OFFICIAL_BOT.md)). Not sure
where to start? Anyone can run `/veranth help` in the server — a
private reply with setup steps, every command, and support links,
no admin permission needed.

## 9. On a shared dorm/company network, does everyone get punished together?

By design, no. A shared network by itself is not evidence of guilt; it has to
be read together with identity, behavior, and shared targets. In the example,
12 coordinated accounts get a block recommendation while 2 real people on a
shared dorm network in the same batch are allowed through. Honestly, some
residual error remains: in the synthetic benchmark, a small number of real
people on shared networks still get challenged (a soft measure), which is why
the appeal path matters and why a flag must never be treated as grounds to ban
on sight.

## 10. Is it open source now? Can I use it publicly or commercially?

Yes. VERANTH is open source under **Apache-2.0**; see [../LICENSE](../LICENSE)
and [../NOTICE](../NOTICE): you may use it publicly, modify it, and use it
commercially, as long as you keep the license and attribution (written by
Muse); the VERANTH name and logo may not be used to impersonate the official
project. For detailed usage steps, see [QUICKSTART.md](QUICKSTART.md).

## 11. A whole class / orientation / fan event is about to join at once. What is event mode?

Declare the event window to moderators in advance (when, roughly how
many people, from what source/roster). During that window the bot
still posts one card per join, plus a burst summary from the 12th
join within 60 seconds — a seat-number class joining in 30 seconds
reaches review from about join #5 — so handle it as one batch: verify
the crowd against the expected roster/source, then release together.
If the opt-in activity store is enabled, official mode can record the
window and hashed roster with `/veranth activity`; a match only
lowers the batch component and never auto-allows. (Discord join
events do not say which invite was used, so invite matching is not
offered; seat rosters match the seat number in the joining
username/display name.) Join traits alone never recommend block, so nobody
in a legitimate crowd gets a block recommendation just for joining
together. Event mode is a moderator procedure, **not** an auto-allow
switch: never whitelist join traits or turn the bot off for the event,
because a farm can time itself to your event. If harm evidence appears
(spam reports, scope abuse), that account leaves event handling
immediately and is judged on the harm.

## 12. Can the bot catch an aged-account farm?

Often not, and the docs say so plainly. The bot sees only public
join-time traits (account age, presented-name templates and scam
keywords, avatar, join burst) — no message content, IP/device,
beneficiary, or reports. Twelve accounts aged 400+ days with distinct
avatars and diverse presented names, joining 1/min or dripping in 1
per 5 minutes, look exactly like old friends and may all be allowed
(measured in the bot join benchmark, `npm run benchmark`). The farm
shape that used to slip through — aged accounts sharing one avatar
image and one display name such as "Free Nitro" — is now measured as
a cohort and flagged for review; sharing an avatar and display name
with an innocent name floors at challenge (a clan/fan event looks
like that too).
The 96.6% / 100.0% synthetic numbers measure the full-signal engine,
not the bot. Catching aged farms needs beyond-join signals; until
then, treat the bot as a raid/cluster review aid, not a farm guarantee.

## 13. One scammer joined alone (e.g. `freegift1234`). What does the bot do?

It flags the name, softly. The bot is a coordinated-wave / cluster
review aid, not a single-account scam detector, and it sees only
public join-time traits — but a classic scam-lure presented name
(strong scam keyword plus a digit tail in the username, display
name, or nickname, e.g. `freegift1234` or a "Free Nitro 9999"
display name) now floors at **challenge** (extra verification),
even with no wave around it. A name alone never proves a scam, so
it never floors at review or block. Catching lone scammers still
needs message content and member reports, which this bot
deliberately does not read — moderators still act on reports
themselves, and the card's job is to make *waves* reviewable as
one unit.

## 14. During a raid the channel fills with cards. What is the burst summary card?

From the 12th join within 60 seconds, the bot aggregates the wave
and posts summary cards (one per 25 aggregated joins, flushed within
10 seconds; queue overflow merges into a summary instead of dropping
cards): counts by recommendation, the shared traits it saw, and who
to look at first, so the review queue is readable instead of a wall
of cards.
It does not replace the per-join cards, does not batch-ban or
batch-allow anyone, and join traits alone still cap at review.
Work the summary first, then open individual cards for the people
you are unsure about; a legitimate event crowd and a raid can look
alike, so verify against the expected roster/source (question 11).

## 15. My name has my birth year (or is Winnie). Will I be flagged as a scam?

Not for that alone. A plausible birth-year tail after a name-like
base (`kevin1998`, `mei_ling2007`, `winnie98`) is how real people
name accounts in many cultures, so it is not deducted as a
suspicious digit tail, and weak scam words count only as whole
tokens — `winnie`, `winter`, and `freedom` are names/words, not
scam keywords, while `win_prize123` and `free-gift99` still count.
A farm of name+year accounts joining together is still visible as
a shared template cluster; only the individual name penalty goes.
Generic bases (`user1998`) and scam words (`freegift1998`) keep
their risk. Name traits alone never convict anyone.

## 16. Who can hold a VERANTH Pass? Can my regular account use one?

No. A pass is only for a Discord **bot account** (the AI agent's
own bot account). A regular (human) account never takes the Pass
path and its card has no Pass section, which proves nothing either
way; a bot account with no registered pass is stated as such. Only a proof answering a challenge the
community issued and recorded (`pass-cli challenge --registry
--agent-id`) can earn allow; self-minted/pre-signed proofs
restrict. On the official bot, **Simple Pass** is simpler: after setup,
run `/veranth pass`, pick the bot and a permission pack, and send
(default 30 days). It is server-local, records the issuing admin as
responsible, and does not prove official identity or enforce the pack.
Honestly, the portable signed Pass join flow is not yet validated end
to end on real Discord (unit tests + mock test only); try it in
your own private server first. Guide: [VERANTH_PASS.md](VERANTH_PASS.md).

## 17. If coordinated accounts rotate keys or split across owners, are they caught?

A batch is: join rate plus shared traits flag it owner-
independently (3+ verified-proof bot joins, 6+ bot-account
joins, or a suspicious trait cluster within 10 minutes), capped
at admin review, never block, with a retroactive alert naming
earlier joins. The cheap evasions still work: a slow drip, joins
spaced more than 10 minutes apart, or diverse old accounts look
like legitimate onboarding at join time, and the first one or
two may be allowed before a pattern triggers. Nobody should
claim every coordinated pass is restricted upfront.

## 18. Windows or my browser says the download may be unsafe. Is that normal?

Mostly you should see **no** warning: VERANTH has no `.exe`/`.msi`
installer and no install scripts, and the online demo, `git clone`,
and `npm install veranth` show no "unknown publisher" warning.
(Honestly, the npm package is the SDK only — no bot, examples, or
demo pages; for those, download the whole repository.) The
one expected warning is Windows SmartScreen ("Windows protected
your PC / unknown publisher") when you double-click `bot/start.bat`
from a ZIP downloaded from GitHub — an unsigned `.bat` file from the
internet always gets this, because we do not buy a code-signing
certificate for a free open-source project. It does not mean a virus
was found. Click **More info → Run anyway** only if the file came
from the official repository https://github.com/Alen1115/veranth or
the npm package https://www.npmjs.com/package/veranth . If your
browser asks whether to keep a downloaded ZIP, choose **Keep** only
for those same official sources. **Do not continue** — delete the
file — if the source is anywhere else, if anything asks for
administrator rights, or if the name is not `veranth` /
`veranth-main`. To avoid the warning entirely, start the bot from a
terminal with `node bot/index.js` instead of double-clicking
`start.bat`. Discord's bot-authorize page listing the three
permissions (View Channels, Send Messages, Embed Links) is also
normal — it is Discord showing you exactly what you are granting;
never tick Administrator. One stricter case: Windows **Smart App
Control** may block this project's unsigned files outright when
you open them, with no "Run anyway"
button. Turning it off avoids the block but lowers your PC's
protection. On updated Windows (2026 updates) it can be turned
back on; on older builds that may require resetting Windows, so
update Windows first and do not turn it off just for this
project — use `node bot/index.js` in a terminal first, and only
decide for yourself if a file is still blocked. Written by Muse.
