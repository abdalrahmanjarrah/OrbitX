# النسخ الاحتياطي والاستعادة (DevOps — قرار D2)

الخطة المجانية بلا نسخ تلقائي. هذا هو الإجراء اليدوي المعتمد حتى ترقية الخطة.

## أخذ نسخة كاملة

السكربت `scripts/export-backup.mjs` يصدّر كل الجداول الأساسية إلى `backups/backup-<timestamp>.json` (مستثنى من Git) مع Manifest وبصمة SHA-256.

```bash
# من جذر OrbitX-source — مفتاح الخدمة من Supabase Dashboard ← Settings ← API (لا تشاركه بمحادثة)
SUPABASE_URL=https://oqkwqsivajswzjvwnnvn.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
node scripts/export-backup.mjs
```

- بمفتاح الخدمة: تصدير كامل كل الجداول (يتجاوز RLS).
- بالمفتاح العام فقط: فشل صريح لكل جدول مقيّد بالسياسات، والمانيفست يوثّق الأخطاء ويخرج برمز 2 — **لا تعتمد نسخة جزئية كنسخة احتياطية**.
- تحقق بعد كل تشغيل: قارن أعداد الجداول بالمانيفست مقابل صفحة Supabase (الحسابات التقريبية)، واحفظ البصمة.

## الاستعادة (تدريب مخطط — لم يُجرَّب على مشروع جديد بعد)

1. أنشئ مشروع Supabase جديدًا فارغًا.
2. طبّق كل ملفات `supabase/migrations/` بالترتيب على المشروع الجديد.
3. استورد الجداول من ملف JSON بترتيب التبعيات: `users`، `profiles`، `admins`، `site_settings`، ثم `fleets`، `rooms`، `challenges`، `friends`، وأخيرًا `room_messages`، `notifications`، `discussions`، `discussion_replies`، `schedules`، `push_subscriptions`، `chest_cycles`، `referral_claims`، `task_claims`، `bounty_claims`، `documents`.
   - الاستيراد عبر PostgREST upsert دفعات (1000 صف) بمفتاح الخدمة، أو تحويل JSON إلى INSERTs عبر سكربت محلي.
4. شغّل التطبيق ضد المشروع الجديد وتحقّق: عدّادات المستخدمين، دخول الأدمن، ونزال سابق.
5. سجّل نتيجة التدريب هنا بتاريخها.

**حالة التدريب:** التصدير مثبت التشغيل بمفتاح عام جزئيًا (فشل الجداول المقيدة موثّق). التصدير الكامل والاستعادة الكاملة لم يُجرَّبا بعد — بند مفتوح عند المالك (يحتاج مفتاح الخدمة محليًا + مشروعًا جديدًا للتدريب).
