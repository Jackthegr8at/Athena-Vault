-- Preserve existing issuer values and the legacy index. The temporary policy
-- exists only inside this migration transaction and is removed before commit.
-- Lock the table so account writes cannot race the duplicate check.
LOCK TABLE public.auth_accounts IN ACCESS EXCLUSIVE MODE;
SET LOCAL row_security = on;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'auth_accounts'
      AND column_name = 'issuer' AND data_type = 'text'
  ) THEN
    RAISE EXCEPTION 'Expected auth account issuer column is missing';
  END IF;
  IF NOT (pg_has_role(current_user, 'athena_migrator', 'USAGE') OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  )) THEN
    RAISE EXCEPTION 'Migration role cannot verify all auth accounts';
  END IF;
  CREATE POLICY athena_auth_identity_upgrade_check ON public.auth_accounts
    FOR SELECT TO athena_migrator USING (true);
  IF EXISTS (
    SELECT 1 FROM public.auth_accounts
    GROUP BY provider_id, account_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate auth account identities require manual review';
  END IF;
  DROP POLICY athena_auth_identity_upgrade_check ON public.auth_accounts;
  ALTER TABLE public.auth_accounts ALTER COLUMN issuer DROP NOT NULL;
END
$$;
