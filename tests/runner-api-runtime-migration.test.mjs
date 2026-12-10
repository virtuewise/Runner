import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";
import test from "node:test";

const databaseUrl = process.env.RUNNER_TEST_DATABASE_URL;
const migrationPath = join(
  process.cwd(),
  "supabase/migrations/20261209212200_runner_api_runtime_role_and_realtime_publish.sql",
);

test("Supabase API-role migration creates an isolated login and verified private Realtime publisher", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query(`
      DO $setup$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN
          EXECUTE 'CREATE ROLE postgres WITH SUPERUSER LOGIN';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
          EXECUTE 'CREATE ROLE anon NOLOGIN';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          EXECUTE 'CREATE ROLE authenticated NOLOGIN';
        END IF;
      END
      $setup$;
      SET LOCAL ROLE postgres;
      CREATE SCHEMA IF NOT EXISTS realtime AUTHORIZATION postgres;
      CREATE TABLE IF NOT EXISTS realtime.messages (
        id uuid NOT NULL,
        payload jsonb NOT NULL,
        event text NOT NULL,
        topic text NOT NULL,
        private boolean NOT NULL,
        extension text NOT NULL,
        inserted_at timestamp without time zone NOT NULL DEFAULT timezone('utc', clock_timestamp()),
        PRIMARY KEY (id, inserted_at)
      );
      ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
      GRANT USAGE ON SCHEMA realtime TO anon, authenticated;
      GRANT SELECT ON realtime.messages TO anon, authenticated;
      CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
      CREATE OR REPLACE FUNCTION auth.uid()
      RETURNS uuid
      LANGUAGE sql STABLE
      AS $uid$
        SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $uid$;
      CREATE OR REPLACE FUNCTION auth.jwt()
      RETURNS jsonb
      LANGUAGE sql STABLE
      AS $jwt$
        SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
      $jwt$;
      GRANT USAGE ON SCHEMA auth TO authenticated;
      GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
      GRANT EXECUTE ON FUNCTION auth.jwt() TO authenticated;
      CREATE TABLE IF NOT EXISTS public.missions (
        id uuid PRIMARY KEY,
        requester_id uuid NOT NULL,
        assigned_runner_id uuid
      );
      CREATE TABLE IF NOT EXISTS public.mission_legs (
        id uuid PRIMARY KEY,
        mission_id uuid NOT NULL REFERENCES public.missions(id),
        assigned_runner_id uuid
      );
      ALTER TABLE public.missions ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.mission_legs ENABLE ROW LEVEL SECURITY;
      CREATE OR REPLACE FUNCTION realtime.send(
        payload jsonb,
        event text,
        topic text,
        private boolean
      )
      RETURNS void
      LANGUAGE plpgsql
      AS $send$
      DECLARE
        generated_id uuid := gen_random_uuid();
      BEGIN
        INSERT INTO realtime.messages (id, payload, event, topic, private, extension)
        VALUES (generated_id, payload, event, topic, private, 'broadcast');
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'simulated Supabase realtime.send swallowed an insert failure';
      END;
      $send$;
    `);

    const migration = await readFile(migrationPath, "utf8");
    await client.query(migration);

    const role = await client.query(`
      SELECT rolcanlogin, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb
      FROM pg_roles
      WHERE rolname = 'runner_api'
    `);
    assert.deepEqual(role.rows[0], {
      rolcanlogin: true,
      rolbypassrls: true,
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
    });

    const password = await client.query(
      "SELECT rolpassword IS NULL AS password_unset FROM pg_authid WHERE rolname = 'runner_api'",
    );
    assert.equal(password.rows[0].password_unset, true);

    const roleConfig = await client.query("SELECT rolconfig FROM pg_roles WHERE rolname = 'runner_api'");
    assert.ok(roleConfig.rows[0].rolconfig.includes("search_path=pg_catalog, public"));
    assert.ok(roleConfig.rows[0].rolconfig.includes("statement_timeout=15s"));
    assert.ok(roleConfig.rows[0].rolconfig.includes("lock_timeout=5s"));
    assert.ok(roleConfig.rows[0].rolconfig.includes("idle_in_transaction_session_timeout=30s"));

    const privileges = await client.query(`
      SELECT
        has_schema_privilege('runner_api', 'runner_internal', 'USAGE') AS can_use_private_schema,
        has_function_privilege('runner_api', 'runner_internal.publish_realtime(jsonb,text,text)', 'EXECUTE') AS can_publish,
        has_schema_privilege('anon', 'runner_internal', 'USAGE') AS anon_can_use_private_schema,
        has_function_privilege('anon', 'runner_internal.publish_realtime(jsonb,text,text)', 'EXECUTE') AS anon_can_publish,
        has_table_privilege('runner_api', 'realtime.messages', 'SELECT') AS can_read_realtime_messages,
        has_table_privilege('runner_api', 'realtime.messages', 'INSERT') AS can_insert_realtime_messages
    `);
    assert.deepEqual(privileges.rows[0], {
      can_use_private_schema: true,
      can_publish: true,
      anon_can_use_private_schema: false,
      anon_can_publish: false,
      can_read_realtime_messages: false,
      can_insert_realtime_messages: false,
    });

    const policy = await client.query(`
      SELECT cmd, roles::text AS roles, qual
      FROM pg_policies
      WHERE schemaname = 'realtime'
        AND tablename = 'messages'
        AND policyname = 'runner_mission_participants_receive_private_broadcasts'
    `);
    assert.equal(policy.rows.length, 1);
    assert.equal(policy.rows[0].cmd, "SELECT");
    assert.match(policy.rows[0].roles, /authenticated/);
    assert.match(policy.rows[0].qual, /runner:aggregate/);
    const helperPrivileges = await client.query(`
      SELECT
        has_schema_privilege('authenticated', 'runner_internal', 'USAGE') AS authenticated_can_use_schema,
        has_schema_privilege('anon', 'runner_internal', 'USAGE') AS anon_can_use_schema,
        has_function_privilege('authenticated', 'runner_internal.can_receive_mission_broadcast(text)', 'EXECUTE') AS authenticated_can_check,
        has_function_privilege('anon', 'runner_internal.can_receive_mission_broadcast(text)', 'EXECUTE') AS anon_can_check
    `);
    assert.deepEqual(helperPrivileges.rows[0], {
      authenticated_can_use_schema: true,
      anon_can_use_schema: false,
      authenticated_can_check: true,
      anon_can_check: false,
    });
    assert.equal(await client.query(
      "SELECT has_table_privilege('anon', 'realtime.messages', 'SELECT') AS allowed",
    ).then(result => result.rows[0].allowed), true);

    const missionId = "10000000-0000-4000-8000-000000000001";
    const requesterId = "20000000-0000-4000-8000-000000000001";
    const runnerId = "30000000-0000-4000-8000-000000000001";
    await client.query(
      "INSERT INTO public.runner_profiles (runner_id, identity_status, qualification_status, is_active) VALUES ($1, $2, $3, true)",
      [runnerId, "verified", "qualified"],
    );
    await client.query(
      "INSERT INTO public.missions (id, requester_id, status, category, manifest, pickup, destination, declared_value_minor, currency) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9)",
      [missionId, requesterId, "draft", "parcel", JSON.stringify({ description: "Test parcel" }), JSON.stringify({ address: "Pickup" }), JSON.stringify({ address: "Destination" }), 0, "ZAR"],
    );
    await client.query(
      "INSERT INTO public.mission_legs (id, mission_id, leg_number, mode, status, origin, destination, assigned_runner_id) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)",
      ["40000000-0000-4000-8000-000000000001", missionId, 1, "car", "planned", JSON.stringify({ address: "Pickup" }), JSON.stringify({ address: "Destination" }), runnerId],
    );
    await client.query(
      "INSERT INTO realtime.messages (id, payload, event, topic, private, extension) VALUES ($1, $2::jsonb, $3, $4, true, 'broadcast')",
      ["50000000-0000-4000-8000-000000000001", JSON.stringify({ missionId }), "mission.updated", `runner:aggregate:${missionId}`],
    );

    const visibleAs = async (userId, runnerRole) => {
      await client.query("RESET ROLE");
      await client.query("SET LOCAL ROLE authenticated");
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId]);
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true)",
        [JSON.stringify({ sub: userId, role: "authenticated", app_metadata: { runner_role: runnerRole } })],
      );
      const result = await client.query(
        "SELECT count(*)::integer AS count FROM realtime.messages WHERE topic = $1",
        [`runner:aggregate:${missionId}`],
      );
      return result.rows[0].count;
    };
    assert.equal(await visibleAs(requesterId, "requester"), 1);
    assert.equal(await visibleAs(runnerId, "runner"), 1);
    assert.equal(await visibleAs("60000000-0000-4000-8000-000000000001", "requester"), 0);
    assert.equal(await visibleAs("70000000-0000-4000-8000-000000000001", "dispatcher"), 1);
    assert.equal(await visibleAs("80000000-0000-4000-8000-000000000001", "trust_operator"), 1);
    await client.query("RESET ROLE");
    await client.query("SET LOCAL ROLE anon");
    const anonymousRows = await client.query(
      "SELECT count(*)::integer AS count FROM realtime.messages WHERE topic = $1",
      [`runner:aggregate:${missionId}`],
    );
    assert.equal(anonymousRows.rows[0].count, 0);
    await client.query("RESET ROLE");

    const definition = await client.query(`
      SELECT prosecdef, proconfig
      FROM pg_proc
      WHERE oid = 'runner_internal.publish_realtime(jsonb,text,text)'::regprocedure
    `);
    assert.equal(definition.rows[0].prosecdef, true);
    assert.ok(definition.rows[0].proconfig.some(value =>
      value.includes("search_path=pg_catalog, realtime, runner_internal"),
    ));

    await client.query("SET LOCAL ROLE runner_api");
    await client.query(
      "SELECT runner_internal.publish_realtime($1::jsonb, $2::text, $3::text)",
      [{ messageId: "outbox-message-1", missionId: "mission-1" }, "mission.created", "runner:aggregate:mission-1"],
    );
    await client.query("RESET ROLE");

    const persisted = await client.query(
      "SELECT count(*)::integer AS count FROM realtime.messages WHERE topic = $1 AND payload->>'messageId' = $2",
      ["runner:aggregate:mission-1", "outbox-message-1"],
    );
    assert.equal(persisted.rows[0].count, 1);

    await client.query(`
      CREATE OR REPLACE FUNCTION realtime.send(
        payload jsonb,
        event text,
        topic text,
        private boolean
      )
      RETURNS void
      LANGUAGE plpgsql
      AS $send$
      BEGIN
        RAISE EXCEPTION 'simulated broadcast persistence failure';
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'simulated Supabase realtime.send swallowed an insert failure';
      END;
      $send$;
    `);
    await client.query("SET LOCAL ROLE runner_api");
    await client.query("SAVEPOINT expected_publish_failure");
    await assert.rejects(
      client.query(
        "SELECT runner_internal.publish_realtime($1::jsonb, $2::text, $3::text)",
        [{ messageId: "outbox-message-2", missionId: "mission-1" }, "mission.updated", "runner:aggregate:mission-1"],
      ),
      /Realtime broadcast persistence verification failed/,
    );
    await client.query("ROLLBACK TO SAVEPOINT expected_publish_failure");
    await client.query("RESET ROLE");
  } finally {
    if (transactionOpen) await client.query("ROLLBACK").catch(() => {});
    client.release();
    await pool.end();
  }
});
