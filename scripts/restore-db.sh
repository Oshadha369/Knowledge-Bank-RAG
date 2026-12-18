#!/bin/sh
# Restores a backup made by backup-db.sh into an EMPTY database (BE-10, docs/runbook.md section 4).
#
#   KB_RESTORE_DATABASE_URL=postgresql://... scripts/restore-db.sh backups/knowledge-bank-*.dump
#
# It refuses a database that already has tables, so it can never overwrite live data by mistake.
# Make the empty database first (and enable the `vector` extension if the host needs it), restore,
# check the numbers (scripts/restore-drill.sh does this), and only then point the API at it.
# After a restore run the migrations (`alembic upgrade head`): they bring an older backup forward.
set -eu

: "${KB_RESTORE_DATABASE_URL:?set KB_RESTORE_DATABASE_URL to the empty database to restore into}"
dump="${1:?usage: restore-db.sh <backup file>}"
[ -f "$dump" ] || { echo "no such file: $dump" >&2; exit 2; }

existing=$(psql "$KB_RESTORE_DATABASE_URL" -tAc \
  "select count(*) from pg_tables where schemaname = 'public'")
if [ "$existing" != "0" ]; then
  echo "refusing: the target database already has $existing tables" >&2
  exit 3
fi

psql "$KB_RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -c "create extension if not exists vector" > /dev/null
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$KB_RESTORE_DATABASE_URL" "$dump"
echo "restored $dump"
