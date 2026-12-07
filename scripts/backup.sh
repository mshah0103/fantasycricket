#!/usr/bin/env bash
# Nightly Postgres backup (spec §14). Run from Unraid's User Scripts plugin, e.g. daily at 04:00.
#   BACKUP_DIR=/mnt/user/backups/fantasycricket /path/to/repo/scripts/backup.sh
# Restore: gunzip -c <file> | trap 'rm -f "$out.partial"' EXIT
docker compose exec -T postgres psql -U fantasy -d fantasy
set -euo pipefail
cd "$(dirname "$0")/.."
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP="${KEEP:-30}"
mkdir -p "$BACKUP_DIR"
out="$BACKUP_DIR/fantasy-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
trap 'rm -f "$out.partial"' EXIT
docker compose exec -T postgres pg_dump -U fantasy -d fantasy --clean --if-exists </dev/null | gzip > "$out.partial"
mv "$out.partial" "$out"
ls -1t "$BACKUP_DIR"/fantasy-*.sql.gz | tail -n +"$((KEEP + 1))" | xargs -r rm --
echo "backup written: $out"
