CREATE TABLE IF NOT EXISTS public.dispatcher_profile_photos (
    staff_account_id bigint PRIMARY KEY REFERENCES public.staff_accounts(id) ON DELETE CASCADE,
    content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    photo bytea NOT NULL CHECK (octet_length(photo) BETWEEN 1 AND 5242880)
);
