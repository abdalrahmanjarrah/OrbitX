-- Fix room presence RLS for relational rooms:
--   rooms/{roomId}/participants/{uid} (heartbeat docs in public.documents)
--
-- Phase 84 (20261205000000) checked membership with doc_field_contains(),
-- which reads public.documents. But new rooms live in the relational
-- public.rooms table (participants JSONB column), so the check was always
-- false for new rooms -> every heartbeat got 403 -> other clients' ghost
-- sweep removed the user from participants -> kicked out of the round.
--
-- This migration re-creates the INSERT/UPDATE policies accepting membership
-- from EITHER store: legacy documents rooms OR relational public.rooms.
-- DELETE policy is unchanged (re-created only for idempotent re-runs).

DROP POLICY IF EXISTS "ins_room_participants" ON public.documents;
DROP POLICY IF EXISTS "upd_room_participants" ON public.documents;
DROP POLICY IF EXISTS "del_room_participants" ON public.documents;

-- INSERT: only the signed-in user creating their own presence doc, while
-- they are a participant of that room in either store (or admin).
CREATE POLICY "ins_room_participants"
ON public.documents FOR INSERT TO authenticated
WITH CHECK (
    split_part(path, '/', 1) = 'rooms'
    AND split_part(path, '/', 3) = 'participants'
    AND split_part(path, '/', 4) = auth.uid()::text
    AND (
        public.is_admin_user()
        OR public.doc_field_contains(
            'rooms/' || split_part(path, '/', 2),
            'participants',
            auth.uid()::text
        )
        OR EXISTS (
            SELECT 1 FROM public.rooms
            WHERE id = split_part(path, '/', 2)
              AND participants @> to_jsonb(auth.uid()::text)
        )
    )
);

-- UPDATE: same rule (heartbeat refresh uses upsert).
CREATE POLICY "upd_room_participants"
ON public.documents FOR UPDATE TO authenticated
USING (
    split_part(path, '/', 1) = 'rooms'
    AND split_part(path, '/', 3) = 'participants'
    AND split_part(path, '/', 4) = auth.uid()::text
)
WITH CHECK (
    split_part(path, '/', 1) = 'rooms'
    AND split_part(path, '/', 3) = 'participants'
    AND split_part(path, '/', 4) = auth.uid()::text
    AND (
        public.is_admin_user()
        OR public.doc_field_contains(
            'rooms/' || split_part(path, '/', 2),
            'participants',
            auth.uid()::text
        )
        OR EXISTS (
            SELECT 1 FROM public.rooms
            WHERE id = split_part(path, '/', 2)
              AND participants @> to_jsonb(auth.uid()::text)
        )
    )
);

-- DELETE: only the owner (or admin) may remove their own presence doc.
CREATE POLICY "del_room_participants"
ON public.documents FOR DELETE TO authenticated
USING (
    public.is_admin_user()
    OR (
        split_part(path, '/', 1) = 'rooms'
        AND split_part(path, '/', 3) = 'participants'
        AND split_part(path, '/', 4) = auth.uid()::text
    )
);
