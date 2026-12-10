#!/bin/sh
# The nightly backup (doc 15 R6.12/R6.13): Neon's free plan keeps only 6 hours of history, so a dump of the whole
# database goes to ./backups on the server every 24 hours, kept BACKUP_KEEP_DAYS days (14 unless set). It connects as
# the owner (BACKUP_DATABASE_URL, in backup.env only): as lcapix_app, row-level security would leave rows out.
# Prove a dump with scripts/ops/restore-drill.mjs, restored into a local Postgres (V2_OPERATIONS.md section 2).
set -eu
# Each dump holds every company's records: readable by its owner only (root on the server; copy it with sudo).
umask 077
: "${BACKUP_DATABASE_URL:?set BACKUP_DATABASE_URL in backup.env}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
while true; do
  f="/backups/lcapix-$(date -u +%Y%m%dT%H%M%SZ).dump"
  if pg_dump -Fc -d "$BACKUP_DATABASE_URL" -f "$f.part"; then
    mv "$f.part" "$f"
    date -u +%Y-%m-%dT%H:%M:%SZ > /backups/last-ok
    echo "backup: $(basename "$f") $(wc -c < "$f") bytes"
  else
    rm -f "$f.part"
    echo "backup: FAILED (the last good one is named in last-ok)" >&2
  fi
  find /backups -name 'lcapix-*.dump' -mtime +"$KEEP" -delete
  sleep 86400
done
