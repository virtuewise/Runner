export type ApiRequestHandler = (request: Request) => Promise<Response>;

export interface MissionApiHandlers {
  readonly handle: ApiRequestHandler;
}

export interface OperationsApiHandlers {
  runnerLocationSharing(request: Request): Promise<Response>;
  runnerLocation(request: Request): Promise<Response>;
  runnerAvailability(request: Request): Promise<Response>;
  runnerOffers(request: Request): Promise<Response>;
  respondToOffer(request: Request): Promise<Response>;
  dispatcherQueue(request: Request): Promise<Response>;
  incidentQueue(request: Request): Promise<Response>;
  reportIncident(request: Request): Promise<Response>;
  transitionIncident(request: Request, incidentId?: string): Promise<Response>;
  placeSafetyHold(request: Request, missionId?: string): Promise<Response>;
  missionTracking(request: Request, missionId: string): Promise<Response>;
}

export interface OutboxOperationsApiHandlers {\n  deadLetters(request: Request): Promise<Response>;\n  replay(request: Request, messageId: string): Promise<Response>;\n}\n\nexport interface CustodyApiHandlers {
  issue(request: Request): Promise<Response>;
  confirm(request: Request, challengeId: string): Promise<Response>;
}

export interface RunnerApiRouterDependencies {
  readonly missionApi: ApiRequestHandler;
  readonly operations: OperationsApiHandlers;
  readonly custody: CustodyApiHandlers;\n  readonly outboxOperations: OutboxOperationsApiHandlers;
}

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const jsonNotFound = () => new Response(JSON.stringify({ error: "ROUTE_NOT_FOUND" }), {
  status: 404,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

/**
 * Explicit HTTP composition boundary for the domain API handlers.
 * This is a Request/Response router that can be mounted by a Node, edge or serverless host.
 */
export function createRunnerApiRouter(deps: RunnerApiRouterDependencies): ApiRequestHandler {
  const missionResource = new RegExp(`^/v1/missions/(${UUID})$`);
  const missionCommand = new RegExp(`^/v1/missions/(${UUID})/(quote|publish)$`);
  const tracking = new RegExp(`^/v1/missions/(${UUID})/tracking$`);
  const safetyHold = new RegExp(`^/v1/missions/(${UUID})/safety-hold$`);
  const incidentTransition = new RegExp(`^/v1/incidents/(${UUID})/transition$`);
  const custodyConfirm = new RegExp(`^/v1/custody/challenges/(${UUID})/confirmexport type ApiRequestHandler = (request: Request) => Promise<Response>;

export interface MissionApiHandlers {
  readonly handle: ApiRequestHandler;
}

export interface OperationsApiHandlers {
  runnerLocationSharing(request: Request): Promise<Response>;
  runnerLocation(request: Request): Promise<Response>;
  runnerAvailability(request: Request): Promise<Response>;
  runnerOffers(request: Request): Promise<Response>;
  respondToOffer(request: Request): Promise<Response>;
  dispatcherQueue(request: Request): Promise<Response>;
  incidentQueue(request: Request): Promise<Response>;
  reportIncident(request: Request): Promise<Response>;
  transitionIncident(request: Request, incidentId?: string): Promise<Response>;
  placeSafetyHold(request: Request, missionId?: string): Promise<Response>;
  missionTracking(request: Request, missionId: string): Promise<Response>;
}

export interface OutboxOperationsApiHandlers {\n  deadLetters(request: Request): Promise<Response>;\n  replay(request: Request, messageId: string): Promise<Response>;\n}\n\nexport interface CustodyApiHandlers {
  issue(request: Request): Promise<Response>;
  confirm(request: Request, challengeId: string): Promise<Response>;
}

export interface RunnerApiRouterDependencies {
  readonly missionApi: ApiRequestHandler;
  readonly operations: OperationsApiHandlers;
  readonly custody: CustodyApiHandlers;\n  readonly outboxOperations: OutboxOperationsApiHandlers;
}

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const jsonNotFound = () => new Response(JSON.stringify({ error: "ROUTE_NOT_FOUND" }), {
  status: 404,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

/**
 * Explicit HTTP composition boundary for the domain API handlers.
 * This is a Request/Response router that can be mounted by a Node, edge or serverless host.
 */
export function createRunnerApiRouter(deps: RunnerApiRouterDependencies): ApiRequestHandler {
  const missionResource = new RegExp(`^/v1/missions/(${UUID})$`);
  const missionCommand = new RegExp(`^/v1/missions/(${UUID})/(quote|publish)$`);
  const tracking = new RegExp(`^/v1/missions/(${UUID})/tracking$`);
  const safetyHold = new RegExp(`^/v1/missions/(${UUID})/safety-hold$`);
  const incidentTransition = new RegExp(`^/v1/incidents/(${UUID})/transition$`);
);\n  const outboxReplay = new RegExp(`^/v1/operations/outbox/dead-letters/(${UUID})/replayexport type ApiRequestHandler = (request: Request) => Promise<Response>;

export interface MissionApiHandlers {
  readonly handle: ApiRequestHandler;
}

export interface OperationsApiHandlers {
  runnerLocationSharing(request: Request): Promise<Response>;
  runnerLocation(request: Request): Promise<Response>;
  runnerAvailability(request: Request): Promise<Response>;
  runnerOffers(request: Request): Promise<Response>;
  respondToOffer(request: Request): Promise<Response>;
  dispatcherQueue(request: Request): Promise<Response>;
  incidentQueue(request: Request): Promise<Response>;
  reportIncident(request: Request): Promise<Response>;
  transitionIncident(request: Request, incidentId?: string): Promise<Response>;
  placeSafetyHold(request: Request, missionId?: string): Promise<Response>;
  missionTracking(request: Request, missionId: string): Promise<Response>;
}

export interface OutboxOperationsApiHandlers {\n  deadLetters(request: Request): Promise<Response>;\n  replay(request: Request, messageId: string): Promise<Response>;\n}\n\nexport interface CustodyApiHandlers {
  issue(request: Request): Promise<Response>;
  confirm(request: Request, challengeId: string): Promise<Response>;
}

export interface RunnerApiRouterDependencies {
  readonly missionApi: ApiRequestHandler;
  readonly operations: OperationsApiHandlers;
  readonly custody: CustodyApiHandlers;\n  readonly outboxOperations: OutboxOperationsApiHandlers;
}

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const jsonNotFound = () => new Response(JSON.stringify({ error: "ROUTE_NOT_FOUND" }), {
  status: 404,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

/**
 * Explicit HTTP composition boundary for the domain API handlers.
 * This is a Request/Response router that can be mounted by a Node, edge or serverless host.
 */
export function createRunnerApiRouter(deps: RunnerApiRouterDependencies): ApiRequestHandler {
  const missionResource = new RegExp(`^/v1/missions/(${UUID})$`);
  const missionCommand = new RegExp(`^/v1/missions/(${UUID})/(quote|publish)$`);
  const tracking = new RegExp(`^/v1/missions/(${UUID})/tracking$`);
  const safetyHold = new RegExp(`^/v1/missions/(${UUID})/safety-hold$`);
  const incidentTransition = new RegExp(`^/v1/incidents/(${UUID})/transition$`);
);

  return async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);

    if (pathname === "/health" || pathname === "/v1/missions" ||
        missionResource.test(pathname) || missionCommand.test(pathname)) {
      return deps.missionApi(request);
    }

    const missionTrackingMatch = pathname.match(tracking);
    if (missionTrackingMatch) return deps.operations.missionTracking(request, missionTrackingMatch[1]!);

    const safetyHoldMatch = pathname.match(safetyHold);
    if (safetyHoldMatch) return deps.operations.placeSafetyHold(request, safetyHoldMatch[1]!);

    const incidentMatch = pathname.match(incidentTransition);
    if (incidentMatch) return deps.operations.transitionIncident(request, incidentMatch[1]!);

    const outboxReplayMatch = pathname.match(outboxReplay);\n    if (outboxReplayMatch) return deps.outboxOperations.replay(request, outboxReplayMatch[1]!);\n\n    const custodyConfirmMatch = pathname.match(custodyConfirm);
    if (custodyConfirmMatch) return deps.custody.confirm(request, custodyConfirmMatch[1]!);

    if (pathname === "/v1/custody/challenges") return deps.custody.issue(request);
    if (pathname === "/v1/runner/location-sharing") return deps.operations.runnerLocationSharing(request);
    if (pathname === "/v1/runner/location") return deps.operations.runnerLocation(request);
    if (pathname === "/v1/runner/availability") return deps.operations.runnerAvailability(request);
    if (pathname === "/v1/runner/offers") return deps.operations.runnerOffers(request);
    if (pathname === "/v1/runner/offers/respond") return deps.operations.respondToOffer(request);
    if (pathname === "/v1/operations/outbox/dead-letters") return deps.outboxOperations.deadLetters(request);\n    if (pathname === "/v1/operations/dispatch-queue") return deps.operations.dispatcherQueue(request);
    if (pathname === "/v1/operations/incidents") return deps.operations.incidentQueue(request);
    if (pathname === "/v1/incidents") return deps.operations.reportIncident(request);

    return jsonNotFound();
  };
}
