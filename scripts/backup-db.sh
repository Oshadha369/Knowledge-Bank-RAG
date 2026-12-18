#!/bin/sh
# Writes a compressed backup of the whole database to a file (BE-10, docs/runbook.md section 4).
#
#   KB_BACKUP_DATABASE_URL=postgresql://... scripts/backup-db.sh [folder]
#
# The address must be a role that may read every row: the table owner of a Supabase project, or a
# superuser. The tables use row-level security, so a plain login would be refused by pg_dump with an
# error (it never writes a partial backup quietly). The address is read from the environment so it
# does not appear in the process list or in shell history. Backups hold people's data: keep them
# private, encrypted at rest, and delete old ones.
set -eu

: "${KB_BACKUP_DATABASE_URL:?set KB_BACKUP_DATABASE_URL to the owner's database address}"
folder="${1:-backups}"
umask 077
mkdir -p "$folder"
file="$folder/knowledge-bank-$(date -u +%Y%m%dT%H%M%SZ).dump"

# Custom format: compressed, and pg_restore can restore parts of it or into another name.
pg_dump --format=custom --no-owner --no-privileges --dbname="$KB_BACKUP_DATABASE_URL" --file="$file"
# A backup that cannot be read back is not a backup: list its contents as a first check.
pg_restore --list "$file" > /dev/null
echo "$file"
