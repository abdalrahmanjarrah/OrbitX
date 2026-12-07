-- Reset notifications RLS policies (support-reply notifications silently lost).
--
-- Symptom: admin support replies stopped notifying ticket owners (last
-- successful support_reply row: 2026-09-16). Live probe (2026-12-07): EVERY
-- authenticated insert into public.notifications is rejected with 42501
-- "violates row-level security policy" — minimal rows, admin token, self or
-- other recipient, with or without senderid. The intended INSERT policy from
-- 20260909000000 (rel_insert_any_notifications: auth.uid() IS NOT NULL) is
-- evidently NOT in effect on the live database (policy drift between the
-- migration files and the applied state). The client swallows the failure
-- (.catch(() => {})), so replies looked delivered while the notification
-- never reached the server.
--
-- Fix: drop ALL existing policies on the table (whatever drifted there) and
-- recreate the intended set, idempotently:
--   INSERT — any authenticated user (challenges/support notify other users)
--   SELECT/UPDATE/DELETE — mailbox owner or admin only

DO $$
DECLARE
    v_policy record;
BEGIN
    FOR v_policy IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'notifications'
    LOOP
        EXECUTE format('DROP POLICY %I ON public.notifications', v_policy.policyname);
    END LOOP;
END $$;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;

CREATE POLICY "rel_insert_any_notifications"
    ON public.notifications FOR INSERT
    WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "rel_sel_own_notifications"
    ON public.notifications FOR SELECT
    USING (auth.uid()::text = recipientid OR public.is_admin_user());

CREATE POLICY "rel_upd_own_notifications"
    ON public.notifications FOR UPDATE
    USING (auth.uid()::text = recipientid OR public.is_admin_user())
    WITH CHECK (auth.uid()::text = recipientid OR public.is_admin_user());

CREATE POLICY "rel_del_own_notifications"
    ON public.notifications FOR DELETE
    USING (auth.uid()::text = recipientid OR public.is_admin_user());
