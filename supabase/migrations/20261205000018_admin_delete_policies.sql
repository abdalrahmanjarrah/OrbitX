-- Admin retract/delete policies for broadcast content.
--
-- The admin panel can already INSERT announcements (global_notifications),
-- emergency alerts (admin_alerts) and platform updates (app_updates), but
-- only admin_alerts had a DELETE policy (20260912). Without these, an admin
-- cannot retract a mistaken broadcast — it stays visible to every user.
-- Adds admin-only DELETE on the two missing tables. Idempotent.

DROP POLICY IF EXISTS "rel_admin_del_globals" ON public.global_notifications;

CREATE POLICY "rel_admin_del_globals"
    ON public.global_notifications FOR DELETE
    USING (public.is_admin_user());

DROP POLICY IF EXISTS "rel_admin_del_updates" ON public.app_updates;

CREATE POLICY "rel_admin_del_updates"
    ON public.app_updates FOR DELETE
    USING (public.is_admin_user());
