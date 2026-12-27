#!/bin/sh
# VERANTH bot start template (macOS/Linux).
# Walks into the project folder (one level up from bot/) and starts
# the bot. Shadow only: suggestion cards, never moderation.
# Stop with Ctrl+C.
cd "$(dirname "$0")/.." || exit 1
exec node bot/index.js
