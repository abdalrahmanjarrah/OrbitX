-- Site-basics settings store (admin control over the fundamentals).
--
-- One row per settings key (maintenance / banner / features), read by every
-- signed-in client, writable only by admins (is_admin_user(), SECURITY
-- DEFINER from 20261205000006). Defaults are seeded so the app behaves
-- exactly as today until an admin changes something.
--
-- Keys:
--   maintenance -> {enabled: bool, message: string}
--   banner      -> {enabled: bool, text: string}
--   features    -> {challenges: bool, fleets: bool, discussions: bool,
--                   blackholes: bool}

CREATE TABLE IF NOT EXISTS public.site_settings (
    key text PRIMARY KEY,
    value jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_by text,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS site_settings_read ON public.site_settings;
DROP POLICY IF EXISTS site_settings_insert ON public.site_settings;
DROP POLICY IF EXISTS site_settings_update ON public.site_settings;
DROP POLICY IF EXISTS site_settings_delete ON public.site_settings;

CREATE POLICY site_settings_read ON public.site_settings
    FOR SELECT TO authenticated USING (true);

CREATE POLICY site_settings_insert ON public.site_settings
    FOR INSERT TO authenticated WITH CHECK (public.is_admin_user());

CREATE POLICY site_settings_update ON public.site_settings
    FOR UPDATE TO authenticated
    USING (public.is_admin_user())
    WITH CHECK (public.is_admin_user());

CREATE POLICY site_settings_delete ON public.site_settings
    FOR DELETE TO authenticated USING (public.is_admin_user());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_settings TO authenticated;

INSERT INTO public.site_settings (key, value) VALUES
    ('maintenance', '{"enabled": false, "message": ""}'::jsonb),
    ('banner', '{"enabled": false, "text": ""}'::jsonb),
    ('features', '{"challenges": true, "fleets": true, "discussions": true, "blackholes": true}'::jsonb)
ON CONFLICT (key) DO NOTHING;
