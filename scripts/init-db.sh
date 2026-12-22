#!/bin/sh
# The official image runs this once for a new volume.
psql -v ON_ERROR_STOP=1 --username postgres --dbname "$POSTGRES_DB" <<'SQL'
\getenv role APP_ROLE
\getenv pwd APP_PASSWORD
\getenv db POSTGRES_DB
CREATE ROLE :"role" LOGIN PASSWORD :'pwd';
ALTER DATABASE :"db" OWNER TO :"role";
SQL
