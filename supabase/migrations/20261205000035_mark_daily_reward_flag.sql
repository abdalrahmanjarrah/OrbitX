-- =========================================================================
-- 20261205000035_mark_daily_reward_flag
--
-- mark_daily_reward كانت تكتب lastdailyreward بدون رفع علم
-- app.progression_allowed، فيرجّعها guard_user_counters بصمت. النتيجة:
-- الكود القديم (حزم مخبأة) يظن أنه ثبّت اليوم ثم يمنح XP، فيقدر المستخدم
-- يستلم المكافأة اليومية أكثر من مرة. نضبط العلم داخل الدالة نفسها.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.mark_daily_reward(p_day text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_today date := (now() AT TIME ZONE 'UTC')::date;
    v_marked boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;

    -- Trusted internal write: the counters guard must not revert it.
    PERFORM set_config('app.progression_allowed', '1', true);

    -- Client rollback path: clear the marker.
    IF p_day = '' THEN
        UPDATE public.users SET lastdailyreward = NULL WHERE uid = v_uid;
        RETURN jsonb_build_object('claimed', false);
    END IF;

    IF p_day IS NULL OR p_day !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'invalid_day');
    END IF;

    IF p_day::date < v_today - 1 OR p_day::date > v_today + 1 THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'day_out_of_window');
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
