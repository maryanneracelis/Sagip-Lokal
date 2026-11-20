-- Additive SagipLokal PostgreSQL schema for server.js.
-- Safe to run repeatedly; existing rows and tables are preserved.
BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS registration_otps_mobile_number_uidx
    ON public.registration_otps (mobile_number);

CREATE TABLE IF NOT EXISTS public.users (
    id BIGSERIAL PRIMARY KEY,
    first_name VARCHAR(150) NOT NULL,
    last_name VARCHAR(150) NOT NULL,
    birthday DATE NOT NULL,
    mobile_number VARCHAR(11) NOT NULL UNIQUE,
    is_mobile_verified BOOLEAN NOT NULL DEFAULT FALSE,
    account_status VARCHAR(30) NOT NULL DEFAULT 'active',
    passcode_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
    status VARCHAR(30) NOT NULL DEFAULT 'Received',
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

COMMIT;
