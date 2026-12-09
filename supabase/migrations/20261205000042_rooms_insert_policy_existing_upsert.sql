-- =============================================================================
-- 20261205000042_rooms_insert_policy_existing_upsert.sql
--
-- المشكلة (مثبتة حيًا بالشبكة):
--   غيرُ منشئ المحطة عند الانضمام يُطرد فورًا للرئيسية. السبب:
--   كتابات العميل على صف المحطة تمرّ بـ upsert
--   (POST /rest/v1/rooms?on_conflict=id) وسياسة INSERT الحالية
--   (20261205000026) تشترط creatorid = auth.uid() — والصف المرفوع
--   يحمل منشئًا آخر، فيردّ الخادم 403
--   "new row violates row-level security policy for table rooms"
--   حتى لو الصف موجود والانضمام كان سيعدّل participants فقط.
--   المنشئ نفسه ينجو لأن creatorid = معرّفه.
--
-- الحل: استثناء «الصف موجود أصلًا» مثل 20261205000041:
--   منشئ جديد حقيقي فقط ينشئ صفوفًا جديدة؛ أي مستخدم حقيقي يقدر
--   يرفع upsert لصف موجود — لكن سياسة UPDATE تبقى الحارس الفعلي
--   (خاصة: منشئ/مضيف/عضو/أدمن؛ عامة: أي مسجّل)، فلا اتساع فعليًا
--   للصلاحيات. دالة الوجود SECURITY DEFINER تتجنب تكرار RLS.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.room_exists(p_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_id);
$$;

GRANT EXECUTE ON FUNCTION public.room_exists(text) TO authenticated, anon;

DROP POLICY IF EXISTS "rel_rooms_insert" ON public.rooms;
CREATE POLICY "rel_rooms_insert"
    ON public.rooms FOR INSERT
    WITH CHECK (
        public.is_real_user()
        AND (creatorid = auth.uid()::text OR public.room_exists(id))
    );

-- -----------------------------------------------------------------------------
-- التحقق بعد التطبيق: سجّل بحساب غير المنشئ، ادخل أي محطة عامة —
-- يجب أن تبقى داخلها (لا طرد فوري)، ويظهر اسمك بالأعضاء.
-- -----------------------------------------------------------------------------
