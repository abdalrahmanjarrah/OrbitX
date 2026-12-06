-- Atomic once-per-day reward marker.
--
-- Root cause of the daily reward re-appearing after every refresh:
-- rel_register_user's INSERT column list omits lastdailyreward, so the
-- client's marker write silently never persisted (see 20261205000004 for
-- the systemic fix covering all 17 dropped columns).
--
-- This small RPC marks the day atomically server-side: it updates the
-- caller's own users row only if today's marker is not already set, and
-- reports whether this call won the claim. The client grants XP only when
-- claimed = true, so a second claim on the same day can never pay twice.

CREATE OR REPLACE FUNCTION public.mark_daily_reward(p_day text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_marked boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;

    UPDATE public.users
    SET lastdailyreward = p_day,
        updated_at = now()
    WHERE uid = v_uid
      AND lastdailyreward IS DISTINCT FROM p_day;

    v_marked := FOUND;
    RETURN jsonb_build_object('claimed', v_marked);
END;
$$;

GRANT EXECUTE ON FUNCTION public.mark_daily_reward(text) TO authenticated;
