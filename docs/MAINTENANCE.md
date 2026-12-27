# Maintenance, Versioning, and End-of-Maintenance Policy

> [Documentation index](INDEX.md) · [README](../README.md) · [Contributing](../CONTRIBUTING.md) · [Security policy](../SECURITY.md) · [繁體中文](MAINTENANCE.zh-TW.md)
> Status: in effect (2026-12-27).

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
  is provided — this project never hosts anyone's data in the first place.

## Documentation core set (keeping the maintenance load manageable)

The documentation runs to roughly 2,700 lines, and bilingual upkeep is the
main burden for a single maintainer, so it is tiered:

- **Core set (must stay in sync at every release)**: `README.md` (English),
  `README.zh-TW.md` (Traditional Chinese), `docs/QUICKSTART.md`,
  `QUICKSTART.en.md`, `BENCHMARK.md`, `docs/DEVELOPER.md`, `docs/API.md`,
  and `CHANGELOG.md`.
- **Secondary documents** are maintained by date; if content goes stale, a
  "may be outdated — the core set governs" note goes at the top rather than
  syncing for its own sake. See [INDEX.md](INDEX.md) for the list.
- Documentation is bilingual: the English file is canonical and each
  `*.zh-TW.md` file is its Traditional Chinese counterpart. Core-set changes
  update both languages; secondary documents follow as time allows.
- Before adding a new document, ask whether it can merge into an existing
  one; if it can, do not create a new file.
