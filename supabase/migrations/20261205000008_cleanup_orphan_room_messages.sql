-- Clean orphaned room messages and prevent recurrence.
--
-- Room deletion never deleted room_messages rows (no foreign key), leaving
-- 109 messages across 21 deleted rooms (verified live before cleanup).
-- They are invisible in the UI (queries filter by roomid) but accumulate
-- forever. This migration:
--   1) deletes messages whose room no longer exists,
--   2) adds room_messages.roomid -> rooms(id) ON DELETE CASCADE so future
--      room deletions clean their messages automatically,
--   3) verifies zero orphans remain.

DELETE FROM public.room_messages
WHERE roomid NOT IN (SELECT id FROM public.rooms);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'room_messages_roomid_fkey'
  ) THEN
    ALTER TABLE public.room_messages
      ADD CONSTRAINT room_messages_roomid_fkey
      FOREIGN KEY (roomid) REFERENCES public.rooms(id) ON DELETE CASCADE;
  END IF;
END $$;

SELECT count(*) AS orphan_messages_left
FROM public.room_messages rm
WHERE NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = rm.roomid);
