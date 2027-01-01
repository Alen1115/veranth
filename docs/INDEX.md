# VERANTH Documentation Index

> [README (English)](../README.md) · [README.zh-TW.md (Traditional Chinese)](../README.zh-TW.md) · [This page in Traditional Chinese](INDEX.zh-TW.md)
> Status: open source (Apache-2.0, see ../LICENSE). English is the primary version; Traditional Chinese versions are kept alongside as `.zh-TW.md`.
> Attribution: VERANTH was written by Muse (Built with Muse).

## Start here (30 seconds)

- **Just want to understand what it does**: the 30-second example at the top of [../README.md](../README.md)
- **Want to try it yourself**: Route A (no install) or Route B (run the examples; seeing the "✅ done" line means success — English by default, `VERANTH_LOCALE=zh-TW` for Traditional Chinese) in [QUICKSTART.md](QUICKSTART.md)
- **Want to install the Discord bot for testing**: [../bot/SETUP.md](../bot/SETUP.md) (plain-language steps; self-hosted, recommends only, never kicks)
- **Want the official hosted bot**: [add it to your server](https://discord.com/oauth2/authorize?client_id=1586463576959221974&permissions=19456&scope=bot%20applications.commands), then [OFFICIAL_BOT.md](OFFICIAL_BOT.md) for the 3 setup steps; [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md) alongside it
- **Worried about false bans, privacy, or appeals**: [FAQ.md](FAQ.md) (plain-language Q&A), then the opening of [PRIVACY_SECURITY.md](PRIVACY_SECURITY.md)
- **Want the latest updates or to ask questions**: [Join the VERANTH Discord community](https://discord.gg/54aWSUnhWD) — community server invite, not an official-bot invite (not the official-bot invite)

## By role

### Community admins / trial users
1. [../simulation/README.md](../simulation/README.md) — play with the simulator first (offline, practice data)
2. [../bot/SETUP.md](../bot/SETUP.md) — plain-language steps for self-hosting the Discord bot
3. [CHALLENGE_MENU.md](CHALLENGE_MENU.md) — what a "challenge" actually does: the soft-action menu
4. [../bot/README.md](../bot/README.md) — the Discord bot (self-hosted, recommends only, enforces nothing)
5. [CLOUD_DEPLOY.md](CLOUD_DEPLOY.md) — run the bot in the cloud 24/7 (recommended for real use; a local terminal is for testing only)
6. [VERANTH_PASS.md](VERANTH_PASS.md) — VERANTH Pass: Simple Pass in one command, plus the portable signed pass in five steps
7. [OFFICIAL_BOT.md](OFFICIAL_BOT.md) — official hosted bot: invite link, 3 setup steps, permissions (Simple Pass: pick a bot and a permission pack)
8. [PRIVACY.md](PRIVACY.md) / [TERMS.md](TERMS.md) — official bot privacy policy and terms
9. [FAQ.md](FAQ.md) — plain-language Q&A admins ask most: false bans, privacy, appeals

### Developers
1. [QUICKSTART.md](QUICKSTART.md) — up and running in 10 minutes (with Windows commands and expected output); the root [../QUICKSTART.en.md](../QUICKSTART.en.md) is only a signpost pointing here, so the two cannot drift apart
2. [../examples/README.md](../examples/README.md) — expected output and signal sources for the five examples
3. [DEVELOPER.md](DEVELOPER.md) — integration guide: signals, batches, events, agent credentials
4. [API.md](API.md) — API reference
5. [PRIVACY_SECURITY.md](PRIVACY_SECURITY.md) — privacy and security floor
6. [../ARCHITECTURE.md](../ARCHITECTURE.md) — architecture plan
7. [PASS_SPEC.md](PASS_SPEC.md) — Community Agent Pass open specification: tiers, packs, presets, challenge-response, conformance tests

### Evaluating credibility / making a decision
- [FAQ.md](FAQ.md) — plain-language Q&A: false bans, privacy, appeals, single-account limits, burst summary card
- [PRIVACY.md](PRIVACY.md) / [TERMS.md](TERMS.md) — official bot privacy/terms; compare with the self-hosted data flow before trusting either
- [../BENCHMARK.md](../BENCHMARK.md) — synthetic benchmark, base-rate conversion (read first), slices, ablation

### Maintenance and community
- [VERANTH Discord community](https://discord.gg/54aWSUnhWD) — latest updates, questions, and discussion (community server invite, not an official-bot invite)
- [MAINTENANCE.md](MAINTENANCE.md) — version policy, maintenance cadence, end-of-maintenance policy, core documentation set
- [../SECURITY.md](../SECURITY.md) — security reporting policy
- [../CONTRIBUTING.md](../CONTRIBUTING.md) — contributing guide
- [../CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md) — code of conduct
- [../LICENSE](../LICENSE) / [../NOTICE](../NOTICE) — Apache-2.0 license and attribution (Muse)
- [../CHANGELOG.md](../CHANGELOG.md) — release history

## Honest limits at a glance (check any public claim against these)

1. **Synthetic is not real**: synthetic metrics do not represent real-world accuracy; any citation must include the problem-account rate.
2. **The 1% conversion**: synthetic precision of 96.6% (problem accounts at 52% of labeled accounts) becomes about 21.0% at a realistic 1% rate;
   about 19 of every 1000 normal newcomers get a soft challenge. See "Base rates first" in `../BENCHMARK.md`.
3. **Known-rules floor**: diluting the five coordination signals to about 0.38 or below still passes, and at about 0.45 cells of ≤3 still pass while cells of ≥4 are challenged (old, verified, diverse accounts; other combinations differ);
   effectiveness drops after publication, and marketing must not claim more than this. See [../BENCHMARK.md](../BENCHMARK.md).
4. **Shadow only**: recommends only, enforces nothing, never auto-blocks; the admin is always the final decision-maker,
   and anyone flagged must have an appeal path. A challenge is a soft action; see [CHALLENGE_MENU.md](CHALLENGE_MENU.md).
5. **Batch pitch vs. real bot**: "14 accounts → 1 unit" is the SDK/dashboard batch view; the real bot posts one card
   per join, with a burst summary added only from the 12th join within 60 seconds.
6. **Aged farms / join-only cap**: 400+ day aged-account farms may all be allowed (12/12 in the bot join benchmark);
   join-time evidence alone caps at review and never recommends block.
7. **Pass not yet real-tested**: the VERANTH Pass join flow is not yet validated end to end on real Discord
   (unit + mock tests only) — own private server first.
8. **npm = SDK only**: the npm package contains no bot, examples, or demo pages; download the whole repository for those.
9. **Phone/screen reader untested**: responsive layout is implemented, but real-phone and screen-reader testing
   has not been done.
10. **Channel privacy**: the program only proves `@everyone` is denied View Channel (and logs allowed roles);
    it cannot prove only moderators can see the channel — allowed-role holders are the admin's responsibility.
11. **Language**: English by default for SDK reason lines (`locale: 'en'`), the standalone
    `formatPassAdminCard` / `formatPassMemberLabel` helpers, examples/mock/bot
    (`VERANTH_LOCALE=en`), and demo pages (open in English with a switch); Traditional Chinese
    via `locale: 'zh-TW'` / `VERANTH_LOCALE=zh-TW` / the demo switch.
12. **Official bot live, free host**: the hosted official bot is **live and free** on
    Bot-Hosting.net's free plan (invite and setup in [OFFICIAL_BOT.md](OFFICIAL_BOT.md);
    [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md) govern it). Free hosting may interrupt
    service. Simple Pass is server-local; the portable signed Pass remains self-hosted.

## Documentation maintenance rules (avoid bilingual and volume blow-up)

- **Core set** (sync on every release): README.md + README.zh-TW.md, docs/QUICKSTART.md + docs/QUICKSTART.zh-TW.md,
  BENCHMARK.md + BENCHMARK.zh-TW.md, docs/DEVELOPER.md + docs/DEVELOPER.zh-TW.md, docs/API.md + docs/API.zh-TW.md.
  Other documents carry a date; when outdated, mark them "may be outdated" instead of pretending otherwise.
- Documentation is bilingual: English is the primary version and Traditional Chinese versions are kept alongside as `.zh-TW.md`; keep both in sync when editing.
- Before adding a new document, ask: can this merge into an existing one? If yes, do not create a new file. See [MAINTENANCE.md](MAINTENANCE.md).
