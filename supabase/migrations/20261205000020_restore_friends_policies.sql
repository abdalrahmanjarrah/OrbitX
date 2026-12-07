-- Restore the full friends policy set (live drift found 2026-12-08).
--
-- Probing the live DB showed even plain INSERT into public.friends is
-- rejected (42501), i.e. rel_insert_any_friends from 20260909000000 is not
-- in effect on the deployed database (same drift class as the notifications
-- policies reset in 20261205000015). Friendship writes therefore only ever
-- landed in browser-local fallback storage. This migration recreates the
-- complete intended set idempotently:
--   SELECT — own rows only (user_id = caller)
--   INSERT — any authenticated user (friendship is written both ways)
--   UPDATE — either party (upserts from the client adapter)
--   DELETE — either party (unfriend/decline cleanup from either side)

DROP POLICY IF EXISTS "rel_sel_own_friends" ON public.friends;

CREATE POLICY "rel_sel_own_friends"
    ON public.friends FOR SELECT
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "rel_insert_any_friends" ON public.friends;

CREATE POLICY "rel_insert_any_friends"
    ON public.friends FOR INSERT
    WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "rel_upd_friends" ON public.friends;

CREATE POLICY "rel_upd_friends"
    ON public.friends FOR UPDATE
    USING (auth.uid()::text = user_id OR auth.uid()::text = friend_id)
    WITH CHECK (auth.uid()::text = user_id OR auth.uid()::text = friend_id);

DROP POLICY IF EXISTS "rel_del_own_friends" ON public.friends;
DROP POLICY IF EXISTS "rel_del_friends_either_party" ON public.friends;

CREATE POLICY "rel_del_friends_either_party"
    ON public.friends FOR DELETE
    USING (auth.uid()::text = user_id OR auth.uid()::text = friend_id);
