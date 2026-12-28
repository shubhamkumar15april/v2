-- Time limits for the app's own role, set by the server. The app stops waiting for a statement after 15 seconds, but
-- PostgreSQL went on running it: under load, abandoned reads piled up behind the ones people were waiting for. A role
-- default works through every pooler, unlike a session SET. Transactions and exports set their own limit with SET LOCAL.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'forge_runtime') THEN
    ALTER ROLE forge_runtime SET statement_timeout = '20s';
    -- A request that died half-way must not keep its rows locked. No transaction waits on anything outside Forge.
    ALTER ROLE forge_runtime SET idle_in_transaction_session_timeout = '60s';
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'forge_runtime keeps its time limits: this login may not change the role';
END $$;
