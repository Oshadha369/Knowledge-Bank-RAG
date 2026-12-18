#!/bin/sh
# Writes a compressed backup of the application's data to a file (BE-10, docs/runbook.md section 4).
#
#   PGHOST=... PGPORT=5432 PGUSER=kb_backup PGDATABASE=postgres PGPASSWORD=... \
#     scripts/backup-db.sh /path/outside/the/repository
#
# The connection comes from the standard libpq variables (PGHOST, PGPORT, PGUSER, PGDATABASE and
# PGPASSWORD or PGPASSFILE), never from the command line, so the password is not visible to other
# users of the machine in the process list.
#
# The role must be able to read every row, ignoring row-level security (a superuser or a role with
# BYPASSRLS: runbook section 4). Even the table owner is not enough, because the tables force the
# policies. A role that cannot gets an error from pg_dump, and this script stops with no file kept.
# Only the `public` schema is saved: on Supabase the sign-in data in `auth` is Supabase's to back
# up. The file holds people's data in the clear: write it somewhere private and encrypt it before
# it leaves the machine.
set -eu

folder="${1:?usage: backup-db.sh <folder outside the repository>}"
: "${PGDATABASE:?set PGDATABASE (and PGHOST, PGUSER, PGPASSWORD)}"
umask 077
mkdir -p "$folder"

# Never write into a git work tree: a backup there could be committed and published by accident.
if (cd "$folder" && git rev-parse --is-inside-work-tree > /dev/null 2>&1); then
  echo "refusing: $folder is inside a git repository; choose a folder outside it" >&2
  exit 2
fi

final="$folder/knowledge-bank-$(date -u +%Y%m%dT%H%M%SZ).dump"
partial="$final.partial"
trap 'rm -f "$partial"' EXIT

pg_dump --format=custom --schema=public --no-owner --no-privileges --file="$partial"
# A backup that cannot be read back is not a backup: read its table of contents, and require the
# tables to be in it.
pg_restore --list "$partial" | grep -q "TABLE DATA public profiles" || {
  echo "the backup does not hold the profiles table: the role may not read every row" >&2
  exit 3
}
mv "$partial" "$final"
echo "$final"
