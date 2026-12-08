-- XP ledger: every grant is recorded so any user (or everyone) can be
-- rolled back to a point in time after a cheating wave or a bad deploy.
--
-- Design:
--   * xp_ledger is append-only in practice: rollback_xp_to() computes
--     the sum of grants after a timestamp, subtracts it (floored at 0),
--     and writes ONE compensating 'rollback' row, so the ledger sum
--     always reconciles with users.xp from each user's first logged grant.
--   * Direct table access is denied to everyone (no policies + revoke);
--     only SECURITY DEFINER functions write it.
--   * Grants before this migration are not logged (no historical data
--     exists to reconstruct them faithfully) — rollbacks cover grants
--     made after this migration only.
--   * Writers patched here: grant_xp (focus/fuel-leak), the four claim
--     RPCs, admin_set_xp, claim_time_chest, grant_challenge_reward.

CREATE TABLE IF NOT EXISTS public.xp_ledger (
    id            text PRIMARY KEY,
    uid           text NOT NULL,
    amount        bigint NOT NULL,
    source        text NOT NULL DEFAULT '',
    balance_after bigint NOT NULL,
    meta          jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_xp_ledger_uid_time
    ON public.xp_ledger (uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_xp_ledger_time
    ON public.xp_ledger (created_at);

ALTER TABLE public.xp_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.xp_ledger FROM PUBLIC, anon, authenticated;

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
    v_amount bigint := p_amount;
    v_challenge public.challenges%ROWTYPE;
    v_last_focus bigint;
    v_derived bigint;
    v_focus_anchor bigint := (extract(epoch FROM now()) * 1000)::bigint;
    v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
    v_week text := to_char(date_trunc('week', now()), 'YYYY-MM-DD');
    v_is_focus boolean := p_source LIKE '%Focus Interval Loop%';
    v_blocked boolean := false;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;
    IF p_amount = 0 THEN
        RETURN jsonb_build_object('success', true, 'blocked', false, 'amount', 0);
    END IF;

    IF v_uid <> p_user_id AND NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    IF NOT public.is_admin_user() AND abs(p_amount) > 500 THEN
        RAISE EXCEPTION 'exceeds_grant_limit';
    END IF;

    -- Only focus (server-derived amount) and the negative fuel-leak tick
    -- remain callable here. One-time rewards (daily/referral/task/bounty/)
    -- moved to dedicated claim RPCs that verify server-side state;
    -- afk_check is retired. Unknown sources are rejected.
    IF NOT public.is_admin_user() THEN
        IF p_source LIKE '%Focus Interval Loop%' THEN
            IF abs(p_amount) > 5 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSIF p_source = 'fuel_leak_tick' THEN
            IF p_amount > 0 OR abs(p_amount) > 5 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSE
            RAISE EXCEPTION 'source_not_allowed';
        END IF;
    END IF;

    IF NOT public.is_admin_user() AND p_force AND p_amount > 120 THEN
        RAISE EXCEPTION 'force_bypass_forbidden';
    END IF;

    SELECT * INTO v_user
    FROM public.users
    WHERE uid = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'blocked', false, 'error', 'no_user');
    END IF;

    -- Banned accounts earn nothing (admins exempt for moderation tests).
    IF COALESCE(v_user.banned, false) AND NOT public.is_admin_user() THEN
        RETURN jsonb_build_object('success', false, 'blocked', true, 'amount', 0, 'error', 'banned');
    END IF;

    v_old_xp := COALESCE(v_user.xp, 0);

    -- Cooldowns now cover negatives too (fuel-leak drain loop guard).
    IF NOT p_force AND p_amount <> 0 AND NOT public.is_admin_user() THEN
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

    IF NOT v_blocked AND NOT public.is_admin_user() AND p_force AND p_amount > 0 THEN
        IF v_now - COALESCE(v_user.lastforcedgrantat, 0) < 60000 THEN
            v_blocked := true;
        END IF;
    END IF;

    IF v_blocked THEN
        RETURN jsonb_build_object('success', false, 'blocked', true, 'amount', p_amount);
    END IF;

    IF v_is_focus AND NOT public.is_admin_user() AND p_amount > 0 THEN
        v_last_focus := COALESCE(v_user.lastfocusxpupdate, 0);
        v_derived := LEAST(5, GREATEST(0, (v_now - v_last_focus + 15000) / 60000));
        v_amount := LEAST(p_amount, v_derived);
        IF v_amount <= 0 THEN
            RETURN jsonb_build_object('success', false, 'blocked', true, 'amount', p_amount);
        END IF;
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

    UPDATE public.profiles
    SET xp = v_new_xp,
        level = v_level
    WHERE uid = p_user_id;

    -- Server-owned focus counters (display + bounty gate read these;
    -- client writes are reverted by trg_guard_counters_*).
    IF v_is_focus AND v_amount > 0 THEN
        UPDATE public.users
        SET weekstart = v_week,
            weekfocusminutes = CASE WHEN weekstart = v_week
                                    THEN COALESCE(weekfocusminutes, 0) + v_amount
                                    ELSE v_amount END,
            totalfocusminutes = COALESCE(totalfocusminutes, 0) + v_amount,
            laststudydate = to_char(now(), 'YYYY-MM-DD')
        WHERE uid = p_user_id;

        UPDATE public.profiles
        SET weekstart = v_week,
            weekfocusminutes = CASE WHEN weekstart = v_week
                                    THEN COALESCE(weekfocusminutes, 0) + v_amount
                                    ELSE v_amount END,
            totalfocusminutes = COALESCE(totalfocusminutes, 0) + v_amount
        WHERE uid = p_user_id;
    END IF;

    -- Fleet progress: members only, XP floored at 0.
    IF p_fleet_id IS NOT NULL THEN
        UPDATE public.fleets
        SET xp = GREATEST(COALESCE(xp, 0) + v_amount, 0)
        WHERE id = p_fleet_id
          AND (ownerid = p_user_id OR members @> to_jsonb(p_user_id));
    END IF;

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

    IF v_amount <> 0 THEN
        INSERT INTO public.xp_ledger (id, uid, amount, source, balance_after, meta) VALUES ('id_' || substr(gen_random_uuid()::text, 1, 12), p_user_id, v_amount, p_source, v_new_xp, jsonb_build_object('fleet', p_fleet_id, 'challenge', p_challenge_id, 'force', p_force));
    END IF;
    RETURN jsonb_build_object('success', true, 'blocked', false, 'amount', v_amount, 'xp', v_new_xp, 'level', v_level);
END;
$$;

-- =========================================================================
-- 8) Claim RPCs (daily / referral / task / bounty) + ledgers
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.referral_claims (
    invitee_uid text PRIMARY KEY,
    inviter_uid text NOT NULL,
    claimed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.task_claims (
    uid text NOT NULL,
    task_id text NOT NULL,
    claimed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (uid, task_id)
);

CREATE TABLE IF NOT EXISTS public.bounty_claims (
    uid text NOT NULL,
    week_date text NOT NULL,
    claimed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (uid, week_date)
);

ALTER TABLE public.referral_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bounty_claims ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public._pay_xp(p_uid text, p_amount bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_old bigint;
    v_new bigint;
    v_level bigint;
BEGIN
    PERFORM set_config('app.progression_allowed', '1', true);
    SELECT COALESCE(xp, 0) INTO v_old FROM public.users WHERE uid = p_uid FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_user');
    END IF;
    v_new := GREATEST(v_old + p_amount, 0);
    v_level := public.level_for_xp(v_new);
    UPDATE public.users SET xp = v_new, level = v_level WHERE uid = p_uid;
    UPDATE public.profiles SET xp = v_new, level = v_level WHERE uid = p_uid;
    RETURN jsonb_build_object('success', true, 'xp', v_new, 'level', v_level);
END;
$$;

REVOKE ALL ON FUNCTION public._pay_xp(text, bigint) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.claim_daily_reward(p_day text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_today date := (now() AT TIME ZONE 'UTC')::date;
    v_day date;
    v_last text;
    v_streak int;
    v_new_streak int;
    v_pay jsonb;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'forbidden');
    END IF;
    IF p_day IS NULL OR p_day !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'invalid_day');
    END IF;
    v_day := p_day::date;
    IF v_day < v_today - 1 OR v_day > v_today + 1 THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'day_out_of_window');
    END IF;

    SELECT lastdailyreward, COALESCE(streak, 0) INTO v_last, v_streak
      FROM public.users WHERE uid = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'no_user');
    END IF;
    IF v_last IS NOT NULL AND v_last >= p_day THEN
        RETURN jsonb_build_object('claimed', false, 'already', true);
    END IF;

    v_new_streak := CASE WHEN v_last = to_char(v_day - 1, 'YYYY-MM-DD')
                         THEN v_streak + 1 ELSE 1 END;

    PERFORM set_config('app.progression_allowed', '1', true);
    UPDATE public.users
       SET lastdailyreward = p_day,
           streak = v_new_streak,
           laststudydate = p_day
     WHERE uid = v_uid;

    v_pay := public._pay_xp(v_uid, 15);
    INSERT INTO public.xp_ledger (id, uid, amount, source, balance_after, meta) VALUES ('id_' || substr(gen_random_uuid()::text, 1, 12), v_uid, 15, 'daily_reward', (v_pay ->> 'xp')::bigint, '{}'::jsonb);
    RETURN jsonb_build_object(
        'claimed', true,
        'xp', v_pay -> 'xp',
        'level', v_pay -> 'level',
        'streak', v_new_streak);
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_daily_reward(text) TO authenticated;
CREATE OR REPLACE FUNCTION public.claim_referral_reward(p_invitee text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_invited_by text;
    v_invitee_minutes bigint;
    v_today_count bigint;
    v_pay jsonb;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('paid', false, 'error', 'forbidden');
    END IF;
    IF p_invitee IS NULL OR p_invitee = v_uid THEN
        RETURN jsonb_build_object('paid', false, 'error', 'invalid_invitee');
    END IF;

    SELECT invitedby INTO v_invited_by FROM public.profiles WHERE uid = p_invitee;
    IF NOT FOUND OR v_invited_by IS DISTINCT FROM v_uid THEN
        RETURN jsonb_build_object('paid', false, 'error', 'not_your_invitee');
    END IF;

    SELECT COALESCE(totalfocusminutes, 0) INTO v_invitee_minutes
      FROM public.users WHERE uid = p_invitee;
    IF NOT FOUND OR v_invitee_minutes <= 0 THEN
        RETURN jsonb_build_object('paid', false, 'error', 'invitee_no_focus_yet');
    END IF;

    SELECT count(*) INTO v_today_count
      FROM public.referral_claims
     WHERE inviter_uid = v_uid AND claimed_at >= date_trunc('day', now());
    IF v_today_count >= 10 THEN
        RETURN jsonb_build_object('paid', false, 'error', 'daily_cap');
    END IF;

    INSERT INTO public.referral_claims (invitee_uid, inviter_uid)
    VALUES (p_invitee, v_uid)
    ON CONFLICT (invitee_uid) DO NOTHING;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('paid', false, 'already', true);
    END IF;

    v_pay := public._pay_xp(v_uid, 100);
    INSERT INTO public.xp_ledger (id, uid, amount, source, balance_after, meta) VALUES ('id_' || substr(gen_random_uuid()::text, 1, 12), v_uid, 100, 'invite_referral', (v_pay ->> 'xp')::bigint, jsonb_build_object('invitee', p_invitee));
    RETURN jsonb_build_object('paid', true, 'xp', v_pay -> 'xp', 'level', v_pay -> 'level');
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_referral_reward(text) TO authenticated;
CREATE OR REPLACE FUNCTION public.claim_task_reward(p_task_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_today_count bigint;
    v_pay jsonb;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('paid', false, 'error', 'forbidden');
    END IF;
    IF p_task_id IS NULL OR p_task_id = '' THEN
        RETURN jsonb_build_object('paid', false, 'error', 'invalid_task');
    END IF;

    SELECT count(*) INTO v_today_count
      FROM public.task_claims
     WHERE uid = v_uid AND claimed_at >= date_trunc('day', now());
    IF v_today_count >= 20 THEN
        RETURN jsonb_build_object('paid', false, 'error', 'daily_cap');
    END IF;

    INSERT INTO public.task_claims (uid, task_id)
    VALUES (v_uid, p_task_id)
    ON CONFLICT (uid, task_id) DO NOTHING;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('paid', false, 'already', true);
    END IF;

    v_pay := public._pay_xp(v_uid, 10);
    INSERT INTO public.xp_ledger (id, uid, amount, source, balance_after, meta) VALUES ('id_' || substr(gen_random_uuid()::text, 1, 12), v_uid, 10, 'task_completed', (v_pay ->> 'xp')::bigint, jsonb_build_object('task', p_task_id));
    RETURN jsonb_build_object('paid', true, 'xp', v_pay -> 'xp', 'level', v_pay -> 'level');
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_task_reward(text) TO authenticated;
CREATE OR REPLACE FUNCTION public.claim_bounty()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_week text := to_char(date_trunc('week', now()), 'YYYY-MM-DD');
    v_own bigint;
    v_total bigint;
    v_pay jsonb;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'forbidden');
    END IF;

    SELECT COALESCE(weekfocusminutes, 0) INTO v_own
      FROM public.users WHERE uid = v_uid;
    IF NOT FOUND OR v_own <= 0 THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'no_contribution');
    END IF;

    SELECT COALESCE(sum(weekfocusminutes), 0) INTO v_total
      FROM public.users WHERE weekstart = v_week;
    IF v_total < 60000 THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'target_not_met',
                                   'week_minutes', v_total);
    END IF;

    INSERT INTO public.bounty_claims (uid, week_date)
    VALUES (v_uid, v_week)
    ON CONFLICT (uid, week_date) DO NOTHING;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('claimed', false, 'already', true);
    END IF;

    PERFORM set_config('app.progression_allowed', '1', true);
    UPDATE public.users SET blackholeclaimedweek = v_week WHERE uid = v_uid;

    v_pay := public._pay_xp(v_uid, 1000);
    INSERT INTO public.xp_ledger (id, uid, amount, source, balance_after, meta) VALUES ('id_' || substr(gen_random_uuid()::text, 1, 12), v_uid, 1000, 'black_hole_weekly_bounty', (v_pay ->> 'xp')::bigint, jsonb_build_object('week', v_week));
    RETURN jsonb_build_object('claimed', true, 'xp', v_pay -> 'xp', 'level', v_pay -> 'level');
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_bounty() TO authenticated;
CREATE OR REPLACE FUNCTION public.admin_set_xp(
    p_user_id text,
    p_xp bigint,
    p_level bigint DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_level bigint := public.level_for_xp(COALESCE(p_xp, 0));
    v_old bigint := 0;
BEGIN
    IF NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    PERFORM set_config('app.progression_allowed', '1', true);
    SELECT COALESCE(xp, 0) INTO v_old FROM public.users WHERE uid = p_user_id;

    UPDATE public.users SET xp = p_xp, level = v_level WHERE uid = p_user_id;
    UPDATE public.profiles SET xp = p_xp, level = v_level WHERE uid = p_user_id;

    IF p_xp - v_old <> 0 THEN
        INSERT INTO public.xp_ledger (id, uid, amount, source, balance_after, meta) VALUES ('id_' || substr(gen_random_uuid()::text, 1, 12), p_user_id, p_xp - v_old, 'admin_set', p_xp, jsonb_build_object('derived_level', v_level));
    END IF;

    RETURN jsonb_build_object('success', true, 'xp', p_xp, 'level', v_level);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_set_xp(text, bigint, bigint) TO authenticated;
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

    INSERT INTO public.xp_ledger (id, uid, amount, source, balance_after, meta) VALUES ('id_' || substr(gen_random_uuid()::text, 1, 12), v_uid, v_xp, 'time_chest', v_new_xp, jsonb_build_object('chest', p_chest_index, 'fleet', p_fleet_id));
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
CREATE OR REPLACE FUNCTION public.grant_challenge_reward(
    p_challenge_id text,
    p_winner_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_ch public.challenges%ROWTYPE;
    v_user public.users%ROWTYPE;
    v_new_xp bigint;
    v_level bigint;
    v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;

    SELECT * INTO v_ch
    FROM public.challenges
    WHERE id = p_challenge_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_challenge');
    END IF;

    IF NOT public.is_admin_user()
       AND v_uid <> v_ch.challengerid AND v_uid <> v_ch.challengedid THEN
        RAISE EXCEPTION 'forbidden';
    END IF;
    IF p_winner_id <> v_ch.challengerid AND p_winner_id <> v_ch.challengedid THEN
        RAISE EXCEPTION 'invalid_winner';
    END IF;

    IF v_ch.status <> 'completed' THEN
        RETURN jsonb_build_object('success', false, 'error', 'not_completed');
    END IF;
    IF v_ch.winnerid <> p_winner_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'not_winner');
    END IF;
    IF v_ch.rewardclaimedat IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'already_rewarded');
    END IF;

    SELECT * INTO v_user
    FROM public.users
    WHERE uid = p_winner_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_user');
    END IF;

    -- Direct XP payment (100), mirroring claim_time_chest: bypasses the
    -- grant_xp source allowlist, which has never contained 'challenge_win'.
    v_new_xp := COALESCE(v_user.xp, 0) + 100;
    v_level := public.level_for_xp(v_new_xp);

    PERFORM set_config('app.progression_allowed', '1', true);

    UPDATE public.users
    SET xp = v_new_xp,
        level = v_level,
        lastxpupdate = v_now,
        lastforcedgrantat = v_now,
        coins = COALESCE(coins, 0) + 50,
        badges = CASE WHEN badges @> '["challenge_champ"]'::jsonb
                      THEN badges ELSE COALESCE(badges, '[]'::jsonb) || '["challenge_champ"]'::jsonb END,
        challengechampexpiry = v_now + 7 * 24 * 60 * 60 * 1000
    WHERE uid = p_winner_id;

    UPDATE public.profiles
    SET xp = v_new_xp,
        level = v_level,
        badges = CASE WHEN badges @> '["challenge_champ"]'::jsonb
                      THEN badges ELSE COALESCE(badges, '[]'::jsonb) || '["challenge_champ"]'::jsonb END
    WHERE uid = p_winner_id;

    INSERT INTO public.xp_ledger (id, uid, amount, source, balance_after, meta) VALUES ('id_' || substr(gen_random_uuid()::text, 1, 12), p_winner_id, 100, 'challenge_win', v_new_xp, jsonb_build_object('challenge', p_challenge_id, 'coins', 50));
    UPDATE public.challenges
    SET rewardclaimedat = v_now
    WHERE id = p_challenge_id;

    RETURN jsonb_build_object('success', true, 'granted', 100, 'xp', v_new_xp, 'level', v_level);
END;
$$;

GRANT EXECUTE ON FUNCTION public.grant_challenge_reward(text, text) TO authenticated;

-- =========================================================================
-- Rollback: subtract everything granted after a timestamp, atomically logs
-- one compensating row so the ledger keeps reconciling with users.xp.
-- Operator workflow after a cheating wave:
--   SELECT public.rollback_xp_to('<uid>', '<wave-start>'::timestamptz);
--   SELECT public.rollback_xp_to(NULL, '<wave-start>'::timestamptz); -- everyone (uid NULL = all users)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.rollback_xp_to(p_uid text, p_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_row record;
    v_now_xp bigint;
    v_new_xp bigint;
    v_level bigint;
    v_delta bigint;
    v_affected int := 0;
BEGIN
    IF NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    PERFORM set_config('app.progression_allowed', '1', true);

    FOR v_row IN
        SELECT DISTINCT uid AS target_uid
          FROM public.xp_ledger
         WHERE created_at > p_at
           AND (p_uid IS NULL OR uid = p_uid)
           AND source <> 'rollback'
    LOOP
        SELECT COALESCE(sum(amount), 0) INTO v_delta
          FROM public.xp_ledger
         WHERE uid = v_row.target_uid
           AND created_at > p_at
           AND source <> 'rollback';

        IF v_delta = 0 THEN
            CONTINUE;
        END IF;

        SELECT COALESCE(xp, 0) INTO v_now_xp
          FROM public.users WHERE uid = v_row.target_uid FOR UPDATE;
        IF NOT FOUND THEN
            CONTINUE;
        END IF;

        v_new_xp := GREATEST(v_now_xp - v_delta, 0);
        v_level := public.level_for_xp(v_new_xp);

        UPDATE public.users SET xp = v_new_xp, level = v_level
         WHERE uid = v_row.target_uid;
        UPDATE public.profiles SET xp = v_new_xp, level = v_level
         WHERE uid = v_row.target_uid;

        INSERT INTO public.xp_ledger (id, uid, amount, source, balance_after, meta)
        VALUES (
            'id_' || substr(gen_random_uuid()::text, 1, 12),
            v_row.target_uid,
            -(v_now_xp - v_new_xp),
            'rollback',
            v_new_xp,
            jsonb_build_object('to', p_at)
        );

        v_affected := v_affected + 1;
    END LOOP;

    RETURN jsonb_build_object('success', true, 'affected_users', v_affected);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rollback_xp_to(text, timestamptz) TO authenticated;
