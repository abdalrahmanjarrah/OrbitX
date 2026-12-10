-- =============================================================================
-- 20261205000044_set_updated_at_fleets_rooms_challenges.sql
--
-- المشكلة (مثبتة حيًا):
--   مزامنة العميل الدورية تجلب الصفوف WHERE updated_at > lastSync.
--   تريغرز set_updated_at موجودة على users/profiles فقط (000007)،
--   بينما كتابات السيرفر (join_fleet/leave_fleet/_pay_xp للأساطيل،
--   join_room/leave_room/cleanup_station للغرف، تقدّم النزالات)
--   لا تلمس updated_at — فتفوتها المزامنة للأبد:
--   XP الأسطول وتسليم القيادة وعضوية المنضمين الجدد لا تظهر
--   للآخرين إلا بإعادة تحميل كاملة، والقائد الجديد لا يرى أزرار
--   التحكم (الواجهة ترى المالك السابق من اللقطة القديمة).
--
-- الحل: نفس تريغرز 000007 على fleets/rooms/challenges + ختمة
-- واحدة لكل الصفوف الحالية حتى تلتقطها المزامنة فورًا.
-- =============================================================================

DROP TRIGGER IF EXISTS trg_fleets_set_updated_at ON public.fleets;
CREATE TRIGGER trg_fleets_set_updated_at
BEFORE UPDATE ON public.fleets
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_rooms_set_updated_at ON public.rooms;
CREATE TRIGGER trg_rooms_set_updated_at
BEFORE UPDATE ON public.rooms
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_challenges_set_updated_at ON public.challenges;
CREATE TRIGGER trg_challenges_set_updated_at
BEFORE UPDATE ON public.challenges
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- One-time stamp so the next client delta sweep delivers current rows.
UPDATE public.fleets SET updated_at = now();
UPDATE public.rooms SET updated_at = now();
UPDATE public.challenges SET updated_at = now();
