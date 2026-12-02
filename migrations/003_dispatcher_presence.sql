ALTER TABLE public.staff_sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
