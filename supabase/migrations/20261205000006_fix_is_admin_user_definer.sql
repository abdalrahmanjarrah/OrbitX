-- Fix admin recognition: is_admin_user() must read public.admins regardless
-- of the caller's RLS visibility.
--
-- Symptoms (verified live):
--   * public.admins had 3 rows (SQL Editor count), but REST as the admin
--     user returned 0 rows and is_admin_user() returned false.
--   * Support tickets (support_tickets table, RLS: owner OR is_admin_user())
--     were therefore invisible to the admin account in the app.
-- Root cause: is_admin_user() was plain STABLE (invoker rights), so it was
-- subject to RLS on public.admins, whose permissive read policy was missing
-- on the live database. SQL Editor (table owner) bypasses RLS, hence the
-- count discrepancy.
--
-- Fix: SECURITY DEFINER (owner-privilege read) + explicit permissive read
-- policy and SELECT grants, matching the originally intended design.

ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins_readable" ON public.admins;
CREATE POLICY "admins_readable"
ON public.admins FOR SELECT TO public USING (true);

GRANT SELECT ON public.admins TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admins
    WHERE email = COALESCE(auth.jwt() ->> 'email', '')
  )
$$;
