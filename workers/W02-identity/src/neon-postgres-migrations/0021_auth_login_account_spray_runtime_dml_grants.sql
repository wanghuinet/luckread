-- Restore the least-privilege DML required by W02's login spray budget store.
-- This is a forward-only correction; migration 0019 is already applied and remains immutable.
GRANT INSERT, UPDATE, DELETE
  ON TABLE public.auth_login_account_spray_budgets
  TO luckread_runtime;
