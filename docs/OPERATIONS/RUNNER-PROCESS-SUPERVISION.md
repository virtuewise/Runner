# RUNNER Process Supervision

**Status:** Reusable process lifecycle helper implemented; no production process deployment is configured.

## Host integration

The host composes the Node API server, PostgreSQL pool and outbox publisher, then passes them to `startRunnerProcess` from `src/server/runner-process.ts`.

Configure the supervisor with:

- `server`: the result of `createRunnerNodeServer`
- `host` and `port`: the private bind interface and configured HTTP port
- `startOutboxWorker`: a factory that calls `startRunnerOutboxWorker` with the PostgreSQL pool and notification publisher
- `closeDatabase`: a callback that closes the PostgreSQL pool, normally `pool.end()`
- `onError`: the host's structured error logger

The identity verifier, concrete repositories, publisher, logger and metrics remain host dependencies.

## Lifecycle guarantees

- Validates the bind host and port before opening sockets.
- Starts the HTTP listener before starting the outbox worker.
- If bind configuration is invalid or the HTTP listener cannot bind, closes the PostgreSQL pool.
- If worker startup fails, closes the HTTP listener and PostgreSQL pool.
- Installs SIGTERM and SIGINT handlers by default; tests and embedding hosts can disable them.
- Shutdown is idempotent: the HTTP server stops accepting new requests while the active outbox batch drains.
- PostgreSQL is closed only after both HTTP and worker shutdown have settled.
- If one shutdown stage fails, the remaining cleanup stages are still attempted and an AggregateError reports the failures.
- No network listeners, process handlers, workers or database resources are created when the module is imported.

## Operational requirements

The supervisor intentionally waits for in-flight HTTP requests and the active outbox batch. Configure bounded PostgreSQL statement/query timeouts and explicit publisher request timeouts so shutdown can complete. The host process manager must still enforce an outer termination grace period and restart policy.

This helper does not provide a notification provider, TLS termination, secrets, monitoring, worker deployment or a production launch approval.
