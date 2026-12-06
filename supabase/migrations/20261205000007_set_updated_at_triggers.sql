-- Keep users/profiles updated_at honest on EVERY update.
--
-- grant_xp (and other SECURITY DEFINER writers) update xp/level without
-- touching updated_at. The client adapter's 45s delta sweep polls
-- `updated_at > lastSync`, so XP grants were invisible to the open UI
-- until a full reload (verified live: bar stayed at the old XP for
-- minutes after a successful grant).
--
-- Fix: BEFORE UPDATE triggers that stamp updated_at = now() on both
-- tables, so every writer (RPC, grant functions, direct updates) is
-- picked up by the delta sweep within one tick.

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_set_updated_at ON public.users;
CREATE TRIGGER trg_users_set_updated_at
BEFORE UPDATE ON public.users
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_profiles_set_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_set_updated_at
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
