ALTER TABLE public.staff_accounts
    ADD COLUMN IF NOT EXISTS gender text,
    ADD COLUMN IF NOT EXISTS birthday date;

ALTER TABLE public.tanods
    ADD COLUMN IF NOT EXISTS gender text,
    ADD COLUMN IF NOT EXISTS birthday date;
