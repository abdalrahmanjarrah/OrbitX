-- =========================================================================
-- 20261205000034_sweep_room
--
-- P1-10 من تدقيق 2026-12-08: الأعضاء العاديون لا يستطيعون إزالة الأشباح ولا
-- تسليم القيادة (الـ RLS والحارس يرفضان حذف حضور الغير)، فغرفة فيها قائد
-- مغلق التبويب تبقى مليئة بالأشباح والقيادة لا تنتقل أبدًا.
-- الحل: RPC موثوقة تتحقق بنفسها من قدم الحضور (سجلات الحضور في documents)
-- قبل أي إزالة، تنفّذها تحت قفل صف، وتنظّف سجلات الأشباح.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.sweep_room(
    p_room_id text,
    p_remove text[] DEFAULT '{}'::text[],
    p_host text DEFAULT NULL,
    p_reset_timer boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_room public.rooms%ROWTYPE;
    v_parts jsonb;
    v_remaining jsonb;
    v_host text;
    v_u text;
    v_last bigint;
    v_joined bigint;
    v_seen bigint;
    v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
    v_room_updated bigint;
    v_empty boolean;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;

    SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'not_found');
    END IF;

    v_parts := COALESCE(v_room.participants, '[]'::jsonb);
    IF NOT (v_parts @> to_jsonb(v_uid)
            OR v_room.creatorid = v_uid
            OR v_room.hostid = v_uid) THEN
        RETURN jsonb_build_object('success', false, 'error', 'not_member');
    END IF;

    v_room_updated := (extract(epoch FROM COALESCE(v_room.updated_at, now())) * 1000)::bigint;

    -- كل من يطلبه العميل للإزالة يُعاد التحقق منه هنا: لا إزالة لعضو حي.
    FOREACH v_u IN ARRAY COALESCE(p_remove, ARRAY[]::text[]) LOOP
        IF v_u = v_uid THEN
            RAISE EXCEPTION 'cannot_remove_self';
        END IF;
        IF NOT (v_parts @> to_jsonb(v_u)) THEN
            RAISE EXCEPTION 'not_participant';
        END IF;

        SELECT (d.data ->> 'lastSeenAt')::bigint,
               (d.data ->> 'joinedAt')::bigint
          INTO v_last, v_joined
          FROM public.documents d
         WHERE d.path = 'rooms/' || p_room_id || '/participants/' || v_u;

        v_seen := COALESCE(v_last, v_joined);
        IF v_seen IS NULL THEN
            -- بلا سجل حضور: نعتمد آخر نشاط للغرفة كفترة سماح.
            IF v_now - v_room_updated <= 120000 THEN
                RAISE EXCEPTION 'not_stale';
            END IF;
        ELSIF v_now - v_seen <= 120000 THEN
            -- حضور حي: يُسمح فقط بطرد القائد الخامل (بدون تشغيل الجولة ٣٠ دقيقة).
            IF NOT (v_u = v_room.hostid
                    AND v_room.timerstatus = 'idle'
                    AND v_now - v_room_updated > 1800000) THEN
                RAISE EXCEPTION 'not_stale';
            END IF;
        END IF;
    END LOOP;

    v_remaining := v_parts;
    FOREACH v_u IN ARRAY COALESCE(p_remove, ARRAY[]::text[]) LOOP
        v_remaining := v_remaining - v_u;
    END LOOP;
    v_empty := jsonb_array_length(v_remaining) = 0;

    v_host := COALESCE(p_host, v_room.hostid);
    IF v_host IS NOT NULL AND NOT (v_remaining @> to_jsonb(v_host)) THEN
        v_host := v_remaining ->> 0;
    END IF;

    -- Trusted write for this transaction only.
    PERFORM set_config('app.room_rpc_allowed', '1', true);

    UPDATE public.rooms
       SET participants = v_remaining,
           hostid = v_host,
           emptyat = CASE WHEN v_empty THEN v_now ELSE NULL END,
           timerstatus = CASE WHEN p_reset_timer OR v_empty THEN 'idle' ELSE timerstatus END,
           starttime = CASE WHEN p_reset_timer OR v_empty THEN NULL ELSE starttime END
     WHERE id = p_room_id;

    IF array_length(p_remove, 1) > 0 THEN
        DELETE FROM public.documents d
         WHERE d.path IN (
             SELECT 'rooms/' || p_room_id || '/participants/' || u
               FROM unnest(p_remove) AS u
         );
    END IF;

    RETURN jsonb_build_object('success', true, 'host', v_host, 'empty', v_empty,
                              'removed', to_jsonb(COALESCE(p_remove, ARRAY[]::text[])));
END;
$$;

GRANT EXECUTE ON FUNCTION public.sweep_room(text, text[], text, boolean) TO authenticated;
