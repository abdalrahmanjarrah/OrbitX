# دليل الاستمرار (HANDOFF) — OrbitX

> هذا الملف كتبه الذكاء الاصطناعي في جلسات العمل حتى يستطيع أي دردشة جديدة
> (session جديدة) أن تكمّل من حيث توقّفنا **بدون** أن يشرح المستخدم كل شيء من الأول.
> اقرأه كاملاً أول ما تفتح الدردشة، وبعد آخر جلسة **حدّثه** حتى يبقى محدَّث دائماً.

---

## 1. مين المستخدم؟ (الأهم للتواصل)

- الاسم: **عبدالرحمن (Abdalrahman)** — يتكلم **عربي عامي شام/أردني** (اللهجة العامية).
- **مبتدئ تماماً** في البرمجة والأمن السيبراني والشبكات. يضايقه الشرح الطويل التقني والمكرر.
- يفضّل شرحاً بسيطاً بثلاث طبقات ("يعني ×3") — من الأبسط للأعمق — وبلغة بسيطة جداً.
- اسم الجهاز: `abdalrahmanPC` / البيئة `oem` — واجهة **Cinnamon**، طرفية **gnome-terminal**.
- يفضّل أن نتعامل كـ"مهندس منتج" — نفكّر وننفّذ وحدنا بأسلوب احترافي، ونفسّر له النتيجة بلغة بسيطة، **بدون** سؤاله تفاصيل تقنية كثيرة.
- **قاعدة مهمة**: آخر كل مهمة، حدّث ملف `ماذا-حدث.md` باللغة البسيطة، واشرح له "ما المشكلة؟ ليش عملتها؟ إيش يستفيد؟".

---

## 2. ما هو المشروع؟

**OrbitX** — تطبيق "دراسة وتركيز" (تطبيق بواجهة ويب) بنكهة فضائية/كونية سينمائية:
- يسجّل جلسات تركيز (Focus) ويجمع نقاط خبرة (XP) ومستويات ورتب وأوسمة.
- فيه أساطيل (flotillas) من المستخدمين، لوحة متصدرين، تحديات، واجهة عربية.
- مشروع React + Vite + TypeScript + Supabase (JSONB + RLS). مبني أيضاً على React Three Fiber.
- **المرجع الرسمي الحالي**: مجلد المشروع على القرص هو `OrbitX-source/` (وليس `OrbitX` أو `OrbitX-new` الأقدم).

---

## 3. Git/GitHub — الحالة الحالية (مهم — تحقق قبل أي رفع!)

### الوضع الحالي الصحيح (القاعدة الذهبية الآن)
- **`OrbitX-source/` هو repo مستقل مربوط مباشرة بالـ repo الرسمي**:
  `origin` → `https://github.com/abdalrahmanjarrah/OrbitX.git` — فرع `main`. **هذا هو الهدف الوحيد الصحيح.**
- أمر الرفع: `git add -A && git commit -m "..." && git push origin main`.
- **ممنوع نهائياً** استعمال أو الرفع إلى الـ repo القديم المشوّه `OrbitX..` (نقطتان).
- المجلد الأب (`New OpenCode Project`) يعامله git كمساحة عمل بمشاريع متعددة — **لا ترفع** تغييرات المشروع من هناك.
- الأخوان `OrbitX` (bundle قديم) و`OrbitX-new` (نسخة قديمة) — خارج العمل النشط؛ تجاهلهما ما لم يطلب المستخدم.

### لماذا تغيّر الوضع (خلفية تاريخية)
- سابقاً كان الـ repo الذي يبني منه الموقع الحي هو `OrbitX..` المشوّه، ورفعنا إليه عبر remote `dotdot` (مع `%2E%2E`) لأن git "يقصّ" النقاط المتتابعة في نهاية الاسم فيتحول `OrbitX..` إلى `OrbitX.`.
- **ملاحظة (منقّحة):** وكيل سابق ظن أن `dotdot` هو ما يجب استخدامه بعدما رفعت `gh workflow` يدوياً عبر الاسم المرمّز — وهذا تسبب بلبلة. حُسم الأمر بعد ذلك بالربط المباشر: الـ repo الحقيقي والصحيح هو **`OrbitX.git`** (بدون نقاط إضافية)، والموقع الحي يُبنى منه.
- أُخرجت أيضاً `.github/workflows/orbitx-deploy.yml` (كان يشغّل على `master` بمسار `OrbitX-source/` ويخالف `pages.yml` الحي)، وحُذف مجلد مكرر متداخل `OrbitX-source/OrbitX-source/`.

### الحساب (GH account)
- الحساب النشط في `gh` يجب أن يكون `abdalrahmanjarrah` (مالك الـ repos).
  - تحقق دائماً: `gh api user --jq .login`.
  - للتبديل إن ظهر آخر: `gh auth switch --user abdalrahmanjarrah`.

---

## 4. الوضع الحي والتشغيل

- **الموقع الحي**: يُبنى عبر `pages.yml` من الفرع `main` في `OrbitX-source`.
- **السيرفر الكامل**: `https://orbitx-server-fz2g.onrender.com/` (React build + server).

---

## 5. آخر حالة عمل (الجلسات الأخيرة)

**أحدث أعمال مكتملة:**
- **نُفّذ سابقاً**: مجرة درب التبانة التفاعلية كواجهة Hero + إصلاح Git/GitHub والرفع الحي.
- **إعادة هيكلة المحطة (stations)**: `sessionEngine.ts` (1,970 سطراً) + `sessionCore.ts` + `stationRepo.ts` فصلت القراءة عن الحلقة وأُضيفت ظروف انعقاد أذكى.
- **حذف ميزة إكمال الجلسة (session completion)**: حُذفت `src/components/sessionCompletion/` (7 ملفات) + `src/hooks/useSessionCompletion.ts` + `src/lib/completionMessages.ts` — الجولة الآن تنتهي بلا نافذة منبثقة (المستخدم طلب إزالتها).
- **مرحلة المعايير 1 (Phase 1 — اكتملت وتم التحقق منها)** بانتظام `tsc` + `vitest` (51 اختباراً) + `build`:
  - إصلاح مسار `/OrbitX../` → `/OrbitX/` في `server.ts:576` و`src/data/systemMapData.ts`.
  - إصلاح التنبيهات (alerts): دالة نقية جديدة `classifyStationMessage` في `sessionCore.ts` (تصنيف presence/distraction حسب `userId === "system"` و`isExitPenalty`)، إهمال تلقائي (8s/5s) وسقف 3 تنبيهات في `sessionEngine.ts`.
  - توحيد الوقت: `toMs()` + `formatSecondsToClock()` + `secondsToWholeMinutes()` في `src/lib/utils.ts` بدل 3 نسخ مكررة.
  - إنشاء `README.md` في جذر المشروع بالعربية.
- **مرحلة المعايير 2 (Phase 2 — جارية)**: تنظيف التوثيق وإعادة كتابة الوثائق القديمة (docs/06 أُعيدت كتابتها بمراجع الهجرات الصحيحة، docs/03 وdocs/07 وDatabase_Schema.md صُحّحت مراجعها، HANDOFF هذا).

---

## 6. قائمة المهام المتبقية / الخطوات التالية (خطة المعايير المرحلية)

خطة تطبيق معايير الكود الـ 27 على كامل الموقع (اختارها المستخدم: "الكل بالمراحل"):
1. **Phase 3**: تقسيم `sessionEngine.ts` (1,970 سطراً) إلى 6 هووكس متماسكة (presence, fuel-leak, XP, challenge, exit, chat) — بنفس السلوك، مع تحقق بعد كل خطوة.
2. **Phase 4**: إنشاء Domain Repos + إعادة ربط الـ 17 ملف (views/components) التي تكتب في Firestore/DB مباشرة (ذوو الكتابة HIGH) عبر `requestXpGrant`/repos — منها `DiscussionsView`, `ProfileView`, `MissionRoleWizard`, `FleetsView`, `SupportView`, `AdminView`.
3. **Phase 5**: معالجة ~94 `catch` صامت (تمريرها لمراقب الأخطاء المركزي) وتقليل أنواع `any` (~400+) في كبار الملفات (`relationalRegistry.ts`, `supabaseAdapter.ts`).
4. **مهام معلّقة من جلسات قديمة** (تحقق من صحتها قبل التنفيذ):
   - secret `REMINDER_URL` في إعدادات الـ repo (تشغيل الـ workflow اليومي) — `server.ts` فيه endpoint جاهز `/api/push/daily-reminder`.
   - تدوير/إبطال مفتاح `service_role` المسرَّب سابقاً من لوحة Supabase (`secrets.env` مضاف لـ `.gitignore`).
   - ترخيص المجرة (PolyForm Noncommercial) — قرار المستخدم.
   - فحص الأخطاء: اقرأ `errors/latest.json` عند بدء كل جلسة وأبلغ المستخدم بأي أخطاء جديدة.

---

## 7. أوامر مفيدة (مرجع سريع)

```bash
# رفع الكود إلى الـ repo الصحيح (OrbitX.git / main — الهدف الوحيد)
git -C "OrbitX-source" status          # تحقق: origin → OrbitX.git, فرع main
git -C "OrbitX-source" remote -v       # يجب ألا يظهر dotdot أو OrbitX..
git -C "OrbitX-source" add -A && git -C "OrbitX-source" commit -m "..." && git -C "OrbitX-source" push origin main

# التحقق من الحساب النشط (يجب أن يكون abdalrahmanjarrah)
gh api user --jq .login

# تشغيل الـ deploy يدوياً (بعد أي رفع للكود الجديد) — الاسم الحقيقي للـ repo هو OrbitX
gh workflow run "Deploy to GitHub Pages" --repo "abdalrahmanjarrah/OrbitX" --ref main

# مراقبة حالة الـ workflows
gh api "repos/abdalrahmanjarrah/OrbitX/actions/runs?per_page=5" \
  --jq '.workflow_runs[] | "\(.name) | \(.status) | \(.conclusion) | \(.head_sha[0:7]) | \(.created_at)"'

# بناء المشروع محلياً للتحقق
cd "OrbitX-source" && npm run build
```

---

## 8. ملاحظات فنية عامة للمشروع

- **التحقق الإلزامي قبل اعتبار أي تعديل منجزاً**: `npx tsc --noEmit` → `npx vitest run` → `npx vite build`.
- الاختبارات الحالية: **51 اختباراً ناجحاً** (في `tests/` — منها `sessionCore.test.ts` بـ 18).
- البناء: `npm run build` (يشمل `vite build` + حزم السيرفر esbuild إلى `dist/server.cjs`).
- بنية البيانات: **Supabase JSONB + RLS**. المخطط الفعلي في `supabase/migrations/` (هجرات متسلسلة؛ `supabaseSchema.sql` القديم حُذف). ملاحظة من README الهجرات: بيئة العمل قد لا تملك صلاحيات DDL، فآخر تطبيق حي مؤكد يكون في الهجرات نفسها.
- **معايير الكود الـ 27** في `معايير-الكود-الاحترافي.md` — تُقرأ وتُطبق على كل كود جديد وقديم.
- الرموز الزخرفية: المشروع يحافظ على جمالية كونية سينمائية، استجابات عالية على كل الشاشات، وبلا حلقة عروض infinite أو تسريب ذاكرة.