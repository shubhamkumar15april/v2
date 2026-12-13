CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
SELECT cron.schedule('forge-maintenance', '*/15 * * * *', 'SELECT forge.run_maintenance()');
