ALTER TABLE public.tanods
    ADD COLUMN IF NOT EXISTS contact_number text,
    ADD COLUMN IF NOT EXISTS profile_photo bytea,
    ADD COLUMN IF NOT EXISTS profile_photo_type text;
