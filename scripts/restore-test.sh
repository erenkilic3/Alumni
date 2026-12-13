#!/usr/bin/env bash
# Restore test: proves a backup can actually be brought back.
#
# Runs on the Droplet, in the app directory, after the nightly dump (backup.yml):
#   NAME=alumni-<date>.sql.gz bash scripts/restore-test.sh
#
#   1. restores backups/$NAME into a throwaway PostgreSQL container (no ports, own network)
#   2. checks every production table came back, with row counts close to production's
#   3. starts the current API image against the restored copy (test mode: no schedules,
#      no email) and asks it for real data: health, directory, jobs
#
# Production is only read (table list and counts). Everything it starts is removed at the end.
set -euo pipefail
# This script arrives on stdin (ssh … bash -s): any command that reads stdin, such as
# docker compose exec, gets </dev/null, or it would swallow the rest of the script.

NAME="${NAME:?NAME of the backup file}"
FILE="backups/$NAME"
NET=alumni-restore-test
DB=alumni_restore_db
API=alumni_restore_api

[ -f "$FILE" ] || { echo "::error::Backup $FILE not found in $(pwd)"; ls -la backups 2>&1 | tail -5; exit 1; }

avail_mb=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 99999)
if [ "$avail_mb" -lt 400 ]; then
  echo "::warning::Restore test skipped: only ${avail_mb} MB memory free on the Droplet."
  exit 0
fi

cleanup() {
  docker rm -f "$API" "$DB" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup
docker network create "$NET" >/dev/null

echo "== Restoring $NAME into a throwaway database"
docker run -d --name "$DB" --network "$NET" --memory 256m \
  -e POSTGRES_PASSWORD=restore -e POSTGRES_DB=restore postgres:16-alpine >/dev/null
for i in $(seq 1 60); do
  docker exec "$DB" pg_isready -U postgres -d restore >/dev/null 2>&1 && break
  sleep 1
done
# The image's init restarts the server once; wait until it really accepts queries.
for i in $(seq 1 30); do
  docker exec "$DB" psql -U postgres -d restore -Atc 'SELECT 1' >/dev/null 2>&1 && break
  sleep 1
done
start=$(date +%s)
gunzip -c "$FILE" | docker exec -i "$DB" psql -q -v ON_ERROR_STOP=1 -U postgres -d restore >/dev/null
echo "Restored in $(( $(date +%s) - start ))s"

echo "== Comparing tables with production"
TABLES_SQL="SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1"
prod_sql() { docker compose exec -T db sh -c "psql -U \"\${POSTGRES_USER:-postgres}\" -d \"\${POSTGRES_DB:-\${POSTGRES_USER:-postgres}}\" -Atc \"$1\"" </dev/null; }
rest_sql() { docker exec "$DB" psql -U postgres -d restore -Atc "$1"; }

fail=0
tables=$(prod_sql "$TABLES_SQL")
restored=$(rest_sql "$TABLES_SQL")
printf '%-28s %10s %10s\n' table production restored
for t in $tables; do
  if ! grep -qx "$t" <<<"$restored"; then
    echo "::error::Table $t is missing from the restored backup"; fail=1; continue
  fi
  p=$(prod_sql "SELECT count(*) FROM \\\"$t\\\"")
  r=$(rest_sql "SELECT count(*) FROM \"$t\"")
  printf '%-28s %10s %10s\n' "$t" "$p" "$r"
  # Rows written since the dump are fine; a big gap is not.
  diff=$(( p > r ? p - r : r - p ))
  allowed=$(( p / 20 > 5 ? p / 20 : 5 ))
  if [ "$diff" -gt "$allowed" ]; then
    echo "::error::Table $t: production has $p rows, the backup $r"; fail=1
  fi
done
users=$(rest_sql 'SELECT count(*) FROM users')
[ "$users" -gt 0 ] || { echo "::error::No members in the restored backup"; fail=1; }

echo "== Starting the app on the restored copy"
IMAGE=$(docker compose images -q server | head -1)
[ -n "$IMAGE" ] || { echo "::error::Could not find the API image"; exit 1; }
docker run -d --name "$API" --network "$NET" --memory 320m \
  -e NODE_ENV=test -e PORT=5001 -e SEED_DEMO_DATA=false -e MAIL_PROVIDER=none -e DIGEST_DISABLED=true \
  -e DATABASE_URL="postgres://postgres:restore@$DB:5432/restore" \
  -e DB_HOST="$DB" -e DB_PORT=5432 -e DB_USER=postgres -e DB_PASSWORD=restore -e DB_NAME=restore \
  "$IMAGE" node src/index.js >/dev/null
get() { docker exec "$API" wget -qO- "http://127.0.0.1:5001$1" 2>/dev/null || true; }
ok=0
for i in $(seq 1 40); do
  [[ "$(get /api/health)" == *'"postgresConnected":true'* ]] && { ok=1; break; }
  sleep 2
done
if [ "$ok" != 1 ]; then
  echo "::error::The app did not start on the restored database"
  docker logs --tail=60 "$API" || true
  exit 1
fi
for path in '/api/alumni?limit=1' '/api/jobs?limit=1' '/api/announcements?limit=1'; do
  if [[ "$(get "$path")" == *'"success":true'* ]]; then echo "✅ $path"; else echo "::error::$path did not answer on the restored copy"; fail=1; fi
done

if [ "$fail" = 0 ]; then
  echo "✅ Restore test passed: $NAME restores completely ($users members) and the app runs on it."
fi
exit "$fail"
