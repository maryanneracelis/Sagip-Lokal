BEGIN;

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS incident_location varchar(300),
    ADD COLUMN IF NOT EXISTS nearest_landmark varchar(150);

COMMIT;
