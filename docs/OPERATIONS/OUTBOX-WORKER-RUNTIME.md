# Outbox Worker Runtime

**Status:** Worker runtime implemented; no production publisher or supervised worker deployment is configured.

## Purpose

RUNNER writes domain events to a transactional PostgreSQL outbox. The worker runtime repeatedly claims and publishes batches without overlapping its own runs, reports batch/error callbacks, and stops cleanly after the active batch settles.

## Host integration

```ts
import { startRunnerOutboxWorker } from "../../src/server/outbox-worker-runtime.ts";
import { createNotificationPublisher } from "./notification-provider.ts";

const worker = startRunnerOutboxWorker({
  pool,
  publisher: createNotificationPublisher(),
  onError: (error) => logger.error({ error }, "RUNNER outbox worker failed"),
  onBatch: (result) => metrics.recordOutboxBatch(result),
});

const shutdown = async () => {
  await worker.stop();
  await pool.end();
};

process.once("SIGTERM", () => {
  void shutdown();
});
process.once("SIGINT", () => {
  void shutdown();
});
```

The publisher, logger, metrics and PostgreSQL pool are host implementations. The publisher must deduplicate using the outbox message ID: delivery is at-least-once, not exactly-once.

## Runtime behavior

- Starts with an immediate batch, then polls at a configurable interval (default 1 second).
- Runs one batch at a time per process; it never overlaps its own polling batches.
- Uses the existing PostgreSQL outbox store, whose claims use row locks with `SKIP LOCKED` and time-limited leases so multiple worker processes can safely share the queue.
- Retains the domain worker's exponential retry and dead-letter policy.
- Requires an error callback and isolates callback failures from the worker loop.
- `stop()` cancels future polling and waits for the active batch. The host must also configure bounded timeouts in its publisher and database driver.

## Operational control plane

The supervised PostgreSQL composition exposes authenticated dead-letter inspection and replay endpoints:

- `GET /v1/operations/outbox/dead-letters?limit=50` returns bounded metadata-only results and aggregate pending, leased, dead-lettered, published, oldest-pending-age and average-delivery-latency metrics.
- `POST /v1/operations/outbox/dead-letters/{messageId}/replay` requires an operator reason and idempotency key. Only currently dead-lettered, unpublished messages can be replayed.
- Replay and its audit record commit in one transaction. Operator identity is derived from the verified bearer principal; event payloads are never included in operational responses.
- Dispatchers and trust operators may inspect and replay. Other roles are denied.

Replay retains the original outbox message ID. External consumers must remain idempotent because delivery is at-least-once and a provider may have accepted a side effect before a worker lost its lease.

## Production boundary

This runtime does not deploy, supervise or schedule a worker process. Production still requires a durable process supervisor, provider credentials, idempotent provider adapters, dead-letter review, delivery metrics, alerting, and operational replay procedures. Do not claim notifications are delivered until a real provider is configured and end-to-end delivery is verified.
