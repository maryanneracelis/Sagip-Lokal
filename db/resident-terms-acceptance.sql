BEGIN;

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS terms_version text,
    ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;

COMMIT;
