import type { DispatcherQueueItem } from "./network-operations-queries.ts";

export interface DispatcherMapMarker {
  readonly id: string;
  readonly kind: "pickup" | "destination" | "runner";
  readonly latitude: number;
  readonly longitude: number;
  readonly label: string;
  readonly accuracyMetres?: number;
  readonly capturedAt?: string;
}

interface Coordinates {
  readonly latitude: number;
  readonly longitude: number;
}

function coordinates(value: Readonly<Record<string, unknown>>): Coordinates | null {
  const latitude = value.latitude;
  const longitude = value.longitude;
  if (typeof latitude !== "number" || !Number.isFinite(latitude) ||
      latitude < -90 || latitude > 90 ||
      typeof longitude !== "number" || !Number.isFinite(longitude) ||
      longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function placeLabel(value: Readonly<Record<string, unknown>>, fallback: string): string {
  for (const key of ["label", "name", "address", "formattedAddress", "locality"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim().slice(0, 160);
  }
  return fallback;
}

function freshRunnerCoordinates(
  item: Pick<DispatcherQueueItem, "runnerLocationStatus" | "runnerLocation">,
  now: number,
): boolean {
  const location = item.runnerLocation;
  if (item.runnerLocationStatus !== "fresh" || !location ||
      !Number.isFinite(location.latitude) || location.latitude < -90 || location.latitude > 90 ||
      !Number.isFinite(location.longitude) || location.longitude < -180 || location.longitude > 180 ||
      !Number.isFinite(location.accuracyMetres) || location.accuracyMetres <= 0 ||
      location.accuracyMetres > 100) return false;
  const capturedAt = Date.parse(location.capturedAt);
  const expiresAt = Date.parse(location.expiresAt);
  return Number.isFinite(capturedAt) && Number.isFinite(expiresAt) &&
    capturedAt <= now && expiresAt > now && expiresAt > capturedAt;
}

/**
 * Projects dispatcher-authorized mission places and a fresh, consented Runner fix
 * into map-ready markers. This function never geocodes addresses or invents points.
 */
export function projectDispatcherMapMarkers(
  item: Pick<DispatcherQueueItem,
    "missionId" | "legId" | "pickup" | "destination" | "runnerLocationStatus" | "runnerLocation">,
  now: number = Date.now(),
): readonly DispatcherMapMarker[] {
  if (!Number.isFinite(now)) return [];
  const markers: DispatcherMapMarker[] = [];
  const pickup = coordinates(item.pickup);
  if (pickup) markers.push({
    id: `${item.legId}:pickup`,
    kind: "pickup",
    ...pickup,
    label: placeLabel(item.pickup, "Pickup"),
  });
  const destination = coordinates(item.destination);
  if (destination) markers.push({
    id: `${item.legId}:destination`,
    kind: "destination",
    ...destination,
    label: placeLabel(item.destination, "Destination"),
  });
  if (freshRunnerCoordinates(item, now) && item.runnerLocation) {
    markers.push({
      id: `${item.legId}:runner`,
      kind: "runner",
      latitude: item.runnerLocation.latitude,
      longitude: item.runnerLocation.longitude,
      label: "Runner",
      accuracyMetres: item.runnerLocation.accuracyMetres,
      capturedAt: item.runnerLocation.capturedAt,
    });
  }
  return markers;
}
