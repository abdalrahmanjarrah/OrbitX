-- Promote/demote users from the admin panel (server-side, admin-only).
--
-- The panel needs a real control over who is an admin. Direct client
-- writes to role are blocked twice over: table privileges are revoked
-- and rel_register_user strips the field. This SECURITY DEFINER RPC is
-- the sanctioned path, mirroring accept_friend_request (000021):
--   * caller must be an admin (is_admin_user());
--   * updates BOTH users.role and profiles.role (the progression guard
--     is satisfied via the same app.progression_allowed flag the
--     trusted RPCs use);
--   * keeps public.admins in sync by email (insert on promote, delete
--     on demote) so is_admin_user() agrees with the role columns;
--   * guard rails: cannot demote yourself, cannot demote the LAST
--     remaining admin, and the hardcoded owner accounts can never be
--     demoted from the UI.

CREATE OR REPLACE FUNCTION public.set_user_role(p_uid text, p_role text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid text := auth.uid()::text;
    v_email text;
BEGIN
    IF NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    IF p_role NOT IN ('admin', 'user') THEN
        RAISE EXCEPTION 'invalid_role';
    END IF;

    IF p_role = 'user' AND p_uid = v_uid THEN
        RAISE EXCEPTION 'cannot_demote_self';
    END IF;

    SELECT email INTO v_email FROM public.users WHERE uid = p_uid;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'user_not_found';
    END IF;

    IF p_role = 'user' AND v_email IN (
        'abdalrahmanjarrah94@gmail.com',
        'abdalrahmanjarrah1@gmail.com',
        'lumafashionhq@gmail.com'
    ) THEN
        RAISE EXCEPTION 'protected_account';
    END IF;

    IF p_role = 'user'
       AND (SELECT count(*) FROM public.users WHERE role = 'admin') <= 1 THEN
        RAISE EXCEPTION 'last_admin';
    END IF;

    PERFORM set_config('app.progression_allowed', '1', true);

    UPDATE public.users SET role = p_role WHERE uid = p_uid;
    UPDATE public.profiles SET role = p_role WHERE uid = p_uid;

    IF p_role = 'admin' THEN
        IF v_email IS NOT NULL AND v_email <> ''
           AND NOT EXISTS (SELECT 1 FROM public.admins WHERE email = v_email) THEN
            INSERT INTO public.admins (email) VALUES (v_email);
        END IF;
    ELSE
        DELETE FROM public.admins WHERE email = v_email;
    END IF;

    RETURN jsonb_build_object('success', true, 'uid', p_uid, 'role', p_role);
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_user_role(text, text) TO authenticated;
