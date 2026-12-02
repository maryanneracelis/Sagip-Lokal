CREATE TABLE IF NOT EXISTS public.dispatcher_account_activity (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dispatcher_id bigint NOT NULL REFERENCES public.staff_accounts(id) ON DELETE CASCADE,
    action text NOT NULL,
    admin_name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dispatcher_account_activity_history_idx
    ON public.dispatcher_account_activity (dispatcher_id, id DESC);
