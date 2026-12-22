-- W02-owned retirement of the obsolete W01 AUTH-001 envelope table.
-- Order 780 was never applied to D1-01 production; the canonical W02
-- registration operation/outbox is the sole runtime authority.
BEGIN;
DROP TABLE IF EXISTS public.auth_registration_envelopes;
DROP FUNCTION IF EXISTS public.auth001_guard_registration_envelope_fencing();
COMMIT;
