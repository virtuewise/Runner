# RUNNER Process Supervision

**Status:** Reusable process lifecycle helper implemented; no production process deployment is configured.

## Host integration

Compose the Node API server, PostgreSQL pool and outbox publisher, then pass them to the process supervisor:

```ts
import { createRunnerNodeServer } from "../../src/server/runner-node-runtime.ts";
import { startRunnerOutboxWorker } from "../../src/server/outbox-worker-runtime.ts";
import { startRunnerProcess } from "../../src/server/runner-process.ts";

const server = createRunnerNodeServer(apiDependencies, httpOptions);
const processRuntime = await startRunnerProcess({
  server,
  host: process.env.BIND_HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
  startOutboxWorker: () =>
    startRunnerOutboxWorker({
      pool,
      publisher: notificationPublisher,
      onError: (error) =>
        logger.error({ error }, "RUNNER outbox worker failed"),
    }),
  closeDatabase: () => pool.end(),
  onError: (error) =>
    logger.error({ error }, "RUNNER shutdown failed"),
});
```

The identity verifier, concrete repositories, publisher, logger and metrics remain host dependencies.

## Lifecycle guarantees

- Validates the bind host and port before opening sockets.
- Starts the HTTP listener before starting the outbox worker.
- If worker startup fails, closes the HTTP listener and PostgreSQL pool.
- Installs SIGTERM and SIGINT handlers by default; tests and embedding hosts can disable them.
- Shutdown is idempotent: the HTTP server stops accepting new requests while the active outbox batch drains.
- PostgreSQL is closed only after both HTTP and worker shutdown have settled.
- If one shutdown stage fails, the remaining cleanup stages are still attempted and an AggregateError reports the failures.
- No network listeners, process handlers, workers or database resources are created when the module is imported.

## Operational requirements

The supervisor intentionally waits for in-flight HTTP requests and the active outbox batch. Configure bounded PostgreSQL statement/query timeouts and explicit publisher request timeouts so shutdown can complete. The host process manager must still enforce an outer termination grace period and restart policy.

This helper does not provide a notification provider, TLS termination, secrets, monitoring, worker deployment or a production launch approval.
