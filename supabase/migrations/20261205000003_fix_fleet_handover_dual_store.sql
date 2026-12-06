-- Fix trigger-function name collision breaking ALL documents UPDATEs:
--
-- public.fleet_owner_handover() was defined twice under the same name:
--   1) 20260816000000_fleet_handover.sql  -> BEFORE UPDATE on public.documents
--      (reads NEW.data->>'ownerId', guarded by OLD.collection = 'fleets')
--   2) 20260909000000_relational_complete.sql -> BEFORE UPDATE on public.fleets
--      (reads NEW.ownerid column)
-- Step 2's CREATE OR REPLACE silently rewired the still-attached documents
-- trigger to the relational body. Every documents UPDATE then failed with:
--   record "new" has no field "ownerid"   (PostgREST 400)
-- Room presence heartbeats (documents upserts) hit exactly this: the first
-- INSERT created the row (201), every later heartbeat UPDATE died with 400,
-- the client fell back to local-only storage, and the ghost sweep in other
-- clients removed the user from the room (kicked out of the round).
--
-- Fix: one dual-store function that branches on TG_TABLE_NAME, so the legacy
-- documents trigger and the relational fleets trigger both keep working.

CREATE OR REPLACE FUNCTION public.fleet_owner_handover()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    old_owner text;
    heir      text;
    members   jsonb;
    co_admins jsonb;
BEGIN
    IF TG_TABLE_NAME = 'fleets' THEN
        -- Relational store: public.fleets columns (ownerid/members/coadmins)
        old_owner := NEW.ownerid;
        IF old_owner IS NULL OR old_owner = '' THEN
            RETURN NEW;
        END IF;

        members   := COALESCE(NEW.members, '[]'::jsonb);
        co_admins := COALESCE(NEW.coadmins, '[]'::jsonb);

        IF members @> to_jsonb(old_owner) THEN
            RETURN NEW;
        END IF;

        SELECT m INTO heir
        FROM jsonb_array_elements_text(co_admins) WITH ORDINALITY AS t(m, ord)
        WHERE members @> to_jsonb(m)
        ORDER BY ord
        LIMIT 1;

        IF heir IS NULL THEN
            SELECT m INTO heir
            FROM jsonb_array_elements_text(members) AS m
            LIMIT 1;
        END IF;

        IF heir IS NOT NULL THEN
            NEW.ownerid := heir;
            IF co_admins @> to_jsonb(old_owner) THEN
                NEW.coadmins := (SELECT COALESCE(jsonb_agg(c), '[]'::jsonb)
                                 FROM jsonb_array_elements_text(co_admins) AS c
                                 WHERE c <> old_owner);
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    -- Legacy store: public.documents rows (only fleet docs are affected)
    IF OLD.collection <> 'fleets' THEN
        RETURN NEW;
    END IF;

    old_owner := NEW.data->>'ownerId';
    IF old_owner IS NULL OR old_owner = '' THEN
        RETURN NEW;
    END IF;

    members   := COALESCE(NEW.data->'members', '[]'::jsonb);
    co_admins := COALESCE(NEW.data->'coAdmins', '[]'::jsonb);

    IF members @> to_jsonb(old_owner) THEN
        RETURN NEW;
    END IF;

    SELECT m INTO heir
    FROM jsonb_array_elements_text(co_admins) WITH ORDINALITY AS t(m, ord)
    WHERE members @> to_jsonb(m)
    ORDER BY ord
    LIMIT 1;

    IF heir IS NULL THEN
        SELECT m INTO heir
        FROM jsonb_array_elements_text(members) AS m
        LIMIT 1;
    END IF;

    IF heir IS NOT NULL THEN
        NEW.data := jsonb_set(NEW.data, '{ownerId}', to_jsonb(heir));
        IF co_admins @> to_jsonb(old_owner) THEN
            NEW.data := jsonb_set(
                NEW.data, '{coAdmins}',
                (SELECT COALESCE(jsonb_agg(c), '[]'::jsonb)
                 FROM jsonb_array_elements_text(co_admins) AS c
                 WHERE c <> old_owner));
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
