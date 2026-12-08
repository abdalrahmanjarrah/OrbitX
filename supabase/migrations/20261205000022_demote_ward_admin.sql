-- Demote wardhashem09@gmail.com from admin; keep the owner's full control.
--
-- Live finding (2026-12-08): Ward's role was 'admin' in BOTH public.users
-- and public.profiles (verified by direct reads), although her email is
-- in neither the hardcoded ADMIN_EMAILS list nor public.admins — likely
-- a manual/legacy promotion long ago (her prefs contain seenAdminAlerts,
-- so she has used the panel before). REST PATCH from the client is
-- denied (table privileges revoked; writes go through rel_register_user,
-- which strips 'role'), so the demotion must run here.
--
-- Also guarantees the owner's row exists in public.admins (it already
-- does — idempotent INSERT … WHERE NOT EXISTS).

UPDATE public.users
   SET role = 'user'
 WHERE email = 'wardhashem09@gmail.com';

UPDATE public.profiles
   SET role = 'user'
 WHERE uid IN (
        SELECT uid FROM public.users WHERE email = 'wardhashem09@gmail.com'
 );

DELETE FROM public.admins
 WHERE email = 'wardhashem09@gmail.com';

INSERT INTO public.admins (email)
SELECT 'abdalrahmanjarrah94@gmail.com'
 WHERE NOT EXISTS (
        SELECT 1 FROM public.admins WHERE email = 'abdalrahmanjarrah94@gmail.com'
 );
