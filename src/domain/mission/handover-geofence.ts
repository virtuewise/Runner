export interface HandoverGeofenceInput {
  readonly targetLatitude: number;
  readonly targetLongitude: number;
  readonly runnerLatitude: number;
  readonly runnerLongitude: number;
  readonly accuracyMetres: number;
  readonly capturedAt: string;
  readonly expiresAt: string;
  readonly now: string;
  readonly radiusMetres?: number;
}

export type HandoverGeofenceResult =
  | { readonly ok: true; readonly distanceMetres: number }
  | { readonly ok: false; readonly reason: "INVALID_COORDINATES" | "LOCATION_NOT_CONSENTED" | "LOCATION_STALE" | "LOCATION_INACCURATE" | "OUTSIDE_HANDOVER_RADIUS" };

export const HANDOVER_GEOFENCE_RADIUS_METRES = 200;
export const HANDOVER_GEOFENCE_MAX_ACCURACY_METRES = 50;
export const HANDOVER_GEOFENCE_MAX_AGE_MS = 120_000;
const MAX_FUTURE_SKEW_MS = 30_000;

function validCoordinate(latitude: number, longitude: number): boolean {
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

function haversineMetres(
  from: { readonly latitude: number; readonly longitude: number },
  to: { readonly latitude: number; readonly longitude: number },
): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const value = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

/**
 * A custody challenge is issuable only with explicit active-mission consent,
 * a live accurate device fix and a conservative distance bound that includes
 * the reported GPS accuracy radius.
 */
export function validateHandoverGeofence(
  input: HandoverGeofenceInput & { readonly locationConsented: boolean },
): HandoverGeofenceResult {
  if (!validCoordinate(input.targetLatitude, input.targetLongitude) ||
      !validCoordinate(input.runnerLatitude, input.runnerLongitude)) {
    return { ok: false, reason: "INVALID_COORDINATES" };
  }
  if (!input.locationConsented) return { ok: false, reason: "LOCATION_NOT_CONSENTED" };
  if (!Number.isFinite(input.accuracyMetres) || input.accuracyMetres <= 0 ||
      input.accuracyMetres > HANDOVER_GEOFENCE_MAX_ACCURACY_METRES) {
    return { ok: false, reason: "LOCATION_INACCURATE" };
  }
  const now = Date.parse(input.now);
  const capturedAt = Date.parse(input.capturedAt);
  const expiresAt = Date.parse(input.expiresAt);
  if (!Number.isFinite(now) || !Number.isFinite(capturedAt) || !Number.isFinite(expiresAt) ||
      capturedAt > now + MAX_FUTURE_SKEW_MS || capturedAt < now - HANDOVER_GEOFENCE_MAX_AGE_MS ||
      expiresAt <= now || expiresAt <= capturedAt) {
    return { ok: false, reason: "LOCATION_STALE" };
  }
  const distanceMetres = haversineMetres(
    { latitude: input.runnerLatitude, longitude: input.runnerLongitude },
    { latitude: input.targetLatitude, longitude: input.targetLongitude },
  );
  const radius = input.radiusMetres ?? HANDOVER_GEOFENCE_RADIUS_METRES;
  if (!Number.isFinite(radius) || radius <= 0 || distanceMetres + input.accuracyMetres > radius) {
    return { ok: false, reason: "OUTSIDE_HANDOVER_RADIUS" };
  }
  return { ok: true, distanceMetres: Math.round(distanceMetres * 10) / 10 };
}
