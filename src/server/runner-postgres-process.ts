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
import { startOutboxWorker } from "./outbox-worker-runtime.ts";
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
    startOutboxWorker: () => startOutboxWorker({
      store: composition.outboxStore,
      publisher: options.outboxPublisher,
      onError: options.onError,
      now,
      ...(options.outboxPolicy === undefined ? {} : { policy: options.outboxPolicy }),
      ...(options.outboxPollIntervalMs === undefined
        ? {}
        : { pollIntervalMs: options.outboxPollIntervalMs }),
      ...(options.onBatch === undefined ? {} : { onBatch: options.onBatch }),
    }),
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
