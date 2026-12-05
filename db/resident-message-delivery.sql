BEGIN;

CREATE TABLE IF NOT EXISTS public.report_message_deliveries (
    message_id bigint PRIMARY KEY REFERENCES public.report_messages(id) ON DELETE CASCADE,
    delivered_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.resident_message_submissions (
    report_id bigint NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    messages jsonb NOT NULL,
    PRIMARY KEY (report_id, request_id)
);

COMMIT;
