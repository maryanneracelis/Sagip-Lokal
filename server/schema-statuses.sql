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

-- =====================================================
-- SAGIP LOKAL - REPORT STATUS COMPATIBILITY MIGRATION
-- =====================================================

BEGIN;


-- REPORT STATUS CONSTRAINT

ALTER TABLE public.reports
DROP CONSTRAINT IF EXISTS reports_status_check;

ALTER TABLE public.reports
ADD CONSTRAINT reports_status_check

CHECK (
    status::text = ANY (
        ARRAY[

            -- Existing resident statuses

            'Received',
            'Under Review',
            'Pending',

            -- Dispatcher statuses

            'Submitted',
            'Reviewed',
            'Dispatched',
            'On-Site',
            'Resolved',
            'Escalated',
            'Out of Scope',
            'Closed'

        ]::text[]
    )
);


-- REPORT STATUS HISTORY CONSTRAINT

ALTER TABLE public.report_status_history
DROP CONSTRAINT IF EXISTS report_status_history_status_check;

ALTER TABLE public.report_status_history
ADD CONSTRAINT report_status_history_status_check

CHECK (
    status::text = ANY (
        ARRAY[

            -- Existing resident statuses

            'Received',
            'Under Review',
            'Pending',

            -- Dispatcher statuses

            'Submitted',
            'Reviewed',
            'Dispatched',
            'On-Site',
            'Resolved',
            'Escalated',
            'Out of Scope',
            'Closed'

        ]::text[]
    )
);

COMMIT;