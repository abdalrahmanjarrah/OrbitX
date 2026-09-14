# OrbitX — مدارك الكونية للدراسة والتركيز

منصة دراسة تفاعلية بموضوع فضائي: محطات تركيز حيّة، تحديات، أساطيل، منافسات أسبوعية، ونظام XP محمي بالخادم.

## التشغيل

```bash
npm install
npm run dev        # تطوير
npm run build      # بناء الإنتاج
npx vitest run     # الاختبارات
```

## البنية (باختصار)

| الطبقة | المكان |
|---|---|
| الواجهات | `src/views/` + `src/components/` |
| منطق المحطات | `src/lib/sessionEngine.ts` + `src/lib/sessionCore.ts` |
| طبقة التخزين الموحّدة للمحطات | `src/lib/stationRepo.ts` |
| نظام النقاط | `src/lib/xpSystem.ts` |
| طبقة قاعدة البيانات (Firestore ↔ Supabase) | `src/supabaseAdapter.ts` + `src/lib/relationalRegistry.ts` |
| هجرات قاعدة البيانات | `supabase/migrations/` |

## المفاهيم الأساسية

- **المحطة (Station)**: غرفة دراسة بحجز `rooms/<id>`، بجولة تركيز + استراحة.
- **الرهان (Bet) ودرع الحماية (Shield)**: تراهن بـ XP قبل الجولة؛ الدرع يمتص عقوبات انصراف التب.
- **XP**: يُمنح فقط عبر `requestXpGrant` (RPC خادمي محصّن) — لا يجوز تعديله من المتصفح مباشرة.
- **التنبيهات/أوامر الحضور**: رسائل النظام (`userId: "system"`) تُصنّف عبر `classifyStationMessage` وتُغلق ذاتياً.

## القواعد الإلزامية

- اقرأ `معايير-الكود-الاحترافي.md` قبل كتابة/تعديل أي كود.
- أي تغيير يجب أن ينجح: `npx tsc --noEmit` ← `npx vitest run` ← `npx vite build`.
- الريبو مرتبط بـ `origin → https://github.com/abdalrahmanjarrah/OrbitX.git` فرع `main`.

## التوثيق

- سجل التغييرات البشرية: `ماذا-حدث.md` (يُحدَّث بعد كل مرحلة).
- وثائق النطاقات: `docs/`.
- خرائط النظام للمستخدمين: `src/data/systemMapData.ts`.