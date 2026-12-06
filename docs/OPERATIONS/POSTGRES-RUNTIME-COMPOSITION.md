# PostgreSQL Runtime Composition

**Status:** Built-in repository composition implemented; identity, policy and notification providers remain host dependencies.

## Compose the database-backed API dependencies

Use `createRunnerPostgresComposition` from `src/server/postgres-composition.ts` with the existing Node PostgreSQL pool. The factory wires:

- Mission persistence.
- Dispatch, custody and transactional outbox repositories.
- Runner availability and location persistence.
- Incident management persistence.
- Dispatcher, tracking, Runner inbox and trust incident read models.
- Custody participant authorization and evidence metadata reads.

The host must still provide four mission policy values: `pricingPolicy`, `estimateDistanceMetres`, `screenManifest` and `pricingServiceActorId`. These are deliberately required; no permissive or fake production defaults are supplied.

The factory also does not create an identity verifier, notification publisher, private custody object store, logger or metrics provider.

## Runtime integration

Pass the returned `missionApi`, `operationsApi` and `custodyApi` into `createRunnerNodeServer`. Pass `outboxStore` to the host's outbox worker if using the generic worker constructor; the database pool can also be supplied to `startRunnerOutboxWorker`, which constructs the store itself.

Use the existing `createPostgresReadinessProbe` with the same pool. The pool lifecycle belongs to `startRunnerProcess`, which closes it after HTTP and worker shutdown.

## Security and deployment boundary

- Authentication still comes from a cryptographically verified issuer token.
- Pricing, distance and prohibited-item screening remain explicit policy integrations.
- Custody recipients are resolved from mission and leg assignments in PostgreSQL.
- Private custody objects remain outside the database metadata repository.
- No database, identity provider, notification provider or production deployment is provisioned by this composition factory.

The production go-live gate remains NOT APPROVED until the host providers, deployment controls, operational evidence and UAT are complete.
