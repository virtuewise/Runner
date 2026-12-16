import type { OperationsPrincipal } from "../domain/mission/network-operations-queries.ts";
import { parseDeviceId, parsePushDeviceRegistration, type PushDeviceStore } from "../domain/mission/push-notifications.ts";

export interface PushDeviceHandlerDependencies {
  readonly authenticate: (request: Request) => Promise<OperationsPrincipal | null>;
  readonly devices: PushDeviceStore;
  readonly now: () => string;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const unauthenticated = () => json({ error: "UNAUTHENTICATED" }, 401);
const methodNotAllowed = () => json({ error: "METHOD_NOT_ALLOWED" }, 405);
const invalidRequest = () => json({ error: "INVALID_REQUEST" }, 400);

/**
 * Push device registration for the authenticated account only. Every role may
 * register; tokens are never returned to the client. A client-supplied user ID
 * is never accepted — the verified principal owns the registration.
 */
export function createPushDeviceHandlers(deps: PushDeviceHandlerDependencies) {
  return {
    async register(request: Request): Promise<Response> {
      if (request.method !== "POST") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      const registration = parsePushDeviceRegistration(body);
      if (!registration) return invalidRequest();
      const device = await deps.devices.register({
        userId: principal.actorId, registration, now: deps.now(),
      });
      return json({ device }, 201);
    },

    async list(request: Request): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      return json({ devices: await deps.devices.list(principal.actorId) });
    },

    async revoke(request: Request): Promise<Response> {
      if (request.method !== "POST") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      const deviceId = parseDeviceId((body as Record<string, unknown> | null)?.deviceId);
      if (!deviceId) return invalidRequest();
      const revoked = await deps.devices.revoke({ userId: principal.actorId, deviceId, now: deps.now() });
      return revoked ? json({ revoked: true }) : json({ error: "NOT_FOUND" }, 404);
    },
  };
}
