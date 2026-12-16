#!/usr/bin/env node
/**
 * Deploy the Runner API Worker to Cloudflare Workers Free from an operator workstation.
 * Mirrors .github/workflows/deploy-runner-api.yml: validates configuration, creates the Worker,
 * uploads protected secrets, redeploys, smoke-tests OpenRouteService routing and polls /health and /ready.
 *
 * Usage:
 *   npx wrangler@4.172.1 login                       # once, OAuth into the Cloudflare account
 *   node --env-file-if-exists=.env scripts/deploy-runner-api.mjs --check
 *   node --env-file-if-exists=.env scripts/deploy-runner-api.mjs
 *
 * Environment (see .env.example): CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_HYPERDRIVE_ID, SUPABASE_URL,
 * RUNNER_ROUTING_BASE_URL, RUNNER_ROUTING_HEALTH_URL, RUNNER_ROUTING_API_KEY,
 * RUNNER_MANIFEST_SCREENING_URL, RUNNER_MANIFEST_SCREENING_HEALTH_URL, RUNNER_MANIFEST_SCREENING_TOKEN,
 * RUNNER_PRICING_POLICIES_JSON, RUNNER_PRICING_SERVICE_ACTOR_ID, optional RUNNER_EXPO_ACCESS_TOKEN.
 * CLOUDFLARE_API_TOKEN is optional when you ran `wrangler login`; set it for token-based auth.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const WRANGLER = ["--yes", "wrangler@4.172.1"];
const ROOT = process.cwd();
const GENERATED = path.join(ROOT, "wrangler.generated.jsonc");
const SECRETS = path.join(ROOT, ".cloudflare-secrets.json");
const checkOnly = process.argv.includes("--check");

const REQUIRED = [
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_HYPERDRIVE_ID",
  "SUPABASE_URL",
  "RUNNER_ROUTING_BASE_URL",
  "RUNNER_ROUTING_HEALTH_URL",
  "RUNNER_ROUTING_API_KEY",
  "RUNNER_MANIFEST_SCREENING_URL",
  "RUNNER_MANIFEST_SCREENING_HEALTH_URL",
  "RUNNER_MANIFEST_SCREENING_TOKEN",
  "RUNNER_PRICING_POLICIES_JSON",
  "RUNNER_PRICING_SERVICE_ACTOR_ID",
];

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function validate() {
  const missing = REQUIRED.filter(name => !process.env[name]?.trim());
  if (missing.length) fail(`missing required setting(s): ${missing.join(", ")}`);
  if (!/^[0-9a-f]{32}$/i.test(process.env.CLOUDFLARE_ACCOUNT_ID)) fail("CLOUDFLARE_ACCOUNT_ID must be a 32-character hex ID");
  if (!/^[0-9a-f]{32}$/i.test(process.env.CLOUDFLARE_HYPERDRIVE_ID)) fail("CLOUDFLARE_HYPERDRIVE_ID must be a 32-character hex ID");

  const cleanOrigin = name => {
    const value = new URL(process.env[name]);
    if (value.protocol !== "https:" || value.username || value.password || value.pathname !== "/" || value.search || value.hash)
      fail(`${name} must be a clean HTTPS origin`);
  };
  const httpsEndpoint = name => {
    const value = new URL(process.env[name]);
    if (value.protocol !== "https:" || value.username || value.password || value.hash)
      fail(`${name} must be an HTTPS endpoint`);
  };
  for (const name of ["SUPABASE_URL", "RUNNER_ROUTING_BASE_URL"]) cleanOrigin(name);
  for (const name of ["RUNNER_ROUTING_HEALTH_URL", "RUNNER_MANIFEST_SCREENING_URL", "RUNNER_MANIFEST_SCREENING_HEALTH_URL"]) httpsEndpoint(name);

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(process.env.RUNNER_PRICING_SERVICE_ACTOR_ID))
    fail("RUNNER_PRICING_SERVICE_ACTOR_ID must be a UUID (generate one with: node -e \"console.log(crypto.randomUUID())\")");

  let policies;
  try { policies = JSON.parse(process.env.RUNNER_PRICING_POLICIES_JSON); } catch { fail("RUNNER_PRICING_POLICIES_JSON must be valid JSON"); }
  if (!policies || typeof policies !== "object" || Array.isArray(policies) || Object.keys(policies).length === 0)
    fail("RUNNER_PRICING_POLICIES_JSON must be a non-empty currency map");
  for (const [currency, policy] of Object.entries(policies)) {
    const integerKeys = ["baseMinor", "perKilometreMinor", "handlingMinor", "platformFeeBasisPoints", "runnerShareBasisPoints", "quoteValidityMinutes"];
    if (!policy || typeof policy !== "object" || policy.currency !== currency || !/^[A-Z]{3}$/.test(currency) ||
      typeof policy.version !== "string" || !policy.version.trim() ||
      integerKeys.some(key => !Number.isSafeInteger(policy[key]) || policy[key] < 0) ||
      policy.baseMinor + policy.perKilometreMinor + policy.handlingMinor <= 0 ||
      policy.quoteValidityMinutes < 1 ||
      policy.platformFeeBasisPoints + policy.runnerShareBasisPoints > 10_000)
      fail(`invalid or zero-value pricing policy for ${currency}`);
  }
}

function prepareFiles() {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, "wrangler.jsonc"), "utf8"));
  config.hyperdrive[0].id = process.env.CLOUDFLARE_HYPERDRIVE_ID;
  fs.writeFileSync(GENERATED, JSON.stringify(config, null, 2), { mode: 0o600 });
  const secrets = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    RUNNER_ROUTING_BASE_URL: process.env.RUNNER_ROUTING_BASE_URL,
    RUNNER_ROUTING_HEALTH_URL: process.env.RUNNER_ROUTING_HEALTH_URL,
    RUNNER_ROUTING_API_KEY: process.env.RUNNER_ROUTING_API_KEY,
    RUNNER_MANIFEST_SCREENING_URL: process.env.RUNNER_MANIFEST_SCREENING_URL,
    RUNNER_MANIFEST_SCREENING_HEALTH_URL: process.env.RUNNER_MANIFEST_SCREENING_HEALTH_URL,
    RUNNER_MANIFEST_SCREENING_TOKEN: process.env.RUNNER_MANIFEST_SCREENING_TOKEN,
    RUNNER_PRICING_POLICIES_JSON: process.env.RUNNER_PRICING_POLICIES_JSON,
    RUNNER_PRICING_SERVICE_ACTOR_ID: process.env.RUNNER_PRICING_SERVICE_ACTOR_ID,
    ...(process.env.RUNNER_EXPO_ACCESS_TOKEN ? { RUNNER_EXPO_ACCESS_TOKEN: process.env.RUNNER_EXPO_ACCESS_TOKEN } : {}),
  };
  fs.writeFileSync(SECRETS, JSON.stringify(secrets), { mode: 0o600 });
}

function cleanup() {
  for (const file of [GENERATED, SECRETS]) fs.rmSync(file, { force: true });
}

function wrangler(args, capture = false) {
  const result = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", [...WRANGLER, ...args], {
    cwd: ROOT, encoding: "utf8", env: process.env, shell: process.platform === "win32",
    ...(capture ? {} : { stdio: "inherit" }),
  });
  if (result.status !== 0) fail(`wrangler ${args[0]} failed${capture ? `\n${result.stdout}\n${result.stderr}` : ""}`);
  return `${result.stdout ?? ""}${result.stderr ?? ""}`;
}

async function smokeRouting() {
  const endpoint = new URL("/openrouteservice/v2/directions/driving-car", process.env.RUNNER_ROUTING_BASE_URL);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { authorization: process.env.RUNNER_ROUTING_API_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ coordinates: [[28.0473, -26.2041], [28.0567, -26.1076]], instructions: false }),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) fail(`OpenRouteService route smoke test failed with HTTP ${response.status}. The key is missing, invalid or the quota is exhausted.`);
  const payload = await response.json();
  const distance = payload?.routes?.[0]?.summary?.distance;
  if (typeof distance !== "number" || !Number.isFinite(distance) || distance <= 0) fail("OpenRouteService returned no valid route distance");
  console.log("OpenRouteService authenticated route smoke test passed.");
}

async function waitForReady(baseUrl) {
  const health = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(10_000) });
  if (!health.ok) fail(`/health returned HTTP ${health.status}`);
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const ready = await fetch(`${baseUrl}/ready`, { signal: AbortSignal.timeout(10_000) });
    const body = await ready.text();
    if (ready.status === 200) {
      console.log(`Runner API ready at ${baseUrl}\n${body}`);
      return baseUrl;
    }
    console.log(`readiness attempt ${attempt} returned HTTP ${ready.status}${body ? `: ${body.slice(0, 300)}` : ""}`);
    await new Promise(resolve => setTimeout(resolve, 5_000));
  }
  fail("Worker deployed, but /ready did not pass. Do not build or launch operational missions until providers and the database are healthy.");
}

validate();
console.log("Configuration validated.");
if (checkOnly) {
  console.log("Check only: nothing was deployed.");
  process.exit(0);
}

try {
  prepareFiles();
  console.log("Creating the initial Worker deployment (no runtime secrets yet)...");
  const output = wrangler(["deploy", "--config", "wrangler.generated.jsonc"], true);
  process.stdout.write(output);
  const match = output.match(/https:\/\/runner-api\.[A-Za-z0-9-]+\.workers\.dev/);
  const workerUrl = match?.[0] ?? process.env.EXPO_PUBLIC_RUNNER_API_URL;
  if (!workerUrl) fail("Could not determine the workers.dev URL. Enable workers.dev for this account or set EXPO_PUBLIC_RUNNER_API_URL.");

  console.log("Uploading protected Worker runtime secrets...");
  wrangler(["secret", "bulk", ".cloudflare-secrets.json", "--config", "wrangler.generated.jsonc"]);
  console.log("Publishing with configured runtime secrets...");
  wrangler(["deploy", "--config", "wrangler.generated.jsonc"]);

  await smokeRouting();
  await waitForReady(workerUrl);
  console.log(`\nNext: set the GitHub variable EXPO_PUBLIC_RUNNER_API_URL=${workerUrl} and rebuild the Android app.`);
} finally {
  cleanup();
}
