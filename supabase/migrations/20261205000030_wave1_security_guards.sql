-- =========================================================================
-- 20261205000030_wave1_security_guards
--
-- موجة 1 من تدقيق 2026-12-08 (حكم جولة الردود):
--  1) حارس العدّادات كان على UPDATE فقط → حساب جديد يدرج weekstart/
--     weekfocusminutes=60000 ثم يطالب بمكافأة الثقب 1000 XP فورًا.
--  2) مكافأة النزال تُصرف أكثر من مرة (winnerid/rewardclaimedat قابلان
--     للتعديل بعد الاكتمال) والنزال يُكمل مبكرًا.
--  3) claim_task_reward يدفع لأي معرّف وهمي بلا إثبات إنجاز.
--  4) admin_set_xp يقبل XP سالبًا فيُنتج المستوى 0.
--  5) claim_time_chest أعاد نسخة قديمة فوق تحصين 000027 (عضوية الأسطول)
--     لأن 000028 نُسخ من جسم 000010. هنا نعيد الترقيع فوق 000028.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1) حارس العدّادات: يشمل INSERT الآن، ويصفّر القيم الخادمية للصف الجديد.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_user_counters()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_old jsonb;
    v_new jsonb := to_jsonb(NEW);
    k text;
    v_keys text[] := ARRAY[
        'weekfocusminutes', 'totalfocusminutes', 'weekstart',
        'blackholeclaimedweek', 'lastdailyreward', 'referralsrewarded',
        'streak', 'timechests', 'laststudydate'
    ];
    v_zero jsonb := jsonb_build_object(
        'weekfocusminutes', 0,
        'totalfocusminutes', 0,
        'weekstart', NULL,
        'blackholeclaimedweek', NULL,
        'lastdailyreward', NULL,
        'referralsrewarded', '[]'::jsonb,
        'streak', 0,
        'timechests', NULL,
        'laststudydate', NULL
    );
BEGIN
    IF auth.uid() IS NULL
       OR public.is_admin_user()
       OR COALESCE(current_setting('app.progression_allowed', true), '0') = '1' THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        -- لا يُسمح لصف جديد أن يولد بعدّادات خادم جاهزة.
        FOREACH k IN ARRAY v_keys LOOP
            IF v_new ? k THEN
                v_new := jsonb_set(v_new, ARRAY[k], COALESCE(v_zero -> k, 'null'::jsonb));
            END IF;
        END LOOP;
        RETURN jsonb_populate_record(NEW, v_new);
    END IF;

    v_old := to_jsonb(OLD);
    FOREACH k IN ARRAY v_keys LOOP
        IF v_old ? k AND v_new ? k THEN
            v_new := jsonb_set(v_new, ARRAY[k], v_old -> k);
        END IF;
    END LOOP;
    RETURN jsonb_populate_record(NEW, v_new);
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_counters_users ON public.users;
CREATE TRIGGER trg_guard_counters_users
    BEFORE INSERT OR UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.guard_user_counters();

DROP TRIGGER IF EXISTS trg_guard_counters_profiles ON public.profiles;
CREATE TRIGGER trg_guard_counters_profiles
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.guard_user_counters();

-- -------------------------------------------------------------------------
-- 2) النزال: قفل الهوية بعد البدء، منع الإكمال المبكر، وتجميد المكافأة.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_challenge_reward_lock()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_start_ms bigint;
BEGIN
    IF TG_OP <> 'UPDATE'
       OR v_uid IS NULL
       OR public.is_admin_user()
       OR COALESCE(current_setting('app.progression_allowed', true), '0') = '1' THEN
        RETURN NEW;
    END IF;

    -- وقت البداية مجمّد بعد التفعيل (لا نزال بتاريخ بداية مدبّر).
    IF OLD.status <> 'pending' AND NEW.starttime IS DISTINCT FROM OLD.starttime THEN
        RAISE EXCEPTION 'starttime_locked';
    END IF;

    -- النزال المكتمل نهائي: لا تبديل فائز ولا إعادة صرف.
    IF OLD.status = 'completed' THEN
        IF NEW.winnerid IS DISTINCT FROM OLD.winnerid
           OR NEW.rewardclaimedat IS DISTINCT FROM OLD.rewardclaimedat
           OR NEW.completedat IS DISTINCT FROM OLD.completedat
           OR NEW.progressplayer1 IS DISTINCT FROM OLD.progressplayer1
           OR NEW.progressplayer2 IS DISTINCT FROM OLD.progressplayer2 THEN
            RAISE EXCEPTION 'completed_challenge_locked';
        END IF;
        RETURN NEW;
    END IF;

    -- لا إكمال قبل انقضاء مدة النزال.
    IF OLD.status = 'active' AND NEW.status = 'completed' THEN
        v_start_ms := COALESCE(OLD.starttime, OLD.createdat, 0);
        IF (extract(epoch FROM now()) * 1000)::bigint < v_start_ms + (OLD.durationminutes::bigint * 60000) THEN
            RAISE EXCEPTION 'challenge_not_finished_yet';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_challenge_reward_lock ON public.challenges;
CREATE TRIGGER trg_guard_challenge_reward_lock
    BEFORE UPDATE ON public.challenges
    FOR EACH ROW EXECUTE FUNCTION public.guard_challenge_reward_lock();

-- -------------------------------------------------------------------------
-- 3) claim_task_reward: لا يدفع إلا لمهمة موجودة، للمستخدم نفسه، ومكتملة.
-- -------------------------------------------------------------------------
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

    -- إثبات الإنجاز: المهمة موجودة في جدول المستخدم نفسه ومعلّمة مكتملة.
    PERFORM 1 FROM public.schedules
     WHERE id = p_task_id AND userid = v_uid AND completed = true;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('paid', false, 'error', 'task_not_completed');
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

-- -------------------------------------------------------------------------
-- 4) admin_set_xp: XP سالب مرفوض (كان يُنتج المستوى 0).
-- -------------------------------------------------------------------------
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
    v_level bigint;
    v_old bigint := 0;
BEGIN
    IF NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    p_xp := GREATEST(COALESCE(p_xp, 0), 0);
    v_level := public.level_for_xp(p_xp);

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

-- -------------------------------------------------------------------------
-- 5) claim_time_chest: نفس جسم 000028 مع إعادة فحص عضوية الأسطول.
-- -------------------------------------------------------------------------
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
        WHERE id = p_fleet_id AND (ownerid = v_uid OR members @> to_jsonb(v_uid));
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
