BEGIN;
SET LOCAL lock_timeout = '5s';

-- Older schema snapshots omitted these fields used by resident authentication.
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS phase varchar(150),
    ADD COLUMN IF NOT EXISTS street_number varchar(150),
    ADD COLUMN IF NOT EXISTS recovery_email varchar(254),
    ADD COLUMN IF NOT EXISTS is_recovery_email_verified boolean NOT NULL DEFAULT false;

ALTER TABLE public.registration_otps
    ADD COLUMN IF NOT EXISTS phase varchar(150),
    ADD COLUMN IF NOT EXISTS street_number varchar(150);

COMMIT;
