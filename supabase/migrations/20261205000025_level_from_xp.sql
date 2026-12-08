-- Level is ALWAYS derived from XP. Never stored independently.
--
-- Live bug (2026-12-08): the admin panel could set a user to 0 XP while
-- their level stayed 7 — the edit form passed the OLD level through
-- admin_set_xp's p_level, and several surfaces read the stored level.
-- Level being a second, independently-writable number made drift
-- inevitable.
--
-- Fix, three layers:
--   1. admin_set_xp now ALWAYS derives level from the new XP (p_level
--      is accepted for signature compatibility and ignored).
--   2. BEFORE INSERT/UPDATE triggers on users+profiles force
--      level = level_for_xp(xp) on every write, from any path (RPC,
--      direct SQL, future code) — the stored column can no longer
--      disagree with XP.
--   3. One-time backfill repairs rows that already drifted.
--
-- Session flag: the progression guard (protect_progression_rel)
-- requires app.progression_allowed='1' for level changes by non-admin
-- JWTs; the SQL Editor session has none, so the backfill sets it
-- (same mechanism the trusted RPCs use) and resets it at the end.

SELECT set_config('app.progression_allowed', '1', false);

-- 3) Backfill drifted rows first (trigger not yet installed).
UPDATE public.users
   SET level = public.level_for_xp(COALESCE(xp, 0))
 WHERE level IS DISTINCT FROM public.level_for_xp(COALESCE(xp, 0));

UPDATE public.profiles
   SET level = public.level_for_xp(COALESCE(xp, 0))
 WHERE level IS DISTINCT FROM public.level_for_xp(COALESCE(xp, 0));

-- 1) admin_set_xp: level is derived, always.
CREATE OR REPLACE FUNCTION public.admin_set_xp(
    p_user_id text,
    p_xp bigint,
    p_level bigint DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_level bigint := public.level_for_xp(COALESCE(p_xp, 0));
BEGIN
    IF NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    PERFORM set_config('app.progression_allowed', '1', true);

    UPDATE public.users SET xp = p_xp, level = v_level WHERE uid = p_user_id;
    UPDATE public.profiles SET xp = p_xp, level = v_level WHERE uid = p_user_id;

    RETURN jsonb_build_object('success', true, 'xp', p_xp, 'level', v_level);
END;
$$;

-- 2) Perpetual invariant: stored level always equals level_for_xp(xp).
CREATE OR REPLACE FUNCTION public.level_from_xp_trigger()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.level := public.level_for_xp(COALESCE(NEW.xp, 0));
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_level_from_xp_users ON public.users;
CREATE TRIGGER trg_level_from_xp_users
    BEFORE INSERT OR UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.level_from_xp_trigger();

DROP TRIGGER IF EXISTS trg_level_from_xp_profiles ON public.profiles;
CREATE TRIGGER trg_level_from_xp_profiles
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.level_from_xp_trigger();

SELECT set_config('app.progression_allowed', '0', false);
