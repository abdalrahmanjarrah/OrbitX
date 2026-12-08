-- Launch hardening (pre-public audit, 2026-12-08).
--
-- Findings addressed (see log phase 181):
--   1. rel_collab_* FOR ALL policies let any signed-in account edit or
--      delete ANY room/fleet/challenge and fabricate completed duels.
--      Replaced with membership-scoped policies + field-level guards.
--   2. grant_xp trusted client-claimed sources (daily/referral/task/
--      afk/bounty). Those now live in dedicated claim RPCs that verify
--      server-side state atomically; grant_xp keeps only focus (derived)
--      and fuel_leak_tick (negative, now cooldown-throttled too,
--      fleet XP floored at 0). Focus minutes are now also credited
--      SERVER-side (weekly/total counters the client used to write).
--   3. rel_register_user accepted economy counters from the client and
--      a doc-supplied uid could target another user's row. A trigger
--      now reverts server-owned counters on non-admin writes without
--      the progression flag, and forces uid = auth.uid() on insert.
--   4. Guests (anonymous JWT) were full members server-side; write
--      policies and claim RPCs now require a real, non-banned user.
--   5. set_admin_pin was executable by anon (PUBLIC grant + null-uid
--      path). Revoked from PUBLIC/anon; the no-JWT path now requires a
--      direct DB session (session_user postgres/supabase_admin).
--   6. doc_old_data leaked any legacy document to anon: revoked.
--   7. World-readable errors/rooms/messages: errors → owner/admin only;
--      rooms/messages → membership-or-public scoped. Private rooms'
--      joincode reads now go through join_room_by_code (definer).
--   8. Sender spoofing: notifications/messages/content inserts require
--      userid/senderid = caller (system messages scoped to room members).
--   9. accept_friend_request now requires an existing pending row and
--      sets the progression flag (counts survive the counters trigger).
--  10. rel_increment bounds, log_error uid forcing, banned checks in
--      grant_xp, mark_daily_reward server-day window, size CHECKs
--      (NOT VALID = applies to new writes only), chat rate trigger.

-- =========================================================================
-- 1) Helpers
-- =========================================================================

CREATE OR REPLACE FUNCTION public.is_not_banned_rel()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT auth.uid() IS NULL
        OR NOT COALESCE(
            (SELECT banned FROM public.users WHERE uid = auth.uid()::text),
            false);
$$;

CREATE OR REPLACE FUNCTION public.is_real_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT auth.uid() IS NOT NULL
       AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
       AND public.is_not_banned_rel();
$$;

GRANT EXECUTE ON FUNCTION public.is_not_banned_rel() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_real_user() TO authenticated;

-- =========================================================================
-- 2) Server-owned counters: client writes are reverted, uid is forced.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.guard_user_counters()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_old jsonb := to_jsonb(OLD);
    v_new jsonb := to_jsonb(NEW);
    k text;
    v_keys text[] := ARRAY[
        'weekfocusminutes', 'totalfocusminutes', 'weekstart',
        'blackholeclaimedweek', 'lastdailyreward', 'referralsrewarded',
        'streak', 'timechests', 'laststudydate'
    ];
BEGIN
    IF auth.uid() IS NOT NULL
       AND NOT public.is_admin_user()
       AND COALESCE(current_setting('app.progression_allowed', true), '0') <> '1' THEN
        FOREACH k IN ARRAY v_keys LOOP
            IF v_old ? k AND v_new ? k THEN
                v_new := jsonb_set(v_new, ARRAY[k], v_old -> k);
            END IF;
        END LOOP;
        NEW := jsonb_populate_record(NEW, v_new);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_counters_users ON public.users;
CREATE TRIGGER trg_guard_counters_users
    BEFORE UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.guard_user_counters();

DROP TRIGGER IF EXISTS trg_guard_counters_profiles ON public.profiles;
CREATE TRIGGER trg_guard_counters_profiles
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.guard_user_counters();

CREATE OR REPLACE FUNCTION public.force_own_uid()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF auth.uid() IS NOT NULL THEN
        NEW.uid := auth.uid()::text;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_force_own_uid_users ON public.users;
CREATE TRIGGER trg_force_own_uid_users
    BEFORE INSERT ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.force_own_uid();

DROP TRIGGER IF EXISTS trg_force_own_uid_profiles ON public.profiles;
CREATE TRIGGER trg_force_own_uid_profiles
    BEFORE INSERT ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.force_own_uid();

-- =========================================================================
-- 3) Rooms: membership-scoped policies + participants guard + join RPC
-- =========================================================================

DROP POLICY IF EXISTS "rel_select_all_rooms" ON public.rooms;
DROP POLICY IF EXISTS "rel_collab_rooms" ON public.rooms;

CREATE POLICY "rel_rooms_select"
    ON public.rooms FOR SELECT
    USING (
        NOT isprivate
        OR creatorid = auth.uid()::text
        OR participants @> to_jsonb(auth.uid()::text)
        OR public.is_admin_user()
    );

CREATE POLICY "rel_rooms_insert"
    ON public.rooms FOR INSERT
    WITH CHECK (creatorid = auth.uid()::text AND public.is_real_user());

CREATE POLICY "rel_rooms_update"
    ON public.rooms FOR UPDATE
    USING (
        creatorid = auth.uid()::text
        OR hostid = auth.uid()::text
        OR participants @> to_jsonb(auth.uid()::text)
        OR NOT isprivate
        OR public.is_admin_user()
    )
    WITH CHECK (
        creatorid = auth.uid()::text
        OR hostid = auth.uid()::text
        OR participants @> to_jsonb(auth.uid()::text)
        OR public.is_admin_user()
    );

CREATE POLICY "rel_rooms_delete"
    ON public.rooms FOR DELETE
    USING (creatorid = auth.uid()::text OR public.is_admin_user());

CREATE OR REPLACE FUNCTION public.guard_room_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_added text[];
    v_removed text[];
    v_was_member boolean;
BEGIN
    IF v_uid IS NULL OR public.is_admin_user() THEN
        RETURN NEW;
    END IF;

    v_was_member := OLD.creatorid = v_uid
                 OR OLD.hostid = v_uid
                 OR OLD.participants @> to_jsonb(v_uid);

    IF NEW.participants IS DISTINCT FROM OLD.participants THEN
        SELECT array_agg(e) INTO v_added
          FROM jsonb_array_elements_text(NEW.participants) e
         WHERE e NOT IN (SELECT jsonb_array_elements_text(OLD.participants));
        SELECT array_agg(e) INTO v_removed
          FROM jsonb_array_elements_text(OLD.participants) e
         WHERE e NOT IN (SELECT jsonb_array_elements_text(NEW.participants));

        IF NOT (OLD.creatorid = v_uid OR OLD.hostid = v_uid) THEN
            IF EXISTS (SELECT 1 FROM unnest(COALESCE(v_added, ARRAY[]::text[])) x WHERE x <> v_uid)
               OR EXISTS (SELECT 1 FROM unnest(COALESCE(v_removed, ARRAY[]::text[])) x WHERE x <> v_uid) THEN
                RAISE EXCEPTION 'participants_forbidden';
            END IF;
        END IF;

        IF jsonb_array_length(NEW.participants) > 50 THEN
            RAISE EXCEPTION 'room_too_large';
        END IF;
    END IF;

    IF NOT v_was_member THEN
        -- Self-join on a public room: participants delta is the ONLY
        -- change allowed (plus updated_at).
        IF (to_jsonb(NEW) - 'participants' - 'updated_at')
           IS DISTINCT FROM (to_jsonb(OLD) - 'participants' - 'updated_at') THEN
            RAISE EXCEPTION 'room_join_only';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_room_update ON public.rooms;
CREATE TRIGGER trg_guard_room_update
    BEFORE UPDATE ON public.rooms
    FOR EACH ROW EXECUTE FUNCTION public.guard_room_update();

CREATE OR REPLACE FUNCTION public.join_room_by_code(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_room public.rooms%ROWTYPE;
BEGIN
    IF NOT public.is_real_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    SELECT * INTO v_room FROM public.rooms WHERE joincode = p_code;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'invalid_code';
    END IF;

    IF NOT (v_room.participants @> to_jsonb(v_uid)) THEN
        IF jsonb_array_length(v_room.participants) >= GREATEST(v_room.maxparticipants, 1) THEN
            RAISE EXCEPTION 'room_full';
        END IF;
        UPDATE public.rooms
           SET participants = participants || to_jsonb(v_uid)
         WHERE id = v_room.id;
    END IF;

    RETURN jsonb_build_object('success', true, 'room_id', v_room.id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.join_room_by_code(text) TO authenticated;

-- =========================================================================
-- 4) Challenges: participant policies + field-level guard
-- =========================================================================

DROP POLICY IF EXISTS "rel_select_challenges" ON public.challenges;
DROP POLICY IF EXISTS "rel_collab_challenges" ON public.challenges;

CREATE POLICY "rel_challenges_select"
    ON public.challenges FOR SELECT
    USING (
        challengerid = auth.uid()::text
        OR challengedid = auth.uid()::text
        OR public.is_admin_user()
    );

CREATE POLICY "rel_challenges_insert"
    ON public.challenges FOR INSERT
    WITH CHECK (
        challengerid = auth.uid()::text
        AND challengerid <> challengedid
        AND public.is_real_user()
    );

CREATE POLICY "rel_challenges_update"
    ON public.challenges FOR UPDATE
    USING (
        challengerid = auth.uid()::text
        OR challengedid = auth.uid()::text
        OR public.is_admin_user()
    )
    WITH CHECK (
        challengerid = auth.uid()::text
        OR challengedid = auth.uid()::text
        OR public.is_admin_user()
    );

CREATE POLICY "rel_challenges_delete"
    ON public.challenges FOR DELETE
    USING (
        challengerid = auth.uid()::text
        OR challengedid = auth.uid()::text
        OR public.is_admin_user()
    );

CREATE OR REPLACE FUNCTION public.guard_challenge_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_expected text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF v_uid IS NOT NULL AND NOT public.is_admin_user() THEN
            IF NEW.challengerid <> v_uid THEN
                RAISE EXCEPTION 'challenger_must_be_self';
            END IF;
            IF NEW.challengedid = NEW.challengerid THEN
                RAISE EXCEPTION 'self_duel_not_allowed';
            END IF;
            NEW.progressplayer1 := 0;
            NEW.progressplayer2 := 0;
            NEW.status := 'pending';
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE below: server RPCs (grant_xp progress, completion rewards)
    -- run with the progression flag or as admin.
    IF v_uid IS NULL
       OR public.is_admin_user()
       OR COALESCE(current_setting('app.progression_allowed', true), '0') = '1' THEN
        RETURN NEW;
    END IF;

    IF NEW.challengerid IS DISTINCT FROM OLD.challengerid
       OR NEW.challengedid IS DISTINCT FROM OLD.challengedid
       OR NEW.durationminutes IS DISTINCT FROM OLD.durationminutes
       OR NEW.createdat IS DISTINCT FROM OLD.createdat THEN
        RAISE EXCEPTION 'challenge_identity_locked';
    END IF;

    IF v_uid NOT IN (OLD.challengerid, OLD.challengedid) THEN
        RAISE EXCEPTION 'not_participant';
    END IF;

    IF NEW.progressplayer1 IS DISTINCT FROM OLD.progressplayer1 THEN
        IF v_uid <> OLD.challengerid THEN
            RAISE EXCEPTION 'progress_side_forbidden';
        END IF;
        IF NEW.progressplayer1 < OLD.progressplayer1
           OR NEW.progressplayer1 - OLD.progressplayer1 > 1440 THEN
            RAISE EXCEPTION 'progress_delta_invalid';
        END IF;
    END IF;

    IF NEW.progressplayer2 IS DISTINCT FROM OLD.progressplayer2 THEN
        IF v_uid <> OLD.challengedid THEN
            RAISE EXCEPTION 'progress_side_forbidden';
        END IF;
        IF NEW.progressplayer2 < OLD.progressplayer2
           OR NEW.progressplayer2 - OLD.progressplayer2 > 1440 THEN
            RAISE EXCEPTION 'progress_delta_invalid';
        END IF;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF OLD.status = 'pending' AND NEW.status IN ('active', 'declined') THEN
            IF v_uid <> OLD.challengedid THEN
                RAISE EXCEPTION 'only_challenged_resolves_invite';
            END IF;
        ELSIF OLD.status = 'active' AND NEW.status = 'completed' THEN
            v_expected := CASE
                WHEN NEW.progressplayer1 > NEW.progressplayer2 THEN OLD.challengerid
                WHEN NEW.progressplayer2 > NEW.progressplayer1 THEN OLD.challengedid
                WHEN NEW.progressplayer1 > 0 THEN 'draw'
                ELSE 'tie'
            END;
            IF NEW.winnerid IS DISTINCT FROM v_expected THEN
                RAISE EXCEPTION 'winner_mismatch';
            END IF;
        ELSE
            RAISE EXCEPTION 'status_transition_invalid';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_challenge_write ON public.challenges;
CREATE TRIGGER trg_guard_challenge_write
    BEFORE INSERT OR UPDATE ON public.challenges
    FOR EACH ROW EXECUTE FUNCTION public.guard_challenge_write();

-- =========================================================================
-- 5) Fleets: membership policies + xp/owner/members guard
-- =========================================================================

DROP POLICY IF EXISTS "rel_collab_fleets" ON public.fleets;

CREATE POLICY "rel_fleets_insert"
    ON public.fleets FOR INSERT
    WITH CHECK (ownerid = auth.uid()::text AND public.is_real_user());

CREATE POLICY "rel_fleets_update"
    ON public.fleets FOR UPDATE
    USING (
        ownerid = auth.uid()::text
        OR coadmins @> to_jsonb(auth.uid()::text)
        OR members @> to_jsonb(auth.uid()::text)
        OR public.is_admin_user()
    )
    WITH CHECK (
        ownerid = auth.uid()::text
        OR coadmins @> to_jsonb(auth.uid()::text)
        OR members @> to_jsonb(auth.uid()::text)
        OR public.is_admin_user()
    );

CREATE POLICY "rel_fleets_delete"
    ON public.fleets FOR DELETE
    USING (ownerid = auth.uid()::text OR public.is_admin_user());

CREATE OR REPLACE FUNCTION public.guard_fleet_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_added text[];
    v_removed text[];
BEGIN
    IF v_uid IS NULL
       OR public.is_admin_user()
       OR COALESCE(current_setting('app.progression_allowed', true), '0') = '1' THEN
        RETURN NEW;
    END IF;

    -- XP moves only via server RPCs (grant_xp / claim_time_chest set the flag).
    IF NEW.xp IS DISTINCT FROM OLD.xp THEN
        RAISE EXCEPTION 'fleet_xp_locked';
    END IF;

    IF NEW.ownerid IS DISTINCT FROM OLD.ownerid THEN
        IF v_uid <> OLD.ownerid THEN
            RAISE EXCEPTION 'owner_change_forbidden';
        END IF;
        IF NOT (NEW.members @> to_jsonb(NEW.ownerid)) THEN
            RAISE EXCEPTION 'new_owner_not_member';
        END IF;
    END IF;

    IF NEW.coadmins IS DISTINCT FROM OLD.coadmins AND v_uid <> OLD.ownerid THEN
        RAISE EXCEPTION 'coadmins_owner_only';
    END IF;

    IF NEW.members IS DISTINCT FROM OLD.members
       AND v_uid <> OLD.ownerid
       AND NOT (OLD.coadmins @> to_jsonb(v_uid)) THEN
        SELECT array_agg(e) INTO v_added
          FROM jsonb_array_elements_text(NEW.members) e
         WHERE e NOT IN (SELECT jsonb_array_elements_text(OLD.members));
        SELECT array_agg(e) INTO v_removed
          FROM jsonb_array_elements_text(OLD.members) e
         WHERE e NOT IN (SELECT jsonb_array_elements_text(NEW.members));
        IF EXISTS (SELECT 1 FROM unnest(COALESCE(v_added, ARRAY[]::text[])) x WHERE x <> v_uid)
           OR EXISTS (SELECT 1 FROM unnest(COALESCE(v_removed, ARRAY[]::text[])) x WHERE x <> v_uid) THEN
            RAISE EXCEPTION 'members_self_only';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_fleet_update ON public.fleets;
CREATE TRIGGER trg_guard_fleet_update
    BEFORE UPDATE ON public.fleets
    FOR EACH ROW EXECUTE FUNCTION public.guard_fleet_update();

-- =========================================================================
-- 6) Messages / notifications / friends / content inserts / errors read
-- =========================================================================

DROP POLICY IF EXISTS "rel_select_room_msgs" ON public.room_messages;
CREATE POLICY "rel_room_msgs_select"
    ON public.room_messages FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.rooms r
             WHERE r.id = roomid
               AND (
                   NOT r.isprivate
                   OR r.creatorid = auth.uid()::text
                   OR r.participants @> to_jsonb(auth.uid()::text)
               )
        )
        OR public.is_admin_user()
    );

DROP POLICY IF EXISTS "rel_insert_own_msgs" ON public.room_messages;
CREATE POLICY "rel_insert_room_msgs"
    ON public.room_messages FOR INSERT
    WITH CHECK (
        public.is_real_user()
        AND (userid = auth.uid()::text OR userid = 'system')
        AND EXISTS (
            SELECT 1 FROM public.rooms r
             WHERE r.id = roomid
               AND (
                   r.creatorid = auth.uid()::text
                   OR r.participants @> to_jsonb(auth.uid()::text)
               )
        )
    );

CREATE OR REPLACE FUNCTION public.guard_room_message_rate()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_recent bigint;
BEGIN
    SELECT count(*) INTO v_recent
      FROM public.room_messages
     WHERE userid = NEW.userid
       AND roomid = NEW.roomid
       AND timestamp > (extract(epoch FROM now()) * 1000)::bigint - 60000;
    IF v_recent >= 10 THEN
        RAISE EXCEPTION 'rate_limited';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_room_message_rate ON public.room_messages;
CREATE TRIGGER trg_room_message_rate
    BEFORE INSERT ON public.room_messages
    FOR EACH ROW EXECUTE FUNCTION public.guard_room_message_rate();

DROP POLICY IF EXISTS "rel_insert_any_notifications" ON public.notifications;
CREATE POLICY "rel_insert_notifications"
    ON public.notifications FOR INSERT
    WITH CHECK (
        public.is_real_user()
        AND (senderid IS NULL OR senderid = auth.uid()::text OR public.is_admin_user())
    );

DROP POLICY IF EXISTS "rel_insert_any_friends" ON public.friends;
CREATE POLICY "rel_insert_friends"
    ON public.friends FOR INSERT
    WITH CHECK (
        user_id = auth.uid()::text
        AND public.is_real_user()
        AND COALESCE(extra ->> 'status', 'pending') = 'pending'
    );

DROP POLICY IF EXISTS "rel_upd_friends" ON public.friends;
CREATE POLICY "rel_upd_friends"
    ON public.friends FOR UPDATE
    USING (
        (auth.uid()::text = user_id OR auth.uid()::text = friend_id)
        AND public.is_real_user()
    )
    WITH CHECK (
        (auth.uid()::text = user_id OR auth.uid()::text = friend_id)
        AND public.is_real_user()
    );

DROP POLICY IF EXISTS "rel_owned_insert_generic" ON public.discussions;
CREATE POLICY "rel_owned_insert_generic"
    ON public.discussions FOR INSERT
    WITH CHECK (userid = auth.uid()::text AND public.is_real_user());

DROP POLICY IF EXISTS "rel_owned_insert_generic_r" ON public.discussion_replies;
CREATE POLICY "rel_owned_insert_generic_r"
    ON public.discussion_replies FOR INSERT
    WITH CHECK (userid = auth.uid()::text AND public.is_real_user());

DROP POLICY IF EXISTS "rel_owned_insert_sugg" ON public.suggestions;
CREATE POLICY "rel_owned_insert_sugg"
    ON public.suggestions FOR INSERT
    WITH CHECK (userid = auth.uid()::text AND public.is_real_user());

DROP POLICY IF EXISTS "rel_owned_insert_exhib" ON public.exhibitions;
CREATE POLICY "rel_owned_insert_exhib"
    ON public.exhibitions FOR INSERT
    WITH CHECK (userid = auth.uid()::text AND public.is_real_user());

DROP POLICY IF EXISTS "rel_owned_insert_aware" ON public.awareness_signals;
CREATE POLICY "rel_owned_insert_aware"
    ON public.awareness_signals FOR INSERT
    WITH CHECK (userid = auth.uid()::text AND public.is_real_user());

DROP POLICY IF EXISTS "rel_owned_insert_tickets" ON public.support_tickets;
CREATE POLICY "rel_owned_insert_tickets"
    ON public.support_tickets FOR INSERT
    WITH CHECK (userid = auth.uid()::text AND public.is_real_user());

DROP POLICY IF EXISTS "rel_select_errors" ON public.errors;
CREATE POLICY "rel_select_errors"
    ON public.errors FOR SELECT
    USING (uid = auth.uid()::text OR public.is_admin_user());

-- Size ceilings on free-text / image columns (new writes only).
ALTER TABLE public.room_messages
    ADD CONSTRAINT room_messages_text_len CHECK (char_length(text) <= 2000) NOT VALID;
ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_content_len CHECK (char_length(content) <= 2000) NOT VALID;
ALTER TABLE public.discussions
    ADD CONSTRAINT discussions_content_len CHECK (char_length(content) <= 5000) NOT VALID;
ALTER TABLE public.discussion_replies
    ADD CONSTRAINT replies_text_len CHECK (char_length(text) <= 5000) NOT VALID;
ALTER TABLE public.suggestions
    ADD CONSTRAINT suggestions_text_len CHECK (char_length(text) <= 5000) NOT VALID;
ALTER TABLE public.users
    ADD CONSTRAINT users_photo_len CHECK (photourl IS NULL OR char_length(photourl) <= 200000) NOT VALID;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_photo_len CHECK (photourl IS NULL OR char_length(photourl) <= 200000) NOT VALID;
ALTER TABLE public.rooms
    ADD CONSTRAINT rooms_image_len CHECK (imageurl IS NULL OR char_length(imageurl) <= 400000) NOT VALID;
ALTER TABLE public.exhibitions
    ADD CONSTRAINT exhibitions_url_len CHECK (char_length(url) <= 400000) NOT VALID;

-- =========================================================================
-- 7) grant_xp rework: focus-only economy, server-owned week counters,
--    banned gate, negative cooldown, fleet floor.
--    (Copied from 20261205000017 with the deltas marked.)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.grant_xp(
    p_user_id text,
    p_fleet_id text DEFAULT NULL,
    p_challenge_id text DEFAULT NULL,
    p_is_player1 boolean DEFAULT false,
    p_amount bigint DEFAULT 0,
    p_source text DEFAULT '',
    p_force boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_user public.users%ROWTYPE;
    v_old_xp bigint;
    v_new_xp bigint;
    v_level bigint;
    v_amount bigint := p_amount;
    v_challenge public.challenges%ROWTYPE;
    v_last_focus bigint;
    v_derived bigint;
    v_focus_anchor bigint := (extract(epoch FROM now()) * 1000)::bigint;
    v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
    v_week text := to_char(date_trunc('week', now()), 'YYYY-MM-DD');
    v_is_focus boolean := p_source LIKE '%Focus Interval Loop%';
    v_blocked boolean := false;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;
    IF p_amount = 0 THEN
        RETURN jsonb_build_object('success', true, 'blocked', false, 'amount', 0);
    END IF;

    IF v_uid <> p_user_id AND NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    IF NOT public.is_admin_user() AND abs(p_amount) > 500 THEN
        RAISE EXCEPTION 'exceeds_grant_limit';
    END IF;

    -- Only focus (server-derived amount) and the negative fuel-leak tick
    -- remain callable here. One-time rewards (daily/referral/task/bounty/)
    -- moved to dedicated claim RPCs that verify server-side state;
    -- afk_check is retired. Unknown sources are rejected.
    IF NOT public.is_admin_user() THEN
        IF p_source LIKE '%Focus Interval Loop%' THEN
            IF abs(p_amount) > 5 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSIF p_source = 'fuel_leak_tick' THEN
            IF p_amount > 0 OR abs(p_amount) > 5 THEN RAISE EXCEPTION 'exceeds_source_cap'; END IF;
        ELSE
            RAISE EXCEPTION 'source_not_allowed';
        END IF;
    END IF;

    IF NOT public.is_admin_user() AND p_force AND p_amount > 120 THEN
        RAISE EXCEPTION 'force_bypass_forbidden';
    END IF;

    SELECT * INTO v_user
    FROM public.users
    WHERE uid = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'blocked', false, 'error', 'no_user');
    END IF;

    -- Banned accounts earn nothing (admins exempt for moderation tests).
    IF COALESCE(v_user.banned, false) AND NOT public.is_admin_user() THEN
        RETURN jsonb_build_object('success', false, 'blocked', true, 'amount', 0, 'error', 'banned');
    END IF;

    v_old_xp := COALESCE(v_user.xp, 0);

    -- Cooldowns now cover negatives too (fuel-leak drain loop guard).
    IF NOT p_force AND p_amount <> 0 AND NOT public.is_admin_user() THEN
        IF v_is_focus THEN
            IF v_now - COALESCE(v_user.lastfocusxpupdate, 0) < 45000 THEN
                v_blocked := true;
            END IF;
        ELSE
            IF v_now - COALESCE(v_user.lastxpupdate, 0) < 45000 THEN
                v_blocked := true;
            END IF;
        END IF;
    END IF;

    IF NOT v_blocked AND NOT public.is_admin_user() AND p_force AND p_amount > 0 THEN
        IF v_now - COALESCE(v_user.lastforcedgrantat, 0) < 60000 THEN
            v_blocked := true;
        END IF;
    END IF;

    IF v_blocked THEN
        RETURN jsonb_build_object('success', false, 'blocked', true, 'amount', p_amount);
    END IF;

    IF v_is_focus AND NOT public.is_admin_user() AND p_amount > 0 THEN
        v_last_focus := COALESCE(v_user.lastfocusxpupdate, 0);
        v_derived := LEAST(5, GREATEST(0, (v_now - v_last_focus + 15000) / 60000));
        v_amount := LEAST(p_amount, v_derived);
        IF v_amount <= 0 THEN
            RETURN jsonb_build_object('success', false, 'blocked', true, 'amount', p_amount);
        END IF;
        v_focus_anchor := v_last_focus + v_amount * 60000;
        IF v_focus_anchor < v_now - 60000 THEN
            v_focus_anchor := v_now;
        END IF;
    END IF;

    v_new_xp := GREATEST(v_old_xp + v_amount, 0);
    v_level := public.level_for_xp(v_new_xp);

    PERFORM set_config('app.progression_allowed', '1', true);
    UPDATE public.users
    SET xp = v_new_xp,
        level = v_level,
        lastxpupdate = CASE WHEN v_amount > 0 THEN v_now ELSE lastxpupdate END,
        lastfocusxpupdate = CASE WHEN v_amount > 0 AND v_is_focus THEN v_focus_anchor ELSE lastfocusxpupdate END,
        lastforcedgrantat = CASE WHEN v_amount > 0 AND p_force AND NOT public.is_admin_user()
                                 THEN v_now ELSE lastforcedgrantat END
    WHERE uid = p_user_id;

    UPDATE public.profiles
    SET xp = v_new_xp,
        level = v_level
    WHERE uid = p_user_id;

    -- Server-owned focus counters (display + bounty gate read these;
    -- client writes are reverted by trg_guard_counters_*).
    IF v_is_focus AND v_amount > 0 THEN
        UPDATE public.users
        SET weekstart = v_week,
            weekfocusminutes = CASE WHEN weekstart = v_week
                                    THEN COALESCE(weekfocusminutes, 0) + v_amount
                                    ELSE v_amount END,
            totalfocusminutes = COALESCE(totalfocusminutes, 0) + v_amount,
            laststudydate = to_char(now(), 'YYYY-MM-DD')
        WHERE uid = p_user_id;

        UPDATE public.profiles
        SET weekstart = v_week,
            weekfocusminutes = CASE WHEN weekstart = v_week
                                    THEN COALESCE(weekfocusminutes, 0) + v_amount
                                    ELSE v_amount END,
            totalfocusminutes = COALESCE(totalfocusminutes, 0) + v_amount
        WHERE uid = p_user_id;
    END IF;

    -- Fleet progress: members only, XP floored at 0.
    IF p_fleet_id IS NOT NULL THEN
        UPDATE public.fleets
        SET xp = GREATEST(COALESCE(xp, 0) + v_amount, 0)
        WHERE id = p_fleet_id
          AND (ownerid = p_user_id OR members @> to_jsonb(p_user_id));
    END IF;

    IF p_challenge_id IS NOT NULL THEN
        SELECT * INTO v_challenge
        FROM public.challenges
        WHERE id = p_challenge_id;
        IF FOUND AND v_challenge.status = 'active' THEN
            IF v_challenge.challengerid = p_user_id THEN
                UPDATE public.challenges SET progressplayer1 = COALESCE(progressplayer1, 0) + v_amount
                WHERE id = p_challenge_id;
            ELSIF v_challenge.challengedid = p_user_id THEN
                UPDATE public.challenges SET progressplayer2 = COALESCE(progressplayer2, 0) + v_amount
                WHERE id = p_challenge_id;
            END IF;
        END IF;
    END IF;

    RETURN jsonb_build_object('success', true, 'blocked', false, 'amount', v_amount, 'xp', v_new_xp, 'level', v_level);
END;
$$;

-- =========================================================================
-- 8) Claim RPCs (daily / referral / task / bounty) + ledgers
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.referral_claims (
    invitee_uid text PRIMARY KEY,
    inviter_uid text NOT NULL,
    claimed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.task_claims (
    uid text NOT NULL,
    task_id text NOT NULL,
    claimed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (uid, task_id)
);

CREATE TABLE IF NOT EXISTS public.bounty_claims (
    uid text NOT NULL,
    week_date text NOT NULL,
    claimed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (uid, week_date)
);

ALTER TABLE public.referral_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bounty_claims ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public._pay_xp(p_uid text, p_amount bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_old bigint;
    v_new bigint;
    v_level bigint;
BEGIN
    PERFORM set_config('app.progression_allowed', '1', true);
    SELECT COALESCE(xp, 0) INTO v_old FROM public.users WHERE uid = p_uid FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_user');
    END IF;
    v_new := GREATEST(v_old + p_amount, 0);
    v_level := public.level_for_xp(v_new);
    UPDATE public.users SET xp = v_new, level = v_level WHERE uid = p_uid;
    UPDATE public.profiles SET xp = v_new, level = v_level WHERE uid = p_uid;
    RETURN jsonb_build_object('success', true, 'xp', v_new, 'level', v_level);
END;
$$;

REVOKE ALL ON FUNCTION public._pay_xp(text, bigint) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_daily_reward(p_day text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_today date := (now() AT TIME ZONE 'UTC')::date;
    v_day date;
    v_last text;
    v_streak int;
    v_new_streak int;
    v_pay jsonb;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'forbidden');
    END IF;
    IF p_day IS NULL OR p_day !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'invalid_day');
    END IF;
    v_day := p_day::date;
    IF v_day < v_today - 1 OR v_day > v_today + 1 THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'day_out_of_window');
    END IF;

    SELECT lastdailyreward, COALESCE(streak, 0) INTO v_last, v_streak
      FROM public.users WHERE uid = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'no_user');
    END IF;
    IF v_last IS NOT NULL AND v_last >= p_day THEN
        RETURN jsonb_build_object('claimed', false, 'already', true);
    END IF;

    v_new_streak := CASE WHEN v_last = to_char(v_day - 1, 'YYYY-MM-DD')
                         THEN v_streak + 1 ELSE 1 END;

    PERFORM set_config('app.progression_allowed', '1', true);
    UPDATE public.users
       SET lastdailyreward = p_day,
           streak = v_new_streak,
           laststudydate = p_day
     WHERE uid = v_uid;

    v_pay := public._pay_xp(v_uid, 15);
    RETURN jsonb_build_object(
        'claimed', true,
        'xp', v_pay -> 'xp',
        'level', v_pay -> 'level',
        'streak', v_new_streak);
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_daily_reward(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_referral_reward(p_invitee text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_invited_by text;
    v_invitee_minutes bigint;
    v_today_count bigint;
    v_pay jsonb;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('paid', false, 'error', 'forbidden');
    END IF;
    IF p_invitee IS NULL OR p_invitee = v_uid THEN
        RETURN jsonb_build_object('paid', false, 'error', 'invalid_invitee');
    END IF;

    SELECT invitedby INTO v_invited_by FROM public.profiles WHERE uid = p_invitee;
    IF NOT FOUND OR v_invited_by IS DISTINCT FROM v_uid THEN
        RETURN jsonb_build_object('paid', false, 'error', 'not_your_invitee');
    END IF;

    SELECT COALESCE(totalfocusminutes, 0) INTO v_invitee_minutes
      FROM public.users WHERE uid = p_invitee;
    IF NOT FOUND OR v_invitee_minutes <= 0 THEN
        RETURN jsonb_build_object('paid', false, 'error', 'invitee_no_focus_yet');
    END IF;

    SELECT count(*) INTO v_today_count
      FROM public.referral_claims
     WHERE inviter_uid = v_uid AND claimed_at >= date_trunc('day', now());
    IF v_today_count >= 10 THEN
        RETURN jsonb_build_object('paid', false, 'error', 'daily_cap');
    END IF;

    INSERT INTO public.referral_claims (invitee_uid, inviter_uid)
    VALUES (p_invitee, v_uid)
    ON CONFLICT (invitee_uid) DO NOTHING;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('paid', false, 'already', true);
    END IF;

    v_pay := public._pay_xp(v_uid, 100);
    RETURN jsonb_build_object('paid', true, 'xp', v_pay -> 'xp', 'level', v_pay -> 'level');
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_referral_reward(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_task_reward(p_task_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_today_count bigint;
    v_pay jsonb;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('paid', false, 'error', 'forbidden');
    END IF;
    IF p_task_id IS NULL OR p_task_id = '' THEN
        RETURN jsonb_build_object('paid', false, 'error', 'invalid_task');
    END IF;

    SELECT count(*) INTO v_today_count
      FROM public.task_claims
     WHERE uid = v_uid AND claimed_at >= date_trunc('day', now());
    IF v_today_count >= 20 THEN
        RETURN jsonb_build_object('paid', false, 'error', 'daily_cap');
    END IF;

    INSERT INTO public.task_claims (uid, task_id)
    VALUES (v_uid, p_task_id)
    ON CONFLICT (uid, task_id) DO NOTHING;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('paid', false, 'already', true);
    END IF;

    v_pay := public._pay_xp(v_uid, 10);
    RETURN jsonb_build_object('paid', true, 'xp', v_pay -> 'xp', 'level', v_pay -> 'level');
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_task_reward(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_bounty()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_week text := to_char(date_trunc('week', now()), 'YYYY-MM-DD');
    v_own bigint;
    v_total bigint;
    v_pay jsonb;
BEGIN
    IF NOT public.is_real_user() THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'forbidden');
    END IF;

    SELECT COALESCE(weekfocusminutes, 0) INTO v_own
      FROM public.users WHERE uid = v_uid;
    IF NOT FOUND OR v_own <= 0 THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'no_contribution');
    END IF;

    SELECT COALESCE(sum(weekfocusminutes), 0) INTO v_total
      FROM public.users WHERE weekstart = v_week;
    IF v_total < 60000 THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'target_not_met',
                                   'week_minutes', v_total);
    END IF;

    INSERT INTO public.bounty_claims (uid, week_date)
    VALUES (v_uid, v_week)
    ON CONFLICT (uid, week_date) DO NOTHING;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('claimed', false, 'already', true);
    END IF;

    PERFORM set_config('app.progression_allowed', '1', true);
    UPDATE public.users SET blackholeclaimedweek = v_week WHERE uid = v_uid;

    v_pay := public._pay_xp(v_uid, 1000);
    RETURN jsonb_build_object('claimed', true, 'xp', v_pay -> 'xp', 'level', v_pay -> 'level');
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_bounty() TO authenticated;

-- =========================================================================
-- 9) accept_friend_request: pending requirement + progression flag
-- =========================================================================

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
    v_has_pending boolean := false;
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

    PERFORM set_config('app.progression_allowed', '1', true);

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

    -- Consent requirement: a pending request must exist (either
    -- direction covers the stuck-pending heal path where one side
    -- already flipped). Forced friendships without any request fail.
    SELECT EXISTS (
               SELECT 1 FROM public.friends
               WHERE user_id = p_recipient AND friend_id = p_sender
                 AND extra ->> 'status' = 'pending'
           )
        OR EXISTS (
               SELECT 1 FROM public.friends
               WHERE user_id = p_sender AND friend_id = p_recipient
                 AND extra ->> 'status' = 'pending'
           )
      INTO v_has_pending;

    IF NOT v_was_accepted AND NOT v_has_pending THEN
        RAISE EXCEPTION 'no_pending_request';
    END IF;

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

-- =========================================================================
-- 10) mark_daily_reward: server-day window validation
-- =========================================================================

CREATE OR REPLACE FUNCTION public.mark_daily_reward(p_day text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_today date := (now() AT TIME ZONE 'UTC')::date;
    v_marked boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;

    -- Client rollback path: clear the marker.
    IF p_day = '' THEN
        UPDATE public.users SET lastdailyreward = NULL WHERE uid = v_uid;
        RETURN jsonb_build_object('claimed', false);
    END IF;

    IF p_day IS NULL OR p_day !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'invalid_day');
    END IF;

    IF p_day::date < v_today - 1 OR p_day::date > v_today + 1 THEN
        RETURN jsonb_build_object('claimed', false, 'error', 'day_out_of_window');
    END IF;

    UPDATE public.users
    SET lastdailyreward = p_day,
        updated_at = now()
    WHERE uid = v_uid
      AND lastdailyreward IS DISTINCT FROM p_day;

    v_marked := FOUND;
    RETURN jsonb_build_object('claimed', v_marked);
END;
$$;

-- =========================================================================
-- 11) rel_increment bounds + participant checks
-- =========================================================================

CREATE OR REPLACE FUNCTION public.rel_increment(
    p_table text,
    p_id text,
    p_field text,
    p_amount bigint DEFAULT 1
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_challenge public.challenges%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;

    CASE (p_table, p_field)
        WHEN ('discussions', 'likescount') THEN
            IF abs(p_amount) > 1 THEN RAISE EXCEPTION 'amount_out_of_range'; END IF;
            UPDATE public.discussions SET likescount = GREATEST(likescount + p_amount, 0) WHERE id = p_id;
        WHEN ('discussions', 'repliescount') THEN
            IF abs(p_amount) > 5 THEN RAISE EXCEPTION 'amount_out_of_range'; END IF;
            UPDATE public.discussions SET repliescount = GREATEST(repliescount + p_amount, 0) WHERE id = p_id;
        WHEN ('awareness_signals', 'views') THEN
            IF p_amount <> 1 THEN RAISE EXCEPTION 'amount_out_of_range'; END IF;
            UPDATE public.awareness_signals SET views = views + p_amount WHERE id = p_id;
        WHEN ('awareness_signals', 'likes') THEN
            IF abs(p_amount) > 1 THEN RAISE EXCEPTION 'amount_out_of_range'; END IF;
            UPDATE public.awareness_signals SET likes = GREATEST(likes + p_amount, 0) WHERE id = p_id;
        WHEN ('challenges', 'progressplayer1') THEN
            SELECT * INTO v_challenge FROM public.challenges WHERE id = p_id;
            IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
            IF v_challenge.challengerid <> v_uid AND NOT public.is_admin_user() THEN
                RAISE EXCEPTION 'forbidden';
            END IF;
            IF p_amount < 0 OR p_amount > 1440 THEN RAISE EXCEPTION 'amount_out_of_range'; END IF;
            UPDATE public.challenges SET progressplayer1 = COALESCE(progressplayer1, 0) + p_amount WHERE id = p_id;
        WHEN ('challenges', 'progressplayer2') THEN
            SELECT * INTO v_challenge FROM public.challenges WHERE id = p_id;
            IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
            IF v_challenge.challengedid <> v_uid AND NOT public.is_admin_user() THEN
                RAISE EXCEPTION 'forbidden';
            END IF;
            IF p_amount < 0 OR p_amount > 1440 THEN RAISE EXCEPTION 'amount_out_of_range'; END IF;
            UPDATE public.challenges SET progressplayer2 = COALESCE(progressplayer2, 0) + p_amount WHERE id = p_id;
        ELSE
            RAISE EXCEPTION 'increment_not_allowed';
    END CASE;

    RETURN jsonb_build_object('success', true);
END;
$$;

-- =========================================================================
-- 12) log_error uid forcing, bump auth, PIN-lock hardening, doc_old_data
-- =========================================================================

CREATE OR REPLACE FUNCTION public.log_error(
    p_data jsonb,
    p_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_id text := p_id;
    v_uid text := COALESCE(auth.uid()::text, p_data ->> 'uid');
BEGIN
    IF v_id IS NULL THEN
        v_id := gen_random_uuid()::text;
        INSERT INTO public.errors (id, uid, username, message, context, stack, url, useragent, count, ts, createdat, extra)
        VALUES (
            v_id,
            v_uid,
            p_data ->> 'username',
            COALESCE(p_data ->> 'message', ''),
            p_data ->> 'context',
            p_data ->> 'stack',
            p_data ->> 'url',
            p_data ->> 'useragent',
            GREATEST(COALESCE((p_data ->> 'count')::int, 1), 1),
            COALESCE((p_data ->> 'ts')::bigint, (extract(epoch FROM now()) * 1000)::bigint),
            (p_data ->> 'createdat'),
            COALESCE(p_data -> 'extra', '{}'::jsonb)
        );
    ELSE
        UPDATE public.errors
        SET count = count + 1,
            ts = COALESCE((p_data ->> 'ts')::bigint, ts),
            created_at = now()
        WHERE id = v_id;
        IF NOT FOUND THEN
            INSERT INTO public.errors (id, uid, username, message, context, stack, url, useragent, count, ts, createdat, extra)
            VALUES (
                v_id,
                v_uid,
                p_data ->> 'username',
                COALESCE(p_data ->> 'message', ''),
                p_data ->> 'context',
                p_data ->> 'stack',
                p_data ->> 'url',
                p_data ->> 'useragent',
                1,
                COALESCE((p_data ->> 'ts')::bigint, (extract(epoch FROM now()) * 1000)::bigint),
                (p_data ->> 'createdat'),
                COALESCE(p_data -> 'extra', '{}'::jsonb)
            );
        END IF;
    END IF;
    RETURN jsonb_build_object('success', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.bump_error_count(
    p_id text,
    p_last_at bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized');
    END IF;
    UPDATE public.errors
    SET count = count + 1,
        ts = p_last_at,
        created_at = now()
    WHERE id = p_id;
    RETURN jsonb_build_object('success', true, 'id', p_id);
END;
$$;

-- set_admin_pin: the no-JWT path is now restricted to direct DB sessions
-- (SQL Editor / migrations run as postgres), never anon PostgREST calls.
CREATE OR REPLACE FUNCTION public.set_admin_pin(p_pin text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_uid text := auth.uid()::text;
BEGIN
    IF v_uid IS NULL THEN
        IF session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
            RAISE EXCEPTION 'forbidden';
        END IF;
    ELSIF NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    IF p_pin IS NULL OR length(p_pin) < 4 THEN
        RAISE EXCEPTION 'pin_too_short';
    END IF;

    INSERT INTO public.admin_config (id, pin_hash)
    VALUES (1, encode(extensions.digest(convert_to(p_pin, 'UTF8'), 'sha256'), 'hex'))
    ON CONFLICT (id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash;

    RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.set_admin_pin(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_admin_pin(text) TO authenticated;
REVOKE ALL ON FUNCTION public.verify_admin_pin(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_admin_pin(text) TO authenticated;
REVOKE ALL ON FUNCTION public.doc_old_data(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.doc_old_data(text) TO authenticated;
REVOKE ALL ON FUNCTION public._pay_xp(text, bigint) FROM PUBLIC, anon, authenticated;
