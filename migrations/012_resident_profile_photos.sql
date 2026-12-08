CREATE TABLE IF NOT EXISTS public.resident_profile_photos (
    resident_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    photo bytea NOT NULL CHECK (octet_length(photo) BETWEEN 1 AND 5242880),
    updated_at timestamptz NOT NULL DEFAULT now()
);
