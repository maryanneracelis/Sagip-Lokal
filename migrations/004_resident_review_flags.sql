ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS admin_review_reason text,
    ADD COLUMN IF NOT EXISTS admin_review_by text,
    ADD COLUMN IF NOT EXISTS admin_flagged_at timestamptz;
