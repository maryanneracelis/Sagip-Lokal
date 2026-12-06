BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS contact_email varchar(254);
COMMIT;
