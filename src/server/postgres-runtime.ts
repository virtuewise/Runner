import type { Pool } from "pg";
import type { Server } from "node:http";
import {
  createPostgresMissionRepository,
  type PgPool as MissionPgPool,
} from "../domain/mission/postgres-repository.ts";
import {
  createPostgresExecutionRepository,
  createPostgresDispatchRepository,
  createPostgresCustodyRepository,
  createPostgresOutboxStore,
  type ExecutionPgPool,
} from "../domain/mission/postgres-execution-repository.ts";
import {
  createPostgresNetworkOperationsRepository,
  type NetworkOperationsPgPool,
} from "../domain/mission/postgres-network-operations.ts";
import {
  createPostgresNetworkOperationsQueries,
  type NetworkOperationsReadPool,
} from "../domain/mission/network-operations-queries.ts";
import {
  createPostgresIncidentRepository,
  type IncidentPgPool,
} from "../domain/mission/postgres-incident-repository.ts";
import { productionCustodyCrypto } from "../domain/mission/production-custody-crypto.ts";
import type { OutboxBatchResult, OutboxPolicy, OutboxPublisher, OutboxStore } from "../domain/mission/outbox-worker.ts";
import type { MissionApiDependencies } from "../api/mission-api.ts";
import type { CustodyAuthorization } from "../api/custody-handlers.ts";
import type { AccessTokenVerifier, BearerAuthenticationConfig } from "../api/bearer-authentication.ts";
import { createPostgresReadinessProbe } from "./postgres-pool.ts";
import { createRunnerNodeServer } from "./runner-node-runtime.ts";
import type { NodeHttpAdapterOptions } from "./node-http-adapter.ts";
import { startOutboxWorker, type OutboxWorkerHandle } from "./outbox-worker-runtime.ts";

interface PgQueryResult<Row> {
  readonly rows: readonly Row[];
  readonly rowCount: number | null;
}

interface RuntimePgClient {
  query<Row = Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[],
  ): Promise<PgQueryResult<Row>>;
  release(): void;
}

interface RuntimePgPool {
  query<Row = Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[],
  ): Promise<PgQueryResult<Row>>;
  connect(): Promise<RuntimePgClient>;
}

function adaptPool(pool: Pool): RuntimePgPool {
  return {
    query: <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) =>
      pool.query(sql, values === undefined ? undefined : [...values]) as unknown as unknown as Promise<PgQueryResult<Row>>,
    connect: async () => {
      const client = await pool.connect();
      return {
        query: <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) =>
          client.query(sql, values === undefined ? undefined : [...values]) as unknown as Promise<PgQueryResult<Row>>,
        release: () => client.release(),
      };
    },
  };
}

export interface RunnerPostgresRuntimeDependencies {
  readonly pool: Pool;
  readonly accessTokenVerifier: AccessTokenVerifier;
  readonly bearerAuthentication: BearerAuthenticationConfig;
  readonly mission: Omit<MissionApiDependencies, "repository" | "authenticate" | "now" | "newId">;
  /** Must authorize both custody parties against authoritative state; no permissive default exists. */
  readonly custodyAuthorization: CustodyAuthorization;
  readonly outboxPublisher: OutboxPublisher;
  readonly outboxPolicy?: OutboxPolicy;
  readonly outboxPollIntervalMs?: number;
  readonly now?: () => string;
  readonly createId?: () => string;
  readonly onError: (error: unknown) => void;
  readonly onBatch?: (result: OutboxBatchResult) => void;
}

export interface RunnerPostgresRepositories {
  readonly mission: ReturnType<typeof createPostgresMissionRepository>;
  readonly execution: ReturnType<typeof createPostgresExecutionRepository>;
  readonly dispatch: ReturnType<typeof createPostgresDispatchRepository>;
  readonly custody: ReturnType<typeof createPostgresCustodyRepository>;
  readonly availability: ReturnType<typeof createPostgresNetworkOperationsRepository>;
  readonly incidents: ReturnType<typeof createPostgresIncidentRepository>;
  readonly operationsQueries: ReturnType<typeof createPostgresNetworkOperationsQueries>;
  readonly outbox: OutboxStore;
}

export interface RunnerPostgresRuntime {
  readonly server: Server;
  readonly pool: Pool;
  readonly repositories: RunnerPostgresRepositories;
  readonly outboxWorker: OutboxWorkerHandle;
  /** Stops the worker, closes the HTTP server, then closes the shared PostgreSQL pool. */
  close(): Promise<void>;
}

/**
 * Composes the existing PostgreSQL repositories, verified-auth API runtime and
 * transactional outbox worker around one shared pool.
 *
 * Custody authorization and external pricing/screening/publisher providers remain
 * explicit host dependencies. The factory does not run migrations or start listening.
 */
export function createRunnerPostgresRuntime(
  dependencies: RunnerPostgresRuntimeDependencies,
  httpOptions: Omit<NodeHttpAdapterOptions, "onError">,
): RunnerPostgresRuntime {
  const pool = dependencies.pool;
  const pgPool = adaptPool(pool);
  const now = dependencies.now ?? (() => new Date().toISOString());
  const createId = dependencies.createId ?? (() => globalThis.crypto.randomUUID());

  const repositories: RunnerPostgresRepositories = {
    mission: createPostgresMissionRepository(pgPool as MissionPgPool),
    execution: createPostgresExecutionRepository(pgPool as ExecutionPgPool),
    dispatch: createPostgresDispatchRepository(pgPool as ExecutionPgPool),
    custody: createPostgresCustodyRepository(pgPool as ExecutionPgPool),
    availability: createPostgresNetworkOperationsRepository(pgPool as NetworkOperationsPgPool),
    incidents: createPostgresIncidentRepository(pgPool as IncidentPgPool),
    operationsQueries: createPostgresNetworkOperationsQueries(pgPool as NetworkOperationsReadPool),
    outbox: createPostgresOutboxStore(pgPool as ExecutionPgPool),
  };

  const server = createRunnerNodeServer({
    accessTokenVerifier: dependencies.accessTokenVerifier,
    bearerAuthentication: dependencies.bearerAuthentication,
    mission: {
      ...dependencies.mission,
      repository: repositories.mission,
    },
    operations: {
      executionRepository: repositories.execution,
      availabilityRepository: repositories.availability,
      incidentRepository: repositories.incidents,
      queries: repositories.operationsQueries,
    },
    custody: {
      authorization: dependencies.custodyAuthorization,
      repository: repositories.custody,
      crypto: productionCustodyCrypto,
    },
    readinessCheck: createPostgresReadinessProbe(pool, dependencies.onError),
    now,
    createId,
  }, {
    ...httpOptions,
    onError: dependencies.onError,
  });

  const outboxWorker = startOutboxWorker({
    store: repositories.outbox,
    publisher: dependencies.outboxPublisher,
    now,
    onError: dependencies.onError,
    ...(dependencies.outboxPolicy === undefined ? {} : { policy: dependencies.outboxPolicy }),
    ...(dependencies.outboxPollIntervalMs === undefined
      ? {}
      : { pollIntervalMs: dependencies.outboxPollIntervalMs }),
    ...(dependencies.onBatch === undefined ? {} : { onBatch: dependencies.onBatch }),
  });

  let closePromise: Promise<void> | undefined;
  const close = (): Promise<void> => {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      try {
        await outboxWorker.stop();
      } finally {
        try {
          if (server.listening) {
            await new Promise<void>((resolve, reject) => {
              server.close(error => error ? reject(error) : resolve());
            });
          }
        } finally {
          await pool.end();
        }
      }
    })();
    return closePromise;
  };

  return { server, pool, repositories, outboxWorker, close };
}
