-- Time-chest fleet credit now requires fleet membership.
--
-- claim_time_chest credited ANY fleet id it was handed (000010), while
-- grant_xp (000017, hardened in 000026) checks owner/membership.
-- Same predicate here: ownerid = caller OR members contains caller.
-- Function body below is verbatim from 20261205000010 with ONLY the
-- fleets UPDATE ... WHERE clause patched.

CREATE OR REPLACE FUNCTION public.claim_time_chest(p_chest_index integer, p_fleet_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_delay_ms bigint;
    v_xp bigint;
    v_elapsed_ms bigint;
    v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
    v_user public.users%ROWTYPE;
    v_row public.chest_cycles%ROWTYPE;
    v_claimed integer[];
    v_new_xp bigint;
    v_level bigint;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;
    IF p_chest_index < 0 OR p_chest_index > 4 THEN
        RAISE EXCEPTION 'invalid_chest_index';
    END IF;

    v_delay_ms := (ARRAY[300000, 900000, 1800000, 3600000, 7200000]::bigint[])[p_chest_index + 1];
    v_xp := (ARRAY[5, 15, 30, 60, 120]::bigint[])[p_chest_index + 1];

    -- Lock the user row first: serializes claims across tabs/devices.
    SELECT * INTO v_user FROM public.users WHERE uid = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'no_user';
    END IF;

    v_row := public.ensure_chest_cycle_for_today();
    SELECT * INTO v_row
    FROM public.chest_cycles
    WHERE uid = v_uid AND cycle_date = v_row.cycle_date
    FOR UPDATE;

    v_elapsed_ms := (extract(epoch FROM (now() - v_row.cycle_start)) * 1000)::bigint;

    IF p_chest_index = ANY (v_row.claimed_chests) THEN
        RETURN jsonb_build_object(
            'success', true, 'granted', 0, 'alreadyClaimed', true,
            'ready', v_elapsed_ms >= v_delay_ms,
            'cycleStartMs', (extract(epoch FROM v_row.cycle_start) * 1000)::bigint,
            'claimedChests', to_jsonb(v_row.claimed_chests),
            'xp', COALESCE(v_user.xp, 0), 'level', COALESCE(v_user.level, 1),
            'error', 'already_claimed'
        );
    END IF;

    IF v_elapsed_ms < v_delay_ms THEN
        RETURN jsonb_build_object(
            'success', true, 'granted', 0, 'alreadyClaimed', false,
            'ready', false,
            'cycleStartMs', (extract(epoch FROM v_row.cycle_start) * 1000)::bigint,
            'claimedChests', to_jsonb(v_row.claimed_chests),
            'xp', COALESCE(v_user.xp, 0), 'level', COALESCE(v_user.level, 1),
            'error', 'not_ready'
        );
    END IF;

    v_claimed := v_row.claimed_chests || p_chest_index;
    UPDATE public.chest_cycles
    SET claimed_chests = v_claimed, updated_at = now()
    WHERE uid = v_uid AND cycle_date = v_row.cycle_date;

    v_new_xp := COALESCE(v_user.xp, 0) + v_xp;
    v_level := public.level_for_xp(v_new_xp);

    PERFORM set_config('app.progression_allowed', '1', true);
    UPDATE public.users
    SET xp = v_new_xp,
        level = v_level,
        lastxpupdate = v_now,
        lastforcedgrantat = v_now
    WHERE uid = v_uid;

    UPDATE public.profiles
    SET xp = v_new_xp, level = v_level
    WHERE uid = v_uid;

    IF p_fleet_id IS NOT NULL THEN
        UPDATE public.fleets
        SET xp = COALESCE(xp, 0) + v_xp
        WHERE id = p_fleet_id AND (ownerid = v_uid OR members @> to_jsonb(v_uid));
    END IF;

    v_row.claimed_chests := v_claimed;
    PERFORM public.mirror_chest_cycle_to_user(v_row);

    RETURN jsonb_build_object(
        'success', true, 'granted', v_xp, 'alreadyClaimed', false,
        'ready', true,
        'cycleStartMs', (extract(epoch FROM v_row.cycle_start) * 1000)::bigint,
        'claimedChests', to_jsonb(v_claimed),
        'xp', v_new_xp, 'level', v_level
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_time_chest(integer, text) TO authenticated;
