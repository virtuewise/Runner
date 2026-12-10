-- Dedicated API login: no password is embedded in migrations or source control.
-- Set its password through the trusted Supabase SQL editor before configuring Hyperdrive.
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'runner_api') THEN
    EXECUTE 'CREATE ROLE runner_api LOGIN BYPASSRLS NOINHERIT';
  ELSE
    EXECUTE 'ALTER ROLE runner_api WITH LOGIN BYPASSRLS NOINHERIT';
  END IF;
END
$role$;

COMMENT ON ROLE runner_api IS
  'Runner API-only database login. Password is intentionally unset by migrations; set it privately before runtime deployment.';

ALTER ROLE runner_api SET search_path TO pg_catalog, public;
ALTER ROLE runner_api SET statement_timeout TO '15s';
ALTER ROLE runner_api SET lock_timeout TO '5s';
ALTER ROLE runner_api SET idle_in_transaction_session_timeout TO '30s';

DO $database$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO runner_api', current_database());
END
$database$;
GRANT USAGE ON SCHEMA public TO runner_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO runner_api;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO runner_api;

-- Future operational tables and identity/profile tables are owned by postgres migrations.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO runner_api;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO runner_api;

-- Keep the publisher outside PostgREST-exposed schemas. The API login receives
-- execute-only access; it cannot read or write the Realtime messages table itself.
CREATE SCHEMA IF NOT EXISTS runner_internal AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA runner_internal FROM public;
REVOKE ALL ON SCHEMA runner_internal FROM anon, authenticated;
GRANT USAGE ON SCHEMA runner_internal TO runner_api;

CREATE OR REPLACE FUNCTION runner_internal.publish_realtime(
  p_payload jsonb,
  p_event text,
  p_topic text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, realtime, runner_internal
AS $function$
DECLARE
  generated_id uuid := gen_random_uuid();
  final_payload jsonb;
  persisted boolean;
BEGIN
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Realtime payload must be a JSON object'
      USING ERRCODE = '22023';
  END IF;
  IF p_event IS NULL OR length(p_event) < 1 OR length(p_event) > 128 THEN
    RAISE EXCEPTION 'Realtime event name is invalid'
      USING ERRCODE = '22023';
  END IF;
  IF p_topic IS NULL OR length(p_topic) < 1 OR length(p_topic) > 255 THEN
    RAISE EXCEPTION 'Realtime topic is invalid'
      USING ERRCODE = '22023';
  END IF;

  final_payload := jsonb_set(p_payload, '{id}', to_jsonb(generated_id), true);
  PERFORM realtime.send(final_payload, p_event, p_topic, true);

  -- Supabase realtime.send currently catches internal insert exceptions and
  -- emits a warning instead of propagating them. Verify persistence explicitly
  -- so the transactional outbox can retry instead of falsely acknowledging loss.
  SELECT EXISTS (
    SELECT 1
    FROM realtime.messages AS published
    WHERE published.topic = p_topic
      AND published.event = p_event
      AND published.private IS TRUE
      AND published.extension = 'broadcast'
      AND published.payload ->> 'id' = generated_id::text
      AND published.inserted_at >= timezone('utc', clock_timestamp()) - interval '30 seconds'
  )
  INTO persisted;

  IF NOT persisted THEN
    RAISE EXCEPTION 'Realtime broadcast persistence verification failed'
      USING ERRCODE = '55000';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION runner_internal.publish_realtime(jsonb, text, text) FROM public;
REVOKE ALL ON FUNCTION runner_internal.publish_realtime(jsonb, text, text)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION runner_internal.publish_realtime(jsonb, text, text) TO runner_api;

-- Private Realtime authorization must inspect mission membership even though
-- exposed public tables deliberately have no direct authenticated SELECT policy.
-- This SECURITY DEFINER helper is private, validates auth.uid(), and grants no
-- access to the underlying mission tables or Realtime messages themselves.
CREATE OR REPLACE FUNCTION runner_internal.can_receive_mission_broadcast(
  p_mission_id text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  authenticated_user_id uuid := auth.uid();
  operational_role text := auth.jwt() -> 'app_metadata' ->> 'runner_role';
BEGIN
  IF authenticated_user_id IS NULL OR p_mission_id IS NULL THEN
    RETURN false;
  END IF;

  IF operational_role IN ('dispatcher', 'trust_operator') THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.missions AS mission
    WHERE mission.id::text = p_mission_id
      AND (
        mission.requester_id = authenticated_user_id
        OR mission.assigned_runner_id = authenticated_user_id
        OR EXISTS (
          SELECT 1
          FROM public.mission_legs AS leg
          WHERE leg.mission_id = mission.id
            AND leg.assigned_runner_id = authenticated_user_id
        )
      )
  );
END;
$function$;

REVOKE ALL ON FUNCTION runner_internal.can_receive_mission_broadcast(text)
  FROM public, anon;
GRANT USAGE ON SCHEMA runner_internal TO authenticated;
GRANT EXECUTE ON FUNCTION runner_internal.can_receive_mission_broadcast(text)
  TO authenticated;

-- The existing table grants remain Supabase-managed. RLS grants authenticated
-- users access only to private topics for missions they may participate in.
DROP POLICY IF EXISTS runner_mission_participants_receive_private_broadcasts
  ON realtime.messages;
CREATE POLICY runner_mission_participants_receive_private_broadcasts
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    private IS TRUE
    AND topic LIKE 'runner:aggregate:%'
    AND runner_internal.can_receive_mission_broadcast(
      split_part(realtime.messages.topic, ':', 3)
    )
  );
