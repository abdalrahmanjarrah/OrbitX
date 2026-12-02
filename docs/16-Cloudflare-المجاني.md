# المرحلة 74 — الانتقال من Render إلى Cloudflare Workers المجاني

## المشكلة
Render كان يسبّب تعباً: نشر بطيء، خدمة تنام وتصحى، واعتماد على سيرفر مدفوع/محدود. جرّبنا بدائل، ومنها Google Cloud Run وCloudflare Containers، بس الأخير محتاج خطة **Workers Paid** حوالي 5$/شهر — وقررنا ما ندفع.

## اللي صار
1. أبقينا نشر **GitHub Pages** شغّال كما هو على `orbitx.study` (نسخة ثابتة احتياطية).
2. أضفنا Worker مجاني يقدّم نفس الواجهة:
   - ي serving ملفات `dist` كصفحات ثابتة.
   - يعترض `/api/*` وينفّذ المنطق مباشرة داخل Cloudflare.
   - يشغّل تذكير كل يوم عبر **Cron Trigger** بدل workflow الـ GitHub.
3. حذفنا workflowRender والـ daily reminder القديمين، لأنهم كانوا يفشلوا بسبب secrets غير موجودة أصلاً.
4. أضفنا workflow جديد `.github/workflows/cloudflare-deploy.yml` ينشر تلقائياً عند كل push على `main`. إذا الـ secrets غير موجودة لسه، يعطي تحذيراً ويتخطى النشر بدل ما يصير أحمر.
5. أعدنا كتابة Web Push داخل Worker بدون مكتبة `web-push` (اللي تحتاج Node)، مستخدمين Web Crypto المدمج توقيع `VAPID` وتشفير `aes128gcm`.

## الخريطة الجديدة
| الملف | وظيفته |
| --- | --- |
| `worker/api.ts` | بوابة الطلبات: `/api/*` + Cron |
| `worker/lib/supabase.ts` | قراءة/كتابة جدول `documents` عبر Supabase REST |
| `worker/lib/push.ts` | توقيع VAPID وتشفير إشعارات المتصفح |
| `worker/lib/jwt.ts` | تحقق احتياطي من Supabase JWT |
| `worker/lib/encoding.ts` | تحويل base64url وbytes |
| `wrangler.jsonc` | إعدادات النشر، الأصول، والـ cron `0 16 * * *` |
| `.github/workflows/cloudflare-deploy.yml` | نشر تلقائي على Cloudflare |

## يعني ×3
- **يعني:** ما عدنا نستأجر صندوق عند Render؛ الموقع صار يركب داخل شبكة Cloudflare نفسها.
- **يعني:** زي ما كان الرندر يستقبل الزيارة ويمرّرها للسيرفر، هون الـ Worker يستقبل الزيارة: إما يعطي ملفاً جاهزاً، أو ينفّذ `/api/...` بنفسه.
- **يعني:** التذكير اليومي صار جزءاً من الـ Worker، فما يحتاج أكثر secret ولا رابط خارجي — Cloudflare يناديه كل يوم الساعة 16:00 UTC.

## قبل أول نشر — لازم تجهّز هذي
### 1) GitHub Secrets
من `Settings → Secrets and variables → Actions` في المستودع:

| الاسم | القيمة |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | توكن من Cloudflare بصلاحية `Workers Scripts:Edit` و`Account Settings:Read` |
| `CLOUDFLARE_ACCOUNT_ID` | `61809bfe01b665e2697b5d86a48ee4ad` |
| `VITE_SUPABASE_URL` | نفس القيمة المستخدمة في Pages |
| `VITE_SUPABASE_ANON_KEY` | نفس القيمة المستخدمة في Pages |
| `VITE_VAPID_PUBLIC_KEY` | نفس القيمة المستخدمة في Pages |

### 2) Worker Secrets
تُضاف مرة واحدة داخل Cloudflare (ما ترفع على GitHub). استخدم Node 22 لأن `wrangler` يحتاجه:

```bash
nvm install 22
nvm use 22
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put VITE_SUPABASE_ANON_KEY
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put VAPID_SUBJECT
npx wrangler secret put DAILY_API_KEY
npx wrangler secret put DAILY_REMINDER_SECRET
```

`VAPID_SUBJECT` يفضل يكون `mailto:بريدك@example.com`. `DAILY_REMINDER_SECRET` اختياري لحماية endpoint اليدوي؛ الـ Cron نفسه ما يحتاجه. توقيت التذكير يُعدَّل من `wrangler.jsonc`، مو من متغير بيئة.

### 3) أول نشر
بعد ما Secrets تصير جاهزة، أي push على `main` يشغّل الـ workflow. أو يدوياً:

```bash
nvm use 22
npm ci
npm run build
npx wrangler deploy
```

الرابط الحي الحالي: **https://orbitx.abdalrahmanjarrah94.workers.dev**

الـ Cron تأكّد بعد النشر: `schedule: 0 16 * * *`، والـ Worker secrets تزامنت من GitHub Secrets. إذا بدك غرف Daily الصوتية تشتغل، لازم تضيف `DAILY_API_KEY` كـ GitHub secret كمان.

## الدومين `orbitx.study`
بدأنا بـ `workers.dev` كما اتفقنا. لاحقاً لو بدك تربط الدومين، بنحوّل Nameservers من Namecheap إلى Cloudflare ونضيف الـ route — الصفحة ما بتنكسر لأن نسخة Pages لسه شغّالة.

## الفحوصات
```bash
npx tsc --noEmit
npx vitest run
npx vite build
```

## حدود مهمة
- Worker ما عنده `fs` ولا Express؛ لذلك منطق السيرفر أعيد كتابته كدوال صغيرة داخل `worker/`.
- `/api/errors/ingest` في Worker يكتب في سجلات Cloudflare بدل ملف `errors/` المحلي (الملفات غير قابلة للكتابة هناك).
- تحديد معدل الطلبات داخل Worker يعمل لكل نسخة (isolate)، مش رقم عالمي — كافي للاستخدام الحالي.
- لو شيء صار غلط، workflow الـ Pages لسه ينشر النسخة الثابتة على `orbitx.study`، ونقدر نوقف الـ Worker workflow بسهولة.
