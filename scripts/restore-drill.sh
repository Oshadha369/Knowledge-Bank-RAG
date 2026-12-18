#!/bin/sh
# Proves backup and restore work, against the local stack (BE-10). Needs `docker compose up -d db`
# and the migrations applied. It runs the real backup-db.sh and restore-db.sh inside the database
# container, restores into a throw-away database, checks that every table has the same number of
# rows, and that the application's role (not the owner) can use the restored tables.
#
#   scripts/restore-drill.sh
#
# For production, run the two scripts with real settings on a schedule and a copy of the data
# (runbook section 4); this drill only proves the scripts and the procedure.
set -eu

cd "$(dirname "$0")/.."
# Git Bash on Windows rewrites paths like /tmp when it starts a program; these are for the container.
export MSYS_NO_PATHCONV=1
db="docker compose exec -T db"
inside="-e PGHOST=127.0.0.1 -e PGUSER=postgres -e PGPASSWORD=local-only"
work="restore_drill_$$"

cleanup() {
  $db psql -U postgres -d postgres -qc "drop database if exists $work" > /dev/null 2>&1 || true
  $db rm -rf /tmp/drill > /dev/null 2>&1 || true
}
trap cleanup EXIT

# The scripts are run from their files, so what is tested is what production uses.
file=$($db sh -c "mkdir -p /tmp/drill" && docker compose exec -T $inside -e PGDATABASE=knowledge_bank \
  db sh -s /tmp/drill < scripts/backup-db.sh | tail -1)
[ -n "$file" ] || { echo "the backup produced no file" >&2; exit 1; }
$db psql -U postgres -d postgres -qc "create database $work"
docker compose exec -T $inside -e PGDATABASE="$work" db sh -s "$file" < scripts/restore-db.sh

tables=$($db psql -U postgres -d knowledge_bank -tAc \
  "select tablename from pg_tables where schemaname = 'public' order by 1")
[ -n "$tables" ] || { echo "the live database has no tables: run the migrations first" >&2; exit 2; }
failed=0
for table in $tables; do
  live=$($db psql -U postgres -d knowledge_bank -tAc "select count(*) from \"$table\"")
  copy=$($db psql -U postgres -d "$work" -tAc "select count(*) from \"$table\"")
  if [ "$live" = "$copy" ]; then status=ok; else status=DIFFERENT; failed=1; fi
  echo "$table: live=$live restored=$copy $status"
  # The application's role must be able to read it too (it sees no rows without a person, which
  # is the point: it is held back by row-level security, not by missing rights).
  $db sh -c "PGPASSWORD=local-only-app psql -h 127.0.0.1 -U kb_app -d $work -tAc 'select count(*) from \"$table\"'" > /dev/null \
    || { echo "$table: the application role cannot read the restored table" >&2; failed=1; }
done
[ "$failed" = 0 ] && echo "restore drill passed" || { echo "restore drill FAILED" >&2; exit 1; }
