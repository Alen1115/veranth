# VERANTH Quickstart (10 minutes)

> Written by Muse (Built with Muse).
> Status: open source (Apache-2.0, v0.10.1), synthetic practice data.
> Default is shadow mode: recommend only, enforce nothing.

This file is only a signpost so old links keep working. The canonical
English quickstart is **[docs/QUICKSTART.md](docs/QUICKSTART.md)** —
read that one; it is the version kept in sync. Traditional Chinese:
[docs/QUICKSTART.zh-TW.md](docs/QUICKSTART.zh-TW.md).
Overview: [README.md](README.md).

The three ways in, in one line each (details in the canonical page):

- **No install**: get the code with
  `git clone https://github.com/Alen1115/veranth.git`, then open
  `home.html` / `simulation/index.html` offline (demo pages open in
  English by default with a language switch; responsive layout is
  implemented but not yet tested on a real phone/screen reader).
- **SDK in your own project** (Node.js 20+): `npm install veranth`,
  then `import { createVeranthClient } from "veranth";` (honestly, the
  npm package is the SDK only — no bot, examples, or demo pages; for
  those download the whole repository. Reason lines are English by
  default: `createVeranthClient({ locale: 'en' })`, or
  `locale: 'zh-TW'` for Traditional Chinese.)
- **Discord bot in the cloud 24/7**: follow
  [bot/SETUP.md](bot/SETUP.md) steps 1-5, then set the three required
  environment variables `DISCORD_BOT_TOKEN`,
  `VERANTH_ADMIN_CHANNEL_ID`, and `VERANTH_GUILD_ID` on your cloud
  platform (see [docs/CLOUD_DEPLOY.md](docs/CLOUD_DEPLOY.md)).

Verify a clone with `npm test` (592 tests, 592/592 passing).
