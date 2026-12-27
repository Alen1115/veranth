# VERANTH Discord bot — cloud worker image (see docs/CLOUD_DEPLOY.md).
# Zero dependencies: nothing to install, no build step.
# The bot is a background worker: it opens no port and serves no website.
# Secrets come from environment variables at runtime, never from the image:
#   DISCORD_BOT_TOKEN, VERANTH_ADMIN_CHANNEL_ID, VERANTH_GUILD_ID
#   (all three are required; the bot refuses to start if any is missing)
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

# Only what the bot needs: the engine (src/) and the bot itself (bot/).
# .dockerignore keeps bot/.env and everything else out of the image.
COPY package.json ./
COPY src/ ./src/
COPY bot/ ./bot/

# Run as the unprivileged built-in user, not root.
USER node

CMD ["node", "bot/index.js"]
