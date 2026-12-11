-- =============================================================================
-- 20261205000047_discussion_counter_policies.sql
--
-- المشكلة (مثبتة حيًا):
--   عدّاد الردود يظهر 0 رغم وجود ردود فعلية. إضافة الرد تنجح
--   (صفdiscussion_replies بمعرّف المُعلّق نفسه)، لكن زيادة العدّاد
--   تمرّ بـ upsert على discussions بمعرّف صاحب الموضوع — فيرفضها
--   السيرفر (سياسة INSERT تشترط userid = auth.uid وسياسة UPDATE
--   للمالك/الأدمن فقط) وطبقة التوافق تبتلع الرفض محليًا. نفس الفخ
--   يضرب عدّاد الإعجاب (likesCount/likedBy) عند غير المالك.
--
-- الحل (نفس نمط 000041/000042 + حارس حقول):
--   INSERT: استثناء صف موجود أصلًا (discussion_exists) — الإنشاء
--     الجديد يبقى لصاحبه فقط.
--   UPDATE: فتح النطاق لمستخدم حقيقي، لكن تريغر الحارس يمنع غير
--     المالك/الأدمن من تغيير أي حقل سوى عدّادات التفاعل
--     (repliescount/likescount/likedby/updated_at) ويحفظ extra.
--   إعادة عدّ: repliescount من عدد الصفوف الفعلية، وlikescount
--     من طول likedby — إصلاح الأرقام الحالية الخاطئة.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.discussion_exists(p_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (SELECT 1 FROM public.discussions WHERE id = p_id);
$$;

GRANT EXECUTE ON FUNCTION public.discussion_exists(text) TO authenticated, anon;

DROP POLICY IF EXISTS "rel_owned_insert_generic" ON public.discussions;
CREATE POLICY "rel_owned_insert_generic"
    ON public.discussions FOR INSERT
    WITH CHECK (
        (userid = auth.uid()::text AND public.is_real_user())
        OR (public.is_real_user() AND public.discussion_exists(id))
    );

DROP POLICY IF EXISTS "rel_owned_mutate_generic" ON public.discussions;
CREATE POLICY "rel_owned_mutate_generic"
    ON public.discussions FOR UPDATE
    USING (public.is_real_user() OR public.is_admin_user())
    WITH CHECK (public.is_real_user() OR public.is_admin_user());

CREATE OR REPLACE FUNCTION public.guard_discussion_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_uid text := auth.uid()::text;
BEGIN
    IF v_uid IS NULL
       OR public.is_admin_user()
       OR COALESCE(current_setting('app.progression_allowed', true), '0') = '1'
       OR OLD.userid = v_uid THEN
        RETURN NEW;
    END IF;

    -- Non-owner interaction writes (reply/like counters from a stale
    -- client snapshot): counters may move, nothing else may.
    NEW.extra := OLD.extra;
    IF (to_jsonb(NEW) - 'repliescount' - 'likescount' - 'likedby' - 'updated_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'repliescount' - 'likescount' - 'likedby' - 'updated_at') THEN
        RAISE EXCEPTION 'discussion_fields_locked';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_discussion_update ON public.discussions;
CREATE TRIGGER trg_guard_discussion_update
BEFORE UPDATE ON public.discussions
FOR EACH ROW EXECUTE FUNCTION public.guard_discussion_update();

-- One-time recount from ground truth.
UPDATE public.discussions d
   SET repliescount = (SELECT count(*) FROM public.discussion_replies r WHERE r.discussionid = d.id);

UPDATE public.discussions
   SET likescount = COALESCE(jsonb_array_length(likedby), 0);

-- -----------------------------------------------------------------------------
-- التحقق بعد التطبيق: افتح أي موضوع عليه ردود — عدّاد «ردود» يطابق
--   التعليقات الفعلية، وردّ جديد من غير صاحب الموضوع يرفعه برقم واحد
--   ويثبت بعد الريفرش.
-- -----------------------------------------------------------------------------
