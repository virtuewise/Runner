import type { OperationsPrincipal } from "../domain/mission/network-operations-queries.ts";
import type { OutboxOperationsStore } from "../domain/mission/outbox-operations.ts";

export interface OutboxOperationsHandlerDependencies {
  readonly authenticate: (request: Request) => Promise<OperationsPrincipal | null>;
  readonly store: OutboxOperationsStore;
  readonly now: () => string;
}
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createOutboxOperationsHandlers(deps: OutboxOperationsHandlerDependencies) {
  const authorize = async (request: Request) => {
    const principal = await deps.authenticate(request);
    if (!principal) return { response: json({ error: "UNAUTHENTICATED" }, 401) } as const;
    if (principal.role !== "dispatcher" && principal.role !== "trust_operator")
      return { response: json({ error: "FORBIDDEN" }, 403) } as const;
    return { principal } as const;
  };
  return {
    async deadLetters(request: Request): Promise<Response> {
      if (request.method !== "GET") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
      const auth = await authorize(request);
      if ("response" in auth) return auth.response;
      const rawLimit = new URL(request.url).searchParams.get("limit");
      const limit = rawLimit === null ? 50 : Number(rawLimit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) return json({ error: "INVALID_REQUEST" }, 400);
      const [items, metrics] = await Promise.all([
        deps.store.listDeadLetters({ limit }), deps.store.getMetrics(),
      ]);
      return json({ deadLetters: items, metrics });
    },
    async replay(request: Request, messageId: string): Promise<Response> {
      if (request.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
      const auth = await authorize(request);
      if ("response" in auth) return auth.response;
      if (!UUID.test(messageId)) return json({ error: "INVALID_REQUEST" }, 400);
      let body: unknown;
      try { body = await request.json(); } catch { return json({ error: "INVALID_REQUEST" }, 400); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "INVALID_REQUEST" }, 400);
      const input = body as Record<string, unknown>;
      if (typeof input.reason !== "string" || input.reason.trim().length < 3 || input.reason.length > 500 ||
          typeof input.idempotencyKey !== "string" || input.idempotencyKey.length < 1 ||
          input.idempotencyKey.length > 128) return json({ error: "INVALID_REQUEST" }, 400);
      const result = await deps.store.replayDeadLetter({
        id: messageId, actorId: auth.principal.actorId, reason: input.reason.trim(),
        idempotencyKey: input.idempotencyKey, now: deps.now(),
      });
      if (result === "not_found") return json({ error: "DEAD_LETTER_NOT_FOUND" }, 404);
      if (result === "conflict") return json({ error: "IDEMPOTENCY_CONFLICT" }, 409);
      return json({ replayed: result === "replayed", alreadyReplayed: result === "already_replayed" });
    },
  };
}
