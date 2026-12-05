-- Local PostgreSQL 18 verification for W07 trial consent evidence.
BEGIN;

INSERT INTO membership_trial_consent_snapshots (
  consent_id, subscriber_id, creator_id, plan_id, plan_version, trial_period_days,
  billing_interval, price_minor, currency, buyer_market_code, market_admission_json, buyer_market_evidence_json, trial_started_at, trial_ends_at,
  terms_hash, terms_json, presented_at, expires_at, created_at, idempotency_key_hash
) VALUES (
  'trc_' || repeat('a', 32), 'trial_consent_verify_subscriber', 'trial_consent_verify_creator',
  'plan_' || repeat('b', 64), 1, 7, 'MONTHLY', 1200, 'USD', 'US-CA',
  '{"creatorId":"trial_consent_verify_creator","marketCode":"US-CA"}',
  '{"buyerMarketResolution":{"marketCode":"US-CA","evidenceType":"EDGE_GEOLOCATION","evidenceStatus":"SERVER_RESOLVED","resolvedAt":"2026-12-01T12:00:00.000Z"}}',
  TIMESTAMPTZ '2026-12-01 12:00:00+00', TIMESTAMPTZ '2026-12-08 12:00:00+00',
  repeat('c', 64), '{"planId":"verify"}', TIMESTAMPTZ '2026-12-01 12:00:00+00',
  TIMESTAMPTZ '2026-12-01 12:05:00+00', TIMESTAMPTZ '2026-12-01 12:00:00+00', repeat('d', 64)
);

INSERT INTO membership_trial_consent_acceptances (
  acceptance_id, consent_id, subscriber_id, subscription_id, w06_audit_event_id,
  plan_id, terms_hash, accepted_at, request_id, correlation_id, idempotency_key_hash
) VALUES (
  'tca_' || repeat('e', 32), 'trc_' || repeat('a', 32),
  'trial_consent_verify_subscriber', 'sub_' || repeat('f', 64),
  'evt_subscription_trial_started_' || 'sub_' || repeat('f', 64), 'plan_' || repeat('b', 64),
  repeat('c', 64), TIMESTAMPTZ '2026-12-01 12:00:30+00',
  'req_trial_consent_verify', 'corr_trial_consent_verify', repeat('1', 64)
);

DO $verify$
DECLARE
  snapshot_count INTEGER;
  acceptance_count INTEGER;
BEGIN
  BEGIN
    UPDATE membership_trial_consent_snapshots
       SET price_minor = 1300
     WHERE consent_id = 'trc_' || repeat('a', 32);
    RAISE EXCEPTION 'trial terms snapshot UPDATE was not rejected';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    DELETE FROM membership_trial_consent_snapshots
     WHERE consent_id = 'trc_' || repeat('a', 32);
    RAISE EXCEPTION 'trial terms snapshot DELETE was not rejected';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    UPDATE membership_trial_consent_acceptances
       SET accepted_at = TIMESTAMPTZ '2026-12-02 12:00:00+00'
     WHERE acceptance_id = 'tca_' || repeat('e', 32);
    RAISE EXCEPTION 'trial consent acceptance UPDATE was not rejected';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    DELETE FROM membership_trial_consent_acceptances
     WHERE acceptance_id = 'tca_' || repeat('e', 32);
    RAISE EXCEPTION 'trial consent acceptance DELETE was not rejected';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  SELECT count(*) INTO snapshot_count
    FROM membership_trial_consent_snapshots
   WHERE consent_id = 'trc_' || repeat('a', 32) AND price_minor = 1200;
  SELECT count(*) INTO acceptance_count
    FROM membership_trial_consent_acceptances
   WHERE acceptance_id = 'tca_' || repeat('e', 32)
     AND subscription_id = 'sub_' || repeat('f', 64)
     AND w06_audit_event_id = 'evt_subscription_trial_started_' || 'sub_' || repeat('f', 64)
     AND request_id = 'req_trial_consent_verify'
     AND correlation_id = 'corr_trial_consent_verify';

  IF snapshot_count <> 1 OR acceptance_count <> 1 THEN
    RAISE EXCEPTION 'trial consent evidence did not remain immutable and linked';
  END IF;
END;
$verify$;

ROLLBACK;
