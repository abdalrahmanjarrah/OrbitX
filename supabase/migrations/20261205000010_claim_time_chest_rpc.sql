-- Server-signed time chest claims (atomic marker + server-anchored cycle).
--
-- Audit gap closed here: chest state (cycle start + claimed list) lived only
-- in client-writable storage (localStorage + users.timechests), so resetting
-- it restarted the timer and re-opened already-paid chests, and grant_xp
-- accepted direct 'time_chest' grants with no server-side claim record.
--
-- Design (mirrors the atomic mark_daily_reward pattern):
--   * public.chest_cycles is the private authority: one row per user per UTC
--     day, RLS on with NO policies (only the SECURITY DEFINER RPCs below can
--     touch it), cycle_start anchored by the SERVER clock on first contact.
--   * start_chest_cycle() creates/returns today's cycle so the UI timer
--     resumes from the server start even after storage resets / new device.
--   * claim_time_chest(idx) locks the user + cycle rows, verifies elapsed
--     server-side, marks the chest claimed, and awards the server-priced XP
--     in the SAME transaction. A second claim (any device) sees the marker
--     and pays 0. users.timechests is mirrored for display only.
--   * grant_xp loses the 'time_chest' source (source_not_allowed): chests pay
--     exclusively through claim_time_chest above.
CREATE TABLE IF NOT EXISTS public.chest_cycles (
    uid text NOT NULL,
    cycle_date text NOT NULL,
    cycle_start timestamptz NOT NULL,
    claimed_chests integer[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (uid, cycle_date)
);

ALTER TABLE public.chest_cycles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chest_cycles FROM PUBLIC, anon, authenticated;

-- Helper: create today's cycle row (server-anchored start) if absent, return it.
-- EXECUTE revoked from clients; only called from the SECURITY DEFINER RPCs below.
CREATE OR REPLACE FUNCTION public.ensure_chest_cycle_for_today()
RETURNS public.chest_cycles
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_today text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD');
    v_row public.chest_cycles%ROWTYPE;
BEGIN
    INSERT INTO public.chest_cycles (uid, cycle_date, cycle_start)
    VALUES (v_uid, v_today, now())
    ON CONFLICT (uid, cycle_date) DO NOTHING;

    SELECT * INTO v_row
    FROM public.chest_cycles
    WHERE uid = v_uid AND cycle_date = v_today;

    RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_chest_cycle_for_today() FROM PUBLIC, anon, authenticated;

-- Helper: mirror the authoritative cycle into users.timechests for display.
CREATE OR REPLACE FUNCTION public.mirror_chest_cycle_to_user(p_row public.chest_cycles)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_mirror jsonb := jsonb_build_object(
        'cycleStart', (extract(epoch FROM p_row.cycle_start) * 1000)::bigint,
        'claimedChests', to_jsonb(p_row.claimed_chests),
        'lastCycleDate', p_row.cycle_date
    );
BEGIN
    UPDATE public.users
    SET timechests = v_mirror
    WHERE uid = p_row.uid
      AND timechests IS DISTINCT FROM v_mirror;
END;
$$;

REVOKE ALL ON FUNCTION public.mirror_chest_cycle_to_user(public.chest_cycles) FROM PUBLIC, anon, authenticated;

-- Create (once, server-anchored) or return today's chest cycle.
CREATE OR REPLACE FUNCTION public.start_chest_cycle()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_row public.chest_cycles%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE uid = v_uid) THEN
        RAISE EXCEPTION 'no_user';
    END IF;

    v_row := public.ensure_chest_cycle_for_today();
    PERFORM public.mirror_chest_cycle_to_user(v_row);

    RETURN jsonb_build_object(
        'success', true,
        'cycleStartMs', (extract(epoch FROM v_row.cycle_start) * 1000)::bigint,
        'claimedChests', to_jsonb(v_row.claimed_chests),
        'date', v_row.cycle_date
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.start_chest_cycle() TO authenticated;

-- Claim a chest: verify elapsed from the SERVER cycle start, mark claimed,
-- and award the server-priced XP atomically. Index -> (delayMs, xp):
--   0:(300000,5) 1:(900000,15) 2:(1800000,30) 3:(3600000,60) 4:(7200000,120)
CREATE OR REPLACE FUNCTION public.claim_time_chest(p_chest_index integer, p_fleet_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_delay_ms bigint;
    v_xp bigint;
    v_elapsed_ms bigint;
    v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
    v_user public.users%ROWTYPE;
    v_row public.chest_cycles%ROWTYPE;
    v_claimed integer[];
    v_new_xp bigint;
    v_level bigint;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;
    IF p_chest_index < 0 OR p_chest_index > 4 THEN
        RAISE EXCEPTION 'invalid_chest_index';
    END IF;

    v_delay_ms := (ARRAY[300000, 900000, 1800000, 3600000, 7200000]::bigint[])[p_chest_index + 1];
    v_xp := (ARRAY[5, 15, 30, 60, 120]::bigint[])[p_chest_index + 1];

    -- Lock the user row first: serializes claims across tabs/devices.
    SELECT * INTO v_user FROM public.users WHERE uid = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'no_user';
    END IF;

    v_row := public.ensure_chest_cycle_for_today();
    SELECT * INTO v_row
    FROM public.chest_cycles
    WHERE uid = v_uid AND cycle_date = v_row.cycle_date
    FOR UPDATE;

    v_elapsed_ms := (extract(epoch FROM (now() - v_row.cycle_start)) * 1000)::bigint;

    IF p_chest_index = ANY (v_row.claimed_chests) THEN
        RETURN jsonb_build_object(
            'success', true, 'granted', 0, 'alreadyClaimed', true,
            'ready', v_elapsed_ms >= v_delay_ms,
            'cycleStartMs', (extract(epoch FROM v_row.cycle_start) * 1000)::bigint,
            'claimedChests', to_jsonb(v_row.claimed_chests),
            'xp', COALESCE(v_user.xp, 0), 'level', COALESCE(v_user.level, 1),
            'error', 'already_claimed'
        );
    END IF;

    IF v_elapsed_ms < v_delay_ms THEN
        RETURN jsonb_build_object(
            'success', true, 'granted', 0, 'alreadyClaimed', false,
            'ready', false,
            'cycleStartMs', (extract(epoch FROM v_row.cycle_start) * 1000)::bigint,
            'claimedChests', to_jsonb(v_row.claimed_chests),
            'xp', COALESCE(v_user.xp, 0), 'level', COALESCE(v_user.level, 1),
            'error', 'not_ready'
        );
    END IF;

    v_claimed := v_row.claimed_chests || p_chest_index;
    UPDATE public.chest_cycles
    SET claimed_chests = v_claimed, updated_at = now()
    WHERE uid = v_uid AND cycle_date = v_row.cycle_date;

    v_new_xp := COALESCE(v_user.xp, 0) + v_xp;
    v_level := public.level_for_xp(v_new_xp);

    PERFORM set_config('app.progression_allowed', '1', true);
    UPDATE public.users
    SET xp = v_new_xp,
        level = v_level,
        lastxpupdate = v_now,
        lastforcedgrantat = v_now
    WHERE uid = v_uid;

    UPDATE public.profiles
    SET xp = v_new_xp, level = v_level
    WHERE uid = v_uid;

    IF p_fleet_id IS NOT NULL THEN
        UPDATE public.fleets
        SET xp = COALESCE(xp, 0) + v_xp
        WHERE id = p_fleet_id;
    END IF;

    v_row.claimed_chests := v_claimed;
    PERFORM public.mirror_chest_cycle_to_user(v_row);

    RETURN jsonb_build_object(
        'success', true, 'granted', v_xp, 'alreadyClaimed', false,
        'ready', true,
        'cycleStartMs', (extract(epoch FROM v_row.cycle_start) * 1000)::bigint,
        'claimedChests', to_jsonb(v_claimed),
        'xp', v_new_xp, 'level', v_level
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_time_chest(integer, text) TO authenticated;

-- grant_xp without the 'time_chest' source: identical to 20261205000009 except
-- direct time_chest grants now fall through to 'source_not_allowed' (claimed
-- chests pay only via claim_time_chest above).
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
        IF COALESCE(v_user.weekfocusminutes, 0) < 60000 THEN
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
