-- W07 D1-01 additive audit vocabulary extension for subscription expiry.
-- Natural paid-period and free-trial expiry remain owned by W07.
BEGIN;
ALTER TABLE membership_subscription_lifecycle_audit
  DROP CONSTRAINT membership_subscription_lifecycle_audit_operation_check;
ALTER TABLE membership_subscription_lifecycle_audit
  ADD CONSTRAINT membership_subscription_lifecycle_audit_operation_check
  CHECK (operation IN ('CANCEL', 'PAUSE', 'RESUME', 'PAUSE_RECONCILIATION', 'EXPIRE'));
COMMIT;
