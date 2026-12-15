---
name: runner-app-engineering
description: Engineer the Runner Expo/React Native operations product with real Supabase/API data, authoritative workflows, production-grade UX, tracking correctness, validation, and CI/CD. Use for changes to the Runner codebase, especially mission lifecycle, role workspaces, location, custody, dispatch, trust, tests, or release fixes.
---

# Runner app engineering

Build Runner as a real field-operations product. Preserve server authority, make operational state explicit, and validate every change against the repository’s contracts.

## Start with repository orientation

Work from the repository root. Read the relevant source before editing:

- `app/operations.tsx` — authenticated workspace orchestration, role selection, refresh, mutations, and session teardown.
- `src/api/operations-runtime.ts` and `src/api/runner-operations-client.ts` — authenticated API/session boundaries.
- `src/ui/operations/` — requester, Runner, dispatch, and trust workflows.
- `src/ui/components/RunnerUI.tsx` and `src/ui/theme/runner-design-system.ts` — shared visual language.
- `src/domain/mission/` — mission, custody, location, incident, and repository contracts.
- `tests/` — executable behavior and security contracts.
- `docs/OPERATIONS/RUNNER-1.0-ACCEPTANCE.md` — release gates.

Check `git status`, current branch, and recent remote history before changing files. Do not overwrite newer remote work. Rebase before pushing when `origin/main` has advanced.

## Product and data rules

- Use authenticated API, Supabase, PostgreSQL, or domain repository responses. Never add seeded missions, invented runners, simulated GPS, fake counts, or placeholder operational records to make the UI look populated.
- Treat the server as authoritative. Local role selection, optimistic labels, cached coordinates, and local hold flags must never imply a state the server has not confirmed.
- Render loading, empty, stale, offline, permission, authorization, and error states as first-class product states. Say when a count is only the current returned page rather than a global total.
- Keep mutations idempotent and version-aware. Reuse the same idempotency key for an uncertain retry; generate a new key for a new user action.
- Keep role authorization on the server. Client tabs are presentation only and must not grant access.
- Do not claim production readiness from configuration alone. Distinguish authenticated session, API reachability, provider health, and verified operational data.

## Tracking and location correctness

For `src/api/mission-tracking-feed.ts` and mission detail consumers:

- Publish the initial snapshot and successful same-version refreshes. Same-version reads can refresh synchronization timestamps and expiring consented locations.
- Never publish a lower-version snapshot over a newer one. A stale snapshot must not advance the durable replay cursor.
- Invalidate timed-out request work so a late response cannot publish after the feed has moved on.
- Commit replay cursors only after the corresponding snapshot refresh succeeds and passes monotonicity checks.
- Keep timeout, retry, backoff, online/offline, stop, restart, and generation behavior covered by focused tests.
- Location capture and reads must be mission-scoped and consented. Do not expose a Runner’s current location to historical or unrelated missions.
- Treat terminal location acknowledgements such as stale or sharing-disabled as removable outcomes; retry network failures without blocking newer fixes.

## Operational UX rules

- Prefer a focused workflow over a generic dashboard. Make the next safe action obvious for the active role.
- Show identity, role, session, data freshness, and server state near the action they govern.
- Use the shared Runner design system instead of introducing unrelated visual tokens.
- Do not use aggregate metrics unless the API response is complete or the label explicitly describes a bounded returned set.
- Every action needs a busy state, a visible success or server-confirmed state, and a recoverable error path.
- Mission creation must validate addresses, coordinates, currency minor units, weight, and idempotency before calling the API. Blank numeric fields must not coerce to zero.
- A failed create attempt must leave an actionable retry path. Lock inputs only while a request is in flight, not after a failed request.
- On session changes, clear stale account data and prevent earlier in-flight responses from repopulating the new account’s workspace.

## Implementation workflow

1. Identify the authoritative API response and the domain invariant before changing the UI.
2. Add or update a focused unit/contract test for the behavior, including stale, timeout, permission, and retry paths where relevant.
3. Implement the smallest cohesive slice. Keep API transport, domain logic, orchestration, and presentation boundaries intact.
4. Make empty, loading, offline, error, and partial-data states explicit in the screen.
5. Run local validation under Node 24. Do not call CI green from local results.
6. Inspect `git diff --check`, review the complete diff, and keep unrelated generated files out of the commit.
7. Rebase on newer `origin/main` before pushing. Resolve overlapping changes in favor of the combined tested behavior; never force-push shared `main`.
8. After pushing, inspect the exact commit’s GitHub Actions runs. Report passed, failed, skipped, and still-running workflows separately.

## Validation commands

Use the repository lockfile and Node 24:

```sh
npx --yes node@24 "$(command -v npm)" ci
npx --yes node@24 "$(command -v npm)" run typecheck
npx --yes node@24 "$(command -v npm)" test
npx --yes node@24 --experimental-strip-types --test tests/mission-tracking-feed.test.mjs
```

The full suite includes a PostgreSQL execution integration test. It requires `DATABASE_URL` and a running PostgreSQL service. Report that environment gap precisely rather than converting it into a passing result.

For CI, use the repository’s GitHub remote and inspect exact SHA runs with `gh run list` or `gh run view`. Super-Linter may use its own container configuration; if local ESLint cannot find a repository config, use the CI log as the source of truth and fix the reported rule directly.

## Commit discipline

Create commits only when the user authorizes them. Use concise messages that describe the behavior change. Before pushing, confirm the tree is clean except for intended changes. Never expose secrets, provider credentials, tokens, or private payloads in logs, UI, tests, or commits.
