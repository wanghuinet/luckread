-- W01 D1-01 AUTH-001 stale registration reservation lease and fencing.
-- Forward-only: never rewrite 0001. No remote Neon apply is performed by this change.
BEGIN;

ALTER TABLE public.auth_registration_envelopes
  ADD COLUMN fencing_generation bigint NOT NULL DEFAULT 1,
  ADD COLUMN fencing_token uuid,
  ADD COLUMN lease_expires_at timestamptz;

-- Retention expiry and execution ownership are separate clocks. Existing
-- IN_PROGRESS rows receive a bounded drain lease from the database clock.
UPDATE public.auth_registration_envelopes
SET fencing_token = gen_random_uuid(),
    lease_expires_at = clock_timestamp() + interval '90 seconds'
WHERE state = 'IN_PROGRESS';

UPDATE public.auth_registration_envelopes
SET fencing_token = NULL,
    lease_expires_at = NULL
WHERE state <> 'IN_PROGRESS';

ALTER TABLE public.auth_registration_envelopes
  ADD CONSTRAINT auth_registration_envelopes_lease_state_check
  CHECK (
    (state = 'IN_PROGRESS' AND fencing_generation >= 1
      AND fencing_token IS NOT NULL AND lease_expires_at IS NOT NULL)
    OR
    (state <> 'IN_PROGRESS' AND fencing_token IS NULL AND lease_expires_at IS NULL)
  );

CREATE INDEX auth_registration_envelopes_recovery_lease_idx
  ON public.auth_registration_envelopes (lease_expires_at, id)
  WHERE state = 'IN_PROGRESS';

CREATE OR REPLACE FUNCTION public.auth001_guard_registration_envelope_fencing()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  expected_generation bigint;
  expected_token uuid;
  recovery_claim boolean;
  db_now timestamptz := clock_timestamp();
BEGIN
  expected_generation := NULLIF(current_setting('luckread.auth001.fencing_generation', true), '')::bigint;
  expected_token := NULLIF(current_setting('luckread.auth001.fencing_token', true), '')::uuid;
  recovery_claim := COALESCE(current_setting('luckread.auth001.recovery_claim', true), '') = '1';

  IF TG_OP = 'INSERT' THEN
    IF NEW.state = 'IN_PROGRESS' AND (
      expected_generation IS NULL OR expected_token IS NULL
      OR NEW.fencing_generation <> expected_generation
      OR NEW.fencing_token <> expected_token
    ) THEN
      RAISE EXCEPTION 'AUTH001_FENCING_REJECTED' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.state = 'IN_PROGRESS' THEN
    IF expected_generation = OLD.fencing_generation
       AND expected_token = OLD.fencing_token
       AND OLD.lease_expires_at > db_now THEN
      IF TG_OP = 'UPDATE' THEN
        IF NEW.state = 'IN_PROGRESS' AND (
          NEW.fencing_generation <> OLD.fencing_generation
          OR NEW.fencing_token <> OLD.fencing_token
          OR NEW.lease_expires_at > db_now + interval '90 seconds'
        ) THEN
          RAISE EXCEPTION 'AUTH001_FENCING_REJECTED' USING ERRCODE = 'P0001';
        END IF;
      END IF;
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;

    -- Recovery claim is the only mutation allowed without the old owner's
    -- token. It must atomically advance exactly one generation after expiry.
    IF TG_OP = 'UPDATE' THEN
      IF recovery_claim
         AND OLD.lease_expires_at <= db_now
         AND NEW.state = 'IN_PROGRESS'
         AND NEW.fencing_generation = OLD.fencing_generation + 1
         AND NEW.fencing_token IS NOT NULL
         AND NEW.fencing_token <> OLD.fencing_token
         AND NEW.lease_expires_at > db_now
         AND NEW.lease_expires_at <= db_now + interval '90 seconds' THEN
        RETURN NEW;
      END IF;
    END IF;

    RAISE EXCEPTION 'AUTH001_FENCING_REJECTED' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER auth_registration_envelopes_fencing_guard
BEFORE INSERT OR UPDATE OR DELETE
ON public.auth_registration_envelopes
FOR EACH ROW
EXECUTE FUNCTION public.auth001_guard_registration_envelope_fencing();

COMMIT;
