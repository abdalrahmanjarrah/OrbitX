-- Fix the black-hole bounty gate: collective weekly target, not per-user.
--
-- 20261205000009 required the CALLER's own weekfocusminutes >= 60000
-- (1000 hours in one week — physically impossible), making the bounty
-- unreachable for everyone. The intended semantics (client tally in
-- blackHole.ts) is COLLECTIVE: sum of this week's minutes across all
-- astronauts sharing the caller's week stamp reaches 60000, and the caller
-- contributed. This migration replaces grant_xp with only that check
-- corrected; everything else identical to 20261205000010.
--
-- Note: weekFocusMinutes only credited completed focus cycles until the
-- matching client fix (per-minute settle crediting); the collective tally
-- grows from real focus minutes either way.

CREATE OR REPLACE FUNCTION public.grant_xp(
    p_user_id text,
    p_fleet_id text DEFAULT NULL,
    p_challenge_id text DEFAULT NULL,
    p_is_player1 boolean DEFAULT false,
    p_amount bigint DEFAULT 0,
    p_source text DEFAULT '',
    p_force boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_user public.users%ROWTYPE;
    v_old_xp bigint;
    v_new_xp bigint;
    v_level bigint;
    v_week_total bigint;
    v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
    v_is_focus boolean := p_source LIKE '%Focus Interval Loop%';
    v_blocked boolean := false;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;
    IF p_amount = 0 THEN
        RETURN jsonb_build_object('success', true, 'blocked', false, 'amount', 0);
    END IF;

    -- لا تساعد إلا نفسك، أو الأدمن يساعد أي أحد
    IF v_uid <> p_user_id AND NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    -- سقف منح لكل استدعاء
    IF NOT public.is_admin_user() AND abs(p_amount) > 500 THEN
        RAISE EXCEPTION 'exceeds_grant_limit';
    END IF;

    -- Per-source caps + allowlist (non-admin). Unknown sources are rejected.
    IF NOT public.is_admin_user() THEN
        IF p_source LIKE '%Focus Interval Loop%' THEN
            IF abs(p_amount) > 5 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSIF p_source = 'fuel_leak_tick' THEN
            IF p_amount > 0 OR abs(p_amount) > 5 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSIF p_source = 'daily_reward' THEN
            IF p_amount < 0 OR p_amount > 15 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSIF p_source = 'invite_referral' THEN
            IF p_amount < 0 OR p_amount > 100 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSIF p_source = 'afk_check' THEN
            IF p_amount < 0 OR p_amount > 5 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSIF p_source = 'task_completed' THEN
            IF p_amount < 0 OR p_amount > 10 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSIF p_source = 'black_hole_weekly_bounty' THEN
            IF p_amount < 0 OR p_amount > 1000 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSE
            RAISE EXCEPTION 'source_not_allowed';
        END IF;
    END IF;

    -- القوي (تجاوز التبريد) للمكافآت الصغيرة فقط ≤ 120 (عدا مكافأة الثقب الأسود الموثّقة بالعلامة الأسبوعية أدناه)
    IF NOT public.is_admin_user() AND p_force AND p_amount > 120
       AND p_source <> 'black_hole_weekly_bounty' THEN
        RAISE EXCEPTION 'force_bypass_forbidden';
    END IF;

    SELECT * INTO v_user
    FROM public.users
    WHERE uid = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'blocked', false, 'error', 'no_user');
    END IF;

    -- مكافأة الثقب الأسود: تتطلب علامة الأسبوع الحالي على صف المستخدم
    -- (تُكتب قبل المنح بمسار المطالبة) وحدًّا أدنى لدقائق الأسبوع.
    IF p_source = 'black_hole_weekly_bounty' AND NOT public.is_admin_user() THEN
        IF v_user.blackholeclaimedweek IS NULL
           OR (v_user.blackholeclaimedweek::timestamptz) < date_trunc('week', now()) - interval '2 days'
           OR (v_user.blackholeclaimedweek::timestamptz) >= date_trunc('week', now()) + interval '9 days' THEN
            RETURN jsonb_build_object('success', false, 'blocked', true, 'amount', p_amount, 'error', 'bounty_week_mismatch');
        END IF;
        -- Collective weekly target (mirrors the client tally): the sum of
        -- this week's minutes across astronauts sharing the caller's week
        -- stamp must reach 60000, and the caller must have contributed.
        SELECT COALESCE(sum(weekfocusminutes), 0) INTO v_week_total
        FROM public.users
        WHERE weekstart = v_user.weekstart;
        IF COALESCE(v_user.weekfocusminutes, 0) <= 0 OR v_week_total < 60000 THEN
            RETURN jsonb_build_object('success', false, 'blocked', true, 'amount', p_amount, 'error', 'bounty_target_not_met');
        END IF;
    END IF;

    v_old_xp := COALESCE(v_user.xp, 0);

    -- فترة التبريد 45 ثانية إلا إذا كان التجاوز صريحاً
    IF NOT p_force AND p_amount > 0 THEN
        IF v_is_focus THEN
            IF v_now - COALESCE(v_user.lastfocusxpupdate, 0) < 45000 THEN
                v_blocked := true;
            END IF;
        ELSE
            IF v_now - COALESCE(v_user.lastxpupdate, 0) < 45000 THEN
                v_blocked := true;
            END IF;
        END IF;
    END IF;

    -- خنق التجاوزات القوية لمرة كل دقيقة — يشمل صناديق الوقت أيضًا
    IF NOT v_blocked AND NOT public.is_admin_user() AND p_force AND p_amount > 0 THEN
        IF v_now - COALESCE(v_user.lastforcedgrantat, 0) < 60000 THEN
            v_blocked := true;
        END IF;
    END IF;

    IF v_blocked THEN
        RETURN jsonb_build_object('success', false, 'blocked', true, 'amount', p_amount);
    END IF;

    v_new_xp := v_old_xp + p_amount;
    v_level := public.level_for_xp(v_new_xp);

    PERFORM set_config('app.progression_allowed', '1', true);
    UPDATE public.users
    SET xp = v_new_xp,
        level = v_level,
        lastxpupdate = CASE WHEN p_amount > 0 THEN v_now ELSE lastxpupdate END,
        lastfocusxpupdate = CASE WHEN p_amount > 0 AND v_is_focus THEN v_now ELSE lastfocusxpupdate END,
        lastforcedgrantat = CASE WHEN p_amount > 0 AND p_force AND NOT public.is_admin_user()
                                 THEN v_now ELSE lastforcedgrantat END
    WHERE uid = p_user_id;

    -- مرآة للوحة الصدارة
    UPDATE public.profiles
    SET xp = v_new_xp,
        level = v_level
    WHERE uid = p_user_id;

    -- تقدم الأسطول
    IF p_fleet_id IS NOT NULL THEN
        UPDATE public.fleets
        SET xp = COALESCE(xp, 0) + p_amount
        WHERE id = p_fleet_id;
    END IF;

    -- تقدم النزال
    IF p_challenge_id IS NOT NULL THEN
        IF p_is_player1 THEN
            UPDATE public.challenges SET progressplayer1 = COALESCE(progressplayer1, 0) + p_amount
            WHERE id = p_challenge_id;
        ELSE
            UPDATE public.challenges SET progressplayer2 = COALESCE(progressplayer2, 0) + p_amount
            WHERE id = p_challenge_id;
        END IF;
    END IF;

    RETURN jsonb_build_object('success', true, 'blocked', false, 'amount', p_amount, 'xp', v_new_xp, 'level', v_level);
END;
$$;

GRANT EXECUTE ON FUNCTION public.grant_xp(text, text, text, boolean, bigint, text, boolean) TO authenticated;
