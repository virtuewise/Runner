/**
 * Trusted role provisioning rules shared by the admin CLI and tests.
 *
 * Privileged Runner roles live only in the server-managed `app_metadata` of
 * Supabase Auth users (`runner_role`). Clients can never write it; the mobile
 * app only *requests* a role through `runner_role_requests`.
 */

export const PROVISIONABLE_ROLES = ["requester", "runner", "dispatcher", "trust_operator"] as const;
export type ProvisionableRole = (typeof PROVISIONABLE_ROLES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;

export type ProvisionAction = "grant" | "revoke" | "list";

export interface ProvisionCommand {
  readonly action: ProvisionAction;
  readonly userId: string | null;
  readonly email: string | null;
  readonly role: ProvisionableRole | null;
  readonly roleFilter: ProvisionableRole | null;
  readonly actor: string;
  readonly reason: string;
  readonly yes: boolean;
  readonly dryRun: boolean;
}

export function isProvisionableRole(value: unknown): value is ProvisionableRole {
  return typeof value === "string" && (PROVISIONABLE_ROLES as readonly string[]).includes(value);
}

function fail(message: string): never {
  throw new Error(message);
}

/** Parses CLI arguments. Throws an Error whose message is safe to print. */
export function parseProvisionArgs(argv: readonly string[]): ProvisionCommand {
  const [rawAction, ...rest] = argv;
  if (rawAction !== "grant" && rawAction !== "revoke" && rawAction !== "list")
    fail("Action must be grant, revoke or list");
  const action: ProvisionAction = rawAction;
  const flags: Record<string, string> = {};
  const booleans = new Set<string>();
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]!;
    if (token === "--yes" || token === "--dry-run") { booleans.add(token); continue; }
    if (!token.startsWith("--")) fail(`Unexpected argument: ${token}`);
    const key = token.slice(2);
    if (!["user-id", "email", "role", "actor", "reason"].includes(key)) fail(`Unknown option: ${token}`);
    const value = rest[index + 1];
    if (value === undefined || value.startsWith("--")) fail(`Option ${token} needs a value`);
    flags[key] = value;
    index += 1;
  }

  const userId = flags["user-id"] ?? null;
  const email = flags.email ?? null;
  if (userId !== null && !UUID.test(userId)) fail("--user-id must be a UUID");
  if (email !== null && !EMAIL.test(email)) fail("--email is invalid");
  if (action !== "list" && (userId === null) === (email === null))
    fail("Provide exactly one of --user-id or --email");

  const role = flags.role ?? null;
  if (role !== null && !isProvisionableRole(role)) fail(`--role must be one of ${PROVISIONABLE_ROLES.join(", ")}`);

  if (action === "list") {
    return { action, userId: null, email: null, role: null, roleFilter: role, actor: "", reason: "", yes: false,
      dryRun: booleans.has("--dry-run") };
  }

  const actor = flags.actor?.trim() ?? "";
  const reason = flags.reason?.trim() ?? "";
  if (actor.length < 3 || actor.length > 320) fail("--actor is required (3 to 320 characters)");
  if (reason.length < 3 || reason.length > 500) fail("--reason is required (3 to 500 characters)");

  if (action === "grant") {
    if (role === null || role === "requester") fail("--role is required and must be runner, dispatcher or trust_operator for grant");
  }
  return { action, userId, email, role: action === "revoke" ? "requester" : role, roleFilter: null, actor, reason,
    yes: booleans.has("--yes"), dryRun: booleans.has("--dry-run") };
}

/** Refuses to apply without --yes unless the command is a dry run. */
export function assertApplyAllowed(command: ProvisionCommand): void {
  if (command.action !== "list" && !command.yes && !command.dryRun)
    throw new Error("Refusing to change a role without --yes (use --dry-run to preview)");
}

export function currentRoleOf(appMetadata: unknown): ProvisionableRole | null {
  if (!appMetadata || typeof appMetadata !== "object" || Array.isArray(appMetadata)) return null;
  const role = (appMetadata as Record<string, unknown>).runner_role;
  return isProvisionableRole(role) ? role : null;
}

/** Keeps unrelated server-managed metadata and replaces only `runner_role`. */
export function mergeRoleMetadata(current: unknown, role: ProvisionableRole): Record<string, unknown> {
  if (current !== undefined && current !== null &&
      (typeof current !== "object" || Array.isArray(current)))
    throw new Error("Refusing to replace malformed app_metadata");
  return { ...(current && typeof current === "object" && !Array.isArray(current) ? current as Record<string, unknown> : {}),
    runner_role: role };
}

export interface ProvisionAuditRecord {
  readonly target_user_id: string;
  readonly target_email: string | null;
  readonly previous_role: ProvisionableRole | null;
  readonly new_role: ProvisionableRole;
  readonly actor: string;
  readonly reason: string;
}

export function auditRecord(input: {
  readonly targetUserId: string; readonly targetEmail: string | null;
  readonly previousRole: ProvisionableRole | null; readonly newRole: ProvisionableRole;
  readonly actor: string; readonly reason: string;
}): ProvisionAuditRecord {
  if (!UUID.test(input.targetUserId)) throw new Error("Invalid target user ID");
  return {
    target_user_id: input.targetUserId.toLowerCase(),
    target_email: input.targetEmail ? input.targetEmail.toLowerCase() : null,
    previous_role: input.previousRole,
    new_role: input.newRole,
    actor: input.actor.trim(),
    reason: input.reason.trim(),
  };
}

export function isSelfChange(targetUserId: string, callerUserId: string | undefined): boolean {
  return typeof callerUserId === "string" && callerUserId.length > 0 && callerUserId.toLowerCase() === targetUserId.toLowerCase();
}
