BEGIN;

CREATE TABLE IF NOT EXISTS public.resident_fingerprint_credentials (
    id uuid PRIMARY KEY,
    resident_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    public_key text NOT NULL,
    enrollment_session_hash text NOT NULL UNIQUE,
    challenge text,
    challenge_expires_at timestamptz
);

CREATE INDEX IF NOT EXISTS resident_fingerprint_credentials_resident_idx
    ON public.resident_fingerprint_credentials (resident_id);

CREATE OR REPLACE FUNCTION public.revoke_changed_resident_fingerprints()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(OLD.account_status, OLD.passcode_hash, OLD.mobile_number, OLD.is_mobile_verified, OLD.role)
        IS DISTINCT FROM
       ROW(NEW.account_status, NEW.passcode_hash, NEW.mobile_number, NEW.is_mobile_verified, NEW.role) THEN
        DELETE FROM public.resident_fingerprint_credentials WHERE resident_id = NEW.id;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS revoke_changed_resident_fingerprints ON public.users;
CREATE TRIGGER revoke_changed_resident_fingerprints
    AFTER UPDATE OF account_status, passcode_hash, mobile_number, is_mobile_verified, role ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.revoke_changed_resident_fingerprints();

COMMIT;
