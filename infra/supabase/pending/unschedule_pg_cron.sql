-- Supabase only (vanilla PostgreSQL 17 has no pg_cron): stop the 15-minute pg_cron job once Forge.Worker runs
-- maintenance (Forge:Jobs:Maintenance:Enabled=true). Apply before drop_plpgsql_functions.sql, which removes the
-- function this job calls.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'forge-maintenance';
