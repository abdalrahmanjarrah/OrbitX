-- =============================================================================
-- 20261205000049_image_upload_guards.sql
--
-- حماية الرفع: الصور تُرفع كـ data-URL (أفاتار/معرض) — العميل يعيد
-- ترميزها JPEG عبر الكانفس أصلًا، لكن أي عميل معدّل يقدر يتجاوز.
-- قيود صيغة على السيرفر (NOT VALID = صفوف قديمة مستثناة):
--   exhibitions.url: data:image/jpeg;base64,... فقط (رفع المعرض
--     يمرّ بالكانفس دائمًا).
--   users/profiles photourl: data:image/jpeg;base64,... أو https://
--     (صور جوجل الخارجية من المصادقة تبقى مسموحة).
-- حدود الطول الموجودة سابقًا (200K/400K) تبقى كما هي.
-- =============================================================================

ALTER TABLE public.exhibitions
    ADD CONSTRAINT exhibitions_url_is_jpeg
    CHECK (url LIKE 'data:image/jpeg;base64,%') NOT VALID;

ALTER TABLE public.users
    ADD CONSTRAINT users_photo_is_jpeg
    CHECK (photourl IS NULL OR photourl LIKE 'data:image/jpeg;base64,%' OR photourl LIKE 'https://%') NOT VALID;

ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_photo_is_jpeg
    CHECK (photourl IS NULL OR photourl LIKE 'data:image/jpeg;base64,%' OR photourl LIKE 'https://%') NOT VALID;
