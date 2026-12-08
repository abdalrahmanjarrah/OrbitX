-- Atomic friend-request acceptance.
--
-- Live bug (2026-12-08): a real user accepted a friend request, but the
-- sender's friend row stayed "pending" forever (their friends page read
-- "waiting…" although the request had been accepted). Root cause: the
-- client accept flow is a writeBatch that also increments the OTHER
-- user's friendsCount through rel_register_user — which raises
-- 'forbidden' for any non-admin writing another user's row
-- (p_uid <> auth.uid()). The batch died mid-flight: counts never moved,
-- the accepted notification was never sent, and the sender's row was
-- left pending (or written only to the accepter's local fallback).
--
-- Fix: one SECURITY DEFINER RPC does the whole acceptance atomically —
-- both directional rows, both counters (only on the pending→accepted
-- transition, so retries can't double-count), request-notification
-- deletion, and the accepted notification. Idempotent: a second call
-- returns already_accepted without touching counts again.

CREATE OR REPLACE FUNCTION public.accept_friend_request(
    p_sender text,
    p_recipient text,
    p_notification_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
    v_was_accepted boolean := false;
    v_recipient_name text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;

    IF p_recipient <> v_uid AND NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    IF p_sender IS NULL OR p_sender = '' OR p_recipient IS NULL OR p_recipient = ''
       OR p_sender = p_recipient THEN
        RAISE EXCEPTION 'invalid_pair';
    END IF;

    SELECT EXISTS (
               SELECT 1 FROM public.friends
               WHERE user_id = p_recipient AND friend_id = p_sender
                 AND extra ->> 'status' = 'accepted'
           )
       AND EXISTS (
               SELECT 1 FROM public.friends
               WHERE user_id = p_sender AND friend_id = p_recipient
                 AND extra ->> 'status' = 'accepted'
           )
      INTO v_was_accepted;

    INSERT INTO public.friends (user_id, friend_id, timestamp, extra)
    VALUES
        (p_recipient, p_sender, v_now, '{"status":"accepted"}'::jsonb),
        (p_sender, p_recipient, v_now, '{"status":"accepted"}'::jsonb)
    ON CONFLICT (user_id, friend_id) DO UPDATE
        SET extra = jsonb_set(
                COALESCE(public.friends.extra, '{}'::jsonb),
                '{status}', '"accepted"'::jsonb),
            timestamp = EXCLUDED.timestamp;

    IF NOT v_was_accepted THEN
        UPDATE public.users
           SET friendscount = COALESCE(friendscount, 0) + 1
         WHERE uid IN (p_recipient, p_sender);

        SELECT displayname INTO v_recipient_name
          FROM public.users WHERE uid = p_recipient;

        INSERT INTO public.notifications
            (id, recipientid, senderid, type, content, read, timestamp, extra)
        VALUES
            ('id_' || substr(gen_random_uuid()::text, 1, 12),
             p_sender, p_recipient, 'friend_request_accepted',
             'قبل ' || COALESCE(v_recipient_name, 'شخص')
               || ' طلب صداقتك! أنتم الآن رفقاء في الفضاء. 🚀',
             false, v_now, '{}'::jsonb);
    END IF;

    IF p_notification_id IS NOT NULL AND p_notification_id <> '' THEN
        DELETE FROM public.notifications
         WHERE id = p_notification_id AND recipientid = p_recipient;
    END IF;

    RETURN jsonb_build_object('success', true, 'already_accepted', v_was_accepted);
END;
$$;

GRANT EXECUTE ON FUNCTION public.accept_friend_request(text, text, text) TO authenticated;
