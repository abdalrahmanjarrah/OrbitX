-- =========================================================================
-- 20261205000031_leave_room
--
-- P0-4/P0-5 من تدقيق 2026-12-08:
--  - عضو عادي لا يستطيع المغادرة: سياسة rel_rooms_update تشترط بقاءه في
--    الصف بعد إزالة نفسه، والمحوّل يبتلع 42501 ويحفظ محليًا فقط → يرجع
--    للمحطة تلقائيًا عند التحديث.
--  - إغلاق التبويب: الـ beacon يكتب في جدول documents القديم بينما الغرف
--    في public.rooms → العضوية لا تُزال أبدًا.
-- الحل: RPC واحدة موثوقة leave_room تحرّك العضوية على السيرفر تحت قفل
-- صف، تخدم زر المغادرة والـ beacon (عبر العامل بمفتاح الخدمة بعد التحقق
-- من التوكن)، وتكتب رسالة الخروج بنفسها فلا يمنع فشلها المغادرة.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1) حارس الغرف: استثناء RPC موثوقة (العلم محلي للمعاملة).
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_room_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_added text[];
    v_removed text[];
    v_was_member boolean;
BEGIN
    IF v_uid IS NULL OR public.is_admin_user() THEN
        RETURN NEW;
    END IF;

    -- Trusted RPCs (leave_room/join_room/sweep_room) do the membership
    -- arithmetic under a row lock; direct client writes still guarded.
    IF COALESCE(current_setting('app.room_rpc_allowed', true), '0') = '1' THEN
        RETURN NEW;
    END IF;

    v_was_member := OLD.creatorid = v_uid
                 OR OLD.hostid = v_uid
                 OR OLD.participants @> to_jsonb(v_uid);

    IF NEW.participants IS DISTINCT FROM OLD.participants THEN
        SELECT array_agg(e) INTO v_added
          FROM jsonb_array_elements_text(NEW.participants) e
         WHERE e NOT IN (SELECT jsonb_array_elements_text(OLD.participants));
        SELECT array_agg(e) INTO v_removed
          FROM jsonb_array_elements_text(OLD.participants) e
         WHERE e NOT IN (SELECT jsonb_array_elements_text(NEW.participants));

        IF NOT (OLD.creatorid = v_uid OR OLD.hostid = v_uid) THEN
            IF EXISTS (SELECT 1 FROM unnest(COALESCE(v_added, ARRAY[]::text[])) x WHERE x <> v_uid)
               OR EXISTS (SELECT 1 FROM unnest(COALESCE(v_removed, ARRAY[]::text[])) x WHERE x <> v_uid) THEN
                RAISE EXCEPTION 'participants_forbidden';
            END IF;
        END IF;

        IF jsonb_array_length(NEW.participants) > 50 THEN
            RAISE EXCEPTION 'room_too_large';
        END IF;
    END IF;

    IF NOT v_was_member THEN
        -- Self-join on a public room: participants delta is the ONLY
        -- change allowed (plus updated_at).
        IF (to_jsonb(NEW) - 'participants' - 'updated_at')
           IS DISTINCT FROM (to_jsonb(OLD) - 'participants' - 'updated_at') THEN
            RAISE EXCEPTION 'room_join_only';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_room_update ON public.rooms;
CREATE TRIGGER trg_guard_room_update
    BEFORE UPDATE ON public.rooms
    FOR EACH ROW EXECUTE FUNCTION public.guard_room_update();

-- -------------------------------------------------------------------------
-- 2) leave_room: إزالة ذاتية + تسليم القيادة + emptyAt + رسالة خروج.
--    p_uid يُقبل فقط من مفتاح الخدمة (عامل إغلاق التبويب).
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.leave_room(
    p_room_id text,
    p_uid text DEFAULT NULL,
    p_message text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_room public.rooms%ROWTYPE;
    v_remaining jsonb;
    v_host text;
    v_empty boolean;
BEGIN
    IF v_uid IS NULL THEN
        IF p_uid IS NOT NULL AND auth.role() = 'service_role' THEN
            v_uid := p_uid;
        ELSE
            RETURN jsonb_build_object('success', false, 'error', 'forbidden');
        END IF;
    END IF;

    SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'missing', true);
    END IF;

    v_remaining := COALESCE(v_room.participants, '[]'::jsonb) - v_uid;
    v_empty := jsonb_array_length(v_remaining) = 0;

    v_host := v_room.hostid;
    IF (v_room.hostid = v_uid OR v_room.creatorid = v_uid) AND NOT v_empty THEN
        v_host := v_remaining ->> 0;
    END IF;

    -- The flag lets this trusted write pass guard_room_update; it is
    -- transaction-local and never reaches the client.
    PERFORM set_config('app.room_rpc_allowed', '1', true);

    UPDATE public.rooms
       SET participants = v_remaining,
           hostid = v_host,
           emptyat = CASE WHEN v_empty
                          THEN (extract(epoch FROM now()) * 1000)::bigint
                          ELSE NULL END,
           timerstatus = CASE WHEN v_empty THEN 'idle' ELSE timerstatus END
     WHERE id = p_room_id;

    IF p_message IS NOT NULL AND NOT v_empty THEN
        INSERT INTO public.room_messages (id, roomid, text, userid, username, userphoto, type, timestamp)
        VALUES ('msg_' || substr(gen_random_uuid()::text, 1, 12),
                p_room_id, p_message, 'system', 'نظام التنبيه', '', 'text',
                (extract(epoch FROM now()) * 1000)::bigint);
    END IF;

    RETURN jsonb_build_object('success', true, 'empty', v_empty);
END;
$$;

GRANT EXECUTE ON FUNCTION public.leave_room(text, text, text) TO authenticated;
