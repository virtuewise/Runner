#!/usr/bin/env node
/**
 * Trusted Runner role provisioning.
 *
 * Usage:
 *   node --env-file-if-exists=.env scripts/provision-runner-role.mjs grant  --email ops@example.com --role runner --actor ops@example.com --reason "Verified KYC" [--dry-run] [--yes]
 *   node --env-file-if-exists=.env scripts/provision-runner-role.mjs revoke --user-id <uuid> --actor ops@example.com --reason "Offboarding" [--dry-run] [--yes]
 *   node --env-file-if-exists=.env scripts/provision-runner-role.mjs list [--role runner]
 *
 * Requires SUPABASE_URL and SUPABASE_SECRET_KEY (server-side only, never in the mobile app).
 * Audit rows are written through RUNNER_API_DATABASE_URL (the runner_api database role), which is the
 * only non-superuser role granted INSERT on runner_role_provisioning_audit. Without it the script
 * refuses to change a role, so every grant and revocation is recorded.
 * Privileged roles are written only to the server-managed app_metadata.runner_role claim.
 */
import {
  assertApplyAllowed,
  auditRecord,
  currentRoleOf,
  isSelfChange,
  mergeRoleMetadata,
  parseProvisionArgs,
  PROVISIONABLE_ROLES,
} from "../src/domain/mission/role-provisioning.ts";

const supabaseUrl = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
if (!supabaseUrl || !secretKey || !/^https:\/\/[A-Za-z0-9.-]+$/.test(supabaseUrl))
  throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required (server-side secrets)");
if (/^https:\/\/.*\.supabase\.co$/.test(supabaseUrl) && !/^sb_secret_|^eyJ/.test(secretKey))
  throw new Error("SUPABASE_SECRET_KEY must be a server-side secret key");

const headers = { apikey: secretKey, authorization: `Bearer ${secretKey}`, "content-type": "application/json" };

async function call(path, init = {}) {
  const response = await fetch(`${supabaseUrl}${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers ?? {}) },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!response.ok) {
    const code = body?.error_code ?? body?.code ?? "UNKNOWN";
    const message = typeof body?.msg === "string" ? body.msg : typeof body?.message === "string" ? body.message : "";
    throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]} failed: HTTP ${response.status} ${code} ${message}`.trim());
  }
  return body;
}

async function insertAudit(record) {
  const databaseUrl = process.env.RUNNER_API_DATABASE_URL?.trim();
  if (!databaseUrl || !/^postgres(ql)?:\/\//.test(databaseUrl))
    throw new Error("RUNNER_API_DATABASE_URL (runner_api pooler connection) is required to write the audit row");
  const { Client } = await import("pg");
  const sslMode = process.env.RUNNER_API_DATABASE_SSL?.trim() || "verify";
  const ca = process.env.DATABASE_CA_PEM?.replace(/\\n/g, "\n");
  const ssl = sslMode === "disable" ? false
    : sslMode === "no-verify" ? { rejectUnauthorized: false }
    : ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true };
  if (sslMode === "no-verify") console.warn("warning: RUNNER_API_DATABASE_SSL=no-verify disables TLS certificate verification (local development only)");
  const cleanUrl = new URL(databaseUrl);
  cleanUrl.searchParams.delete("sslmode");
  const client = new Client({ connectionString: cleanUrl.toString(), ssl, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    await client.query(
      "insert into public.runner_role_provisioning_audit (target_user_id, target_email, previous_role, new_role, actor, reason) values ($1, $2, $3, $4, $5, $6)",
      [record.target_user_id, record.target_email, record.previous_role, record.new_role, record.actor, record.reason],
    );
  } finally {
    await client.end().catch(() => {});
  }
}

async function findUser(command) {
  if (command.userId) {
    const body = await call(`/auth/v1/admin/users/${encodeURIComponent(command.userId)}`);
    return body?.id ? body : null;
  }
  const wanted = command.email.toLowerCase();
  for (let page = 1; page <= 50; page += 1) {
    const body = await call(`/auth/v1/admin/users?page=${page}&per_page=200`);
    const users = Array.isArray(body?.users) ? body.users : [];
    const match = users.find(user => typeof user.email === "string" && user.email.toLowerCase() === wanted);
    if (match) return match;
    if (users.length < 200) return null;
  }
  return null;
}

async function listRoles(roleFilter) {
  const counts = new Map(PROVISIONABLE_ROLES.map(role => [role, 0]));
  const unassigned = [];
  for (let page = 1; page <= 100; page += 1) {
    const body = await call(`/auth/v1/admin/users?page=${page}&per_page=200`);
    const users = Array.isArray(body?.users) ? body.users : [];
    for (const user of users) {
      const role = currentRoleOf(user.app_metadata);
      if (role) counts.set(role, counts.get(role) + 1);
      else unassigned.push(user.id);
    }
    if (users.length < 200) break;
  }
  for (const role of PROVISIONABLE_ROLES)
    if (!roleFilter || roleFilter === role) console.log(`${role.padEnd(14)} ${counts.get(role)}`);
  if (unassigned.length) console.log(`${"unassigned".padEnd(14)} ${unassigned.length} (no app_metadata.runner_role)`);
  const pending = await call("/rest/v1/runner_role_requests?status=eq.pending&select=user_id,requested_role,created_at&order=created_at&limit=100");
  console.log(`pending role requests: ${Array.isArray(pending) ? pending.length : 0}`);
  for (const request of Array.isArray(pending) ? pending : [])
    console.log(`  ${request.user_id} wants ${request.requested_role} (${request.created_at})`);
}

async function apply(command) {
  const user = await findUser(command);
  if (!user) throw new Error("No matching Auth user");
  const targetEmail = typeof user.email === "string" ? user.email : null;
  const previousRole = currentRoleOf(user.app_metadata);
  if (isSelfChange(user.id, process.env.RUNNER_OPERATOR_USER_ID))
    throw new Error("Refusing to change the operator's own role; use a second operator account");
  if (previousRole === command.role) {
    console.log(`unchanged: ${targetEmail ?? user.id} already has role ${command.role}`);
    return;
  }
  const record = auditRecord({ targetUserId: user.id, targetEmail, previousRole, newRole: command.role,
    actor: command.actor, reason: command.reason });
  if (command.dryRun) {
    console.log(JSON.stringify({ dryRun: true, target: targetEmail ?? user.id, previous: previousRole, next: command.role, audit: record }, null, 2));
    return;
  }
  // Audit first: a role change can never happen without a recorded intent. If the Auth update fails
  // afterwards the row shows the intended change, and a retry records the real transition.
  await insertAudit(record);
  await call(`/auth/v1/admin/users/${encodeURIComponent(user.id)}`, {
    method: "PUT",
    body: JSON.stringify({ app_metadata: mergeRoleMetadata(user.app_metadata, command.role) }),
  });
  if (command.action === "grant") {
    await call(`/rest/v1/runner_role_requests?user_id=eq.${encodeURIComponent(user.id)}&status=eq.pending`, {
      method: "PATCH", body: JSON.stringify({ status: "approved" }), headers: { prefer: "return=minimal" },
    }).catch(() => console.warn("warning: could not mark the pending role request approved"));
  }
  console.log(`${command.action === "grant" ? "granted" : "revoked"}: ${targetEmail ?? user.id} ${previousRole ?? "none"} -> ${command.role} (audited)`);
}

const command = parseProvisionArgs(process.argv.slice(2));
assertApplyAllowed(command);
if (command.action === "list") await listRoles(command.roleFilter);
else await apply(command);
