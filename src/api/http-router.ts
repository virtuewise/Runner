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
  dispatcherCandidateRecommendations(request: Request, legId?: string): Promise<Response>;
  createDispatcherOffer(request: Request, legId?: string): Promise<Response>;
  incidentQueue(request: Request): Promise<Response>;
  reportIncident(request: Request): Promise<Response>;
  transitionIncident(request: Request, incidentId?: string): Promise<Response>;
  incidentTimeline(request: Request, incidentId?: string): Promise<Response>;
  placeSafetyHold(request: Request, missionId?: string): Promise<Response>;
  releaseSafetyHold(request: Request, missionId?: string): Promise<Response>;
  missionTracking(request: Request, missionId: string): Promise<Response>;
  missionEvents(request: Request, missionId: string): Promise<Response>;
  missionEventStream(request: Request, missionId: string): Promise<Response>;
}
export interface OutboxOperationsApiHandlers {
  deadLetters(request: Request): Promise<Response>;
  replay(request: Request, messageId: string): Promise<Response>;
}
export interface CustodyApiHandlers {
  issue(request: Request): Promise<Response>;
  confirm(request: Request, challengeId: string): Promise<Response>;
}
export interface RunnerApiRouterDependencies {
  readonly missionApi: ApiRequestHandler;
  readonly operations: OperationsApiHandlers;
  readonly custody: CustodyApiHandlers;
  readonly outboxOperations: OutboxOperationsApiHandlers;
}
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const jsonNotFound = () => new Response(JSON.stringify({ error: "ROUTE_NOT_FOUND" }), {
  status: 404,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

/** Explicit Request/Response routing boundary for API handlers. */
export function createRunnerApiRouter(deps: RunnerApiRouterDependencies): ApiRequestHandler {
  const missionResource = new RegExp(`^/v1/missions/(${UUID})$`);
  const missionCommand = new RegExp(`^/v1/missions/(${UUID})/(quote|publish)$`);
  const tracking = new RegExp(`^/v1/missions/(${UUID})/tracking$`);
  const dispatchCandidates = new RegExp(`^/v1/operations/dispatch-legs/(${UUID})/candidatesexport type ApiRequestHandler = (request: Request) => Promise<Response>;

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
  dispatcherCandidateRecommendations(request: Request, legId?: string): Promise<Response>;
  createDispatcherOffer(request: Request, legId?: string): Promise<Response>;
  incidentQueue(request: Request): Promise<Response>;
  reportIncident(request: Request): Promise<Response>;
  transitionIncident(request: Request, incidentId?: string): Promise<Response>;
  incidentTimeline(request: Request, incidentId?: string): Promise<Response>;
  placeSafetyHold(request: Request, missionId?: string): Promise<Response>;
  releaseSafetyHold(request: Request, missionId?: string): Promise<Response>;
  missionTracking(request: Request, missionId: string): Promise<Response>;
  missionEvents(request: Request, missionId: string): Promise<Response>;
  missionEventStream(request: Request, missionId: string): Promise<Response>;
}
export interface OutboxOperationsApiHandlers {
  deadLetters(request: Request): Promise<Response>;
  replay(request: Request, messageId: string): Promise<Response>;
}
export interface CustodyApiHandlers {
  issue(request: Request): Promise<Response>;
  confirm(request: Request, challengeId: string): Promise<Response>;
}
export interface RunnerApiRouterDependencies {
  readonly missionApi: ApiRequestHandler;
  readonly operations: OperationsApiHandlers;
  readonly custody: CustodyApiHandlers;
  readonly outboxOperations: OutboxOperationsApiHandlers;
}
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const jsonNotFound = () => new Response(JSON.stringify({ error: "ROUTE_NOT_FOUND" }), {
  status: 404,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

/** Explicit Request/Response routing boundary for API handlers. */
export function createRunnerApiRouter(deps: RunnerApiRouterDependencies): ApiRequestHandler {
  const missionResource = new RegExp(`^/v1/missions/(${UUID})$`);
  const missionCommand = new RegExp(`^/v1/missions/(${UUID})/(quote|publish)$`);
  const tracking = new RegExp(`^/v1/missions/(${UUID})/tracking$`);
);
  const dispatchOffers = new RegExp(`^/v1/operations/dispatch-legs/(${UUID})/offersexport type ApiRequestHandler = (request: Request) => Promise<Response>;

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
  dispatcherCandidateRecommendations(request: Request, legId?: string): Promise<Response>;
  createDispatcherOffer(request: Request, legId?: string): Promise<Response>;
  incidentQueue(request: Request): Promise<Response>;
  reportIncident(request: Request): Promise<Response>;
  transitionIncident(request: Request, incidentId?: string): Promise<Response>;
  incidentTimeline(request: Request, incidentId?: string): Promise<Response>;
  placeSafetyHold(request: Request, missionId?: string): Promise<Response>;
  releaseSafetyHold(request: Request, missionId?: string): Promise<Response>;
  missionTracking(request: Request, missionId: string): Promise<Response>;
  missionEvents(request: Request, missionId: string): Promise<Response>;
  missionEventStream(request: Request, missionId: string): Promise<Response>;
}
export interface OutboxOperationsApiHandlers {
  deadLetters(request: Request): Promise<Response>;
  replay(request: Request, messageId: string): Promise<Response>;
}
export interface CustodyApiHandlers {
  issue(request: Request): Promise<Response>;
  confirm(request: Request, challengeId: string): Promise<Response>;
}
export interface RunnerApiRouterDependencies {
  readonly missionApi: ApiRequestHandler;
  readonly operations: OperationsApiHandlers;
  readonly custody: CustodyApiHandlers;
  readonly outboxOperations: OutboxOperationsApiHandlers;
}
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const jsonNotFound = () => new Response(JSON.stringify({ error: "ROUTE_NOT_FOUND" }), {
  status: 404,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

/** Explicit Request/Response routing boundary for API handlers. */
export function createRunnerApiRouter(deps: RunnerApiRouterDependencies): ApiRequestHandler {
  const missionResource = new RegExp(`^/v1/missions/(${UUID})$`);
  const missionCommand = new RegExp(`^/v1/missions/(${UUID})/(quote|publish)$`);
  const tracking = new RegExp(`^/v1/missions/(${UUID})/tracking$`);
);
  const missionEvents = new RegExp(`^/v1/missions/(${UUID})/events$`);
  const missionEventStream = new RegExp(`^/v1/missions/(${UUID})/events/stream$`);
  const safetyHold = new RegExp(`^/v1/missions/(${UUID})/safety-hold$`);
  const safetyHoldRelease = new RegExp(`^/v1/missions/(${UUID})/safety-hold/release$`);
  const incidentTransition = new RegExp(`^/v1/incidents/(${UUID})/transition$`);
  const incidentTimeline = new RegExp(`^/v1/incidents/(${UUID})/timeline$`);
  const custodyConfirm = new RegExp(`^/v1/custody/challenges/(${UUID})/confirm$`);
  const outboxReplay = new RegExp(`^/v1/operations/outbox/dead-letters/(${UUID})/replay$`);

  return async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (pathname === "/health" || pathname === "/v1/missions" ||
        missionResource.test(pathname) || missionCommand.test(pathname)) return deps.missionApi(request);

    const dispatchOffersMatch = pathname.match(dispatchOffers);
    if (dispatchOffersMatch)
      return deps.operations.createDispatcherOffer(request, dispatchOffersMatch[1]!);

    const dispatchCandidatesMatch = pathname.match(dispatchCandidates);
    if (dispatchCandidatesMatch)
      return deps.operations.dispatcherCandidateRecommendations(request, dispatchCandidatesMatch[1]!);

    const missionEventStreamMatch = pathname.match(missionEventStream);
    if (missionEventStreamMatch) return deps.operations.missionEventStream(request, missionEventStreamMatch[1]!);
    const missionEventsMatch = pathname.match(missionEvents);
    if (missionEventsMatch) return deps.operations.missionEvents(request, missionEventsMatch[1]!);
    const missionTrackingMatch = pathname.match(tracking);
    if (missionTrackingMatch) return deps.operations.missionTracking(request, missionTrackingMatch[1]!);
    const safetyHoldReleaseMatch = pathname.match(safetyHoldRelease);
    if (safetyHoldReleaseMatch) return deps.operations.releaseSafetyHold(request, safetyHoldReleaseMatch[1]!);
    const safetyHoldMatch = pathname.match(safetyHold);
    if (safetyHoldMatch) return deps.operations.placeSafetyHold(request, safetyHoldMatch[1]!);
    const incidentMatch = pathname.match(incidentTransition);
    if (incidentMatch) return deps.operations.transitionIncident(request, incidentMatch[1]!);
    const incidentTimelineMatch = pathname.match(incidentTimeline);
    if (incidentTimelineMatch) return deps.operations.incidentTimeline(request, incidentTimelineMatch[1]!);
    const replayMatch = pathname.match(outboxReplay);
    if (replayMatch) return deps.outboxOperations.replay(request, replayMatch[1]!);
    const custodyMatch = pathname.match(custodyConfirm);
    if (custodyMatch) return deps.custody.confirm(request, custodyMatch[1]!);

    if (pathname === "/v1/custody/challenges") return deps.custody.issue(request);
    if (pathname === "/v1/runner/location-sharing") return deps.operations.runnerLocationSharing(request);
    if (pathname === "/v1/runner/location") return deps.operations.runnerLocation(request);
    if (pathname === "/v1/runner/availability") return deps.operations.runnerAvailability(request);
    if (pathname === "/v1/runner/offers") return deps.operations.runnerOffers(request);
    if (pathname === "/v1/runner/offers/respond") return deps.operations.respondToOffer(request);
    if (pathname === "/v1/operations/outbox/dead-letters") return deps.outboxOperations.deadLetters(request);
    if (pathname === "/v1/operations/dispatch-queue") return deps.operations.dispatcherQueue(request);
    if (pathname === "/v1/operations/incidents") return deps.operations.incidentQueue(request);
    if (pathname === "/v1/incidents") return deps.operations.reportIncident(request);
    return jsonNotFound();
  };
}
