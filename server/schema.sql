-- =====================================================================
-- SAGIP LOKAL - DISPATCHER SYSTEM: ALL DATABASE CHANGES
-- =====================================================================
-- Safe to run more than once (every statement uses IF NOT EXISTS).
-- It only ADDS things: nothing that already exists is changed or deleted.
--
-- Already applied on the branch "dispatcher-test".
-- To go live, run this whole file once on "production" (together with
-- your co-member), then create the real dispatcher accounts with
-- server/create-dispatcher.js.
--
-- Do not put passwords, connection strings or real resident data in this file.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Changes to the tables of the resident app (added columns only)
-- ---------------------------------------------------------------------

-- urgency shown on the dashboard (Emergency / Urgent / Non-Urgent)
ALTER TABLE reports
    ADD COLUMN IF NOT EXISTS urgency VARCHAR(20) NOT NULL DEFAULT 'Non-Urgent';

-- the name of the dispatcher who wrote a message (shown to the resident)
ALTER TABLE report_messages
    ADD COLUMN IF NOT EXISTS sender_name VARCHAR(120);


-- ---------------------------------------------------------------------
-- 2. Dispatcher accounts
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dispatchers (
    id            BIGSERIAL PRIMARY KEY,
    dispatch_id   VARCHAR(30) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name          VARCHAR(120) NOT NULL,
    role          VARCHAR(120),
    shift         VARCHAR(60),
    contact       VARCHAR(30),
    on_duty       BOOLEAN NOT NULL DEFAULT FALSE,
    avatar        TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- console settings of each dispatcher (sounds, response time, auto-archive...)
ALTER TABLE dispatchers
    ADD COLUMN IF NOT EXISTS settings JSONB;


-- ---------------------------------------------------------------------
-- 3. Dispatches (one row for every time a team is sent to a complaint)
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dispatches (
    id               BIGSERIAL PRIMARY KEY,
    report_id        BIGINT NOT NULL REFERENCES reports(id),
    unit             VARCHAR(120) NOT NULL,
    unit_detail      VARCHAR(200),
    status           VARCHAR(20) NOT NULL DEFAULT 'Dispatched'
                     CHECK (status IN ('Dispatched','En Route','On-Site')),
    notes            TEXT,
    eta              VARCHAR(60),
    dispatched_by    BIGINT REFERENCES dispatchers(id),
    dispatched_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    arrived_at       TIMESTAMPTZ,
    response_minutes INTEGER,
    outcome          VARCHAR(20) CHECK (outcome IN ('Resolved','Closed')),
    closed_at        TIMESTAMPTZ
);


-- ---------------------------------------------------------------------
-- 4. Session log, resident chat and handover records
-- ---------------------------------------------------------------------

-- what each dispatcher did (the Active Session Log on the Profile page)
CREATE TABLE IF NOT EXISTS dispatcher_activity (
    id            BIGSERIAL PRIMARY KEY,
    dispatcher_id BIGINT REFERENCES dispatchers(id),
    action        TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- resident messages already read by the dispatcher desk
-- (separate from report_message_reads, which belongs to the resident app)
CREATE TABLE IF NOT EXISTS dispatcher_message_reads (
    message_id    BIGINT PRIMARY KEY REFERENCES report_messages(id) ON DELETE CASCADE,
    dispatcher_id BIGINT REFERENCES dispatchers(id),
    read_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- shift handovers (Confirm Sign Out & End Shift)
CREATE TABLE IF NOT EXISTS dispatcher_handovers (
    id                 BIGSERIAL PRIMARY KEY,
    from_dispatcher    BIGINT NOT NULL REFERENCES dispatchers(id),
    to_dispatcher      BIGINT REFERENCES dispatchers(id),
    resolved           INTEGER NOT NULL DEFAULT 0,
    active_handed_over INTEGER NOT NULL DEFAULT 0,
    unassigned         INTEGER NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- escalations: Lupon hearing / Peace & Order referral / out of scope
-- (the report status words they use are in schema-statuses.sql)
CREATE TABLE IF NOT EXISTS report_escalations (
    id           BIGSERIAL PRIMARY KEY,
    report_id    BIGINT NOT NULL REFERENCES reports(id),
    action       TEXT NOT NULL,
    hearing_at   TIMESTAMPTZ,
    notes        TEXT,
    escalated_by BIGINT REFERENCES dispatchers(id),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- ---------------------------------------------------------------------
-- 5. OPTIONAL: tanod roster (only needed if the Tanod directory is kept)
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS tanods (
    id      BIGSERIAL PRIMARY KEY,
    name    VARCHAR(120) NOT NULL,
    role    VARCHAR(120),
    phase   VARCHAR(60),
    shift   VARCHAR(60),
    status  VARCHAR(20) NOT NULL DEFAULT 'Off-Duty'
            CHECK (status IN ('Available','On-Patrol','Off-Duty')),
    avatar  TEXT
);

CREATE TABLE IF NOT EXISTS tanod_log (
    id         BIGSERIAL PRIMARY KEY,
    tanod_id   BIGINT NOT NULL REFERENCES tanods(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    detail     TEXT,
    logged_by  BIGINT REFERENCES dispatchers(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- =====================================================================
-- SAGIP LOKAL - NEW REPORT STATUS WORDS
-- =====================================================================
-- Needed for: Escalate to Lupon, Out of Scope, and Close case.
--
-- WARNING: this CHANGES a rule on tables of the resident app
-- (reports and report_status_history). Run it on "dispatcher-test" freely.
-- On "production" run it ONLY after your co-member has approved it, and
-- check that the resident app can show these three words:
--     Escalated    - referred to the Lupon / Peace & Order Committee
--     Out of Scope - the resident was told to contact PNP, BFP or RHU
--     Closed       - closed by the dispatcher without being resolved
--
-- The five existing words stay exactly as they are.
-- Safe to run twice.
-- =====================================================================

ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_status_check;
ALTER TABLE reports ADD CONSTRAINT reports_status_check
    CHECK (status::text = ANY (ARRAY[
        'Submitted', 'Reviewed', 'Dispatched', 'On-Site', 'Resolved',
        'Escalated', 'Out of Scope', 'Closed'
    ]::text[]));

ALTER TABLE report_status_history DROP CONSTRAINT IF EXISTS report_status_history_status_check;
ALTER TABLE report_status_history ADD CONSTRAINT report_status_history_status_check
    CHECK (status::text = ANY (ARRAY[
        'Submitted', 'Reviewed', 'Dispatched', 'On-Site', 'Resolved',
        'Escalated', 'Out of Scope', 'Closed'
    ]::text[]));

    