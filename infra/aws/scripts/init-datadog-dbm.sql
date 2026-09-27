-- Datadog DBM bootstrap (spec #283, ticket T3) — run PER DATABASE as the
-- instance's RDS-managed master user, AFTER the T2 reboot (the
-- pg_stat_statements extension cannot be created until the library is
-- preloaded via the parameter group).
--
--   psql -v ON_ERROR_STOP=1 -v ddpass=<64-hex from the datadog-db secret> \
--        -h <endpoint> -U <master> -d <database> -f init-datadog-dbm.sql
--
-- Idempotent by design: the role is created only if absent, the password is
-- re-synced every run (converges the DB onto the secret's current value),
-- schema/grants/extension are IF NOT EXISTS, functions are CREATE OR
-- REPLACE. Re-running is always safe and is the documented drift repair.
--
-- The password rides psql's :'ddpass' interpolation (single-quote-escaped),
-- never a literal in this file. The datadog user gets ONLY pg_monitor plus
-- the two SECURITY DEFINER helpers in the datadog schema — it cannot read
-- application table data (verified by the T3 negative battery).

-- Instance-level (no-op on every run after the first, per database):
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'datadog') THEN
    CREATE ROLE datadog LOGIN;
  END IF;
END
$$;
ALTER ROLE datadog WITH LOGIN PASSWORD :'ddpass' INHERIT;

-- Per-database pieces:
CREATE SCHEMA IF NOT EXISTS datadog;
GRANT USAGE ON SCHEMA datadog TO datadog;
GRANT USAGE ON SCHEMA public TO datadog;
GRANT pg_monitor TO datadog;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- Explain-plan helper (verbatim per the documented Postgres >= 15 setup;
-- SECURITY DEFINER so the monitoring user can EXPLAIN application queries
-- it cannot otherwise read):
CREATE OR REPLACE FUNCTION datadog.explain_statement(
   l_query TEXT,
   OUT explain JSON
)
RETURNS SETOF JSON AS
$$
DECLARE
curs REFCURSOR;
plan JSON;

BEGIN
   SET TRANSACTION READ ONLY;

   OPEN curs FOR EXECUTE pg_catalog.concat('EXPLAIN (FORMAT JSON) ', l_query);
   FETCH curs INTO plan;
   CLOSE curs;
   RETURN QUERY SELECT plan;
END;
$$
LANGUAGE 'plpgsql'
RETURNS NULL ON NULL INPUT
SECURITY DEFINER;

-- Column-statistics helper (same source; powers the column-stats view):
CREATE OR REPLACE FUNCTION datadog.column_statistics()
RETURNS TABLE (
    schemaname name, tablename name, attname name,
    n_distinct real, avg_width integer, null_frac real,
    inherited boolean, correlation real, most_common_freqs real[]
) AS
$$ SELECT schemaname, tablename, attname, n_distinct, avg_width, null_frac,
          inherited, correlation, most_common_freqs
          FROM pg_catalog.pg_stats
          WHERE schemaname NOT IN ('pg_catalog', 'information_schema'); $$
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp;
