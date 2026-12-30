#!/bin/sh
# Nightly backup of the bot database, jadibot banners and the Kanata Core database, run by cron.
# Restore: stop kanata-bot, remove data/bot.db-wal and data/bot.db-shm, then
#   tar -xzf <file> -C /root/zapota/data
# Core: move the extracted core.sql out of data/, then load it: mariadb kanata_core < core.sql
set -eu
umask 077
data="$(cd "$(dirname "$0")/.." && pwd)/data"
dir="${1:-/root/backups/kanata}"
file="$dir/kanata-$(date +%Y%m%d-%H%M%S).tar.gz"
mkdir -p "$dir"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp" "$file.tmp"' EXIT
# SQLite's own backup is consistent while the bot is writing; a plain copy is not.
python3 - "$data/bot.db" "$tmp/bot.db" <<'PY'
import pathlib, sqlite3, sys
src = sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri() + "?mode=ro", uri=True)
dst = sqlite3.connect(sys.argv[2])
src.backup(dst)
result = dst.execute("PRAGMA integrity_check").fetchone()[0]
if result != "ok":
    sys.exit(f"backup rusak: {result}")
PY
[ ! -d "$data/jadibot-banner" ] || cp -R "$data/jadibot-banner" "$tmp/"
# A failed Core dump must not cost us the bot backup: finish it, then exit with an error.
core_failed=0
python3 - "$data/../core/.env" > "$tmp/core.sql" <<'PY' || { core_failed=1; rm -f "$tmp/core.sql"; }
import os, subprocess, sys, urllib.parse
line = next(l for l in open(sys.argv[1]) if l.startswith("DATABASE_URL="))
url = urllib.parse.urlsplit(line.split("=", 1)[1].strip().strip("\"'"))
sys.exit(subprocess.run(
    ["mariadb-dump", "--single-transaction", "--no-tablespaces", "-h", url.hostname,
     "-P", str(url.port or 3306), "-u", urllib.parse.unquote(url.username), url.path.lstrip("/")],
    env={**os.environ, "MYSQL_PWD": urllib.parse.unquote(url.password or "")},
).returncode)
PY
tar -czf "$file.tmp" -C "$tmp" .
mv "$file.tmp" "$file"
find "$dir" -name 'kanata-*.tar.gz' -mtime +14 -delete
echo "$file"
[ "$core_failed" = 0 ] || { echo "backup database Core gagal" >&2; exit 1; }
