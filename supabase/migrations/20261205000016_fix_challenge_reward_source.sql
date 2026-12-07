-- Fix challenge win rewards: pay the 100 XP directly instead of via grant_xp.
--
-- grant_challenge_reward (20260909000000) called
--   grant_xp(..., 100, 'challenge_win', true)
-- but the hardened grant_xp allowlist (20261205000014) has no 'challenge_win'
-- source, so every non-admin win raised source_not_allowed and aborted the
-- whole reward -- while clients still incremented challengeWins and notified
-- "you won" (both fixed client-side alongside this migration).
--
-- This redefines grant_challenge_reward paying the 100 XP inside the same
-- function/transaction, exactly like claim_time_chest (20261205000010) pays
-- chest XP: lock the winner row, set app.progression_allowed, UPDATE
-- users.xp/level via level_for_xp, mirror xp/level into profiles.
--
-- Preserved from the original body:
--   * caller must be a participant (or admin) and p_winner_id a participant;
--   * rewards only when status = 'completed' and winnerid = p_winner_id;
--   * idempotency: the challenges row is locked FOR UPDATE, rewardclaimedat
--     is checked and set in this same transaction, so exactly one caller pays.
--     (The status flip active -> completed stays in the client transaction --
--     it needs the live progress snapshot; this RPC remains the atomic,
--     exactly-once payer and refuses to pay for a non-completed challenge.)
--   * +50 coins, 'challenge_champ' badge (users + profiles), 7-day expiry.
-- Unlike the old grant_xp call, a blocked/failed XP step can no longer leave
-- coins+badge paid with no XP (or vice versa): all writes commit together.

CREATE OR REPLACE FUNCTION public.grant_challenge_reward(
    p_challenge_id text,
    p_winner_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_ch public.challenges%ROWTYPE;
    v_user public.users%ROWTYPE;
    v_new_xp bigint;
    v_level bigint;
    v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;

    SELECT * INTO v_ch
    FROM public.challenges
    WHERE id = p_challenge_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_challenge');
    END IF;

    IF NOT public.is_admin_user()
       AND v_uid <> v_ch.challengerid AND v_uid <> v_ch.challengedid THEN
        RAISE EXCEPTION 'forbidden';
    END IF;
    IF p_winner_id <> v_ch.challengerid AND p_winner_id <> v_ch.challengedid THEN
        RAISE EXCEPTION 'invalid_winner';
    END IF;

    IF v_ch.status <> 'completed' THEN
        RETURN jsonb_build_object('success', false, 'error', 'not_completed');
    END IF;
    IF v_ch.winnerid <> p_winner_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'not_winner');
    END IF;
    IF v_ch.rewardclaimedat IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'already_rewarded');
    END IF;

    SELECT * INTO v_user
    FROM public.users
    WHERE uid = p_winner_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'no_user');
    END IF;

    -- Direct XP payment (100), mirroring claim_time_chest: bypasses the
    -- grant_xp source allowlist, which has never contained 'challenge_win'.
    v_new_xp := COALESCE(v_user.xp, 0) + 100;
    v_level := public.level_for_xp(v_new_xp);

    PERFORM set_config('app.progression_allowed', '1', true);

    UPDATE public.users
    SET xp = v_new_xp,
        level = v_level,
        lastxpupdate = v_now,
        lastforcedgrantat = v_now,
        coins = COALESCE(coins, 0) + 50,
        badges = CASE WHEN badges @> '["challenge_champ"]'::jsonb
                      THEN badges ELSE COALESCE(badges, '[]'::jsonb) || '["challenge_champ"]'::jsonb END,
        challengechampexpiry = v_now + 7 * 24 * 60 * 60 * 1000
    WHERE uid = p_winner_id;

    UPDATE public.profiles
    SET xp = v_new_xp,
        level = v_level,
        badges = CASE WHEN badges @> '["challenge_champ"]'::jsonb
                      THEN badges ELSE COALESCE(badges, '[]'::jsonb) || '["challenge_champ"]'::jsonb END
    WHERE uid = p_winner_id;

    UPDATE public.challenges
    SET rewardclaimedat = v_now
    WHERE id = p_challenge_id;

    RETURN jsonb_build_object('success', true, 'granted', 100, 'xp', v_new_xp, 'level', v_level);
END;
$$;

GRANT EXECUTE ON FUNCTION public.grant_challenge_reward(text, text) TO authenticated;
