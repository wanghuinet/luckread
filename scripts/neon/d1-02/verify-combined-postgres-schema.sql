\set ON_ERROR_STOP on
\if :{?expected_database}
\else
\set expected_database luckread_d1_02_schema
\endif
SELECT set_config('app.expected_database', :'expected_database', false);
BEGIN;
DO $d1_02_combined_catalog$
DECLARE
  expected_tables TEXT[] := ARRAY[
    'content_collections','content_id_snowflake_state','content_mutation_idempotency',
    'content_outbox_events','content_relationships','content_revisions','content_series','content_translations',
    'content_translation_budget_daily_usage','content_translation_budget_policy','content_translation_budget_requests',
    'content_txn_guard','contents','interaction_favorites','interaction_likes',
    'social_comments','social_content_reply_policies','social_follow_relationships',
    'social_mentions','social_notification_preferences','social_notification_push_deliveries',
    'social_notification_push_outbox','social_notifications','social_poll_options',
    'social_poll_votes','social_polls','social_profile_pins','social_reposts',
    'social_share_links','social_target_topics','social_topics','social_user_interactions','social_conversations','social_conversation_memberships','social_messages','social_message_requests','social_message_request_audit','social_messaging_outbox'
  ];
  expected_indexes TEXT[] := ARRAY[
    'contents_state_idx','contents_owner_user_id_idx','contents_creator_id_idx',
    'contents_ip_id_idx','contents_updated_at_idx','contents_state_updated_at_id_idx',
    'contents_owner_updated_at_id_idx','contents_slug_unique_idx','contents_scheduled_due_idx',
    'content_mutation_idempotency_expiry_idx','content_outbox_events_content_idx',
    'content_outbox_events_unpublished_idx','content_revisions_content_created_idx',
    'content_revisions_actor_created_idx','content_revisions_content_slug_idx',
    'content_relationships_active_unique_idx','content_relationships_series_position_unique_idx',
    'content_relationships_collection_position_unique_idx','content_relationships_thread_next_unique_idx',
    'content_relationships_thread_previous_unique_idx','content_relationships_source_created_idx',
    'content_relationships_target_created_idx','content_relationships_series_order_idx',
    'content_relationships_collection_order_idx','content_series_owner_updated_idx',
    'content_series_state_updated_idx','content_collections_owner_updated_idx',
    'content_collections_state_updated_idx',
    'uq_social_follow_follower_target','ix_social_follow_follower_created',
    'ix_social_follow_target_created','uq_interaction_like_actor_target',
    'ix_interaction_like_target_created','ix_interaction_like_actor_created',
    'ix_social_comments_content_state_created','ix_social_comments_parent_created',
    'ix_social_comments_author_created','uq_interaction_favorite_actor_target',
    'ix_interaction_favorite_actor_created','ix_interaction_favorite_target_created',
    'ix_social_share_links_content_created','ix_social_share_links_actor_created',
    'ix_social_user_interactions_actor_type_created',
    'ix_social_user_interactions_target_type_created','ix_social_topics_status_updated',
    'ix_social_target_topics_topic_created','ix_social_target_topics_target',
    'ix_social_target_topics_content_topic_target','ix_social_mentions_recipient_created',
    'ix_social_mentions_target_created','ix_social_notifications_recipient_created',
    'ix_social_notifications_recipient_unread','ix_social_reposts_content_created',
    'ix_social_reposts_actor_created','ix_social_profile_pins_content',
    'ix_social_polls_owner_updated','ix_social_poll_options_poll_position',
    'ix_social_poll_votes_option_created','ix_social_content_reply_policies_owner',
    'ix_social_notification_push_outbox_status_created',
    'ix_social_notification_push_deliveries_due',
    'ix_social_notification_push_deliveries_endpoint','uq_social_notification_push_ticket','ix_social_conversations_updated','ix_social_conversation_memberships_user','ux_social_message_requests_pending_pair','ix_social_message_requests_recipient_pending','ix_social_message_requests_sender','ix_social_message_request_audit_request','ix_social_message_request_audit_actor','ix_social_messages_attachments_gin','ux_social_conversations_direct_pair_key','ix_social_conversation_memberships_active','ix_social_messaging_outbox_pending','ix_social_messaging_outbox_delivered',
    'content_translations_current_lookup_idx','content_translations_created_at_idx',
    'content_translation_budget_requests_active_idx','content_translation_budget_requests_user_active_idx',
    'content_translation_budget_requests_identity_active_idx'
  ];
  expected_triggers TEXT[] := ARRAY[
    'contents_after_insert_outbox','contents_after_update_outbox',
    'content_relationships_after_insert_outbox','content_relationships_after_update_outbox',
    'content_series_after_insert_outbox','content_series_after_update_outbox',
    'content_collections_after_insert_outbox','content_collections_after_update_outbox',
    'trg_social_notifications_push_outbox_insert','social_messages_realtime_outbox','social_conversation_read_realtime_outbox','social_group_membership_realtime_outbox','social_conversation_membership_version_bump'
  ];
  expected_functions TEXT[] := ARRAY[
    'w03_append_content_outbox_event','w03_contents_after_insert_outbox',
    'w03_contents_after_update_outbox','w03_content_relationships_after_insert_outbox',
    'w03_content_relationships_after_update_outbox','w03_content_series_after_insert_outbox',
    'w03_content_series_after_update_outbox','w03_content_collections_after_insert_outbox',
    'w03_content_collections_after_update_outbox','w05_enqueue_social_notification_push_outbox','enqueue_social_message_realtime_event','enqueue_social_read_realtime_event','enqueue_social_group_membership_realtime_event','bump_social_conversation_membership_version'
  ];
  actual TEXT[];
  missing_count INTEGER;
BEGIN
  IF current_database() <> current_setting('app.expected_database') THEN
    RAISE EXCEPTION 'Combined D1-02 rehearsal must use disposable luckread_d1_02_schema';
  END IF;
  IF current_setting('server_version_num')::INTEGER / 10000 <> 18 THEN
    RAISE EXCEPTION 'Combined D1-02 rehearsal requires PostgreSQL 18';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.content_relationships'::regclass
      AND conname = 'content_relationships_relation_type_check'
      AND pg_get_constraintdef(oid) LIKE '%quote-post%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.content_relationships'::regclass
      AND conname = 'content_relationships_check'
      AND pg_get_constraintdef(oid) LIKE '%quote-post%'
  ) THEN
    RAISE EXCEPTION 'W03 quote-post relationship constraints were not applied by the append-only migration';
  END IF;

  SELECT array_agg(table_name ORDER BY table_name) INTO actual
    FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> 'neon_schema_migration_ledger';
  SELECT count(*) INTO missing_count FROM unnest(expected_tables) AS expected(name)
   WHERE NOT (expected.name = ANY(COALESCE(actual, ARRAY[]::TEXT[])));
  IF COALESCE(array_length(actual,1),0) <> cardinality(expected_tables) OR missing_count <> 0 THEN
    RAISE EXCEPTION 'Combined D1-02 table set mismatch: actual %, missing %',actual,missing_count;
  END IF;

  SELECT array_agg(indexname ORDER BY indexname) INTO actual
    FROM pg_indexes WHERE schemaname='public' AND indexname=ANY(expected_indexes);
  SELECT count(*) INTO missing_count FROM unnest(expected_indexes) AS expected(name)
   WHERE NOT (expected.name = ANY(COALESCE(actual, ARRAY[]::TEXT[])));
  IF COALESCE(array_length(actual,1),0) <> cardinality(expected_indexes) OR missing_count <> 0 THEN
    RAISE EXCEPTION 'Combined D1-02 explicit index set mismatch: actual %, missing %',actual,missing_count;
  END IF;

  SELECT array_agg(tgname ORDER BY tgname) INTO actual
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname <> 'neon_schema_migration_ledger' AND NOT t.tgisinternal;
  SELECT count(*) INTO missing_count FROM unnest(expected_triggers) AS expected(name)
   WHERE NOT (expected.name = ANY(COALESCE(actual, ARRAY[]::TEXT[])));
  IF COALESCE(array_length(actual,1),0) <> cardinality(expected_triggers) OR missing_count <> 0 THEN
    RAISE EXCEPTION 'Combined D1-02 trigger inventory mismatch: actual %, missing %',actual,missing_count;
  END IF;

  SELECT array_agg(proname ORDER BY proname) INTO actual
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND proname=ANY(expected_functions);
  SELECT count(*) INTO missing_count FROM unnest(expected_functions) AS expected(name)
   WHERE NOT (expected.name = ANY(COALESCE(actual, ARRAY[]::TEXT[])));
  IF COALESCE(array_length(actual,1),0) <> cardinality(expected_functions) OR missing_count <> 0 THEN
    RAISE EXCEPTION 'Combined D1-02 trigger function inventory mismatch: actual %, missing %',actual,missing_count;
  END IF;

  IF (SELECT count(*) FROM content_translation_budget_policy) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM content_translation_budget_policy
       WHERE policy_key='workers-ai-m2m100.v1' AND global_daily_calls=1000
         AND user_daily_calls=50 AND global_concurrency=2 AND user_concurrency=1
         AND max_calls_per_request=42 AND lease_seconds=3600
     ) THEN
    RAISE EXCEPTION 'W03 translation hard-budget policy differs from the conservative v1 contract';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema='public' AND table_name='content_translations') <> 16
     OR (SELECT count(*) FROM information_schema.columns
       WHERE table_schema='public' AND table_name='content_translations' AND is_nullable='NO') <> 16
     OR (SELECT count(*) FROM pg_constraint
       WHERE conrelid='public.content_translations'::regclass AND contype='c') <> 9
     OR (SELECT count(*) FROM pg_constraint
       WHERE conrelid='public.content_translations'::regclass AND contype='u') <> 2
     OR (SELECT count(*) FROM pg_constraint
       WHERE conrelid='public.content_translations'::regclass AND contype='p') <> 1 THEN
    RAISE EXCEPTION 'W03 content_translations columns and integrity constraints differ from the contract';
  END IF;
  IF (SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND c.contype='f') <> 5 THEN
    RAISE EXCEPTION 'D1-02 must contain exactly five approved W05 messaging-internal foreign keys';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    JOIN pg_class rt ON rt.oid=c.confrelid JOIN pg_namespace rn ON rn.oid=rt.relnamespace
    WHERE n.nspname='public' AND c.contype='f' AND
      (t.relname NOT IN ('social_conversation_memberships','social_messages','social_message_requests','social_message_request_audit','social_messaging_outbox')
       OR rt.relname NOT IN ('social_conversations','social_message_requests'))
  ) THEN RAISE EXCEPTION 'W05 messaging foreign key escaped the approved domain'; END IF;
  IF to_regclass('public.notification_push_endpoints') IS NOT NULL THEN
    RAISE EXCEPTION 'W09/D1-03 notification endpoint schema must not exist in D1-02';
  END IF;

  IF (SELECT count(*) FROM content_id_snowflake_state) <> 1
     OR NOT EXISTS (SELECT 1 FROM content_id_snowflake_state WHERE id=1 AND last_timestamp_ms=-1 AND sequence=4095) THEN
    RAISE EXCEPTION 'W03 Snowflake allocator singleton state missing or drifted';
  END IF;

  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='content_id_snowflake_state'
         AND column_name='last_timestamp_ms') <> 'bigint' THEN
    RAISE EXCEPTION 'W03 Snowflake last_timestamp_ms must be BIGINT in PostgreSQL';
  END IF;

  UPDATE content_id_snowflake_state
     SET last_timestamp_ms=1800000000000::BIGINT,sequence=0
   WHERE id=1;
  IF NOT EXISTS (SELECT 1 FROM content_id_snowflake_state
    WHERE id=1 AND last_timestamp_ms=1800000000000::BIGINT AND sequence=0) THEN
    RAISE EXCEPTION 'W03 Snowflake allocator cannot store current Unix millisecond timestamps';
  END IF;

  IF (SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='contents' AND column_name='created_at') <> 'timestamp with time zone'
     OR (SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='social_notifications' AND column_name='payload_json') <> 'text'
     OR (SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='contents' AND column_name='media_refs_json') <> 'text'
     OR (SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='social_notification_push_deliveries' AND column_name='next_attempt_at') <> 'timestamp with time zone' THEN
    RAISE EXCEPTION 'Combined D1-02 timestamp or serialized JSON type mapping drift';
  END IF;

  IF (SELECT count(*) FROM contents)+(SELECT count(*) FROM content_mutation_idempotency)+(SELECT count(*) FROM content_outbox_events)+(SELECT count(*) FROM content_txn_guard)+(SELECT count(*) FROM content_revisions)+(SELECT count(*) FROM content_relationships)+(SELECT count(*) FROM content_series)+(SELECT count(*) FROM content_collections)
     + (SELECT count(*) FROM content_translations)+ (SELECT count(*) FROM content_translation_budget_daily_usage)+ (SELECT count(*) FROM content_translation_budget_requests)+ (SELECT count(*) FROM social_follow_relationships)+(SELECT count(*) FROM interaction_likes)+(SELECT count(*) FROM social_comments)+(SELECT count(*) FROM interaction_favorites)+(SELECT count(*) FROM social_share_links)+(SELECT count(*) FROM social_user_interactions)+(SELECT count(*) FROM social_topics)+(SELECT count(*) FROM social_target_topics)+(SELECT count(*) FROM social_mentions)+(SELECT count(*) FROM social_notifications)+(SELECT count(*) FROM social_notification_preferences)+(SELECT count(*) FROM social_reposts)+(SELECT count(*) FROM social_profile_pins)+(SELECT count(*) FROM social_polls)+(SELECT count(*) FROM social_poll_options)+(SELECT count(*) FROM social_poll_votes)+(SELECT count(*) FROM social_content_reply_policies)+(SELECT count(*) FROM social_notification_push_outbox)+(SELECT count(*) FROM social_notification_push_deliveries)+(SELECT count(*) FROM social_conversations)+(SELECT count(*) FROM social_conversation_memberships)+(SELECT count(*) FROM social_messages)+(SELECT count(*) FROM social_message_requests)+(SELECT count(*) FROM social_message_request_audit)+(SELECT count(*) FROM social_messaging_outbox) <> 0 THEN
    RAISE EXCEPTION 'All W03/W05 business tables must be empty before synthetic verification';
  END IF;
END;
$d1_02_combined_catalog$;

INSERT INTO content_translations (
  translation_id,content_id,content_revision,content_version,source_language,target_language,
  source_content_hash,provider_id,provider_model,artifact_object_key,artifact_content_type,
  artifact_size_bytes,artifact_sha256,status,created_at,updated_at
) VALUES (
  'd102-test-translation','d102-test-content-1',1,1,'en','fr',repeat('a',64),
  'test-provider','test-model','content-translations/d102-test-content/1/test/fr/test-provider/test-model.json',
  'application/json; charset=utf-8',42,repeat('b',64),'READY',now(),now()
);
DO $translation_metadata$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM content_translations
      WHERE translation_id='d102-test-translation' AND target_language='fr'
        AND artifact_size_bytes=42 AND status='READY') THEN
    RAISE EXCEPTION 'W03 translation metadata insert/read contract failed';
  END IF;
END;
$translation_metadata$;

INSERT INTO contents (
  id,content_type,owner_user_id,state,version,revision,title,body_ref,etag,created_at,updated_at,slug
) VALUES
  ('d102-test-content-1','post','d102-test-user','DRAFT',1,1,'Test post one','d102-body-1','d102-etag-1',now(),now(),'d102-test-post-one'),
  ('d102-test-content-2','article','d102-test-user','DRAFT',1,1,'Test article two','d102-body-2','d102-etag-2',now(),now(),'d102-test-article-two');

DO $content_events$
DECLARE v_count INTEGER;
BEGIN
  SELECT count(*) INTO v_count FROM content_outbox_events
   WHERE event_type='content.created' AND payload_json::json ->> 'slug' IN ('d102-test-post-one','d102-test-article-two');
  IF v_count <> 2 THEN RAISE EXCEPTION 'W03 content.created trigger/outbox contract failed: %',v_count; END IF;
END;
$content_events$;

UPDATE contents SET state='DELETED',version=2,updated_at=now() WHERE id='d102-test-content-1';
INSERT INTO content_revisions (
  id,content_id,revision,content_version,actor_user_id,operation,state,title,body_ref,etag,correlation_id,created_at,slug
) VALUES ('d102-test-revision-1','d102-test-content-1',1,1,'d102-test-user','CREATE','DRAFT','Test post one','d102-body-1','d102-etag-1','d102-correlation',now(),'d102-test-post-one');

INSERT INTO content_series (id,owner_user_id,creator_id,state,version,title,etag,created_at,updated_at)
VALUES ('d102-test-series-1','d102-test-user','d102-test-creator','DRAFT',1,'Test series','d102-series-etag',now(),now());
INSERT INTO content_collections (id,owner_user_id,creator_id,state,version,title,etag,created_at,updated_at)
VALUES ('d102-test-collection-1','d102-test-user','d102-test-creator','DRAFT',1,'Test collection','d102-collection-etag',now(),now());

INSERT INTO content_relationships (
  relationship_id,source_type,source_id,target_type,target_id,relation_type,position,
  schema_version,status,actor_id,created_at,updated_at
) VALUES
  ('d102-test-rel-series','content','d102-test-content-1','series','d102-test-series-1','series-member',0,1,'ACTIVE','d102-test-user',now(),now()),
  ('d102-test-rel-collection','content','d102-test-content-2','collection','d102-test-collection-1','collection-member',0,1,'ACTIVE','d102-test-user',now(),now()),
  ('d102-test-rel-thread','content','d102-test-content-1','content','d102-test-content-2','thread-next',NULL,1,'ACTIVE','d102-test-user',now(),now()),
  ('d102-test-rel-reference','content','d102-test-content-2','content','d102-test-content-1','reference',NULL,1,'ACTIVE','d102-test-user',now(),now());
UPDATE content_relationships SET position=1,updated_at=now() WHERE relationship_id='d102-test-rel-series';
UPDATE content_relationships SET status='REVOKED',updated_at=now() WHERE relationship_id='d102-test-rel-collection';

DO $content_relationships$
DECLARE v_count INTEGER;
BEGIN
  SELECT count(*) INTO v_count FROM content_outbox_events
   WHERE event_type IN ('content.series.attached','content.collection.attached','content.relationship.created','content.relationship.updated','content.relationship.revoked');
  IF v_count <> 6 THEN RAISE EXCEPTION 'W03 relationship event semantics mismatch: %',v_count; END IF;
END;
$content_relationships$;

UPDATE content_series SET state='DELETED',version=2,updated_at=now() WHERE id='d102-test-series-1';
UPDATE content_collections SET state='DELETED',version=2,updated_at=now() WHERE id='d102-test-collection-1';

INSERT INTO interaction_likes (relationship_id,actor_user_id,target_type,target_id,created_at)
VALUES ('d102-test-like-1','d102-test-actor','content','d102-test-content-2',now());
INSERT INTO social_notifications (
  notification_id,recipient_user_id,actor_user_id,notification_type,target_type,target_id,dedupe_key,payload_json,read_at,created_at
) VALUES (
  'd102-test-notification-1','d102-test-user','d102-test-actor','LIKE','content',
  'd102-test-content-2','d102-test-dedupe','{"source":"combined-rehearsal"}',NULL,now()
);

DO $social_outbox$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM social_notification_push_outbox
     WHERE notification_id='d102-test-notification-1' AND recipient_user_id='d102-test-user'
       AND status='PENDING' AND endpoint_count=0
  ) THEN RAISE EXCEPTION 'W05 notification-to-push-outbox trigger contract failed'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM interaction_likes l JOIN contents c ON c.id=l.target_id
     WHERE l.relationship_id='d102-test-like-1' AND c.id='d102-test-content-2'
  ) THEN RAISE EXCEPTION 'W05 social reference to W03 content ID failed'; END IF;
END;
$social_outbox$;

INSERT INTO social_notification_push_deliveries (
  delivery_id,notification_id,endpoint_id,next_attempt_at,created_at,updated_at
) VALUES ('d102-test-delivery-1','d102-test-notification-1','opaque-d1-03-endpoint-id',now(),now(),now());
INSERT INTO social_polls (poll_id,content_id,owner_user_id,duration_hours,created_at,updated_at)
VALUES ('d102-test-poll-1','d102-test-content-2','d102-test-user',24,now(),now());

DO $delivery_and_poll$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM social_polls WHERE poll_id='d102-test-poll-1' AND duration_minutes=1440) THEN
    RAISE EXCEPTION 'W05 duration_minutes final-state default mismatch';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM social_notification_push_deliveries
    WHERE delivery_id='d102-test-delivery-1' AND endpoint_id='opaque-d1-03-endpoint-id') THEN
    RAISE EXCEPTION 'W05 opaque D1-03 endpoint reference was not retained';
  END IF;
END;
$delivery_and_poll$;


INSERT INTO social_conversations (
  conversation_id,conversation_type,direct_pair_key,created_by_user_id,last_sequence,created_at,updated_at
) VALUES ('d102-test-conversation','direct','d102-test-pair','d102-test-user',1,now(),now());
INSERT INTO social_conversation_memberships (
  conversation_id,user_id,member_role,joined_at,last_read_sequence
) VALUES ('d102-test-conversation','d102-test-user','owner',now(),0);
INSERT INTO social_messages (
  message_id,conversation_id,sender_user_id,sequence,client_message_id,body,created_at
) VALUES ('d102-test-message','d102-test-conversation','d102-test-user',1,'d102-client-message','rehearsal message',now());
UPDATE social_conversation_memberships SET last_read_sequence=1
 WHERE conversation_id='d102-test-conversation' AND user_id='d102-test-user';
DO $messaging_outbox$
BEGIN
  IF (SELECT count(*) FROM social_messaging_outbox WHERE conversation_id='d102-test-conversation'
      AND event_type IN ('message.created','conversation.read')) <> 2 THEN
    RAISE EXCEPTION 'W05 message and read-cursor transactional outbox triggers failed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM social_messages WHERE message_id='d102-test-message'
      AND conversation_id='d102-test-conversation' AND sequence=1) THEN
    RAISE EXCEPTION 'W05 authoritative message row was not persisted';
  END IF;
END;
$messaging_outbox$;

ROLLBACK;
