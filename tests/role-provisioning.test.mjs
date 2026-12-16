import test from "node:test";
import assert from "node:assert/strict";
import {
  assertApplyAllowed,
  auditRecord,
  currentRoleOf,
  isSelfChange,
  mergeRoleMetadata,
  parseProvisionArgs,
  PROVISIONABLE_ROLES,
} from "../src/domain/mission/role-provisioning.ts";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BASE = ["grant", "--email", "ops@example.com", "--role", "runner", "--actor", "admin@example.com", "--reason", "Verified KYC"];

test("provisionable roles match the API role set", () => {
  assert.deepEqual([...PROVISIONABLE_ROLES], ["requester", "runner", "dispatcher", "trust_operator"]);
});

test("grant parses a verified email target and requires an actor and reason", () => {
  const command = parseProvisionArgs(BASE);
  assert.equal(command.action, "grant");
  assert.equal(command.email, "ops@example.com");
  assert.equal(command.role, "runner");
  assert.equal(command.actor, "admin@example.com");
  assert.equal(command.yes, false);
  assert.throws(() => parseProvisionArgs(BASE.slice(0, BASE.length - 4)), /--actor is required/);
  assert.throws(() => parseProvisionArgs(BASE.slice(0, BASE.length - 2)), /--reason is required/);
});

test("privileged roles cannot be self-granted requester or unknown values", () => {
  assert.throws(() => parseProvisionArgs([...BASE.slice(0, 4), "requester", ...BASE.slice(5)]), /must be runner, dispatcher or trust_operator/);
  assert.throws(() => parseProvisionArgs([...BASE.slice(0, 4), "admin", ...BASE.slice(5)]), /--role must be one of/);
  assert.throws(() => parseProvisionArgs(["grant", "--email", "ops@example.com", "--actor", "admin@example.com", "--reason", "reason"]), /--role is required/);
});

test("targets must be exactly one of --user-id or --email", () => {
  assert.throws(() => parseProvisionArgs(["revoke", "--actor", "admin@example.com", "--reason", "Offboarding"]), /exactly one/);
  assert.throws(() => parseProvisionArgs(["revoke", "--user-id", USER, "--email", "a@b.co", "--actor", "admin@example.com", "--reason", "Offboarding"]), /exactly one/);
  assert.throws(() => parseProvisionArgs(["revoke", "--user-id", "not-a-uuid", "--actor", "admin@example.com", "--reason", "Offboarding"]), /UUID/);
  assert.throws(() => parseProvisionArgs(["revoke", "--email", "bad", "--actor", "admin@example.com", "--reason", "Offboarding"]), /--email is invalid/);
});

test("revoke always returns the account to requester", () => {
  const command = parseProvisionArgs(["revoke", "--user-id", USER, "--actor", "admin@example.com", "--reason", "Offboarding", "--role", "runner"]);
  assert.equal(command.role, "requester");
  assert.equal(command.action, "revoke");
});

test("unknown options and bare positional arguments are rejected", () => {
  assert.throws(() => parseProvisionArgs([...BASE, "--force"]), /Unexpected argument|Unknown option/);
  assert.throws(() => parseProvisionArgs([...BASE, "--role"]), /needs a value/);
  assert.throws(() => parseProvisionArgs(["promote", ...BASE.slice(1)]), /Action must be/);
});

test("apply requires --yes unless --dry-run is set", () => {
  const command = parseProvisionArgs(BASE);
  assert.throws(() => assertApplyAllowed(command), /without --yes/);
  assert.doesNotThrow(() => assertApplyAllowed(parseProvisionArgs([...BASE, "--dry-run"])));
  assert.doesNotThrow(() => assertApplyAllowed(parseProvisionArgs([...BASE, "--yes"])));
  assert.doesNotThrow(() => assertApplyAllowed(parseProvisionArgs(["list"])));
});

test("list only accepts a role filter and no mutation flags", () => {
  const list = parseProvisionArgs(["list", "--role", "trust_operator"]);
  assert.equal(list.action, "list");
  assert.equal(list.roleFilter, "trust_operator");
  assert.equal(list.actor, "");
});

test("metadata merge preserves unrelated server claims and rejects malformed metadata", () => {
  assert.deepEqual(mergeRoleMetadata({ other: 1, runner_role: "requester" }, "runner"), { other: 1, runner_role: "runner" });
  assert.deepEqual(mergeRoleMetadata(null, "dispatcher"), { runner_role: "dispatcher" });
  assert.deepEqual(mergeRoleMetadata(undefined, "trust_operator"), { runner_role: "trust_operator" });
  assert.throws(() => mergeRoleMetadata("runner", "runner"), /malformed/);
  assert.throws(() => mergeRoleMetadata(["x"], "runner"), /malformed/);
  assert.equal(currentRoleOf({ runner_role: "runner" }), "runner");
  assert.equal(currentRoleOf({ runner_role: "admin" }), null);
  assert.equal(currentRoleOf(null), null);
});

test("audit rows normalize identifiers and self-change is detected case-insensitively", () => {
  const record = auditRecord({ targetUserId: USER.toUpperCase(), targetEmail: "Ops@Example.com", previousRole: null,
    newRole: "runner", actor: " Admin@Example.com ", reason: " Verified KYC " });
  assert.deepEqual(record, { target_user_id: USER, target_email: "ops@example.com", previous_role: null,
    new_role: "runner", actor: "Admin@Example.com", reason: "Verified KYC" });
  assert.throws(() => auditRecord({ targetUserId: "x", targetEmail: null, previousRole: null, newRole: "runner",
    actor: "a", reason: "b" }), /Invalid target user ID/);
  assert.equal(isSelfChange(USER, USER.toUpperCase()), true);
  assert.equal(isSelfChange(USER, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"), false);
  assert.equal(isSelfChange(USER, undefined), false);
});
