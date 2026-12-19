#!/bin/sh
# Runs once, when the database is first created. The API signs in as kb_app, a role with no special
# powers: it cannot skip row-level security, create tables or read other databases. The migrations
# run as the owner (postgres) and give kb_app only what it needs.
set -e
psql -v ON_ERROR_STOP=1 -v app_password="$KB_APP_PASSWORD" -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<'SQL'
CREATE ROLE kb_app LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
SQL
