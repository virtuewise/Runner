import type { DispatcherQueueItem } from "./network-operations-queries.ts";

/** Formats coordinates only when the server marks the active-mission fix fresh and consented. */
export function formatDispatcherLocation(
  item: Pick<DispatcherQueueItem, "runnerLocationStatus" | "runnerLocation">,
  now: number = Date.now(),
): string | null {
  const location = item.runnerLocation;
  if (item.runnerLocationStatus !== "fresh" || !location) return null;
  if (!Number.isFinite(now) || !Number.isFinite(location.latitude) ||
      location.latitude < -90 || location.latitude > 90 ||
      !Number.isFinite(location.longitude) || location.longitude < -180 || location.longitude > 180 ||
      !Number.isFinite(location.accuracyMetres) || location.accuracyMetres < 0) return null;
  const capturedAt = Date.parse(location.capturedAt);
  const expiresAt = Date.parse(location.expiresAt);
  if (!Number.isFinite(capturedAt) || !Number.isFinite(expiresAt) ||
      capturedAt > now || expiresAt <= now || expiresAt <= capturedAt) return null;
  const ageSeconds = Math.max(0, Math.floor((now - capturedAt) / 1000));
  const age = ageSeconds < 60 ? `${ageSeconds}s ago` :
    ageSeconds < 3600 ? `${Math.floor(ageSeconds / 60)}m ago` :
      `${Math.floor(ageSeconds / 3600)}h ago`;
  return `CONSENTED FIX · ${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)} · ±${Math.round(location.accuracyMetres)}m · ${age}`;
}

/** Returns a public OpenStreetMap URL only for a validated fresh, consented fix. */
export function dispatcherOpenStreetMapUrl(
  item: Pick<DispatcherQueueItem, "runnerLocationStatus" | "runnerLocation">,
  now: number = Date.now(),
): string | null {
  if (!formatDispatcherLocation(item, now)) return null;
  const location = item.runnerLocation;
  if (!location) return null;
  const latitude = location.latitude.toFixed(6);
  const longitude = location.longitude.toFixed(6);
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`;
}

/** Formats freshness without leaking coordinates; invalid timestamps never become NaN UI. */
export function formatDispatcherLocationFreshness(
  item: Pick<DispatcherQueueItem, "runnerLocationStatus" | "runnerLocation">,
  now: number = Date.now(),
): string {
  if (item.runnerLocationStatus !== "fresh" || !item.runnerLocation) return "NO FRESH CONSENTED FIX";
  if (!formatDispatcherLocation(item, now)) return "FIX TIME UNKNOWN";
  const ageSeconds = Math.floor((now - Date.parse(item.runnerLocation.capturedAt)) / 1000);
  const age = ageSeconds < 60 ? `${ageSeconds}s AGO` :
    ageSeconds < 3600 ? `${Math.floor(ageSeconds / 60)}m AGO` :
      `${Math.floor(ageSeconds / 3600)}h AGO`;
  return `FIX ${age} · ±${Math.round(item.runnerLocation.accuracyMetres)}m`;
}
