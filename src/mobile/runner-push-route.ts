/** Pure deep-link allow-list for server-sent push notifications (no native imports). */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RunnerPushRoute =
  | { readonly pathname: "/operations" }
  | { readonly pathname: "/mission/[missionId]"; readonly missionId: string };

/**
 * Only the workspace and a mission detail route can be opened from a
 * notification; anything else is ignored.
 */
export function parsePushRoute(value: unknown): RunnerPushRoute | null {
  if (typeof value !== "string" || value.length > 200) return null;
  if (value === "/operations") return { pathname: "/operations" };
  const match = /^\/mission\/([0-9a-fA-F-]{36})$/.exec(value);
  if (!match || !UUID.test(match[1]!)) return null;
  return { pathname: "/mission/[missionId]", missionId: match[1]!.toLowerCase() };
}

export function pushRouteOfData(data: unknown): RunnerPushRoute | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  return parsePushRoute((data as Record<string, unknown>).route);
}
