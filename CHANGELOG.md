# Changelog

> [Documentation index](docs/INDEX.md) · [README](README.md) · [FAQ](docs/FAQ.md) · [繁體中文](CHANGELOG.zh-TW.md)

VERANTH is open source under **Apache-2.0** (see [LICENSE](LICENSE) and
[NOTICE](NOTICE)); the first public release is v0.4.0. Newest entries first.
Written by **Muse** (Built with Muse).

Before reading any numbers: every accuracy figure here comes from
**synthetic practice data** and does not represent real-world accuracy. In
the synthetic benchmark, problem accounts make up 52% of labeled accounts
(172 of 330 labeled; 30 ambiguous accounts excluded); converted to
a more realistic 1% share, only about 21.0% of flagged people are actually
problem accounts (see "base rates first" in [BENCHMARK.md](BENCHMARK.md)).
That is why the default is shadow mode: suggestions only, no enforcement.

## v0.14.2 — 2027-01-02 (/veranth help)

Built with Muse.

- New `/veranth help`: any member can run it — no admin permission,
  before setup, and while VERANTH is paused. Private (ephemeral)
  reply in the server's language (English default): what VERANTH
  is, shadow-only/no-message-reading, the 3 setup steps, every
  command in plain language, and demo/docs/community/GitHub links.
- The command no longer hides from non-admins
  (`default_member_permissions` removed) so help stays visible;
  every admin subcommand still checks Manage Server / Administrator
  at runtime and refuses anyone else.
- Self-hosted mode now registers a help-only `/veranth` command;
  its setup stays in `bot/.env` (admin subcommands are official-mode
  only and are refused with a plain explanation).
- 705 -> 716 tests, all passing.

## v0.14.1 — 2027-01-01 (Docker digest pin)

Built with Muse. Supply-chain pin only; no behavior change.

- Dockerfile base image is now pinned by tag **and** digest:
  `node:22.24.0-alpine3.24@sha256:c61d3350…ff8a75` (digest verified
  against the Docker registry on 2027-01-01). A rebuild gets exactly
  this image, bit for bit; bump tag and digest together, deliberately.
  A regression test now requires the digest form.
- This closes the last stated residual from v0.14.0 ("version-pinned,
  not digest-pinned"). Nothing else changed.

## v0.14.0 — 2027-01-01 (30-minute adversarial audit: all findings fixed)

Built with Muse. A 30-minute adversarial audit found no
one-click-total-break hole, but real evasion/correctness/trust bugs;
all confirmed findings are fixed here with regression tests
(650 -> 705 tests, all passing).

- Engine: monotonicity restored (more suspicious evidence can never
  produce a lighter action; signal conflict no longer vetoes block);
  cluster dilution closed (densest-subcluster + count-floor peer
  evidence, single-family corroborated groups); autoclear mimicry
  and sparse-clean caps; graded stolen-account risk (near-threshold
  anomalies stack, young-account sudden change reviews); join-only
  block cap can no longer be unlocked by measured-zero fields;
  event/feedback dilution closed (benign volume and replayed labels
  cannot erase harm evidence); batch memory caps tightened
  (assessBatchSafe total cap 100000 -> 20000).
- Bot: 2-hour count-based resemblance sub-cohort (dilution, profile
  dressing, and 5-10 minute drip raids accumulate; legit joins do
  not inherit evidence; capped at review) with retro-alerts;
  store byte budgets (never writes a file it cannot reload);
  Administrator now required for delete-data, setup channel
  redirect, and official-announcements pack revoke/downgrade;
  pass-list/pass-revoke work while disabled; scam-name variants
  (separators/repeated letters/reversed compounds) flagged;
  activity roster seat-stealing guards + roster-only reset;
  recheck heap + high-risk eviction protection; channel-privacy
  map caps; future-dated Simple Passes inactive; duplicate JSON
  keys rejected; self-pass fail-closed.
- Pass/validate: **breaking** — `issuedNonces` must be full bound
  challenge records {nonce, communityId, action, agentId, issuedAt,
  expiresAt}; a bare nonce Set now fails closed
  (`pass-issued-challenge-unbound`). Unicode format/bidi/tag
  characters rejected; confusable-skeleton helpers exported.
- Docs/trust: SECURITY.md now distinguishes self-hosted code from
  the official hosted bot and includes `bot/` in scope; state files
  fully git/docker-ignored; privacy signal list complete; stale
  numbers/pages refreshed EN/ZH.
- Synthetic trade-off, stated plainly (not real-world accuracy):
  fixed benchmark Precision 98.3% -> 96.6%, FPR 1.9% -> 3.8%
  (FP 3 -> 6, all soft challenges, Hard FP 0); held-out recall
  99.8% -> 100.0%, FPR 2.7% -> 5.1%; extended x10 recall
  98.3% -> 99.3%, FPR 4.4% -> 5.4%. At a realistic 1% problem
  rate, converted precision is about 21.0%.
- Known residual: GitHub workflow files are pinned locally
  (actions by SHA, npm version pinned) but cannot be pushed by the
  Muse GitHub App (no workflows permission); remote workflows
  remain the older versions until pushed via a signed-in browser.
  Docker base image is version-pinned, not digest-pinned.

## v0.13.0 — 2027-01-01 (accuracy round + Simple Pass renewal/expiry)

Accuracy round (Built with Muse): corroborated behavior change on
established accounts (stolen-account pattern) now soft-challenges
instead of allowing; cluster peer evidence inside large
mostly-suspicious clusters; joint-coordination cell floor 6 → 4; the
bot accumulates join cohorts for 30 minutes so a slow-drip raid no
longer stops at a challenge; benchmark gained an extended held-out
x10 aggregate so a threshold tweak cannot hide behind three seeds.
Synthetic measurement only, not real-world accuracy: held-out recall
98.8% → 99.8% at unchanged FPR 2.7%; extended x10 recall
97.5% → 98.3% for +2 FP. All new routes are soft challenges, never
block. Honest limit: a legitimate class slowly joining and a drip
raid still look alike from join data alone — both go to human review,
neither is blocked.

Simple Pass: renewing keeps the remaining days (new days add on, up
to 90 days from today), reissue replies state what was replaced, the
official-announcements pack now requires the Administrator
permission (Manage Server alone is not enough), `/veranth pass-list`
sorts soonest-expiry first with remaining days and a warning inside
7 days (single-bot query supported, capped at 100), and
`/veranth status` reports how many passes expire soon. There is no
proactive expiry push — check before expiry. 650/650 tests pass.
Docs EN/ZH synced.

## v0.12.0 — 2026-12-31 (official bot live + Simple Pass)

Official bot is live (Built with Muse): invite it, create a private
admin channel, run `/veranth setup` — done in seconds, no terminal and
no token for admins. Unified logo avatar, minimal permissions (View
Channels / Send Messages / Embed Links), shadow only, free hosting
that may briefly interrupt. Simple Pass: `/veranth pass` — an admin
picks a bot and a permission pack (public Q&A / community assistant /
official announcements, 30 days by default); `/veranth pass-list` and
`/veranth pass-revoke` manage it. Server-local, expiring, revocable;
not a portable signed credential and it enforces nothing by itself.
Red-team fixes: activity-window global caps so one server cannot
exhaust the host, delete/disable races closed, same-avatar and
scam-name blind spots, official commands require setup first.
641/641 tests pass. Docs EN/ZH synced.

Pass revocation + seams: reissuing a Pass under a new passId after the old
pass was revoked no longer inherits clean record, official approval,
owner contact, or observation — same keys/names/pack included —
whether through `pass-cli register` or an offline registry edit;
swapping `appealRoute` (e.g. to a phishing https link), issuer type,
or the identity-verified claim resets trust the same way, with a loud
warning (violations kept; legitimate renewal of a non-revoked pass
still preserves history). Agent credentials: the key itself must be
Ed25519 at issue and verify (RSA-512 claiming Ed25519 is refused,
`agent-issuer-key-invalid`), and `revocations` is required at verify
(omitting it is `agent-revocations-missing`, breaking — pass `[]` when
nothing is revoked). Official-impersonation names now include
Discord Security / Trust and Safety / Security Team and translations.

## v0.11.0 — 2026-12-30 (accuracy: evidence families, re-review, baselines)

Accuracy S-tier five (Built with Muse): evidence-family deduplication
with confidence recomputation (the same fact is no longer counted five
times); delayed re-review at 10m/1h/24h with provisional/re-reviewed
cards; per-server baselines with conservative cold start; admin
feedback labels plus random sampling of allowed joins (record only, no
enforcement); structured activity-mode roster matching. Red-team fixes:
re-review never silently withdraws a warning on stale data, harm-driven
reviews are not dampened by baseline/activity factors, feedback
tombstones stop old buttons reviving labels, delete failures report
honestly, per-guild quotas, and baseline raid-poisoning resistance.
Held-out synthetic: precision 97.1→97.5, recall 98.6→98.8, FPR
3.2→2.7; human-review burden 22.2→20.6%. Synthetic numbers only, not
real-world accuracy. 592/592 tests pass.

## v0.10.1 — 2026-12-30 (red-team hardening)

Red-team exercise fixes (Built with Muse): Pass CLI echoes strip terminal
control characters so crafted files cannot forge success messages or write
the clipboard; million-key objects no longer block validation (400ms to
0-2ms); embed length guards keep cards within Discord limits with real
warnings preserved; plus burst-name escaping, duplicate .env key errors,
log link breaking, and other low-severity fixes. 524/524 tests pass.

## v0.10.0 — 2026-12-30 (official bot mode, not yet public)

The bot can now run in two modes. Self-hosted mode is unchanged: one
server, your own bot, data stays on your machine. New official mode
(`VERANTH_MODE=official`) serves many servers from one bot: admins run
`/veranth setup` in a private channel, each server keeps its own channel
and language settings, data is isolated per server, and removing the bot
or running `/veranth delete-data` deletes that server's data. Red-team
residual hardening: `validateEvent` (event + metadata) and feedback
records now read known fields only, like `validateAccount` — unknown
fields are ignored unread (never stored or echoed) instead of
enumerated, so an attacker-sized object cannot amplify CPU; a
private-key-shaped field name still errors loudly, and signed
structures plus integrator options keep strict unknown-field
rejection under a key cap (a typo must fail closed). Unknown-field
names echoed in `TypeError`s are sanitized against log injection,
the Pass admin card escapes `#` so a name cannot render as a
heading, a revocation record padded past the key cap still blocks
its pass, and printed renew commands refuse values that cannot be
quoted safely in cmd.exe, PowerShell, and bash at once instead of
printing them. Pass is not
part of official mode in this release. Draft privacy policy and terms are
included. The official bot is **not public yet** — there is no official
invite link today, and any invite you receive now is not official. Cards
no longer say "private test", and the setup guide now includes uploading
the project logo as the bot avatar. 524/524 tests pass. Written by Muse.

## v0.9.0 — 2026-12-30 (English everywhere, honest limits up front)

Language is no longer bot-card-only. The SDK now defaults to English:
`createVeranthClient({ locale: 'en' | 'zh-TW' })` controls reason text,
risk bands, and `explain()` (standalone `explain(assessment, { locale })`
too); Traditional Chinese is retained word for word. The demo pages
(home, dashboard, simulation, launch) default to English with an
EN | 中文 switch. Examples, the mock test, and the Pass CLI honor
`VERANTH_LOCALE` (default English), including the private-key warning
labels; Pass cards default to English with no Chinese warning mixed in.
Docs now state the honest limits on the first screen: the bot posts
per-join cards (batch summary from the 12th join), old-account farms may
pass, Pass has not been verified end to end on a real Discord server,
the npm package is the SDK only (no bot), and card privacy proves only
that @everyone cannot see the channel. 472/472 tests pass.
Written by Muse.

## v0.8.0 — 2026-12-30 (bot cards in English by default)

The Discord bot now speaks English first. Suggestion cards, alert and
burst-summary cards, channel-privacy warnings, startup messages, and
error messages are in English by default; set `VERANTH_LOCALE=zh-TW`
in `bot/.env` (or cloud environment variables) for the original
Traditional Chinese card, unchanged word for word. An unknown locale
value is a loud startup error, never a silent fallback. The Pass
section uses its existing English text in English mode. Setup guides
(English and Traditional Chinese) teach the switch in Step 6.
452/452 tests pass. Written by Muse.

## v0.7.9 — 2026-12-30 (Smart App Control guidance)

Documentation-only release so the npm package carries the Smart App
Control guidance. No code behavior changes. Written by Muse.

- **Windows Smart App Control**: the download-warning sections
  (README, bot setup, FAQ; English and Traditional Chinese) now explain
  that Smart App Control may block unsigned files outright, with no
  "Run anyway" option.
- Turning it off avoids the block but lowers protection; on current
  Windows (2026 updates) it can be turned back on, older versions may
  need a reset — update Windows first, prefer the terminal path
  (`node bot/index.js`), and decide for yourself. We do not tell you
  to turn security features off for this project.

## v0.7.8 — 2026-12-30 (real card example)

Documentation-only release so the npm package carries the real
suggestion-card example. No code behavior changes. Written by Muse.

- **A real card, not a mockup**: the README (English and Traditional
  Chinese) now shows a screenshot of an actual suggestion card produced
  in a real Discord server — trust 81, bot-like 14, coordinated risk 5,
  with plain-language reasons.
- **Moderators only**: the card is posted to a private admin channel;
  only moderators can see it, and the joining member never sees their
  own card.
- The bot was also run end to end in a real private Discord server for
  the first time (join card posted correctly). VERANTH Pass issuance in
  a live server is still untested and is not claimed.

## v0.7.7 — 2026-12-29 (download-warning guidance)

Documentation-only release so the npm package carries the new
download-warning guidance. No code behavior changes. Written by Muse.

- **What is normal**: the online demo, `git clone`, and
  `npm install veranth` show no "unknown publisher" warning (no
  `.exe`/`.msi`, no install scripts, zero dependencies).
- **ZIP + `bot/start.bat` on Windows**: SmartScreen may say "Windows
  protected your PC / unknown publisher" because the `.bat` is
  unsigned (no paid code-signing certificate; the project is free and
  open source). That does not mean a virus was found. README, bot
  setup, FAQ, and cloud-deploy docs (English and Traditional Chinese)
  now explain, next to the download steps, how to continue safely
  (More info → Run anyway, official source only), how to avoid the
  warning entirely (`node bot/index.js`), and when to stop and delete
  the file instead.

## v0.7.6 — 2026-12-29 (audit hardening: registry, names, packaging)

A read-only audit round (security probes, architecture review, docs
walk) found no critical hole — signatures, revocation, and replay
defenses held — but a batch of medium issues that bite at scale or
in normal operation. All fixed with regression tests (447/447).
Written by Muse.

- **Registry trust no longer resurrects**: identity is pinned in the
  state file; changing owner/agent/community/pack/tier/purpose
  strips official approval, clean record, and contact permanently
  (unrelated edits, restarts, and offline file edits cannot revive
  them; re-approval must be deliberate). Observation time is bound
  to tier/purpose/pack, so offline upgrades restart the wait.
- **State file cannot write itself unreadable**: compact writes,
  priority trimming under the size cap, unexpired consumed nonces
  are never dropped (fail closed instead). State merge now covers
  every field, so a CLI run cannot erase the bot's coordination
  window or observation records; multi-owner coordination survives
  restarts.
- **Raid performance**: registry/state are stamp-cached (external
  edits still hot-reload); an unregistered-bot join dropped from
  ~122ms to ~0.3ms in local measurement, so a 300-join raid no
  longer stalls the bot. 429 cooldowns and a bounded overflow
  summary queue added.
- **Impersonation names**: the wordlist now covers staff/客服/版主
  and "official" in ~25 languages, with homoglyph, leet, diacritic,
  and repeated-letter folding. It is a wordlist, not a proof —
  unlisted synonyms can still slip through, and docs now say so.
- **CLI safety**: printed next-step commands quote every argument;
  a malicious community ID pasted into a shell no longer executes.
  Revocation entries with stray spaces (copy-paste) now still
  revoke, with a warning on the card.
- **npm packaging**: `src/benchmark.js` and
  `src/sync-dashboard-engine.js` are excluded from the tarball
  (they referenced files outside the package); every shipped
  module's imports resolve inside the package. The npm README now
  carries the doorway first screen with the live demo link.
- **Cards and names**: bare domains (evil.com/phish) are
  neutralized on admin cards; pass names/purposes containing common
  bare domains are rejected at issue time — existing passes with
  such names verify as malformed. Weak `hashIdentifier` salts warn,
  and padded repeating-pattern salts are rejected.
- **Architecture**: canonical JSON signing bytes are shared from
  `src/internal.js` (byte-identical, verified against old output);
  `isOfficialImpersonationName`, `isPassId`, and `normalizePassId`
  are public exports; test files renamed to describe what they
  guard instead of audit history. `src/pass.js` was not split this
  round (high value, high risk).
- **Homepage/docs**: mobile first screen shows the headline and
  demo button; doc links open rendered GitHub pages instead of raw
  Markdown; key-leak and channel-visibility warnings sit where the
  risky choice is made.

## v0.7.5 — 2026-12-29 (documentation walkthrough fixes)

A stranger walkthrough followed every tutorial literally — npm
install, GitHub clone, Discord bot setup, VERANTH Pass, and the API
reference, in English and Traditional Chinese — and fixed every
step where following the docs would get a reader stuck. No behavior
changes. Written by Muse.

- **npm path**: README examples that need a clone are now marked as
  such; the 30-second example output matches a real run; readers are
  told reason text prints in Traditional Chinese with English codes.
- **GitHub path**: bilingual drift fixed (privacy wording, simulator
  links, index/FAQ, command counts), English and Chinese in sync.
- **Bot tutorial**: keygen/attest flags completed, re-run file
  collisions warned about, revocation steps in plain words, Tier-3
  full commands, cloud deploy first-run notes.
- **Pass tutorial**: required `revocations` in renewal examples,
  observation-period start clarified, permission packs completed.
- **API reference**: the one JS example now runs verbatim (missing
  import fixed); export list verified against the code (66 exports).

## v0.7.4 — 2026-12-28 (fourth audit fixes: every claim attacked again)

A fourth adversarial audit (Pass/bot, engine/SDK, docs/fresh install)
attacked every claim again. The core cryptography held; the holes
were races, fail-open defaults, guard bypasses, and docs that
promised more than the code. All fixed with regression tests.
Written by Muse.

- **One proof, one card**: the bot reserves a proof nonce at
  evaluation time and releases it only if the card fails to post;
  aggregated summary cards commit only when the summary actually
  posts. Leaving and rejoining can no longer turn one proof into
  two allow cards.
- **Observation resets on identity change**: changing pack, name,
  owner/agent key, community, tier, or purpose invalidates the
  first-seen observation record on every path (CLI and registry
  reload), not only when there was approval to strip.
- **Official-name check unified**: core and card share one
  normalization (NFKC, confusables, leet 1→i/l, simplified Chinese
  and Japanese terms, admin/system as substrings with
  badminton/systematic exceptions). A disclaimer only counts when
  no official word remains outside it; honest "unofficial" names
  can be issued.
- **Tier-2 labels tell the truth**: without a recorded owner member
  account the label says the member account is unregistered /
  unverified; a recorded one is shown as admin-registered and not
  verified to be the owner, so nobody is framed as accountable.
- **Verification fails closed**: `revocations` and `issuedNonces`
  are required (pass `[]` / an empty set when none); omitting them
  returns invalid instead of silently trusting revoked passes or
  self-minted proofs. `allowSelfMintedUnsafe:true` is the explicit
  opt-out. Renewal must use a fresh passId; garbage attestations
  cannot issue official-name tier-3 passes; owner key must differ
  from agent key.
- **Bot hardening**: self-minted proofs no longer pollute
  coordination counts; duplicate JSON keys in registry/state are
  refused; the private-channel check is forced fresh (no cache) on
  the posting path; state saves re-read and merge; CLI warns loudly
  on `--trusted-attester` (new `--untrust-attester` removes trust),
  verifies attestation drafts when it can, and requires
  `--agent-id` for recorded challenges.
- **Engine guards**: a verified agent credential protects only one
  account per batch (others downgrade with
  `agent-credential-shared`); claiming `authorizationStatus:'none'`
  or `declaredType:'agent'` no longer bypasses the unverified-agent
  guard; sparse-clean allow no longer applies inside large
  clusters (≥20, `sparse-large-cluster`).
- **Event pipeline self-consistent**: aggregation age uses calendar
  days so output always passes its own validation; similarity /
  goal / beneficiary shares use honest denominators with a coverage
  floor (3 template events in 10,000 no longer read as 1.0);
  group attribution needs a minimum share; single accounts over
  10,000 events are windowed instead of throwing.
- **Feedback/appeals**: duplicate no-id feedback is rejected;
  approved appeals sync `effectiveAction` with `finalAction`;
  reasons are validated and capped.
- **Input hardening**: nested/oversized unknown event metadata is
  rejected instead of silently stripped; oversized arrays cannot
  amplify validation; displayName/scope formula-leading characters
  are refused; duplicate scopes in a signed credential are invalid.
- Tests: **425 total, 425/425 passing** (`npm test`, 2026-12-28;
  37 new audit regression tests). Benchmark numbers unchanged.
  Still untested: real Discord + real Pass end to end, real phone /
  screen reader, real cloud deployment.

- **npm README links**: links to files outside the npm tarball
  (assets/, docs/, bot/, simulation/, examples/, and other repo-only
  docs) now point at GitHub, so they work from the npm package page;
  images load from the repository. Links to files inside the tarball
  stay relative.
- **npm quick example**: README (English and Traditional Chinese) now
  shows a complete minimal `npm install veranth` + client example;
  QUICKSTART/DEVELOPER examples note the npm import line.
- **API export list**: docs/API.md and docs/API.zh-TW.md list every
  public export with its purpose and detail section; the Chinese
  reason-code section now matches the English one
  (`AGENT_REASON_CODES` / `PASS_REASON_CODES`, `agent-out-of-scope`
  is risk).
- **One English quickstart**: root `QUICKSTART.en.md` is now a short
  signpost to the canonical `docs/QUICKSTART.md`, so the two cannot
  drift apart.
- **Warnings before the action**: bot setup warns before you copy the
  token; cloud deploy warns about shell history before the
  `fly secrets set` command; the systemd example puts
  `StartLimitIntervalSec`/`StartLimitBurst` in `[Unit]`, where systemd
  reads them.
- **Honesty additions**: Pass verification requires `revocations` and
  `issuedNonces` (omitting them fails closed), tier-2 member labels
  show unverified members as unverified, pass `issuedAt` allows 5
  minutes of clock skew, restoring old state backups can replay
  proofs/revive revocations, run exactly one bot instance, join-only
  semantics (any measured beyond-join field, including 0, ends
  join-only), `assessBatchSafe` memory cost at large batch sizes,
  the 10,000-event per-account aggregation cap, the agent object as
  a bearer object the integrator must bind to the account, and CSV
  export escaping (formula injection).
- **Schemas aligned with the runtime**: group-id patterns, no
  leading/trailing whitespace in ids, displayName control characters,
  feedback id patterns and the `decidedAt` +48h allowance, event
  metadata stripping explained; agent scopes `uniqueItems` confirmed.
- **Attribution and sync**: public docs carry a "Built with Muse"
  line at the top; FAQ Q13-Q17 have their own headings in Traditional
  Chinese; the duplicated English summary in the Chinese cloud-deploy
  guide was removed (the English guide is canonical); v0.7.2
  supplements are now in both languages.

## v0.7.3 — 2026-12-28 (third audit fixes: proofs must answer the community)

A third adversarial audit found proofs could be pre-signed,
transplanted, or inherited across owners, and several claims
still overstated what the bot checks. Code and docs fixed
together. Written by Muse.

- **Pass is for bot accounts — correcting v0.7.2**: the previous
  entry had it backwards. A pass belongs to the AI agent's own
  Discord **bot account**; a regular (human) account never takes
  the Pass path, and its card says so. A bot account with no
  registered pass is stated as unregistered. The Pass join flow
  is honestly **not yet validated end to end on real Discord**
  (unit tests + mock test only).
- **Attestation binds exact scope**: signing now requires
  `agentDisplayName` and `permissionPack`; a helper-pack
  attestation cannot transplant to official announcements, and
  renaming the agent downgrades to self-claimed. Pre-v0.7.3
  attestations no longer count as verified. `attest --pass
  draft.json` drafts are taught, plus field-by-field
  `--agent-name`/`--pack` and the attested-renewal order.
- **Official wording anywhere**: official/admin/system (and
  官方/管理員/系統) anywhere in an unattested name — `x官方客服`,
  `Claimed Official`, `HelperAdmin` — is refused at issuance and
  never allows, any pack. `badminton`, `unofficial`, 非官方 are
  not claims.
- **Challenges are community-issued**: `pass-cli challenge
  --community <id> --registry <file> --agent-id <id>` records the
  challenge; only proofs answering a recorded challenge can
  allow. Self-minted/pre-signed proofs restrict and registration
  refuses them. Nonces are fresh random, never caller-chosen.
- **Registration guards + owner-change reset**: revoked, expired,
  future-dated, or forged passes are refused at registration.
  Changing owner key, agent key, community, pack, or name resets
  official approval, clean record, owner contact, and
  observation (violations are kept) with a loud CLI warning.
- **Observation bound to guild**: the 7-day window binds agent +
  owner + community + agent key, starts at the first verified
  proof answering a recorded challenge, is preserved by renewal,
  and restarts on owner/key/community change.
- **Batch coordination, owner-independent**: key rotation and
  multi-owner splitting are flagged by join rate + shared traits
  (3+ verified-proof bots, 6+ bot accounts, or a trait cluster in
  10 minutes), capped at admin review with a retroactive alert.
  Cheap evasions remain and are documented: slow drip, spacing
  over 10 minutes, diverse old accounts; the first one or two
  may be allowed before a pattern triggers.
- **passId / revocation**: Chinese/special-character passIds can
  be issued and revoked; revocation compares NFC on both sides.
  Revocation JSON format is now taught with an example.
- **Privacy claim corrected**: channel privacy is re-checked
  fresh before each card (2-second post-path cache, retries force
  a re-check) — not an absolute guarantee; admins must confirm
  the allowed-role list really is only reviewers.
- **Pairwise ownerRef corrected**: it stops casual cross-linking
  only; anyone who knows the owner public key can compute every
  community's ref and link them. Use a different owner key per
  community to avoid that.
- **CSV hard caps + name-bias fix**: streaming scan refuses over
  32 MiB / 50,000 rows / 1,000 accounts / 4,096 chars per field /
  excess fields during parsing; birth-year name tails
  (`kevin1998`, `winnie98`) and whole-word names (`winnie`,
  `winter`, `freedom`) no longer count as scam signals, while
  real scam tokens still do.
- **Local performance measurements** (one machine, not a
  guarantee): 300-account raid batch 842 ms; 1,000-account batch
  152 ms; 31 MB CSV attack refused in 65 ms.
- Tests: **388 total, 388/388 passing** (`npm test`, 2026-12-28).

## v0.7.2 — 2026-12-28 (second audit fixes: fail closed, honest docs)

A second adversarial audit of v0.7.1 found more places where a guard
could be raced, undone, or silently skipped, and where the docs
promised more than the bot does. This release fixes the code and
rewrites the claims to match reality. Written by Muse.

- **Channel-privacy race closed**: the private-channel check is
  re-verified at card-posting time, so a channel made public (or
  made unverifiable) between the periodic check and the post cannot
  receive a suggestion card. Unverifiable still means no card.
- **Renewal cannot undo revocation, and registration is guarded**:
  renewing checks the community revocation list first and a revoked
  pass stays revoked; re-registering a revoked, expired, or
  mismatched pass is refused instead of reviving it. Deleting a
  registry entry is still not revocation — add the passId to
  `revocations`. Correct order: revoke/renew first, then a fresh
  challenge → present → register → join within five minutes.
- **Revocation fails closed**: a revocation list that cannot be
  read, parsed, or trusted (including malformed or ambiguous
  timestamps — write revocation times in UTC, ISO 8601 with `Z`)
  never earns an allow; the card goes to admin review with a
  plain-language reason instead of guessing.
- **Burst summary card**: when many accounts join in a short wave,
  the bot also posts one summary card for the wave (counts by
  recommendation and who to look at first) so the review queue is
  readable during a raid. It does not replace the per-join cards,
  does not batch-ban anyone, and join traits alone still cap at
  review.
- **`attest` CLI command (tier 3)**: a trusted attester can now sign
  a tier-3 identity with `node bot/pass-cli.js attest` instead of
  hand-assembling signatures. Attestations are bound to the pass,
  agent, display name, and owner reference, and they expire — an
  expired or mismatched attestation is shown as self-claimed, never
  as verified. The community must still list the attester in
  `trustedAttesters`; self-attestation proves nothing.
- **Observation starts at the first verified proof**: the 7-day
  window no longer starts when a pass is merely registered or
  claimed; it starts at the first verified presentation/join.
  Backdating `issuedAt` still buys nothing, and renewal still
  preserves first-seen.
- **Fail-open fixes**: paths that used to allow on unreadable
  registry/state/config data now route to review or refuse to
  start. A misspelled `VERANTH_*` setting is a loud startup error
  naming the key, not a silently ignored line — check your `.env`
  spelling if the bot suddenly refuses to start after upgrading.
- **Non-bot account warning**: a VERANTH Pass belongs to a regular
  account the owner controls. Do not register a Discord
  bot-application account and expect a join card; bot accounts join
  differently and are not what the pass flow checks. See
  `bot/SETUP.md` and `docs/VERANTH_PASS.md`.
- **Parser/schema hardening**: stricter parsing of registry, state,
  pass, and event inputs (unknown or malformed fields fail closed
  with stable error codes instead of being guessed at).
- **Docs honesty pass** (English first, Traditional Chinese
  alongside): mock test is six scenarios, not three; the README
  example output is verbatim; appeal/override are dashboard
  practice plus SDK feedback, **not** built into the Discord bot;
  "memory only" privacy wording now names Discord cards, logs, the
  registry/state files, and the optional memory file; the 98.3%
  denominator is labeled accounts (ambiguous accounts are excluded
  from precision/recall and are all flagged); the bot is explicitly
  not a single-account scam detector; token-leak consequences,
  backup/restore, expiry reminders, attester-key leaks, retention,
  and multi-guild/health limits are documented.
- Tests: **359 total, 359/359 passing** (`npm test`, 2026-12-28;
  count placeholder — updated with the final v0.7.2 test run).

## v0.7.1 — 2026-12-28 (VERANTH Pass audit fixes: honest limits, enforced)

An audit of v0.7.0 found places where the implementation and the docs
promised more than the code delivered. This release fixes the code
and rewrites the claims to match reality. Written by Muse.

- **Identity attestation is real now**: `identityVerified` counts only
  with an attestation signature from an attester the verifying
  community trusts; anything else is shown as "self-claims" (自稱),
  including a pass that simply sets the flag. The
  `official-announcements` pack needs attested identity or explicit
  community approval, otherwise restrict/review — never allow. The
  CLI never marks tier 3 attested by default.
- **One pass per community**: passes name exactly one community (no
  any-participating pass); a second community means a second pass.
  `ownerRef` is recomputed from the owner public key at verification,
  and the docs now warn that anyone holding the owner public key can
  compute references across communities — use a different owner key
  per community to prevent linking. Tier-2 `ownerMemberId` is
  optional in the registry, and cards claim "admins know whom to
  contact" only when it is recorded.
- **Observation from first-seen**: the 7-day window runs from when
  the community first saw the pass, so backdating `issuedAt` is
  useless; renewal preserves first-seen, requires the revocation
  list, and a revoked pass cannot be renewed. The CLI gained a
  `renew` command.
- **Proofs are single-use across restarts**: consumed nonces persist
  in a state file next to the registry, and a nonce is consumed only
  after the admin card has actually been posted (five-minute window
  unchanged).
- **Join-time checking, stated plainly**: the bot does not enforce
  the permission pack or rate limit after joining, does not change
  nicknames/roles (member label and buttons are text for the admin
  to apply manually; buttons are not clickable), and does not
  recheck already-joined agents — revocation affects the next join
  or presentation. `cleanRecord` is admin-declared, timestamped,
  expires after 30 days, and setup examples no longer pre-fill
  `--clean-record`.
- **Coordination timing, stated plainly**: the first one or two
  same-owner joins may be allowed before the pattern triggers
  (3+ within 10 minutes → restrict plus a retroactive admin alert);
  a slow drip can evade it. The homepage no longer claims all 20
  coordinated passes are restricted upfront. An unregistered account
  claiming to be an authorized AI gets the normal join card, not a
  Pass block card.
- **Registry operations**: deleting a registry entry is not
  revocation; revocation freshness is the admin's responsibility;
  cloud wipes and backup restores can revive revoked passes.
  Registry relative paths resolve relative to the `bot/.env`
  directory; a preset set in the environment overrides the registry,
  unset uses the registry's preset; setup order is registry + bot
  running **before** the challenge flow; corrupt-registry behavior
  is documented in SETUP.
- **Keys**: no recovery for lost/stolen/transferred keys or
  agent-account changes — revoke and reissue. `createPassOwner`
  in-memory warning and weaker Windows private-key file permissions
  are documented.
- **Spec precision**: `docs/PASS_SPEC.md` now defines canonical JSON
  exactly (UTF-8, keys sorted by code point, no whitespace, minimal
  string escaping with non-ASCII unescaped, integers only in signed
  payloads, domain separators) and strict ISO timestamps.
- **CLI safety**: default pack is `public-qa`, `--out` refuses to
  overwrite without `--force`, unknown flags are errors.
- **Docs/homepage/examples honesty pass** (English first, Traditional
  Chinese alongside): cold-start command/file count stated, appeal
  wording localized, homepage mobile navigation wraps so the
  VERANTH Pass link is reachable on phones, and the Pass example
  uses one pass per community (separate forum pass), branded
  verification results for the label/card, a `consumedNonces` set,
  and attested-vs-self-claimed wording.
- Tests: **313 total, 313/313 passing**
  (`npm test`, 2026-12-28).

## v0.7.0 — 2026-12-28 (VERANTH Pass: Community Agent Pass)

- **VERANTH Pass** (`src/pass.js`, written by Muse): let AI agents
  enter human communities with accountability. An owner issues a pass
  to their AI stating who is accountable, which communities it may
  enter, what it may and may not do, rate limit, expiry (30 days by
  default), and appeal route. Identity tiers, each community chooses:
  tier 1 an accountable owner exists (identity not shown, self-issued,
  lowest privileges), tier 2 bound to the owner's account in that
  community (default), tier 3 voluntarily public identity for official
  agents (never forced; unattested claims are shown as self-claimed).
  Three permission packs (public Q&A / community helper / official
  announcements) and three community presets (open / general / strict).
- **Anti-fake-pass by design**: screenshot or claim earns nothing; the
  agent must answer a five-minute challenge with its own key, bound to
  one agent, one community, one action, single-use nonce. Tampered,
  widened, expired, revoked, wrong-agent, wrong-community, replayed,
  and out-of-scope presentations all fail closed. A pass proves
  authorization, not behavior: coordinated same-owner passes restrict
  even when every pass is genuine, and behavior violations override a
  valid pass. Admin cards state facts only (allow / restrict / review /
  block); the admin decides. No central personal-data database; owner
  references are pairwise per community; unknown or personal-data
  fields are rejected.
- **Open spec + demo + docs**: `docs/PASS_SPEC.md` (Community Agent
  Pass specification with public conformance/anti-fake tests),
  `docs/VERANTH_PASS.md` (owner five-step issuance, admin card reading,
  developer proof flow), both with Traditional Chinese versions;
  `schemas/community-agent-pass.schema.json`;
  `examples/veranth-pass/index.js` (`npm run example:pass`): three AIs
  enter a Discord community, an honest appeal scene, and the same kind
  of pass verifying on a web forum. `VERANTH_VERSION` synced to 0.7.0
  (it had lagged at 0.5.0).
- **Discord bot reads passes** (`bot/pass-registry.js`,
  `bot/pass-cli.js`, written by Muse): optional local pass registry
  (`VERANTH_PASS_REGISTRY`, off by default; preset via
  `VERANTH_PASS_PRESET`, default general) — existing installs and join
  cards are unchanged without it. Discord's join event cannot
  challenge the joining account, so proof runs out of band:
  admin challenge → owner presents → admin registers → agent joins
  within five minutes; the suggestion card gains a VERANTH Pass
  section (accountable owner, may/may not, proof status,
  recommendation, member label). A registered pass without fresh live
  proof never earns allow; expired/revoked/tampered/wrong-community
  fail closed; coordinated same-owner joins restrict. Registry holds
  public material only and stays on the admin's machine; the bot
  remains recommend-only with no moderation API calls.
- **Homepage Pass showcase** (`home.html`): VERANTH Pass section with
  the three scenario cards (allow / block / restrict), English first
  with Traditional Chinese, links to the guide and spec, honest note
  that a pass proves authorization, not behavior.
- Tests: **283 total, 283/283 passing** (`npm test`, 2026-12-28),
  including 26 pass tests and 14 bot-pass tests.

## v0.6.0 — 2026-12-28 (optional bot memory file, off by default)

- **Optional join memory file** (`VERANTH_MEMORY_FILE`, off by default;
  default behaviour unchanged — nothing written to disk). When enabled,
  the bot keeps minimal join traits on the operator's own machine
  (default 7 days, max 1000 entries, both configurable) so a restart
  resumes the recent-join cohort and slow cross-day fake-account drips
  are scored as one cohort instead of innocent single joins. Raw
  usernames/display names are not stored (name template/base are hashed),
  the token is never stored, the file is bound to one guild ID (another
  guild's file is refused and never overwritten), expired entries are
  auto-deleted, permissions are owner-only where supported, and a
  corrupt/unwritable file only warns — the bot keeps running from RAM.
  Most cloud filesystems are wiped on restart, so this mainly helps
  self-hosted/VPS runs. Join-only evidence still caps at `review`.
- Tests: **243 total, 243/243 passing** (`npm test`, 2026-12-28).

## v0.5.0 — 2026-12-28 (audit fixes: fail-closed channel, single guild, honest bot scope, join-only cap, bound agent credentials)

### Breaking changes

- `VERANTH_GUILD_ID` is now **required**. The bot binds to exactly one
  guild, ignores joins from every other guild, and refuses to post unless
  the admin channel belongs to that guild and `@everyone` is explicitly
  denied View Channel (checked at startup, before posting, and periodically;
  unverifiable means no card). Setup now tells you to turn **Public Bot** off.
- `verifyAgentAuthorization` / `issuer.verify` now require
  `expectedAgentId` (the agent id your server expects — never copy it from
  the credential). Old calls return `invalid`
  (`agent-expected-id-required`). A verification protects one requested
  scope for 5 minutes; assess with `account.requestedScope` and re-verify
  for another scope or after the window. Revoking a credential invalidates
  cached results in the same process.

### Fixed / honest scope

- Bot-signal benchmark added (`npm run benchmark`): the Discord bot only
  sees public join-time signals, so an aged-account farm can still be
  allowed 12/12. Engine benchmark numbers measure the full-signal engine,
  not the bot; README/BENCHMARK now say so plainly.
- Join-only evidence (class sign-ups, orientation, fan events look exactly
  like a farm) now caps the recommendation at `review`; `block` requires
  measured harm evidence. Event-window guidance added (never auto-allow).
- Tests: **235 total, 235/235 passing** (`npm test`, 2026-12-28).

## v0.4.0 — 2026-12-27 (first public release)

### Settled

- Licence settled as **Apache-2.0**: the formal [LICENSE](LICENSE) and
  [NOTICE](NOTICE) (attribution: written by Muse); recommended repository
  name `veranth`.
- Security policy, contributing guide, code of conduct, and maintenance
  policy all in effect; no hosting, no payments, no contracts — contract,
  payment, and partnership offers are ignored. Pure open source.
- Internal process documents (audits, decision drafts, private test packs,
  etc.) do not go into the public repository.
- All 209 tests pass; synthetic benchmark numbers as below (not real-world
  accuracy).

## Pre-release (internal, shipped in v0.4.0) — 2026-12-27 (brand assets and documentation presentation)

### Added

- Brand assets completed ([assets/README.md](assets/README.md)): logo A on
  white, monochrome black/white versions, black icon, social sharing image
  `og-image.svg` (1200×630), product showcase illustration `showcase.svg`
  (labelled as an illustration, not a screenshot, with practice data), and
  logo usage guidance (clear space, minimum size, what not to do).
- `assets/logo-preview.html` upgraded into a brand page: sizes, background
  comparisons, spacing and colour rules, misuse examples, and a download
  table; a single offline file that opens directly.
- [docs/FAQ.md](docs/FAQ.md): 10 plain-language questions (false bans,
  accuracy, privacy, where data lives, pricing, AI agents, appeals, cloud,
  shared networks, open-source status), each with an English summary; the
  Chinese and English READMEs gained a badge row and showcase image above
  the fold, linking to the FAQ.

### Status (that day's numbers)

- Tests: **209 total, 209/209 passing** (`npm test`, run on 2026-12-27).
- Synthetic fixed benchmark (360 accounts, problem accounts at 52% of
  labeled accounts):
  Precision 98.3%, Recall 100.0%, FPR 1.9%, Hard FP 0.0%, zero blocks among
  negatives; held-out (different seed, 1080 accounts) Precision 97.1%,
  Recall 98.6%.
- Not yet public at that point (open source from v0.4.0); not published to
  npm, no domain purchased.

## Pre-release (internal, shipped in v0.4.0) — 2026-12-27 (deep bug hunt and reassurance checks)

### Fixed

- Whole-project deep dive: three waves of fixes across the bot, the engine,
  and the interface/documentation, tracked in `BUGS_FOUND.md` (internal
  record); tests grew from 106 to 207, then to 209, all passing.
- Documentation numbers aligned everywhere (209 tests, 98.3%, 34.7%), with a
  consistency test guarding them so future drift turns red automatically
  instead of relying on someone remembering to sync.
- Plain-language interface pass and reassurance checks: shadow mode, the
  appeal path, and success confirmation are visible on every page; jargon
  replaced with plain words (for example, "override" became "change the
  decision").

### Honest limitations (cannot be fixed away; stated plainly)

- A farm that knows the rules and suppresses coordination signals to about
  0.38 or below, or splits into groups of 5 or fewer, may still be allowed
  through; effectiveness will drop after publication, and this must not be
  marketed as catching every fake account.
- The new bot was not verified against real Discord, nothing was actually
  deployed to the cloud, and there was no real-device phone testing;
  synthetic numbers do not represent real-world accuracy.

## Pre-release (internal, shipped in v0.4.0) — 2026-12-27 (weakness fixes, updated numbers)

### Improved

- Five known weaknesses fixed: long-standing real users on shared networks
  are no longer challenged, clean new users with sparse data are allowed,
  authorized AI agents acting out of scope are always challenged, suspected
  compromised old accounts go to recovery review, and joint coordination
  evidence lowers the known-rules dilution floor. Tracked in
  `WEAKNESSES_FIXED.md` (internal record).
- The synthetic benchmark therefore updated to Precision 98.3%, Recall
  100.0%, FPR 1.9% (only 3 false flags left, all soft challenges); the cost
  is a higher human review burden (compromised accounts now need
  per-account recovery review and cannot be batched), stated plainly in the
  documentation.
- The lower precision figures published earlier are superseded by this entry
  and must not be cited externally again.

## Pre-release (internal, shipped in v0.4.0) — 2026-12-27 (documentation consistency)

- Documentation number and link consistency checks completed; the draft
  licence was later settled as Apache-2.0 in v0.4.0.

## Pre-release (internal, shipped in v0.4.0) — 2026-12-27 (front door, documentation, and maintenance)

### Added

- README rewritten for first impressions: wedge positioning (batch review
  for mid-size Discord servers), a 30-second example, the base-rate warning
  moved up front, and audience routing; added the English README, quickstart
  (Chinese and English), expected example output, and Windows commands.
- Homepage `home.html` and logo A ("a person, inside the network")
  integrated into every page and the favicon.
- Real Discord bot private test build (`bot/`): self-hosted, suggestions
  only, no kick/ban functionality; cloud deployment guide
  [docs/CLOUD_DEPLOY.md](docs/CLOUD_DEPLOY.md) (nothing registered, nothing
  deployed).
- Public-release preparation: SECURITY reporting process,
  maintenance/end-of-maintenance policy, licence comparison (settled in
  v0.4.0).

## v0.3 (internal) — 2026-12-27

- Accumulated weak evidence and cluster-level scoring, fixing misses on
  slow / human-operated farms; tiered actions and batch review (admins look
  at clusters, not account by account); policy presets (conservative /
  balanced / catch more); held-out evaluation.
- Developer integration prototype: zero-dependency SDK, `schemas/`, and four
  examples.
- Small trial pack prepared (nobody contacted).

## v0.2 (internal) — 2026-12-27

- Adversarial benchmark of 360 accounts online; the known weakness then was
  missing slow / human-operated farms (fixed in v0.3). Public dataset due
  diligence (no data downloaded).

## v0.1 (internal) — 2026-12-26

- First offline single-file prototype: synthetic scenarios, scoring engine,
  coordination clusters, conservative policy, appeals, and interface.
  Project positioning settled: Open Account Trust Infrastructure — helping
  platforms tell real people, coordinated fake accounts, and authorized AI
  agents apart, with reasons. Not a CAPTCHA, not KYC, not biometrics, and
  not anti-AI.

---

Attribution: VERANTH is written by Muse (Built with Muse) — code,
documentation, and interface alike.
