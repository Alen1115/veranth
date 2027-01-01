# VERANTH Discord bot — cloud worker image (see docs/CLOUD_DEPLOY.md).
# Zero dependencies: nothing to install, no build step.
# The bot is a background worker: it opens no port and serves no website.
# Secrets come from environment variables at runtime, never from the image:
#   DISCORD_BOT_TOKEN, VERANTH_ADMIN_CHANNEL_ID, VERANTH_GUILD_ID
#   (all three are required; the bot refuses to start if any is missing)
# Base image pinned by tag AND digest (written by Muse,
# 2027-01-01) so a rebuild gets exactly this image, bit for bit;
# bump tag and digest together, deliberately. Refresh the digest
# with `docker buildx imagetools inspect node:22.24.0-alpine3.24`.
FROM node:22.24.0-alpine3.24@sha256:c61d3350ca158f233d0089b94230c2225bbad04cf25d7c7b9f7dd1a113ff8a75

ENV NODE_ENV=production
WORKDIR /app

# Only what the bot needs: the engine (src/) and the bot itself (bot/).
# .dockerignore keeps bot/.env and state files out of the image.
COPY package.json ./
COPY src/ ./src/
COPY bot/ ./bot/

# State files (guild store, baseline/feedback/activity, Pass
# registry) resolve relative to the bot folder by default, and the
# bot runs as the unprivileged node user: make the bot DIRECTORY
# writable (code files stay root-owned) and provide /app/data as
# the explicit state directory. Point state variables at /app/data
# (for example VERANTH_GUILD_STORE_FILE=/app/data/veranth-guilds.json)
# and mount a persistent volume there, or state is lost on redeploy
# (see docs/CLOUD_DEPLOY.md). Written by Muse.
RUN mkdir -p /app/data && chown node:node /app/bot /app/data

# Run as the unprivileged built-in user, not root.
USER node

CMD ["node", "bot/index.js"]
