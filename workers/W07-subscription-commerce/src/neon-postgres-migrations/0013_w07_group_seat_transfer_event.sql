BEGIN;

ALTER TABLE group_seat_pool_events
  DROP CONSTRAINT group_seat_pool_events_event_type_check;

ALTER TABLE group_seat_pool_events
  ADD CONSTRAINT group_seat_pool_events_event_type_check
  CHECK (event_type IN (
    'PURCHASE_CONFIRMED','SEAT_ASSIGNED','SEAT_REVOKED','SEAT_TRANSFERRED',
    'REFUND_REQUESTED','REFUNDED','EXPIRED','SUSPENDED','REACTIVATED'
  ));

CREATE UNIQUE INDEX uq_group_seat_transfer_request_idempotency
  ON group_seat_pool_events ((payload_json->>'requestIdempotencyKey'))
  WHERE event_type='SEAT_TRANSFERRED';

COMMIT;
