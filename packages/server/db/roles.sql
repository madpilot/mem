-- Creates the roles and schemas mem needs. Run once per database, as a superuser:
--
--   psql -v ON_ERROR_STOP=1 -v database=mem \
--     -v migrator_password="$MIGRATOR_PASSWORD" -v app_password="$APP_PASSWORD" \
--     -f roles.sql
--
-- mem_migrator owns the schema and is the only role that can run DDL. mem_app is the runtime role:
-- it reads and writes rows, and can't change the schema or read the migration history.
--
-- docs/install/docker-compose.md and docker.md repeat these statements for operators to run by
-- hand. Change all three together.

CREATE ROLE mem_migrator LOGIN PASSWORD :'migrator_password';
CREATE ROLE mem_app LOGIN PASSWORD :'app_password';

GRANT CONNECT ON DATABASE :"database" TO mem_migrator, mem_app;

CREATE SCHEMA mem AUTHORIZATION mem_migrator;
CREATE SCHEMA mem_meta AUTHORIZATION mem_migrator;

GRANT USAGE ON SCHEMA mem TO mem_app;
ALTER DEFAULT PRIVILEGES FOR ROLE mem_migrator IN SCHEMA mem
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mem_app;
ALTER DEFAULT PRIVILEGES FOR ROLE mem_migrator IN SCHEMA mem
  GRANT USAGE, SELECT ON SEQUENCES TO mem_app;

ALTER ROLE mem_migrator SET search_path = mem;
ALTER ROLE mem_app SET search_path = mem;
