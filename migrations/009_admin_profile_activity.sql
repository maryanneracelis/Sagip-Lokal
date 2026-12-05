CREATE TABLE IF NOT EXISTS public.admin_profile_activity (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    admin_id bigint NOT NULL REFERENCES public.staff_accounts(id),
    admin_name text NOT NULL,
    action text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
