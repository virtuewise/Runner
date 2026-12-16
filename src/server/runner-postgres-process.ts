import type { Pool } from "pg";
import type { Server } from "node:http";
import type { AccessTokenVerifier, BearerAuthenticationConfig } from "../api/bearer-authentication.ts";
import type { OutboxBatchResult, OutboxPolicy, OutboxPublisher } from "../domain/mission/outbox-worker.ts";
import { createRunnerNodeServer } from "./runner-node-runtime.ts";
import { createPostgresReadinessProbe } from "./postgres-pool.ts";
import {
  createRunnerPostgresComposition,
  type RunnerPostgresComposition,
  type RunnerPostgresCompositionOptions,
} from "./postgres-composition.ts";
import { startOutboxWorker, type OutboxWorkerHandle } from "./outbox-worker-runtime.ts";
import { createPostgresRunnerLocationRetentionStore } from "../domain/mission/postgres-runner-location-retention.ts";
import { validateRunnerLocationRetentionPolicy, type RunnerLocationRetentionPolicy } from "../domain/mission/location-retention.ts";
import { startRunnerLocationRetentionWorker } from "./location-retention-worker-runtime.ts";
import { startPushDeliveryWorker, type PushDeliveryBatchSummary } from "./push-delivery-worker-runtime.ts";
import type { PushDeliveryPolicy, PushTransport } from "../domain/mission/push-notifications.ts";
import { startRunnerProcess, type RunnerProcessHandle } from "./runner-process.ts";
import type { NodeHttpAdapterOptions } from "./node-http-adapter.ts";
import {
  createProviderRegistry,
  type ProviderHealthReport,
  type RunnerProviderCapability,
  type RunnerProviderDefinition,
} from "./provider-runtime.ts";

export interface RunnerPostgresProcessOptions {
  /** Ownership transfers to this process runtime; the pool is closed on shutdown or startup failure. */
  readonly pool: Pool;
  readonly host: string;
  readonly port: number;
  readonly accessTokenVerifier: AccessTokenVerifier;
  readonly bearerAuthentication: BearerAuthenticationConfig;
  readonly mission: RunnerPostgresCompositionOptions["mission"];
  /** Must be idempotent by outbox message ID; delivery is at-least-once. */
  readonly outboxPublisher: OutboxPublisher;
  readonly http: Omit<NodeHttpAdapterOptions, "onError">;
  readonly onError: (error: unknown) => void;
  readonly outboxPolicy?: OutboxPolicy;
  readonly outboxPollIntervalMs?: number;
  /** When provided, pending push notifications are delivered to registered Expo devices. */
  readonly pushTransport?: PushTransport;
  readonly pushDeliveryPolicy?: PushDeliveryPolicy;
  readonly pushDeliveryPollIntervalMs?: number;
  readonly onPushDeliveryBatch?: (summary: PushDeliveryBatchSummary) => void;
  /** Bounded deletion of expired latest-location snapshots; defaults to 250 rows/minute. */
  readonly locationRetentionPolicy?: RunnerLocationRetentionPolicy;
  readonly locationRetentionPollIntervalMs?: number;
  readonly onLocationRetentionBatch?: (deleted: number) => void;
  readonly now?: () => string;
  readonly createId?: () => string;
  readonly onBatch?: (result: OutboxBatchResult) => void;
  /** Provider adapters are host-owned; no network clients or credentials are created by Runner. */
  readonly providers?: readonly RunnerProviderDefinition[];
  readonly requiredProviderCapabilities?: readonly RunnerProviderCapability[];
  readonly providerProbeTimeoutMs?: number;
  readonly installSignalHandlers?: boolean;
}

export interface RunnerPostgresProcess extends RunnerProcessHandle {
  readonly server: Server;
  readonly composition: RunnerPostgresComposition;
  readonly providerHealthCheck: () => Promise<ProviderHealthReport>;
}

/**
 * Starts RUNNER's built-in PostgreSQL repositories, verified-auth HTTP API and
 * transactional outbox worker under one supervised lifecycle.
 *
 * The HTTP listener binds before the outbox worker begins polling. Shutdown stops
 * accepting requests and drains the active outbox batch before closing the pool.
 * Migrations, identity, mission policies and notification delivery remain host-owned.
 */
export async function startRunnerPostgresProcess(
  options: RunnerPostgresProcessOptions,
): Promise<RunnerPostgresProcess> {
  const now = options.now ?? (() => new Date().toISOString());
  const createId = options.createId ?? (() => globalThis.crypto.randomUUID());

  let composition: RunnerPostgresComposition;
  let server: Server;
  let providerHealthCheck: () => Promise<ProviderHealthReport>;
  try {
    validateRunnerLocationRetentionPolicy(options.locationRetentionPolicy ?? { batchSize: 250 });
    if (!Number.isSafeInteger(options.locationRetentionPollIntervalMs ?? 60_000) ||
        (options.locationRetentionPollIntervalMs ?? 60_000) < 1_000 ||
        (options.locationRetentionPollIntervalMs ?? 60_000) > 3_600_000)
      throw new Error("Runner location retention pollIntervalMs must be between 1000 and 3600000");
    const providerRegistry = createProviderRegistry({
      providers: options.providers ?? [],
      requiredCapabilities: options.requiredProviderCapabilities ?? [],
      ...(options.providerProbeTimeoutMs === undefined ? {} : { probeTimeoutMs: options.providerProbeTimeoutMs }),
    });
    providerHealthCheck = () => providerRegistry.checkHealth();
    composition = createRunnerPostgresComposition(options.pool, {
      mission: options.mission,
    });
    server = createRunnerNodeServer({
      accessTokenVerifier: options.accessTokenVerifier,
      bearerAuthentication: options.bearerAuthentication,
      mission: composition.missionApi,
      operations: composition.operationsApi,
      custody: composition.custodyApi,
      outboxOperations: composition.outboxOperationsStore,
      push: composition.pushApi,
      readinessCheck: async () => {
        const [databaseReady, providers] = await Promise.all([
          createPostgresReadinessProbe(options.pool, options.onError)(),
          providerHealthCheck(),
        ]);
        return databaseReady && providers.status !== "unavailable";
      },
      providerHealthCheck,
      now,
      createId,
    }, {
      ...options.http,
      onError: options.onError,
    });
  } catch (startupError) {
    try {
      await options.pool.end();
    } catch (cleanupError) {
      throw new AggregateError(
        [startupError, cleanupError],
        "RUNNER runtime composition and PostgreSQL cleanup failed",
      );
    }
    throw startupError;
  }

  const processHandle = await startRunnerProcess({
    server,
    host: options.host,
    port: options.port,
    startOutboxWorker: () => {
      const workers: OutboxWorkerHandle[] = [];
      try {
        workers.push(startOutboxWorker({
          store: composition.outboxStore,
          publisher: options.outboxPublisher,
          onError: options.onError,
          now,
          ...(options.outboxPolicy === undefined ? {} : { policy: options.outboxPolicy }),
          ...(options.outboxPollIntervalMs === undefined
            ? {}
            : { pollIntervalMs: options.outboxPollIntervalMs }),
          ...(options.onBatch === undefined ? {} : { onBatch: options.onBatch }),
        }));
        if (options.pushTransport) {
          workers.push(startPushDeliveryWorker({
            store: composition.pushDeliveries,
            transport: options.pushTransport,
            onError: options.onError,
            now,
            ...(options.pushDeliveryPolicy === undefined ? {} : { policy: options.pushDeliveryPolicy }),
            ...(options.pushDeliveryPollIntervalMs === undefined ? {} : { pollIntervalMs: options.pushDeliveryPollIntervalMs }),
            ...(options.onPushDeliveryBatch === undefined ? {} : { onBatch: options.onPushDeliveryBatch }),
          }));
        }
        const retention = startRunnerLocationRetentionWorker({
          store: createPostgresRunnerLocationRetentionStore(options.pool),
          onError: options.onError,
          now,
          ...(options.onLocationRetentionBatch === undefined ? {} : { onBatch: options.onLocationRetentionBatch }),
          ...(options.locationRetentionPolicy === undefined ? {} : { policy: options.locationRetentionPolicy }),
          ...(options.locationRetentionPollIntervalMs === undefined
            ? {}
            : { pollIntervalMs: options.locationRetentionPollIntervalMs }),
        });
        workers.push(retention);
      } catch (startupError) {
        for (const worker of workers) void worker.stop().catch(options.onError);
        throw startupError;
      }
      return {
        stop: async () => {
          const results = await Promise.allSettled(workers.map(worker => worker.stop()));
          const failures = results.filter(result => result.status === "rejected");
          if (failures.length) throw new AggregateError(
            failures.map(result => result.status === "rejected" ? result.reason : undefined),
            "RUNNER background workers did not stop cleanly",
          );
        },
      };
    },
    closeDatabase: () => options.pool.end(),
    onError: options.onError,
    ...(options.installSignalHandlers === undefined
      ? {}
      : { installSignalHandlers: options.installSignalHandlers }),
  });

  return {
    server,
    composition,
    providerHealthCheck,
    stop: () => processHandle.stop(),
  };
}
