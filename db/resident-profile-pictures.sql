BEGIN;

CREATE TABLE IF NOT EXISTS public.resident_profile_pictures (
    user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    image_data bytea NOT NULL CHECK (octet_length(image_data) BETWEEN 1 AND 262144),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Dispatcher accounts use a different ID space from report_messages.sender_id.
ALTER TABLE public.report_messages ADD COLUMN IF NOT EXISTS dispatcher_account_id bigint;

COMMIT;
