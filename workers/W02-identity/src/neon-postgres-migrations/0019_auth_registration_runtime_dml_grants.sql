-- Restore the least-privilege DML required by the W02 registration stores.
-- SELECT ... FOR UPDATE requires UPDATE privilege in PostgreSQL.
-- Keep risk-decision evidence append-only: UPDATE is limited to its immutable key
-- solely to satisfy row-lock privilege checks; no application path mutates it.
GRANT INSERT, UPDATE ON TABLE public.auth_registration_operations TO luckread_runtime;
GRANT INSERT ON TABLE public.auth_registration_risk_decisions TO luckread_runtime;
GRANT UPDATE (decision_id) ON TABLE public.auth_registration_risk_decisions TO luckread_runtime;
GRANT INSERT, UPDATE ON TABLE public.auth_registration_global_budgets TO luckread_runtime;
GRANT INSERT, UPDATE ON TABLE public.auth_registration_projection_outbox TO luckread_runtime;
