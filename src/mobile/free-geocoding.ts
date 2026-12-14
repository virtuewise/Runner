export interface GeocodedPlace {
  readonly displayName: string;
  readonly countryCode: string;
  readonly locality: string;
  readonly addressLine: string;
  readonly latitude: number;
  readonly longitude: number;
}

const NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search";

/**
 * Zero-cost interactive place lookup using OpenStreetMap Nominatim.
 * Called only on explicit user search actions; validates bounds strictly.
 */
export async function searchOpenStreetMapPlace(
  query: string,
  options?: {
    readonly limit?: number;
    readonly signal?: AbortSignal;
    readonly fetchImpl?: typeof fetch;
  },
): Promise<readonly GeocodedPlace[]> {
  const normalized = query.trim();
  if (normalized.length < 3 || normalized.length > 160) {
    throw new Error("Enter between 3 and 160 characters to search for a place.");
  }

  const limit = Math.min(Math.max(options?.limit ?? 5, 1), 8);
  const url = `${NOMINATIM_SEARCH_URL}?format=jsonv2&addressdetails=1&limit=${limit}&q=${encodeURIComponent(normalized)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  const onAbort = () => controller.abort();
  options?.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const response = await (options?.fetchImpl ?? fetch)(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        "user-agent": "RunnerMobile/0.1 (open-street-place-picker)",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error("PLACE_LOOKUP_UNAVAILABLE");
    }
    const payload = await response.json();
    if (!Array.isArray(payload)) {
      throw new Error("INVALID_PLACE_LOOKUP_RESPONSE");
    }

    const places: GeocodedPlace[] = [];
    for (const item of payload) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const latitude = Number(record.lat);
      const longitude = Number(record.lon);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
          !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        continue;
      }
      const address = record.address && typeof record.address === "object"
        ? record.address as Record<string, unknown>
        : {};
      const countryCode = typeof address.country_code === "string" && /^[a-z]{2}$/i.test(address.country_code)
        ? address.country_code.toUpperCase()
        : "";
      const localityCandidate = [
        address.city,
        address.town,
        address.village,
        address.suburb,
        address.municipality,
        address.state,
      ].find((value): value is string => typeof value === "string" && value.trim().length > 0);
      const roadParts = [
        typeof address.house_number === "string" ? address.house_number.trim() : "",
        typeof address.road === "string" ? address.road.trim() : "",
      ].filter(Boolean);
      const displayName = typeof record.display_name === "string" ? record.display_name.trim() : normalized;
      const addressLine = roadParts.length > 0
        ? roadParts.join(" ")
        : displayName.split(",")[0]?.trim() || normalized;
      places.push({
        displayName,
        countryCode,
        locality: localityCandidate?.trim() ?? (displayName.split(",")[1]?.trim() || ""),
        addressLine,
        latitude,
        longitude,
      });
    }
    return places;
  } finally {
    clearTimeout(timeout);
    options?.signal?.removeEventListener("abort", onAbort);
  }
}

/** Calculates great-circle distance in kilometres; informational only (not road ETA). */
export function straightLineDistanceKm(
  a: { readonly latitude: number; readonly longitude: number },
  b: { readonly latitude: number; readonly longitude: number },
): number {
  const earthRadiusKm = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(h)));
}
