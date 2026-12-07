-- Friendship rows need UPDATE (upserts) and symmetric DELETE.
--
-- public.friends has INSERT (any authenticated) and DELETE (own row only)
-- policies from 20260909000000, but NO update policy. The client adapter
-- writes friendship rows via upsert (INSERT ... ON CONFLICT DO UPDATE),
-- which requires an UPDATE policy — every friendship upsert (pending
-- marker, accept, unfriend updates) was rejected server-side and silently
-- fell back to browser-local storage only.
--
-- Friendship is symmetric: either party may update/delete the row that
-- links them. Widens DELETE from own-row-only to either party (unfriend
-- by either side already deletes both directional rows client-side).

DROP POLICY IF EXISTS "rel_upd_friends" ON public.friends;

CREATE POLICY "rel_upd_friends"
    ON public.friends FOR UPDATE
    USING (auth.uid()::text = user_id OR auth.uid()::text = friend_id)
    WITH CHECK (auth.uid()::text = user_id OR auth.uid()::text = friend_id);

DROP POLICY IF EXISTS "rel_del_own_friends" ON public.friends;

CREATE POLICY "rel_del_friends_either_party"
    ON public.friends FOR DELETE
    USING (auth.uid()::text = user_id OR auth.uid()::text = friend_id);
