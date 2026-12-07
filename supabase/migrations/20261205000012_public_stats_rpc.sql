-- Public aggregate stats for the landing page (logged-out visitors).
--
-- Profiles are private-read locked, so the landing stats strip cannot count
-- rows directly as anon. This SECURITY DEFINER aggregate exposes ONLY two
-- numbers — registered user count and total focus hours — no row data.

CREATE OR REPLACE FUNCTION public.get_public_stats()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_users bigint;
    v_minutes bigint;
BEGIN
    SELECT count(*) INTO v_users FROM public.users;
    SELECT COALESCE(sum(totalfocusminutes), 0) INTO v_minutes FROM public.users;
    RETURN jsonb_build_object(
        'users', v_users,
        'focusHours', round(v_minutes / 60.0)::bigint
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_stats() TO anon, authenticated;
