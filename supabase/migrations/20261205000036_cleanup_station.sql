-- =========================================================================
-- 20261205000036_cleanup_station
--
-- قاعدتان صريحتان من المالك (2026-12-09):
--  1) أي شخص – وخصوصًا القائد – يبقى في المحطة أكثر من ٣٠ دقيقة وهو ما
--     شغّل الجولة → يُطرَد من المحطة.
--  2) إذا صارت المحطة فاضية → تُحذف بعد ٥ دقائق.
--
-- كانت القواعد تعتمد على JavaScript في التبويب: إذا التبويب تجمد/أُغلق ما
-- ينفّذ شي. هنا dov的矛盾 الدالة على السيرفر مع قفل صف، وتُنادي من العميل عند
-- كل فتح/نبضة. لا تعتمد على ساعة العميل إطلاقًا.
-- =========================================================================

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
    v_last_ms bigint;
    v_idle_ms bigint;
    v_p text;
    v_gone jsonb := '[]'::jsonb;
    v_host text;
    v_empty boolean;
    v_deleted boolean := false;
BEGIN
    SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'missing', true);
    END IF;

    v_parts := COALESCE(v_room.participants, '[]'::jsonb);
    v_last_ms := (extract(epoch FROM COALESCE(v_room.updated_at, now())) * 1000)::bigint;
    v_idle_ms := v_now - v_last_ms;

    -- Rule 2: empty room for more than 5 minutes -> delete it.
    IF jsonb_array_length(v_parts) = 0 THEN
        IF v_room.emptyat IS NOT NULL AND v_now - v_room.emptyat > 300000 THEN
            DELETE FROM public.rooms WHERE id = p_room_id;
            RETURN jsonb_build_object('success', true, 'deleted', true);
        END IF;
        RETURN jsonb_build_object('success', true, 'empty', true, 'emptyat', v_room.emptyat);
    END IF;

    -- Rule 1: leader idle (round not running) for more than 30 minutes.
    v_leader := COALESCE(v_room.hostid, v_room.creatorid);
    IF v_leader IS NOT NULL
       AND v_idle_ms > 1800000
       AND COALESCE(v_room.timerstatus, 'idle') = 'idle'
       AND jsonb_array_length(v_parts) > 1 THEN
        v_gone := v_gone || to_jsonb(v_leader);
        v_parts := v_parts - v_leader;
    END IF;

    v_empty := jsonb_array_length(v_parts) = 0;
    IF v_empty THEN
        -- Keep the room with emptyAt set; rule 2 deletes it after 5 minutes.
        v_host := NULL;
    ELSE
        v_host := COALESCE(v_room.hostid, v_room.creatorid);
        IF NOT (v_parts @> to_jsonb(v_host)) THEN
            v_host := v_parts ->> 0;
        END IF;
    END IF;

    IF v_gone <> '[]'::jsonb OR v_empty THEN
        PERFORM set_config('app.room_rpc_allowed', '1', true);
        UPDATE public.rooms
           SET participants = v_parts,
               hostid = v_host,
               emptyat = CASE WHEN v_empty THEN v_now ELSE NULL END,
               timerstatus = CASE WHEN v_empty THEN 'idle' ELSE timerstatus END
         WHERE id = p_room_id;

        IF jsonb_array_length(v_gone) > 0 THEN
            INSERT INTO public.room_messages (id, roomid, text, userid, username, userphoto, type, timestamp)
            SELECT 'msg_' || substr(gen_random_uuid()::text, 1, 12),
                   p_room_id,
                   '⏱️ تمت إزالة القائد الخامل بعد ٣٠ دقيقة بدون تشغيل الجولة.',
                   'system', 'نظام التنبيه', '', 'text', v_now
             WHERE NOT v_empty;

            DELETE FROM public.documents d
             WHERE d.path IN (
                 SELECT 'rooms/' || p_room_id || '/participants/' || u
                   FROM jsonb_array_elements_text(v_gone) AS u
             );
        END IF;
    END IF;

    RETURN jsonb_build_object('success', true, 'removed', v_gone,
                              'host', v_host, 'empty', v_empty, 'deleted', v_deleted);
END;
$$;

GRANT EXECUTE ON FUNCTION public.cleanup_station(text) TO authenticated;
