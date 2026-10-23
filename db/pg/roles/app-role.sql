-- The role the app connects as (V2 Phase 8, D8: our cloud, organisation-
-- isolated). Not a superuser and never BYPASSRLS, so row-level security holds
-- on every organisation table even if a query forgets its org_id; it reads and
-- writes rows and calls the ledger's functions, and owns nothing: it cannot
-- alter or drop a table, a trigger or a policy (migrations run as the owner).
--
-- Run once per database as its owner (on Neon, the neondb_owner role), then
-- give it a password and point the app's DATABASE_URL at it:
--   ALTER ROLE lcapix_app WITH LOGIN PASSWORD '...';
-- Safe to run again. tests/db/isolation.test.ts runs the app's ledger under it.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lcapix_app') THEN
    CREATE ROLE lcapix_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;
ALTER ROLE lcapix_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

GRANT USAGE ON SCHEMA public TO lcapix_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lcapix_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lcapix_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO lcapix_app;
-- Tables, sequences and functions the owner's later migrations make.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lcapix_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO lcapix_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO lcapix_app;
