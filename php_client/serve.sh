#!/usr/bin/env bash
# Start the PHP dashboard with PHP's built-in server (run by pm2 as kanata-web).
# Reads only the keys it needs from the bot's .env; the file is not sourced
# because some values there are not shell-safe.
set -euo pipefail
cd "$(dirname "$0")"

ENV_FILE="../.env"
get() { grep -m1 "^$1=" "$ENV_FILE" | cut -d= -f2- || true; }

export KANATA_CORE_URL="${KANATA_CORE_URL:-$(get KANATA_CORE_URL)}"
export KANATA_CORE_CLIENT_ID="$(get KANATA_CORE_CLIENT_ID)"
export KANATA_CORE_CLIENT_SECRET="$(get KANATA_CORE_CLIENT_SECRET)"
export KANATA_BOT_WEBHOOK_URL="${KANATA_BOT_WEBHOOK_URL:-http://127.0.0.1:$(get BOT_WEBHOOK_PORT)}"
export KANATA_BOT_WEBHOOK_TOKEN="$(get BOT_WEBHOOK_TOKEN)"
export BOT_PHONE_NUMBER="$(get BOT_PHONE_NUMBER)"
export PHP_CLI_SERVER_WORKERS="${PHP_CLI_SERVER_WORKERS:-4}"

exec php -S "${WEB_HOST:-0.0.0.0}:${WEB_PORT:-8080}" -t . router.php
