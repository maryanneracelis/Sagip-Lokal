-- Keep historic status values and allow the current dispatcher workflow.
-- Apply after the dispatcher base schema. No report or history rows are rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '2min';

ALTER TABLE public.reports
    DROP CONSTRAINT IF EXISTS reports_status_check,
    ADD CONSTRAINT reports_status_check CHECK (status IN (
        'Received', 'Under Review', 'Pending',
        'Submitted', 'Reviewed', 'Dispatched', 'On-Site', 'Resolved',
        'Escalated', 'Out of Scope', 'Closed'
    )),
    ALTER COLUMN status SET DEFAULT 'Submitted';

ALTER TABLE public.report_status_history
    DROP CONSTRAINT IF EXISTS report_status_history_status_check,
    ADD CONSTRAINT report_status_history_status_check CHECK (status IN (
        'Received', 'Under Review', 'Pending',
        'Submitted', 'Reviewed', 'Dispatched', 'On-Site', 'Resolved',
        'Escalated', 'Out of Scope', 'Closed'
    ));

COMMIT;
