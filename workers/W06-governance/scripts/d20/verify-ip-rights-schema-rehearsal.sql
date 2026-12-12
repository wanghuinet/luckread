-- W06 D20 IP rights schema assertions and rollback-only lifecycle fixture.
BEGIN;
DO $$
DECLARE n integer;
BEGIN
 IF (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN
 ('ip_rights_records','ip_ownership_records','ip_commercial_licenses','ip_revenue_allocation_rules','ip_rights_disputes','ip_rights_events'))<>6
 THEN RAISE EXCEPTION 'W06_D20_IP_RIGHTS_TABLES_MISSING'; END IF;
 SELECT count(*) INTO n FROM pg_indexes WHERE schemaname='public' AND indexname IN
 ('ix_ip_rights_records_state_updated','ix_ip_ownership_ip_state_effective','ix_ip_ownership_beneficiary_state',
 'ix_ip_commercial_licenses_scope_state','ix_ip_commercial_licenses_agreement_version',
 'ix_ip_allocation_rules_license_state','ix_ip_allocation_rules_beneficiary','ix_ip_rights_disputes_open','ix_ip_rights_events_history');
 IF n<>9 THEN RAISE EXCEPTION 'W06_D20_IP_RIGHTS_INDEXES_MISSING'; END IF;
 SELECT count(*) INTO n FROM pg_trigger WHERE NOT tgisinternal AND tgrelid='ip_rights_events'::regclass
 AND tgname IN ('ip_rights_events_no_update','ip_rights_events_no_delete');
 IF n<>2 THEN RAISE EXCEPTION 'W06_D20_IP_RIGHTS_APPEND_ONLY_TRIGGERS_MISSING'; END IF;
 SELECT count(*) INTO n FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
 WHERE t.relname IN ('ip_rights_records','ip_ownership_records','ip_commercial_licenses','ip_revenue_allocation_rules','ip_rights_disputes','ip_rights_events') AND c.contype='f';
 IF n<>0 THEN RAISE EXCEPTION 'W06_D20_CROSS_DOMAIN_FOREIGN_KEYS_FORBIDDEN'; END IF;
END $$;
INSERT INTO ip_rights_records(ip_id,ip_type,state,evidence_refs_json,version,created_by,created_at,updated_at)
VALUES('ip_rehearsal_0001','NOVEL','ACTIVE','["evidence:ip"]'::jsonb,1,'reviewer',now(),now());
INSERT INTO ip_ownership_records(ownership_id,ip_id,beneficiary_ref,beneficiary_type,ownership_bps,state,effective_from,evidence_ref,version,idempotency_key,created_by,created_at,updated_at)
VALUES('own_rehearsal_0001','ip_rehearsal_0001','creator_rehearsal','CREATOR',6000,'ACTIVE',now()-interval '1 day','evidence:owner',1,'idem:own:1','reviewer',now(),now());
INSERT INTO ip_commercial_licenses(license_id,ip_id,licensor_ref,licensee_ref,contract_ref,agreement_version,scope_json,state,effective_from,evidence_refs_json,version,idempotency_key,created_by,created_at,updated_at)
VALUES('lic_rehearsal_0001','ip_rehearsal_0001','creator_rehearsal','platform','contract-v1','v1',
'{"territories":["SG"],"channels":["WEB"],"workTypes":["ARTICLE"]}'::jsonb,'ACTIVE',now()-interval '1 day','["evidence:license"]'::jsonb,1,'idem:lic:1','reviewer',now(),now());
INSERT INTO ip_revenue_allocation_rules(rule_id,rule_version,ip_id,license_id,agreement_version,beneficiary_ref,beneficiary_type,rule_kind,basis,share_bps,state,effective_from,evidence_ref,idempotency_key,created_by,created_at,updated_at)
VALUES('rule_rehearsal_0001',1,'ip_rehearsal_0001','lic_rehearsal_0001','v1','creator_rehearsal','CREATOR','ROYALTY','NET_SALES',8000,'ACTIVE',now()-interval '1 day','evidence:rule','idem:rule:1','reviewer',now(),now());
INSERT INTO ip_rights_events(event_id,ip_id,entity_type,entity_ref,event_type,actor_ref,to_state,version,reason_code,evidence_ref,occurred_at)
VALUES('ipevt_rehearsal_0001','ip_rehearsal_0001','IP','ip_rehearsal_0001','IP_CREATED','reviewer','ACTIVE',1,'IP_REGISTERED','evidence:ip',now());
DO $$
BEGIN
 BEGIN UPDATE ip_rights_events SET reason_code='MUTATED' WHERE event_id='ipevt_rehearsal_0001'; RAISE EXCEPTION 'IP_RIGHTS_EVENT_UPDATE_NOT_BLOCKED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN DELETE FROM ip_rights_events WHERE event_id='ipevt_rehearsal_0001'; RAISE EXCEPTION 'IP_RIGHTS_EVENT_DELETE_NOT_BLOCKED';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
ROLLBACK;

\echo W06_D20_IP_RIGHTS_SCHEMA_PASS
