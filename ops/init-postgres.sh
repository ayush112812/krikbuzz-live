#!/bin/sh
set -eu
# Only a fresh PostgreSQL volume runs this script. Subsequent grants follow the
# migration role, including objects created by a restore under that role.
psql -X -v ON_ERROR_STOP=1 --username postgres --dbname "$POSTGRES_DB" <<'SQL'
\getenv runtime APP_PASSWORD
\getenv owner OWNER_PASSWORD
CREATE ROLE krikbuzz LOGIN PASSWORD :'runtime';
CREATE ROLE krikbuzz_owner LOGIN PASSWORD :'owner';
ALTER DATABASE krikbuzz OWNER TO krikbuzz_owner;
REVOKE ALL ON DATABASE krikbuzz FROM PUBLIC;
GRANT CONNECT ON DATABASE krikbuzz TO krikbuzz;
ALTER DEFAULT PRIVILEGES FOR ROLE krikbuzz_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE ON TABLES TO krikbuzz;
ALTER DEFAULT PRIVILEGES FOR ROLE krikbuzz_owner IN SCHEMA public
  GRANT USAGE ON SEQUENCES TO krikbuzz;
SQL
