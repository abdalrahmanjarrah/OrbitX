-- Fix the same "old ledger only" RLS bug found in room presence
-- (20261205000001) for the two remaining documents-backed subcollections
-- whose parent rows now live in relational tables:
--
-- 1) rooms/{roomId}/typing/{uid}  (typing indicator, documents-backed)
--    ins_room_typing checked membership via doc_field_contains() on
--    public.documents, but new rooms live in public.rooms -> first typing
--    write got 403 and the indicator never appeared on new rooms.
--
-- 2) fleets/{fleetId}/messages/{id}  (fleet chat, documents-backed)
--    ins_fleet_messages / sel_fleet_messages checked membership via
--    doc_field_contains() on public.documents, but new fleets live in
--    public.fleets (members JSONB) -> sending and reading fleet messages
--    were denied on new fleets.
--
-- Each policy below accepts membership from EITHER store (legacy documents
-- row OR the relational table), keeping the original sender/owner checks.

DROP POLICY IF EXISTS "ins_room_typing" ON public.documents;
DROP POLICY IF EXISTS "sel_fleet_messages" ON public.documents;
DROP POLICY IF EXISTS "ins_fleet_messages" ON public.documents;

-- rooms/{id}/typing/{uid}: the writer themself, and a room member (either store)
CREATE POLICY "ins_room_typing"
ON public.documents FOR INSERT TO authenticated
WITH CHECK (
    split_part(path, '/', 1) = 'rooms'
    AND split_part(path, '/', 3) = 'typing'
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

-- fleets/{id}/messages: fleet members only (either store) or admin
CREATE POLICY "sel_fleet_messages"
ON public.documents FOR SELECT TO authenticated
USING (
    public.is_admin_user()
    OR (
        split_part(path, '/', 1) = 'fleets'
        AND split_part(path, '/', 3) = 'messages'
        AND (
            public.doc_field_contains(
                'fleets/' || split_part(path, '/', 2),
                'members',
                auth.uid()::text
            )
            OR EXISTS (
                SELECT 1 FROM public.fleets
                WHERE id = split_part(path, '/', 2)
                  AND members @> to_jsonb(auth.uid()::text)
            )
        )
    )
);

-- fleets/{id}/messages: member sending as themself (or system)
CREATE POLICY "ins_fleet_messages"
ON public.documents FOR INSERT TO authenticated
WITH CHECK (
    split_part(path, '/', 1) = 'fleets'
    AND split_part(path, '/', 3) = 'messages'
    AND (
        public.doc_field_contains(
            'fleets/' || split_part(path, '/', 2),
            'members',
            auth.uid()::text
        )
        OR EXISTS (
            SELECT 1 FROM public.fleets
            WHERE id = split_part(path, '/', 2)
              AND members @> to_jsonb(auth.uid()::text)
        )
    )
    AND (data->>'userId' = auth.uid()::text OR data->>'userId' = 'system')
);
