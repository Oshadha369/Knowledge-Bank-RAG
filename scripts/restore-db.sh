#!/bin/sh
# Restores a backup made by backup-db.sh into an EMPTY database (BE-10, docs/runbook.md section 4).
#
#   PGHOST=... PGUSER=... PGDATABASE=restored PGPASSWORD=... scripts/restore-db.sh <backup file>
#
# The connection comes from the standard libpq variables (see backup-db.sh). It refuses a database
# that already has tables, so it can never overwrite live data by mistake. Make the empty database
# first. The user must be allowed to create the `vector` extension and to grant rights.
#
# A backup keeps the data but not the rights of the application's role, so after restoring this
# script gives them back: the server signs in as `kb_app`, which must exist, must not be a
# superuser and must not bypass row-level security. Without that step the API would be refused on
# every table, and the tempting fix (signing in as the owner) would show everyone everything.
# Then run the migrations (`alembic upgrade head`) to bring an older backup forward.
set -eu

dump="${1:?usage: restore-db.sh <backup file>}"
: "${PGDATABASE:?set PGDATABASE (and PGHOST, PGUSER, PGPASSWORD)}"
role="${KB_APP_ROLE:-kb_app}"
case "$role" in
  *[!a-z0-9_]* | "") echo "KB_APP_ROLE must be plain lower-case letters, digits and _" >&2; exit 2 ;;
esac
[ -f "$dump" ] || { echo "no such file: $dump" >&2; exit 2; }

existing=$(psql -X -tAc "select count(*) from pg_tables where schemaname = 'public'")
if [ "$existing" != "0" ]; then
  echo "refusing: the target database already has $existing tables" >&2
  exit 3
fi

safe=$(psql -X -tAc "select count(*) from pg_roles where rolname = '$role' and not rolsuper and not rolbypassrls")
if [ "$safe" != "1" ]; then
  echo "refusing: the role '$role' must exist, and must be neither a superuser nor able to bypass row-level security" >&2
  exit 4
fi

psql -X -v ON_ERROR_STOP=1 -qc "create extension if not exists vector"
# The new database already has a `public` schema: leave the backup's own line for it out.
list=$(mktemp)
trap 'rm -f "$list"' EXIT
pg_restore --list -- "$dump" | grep -v ' SCHEMA - public ' > "$list"
pg_restore --no-owner --no-privileges --exit-on-error --use-list="$list" --dbname="$PGDATABASE" -- "$dump"
psql -X -v ON_ERROR_STOP=1 -q <<SQL
GRANT USAGE ON SCHEMA public TO $role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO $role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO $role;
ALTER ROLE $role SET idle_in_transaction_session_timeout = '60s';
SQL
echo "restored $dump"
