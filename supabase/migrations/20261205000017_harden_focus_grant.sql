-- Harden grant_xp against client-trusted amount/fleet/challenge/side.
-- Wholesale copy of 20261205000014 (black-hole collective gate included);
-- only the items below change, everything else (caps, allowlist, 45s
-- cooldown, force throttle, bounty gate) is identical:
--
-- 1) Focus amount is DERIVED server-side: for focus sources (non-admin,
--    positive amount) the granted amount is
--    LEAST(p_amount, LEAST(5, floor((elapsed_since_lastfocusxpupdate
--    + 15000ms) / 60000))) instead of trusting p_amount. The 15s carry
--    tolerance preserves today's behavior at the 45s cooldown boundary
--    (legit settle-up partials at 45-59s still grant 1) and absorbs
--    client/server clock skew, and — key point — lastfocusxpupdate is
--    advanced by exactly the granted minutes rather than reset to now,
--    so the tolerance is borrowed once against future accrual instead
--    of being re-earnable on every call: the sustained ceiling stays
--    1 XP/min (60/hr) instead of 5 XP/46s (~400/hr). Accrual beyond the
--    5/call cap is discarded (anchor reset to now), as today.
-- 2) Fleet credit requires the beneficiary (p_user_id; == caller for
--    every non-admin, since self-grant is enforced above) to be the
--    fleet owner or listed in fleets.members (JSONB uid array — the
--    relational name for fleet participants).
-- 3) Challenge credit requires the challenge to exist with
--    status='active' and the beneficiary to be its challenger or
--    challenged; the credited side is derived from that match, never
--    from p_is_player1.
--    Unverified fleet/challenge credit is SKIPPED (not raised): the
--    caller's own XP grant still proceeds, so a stale client fleetId /
--    challengeId cannot eat a legitimate focus grant.
-- 4) Negative amounts clamp: v_new_xp = GREATEST(old + amount, 0), so
--    XP/level never go negative (level_for_xp(<0) returned 0).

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
    v_amount bigint := p_amount;
    v_challenge public.challenges%ROWTYPE;
    v_last_focus bigint;
    v_derived bigint;
    v_focus_anchor bigint := (extract(epoch FROM now()) * 1000)::bigint;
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

    -- Focus amount derived from elapsed server time (see header). Admins
    -- keep the trusted-amount path; negative focus amounts are unchanged.
    IF v_is_focus AND NOT public.is_admin_user() AND p_amount > 0 THEN
        v_last_focus := COALESCE(v_user.lastfocusxpupdate, 0);
        v_derived := LEAST(5, GREATEST(0, (v_now - v_last_focus + 15000) / 60000));
        v_amount := LEAST(p_amount, v_derived);
        IF v_amount <= 0 THEN
            RETURN jsonb_build_object('success', false, 'blocked', true, 'amount', p_amount);
        END IF;
        -- Advance the accrual anchor by the granted minutes only (the
        -- sub-minute remainder carries over); a stale anchor's excess
        -- beyond the cap is discarded by resetting the anchor to now.
        v_focus_anchor := v_last_focus + v_amount * 60000;
        IF v_focus_anchor < v_now - 60000 THEN
            v_focus_anchor := v_now;
        END IF;
    END IF;

    v_new_xp := GREATEST(v_old_xp + v_amount, 0);
    v_level := public.level_for_xp(v_new_xp);

    PERFORM set_config('app.progression_allowed', '1', true);
    UPDATE public.users
    SET xp = v_new_xp,
        level = v_level,
        lastxpupdate = CASE WHEN v_amount > 0 THEN v_now ELSE lastxpupdate END,
        lastfocusxpupdate = CASE WHEN v_amount > 0 AND v_is_focus THEN v_focus_anchor ELSE lastfocusxpupdate END,
        lastforcedgrantat = CASE WHEN v_amount > 0 AND p_force AND NOT public.is_admin_user()
                                 THEN v_now ELSE lastforcedgrantat END
    WHERE uid = p_user_id;

    -- مرآة للوحة الصدارة
    UPDATE public.profiles
    SET xp = v_new_xp,
        level = v_level
    WHERE uid = p_user_id;

    -- تقدم الأسطول — only when the beneficiary actually belongs to the
    -- fleet (owner or members[]); otherwise the credit is skipped.
    IF p_fleet_id IS NOT NULL THEN
        UPDATE public.fleets
        SET xp = COALESCE(xp, 0) + v_amount
        WHERE id = p_fleet_id
          AND (ownerid = p_user_id OR members @> to_jsonb(p_user_id));
    END IF;

    -- تقدم النزال — only for an active challenge the beneficiary is
    -- actually part of; the side is derived from challenger/challenged,
    -- never from the client-supplied p_is_player1.
    IF p_challenge_id IS NOT NULL THEN
        SELECT * INTO v_challenge
        FROM public.challenges
        WHERE id = p_challenge_id;
        IF FOUND AND v_challenge.status = 'active' THEN
            IF v_challenge.challengerid = p_user_id THEN
                UPDATE public.challenges SET progressplayer1 = COALESCE(progressplayer1, 0) + v_amount
                WHERE id = p_challenge_id;
            ELSIF v_challenge.challengedid = p_user_id THEN
                UPDATE public.challenges SET progressplayer2 = COALESCE(progressplayer2, 0) + v_amount
                WHERE id = p_challenge_id;
            END IF;
        END IF;
    END IF;

    RETURN jsonb_build_object('success', true, 'blocked', false, 'amount', v_amount, 'xp', v_new_xp, 'level', v_level);
END;
$$;

GRANT EXECUTE ON FUNCTION public.grant_xp(text, text, text, boolean, bigint, text, boolean) TO authenticated;
