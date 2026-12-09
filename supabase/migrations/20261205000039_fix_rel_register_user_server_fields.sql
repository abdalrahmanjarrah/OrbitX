-- =============================================================================
-- 20261205000039_fix_rel_register_user_server_fields.sql
--
-- المشكلة (مثبتة حيًا):
--   claim_daily_reward يسجّل اليوم صح على السيرفر، لكن العلامة رجعت
--   2026-12-07 بعد الإصلاح — أي كتابة قديمة كتبت فوقها. السبب:
--   rel_register_user يقبل الحقول التي يملكها السيرفر (نفس قائمة حارس
--   العدّادات التسعة) من مستند المتصفح، وقسم ON CONFLICT يكتب قيم
--   EXCLUDED فوق صف السيرفر. الحارس (guard_user_counters) يرجّع القيم
--   للمستخدم العادي لكنه يستثني الأدمن صراحةً — فأي نسخة متصفح قديمة
--   أو كتابة معاد إرسالها (طابور إعادة المحاولة) تمسح العلامة والسلسلة
--   حتى بعد المطالبة، فتُصرف المكافأة من جديد.
--
-- الحل: نفس دالة 20261205000004 مع سدّ الباب من جهة الخادم:
--   1) تُحذف الحقول التسعة من قائمة المفاتيح المقبولة دائمًا (لكل
--      المتصلين، أدمنًا كان أم لا) — فلا تصل قيمة عميل أصلًا للدالة.
--   2) في ON CONFLICT تُبقى قيم السيرفر الحالية لهذه الحقول دون لمس،
--      حتى لا تصفّرها قيم EXCLUDED الافتراضية (0/NULL).
--   3) نفس الشيء لحقل streak في فرع profiles.
--   كتابات الخادم الشرعية (claim_daily_reward، grant_xp، accept_friend_
--   request...) لا تمرّ من هنا أصلًا وتعمل بالعلم app.progression_allowed.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rel_register_user(
    p_collection text,
    p_uid text,
    p_doc jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_admin boolean := false;
    v_keys text[] := '{}'::text[];
    v_clean jsonb := '{}'::jsonb;
    v_new public.users;
    v_new_p public.profiles;
    v_key text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;

    IF p_uid IS NULL OR p_uid = '' THEN
        p_uid := v_uid;
    END IF;

    IF p_uid <> v_uid AND NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    v_admin := public.is_admin_user();

    -- ---------- مقبولات users (بدون xp/level/coins/hearts/role) ----------
    IF p_collection = 'users' THEN
        v_keys := ARRAY[
            'uid','displayname','email','photourl','bio','missionrole',
            'completedwizard','dailyfocustarget','inventory','items',
            'equippeditems','badges','friendscount','banned','currentactivity',
            'streak','lastactivetime','lastactivedate','lastdailyreward',
            'laststudydate','totalfocustime','totalfocusminutes','focussessions',
            'totalfocussessions','fleetid','fleetinvites','challengewins',
            'challengechampexpiry','isguest','weekstart','weekfocusminutes',
            'weeksessions','blackholeclaimedweek','invitedby','referralsrewarded',
            'timechests','extra'
        ];

        -- الحقول التي يملكها الأدمن فقط: لا يقبلها من مستخدم عادي
        IF NOT v_admin THEN
            v_keys := array_remove(array_remove(v_keys, 'banned'), 'email');
        END IF;

        -- الحقول التي يملكها السيرفر وحده (نفس قائمة guard_user_counters):
        -- لا تُقبل من أي متصل — نسخة متصفح قديمة لا تمسح علامة اليوم أبدًا.
        FOREACH v_key IN ARRAY ARRAY[
            'lastdailyreward','streak','laststudydate','totalfocusminutes',
            'weekstart','weekfocusminutes','blackholeclaimedweek',
            'referralsrewarded','timechests'
        ] LOOP
            v_keys := array_remove(v_keys, v_key);
        END LOOP;

        -- قوّس المفاتيح أولاً: قد يرسل المتصفح displayName بدل displayname
        SELECT jsonb_object_agg(lower(e.k), e.v) INTO v_clean
        FROM jsonb_each(p_doc) AS e(k, v)
        WHERE jsonb_typeof(e.v) <> 'null';

        SELECT jsonb_object_agg(k, v_clean -> k) INTO v_clean
        FROM unnest(v_keys) AS k
        WHERE v_clean ? k;

        -- الإيميل للمستخدم العادي من الهوية الموثّقة (JWT)، لا من المتصفح
        IF NOT v_admin AND (auth.jwt() ->> 'email') IS NOT NULL THEN
            v_clean := v_clean || jsonb_build_object('email', auth.jwt() ->> 'email');
        END IF;

        -- قرّب أي رقم كسري (بعضا الأجهزة يرسل أرقاماً مثل 1788001320891.5)
        SELECT jsonb_object_agg(
                   e.k,
                   CASE
                       WHEN jsonb_typeof(e.v) = 'number' THEN to_jsonb(round((e.v #>> '{}')::numeric))
                       WHEN jsonb_typeof(e.v) = 'string' AND (e.v #>> '{}') ~ '^[+-]?[0-9]+(\.[0-9]+)?$'
                            THEN to_jsonb(round((e.v #>> '{}')::numeric))
                       ELSE e.v
                   END
               ) INTO v_clean
        FROM jsonb_each(v_clean) AS e(k, v)
        WHERE jsonb_typeof(e.v) <> 'null';

        SELECT * INTO v_new
        FROM jsonb_populate_record(NULL::public.users, v_clean);

        INSERT INTO public.users (
            uid, displayname, email, photourl, bio, level, xp, hearts, coins,
            role, missionrole, completedwizard, dailyfocustarget, inventory,
            items, equippeditems, badges, friendscount, banned, currentactivity,
            streak, lastactivetime, lastactivedate, lastdailyreward,
            laststudydate, totalfocustime, totalfocusminutes, focussessions,
            totalfocussessions, fleetid, fleetinvites, challengewins,
            challengechampexpiry, isguest, weekstart, weekfocusminutes,
            weeksessions, blackholeclaimedweek, invitedby, referralsrewarded,
            timechests, extra
        ) VALUES (
            COALESCE(v_new.uid, p_uid),
            COALESCE(v_new.displayname, ''),
            v_new.email,
            v_new.photourl,
            v_new.bio,
            1, 0, 5, 100,
            CASE WHEN v_admin THEN 'admin' ELSE 'user' END,
            v_new.missionrole,
            COALESCE(v_new.completedwizard, false),
            v_new.dailyfocustarget,
            COALESCE(v_new.inventory, '[]'::jsonb),
            COALESCE(v_new.items, '[]'::jsonb),
            COALESCE(v_new.equippeditems, '{}'::jsonb),
            COALESCE(v_new.badges, '[]'::jsonb),
            COALESCE(v_new.friendscount, 0),
            COALESCE(v_new.banned, false),
            v_new.currentactivity,
            COALESCE(v_new.streak, 0),
            v_new.lastactivetime,
            v_new.lastactivedate,
            v_new.lastdailyreward,
            v_new.laststudydate,
            v_new.totalfocustime,
            v_new.totalfocusminutes,
            v_new.focussessions,
            v_new.totalfocussessions,
            v_new.fleetid,
            COALESCE(v_new.fleetinvites, '[]'::jsonb),
            COALESCE(v_new.challengewins, 0),
            v_new.challengechampexpiry,
            COALESCE(v_new.isguest, false),
            v_new.weekstart,
            COALESCE(v_new.weekfocusminutes, 0),
            COALESCE(v_new.weeksessions, 0),
            v_new.blackholeclaimedweek,
            v_new.invitedby,
            COALESCE(v_new.referralsrewarded, '[]'::jsonb),
            v_new.timechests,
            COALESCE(v_new.extra, '{}'::jsonb)
        )
        ON CONFLICT (uid) DO UPDATE SET
            displayname      = COALESCE(EXCLUDED.displayname, public.users.displayname),
            email            = COALESCE(EXCLUDED.email, public.users.email),
            photourl         = COALESCE(EXCLUDED.photourl, public.users.photourl),
            bio              = COALESCE(EXCLUDED.bio, public.users.bio),
            missionrole      = COALESCE(EXCLUDED.missionrole, public.users.missionrole),
            completedwizard  = COALESCE(EXCLUDED.completedwizard, public.users.completedwizard),
            dailyfocustarget = COALESCE(EXCLUDED.dailyfocustarget, public.users.dailyfocustarget),
            inventory        = COALESCE(EXCLUDED.inventory, public.users.inventory),
            items            = COALESCE(EXCLUDED.items, public.users.items),
            equippeditems    = COALESCE(EXCLUDED.equippeditems, public.users.equippeditems),
            badges           = COALESCE(EXCLUDED.badges, public.users.badges),
            friendscount     = COALESCE(EXCLUDED.friendscount, public.users.friendscount),
            banned           = COALESCE(EXCLUDED.banned, public.users.banned),
            currentactivity  = COALESCE(EXCLUDED.currentactivity, public.users.currentactivity),
            -- حقول السيرفر: تبقى كما هي على السيرفر، لا تأتي من العميل أبدًا
            streak           = public.users.streak,
            lastactivetime   = GREATEST(
                                   COALESCE(EXCLUDED.lastactivetime, public.users.lastactivetime),
                                   COALESCE(public.users.lastactivetime, 0)),
            lastactivedate   = COALESCE(EXCLUDED.lastactivedate, public.users.lastactivedate),
            lastdailyreward  = public.users.lastdailyreward,
            laststudydate    = public.users.laststudydate,
            totalfocustime   = COALESCE(EXCLUDED.totalfocustime, public.users.totalfocustime),
            totalfocusminutes = public.users.totalfocusminutes,
            focussessions    = COALESCE(EXCLUDED.focussessions, public.users.focussessions),
            totalfocussessions = COALESCE(EXCLUDED.totalfocussessions, public.users.totalfocussessions),
            fleetid          = COALESCE(EXCLUDED.fleetid, public.users.fleetid),
            fleetinvites     = COALESCE(EXCLUDED.fleetinvites, public.users.fleetinvites),
            challengewins    = COALESCE(EXCLUDED.challengewins, public.users.challengewins),
            challengechampexpiry = COALESCE(EXCLUDED.challengechampexpiry, public.users.challengechampexpiry),
            isguest          = COALESCE(EXCLUDED.isguest, public.users.isguest),
            weekstart        = public.users.weekstart,
            weekfocusminutes = public.users.weekfocusminutes,
            weeksessions     = COALESCE(EXCLUDED.weeksessions, public.users.weeksessions),
            blackholeclaimedweek = public.users.blackholeclaimedweek,
            invitedby        = COALESCE(EXCLUDED.invitedby, public.users.invitedby),
            referralsrewarded = public.users.referralsrewarded,
            timechests       = public.users.timechests,
            extra            = CASE WHEN EXCLUDED.extra IS NOT NULL
                                    THEN COALESCE(public.users.extra, '{}'::jsonb) || EXCLUDED.extra
                                    ELSE public.users.extra END,
            updated_at       = now(),
            role             = CASE WHEN v_admin THEN 'admin' ELSE public.users.role END;

        RETURN jsonb_build_object('success', true, 'uid', p_uid);

    -- ---------------- مقبولات profiles ----------------
    ELSIF p_collection = 'profiles' THEN
        IF NOT EXISTS (SELECT 1 FROM public.users WHERE uid = p_uid) THEN
            INSERT INTO public.users (uid, role)
            VALUES (p_uid, CASE WHEN v_admin THEN 'admin' ELSE 'user' END)
            ON CONFLICT (uid) DO NOTHING;
        END IF;

        v_keys := ARRAY[
            'uid','displayname','photourl','bio','streak','friendscount',
            'banned','currentactivity','lastactivetime','lastactivedate',
            'totalfocussessions','missionrole','badges','extra'
        ];

        -- banned يملكه الأدمن فقط
        IF NOT v_admin THEN
            v_keys := array_remove(v_keys, 'banned');
        END IF;

        -- streak يملكه السيرفر (نفس قائمة الحارس): لا يُقبل من العميل أبدًا
        v_keys := array_remove(v_keys, 'streak');

        -- قوّس المفاتيح أولاً: قد يرسل المتصفح displayName بدل displayname
        SELECT jsonb_object_agg(lower(e.k), e.v) INTO v_clean
        FROM jsonb_each(p_doc) AS e(k, v)
        WHERE jsonb_typeof(e.v) <> 'null';

        SELECT jsonb_object_agg(k, v_clean -> k) INTO v_clean
        FROM unnest(v_keys) AS k
        WHERE v_clean ? k;

        -- قرّب أي رقم كسري قبل التعبئة
        SELECT jsonb_object_agg(
                   e.k,
                   CASE
                       WHEN jsonb_typeof(e.v) = 'number' THEN to_jsonb(round((e.v #>> '{}')::numeric))
                       WHEN jsonb_typeof(e.v) = 'string' AND (e.v #>> '{}') ~ '^[+-]?[0-9]+(\.[0-9]+)?$'
                            THEN to_jsonb(round((e.v #>> '{}')::numeric))
                       ELSE e.v
                   END
               ) INTO v_clean
        FROM jsonb_each(v_clean) AS e(k, v)
        WHERE jsonb_typeof(e.v) <> 'null';

        SELECT * INTO v_new_p
        FROM jsonb_populate_record(NULL::public.profiles, v_clean);

        INSERT INTO public.profiles (
            uid, displayname, photourl, bio, level, xp, role, streak,
            friendscount, banned, currentactivity, lastactivetime,
            lastactivedate, totalfocussessions, missionrole, badges, extra
        ) VALUES (
            COALESCE(v_new_p.uid, p_uid),
            COALESCE(v_new_p.displayname, ''),
            v_new_p.photourl,
            v_new_p.bio,
            1, 0,
            CASE WHEN v_admin THEN 'admin' ELSE 'user' END,
            COALESCE(v_new_p.streak, 0),
            COALESCE(v_new_p.friendscount, 0),
            COALESCE(v_new_p.banned, false),
            v_new_p.currentactivity,
            v_new_p.lastactivetime,
            v_new_p.lastactivedate,
            v_new_p.totalfocussessions,
            v_new_p.missionrole,
            COALESCE(v_new_p.badges, '[]'::jsonb),
            COALESCE(v_new_p.extra, '{}'::jsonb)
        )
        ON CONFLICT (uid) DO UPDATE SET
            displayname      = COALESCE(EXCLUDED.displayname, public.profiles.displayname),
            photourl         = COALESCE(EXCLUDED.photourl, public.profiles.photourl),
            bio              = COALESCE(EXCLUDED.bio, public.profiles.bio),
            -- streak يملكه السيرفر: يبقى كما هو
            streak           = public.profiles.streak,
            friendscount     = COALESCE(EXCLUDED.friendscount, public.profiles.friendscount),
            banned           = COALESCE(EXCLUDED.banned, public.profiles.banned),
            currentactivity  = COALESCE(EXCLUDED.currentactivity, public.profiles.currentactivity),
            lastactivetime   = GREATEST(
                                   COALESCE(EXCLUDED.lastactivetime, public.profiles.lastactivetime),
                                   COALESCE(public.profiles.lastactivetime, 0)),
            lastactivedate   = COALESCE(EXCLUDED.lastactivedate, public.profiles.lastactivedate),
            totalfocussessions = COALESCE(EXCLUDED.totalfocussessions, public.profiles.totalfocussessions),
            missionrole      = COALESCE(EXCLUDED.missionrole, public.profiles.missionrole),
            badges           = COALESCE(EXCLUDED.badges, public.profiles.badges),
            extra            = CASE WHEN EXCLUDED.extra IS NOT NULL
                                    THEN COALESCE(public.profiles.extra, '{}'::jsonb) || EXCLUDED.extra
                                    ELSE public.profiles.extra END,
            updated_at       = now(),
            role             = CASE WHEN v_admin THEN 'admin' ELSE public.profiles.role END;

        RETURN jsonb_build_object('success', true, 'uid', p_uid);

    ELSE
        RAISE EXCEPTION 'unknown_collection';
    END IF;
END;
$$;

-- التأكد من بقاء استدعاء الدالة متاحاً للمسجّلين
GRANT EXECUTE ON FUNCTION public.rel_register_user(text, text, jsonb) TO authenticated;

-- -----------------------------------------------------------------------------
-- التحقق (يُنفَّذ بعد التطبيق بجلسة موثّقة — التطبيق نفسه، لا SQL Editor):
--
--   1) اطلب مكافأة اليوم من البطاقة.
--   2) حدّث الصفحة مرتين وتجوّل بين التبويبات.
--   3) اقرأ من SQL Editor:
--        SELECT lastdailyreward, streak FROM public.users WHERE uid = '<uid>';
--      المتوقع: lastdailyreward = تاريخ اليوم (UTC) ولا يرجع لما قبله أبدًا.
--        SELECT public.get_daily_status(); -- (بجلسة موثّقة: claimedToday = true)
--
--   -- محاولة كتابة قديمة مقصودة (من نافذة المتصفح، بحسابك كأدمن):
--   --   await supabase.rpc('rel_register_user', {
--   --     p_collection: 'users', p_uid: '<uid>',
--   --     p_doc: { lastDailyReward: '2026-12-07', streak: 0 } });
--   -- ثم أعد القراءة: يجب أن تبقى قيم السيرفر كما هي دون تغيير.
-- -----------------------------------------------------------------------------
