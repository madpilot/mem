#!/bin/sh
# Runs once, when compose first creates the database. Production runs roles.sql by hand instead.
set -eu
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v database="$POSTGRES_DB" \
  -v migrator_password="$(cat /run/secrets/migrator_password)" \
  -v app_password="$(cat /run/secrets/app_password)" \
  -f /etc/mem/roles.sql
