# Production Provider Integration

RUNNER owns mission, dispatch, custody, availability, incident and audit business
rules. External providers supply bounded capabilities; they do not own RUNNER
state transitions or become a source of truth for mission state.

## Capability boundary

| Capability         | Contract owner                 | Production rule                                                                |
| ------------------ | ------------------------------ | ------------------------------------------------------------------------------ |
| Identity           | API authentication boundary    | Trusted issuer, audience, expiry and role validation; no permissive fallback   |
| Pricing            | Mission policy host            | Versioned, deterministic quote inputs and auditable outputs                    |
| Routing            | Mission policy host            | Explicit distance/duration units, bounded requests and provider attribution    |
| Manifest screening | Mission policy host            | Fail closed when required screening is unavailable or inconclusive             |
| Notifications      | Transactional outbox publisher | At-least-once delivery, idempotency by outbox message ID and delivery receipts |

The provider implementation is injected into the existing host-owned dependencies.
No provider SDK or vendor-specific model is allowed to leak into domain entities or
repositories.

## Runtime registry

src/server/provider-runtime.ts supplies a provider-neutral registry for capability
configuration and bounded health checks.

- Required capabilities must be registered before runtime composition.
- Provider IDs are stable, unique operational identifiers, not credentials.
- Every probe receives an AbortSignal and is bounded by a configurable timeout.
- Required provider failures make the registry unavailable.
- Optional provider failures degrade the registry without masking required failures.
- Health output contains only provider ID, capability, required flag and state.
  Provider exception text and configuration values are intentionally excluded.
- The registry does not invent adapters, retry side effects or silently substitute
  another provider. Retry and idempotency policy belongs to each capability adapter.

A host should expose the report through an authenticated operational diagnostics
surface. Do not expose raw provider URLs, tokens, request payloads or exception
messages in public readiness endpoints.

## Adapter requirements

Every production adapter must document and test:

1. Authentication and secret injection from the deployment secret store.
2. Request/response schemas, units, currency and provider API version.
3. Connection and total request deadlines, bounded response sizes and redirect policy.
4. Retry classification, exponential backoff with jitter and a finite retry budget.
5. Idempotency semantics for writes and duplicate delivery handling.
6. Explicit degraded, unavailable and inconclusive outcomes.
7. Redaction of credentials and personal data from logs and telemetry.
8. Contract tests for success, malformed responses, timeouts, throttling and provider
   outages.

## Rollout sequence

1. Configure a real OIDC issuer and JWKS endpoint for the deployment environment.
2. Select a routing/distance provider and pricing policy with explicit South African
   currency and service-area rules.
3. Select a manifest-screening provider and define the fail-closed operational path.
4. Implement notification delivery from the existing transactional outbox.
5. Run provider contract tests and operational drills before enabling live missions.

Local development may use explicitly named test adapters. Production startup must
never infer credentials, use test identities, approve unverified manifests, or claim
successful notification delivery without provider confirmation.

## Transactional outbox reliability

The PostgreSQL outbox uses a unique lease token for every claim. A worker must present
that token when marking a message published, scheduling a retry or dead-lettering it.
If a lease expires and another worker reclaims the message, acknowledgements from the
older worker are rejected. This fencing prevents stale workers from overwriting the
new owner's state; it does not remove the need for publisher idempotency because a
provider may have accepted a request before a worker lost its lease.

Retry delay uses bounded exponential backoff with stable per-message jitter to avoid
synchronized retry waves. Provider failures are recorded with a fixed, non-sensitive
error code; raw exception text and payload data are not persisted by the worker.
Lease loss is counted separately from successful publication, retry scheduling and
dead-lettering.
