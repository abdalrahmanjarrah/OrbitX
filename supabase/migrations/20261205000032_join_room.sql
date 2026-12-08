-- =========================================================================
-- 20261205000032_join_room
--
-- P1-8/P1-9/P2-14 من تدقيق 2026-12-08:
--  - الانضمام كان «معاملة» على نسخة مخبأة (get ثم update تسلسلي بلا قفل)
--    فيعلن النجاح حتى لو رفض الخادم، والغرفة الممتلئة تتجاوز السعة.
--  - إعادة الدخول لمحطة أُفرغت مؤخرًا تفشل لأن الحارس يمنع تغيير
--    emptyAt على المنضم الجديد.
-- الحل: RPC واحدة تقفل صف الغرفة، تفرض السعة الحقيقية والخصوصية
-- (رمز الدخول للغرف الخاصة)، وتصفّر emptyAt ضمن نفس العملية الموثوقة.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.join_room(
    p_room_id text,
    p_code text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_room public.rooms%ROWTYPE;
    v_parts jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;

    SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'not_found');
    END IF;

    v_parts := COALESCE(v_room.participants, '[]'::jsonb);
    IF v_parts @> to_jsonb(v_uid)
       OR v_room.creatorid = v_uid
       OR v_room.hostid = v_uid THEN
        RETURN jsonb_build_object('success', true, 'already', true);
    END IF;

    IF v_room.isprivate
       AND (p_code IS NULL OR v_room.joincode IS NULL OR p_code <> v_room.joincode) THEN
        RETURN jsonb_build_object('success', false, 'error', 'private');
    END IF;

    IF jsonb_array_length(v_parts) >= LEAST(GREATEST(COALESCE(v_room.maxparticipants, 8), 1), 50) THEN
        RETURN jsonb_build_object('success', false, 'error', 'room_full');
    END IF;

    -- Trusted write: bypasses guard_room_update for this transaction only.
    PERFORM set_config('app.room_rpc_allowed', '1', true);
    UPDATE public.rooms
       SET participants = v_parts || to_jsonb(v_uid),
           emptyat = NULL
     WHERE id = p_room_id;

    RETURN jsonb_build_object('success', true, 'already', false);
END;
$$;

GRANT EXECUTE ON FUNCTION public.join_room(text, text) TO authenticated;
