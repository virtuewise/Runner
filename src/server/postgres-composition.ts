import type { Pool } from "pg";
import type { MissionApiDependencies } from "../api/mission-api.ts";
import type { CustodyHandlerDependencies } from "../api/custody-handlers.ts";
import type { NetworkOperationsHandlerDependencies } from "../api/network-operations-handlers.ts";
import type { PushDeviceHandlerDependencies } from "../api/push-device-handlers.ts";
import { createPostgresCustodyAuthorization } from "../api/postgres-custody-authorization.ts";
import { productionCustodyCrypto } from "../domain/mission/production-custody-crypto.ts";
import {
  createPostgresExecutionRepository,
  createPostgresCustodyRepository,
  createPostgresOutboxStore,
} from "../domain/mission/postgres-execution-repository.ts";
import { createPostgresIncidentRepository } from "../domain/mission/postgres-incident-repository.ts";
import { createPostgresNetworkOperationsRepository } from "../domain/mission/postgres-network-operations.ts";
import { createPostgresNetworkOperationsQueries } from "../domain/mission/network-operations-queries.ts";
import { getIncidentTimeline } from "../domain/mission/incident-operations-queries.ts";
import { createPostgresMissionRepository } from "../domain/mission/postgres-repository.ts";
import { PostgresCustodyEvidenceQueries } from "../domain/mission/postgres-custody-evidence-queries.ts";
import { createPostgresOutboxOperationsStore } from "../domain/mission/postgres-outbox-operations.ts";
import {
  createPostgresPushDeliveryStore,
  createPostgresPushDeviceStore,
} from "../domain/mission/postgres-push-notifications.ts";

export interface RunnerPostgresCompositionOptions {
  /** Pricing, distance and manifest screening remain explicit host policy dependencies. */
  readonly mission: Omit<MissionApiDependencies, "repository" | "authenticate" | "now" | "newId">;
}

export interface RunnerPostgresComposition {
  readonly missionApi: Omit<MissionApiDependencies, "authenticate" | "now" | "newId">;
  readonly operationsApi: Omit<NetworkOperationsHandlerDependencies, "authenticate" | "now">;
  readonly custodyApi: Omit<CustodyHandlerDependencies, "authenticate" | "now" | "createId">;
  readonly custodyEvidenceQueries: PostgresCustodyEvidenceQueries;
  readonly outboxStore: ReturnType<typeof createPostgresOutboxStore>;
  readonly outboxOperationsStore: ReturnType<typeof createPostgresOutboxOperationsStore>;
  readonly pushApi: Omit<PushDeviceHandlerDependencies, "authenticate" | "now">;
  readonly pushDeliveries: ReturnType<typeof createPostgresPushDeliveryStore>;
}

/**
 * Composes every built-in PostgreSQL repository and read model used by the Node API.
 * Identity verification, pricing, distance, screening and notification publishing
 * remain explicit host dependencies and are never replaced with permissive defaults.
 */
export function createRunnerPostgresComposition(
  pool: Pool,
  options: RunnerPostgresCompositionOptions,
): RunnerPostgresComposition {
  const executionRepository = createPostgresExecutionRepository(pool);
  return {
    missionApi: {
      repository: createPostgresMissionRepository(pool),
      ...options.mission,
    },
    operationsApi: {
      executionRepository,
      availabilityRepository: createPostgresNetworkOperationsRepository(pool),
      incidentRepository: createPostgresIncidentRepository(pool),
      incidentTimeline: ({ principal, incidentId }) => getIncidentTimeline({ pool, actor: principal, incidentId }),
      queries: createPostgresNetworkOperationsQueries(pool),
    },
    custodyApi: {
      authorization: createPostgresCustodyAuthorization(pool),
      repository: createPostgresCustodyRepository(pool),
      crypto: productionCustodyCrypto,
    },
    custodyEvidenceQueries: new PostgresCustodyEvidenceQueries(pool),
    outboxStore: createPostgresOutboxStore(pool),
    outboxOperationsStore: createPostgresOutboxOperationsStore(pool),
    pushApi: {
      devices: createPostgresPushDeviceStore(pool),
    },
    pushDeliveries: createPostgresPushDeliveryStore(pool),
  };
}
