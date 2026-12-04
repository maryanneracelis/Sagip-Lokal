-- =====================================================================
-- SAGIP LOKAL - NEW REPORT STATUS WORDS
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