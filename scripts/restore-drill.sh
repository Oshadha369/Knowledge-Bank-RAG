#!/bin/sh
# Proves a restore works, against the local stack (BE-10). Needs `docker compose up -d db` and the
# migrations applied (`docker compose up migrate`). It backs up the local database, restores it into
# a throw-away database next to it, compares the row count of every table, and removes the copy.
#
#   scripts/restore-drill.sh
#
# For production, run the same two scripts with real addresses on a schedule (runbook section 4).
set -eu

# Git Bash on Windows rewrites paths like /tmp when it starts a program; the paths here are for the container.
export MSYS_NO_PATHCONV=1

cd "$(dirname "$0")/.."
compose="docker compose exec -T db"
work="restore_drill_$$"
file="/tmp/drill-$$.dump"

cleanup() {
  $compose psql -U postgres -d postgres -qc "drop database if exists $work" > /dev/null 2>&1 || true
  $compose rm -f "$file" > /dev/null 2>&1 || true
}
trap cleanup EXIT

# The same two scripts production uses, run where the database is.
$compose sh -c "pg_dump --format=custom --no-owner --no-privileges -U postgres -d knowledge_bank -f $file && pg_restore --list $file > /dev/null"
$compose psql -U postgres -d postgres -qc "create database $work"
$compose psql -U postgres -d "$work" -qc "create extension if not exists vector"
$compose pg_restore --no-owner --no-privileges --exit-on-error -U postgres -d "$work" "$file"

tables=$($compose psql -U postgres -d knowledge_bank -tAc \
  "select tablename from pg_tables where schemaname = 'public' order by 1")
[ -n "$tables" ] || { echo "the live database has no tables: run the migrations first" >&2; exit 2; }
failed=0
for table in $tables; do
  live=$($compose psql -U postgres -d knowledge_bank -tAc "select count(*) from \"$table\"")
  copy=$($compose psql -U postgres -d "$work" -tAc "select count(*) from \"$table\"")
  if [ "$live" = "$copy" ]; then status=ok; else status=DIFFERENT; failed=1; fi
  echo "$table: live=$live restored=$copy $status"
done
[ "$failed" = 0 ] && echo "restore drill passed" || { echo "restore drill FAILED" >&2; exit 1; }
