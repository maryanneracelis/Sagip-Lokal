BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'reports'
            AND column_name = 'resident_conversation_archived_at'
    ) THEN
        ALTER TABLE public.reports
            ADD COLUMN resident_conversation_archived_at timestamptz,
            ADD COLUMN resident_conversation_removed_at timestamptz,
            ADD COLUMN resident_messages_hidden_through timestamptz;
        UPDATE public.reports
        SET resident_conversation_archived_at = resident_archived_at,
            resident_conversation_removed_at = resident_removed_at,
            resident_messages_hidden_through = resident_removed_at
        WHERE resident_archived_at IS NOT NULL OR resident_removed_at IS NOT NULL;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.resurface_resident_conversation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.sender_role = 'dispatch' THEN
        UPDATE public.reports
        SET resident_conversation_archived_at = NULL, resident_conversation_removed_at = NULL
        WHERE id = NEW.report_id
            AND NEW.created_at > COALESCE(resident_conversation_archived_at, '-infinity'::timestamptz)
            AND (resident_conversation_archived_at IS NOT NULL OR resident_conversation_removed_at IS NOT NULL);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS resurface_resident_conversation ON public.report_messages;
CREATE TRIGGER resurface_resident_conversation AFTER INSERT ON public.report_messages
    FOR EACH ROW EXECUTE FUNCTION public.resurface_resident_conversation();

COMMIT;
