-- =============================================================================
-- 20261205000045_fleet_kick_and_chat_toggle.sql
--
-- 1) kick_fleet_member: الطرد الحالي من العميل يكتب صف الأسطول كاملًا
--    من لقطة محلية قديمة عبر upsert — فيمسح من انضم بعد اللقطة، ولا
--    يصفّر fleetid عند المطرود (يبقى معلقًا). هذه الدالة الذرّية
--    بصلاحية مالك/نائب/أدمن: إزالة من members وcoadmins +
--    تصفير users.fleetid تحت قفل صف.
--
-- 2) chatopen + set_fleet_chat_open: صلاحية فتح/إغلاق محادثة الأسطول
--    للقائد ونائبه (وأدمن الموقع). الكتابة عبر RPC لأن upsert العميل
--    للنائب غير المالك يفشل بسياسة INSERT (نفس فخ 000041/000042).
-- =============================================================================

ALTER TABLE public.fleets
    ADD COLUMN IF NOT EXISTS chatopen BOOLEAN NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.kick_fleet_member(p_fleet_id text, p_member_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_fleet public.fleets%ROWTYPE;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;

    SELECT * INTO v_fleet FROM public.fleets WHERE id = p_fleet_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_fleet');
    END IF;

    IF NOT (v_fleet.ownerid = v_uid OR COALESCE(v_fleet.coadmins, '[]'::jsonb) @> to_jsonb(v_uid) OR public.is_admin_user()) THEN
        RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;

    IF p_member_id = v_fleet.ownerid THEN
        RETURN jsonb_build_object('success', false, 'error', 'cannot_kick_owner');
    END IF;

    PERFORM set_config('app.progression_allowed', '1', true);

    UPDATE public.fleets
       SET members = COALESCE(members, '[]'::jsonb) - p_member_id,
           coadmins = COALESCE(coadmins, '[]'::jsonb) - p_member_id
     WHERE id = p_fleet_id;

    UPDATE public.users SET fleetid = NULL WHERE uid = p_member_id;

    RETURN jsonb_build_object('success', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kick_fleet_member(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_fleet_chat_open(p_fleet_id text, p_open boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_fleet public.fleets%ROWTYPE;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;

    SELECT * INTO v_fleet FROM public.fleets WHERE id = p_fleet_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_fleet');
    END IF;

    IF NOT (v_fleet.ownerid = v_uid OR COALESCE(v_fleet.coadmins, '[]'::jsonb) @> to_jsonb(v_uid) OR public.is_admin_user()) THEN
        RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;

    PERFORM set_config('app.progression_allowed', '1', true);

    UPDATE public.fleets SET chatopen = COALESCE(p_open, true) WHERE id = p_fleet_id;

    RETURN jsonb_build_object('success', true, 'chatOpen', COALESCE(p_open, true));
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_fleet_chat_open(text, boolean) TO authenticated;

-- -----------------------------------------------------------------------------
-- التحقق بعد التطبيق: كقائد/نائب أطرد عضوًا ثم حدّث الصفحة — العضو
-- خارج القائمة وfleetid مصفّر. أغلق المحادثة — مربع الإرسال يتعطل،
-- وافتحها — يعود.
-- -----------------------------------------------------------------------------
