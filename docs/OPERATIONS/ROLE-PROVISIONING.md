# Trusted role provisioning

Runner roles are granted only by trusted administration. The mobile app can never choose, request-as-granted or promote its own role: the API trusts only `app_metadata.runner_role`, which is writable only through the Supabase Auth admin API with a server-side secret key.

## Roles

| Role             | Meaning                                                     |
| ---------------- | ----------------------------------------------------------- |
| `requester`      | Default role for every account; creates and tracks missions |
| `runner`         | Carries legs; receives dispatch offers                      |
| `dispatcher`     | Coordinates offers, incidents and exceptions                |
| `trust_operator` | Reviews incidents, custody disputes and safety reports      |

Sign-up always creates a `requester`. Users may file a `runner_role_requests` row asking for a role; the request is a queue for humans, never an authorization.

## Tool

`scripts/provision-runner-role.mjs` runs on an operator workstation only. It never ships in the app or the API.

```bash
node --env-file=.env --experimental-strip-types scripts/provision-runner-role.mjs list [--role runner]
node --env-file=.env --experimental-strip-types scripts/provision-runner-role.mjs grant --email ops@example.com --role runner --actor admin@example.com --reason "Verified KYC and vehicle" [--dry-run] [--yes]
node --env-file=.env --experimental-strip-types scripts/provision-runner-role.mjs revoke --user-id <uuid> --actor admin@example.com --reason "Offboarding" [--dry-run] [--yes]
```

A change without `--dry-run` requires `--yes`, because grants and revocations are security decisions. `list` prints role counts and pending role requests.

## Environment

| Variable                  | Purpose                                                                                             |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| `SUPABASE_URL`            | Project URL                                                                                         |
| `SUPABASE_SECRET_KEY`     | Supabase secret key; Auth admin API only, never in the app                                          |
| `RUNNER_API_DATABASE_URL` | `runner_api` pooler URL; the only non-superuser role with INSERT on the audit table                 |
| `RUNNER_API_DATABASE_SSL` | Optional: `verify` (default), `no-verify` (local machines behind a TLS-inspecting proxy), `disable` |
| `DATABASE_CA_PEM`         | Optional CA bundle for strict verification                                                          |
| `RUNNER_OPERATOR_USER_ID` | Optional guard: refuses to change this user's own role                                              |

Keep these values in a local, git-ignored `.env` or a password manager. Never commit them, put them in the mobile app or paste them into chat.

## Audit trail

Every change writes one row to `runner_role_provisioning_audit` (target user, previous role, new role, actor, reason, time) **before** the Auth metadata is updated. A change can therefore never happen without a recorded intent. If the Auth update fails, the row shows the intended change and the operator retries.

The table enables row level security, has no client policies and revokes all access from `public`, `anon` and `authenticated`. `runner_api` may only `select` and `insert`. Triggers reject every `update`, `delete` and `truncate`, so history cannot be rewritten. The audit is evidence for the gap register; it is never an authorization source — the API reads only `app_metadata`.

## Verification recorded

On 2026-12-16 a disposable Supabase identity (created and deleted during the check) was granted `runner`, then revoked to `requester`. Two audit rows were written by `runner_api` and read back; client access to the audit table was refused with HTTP 403, and the publishable key returned only the caller's own `profiles` row. All disposable rows and the test identity were removed afterwards.

## Runbook

1. Confirm the request: identity, legal name, documents and, for Runners, vehicle or carrier eligibility.
2. Run `grant` with `--dry-run`, review the printed audit record, then run it again with `--yes`.
3. Ask the user to sign out and back in; the API reads the role from the refreshed token.
4. For offboarding run `revoke` the same way. Never delete the audit rows.
5. Record the decision in `RUNNER-1.0-ACCEPTANCE.md` with the actor, reason and date (no secrets).

## Tests

- `tests/role-provisioning.test.mjs`: argument parsing, self-change guard, metadata merge and audit record validation.
- PostgreSQL integration: the audit table enables RLS, is append-only and grants nothing to client roles (offline migration validation in `supabase-migrations.yml`).
