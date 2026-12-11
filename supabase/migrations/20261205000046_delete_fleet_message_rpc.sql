-- =============================================================================
-- 20261205000046_delete_fleet_message_rpc.sql
--
-- حذف رسائل محادثة الأسطول: المالك/النائب/أدمن الموقع أو صاحب الرسالة
-- نفسها يقدر يحذفها من السيرفر. رسائل الأسطول في documents بمسار
-- fleets/<id>/messages/<msgid> — الحذف عبر RPC موثوقة لأن سياسات
-- documents العامة لا تميّز إدارة الأسطول.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.delete_fleet_message(p_fleet_id text, p_message_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_fleet public.fleets%ROWTYPE;
    v_path text := 'fleets/' || p_fleet_id || '/messages/' || p_message_id;
    v_author text;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;

    SELECT * INTO v_fleet FROM public.fleets WHERE id = p_fleet_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_fleet');
    END IF;

    SELECT data ->> 'userId' INTO v_author FROM public.documents WHERE path = v_path;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_message');
    END IF;

    IF NOT (
        v_author = v_uid
        OR v_fleet.ownerid = v_uid
        OR COALESCE(v_fleet.coadmins, '[]'::jsonb) @> to_jsonb(v_uid)
        OR public.is_admin_user()
    ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;

    DELETE FROM public.documents WHERE path = v_path;

    RETURN jsonb_build_object('success', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_fleet_message(text, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- التحقق بعد التطبيق: كقائد احذف رسالة من محادثة الأسطول — تختفي من
--   الواجهة ومن السيرفر:
--   SELECT count(*) FROM public.documents
--    WHERE path = 'fleets/<fleet-id>/messages/<message-id>'; -- المتوقع 0
-- -----------------------------------------------------------------------------
