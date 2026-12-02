-- Apply with resident-notification-reads.sql on dispatcher-test.
-- Status constraints and historical status values are intentionally left intact.
BEGIN;

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS resident_archived_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS resident_removed_at TIMESTAMPTZ;

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS settings_language TEXT NOT NULL DEFAULT 'en',
    ADD COLUMN IF NOT EXISTS notify_report_status BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS notify_messages BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS notify_sms BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.report_messages
    ADD COLUMN IF NOT EXISTS sender_name VARCHAR(120);

COMMIT;
