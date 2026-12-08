-- =========================================================================
-- 20261205000029_profiles_focus_columns
--
-- P0-1 من تدقيق 2026-12-08: grant_xp (000026/000028) يحدّث أعمدة
-- weekstart/weekfocusminutes/totalfocusminutes على public.profiles،
-- وclaim_referral_reward يقرأ profiles.invitedby، لكن الجدول ما كان فيه
-- هذه الأعمدة إطلاقًا → Postgres 42703 يرجّع المعاملة كلها، أي صفر XP
-- لكل دقيقة تركيز، والثقب الأسود يعرض صفرًا دائمًا (يفلتر على weekStart
-- عبر PROFILES_COLUMNS)، والإحالة مستحيلة.
--
-- الحل: نفس أعمدة public.users (مصدر الحقيقة) تُمرآة إلى profiles
-- مع تعبئة أولية، ثم يعرّضها العميل في relationalRegistry.
-- =========================================================================

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS weekstart         TEXT,
    ADD COLUMN IF NOT EXISTS weekfocusminutes  INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS totalfocusminutes BIGINT,
    ADD COLUMN IF NOT EXISTS invitedby         TEXT;

-- تعبئة أولية من مصدر الحقيقة حتى لا يبدأ الجميع من صفر.
-- (الحارس protect_progression_rel لا يلمس هذه الحقول، وguard_user_counters
-- لا يعمل إلا لطلبات فيها auth.uid، فالسياق هنا آمن.)
UPDATE public.profiles p
   SET weekstart         = u.weekstart,
       weekfocusminutes  = COALESCE(u.weekfocusminutes, 0),
       totalfocusminutes = u.totalfocusminutes,
       invitedby         = u.invitedby
  FROM public.users u
 WHERE u.uid = p.uid
   AND (p.weekstart         IS DISTINCT FROM u.weekstart
     OR p.weekfocusminutes  IS DISTINCT FROM COALESCE(u.weekfocusminutes, 0)
     OR p.totalfocusminutes IS DISTINCT FROM u.totalfocusminutes
     OR p.invitedby         IS DISTINCT FROM u.invitedby);
