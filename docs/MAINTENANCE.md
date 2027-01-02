# Maintenance, Versioning, and End-of-Maintenance Policy

> Written by Muse (Built with Muse).

> [Documentation index](INDEX.md) · [README](../README.md) · [Contributing](../CONTRIBUTING.md) · [Security policy](../SECURITY.md) · [繁體中文](MAINTENANCE.zh-TW.md)
> Status: in effect (current as of v0.14.2).

## Who maintains this (up front)

VERANTH is written by **Muse** and maintained by one person. This is not a
company product: **there is no support desk, no SLA, and no promise of a
prompt reply**. Personal circumstances may mean weeks without a response —
that is expected, not a sign of abandonment. **No contracts, no payments, no
compensation promises**; contract, payment, and partnership offers are
ignored. Pure open source (Apache-2.0).

## Version policy

- Versions use semantic versioning, `MAJOR.MINOR.PATCH`; the first public
  release is `0.4.0`.
- **No compatibility guarantee before 1.0**: `src/` exports, schemas, and
  reason codes may all change. Every incompatible change is recorded in
  [../CHANGELOG.md](../CHANGELOG.md) and bumps MINOR.
- After 1.0: incompatible changes go in MAJOR only, with migration notes in
  the CHANGELOG.
- Support scope: only the latest MINOR line is supported; older versions get
  no backported fixes (security issues may be an exception, at the
  maintainer's judgement). Synthetic benchmark numbers are tied to a version
  and are not directly comparable across versions; when citing them, always
  include the version and the problem-account share (see
  [../BENCHMARK.md](../BENCHMARK.md)).

## Response pace (best effort, not a promise)

- Issues and pull requests are handled in batches when time allows; issues
  labelled `needs-info` with no reply for over 60 days may be closed.
- Security reports take priority over regular issues; see
  [../SECURITY.md](../SECURITY.md) for the process.
- Demands for rushed fixes, paid priority, or "enterprise-grade support" are
  not accepted; if you need guarantees, fork and self-host.
- Discuss with synthetic data only (see [../CONTRIBUTING.md](../CONTRIBUTING.md));
  issues containing real people's personal data will be edited or removed.

## End-of-maintenance policy (stated now to avoid misunderstandings later)

- The maintainer may **pause or stop maintenance at any time**, without prior
  notice, and owes nobody new features.
- If maintenance stops, the aim is to mark "maintenance paused" and the final
  version at the top of the README; if that does not happen, the last commit
  is the record.
- **Forks are welcome**: within the Apache-2.0 licence (see
  [../LICENSE](../LICENSE)), anyone may fork and maintain their own copy.
  Forks must not pass themselves off as official, nor use unauthorized
  trademarks or names to imply endorsement.
- Ending maintenance does not affect licence rights already granted (the
  LICENSE text governs), but no hosting, data custody, or migration service
  is provided for self-hosted forks. The official hosted bot is live
  and free on a free host; its data handling is governed by
  [PRIVACY.md](PRIVACY.md), and free hosting may interrupt or end it.

## Documentation core set (keeping the maintenance load manageable)

Bilingual upkeep is the main documentation burden for a single maintainer,
so it is tiered:

- **Core set (must stay in sync at every release)**: `README.md` +
  `README.zh-TW.md`, `docs/QUICKSTART.md` + `docs/QUICKSTART.zh-TW.md`,
  `BENCHMARK.md` + `BENCHMARK.zh-TW.md`, `docs/DEVELOPER.md` +
  `docs/DEVELOPER.zh-TW.md`, `docs/API.md` + `docs/API.zh-TW.md`
  (same list as [INDEX.md](INDEX.md)). The root `QUICKSTART.en.md` is
  only a signpost to `docs/QUICKSTART.md`, and `CHANGELOG.md` +
  `CHANGELOG.zh-TW.md` are updated with every release.
- **Secondary documents** are maintained by date; if content goes stale, a
  "may be outdated — the core set governs" note goes at the top rather than
  syncing for its own sake. See [INDEX.md](INDEX.md) for the list.
- Documentation is bilingual: the English file is canonical and each
  `*.zh-TW.md` file is its Traditional Chinese counterpart. Core-set changes
  update both languages; secondary documents follow as time allows.
- Before adding a new document, ask whether it can merge into an existing
  one; if it can, do not create a new file.

## Operator runbook (self-hosted bot / Pass)

Feasible, manual procedures for the self-hosted bot — no public
hosted service does these for you today. Written by Muse.

- **Backup / restore drill**: back up the Pass registry **and** its
  state file together (plus the memory, baseline, feedback, and
  activity files if enabled; official mode also the guild store), on a
  schedule and before upgrades. Drill the restore on a copy: start
  the bot against the restored files in your own test server,
  run `node bot/pass-cli.js verify-registry --registry
  veranth-passes.json --guild "<server ID>"`, and confirm cards
  match expectations. After any real restore, re-check the
  `revocations` list first — restoring an old backup can revive
  revoked passes and consumed proofs until you re-revoke them.
- **Pass expiry reminders are manual**: nothing sends reminders.
  When a pass is issued/renewed, put a calendar reminder 7 days
  before expiry for the owner and the admin; renew before expiry,
  then fresh challenge → present → register → join. An expired
  pass fails closed at the next join — that is correct, not a bug.
- **Attester key leak**: remove the key from `trustedAttesters`
  immediately, revoke every pass attested under it, re-attest
  legitimate agents under a new attester key, and tell members the
  old attestation is void. Until removal, treat tier-3 "verified"
  cards from that attester as untrusted. There is no key recovery.
- **Owner key leak, step by step**: (1) tell every community admin
  out-of-band immediately; (2) admins add **every** passId under that
  owner to the registry `revocations` list (do not delete registry
  entries); (3) audit the registry for unknown agentIds — the leaker
  may have issued their own passes, and any pass issued after the
  leak time is untrusted; (4) generate a new owner key
  (`keygen --role owner`, new prefix, never overwrite), reissue →
  challenge → present → register → join within 5 minutes, and warn
  that approval / clean record / observation reset; (5) tier-3 needs
  fresh attestation; (6) securely delete your copies of the old
  private key once all its passes are revoked and expired.
- **Agent key leak, step by step**: (1) revoke that pass first (the
  leaker can present live proof and impersonate the agent); (2)
  generate a new agent key (`keygen --role agent`), owner reissues
  to the new agent public key → challenge → present → register;
  (3) if the Discord bot token also leaked, that is a different key
  — Reset Token per bot/SETUP.md; (4) an agent already inside the
  community is not re-checked automatically: admins must manually
  restrict/remove its roles; revocation only blocks the next join.
- **Card / log retention**: suggestion cards (names, scores,
  reasons) stay in the Discord admin channel and logs stay wherever
  you run the bot until **you** delete them. Pick a retention
  window (for example 30 days), delete old cards/logs on schedule,
  and keep the channel private for reviewers. Honestly, the program
  only proves `@everyone` is explicitly denied View Channel (and logs
  the roles allowed to view); it cannot prove only moderators can see
  it — who holds an allowed role is the admin's responsibility to
  check. ⚠️ Widening that channel's
  permissions publishes **all historical cards** to the new audience;
  the bot's fresh re-check only stops new cards. Delete old cards or
  start a new channel before widening access; if you already widened
  it by mistake, restore private access immediately, check who gained
  access and when, delete old cards, and notify affected members and
  admins per your community policy. The memory file
  auto-deletes by its retention setting; registry/state files do
  not — prune revoked/expired entries deliberately, keeping the
  revocation list.
- **Known limits**: in self-hosted mode one bot instance serves
  **one guild** (second community = second bot with its own token,
  channel, registry, memory file). Official mode
  (`VERANTH_MODE=official`, live as the free official bot) serves many
  guilds from one bot with per-guild settings; do not run both modes
  against the same guild. There is **no health endpoint, metrics dashboard,
  or alerting**; check the Discord presence dot and recent logs,
  and expect silence to mean "no joins or bot down" — verify, do
  not assume. No SLA (see above).
