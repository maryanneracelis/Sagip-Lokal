-- Additive SagipLokal PostgreSQL schema for server.js.
-- Safe to run repeatedly; existing rows and tables are preserved.
BEGIN;

CREATE TABLE IF NOT EXISTS public.users (
    id BIGSERIAL PRIMARY KEY,
    first_name VARCHAR(150) NOT NULL,
    last_name VARCHAR(150) NOT NULL,
    birthday DATE NOT NULL,
    mobile_number VARCHAR(11) NOT NULL UNIQUE,
    is_mobile_verified BOOLEAN NOT NULL DEFAULT FALSE,
    account_status VARCHAR(30) NOT NULL DEFAULT 'active',
    passcode_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reports (
    id BIGSERIAL PRIMARY KEY,
    reference VARCHAR(32) NOT NULL UNIQUE,
    name VARCHAR(150),
    contact VARCHAR(30),
    followup VARCHAR(30),
    report_type VARCHAR(50) NOT NULL,
    category VARCHAR(100) NOT NULL,
    category_other VARCHAR(150),
    description TEXT NOT NULL,
    address TEXT,
    barangay VARCHAR(150),
    status VARCHAR(30) NOT NULL DEFAULT 'Submitted'
        CHECK (status IN ('Submitted', 'Reviewed', 'Dispatched', 'On-Site',
            'Resolved', 'Escalated', 'Out of Scope', 'Closed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.report_attachments (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    mime_type VARCHAR(255) NOT NULL,
    file_size INTEGER NOT NULL CHECK (file_size >= 0),
    file_data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.registration_otps (
    mobile_number VARCHAR(11) NOT NULL,
    first_name VARCHAR(150) NOT NULL,
    last_name VARCHAR(150) NOT NULL,
    birthday DATE NOT NULL,
    barangay VARCHAR(150),
    otp_hash CHAR(64) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.account_sessions (
    token_hash CHAR(64) PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS role VARCHAR(30) NOT NULL DEFAULT 'resident';

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS barangay VARCHAR(150);

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.registration_otps
    ADD COLUMN IF NOT EXISTS barangay VARCHAR(150);

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS resident_id BIGINT
        REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS deleted_by BIGINT
        REFERENCES public.users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.report_status_history (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    status VARCHAR(30) NOT NULL
        CHECK (status IN ('Submitted', 'Reviewed', 'Dispatched', 'On-Site',
            'Resolved', 'Escalated', 'Out of Scope', 'Closed')),
    changed_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.report_messages (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    sender_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    sender_role VARCHAR(30) NOT NULL
        CHECK (sender_role IN ('resident', 'dispatch', 'system_admin', 'admin')),
    message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.report_messages
    ADD COLUMN IF NOT EXISTS attachment_id BIGINT,
    ADD COLUMN IF NOT EXISTS sender_name VARCHAR(120);

CREATE TABLE IF NOT EXISTS public.report_message_reads (
    message_id BIGINT NOT NULL REFERENCES public.report_messages(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id)
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'report_messages_attachment_id_fkey'
          AND conrelid = 'public.report_messages'::regclass
    ) THEN
        ALTER TABLE public.report_messages
            ADD CONSTRAINT report_messages_attachment_id_fkey
            FOREIGN KEY (attachment_id)
            REFERENCES public.report_attachments(id)
            ON DELETE SET NULL;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.external_referrals (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    organization_name VARCHAR(200) NOT NULL,
    referral_reference VARCHAR(100),
    notes TEXT,
    referred_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    referred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Legacy reports outside the current Fire Incident workflow remain retained
-- with their original fields and resident relationship, but are not exposed
-- by the active resident report APIs.
CREATE TABLE IF NOT EXISTS public.legacy_resident_reports_archive (
    source_report_id BIGINT PRIMARY KEY,
    resident_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    reference VARCHAR(32) NOT NULL UNIQUE,
    name VARCHAR(150),
    contact VARCHAR(30),
    followup VARCHAR(30),
    report_type VARCHAR(50) NOT NULL,
    category VARCHAR(100) NOT NULL,
    category_other VARCHAR(150),
    description TEXT NOT NULL,
    address TEXT,
    barangay VARCHAR(150),
    status VARCHAR(30) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    archive_reason VARCHAR(200) NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS registration_otps_mobile_number_uidx
    ON public.registration_otps (mobile_number);

CREATE INDEX IF NOT EXISTS registration_otps_expires_at_idx
    ON public.registration_otps (expires_at);

CREATE INDEX IF NOT EXISTS reports_created_at_idx
    ON public.reports (created_at DESC);

CREATE INDEX IF NOT EXISTS reports_resident_id_created_at_idx
    ON public.reports (resident_id, created_at DESC);

CREATE INDEX IF NOT EXISTS reports_active_created_at_idx
    ON public.reports (created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS report_attachments_report_id_idx
    ON public.report_attachments (report_id);

CREATE INDEX IF NOT EXISTS report_status_history_report_id_idx
    ON public.report_status_history (report_id, created_at DESC);

CREATE INDEX IF NOT EXISTS report_messages_report_id_created_at_idx
    ON public.report_messages (report_id, created_at ASC);

CREATE INDEX IF NOT EXISTS report_messages_attachment_id_idx
    ON public.report_messages (attachment_id)
    WHERE attachment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS external_referrals_report_id_idx
    ON public.external_referrals (report_id, referred_at DESC);

CREATE INDEX IF NOT EXISTS legacy_resident_reports_resident_id_idx
    ON public.legacy_resident_reports_archive (resident_id, created_at DESC);

CREATE INDEX IF NOT EXISTS account_sessions_user_id_idx
    ON public.account_sessions (user_id);

CREATE INDEX IF NOT EXISTS account_sessions_expires_at_idx
    ON public.account_sessions (expires_at);

CREATE TABLE IF NOT EXISTS public.resident_notification_reads (
    user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    notification_type TEXT NOT NULL CHECK (notification_type IN ('status', 'message')),
    notification_id TEXT NOT NULL,
    read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, notification_type, notification_id)
);

COMMIT;
