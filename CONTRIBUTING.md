# Contributing Guide

> Written by Muse (Built with Muse).

> [Documentation index](docs/INDEX.md) · [README](README.md) · [Maintenance, versioning, and end-of-maintenance policy](docs/MAINTENANCE.md) · [Security policy](SECURITY.md) · [繁體中文](CONTRIBUTING.zh-TW.md)

Status: in effect (2026-12-27). This project is open source under Apache-2.0
(see [LICENSE](LICENSE)); issues and pull requests are welcome. Written by
**Muse**. Contract, payment, and partnership offers are ignored — this is
pure open source.

## Know the maintenance pace first

One maintainer, best effort, possibly weeks without a reply; see
[docs/MAINTENANCE.md](docs/MAINTENANCE.md) for the versioning and
end-of-maintenance policy. If you need immediate support or guarantees, fork
and self-host.

## Ground rules

1. **Synthetic data only**: issues, pull requests, and tests must not contain
   real people's personal data, raw IP addresses, private messages, tokens,
   or trial data. Content containing personal data will be edited or
   removed. Do not open public issues for security problems — see
   [SECURITY.md](SECURITY.md).
2. **Honest metrics**: every performance claim must include its denominator,
   the problem-account share, and the FPR. Label synthetic results as
   synthetic and never claim real-world accuracy (see
   [BENCHMARK.md](BENCHMARK.md) for the base-rate conversion).
3. **Safety invariants**: low confidence, a single signal, or a shared
   network never blocks; shadow mode is the default; agent authorization is
   verified by the backend only; every action has a reason and an appeal
   path. Changes to these need tests and an explanation.
4. **Naming**: use the Flagged / Human Review / Batch Review Burden
   definitions (see [BENCHMARK.md](BENCHMARK.md)), not the ambiguous
   "Review Burden".
5. **Tests**: `npm test` must pass in full (currently 650 tests, 650/650).
   If you change weights or thresholds, re-run the fixed and held-out
   benchmarks with `npm run benchmark` and report the metric trade-off in
   your pull request. CI runs the tests and examples automatically
   (`.github/workflows/ci.yml`).
6. **Documentation**: when behavior changes, update the documentation core
   set in the same change (list in [docs/MAINTENANCE.md](docs/MAINTENANCE.md)).
   Documentation is bilingual: the English file is canonical and each
   `*.zh-TW.md` file is its Traditional Chinese counterpart — keep both in
   sync.
7. **Licensing**: by contributing you agree to license your contribution
   under Apache-2.0. Add a DCO `Signed-off-by` line to commits; there is no
   CLA.
8. **Code of conduct**: see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
