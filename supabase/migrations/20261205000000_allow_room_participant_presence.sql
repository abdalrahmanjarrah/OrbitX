-- Allow room presence heartbeat docs: rooms/{roomId}/participants/{uid}
-- Root cause: session presence writes this path, but hardening migration had no
-- INSERT/UPDATE/DELETE policy for it, so Supabase RLS rejected writes with 403
-- and the client fell back to local-only storage.

-- INSERT: only the signed-in user can create their own presence doc, and only
-- while they are a participant in that room (or admin).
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
    )
);

-- UPDATE: same as insert (heartbeat refresh uses upsert).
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
    )
);

-- DELETE: only the owner (or admin) may remove their own presence doc.
-- No room-membership requirement so cleanup still works after leaving.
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
