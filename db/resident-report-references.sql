BEGIN;

ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS submission_request_id varchar(41);

CREATE UNIQUE INDEX IF NOT EXISTS reports_resident_submission_request_idx
    ON public.reports (resident_id, submission_request_id)
    WHERE submission_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.report_reference_counters (
    reference_prefix varchar(13) PRIMARY KEY,
    last_number integer NOT NULL CHECK (last_number > 0)
);

COMMIT;
