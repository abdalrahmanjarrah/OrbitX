-- =============================================================================
-- 20261205000043_join_leave_fleet_rpc.sql
--
-- المشكلة (مثبتة حيًا بالشبكة):
--   الانضمام لأسطول من العميل يمرّ بـ upsert على fleets
--   (POST /rest/v1/fleets?on_conflict=id) وسياسة INSERT الحالية
--   (20261205000026) تشترط ownerid = auth.uid() — والصف المرفوع
--   مالكه شخص آخر، فيردّ الخادم 403. طبقة التوافق تبتلع الخطأ محليًا
--   بينما كتابة users.fleetId تنجح، فتتفرق الحقيقة: صف المستخدم
--   يقول «عضو»، وصف الأسطول لا يحتويه — وعند أول تحديث صفحة يطرده
--   المنطق من الأسطول. نفس فخ __0/41/42__ لكن سياسة UPDATE هنا
--   للأعضاء فقط، فاستثناء الوجود وحده لا يكفي.
--
-- الحل: RPC ذريتان على السيرفر (نفس نمط join_room/leave_room):
--   join_fleet: قفل صف المستخدم والأسطول، تحقق سعة ١٠، مغادرة
--     الأسطول السابق (تسليم قيادة/حذف عند الفراغ)، إضافة العضو،
--     ثم users.fleetid — كلها بمعاملة واحدة.
--   leave_fleet: إزالة العضو + تسليم القيادة لاول نائب متبقٍّ أو
--     أقدم عضو، حذف الأسطول عند آخر مغادر، وتصفير users.fleetid.
-- =============================================================================

CREATE OR REPLACE FUNCTION public._fleet_remove_member(p_uid text, p_fleet_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_fleet public.fleets%ROWTYPE;
    v_remaining jsonb;
    v_coadmins jsonb;
    v_owner text;
    v_heir text;
BEGIN
    SELECT * INTO v_fleet FROM public.fleets WHERE id = p_fleet_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    v_remaining := COALESCE(v_fleet.members, '[]'::jsonb) - p_uid;
    v_coadmins := COALESCE(v_fleet.coadmins, '[]'::jsonb) - p_uid;

    IF jsonb_array_length(v_remaining) = 0 THEN
        DELETE FROM public.fleets WHERE id = p_fleet_id;
        RETURN;
    END IF;

    v_owner := v_fleet.ownerid;
    IF v_fleet.ownerid = p_uid THEN
        SELECT e INTO v_heir
          FROM jsonb_array_elements_text(v_coadmins) e
         WHERE v_remaining @> to_jsonb(e)
         LIMIT 1;
        IF v_heir IS NULL THEN
            v_heir := v_remaining ->> 0;
        END IF;
        v_owner := v_heir;
    END IF;

    UPDATE public.fleets
       SET members = v_remaining,
           coadmins = v_coadmins,
           ownerid = v_owner
     WHERE id = p_fleet_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public._fleet_remove_member(text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.join_fleet(p_fleet_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_current text;
    v_fleet public.fleets%ROWTYPE;
    v_members jsonb;
    v_already boolean;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;

    -- Trusted write: guard_fleet_update must not revert membership moves.
    PERFORM set_config('app.progression_allowed', '1', true);

    SELECT fleetid INTO v_current FROM public.users WHERE uid = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_user');
    END IF;

    SELECT * INTO v_fleet FROM public.fleets WHERE id = p_fleet_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_fleet');
    END IF;

    v_members := COALESCE(v_fleet.members, '[]'::jsonb);
    v_already := v_members @> to_jsonb(v_uid);

    IF NOT v_already AND jsonb_array_length(v_members) >= 10 THEN
        RETURN jsonb_build_object('success', false, 'error', 'fleet_full');
    END IF;

    IF v_current IS NOT NULL AND v_current <> p_fleet_id THEN
        PERFORM public._fleet_remove_member(v_uid, v_current);
    END IF;

    IF NOT v_already THEN
        UPDATE public.fleets
           SET members = v_members || to_jsonb(v_uid)
         WHERE id = p_fleet_id;
    END IF;

    UPDATE public.users SET fleetid = p_fleet_id WHERE uid = v_uid;

    RETURN jsonb_build_object('success', true, 'already', v_already);
END;
$$;

GRANT EXECUTE ON FUNCTION public.join_fleet(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.leave_fleet()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_current text;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;

    PERFORM set_config('app.progression_allowed', '1', true);

    SELECT fleetid INTO v_current FROM public.users WHERE uid = v_uid FOR UPDATE;
    IF NOT FOUND OR v_current IS NULL THEN
        RETURN jsonb_build_object('success', true, 'already', true);
    END IF;

    PERFORM public._fleet_remove_member(v_uid, v_current);

    UPDATE public.users SET fleetid = NULL WHERE uid = v_uid;

    RETURN jsonb_build_object('success', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.leave_fleet() TO authenticated;

-- -----------------------------------------------------------------------------
-- التحقق بعد التطبيق: سجّل بحساب غير عضو، انضم لأي أسطول، حدّث الصفحة —
-- يجب أن تبقى داخل الأسطول ويظهر اسمك بقائمة أعضائه على السيرفر:
--   SELECT members FROM public.fleets WHERE id = '<fleet-id>';
--   SELECT fleetid FROM public.users WHERE uid = '<uid>';
-- -----------------------------------------------------------------------------
