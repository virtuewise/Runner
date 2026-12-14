import type { RunnerTone } from "../theme/runner-design-system.ts";

export interface LatLngPoint {
  readonly latitude: number;
  readonly longitude: number;
}

/** Formats a server GeoAddress or JSON projection safely for mobile display. */
export function placeLabel(value: Readonly<Record<string, unknown>>): string {
  const addressLine = typeof value.addressLine === "string" && value.addressLine.trim()
    ? value.addressLine.trim()
    : null;
  const locality = typeof value.locality === "string" && value.locality.trim()
    ? value.locality.trim()
    : null;
  const countryCode = typeof value.countryCode === "string" && value.countryCode.trim()
    ? value.countryCode.trim().toUpperCase()
    : null;

  if (addressLine && locality) return `${addressLine}, ${locality}`;
  if (addressLine) return countryCode ? `${addressLine} (${countryCode})` : addressLine;
  if (locality) return countryCode ? `${locality}, ${countryCode}` : locality;

  for (const key of ["label", "name", "address", "formattedAddress", "city"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return "Location details restricted";
}

/** Extracts validated geographic coordinates from a JSON projection object. */
export function coordinateOf(value: Readonly<Record<string, unknown>>): LatLngPoint | null {
  const latitudeValue = value.latitude;
  const longitudeValue = value.longitude;
  if ((typeof latitudeValue !== "number" && typeof latitudeValue !== "string") ||
      (typeof longitudeValue !== "number" && typeof longitudeValue !== "string") ||
      String(latitudeValue).trim() === "" || String(longitudeValue).trim() === "") {
    return null;
  }
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return null;
  }
  return { latitude, longitude };
}

/** Maps operational mission/leg/incident/offer statuses to semantic UI tones. */
export function statusTone(status: string): RunnerTone {
  const normalized = status.trim().toLowerCase();
  if (["safety_hold", "customs_hold", "disputed", "failed", "cancelled", "critical", "unavailable", "expired", "revoked"].includes(normalized)) {
    return "danger";
  }
  if (["high", "degraded", "overdue", "investigating", "stale"].includes(normalized)) {
    return "warning";
  }
  if (["delivered", "closed", "confirmed", "ready", "available", "recorded", "resolved", "in_custody", "en_route_to_destination", "accepted"].includes(normalized)) {
    return "live";
  }
  if (["open", "quoted", "offered", "runner_en_route", "at_pickup", "assigned", "triaged", "matching"].includes(normalized)) {
    return "info";
  }
  return "neutral";
}

export function formatDurationSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "None queued";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

/** Returns remaining MM:SS string until isoExpiresAt or "Expired". */
export function formatCountdownRemaining(isoExpiresAt: string | null | undefined, nowMs = Date.now()): string {
  if (!isoExpiresAt) return "Pending";
  const expiresMs = Date.parse(isoExpiresAt);
  if (!Number.isFinite(expiresMs)) return "Pending";
  const diffSeconds = Math.floor((expiresMs - nowMs) / 1000);
  if (diffSeconds <= 0) return "Expired";
  const hours = Math.floor(diffSeconds / 3600);
  const mins = Math.floor((diffSeconds % 3600) / 60);
  const secs = diffSeconds % 60;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, "0")}m`;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function friendlyApiError(error: unknown, fallback = "The operations service could not complete this request."): string {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code.replaceAll("_", " ");
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message.replaceAll("_", " ").slice(0, 180);
  }
  return fallback;
}

/** Builds a valid GeoJSON FeatureCollection LineString connecting ordered map coordinates. */
export function buildRouteGeoJson(points: readonly LatLngPoint[]): {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    properties: Record<string, never>;
    geometry: {
      type: "LineString";
      coordinates: [number, number][];
    };
  }[];
} | null {
  if (points.length < 2) return null;
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: points.map(point => [point.longitude, point.latitude] as [number, number]),
        },
      },
    ],
  };
}
