-- Server-verified PIN for the standalone admin console.
--
-- The admin panel leaves the main site UI (unlisted console route, no
-- nav entry). Access layers, in order:
--   1. Must be signed in (client).
--   2. Must be an admin (verified here via is_admin_user()).
--   3. Must know the PIN — checked HERE server-side against a SHA-256
--      digest, so a client-side bypass cannot open the gate (and an
--      attacker without an admin account cannot even attempt guesses:
--      verify_admin_pin returns false for every non-admin caller).
--
-- The PIN digest lives in admin_config with RLS enabled and NO policies
-- (deny-all for direct reads/writes); only the SECURITY DEFINER
-- functions below can touch it.
--
-- After applying this migration, set the PIN once (SQL Editor):
--   SELECT public.set_admin_pin('YOUR-PIN-HERE');
-- (set_admin_pin also works when called by a signed-in admin; the
-- SQL-Editor path has no JWT, which is allowed because direct DB
-- access already requires the project owner key.)

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.admin_config (
    id       integer PRIMARY KEY CHECK (id = 1),
    pin_hash text
);

INSERT INTO public.admin_config (id, pin_hash)
VALUES (1, NULL)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.admin_config ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.admin_config FROM authenticated;

CREATE OR REPLACE FUNCTION public.set_admin_pin(p_pin text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_uid text := auth.uid()::text;
BEGIN
    -- Direct DB access (SQL Editor / service role: auth.uid() IS NULL)
    -- or a signed-in admin may set the PIN. Nobody else.
    IF v_uid IS NOT NULL AND NOT public.is_admin_user() THEN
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

CREATE OR REPLACE FUNCTION public.verify_admin_pin(p_pin text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_hash text;
BEGIN
    IF NOT public.is_admin_user() THEN
        RETURN false;
    END IF;

    SELECT pin_hash INTO v_hash FROM public.admin_config WHERE id = 1;

    IF v_hash IS NULL THEN
        RETURN false;
    END IF;

    RETURN encode(
               extensions.digest(convert_to(COALESCE(p_pin, ''), 'UTF8'), 'sha256'),
               'hex'
           ) = v_hash;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_admin_pin(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_admin_pin(text) TO authenticated;
