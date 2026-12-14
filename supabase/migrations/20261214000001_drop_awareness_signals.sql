-- The awareness section was removed from the app entirely (2026-12-14):
-- its view, route and data mapping are gone, so drop its stored data too.
delete from public.documents where collection = 'awareness_signals';
drop table if exists public.awareness_signals;
