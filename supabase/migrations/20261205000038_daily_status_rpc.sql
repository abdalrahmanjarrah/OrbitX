-- =========================================================================
-- 20261205000038_daily_status_rpc
--
-- بطاقة المكافأة اليومية كانت تحسب "هل استلمت اليوم؟" من كاش العميل،
-- وتكتب streak/lastActiveDate عند كل تحميل صفحة — فأي كاش قديم كان
-- يرجّع العلامة ويصرف المكافأة من جديد. هنا مصدر الحقيقة الوحيد: السيرفر.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_daily_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_last text;
    v_streak int;
    v_today text := to_char((now() AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD');
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('claimedToday', false, 'streak', 0, 'day', v_today);
    END IF;

    SELECT lastdailyreward, COALESCE(streak, 0)
      INTO v_last, v_streak
      FROM public.users WHERE uid = v_uid;

    RETURN jsonb_build_object(
        'claimedToday', v_last = v_today,
        'streak', COALESCE(v_streak, 0),
        'day', v_today
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_daily_status() TO authenticated;
