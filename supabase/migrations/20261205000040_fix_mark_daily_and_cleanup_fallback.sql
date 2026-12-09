-- =============================================================================
-- 20261205000040_fix_mark_daily_and_cleanup_fallback.sql
--
-- إصلاحان من مراجعة آخر خمس هجرات (2026-12-09):
--
--  1) mark_daily_reward (من 20261205000035): فرع «تصفير العلامة» عند
--     p_day = '' يمكّن أي مستخدم مسجّل من مسح علامة اليوم (صلاحية
--     التنفيذ باقية من 20261205000005)، ثم claim_daily_reward يصرف
--     المكافأة من جديد بلا نهاية (+15 XP في كل دورة). لا يوجد أي
--     مستدعٍ شرعي لهذا الفرع بالعميل — يُحذف نهائيًا. باقي الجسم
--     حرفيًا من 000035.
--
--  2) cleanup_station (من 20261205000037): الخطة الاحتياطية لاختيار
--     القائد التالي كانت `v_parts -> (len-1) ->> 0` — والسهم المزدوج
--     على عنصر نصّي يعطي NULL في Postgres، فيُكتب hostid = NULL بينما
--     المحطة فيها أعضاء، ويعلّق التنظيف بعدها. الصيغة الصحيحة:
--     `v_parts ->> (len-1)`. باقي الجسم حرفيًا من 000037.
-- =============================================================================

-- -------------------------------------------------------------------------
-- 1) mark_daily_reward: بلا فرع تصفير — العلامة لا تُمسح أبدًا من العميل
-- -------------------------------------------------------------------------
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

-- -------------------------------------------------------------------------
-- 2) cleanup_station: نفس 000037 مع إصلاح سهم القائد الاحتياطي فقط
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_station(p_room_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_room public.rooms%ROWTYPE;
    v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
    v_parts jsonb;
    v_leader text;
    v_next text;
    v_last_ms bigint;
    v_idle_ms bigint;
    v_empty boolean;
BEGIN
    SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'missing', true);
    END IF;

    v_parts := COALESCE(v_room.participants, '[]'::jsonb);
    v_last_ms := (extract(epoch FROM COALESCE(v_room.updated_at, now())) * 1000)::bigint;
    v_idle_ms := v_now - v_last_ms;

    -- Empty room for more than 5 minutes -> delete (applies to everyone).
    IF jsonb_array_length(v_parts) = 0 THEN
        IF v_room.emptyat IS NOT NULL AND v_now - v_room.emptyat > 300000 THEN
            DELETE FROM public.rooms WHERE id = p_room_id;
            RETURN jsonb_build_object('success', true, 'deleted', true);
        END IF;
        RETURN jsonb_build_object('success', true, 'empty', true, 'emptyat', v_room.emptyat);
    END IF;

    -- Only the LEADER is subject to the 30-minute idle rule.
    v_leader := COALESCE(v_room.hostid, v_room.creatorid);
    IF v_leader IS NULL
       OR NOT (v_parts @> to_jsonb(v_leader))
       OR v_idle_ms <= 1800000
       OR COALESCE(v_room.timerstatus, 'idle') <> 'idle'
       OR jsonb_array_length(v_parts) < 2 THEN
        RETURN jsonb_build_object('success', true, 'leader_kept', v_leader);
    END IF;

    -- "الذي دخل بعده": latest join time from presence docs, falling back
    -- to the last participant in the array (joins append to the end).
    SELECT d.id INTO v_next
      FROM public.documents d
     WHERE d.path LIKE 'rooms/' || p_room_id || '/participants/%'
       AND d.id <> v_leader
       AND d.id IN (SELECT jsonb_array_elements_text(v_parts))
     ORDER BY (d.data ->> 'joinedAt')::bigint DESC NULLS LAST
     LIMIT 1;
    IF v_next IS NULL THEN
        v_next := v_parts ->> (jsonb_array_length(v_parts) - 1);
    END IF;

    v_parts := v_parts - v_leader;
    v_empty := jsonb_array_length(v_parts) = 0;

    PERFORM set_config('app.room_rpc_allowed', '1', true);
    UPDATE public.rooms
       SET participants = v_parts,
           hostid = CASE WHEN v_empty THEN NULL ELSE v_next END,
           emptyat = CASE WHEN v_empty THEN v_now ELSE NULL END,
           timerstatus = CASE WHEN v_empty THEN 'idle' ELSE timerstatus END,
           updated_at = now()
     WHERE id = p_room_id;

    IF NOT v_empty THEN
        INSERT INTO public.room_messages (id, roomid, text, userid, username, userphoto, type, timestamp)
        VALUES ('msg_' || substr(gen_random_uuid()::text, 1, 12), p_room_id,
                '⏱️ تمت إزالة القائد الخامل بعد ٣٠ دقيقة بدون تشغيل الجولة، وتسلّم القيادة عضو جديد.',
                'system', 'نظام التنبيه', '', 'text', v_now);
    END IF;

    DELETE FROM public.documents d
     WHERE d.path = 'rooms/' || p_room_id || '/participants/' || v_leader;

    RETURN jsonb_build_object('success', true, 'removed', to_jsonb(v_leader),
                              'host', CASE WHEN v_empty THEN NULL ELSE v_next END,
                              'empty', v_empty);
END;
$$;

GRANT EXECUTE ON FUNCTION public.cleanup_station(text) TO authenticated;

-- -----------------------------------------------------------------------------
-- التحقق بعد التطبيق:
--   --mark_daily_reward('', ...) صار يرد invalid_day ولا يمسح العلامة:
--   SELECT public.mark_daily_reward('');  -- (بجلسة موثّقة)
--   SELECT lastdailyreward FROM public.users WHERE uid = '<uid>'; -- لا يتغير
--   -- cleanup_station على محطة قائدها خامل: host الجديد = آخر منضم، لا NULL
-- -----------------------------------------------------------------------------
