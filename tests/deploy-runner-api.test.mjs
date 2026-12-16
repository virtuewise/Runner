import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "deploy-runner-api.mjs");

const valid = {
  CLOUDFLARE_ACCOUNT_ID: "f20b8916480de80cb0970b1f067960ed",
  CLOUDFLARE_HYPERDRIVE_ID: "6103e836f5e44e0a80a2ccc2d8c32baf",
  SUPABASE_URL: "https://example.supabase.co",
  RUNNER_ROUTING_BASE_URL: "https://api.heigit.org",
  RUNNER_ROUTING_HEALTH_URL: "https://api.heigit.org/openrouteservice/v2/directions/driving-car",
  RUNNER_ROUTING_API_KEY: "a".repeat(40),
  RUNNER_MANIFEST_SCREENING_URL: "https://screening.example.com/check",
  RUNNER_MANIFEST_SCREENING_HEALTH_URL: "https://screening.example.com/health",
  RUNNER_MANIFEST_SCREENING_TOKEN: "token",
  RUNNER_PRICING_POLICIES_JSON: JSON.stringify({
    ZAR: { currency: "ZAR", version: "v1", baseMinor: 2500, perKilometreMinor: 650, handlingMinor: 0, platformFeeBasisPoints: 1500, runnerShareBasisPoints: 8500, quoteValidityMinutes: 30 },
  }),
  RUNNER_PRICING_SERVICE_ACTOR_ID: "6f0a5b6e-0d5c-4f6a-9b3e-2a1c4d5e6f70",
};

function run(env) {
  const base = { ...process.env };
  for (const key of Object.keys(valid)) delete base[key];
  return spawnSync(process.execPath, [script, "--check"], { env: { ...base, ...env }, encoding: "utf8" });
}

test("deploy script accepts a complete configuration in check mode", () => {
  const result = run(valid);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Check only: nothing was deployed/);
});

test("deploy script fails closed when required settings are missing", () => {
  const { RUNNER_MANIFEST_SCREENING_TOKEN, ...rest } = valid;
  const result = run(rest);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /RUNNER_MANIFEST_SCREENING_TOKEN/);
});

test("deploy script rejects an invalid or zero-value pricing policy", () => {
  const zero = { ...valid, RUNNER_PRICING_POLICIES_JSON: JSON.stringify({ ZAR: { ...JSON.parse(valid.RUNNER_PRICING_POLICIES_JSON).ZAR, baseMinor: 0, perKilometreMinor: 0 } }) };
  const result = run(zero);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /invalid or zero-value pricing policy for ZAR/);
});

test("deploy script requires a UUID for the pricing service actor", () => {
  const result = run({ ...valid, RUNNER_PRICING_SERVICE_ACTOR_ID: "not-a-uuid" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must be a UUID/);
});
