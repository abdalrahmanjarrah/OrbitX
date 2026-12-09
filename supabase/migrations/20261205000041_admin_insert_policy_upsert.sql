-- =============================================================================
-- 20261205000041_admin_insert_policy_upsert.sql
--
-- المشكلة (مثبتة من الكود):
--   ردّ الأدمن على تذكرة دعم أو اقتراح يمرّ عبر updateDoc في طبقة
--   التوافق، وهي تنفّذ upsert (INSERT ... ON CONFLICT DO UPDATE).
--   سياسة INSERT في 20261205000026 تشترط userid = auth.uid()، والصف
--   المرفوع يحمل معرّف صاحب التذكرة/الاقتراح لا معرّف الأدمن —
--   فيرفض Postgres الخادم (42501) حتى لو الصف موجود فعلًا، لأن
--   سياسة INSERT تُفحص قبل حلّ التعارض. العميل يبتلع الخطأ بصمت
--   (applyLocalUpdate) فيبدو الرد وكأنه أُرسل ولا يصل المستخدم أبدًا.
--   سياسة UPDATE أصلًا تسمح للأدمن (is_admin_user) — عدم الاتساق
--   هو الثغرة.
--
-- الحل: استثناء الأدمن بسياستَي INSERT (نفس نمط سياسات UPDATE).
-- المستخدم العادي يبقى مقيدًا بـ userid = نفسه + is_real_user.
-- =============================================================================

DROP POLICY IF EXISTS "rel_owned_insert_tickets" ON public.support_tickets;
CREATE POLICY "rel_owned_insert_tickets"
    ON public.support_tickets FOR INSERT
    WITH CHECK (
        public.is_admin_user()
        OR (userid = auth.uid()::text AND public.is_real_user())
    );

DROP POLICY IF EXISTS "rel_owned_insert_sugg" ON public.suggestions;
CREATE POLICY "rel_owned_insert_sugg"
    ON public.suggestions FOR INSERT
    WITH CHECK (
        public.is_admin_user()
        OR (userid = auth.uid()::text AND public.is_real_user())
    );

-- -----------------------------------------------------------------------------
-- التحقق بعد التطبيق: سجّل كأدمن، ردّ على تذكرة دعم، حدّث الصفحة —
-- الرد يجب أن يبقى (مكتوب على السيرفر) ويظهر لصاحب التذكرة.
-- -----------------------------------------------------------------------------
