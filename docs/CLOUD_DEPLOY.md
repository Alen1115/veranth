# Run the VERANTH bot in the cloud (24/7, no terminal to keep open)

> Written by Muse (Built with Muse).

> [Documentation index](INDEX.md) · [README](../README.md) · [Bot setup guide](../bot/SETUP.md) · [繁體中文](CLOUD_DEPLOY.zh-TW.md)
> Status: open source (Apache-2.0). Shadow mode by default: suggestions only, no enforcement.
> Prices and free-tier allowances are approximate figures gathered in 2026-12; **each platform's official site governs**, and they can change at any time.

## The short version

- **For a real community: put the bot in the cloud.** It runs 24/7 by itself;
  you do not need to keep your computer or a terminal open.
- **For your own testing: a local terminal is enough** (Step 7 of
  [bot/SETUP.md](../bot/SETUP.md), or double-click `launch.html`). It is free
  and instant, and the bot going offline when you close the window does not
  matter.
- Wherever it runs, the bot is the same: **it only posts suggestion cards —
  no kicks, no bans, no role changes** (shadow only, unchanged). The final
  decision always belongs to the admin.

## Three things to understand first (read before choosing a platform)

1. **This bot is a background worker, not a website.** It has no web pages
   and opens no port; it just stays connected to Discord waiting for joins.
   So on a cloud platform, choose **Background Worker**, not Web Service.
   The usual consequence of choosing wrong: a free web tier sleeps when
   nobody visits the page, the bot sleeps with it, and it is absent when a
   raid arrives.
2. **Only one copy of the bot may run.** Local plus cloud at the same time
   means every suggestion card appears twice. After moving to the cloud,
   stop the local terminal copy (Ctrl+C).
3. **The token goes in environment variables, never in code.** Every cloud
   platform has a settings page for environment variables; put the token
   there. Do not upload `bot/.env` to the cloud or to GitHub, and never
   write the token into any file and upload that. The program is already
   wired for this: environment variables win when present, and `bot/.env` is
   only read for local testing. Never share the token with anyone, and never
   let it enter the code or the repository. ⚠️ If it ever leaks, anyone
   holding it can impersonate your bot until you click **Reset Token** in
   the Developer Portal (old token dies immediately), then update the
   environment variable here and redeploy.

## Choosing a platform

| Platform | Who it suits | Approximate cost | Watch out for |
|---|---|---|---|
| **Railway** | People who want the least hassle (recommended for beginners) | About US$5/month and up after trial credit runs out, pay as you go | No long-term free tier; set a billing alert cap |
| **Render** | People already using Render | Background Worker is a paid plan, about US$7/month and up | **The free tier is web services only, which sleep — it cannot run this bot** |
| **Fly.io** | People willing to type a few commands who want it cheap | Small machine about US$2–5/month, pay as you go | Requires installing the flyctl tool and using the CLI; usually requires a card |
| **Oracle free VM** | People who want it completely free and will put up with hassle | US$0 within the Always Free allowance | Registration requires card verification, free machines are often out of stock, and idle machines may be reclaimed |
| **Your own VPS** (e.g. Hetzner) | People who want maximum stability and self-management | About €4–5/month and up | System updates and security settings are all on you |

Honestly: **there is no perfect "free, effortless, and awake 24/7" option.**
The free route (Oracle) takes effort; the effortless route (Railway) costs a
little money. The bot itself is lightweight (zero dependencies, small memory
footprint), so the smallest machine size is enough — do not buy a big one.

## Shared preparation (every platform)

1. First complete Steps 1–5 of [bot/SETUP.md](../bot/SETUP.md): create the
   bot account, get the token, turn on SERVER MEMBERS INTENT, turn
   **Public Bot** off (so only you can add the bot to a server), invite
   the bot to your server (granting only View Channels + Send Messages +
   Embed Links), and get the admin channel ID and server ID. The cloud version skips Step 6's
   `.env` file and uses environment variables instead.
2. Have the three required environment variables ready (plus the
   optional language variable; you will enter them on the platform's
   settings page):

   | Name | What to enter |
   |---|---|
   | `DISCORD_BOT_TOKEN` | The token from Step 2 (the whole string, no extra spaces) |
   | `VERANTH_ADMIN_CHANNEL_ID` | The admin channel ID (a string of 17–20 digits) |
   | `VERANTH_GUILD_ID` | The server ID (**required**; the bot is bound to this one server and ignores joins from any other) |
   | `VERANTH_LOCALE` | Optional language: unset or `en` = English (default, success line `✅ VERANTH bot online`); `zh-TW` = Traditional Chinese |

   > ⚠️ **Warning:** `VERANTH_ADMIN_CHANNEL_ID` must point to a private
   > channel meant only for moderators/reviewers, **in the bound
   > server** (`VERANTH_GUILD_ID`). Honestly, the program only proves
   > `@everyone` is explicitly denied View Channel (and logs the roles
   > allowed to view); it cannot prove only moderators can see it —
   > who holds an allowed role is the admin's responsibility to check.
   > Suggestion cards contain member names, scores, and reasons — never
   > use a public channel such as `#general`. The bot checks at startup,
   > periodically, and before posting every card that `@everyone` is
   > explicitly denied View Channel there, and logs the server name,
   > channel name, and roles allowed to view it. If the channel is
   > public, in another server, or its permissions cannot be verified,
   > it refuses to post cards and logs a warning instead.

3. The start command is always the same single line, with nothing to install
   first (zero dependencies):

   ```text
   node bot/index.js
   ```

   Node.js **22 or newer** is required (the bot uses the built-in WebSocket
   to connect to Discord).
4. Getting the code into the cloud: platforms usually deploy automatically
   from your GitHub repository, or you upload with the platform's CLI tool.
   **Before uploading, confirm `bot/.env` is not included** (the project's
   `.gitignore` already excludes it; do not manually add `.env` back).
   Connecting a platform to GitHub shows GitHub's normal authorization
   page listing what access you grant — that page is expected, not a
   security warning; grant only the repository holding VERANTH, and
   stop if a page asks for your GitHub password anywhere other than
   github.com itself.

Example config files are included in the project root and read automatically
by the platforms: `Dockerfile` (Fly.io / any Docker platform), `Procfile`
(Railway and similar), `render.yaml` (Render), and `fly.toml` (Fly.io —
remember to change the app name).

**Docker state files:** the image runs as the unprivileged `node`
user. The bot directory and `/app/data` are writable by that user
(code files are not), so state files can be written — but a
container filesystem is ephemeral: point state variables at
`/app/data` (for example
`VERANTH_GUILD_STORE_FILE=/app/data/veranth-guilds.json`, likewise
baseline/feedback/activity/memory/Pass-registry files) and mount a
persistent volume at `/app/data`, or the state is lost on every
redeploy/restart. Without any state variables set, the bot keeps
everything in RAM and forgets it on restart, as documented.

## Option A: Railway (least hassle, recommended for beginners)

1. Register at railway.app and add a payment method (charging starts only
   after trial credit runs out; remember to set a usage alert).
2. New Project → Deploy from GitHub repo, and choose the repository holding
   VERANTH. If Railway detects the `Dockerfile` in the root it builds with
   that first (the start command is still `node bot/index.js`); only without
   a Dockerfile does it read the `Procfile` worker. Do not give it a public
   domain / Public Networking (no port and no domain are needed) — it is
   just a background worker.
3. Open the service's **Variables** page and enter the three environment
   variables above, one by one. Note: Railway may start the first
   deployment as soon as the repository is connected, before you have
   entered any Variables — that first attempt failing (missing
   environment variables) is expected, not a broken setup. Fill in the
   Variables first, then deploy.
4. Click Deploy (or Redeploy, if the first attempt already failed), wait
   for it to finish, and check **Logs** for
   `✅ VERANTH bot online` — that means success.
5. Afterwards, pushing code changes to GitHub redeploys automatically. To
   stop it, use Pause/Remove on the service page.

Note: Railway is pay-as-you-go, and a bot running 24/7 bills continuously;
the smallest size comes to a few US dollars a month. Set a Billing alert
first so it does not surprise you.

## Option B: Render (requires the paid Background Worker)

1. Register at render.com. ⚠️ Do not choose Web Service (the free web tier
   sleeps when idle and requires an open port, so the bot would sleep with
   it); `render.yaml` already specifies a Background Worker.
2. Connect the GitHub repository via **New → Blueprint** so Render reads
   `render.yaml` in the project root (a manual New → Background Worker does
   not read it, and you would have to fill in the start command and
   environment variables item by item yourself). Choose the smallest paid
   plan (starter).
3. When the Blueprint is created, it asks for the three required
   environment variables marked `sync: false` in `render.yaml`: the token,
   the admin channel ID, and `VERANTH_GUILD_ID` (the server ID the bot is
   bound to; the token goes only here, never into the repository). All
   three are required — without the server ID the bot will not start.
4. Wait for deployment to finish and check Logs for `✅ VERANTH bot online`.
5. Afterwards, pushing code to GitHub redeploys automatically.

## Option C: Fly.io (cheap, command-line based)

1. Register at fly.io, add a card, install the `flyctl` CLI tool following
   the official site, and sign in (`fly auth login`).
2. In the project folder, change the app name in `fly.toml` to your own
   (globally unique; lowercase letters, digits, and hyphens only, e.g.
   `veranth-bot-mygroup`); region `nrt` (Tokyo) is close to Taiwan. Then
   create the app first — storing secrets before the app exists will fail —
   with `fly apps create your-chosen-name` (the name must match `fly.toml`).
   In other words, `fly apps create` must run before `fly secrets set`.
3. ⚠️ **Before running the next command**: the line you are about to type
   contains the token itself, and your shell will keep it in its command
   history (and it may appear in terminal scrollback / screenshots).
   Clear that history entry afterwards, never screenshot or send the
   line to anyone, and if it leaks, reset the token immediately.
   Store the token in Fly's secret store (it never enters the code). Run
   this in the project folder with your own values substituted (all three
   variables on one line, so it restarts only once):

   ```text
   fly secrets set DISCORD_BOT_TOKEN="your-token" VERANTH_ADMIN_CHANNEL_ID="your-channel-ID" VERANTH_GUILD_ID="your-server-ID"
   ```

   ⚠️ This line contains the token: never screenshot it or send it to
   anyone, and note that it stays in your terminal's shell history. Clear
   that history afterwards (for example, `Clear-History` plus deleting the
   history file in PowerShell, or `history -c` in bash). Resetting the
   token afterwards only helps if you then update the secret through a
   method that does not put the new token in shell history again;
   re-running the same command with the new token repeats the exposure.
4. Deploy: `fly deploy` (it reads the `Dockerfile`). When it finishes, check
   `fly logs` for `✅ VERANTH bot online` — that means success.
5. Confirm only one instance runs: `fly scale count 1`. To stop: first
   `fly scale count 0`, or delete everything with
   `fly apps destroy your-chosen-name`.

Note: `fly.toml` deliberately has no website (`http_service`) configuration,
because the bot is not a website and needs no port.

## Option D: Oracle free VM or your own VPS (cheapest / most stable, self-managed)

This route rents (or claims for free) a small Linux machine and runs the bot
there as a system service: it starts on boot and restarts automatically if
it crashes. The steps are identical for Oracle Always Free and a regular
VPS; only how you get the machine differs. Oracle registration requires a
card and free ARM machines are often out of stock — once you get one, log in
occasionally (an idle free machine may be reclaimed). A VPS is simply paying
monthly for stability.

1. Provision a small Ubuntu machine and log in over SSH (the platform gives
   you the IP and login method).
2. Install Node.js 22 or newer (following nodejs.org's Linux instructions)
   and confirm `node --version` shows v22 or newer. Example for
   Ubuntu/Debian, one line (NodeSource's official Node 22 repository):

   ```text
   sudo apt-get install -y curl && curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs
   ```
3. Put the project on the machine (`git clone` your repository, or upload
   the folder with scp). **Do not upload your local `bot/.env` with it.**
4. Write the token into a file only you can read (outside the project
   folder). Create the empty file with mode 600 first, then edit it, so the
   token is never briefly readable by everyone:

   ```text
   sudo install -m 600 /dev/null /etc/veranth.env
   sudo nano /etc/veranth.env
   ```

   Three lines of content (with your own values substituted):

   ```text
   DISCORD_BOT_TOKEN=your-token
   VERANTH_ADMIN_CHANNEL_ID=your-channel-ID
   VERANTH_GUILD_ID=your-server-ID
   ```

   After saving, confirm the permissions once more:
   `sudo chmod 600 /etc/veranth.env` (saving in nano does not loosen
   permissions, but checking is harmless).
5. Create a system service so it runs on boot and restarts on failure:

   ```text
   sudo nano /etc/systemd/system/veranth-bot.service
   ```

   Content (replace `User` and the path with your account and project
   location):

   ```ini
   [Unit]
   Description=VERANTH Discord bot (shadow only)
   After=network-online.target
   Wants=network-online.target
   StartLimitIntervalSec=300
   StartLimitBurst=5

   [Service]
   User=ubuntu
   WorkingDirectory=/home/ubuntu/veranth
   EnvironmentFile=/etc/veranth.env
   ExecStart=/usr/bin/node bot/index.js
   Restart=on-failure
   RestartSec=10

   [Install]
   WantedBy=multi-user.target
   ```

   (Use the node path reported by `which node` for `ExecStart`. The
   `StartLimit*` settings prevent a wrong token from restarting every 10
   seconds and hammering Discord: after 5 failures within 5 minutes it
   stops; once you fix the configuration, run
   `sudo systemctl reset-failed veranth-bot` and start it again.)
6. Start it and enable it on boot:

   ```text
   sudo systemctl daemon-reload
   sudo systemctl enable --now veranth-bot
   journalctl -u veranth-bot -f
   ```

   The last line follows the live log; seeing `✅ VERANTH bot online` means
   success, and Ctrl+C leaves the log view (the bot keeps running). Common
   commands afterwards: `sudo systemctl restart veranth-bot` (restart) and
   `sudo systemctl stop veranth-bot` (stop).
7. Running your own machine means maintaining it yourself: update the system
   regularly (`sudo apt update && sudo apt upgrade`), allow SSH key login
   only, and never send `/etc/veranth.env` to anyone.

## Post-launch checks (same on every platform)

1. Check the platform Logs for `✅ VERANTH bot online`.
2. **Stop the local terminal copy of the bot** (if it is still running) to
   avoid duplicate suggestion cards.
3. Join the server with an alt account, or ask a friend to join, and check
   that a suggestion card appears in the admin channel.
4. The bot shows a green dot (online) in Discord. During cloud machine
   restarts or platform maintenance it goes offline briefly and reconnects
   with backoff by itself; you do not need to do anything.

## Common problems

- **Suggestion cards appear twice**: the bot is running in two places. Check
  whether the local terminal is still open and whether the platform is
  running two instances (on Fly.io, run `fly scale count 1`); keep only one.
- **The bot keeps sleeping / does not respond**: it was most likely deployed
  as a free-tier Web Service, which sleeps when idle. Switch to a Background
  Worker, or move to Railway / a VM.
- **Token error / fails to come online**: the token in the environment
  variables was pasted wrong, has extra spaces, or has been reset. Copy it
  again from the Developer Portal, update the platform's environment
  variables, and redeploy.
- **SERVER MEMBERS INTENT is not enabled**: turn the switch on following
  Step 3 of [bot/SETUP.md](../bot/SETUP.md), then redeploy / restart.
- **The free allowance ran out and the bot stopped**: every free tier has
  quotas or sleep rules; check the platform's usage page for what remains.
  For stable 24/7 running, upgrade to the smallest paid plan.
- **How to update the code**: push the new version to GitHub (Railway /
  Render redeploy automatically), re-run `fly deploy` on Fly.io, or on a VM
  run `git pull` followed by `sudo systemctl restart veranth-bot`.
- **The token may have leaked**: immediately click Reset Token in the
  Developer Portal, update the platform's environment variables with the new
  token, and redeploy. The old token stops working immediately.
- **Stopping completely**: Pause or delete the service on the platform, or
  run `sudo systemctl disable --now veranth-bot` on a VM. Stopping the bot
  only stops the suggestion cards; it does not affect your server or its
  members.
- **Logs warn that cards are paused (channel public or unverified)**: the
  bot could not confirm `@everyone` is explicitly denied View Channel in
  the admin channel, the channel is not in the bound server
  (`VERANTH_GUILD_ID`), or the permission lookup failed, so it refuses to
  post rather than risk a public card. Fix the channel permissions; it
  re-checks fresh before the next card (within seconds), no redeploy needed.
- **Online but posting cards fails with 403**: the bot lacks a permission in
  the admin channel; private channels most often miss Embed Links. Recheck
  all three permissions in Step 4 of [bot/SETUP.md](../bot/SETUP.md) and the
  channel's own permission overwrites; 404 means the channel ID is wrong.
- **Logs never show `✅ VERANTH bot online`**: check in order — is the start
  command `node bot/index.js`, is Node 22 or newer, are all three
  environment variables filled in (extra spaces in the token are the most
  common cause), and is SERVER MEMBERS INTENT on? After changing environment
  variables you must redeploy / restart for them to take effect.

## Safety rules (cloud edition)

- The token lives only in the platform's environment variables / secret
  store, or in the VM's `/etc/veranth.env` (mode 600). It never enters the
  code or GitHub, is never screenshotted, and is never shared with anyone.
- Turn on two-factor authentication (2FA) for your cloud platform account;
  anyone who can sign in to the platform can effectively get the token.
- Keep bot permissions minimal: View Channels + Send Messages + Embed Links
  + SERVER MEMBERS INTENT. No message-content intent, and no kick, ban, or
  administrator permissions.
- By default the join cohort lives only in RAM (join records from roughly
  the last 2 hours) and is cleared on restart — but suggestion cards
  stay in the Discord admin channel and platform logs keep what was
  printed, until you delete them; no private messages, IP
  addresses, or identity documents are collected. The optional memory
  file (`VERANTH_MEMORY_FILE`, off by default) stores minimal join traits
  for 7 days, and the optional baseline/feedback/activity/Pass stores
  likewise persist only if you set their file variables — but most
  cloud filesystems are wiped on redeploy/restart, so file-backed
  stores may not survive here without a persistent disk; without their
  files, baseline/activity are RAM-only and feedback/Pass are off.
  See [bot/SETUP.md](../bot/SETUP.md) Step 6.
- Install it only on servers you have the authority to manage, and announce
  to members beforehand that this is a suggestions-only test they can leave
  at any time.
