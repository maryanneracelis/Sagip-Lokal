BEGIN;
SET LOCAL lock_timeout = '5s';

-- Keep reports.address available to existing resident and staff clients.
ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS block_number varchar(12),
    ADD COLUMN IF NOT EXISTS lot_number varchar(12);

COMMIT;
