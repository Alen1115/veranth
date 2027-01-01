# Security Policy

> Written by Muse (Built with Muse).

> [Documentation index](docs/INDEX.md) · [README](README.md) · [Maintenance policy](docs/MAINTENANCE.md) · [Privacy and security](docs/PRIVACY_SECURITY.md) · [繁體中文](SECURITY.zh-TW.md)

Status: in effect (2026-12-27; hosted-bot wording corrected 2027-01-01).
This project is open source (Apache-2.0) and comes in two forms that must
not be confused. Written by **Muse**.

- **Self-hosted code** (the SDK and the bot in this repository, run by
  whoever deploys it): the project operator receives nothing and holds
  no user data; all data stays with the deployer.
- **Official hosted bot** (live and free on a free host, see
  [docs/OFFICIAL_BOT.md](docs/OFFICIAL_BOT.md)): the operator **does**
  hold data for the guilds that use it — guild settings, Simple Pass
  records, join-time signals and recommendation cards, and operational
  logs, exactly as listed in [docs/PRIVACY.md](docs/PRIVACY.md). There
  is no hosted API and no payment; the official bot is the one hosted
  exception.

## How to report

- Prefer GitHub's **Private vulnerability reporting** for this repository
  (Security tab → Report a vulnerability). **Do not open a public issue** for
  security problems.
- There is no dedicated email address; under the zero-cost principle, private
  reporting on GitHub is the only channel.
- Do not include real people's personal data, raw IP addresses, private
  message content, or details that could be used to attack others in a
  report; synthetic reproduction steps are enough.

## Response expectations (one maintainer, best effort)

- Acknowledgement: target within 7 days (personal circumstances may make it
  longer). Fix timelines depend on severity and maintainer availability;
  **no fix deadline or compensation is promised** — see
  [docs/MAINTENANCE.md](docs/MAINTENANCE.md).
- Suspected leaks of data: for a **self-hosted** deployment the project
  holds no data, so adopters follow their own platform's process. For
  the **official hosted bot**, report it through the same private
  channel above (never with real member data attached); the operator
  will investigate the hosted bot's stored guild data and logs, stop
  the affected collection if needed, and announce code fixes in the
  CHANGELOG after the fix. Guild admins can delete their guild's
  hosted data at any time with `/veranth delete-data` or by removing
  the bot (see [docs/PRIVACY.md](docs/PRIVACY.md)).
- Fixes are recorded in [CHANGELOG.md](CHANGELOG.md). Reporters are credited
  only with their consent.

## Supported versions

| Version | Support |
|---|---|
| 0.14.x (current) | Security fixes (best effort); no compatibility promise before 1.0 |
| Older versions | Not supported; please upgrade or fork and maintain your own copy |

See [docs/MAINTENANCE.md](docs/MAINTENANCE.md) for the full version policy.

## Scope

- In scope: the `src/` engine and validation, schemas, the `bot/`
  Discord bot (self-hosted mode **and** the official hosted bot running
  the same code), the example server, dashboard import handling, and
  agent authorization / VERANTH Pass verification logic. Permission
  boundaries count: destructive actions, admin-channel redirects, and
  Official announcements pack changes require the Administrator
  permission; a route that lets Manage Server alone do those is a
  security bug, not a feature.
- Out of scope: third-party platforms themselves (Discord, the free
  host), misconfiguration of a self-hosted deployment, and "false
  positives" on synthetic data (that is an accuracy topic — use a
  regular issue with a synthetic reproduction).
- Known limitations (synthetic calibration, the known-rules floor, the
  example server being local-only) are documented in
  [BENCHMARK.md](BENCHMARK.md) and [docs/FAQ.md](docs/FAQ.md). Do not deploy
  the example server publicly.

## Security principles (current)

- Shadow mode by default; a failed evaluation never blocks automatically;
  low confidence or a single signal never blocks.
- Identifiers are hashed first (pseudonymization, not anonymization); no
  private message content, identity documents, or biometrics are collected.
- Agent authorization status may only be filled in after verification by the
  platform backend; client-side claims are never accepted (see
  [docs/API.md](docs/API.md)).
- Trial data is minimized, kept briefly, and deletable; on a suspected leak,
  collection stops immediately and affected parties are notified.
