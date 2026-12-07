-- Extend public stats with the total XP earned across all users, for the
-- landing stats strip. totalFocusMinutes stays near zero platform-wide (it
-- only increments on completed focus cycles), so total XP is the honest,
-- impressive aggregate. Supersedes 20261205000012's return shape.

CREATE OR REPLACE FUNCTION public.get_public_stats()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_users bigint;
    v_minutes bigint;
    v_xp bigint;
BEGIN
    SELECT count(*), COALESCE(sum(totalfocusminutes), 0), COALESCE(sum(xp), 0)
    INTO v_users, v_minutes, v_xp
    FROM public.users;
    RETURN jsonb_build_object(
        'users', v_users,
        'focusHours', round(v_minutes / 60.0)::bigint,
        'xpTotal', v_xp
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_stats() TO anon, authenticated;
