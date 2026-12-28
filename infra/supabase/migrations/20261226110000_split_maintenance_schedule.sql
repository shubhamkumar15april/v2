-- run_maintenance() updates expiring memberships and then checks every ledger in one transaction, so the members it had
-- just updated stayed locked for as long as the ledgers took: 15 seconds with five branches of 10,000 members, and a
-- check-in waits 5. The lifecycle now runs and commits by itself, three minutes earlier; the one inside
-- run_maintenance() then finds nothing left to do. A database without pg_cron runs its jobs from Forge.Worker.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'forge-maintenance') THEN
      PERFORM cron.schedule('forge-lifecycle', '*/15 * * * *', 'SELECT forge.run_membership_lifecycle()');
      PERFORM cron.schedule('forge-maintenance', '3-59/15 * * * *', 'SELECT forge.run_maintenance()');
    END IF;
  END IF;
END $$;
