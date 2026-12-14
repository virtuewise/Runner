import React, { useEffect, useMemo, useState } from "react";
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import * as Crypto from "expo-crypto";
import * as Location from "expo-location";
import { Camera, GeoJSONSource, Layer, Map, Marker } from "@maplibre/maplibre-react-native";
import runnerIcon from "../../assets/runner-icon.png";
import type { GeoAddress, Mission, MissionTerms } from "../../src/domain/mission/types.ts";
import { resolveDispatcherMapStyleUrl } from "../../src/domain/mission/dispatcher-map-style.ts";
import { ApiSessionError } from "../../src/api/api-session.ts";
import {
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
} from "../../src/api/operations-runtime.ts";
import { runnerSupabaseAuth } from "../../src/mobile/supabase-auth.ts";
import type { RunnerRole } from "../../src/mobile/runner-role.ts";
import {
  searchOpenStreetMapPlace,
  straightLineDistanceKm,
  type GeocodedPlace,
} from "../../src/mobile/free-geocoding.ts";
import { formatRunnerDateTime, formatRunnerMoney } from "../../src/i18n/format.ts";
import { useRunnerLanguage } from "../../src/i18n/runner-language.tsx";
import { RunnerTheme } from "../../src/ui/theme/runner-design-system.ts";
import {
  RunnerButton,
  RunnerCard,
  RunnerNotice,
  RunnerStatusBadge,
  RunnerTopBar,
} from "../../src/ui/components/index.ts";
import { buildRouteGeoJson } from "../../src/ui/format/presentation.ts";

type Pin = { latitude: number; longitude: number };
type AddressDraft = {
  countryCode: string;
  locality: string;
  addressLine: string;
  pin: Pin | null;
};
type Category = MissionTerms["category"];
type VehicleClass = NonNullable<MissionTerms["requiredVehicleClass"]>;

const MAP_STYLE =
  resolveDispatcherMapStyleUrl(process.env.EXPO_PUBLIC_RUNNER_MAP_STYLE_URL) ??
  "https://tiles.openfreemap.org/styles/liberty";

const CAPABILITY_PRESETS = [
  "fragile",
  "signature-required",
  "tamper-evident",
  "cold-chain",
  "priority",
] as const;

function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

function minorUnits(value: string, currency: string): number | null {
  if (!/^[A-Z]{3}$/.test(currency) || !/^\d+(?:\.\d{1,4})?$/.test(value.trim())) return null;
  const amount = Number(value);
  const digits = currencyDigits(currency);
  const fraction = value.trim().split(".")[1] ?? "";
  if (!Number.isFinite(amount) || amount < 0 || fraction.length > digits) return null;
  const minor = Math.round(amount * 10 ** digits);
  return Number.isSafeInteger(minor) ? minor : null;
}

function inputAddress(draft: AddressDraft): GeoAddress | null {
  const countryCode = draft.countryCode.trim().toUpperCase();
  const locality = draft.locality.trim();
  const addressLine = draft.addressLine.trim();
  if (!/^[A-Z]{2}$/.test(countryCode) || !locality || !addressLine || !draft.pin) return null;
  return {
    countryCode,
    locality,
    addressLine,
    latitude: draft.pin.latitude,
    longitude: draft.pin.longitude,
  };
}

function errorLabel(error: unknown): string {
  if (error instanceof ApiSessionError) {
    if (error.code === "MANIFEST_SCREENING_REQUIRED")
      return "The manifest screening provider did not approve this request. No mission was created.";
    if (error.code === "FORBIDDEN")
      return "This account does not have requester permission.";
    if (error.code === "ROUTING_PROVIDER_UNAVAILABLE")
      return "The routing service is unavailable. Your mission has not been published.";
    return `${error.code} · ${error.status}`;
  }
  return error instanceof Error ? error.message : "The mission request could not be completed.";
}

export default function NewMissionScreen() {
  const router = useRouter();
  const { locale, t } = useRunnerLanguage();
  const [sessionReady, setSessionReady] = useState(hasRunnerOperationsSession());
  const [accountRole, setAccountRole] = useState<RunnerRole | null>(() => {
    const state = runnerSupabaseAuth.getState();
    return state.status === "signed_in" ? state.user.runnerRole ?? null : null;
  });

  const [step, setStep] = useState<1 | 2>(1);
  const [category, setCategory] = useState<Category>("parcel");
  const [description, setDescription] = useState("");
  const [currency, setCurrency] = useState("ZAR");
  const [declaredValue, setDeclaredValue] = useState("");
  const [weightGrams, setWeightGrams] = useState("");
  const [capabilities, setCapabilities] = useState("");
  const [vehicleClass, setVehicleClass] = useState<VehicleClass | null>(null);
  const [pickup, setPickup] = useState<AddressDraft>({ countryCode: "ZA", locality: "", addressLine: "", pin: null });
  const [destination, setDestination] = useState<AddressDraft>({ countryCode: "ZA", locality: "", addressLine: "", pin: null });
  const [pinTarget, setPinTarget] = useState<"pickup" | "destination">("pickup");
  const [placeQuery, setPlaceQuery] = useState("");
  const [placeResults, setPlaceResults] = useState<readonly GeocodedPlace[]>([]);
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [deviceLocation, setDeviceLocation] = useState<Pin | null>(null);
  const [mission, setMission] = useState<Mission | null>(null);
  const [createAttempted, setCreateAttempted] = useState(false);
  const [createKey] = useState(() => Crypto.randomUUID());
  const [quoteKey] = useState(() => Crypto.randomUUID());
  const [publishKey] = useState(() => Crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => subscribeRunnerOperationsSession(() => setSessionReady(hasRunnerOperationsSession())), []);
  useEffect(() => runnerSupabaseAuth.subscribe(state => {
    setAccountRole(state.status === "signed_in" ? state.user.runnerRole ?? null : null);
  }), []);

  const parsedCapabilities = useMemo(
    () => capabilities.split(",").map(value => value.trim()).filter(Boolean),
    [capabilities],
  );

  const toggleCapabilityPreset = (tag: string) => {
    const exists = parsedCapabilities.includes(tag);
    const next = exists
      ? parsedCapabilities.filter(item => item !== tag)
      : [...parsedCapabilities, tag];
    setCapabilities(next.join(", "));
  };

  const mapPoints = [pickup.pin, destination.pin, deviceLocation].filter((point): point is Pin => point !== null);
  const routeGeoJson = useMemo(() => {
    if (!pickup.pin || !destination.pin) return null;
    return buildRouteGeoJson([pickup.pin, destination.pin]);
  }, [pickup.pin, destination.pin]);

  const straightKm = useMemo(() => {
    if (!pickup.pin || !destination.pin) return null;
    return straightLineDistanceKm(pickup.pin, destination.pin);
  }, [pickup.pin, destination.pin]);

  const mapCenter = mapPoints.length
    ? {
        longitude: mapPoints.reduce((sum, point) => sum + point.longitude, 0) / mapPoints.length,
        latitude: mapPoints.reduce((sum, point) => sum + point.latitude, 0) / mapPoints.length,
      }
    : { longitude: 28.0473, latitude: -26.2041 };
  const mapZoom = pickup.pin && destination.pin ? 10 : mapPoints.length ? 12 : 4;

  const selectMapPin = (event: { nativeEvent: { lngLat: readonly [number, number] } }) => {
    const [longitude, latitude] = event.nativeEvent.lngLat;
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return;
    const pin = { latitude, longitude };
    if (pinTarget === "pickup") setPickup(current => ({ ...current, pin }));
    else setDestination(current => ({ ...current, pin }));
    setMapError(null);
  };

  const lookupPlace = async () => {
    setMapError(null);
    setSearchingPlace(true);
    try {
      const results = await searchOpenStreetMapPlace(placeQuery);
      setPlaceResults(results);
      if (!results.length) {
        setMapError("No matching OpenStreetMap places found. Try a broader locality or tap the map directly.");
      }
    } catch (cause) {
      setMapError(cause instanceof Error ? cause.message.replaceAll("_", " ") : "Place lookup failed.");
    } finally {
      setSearchingPlace(false);
    }
  };

  const applyGeocodedPlace = (place: GeocodedPlace) => {
    const update = (current: AddressDraft): AddressDraft => ({
      countryCode: place.countryCode || current.countryCode,
      locality: place.locality || current.locality,
      addressLine: place.addressLine || current.addressLine,
      pin: { latitude: place.latitude, longitude: place.longitude },
    });
    if (pinTarget === "pickup") setPickup(update);
    else setDestination(update);
    setPlaceResults([]);
    setPlaceQuery("");
    setMapError(null);
  };

  const swapEndpoints = () => {
    setPickup(destination);
    setDestination(pickup);
  };

  const locateForSelectedPin = async () => {
    setLocating(true);
    setMapError(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        setMapError("Location permission was not granted. Place the pin on the map manually.");
        return;
      }
      const fix = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const pin = { latitude: fix.coords.latitude, longitude: fix.coords.longitude };
      setDeviceLocation(pin);
      if (pinTarget === "pickup") setPickup(current => ({ ...current, pin }));
      else setDestination(current => ({ ...current, pin }));
    } catch {
      setMapError("Device location could not be read.");
    } finally {
      setLocating(false);
    }
  };

  const advanceToRouteStep = () => {
    setError(null);
    const valueMinor = minorUnits(declaredValue, currency);
    const weight = Number(weightGrams);
    if (description.trim().length < 3) return setError("Add a clear description of the item to transport.");
    if (valueMinor === null) return setError("Enter a valid declared value for the selected 3-letter currency.");
    if (!Number.isSafeInteger(weight) || weight < 0) return setError("Weight must be a non-negative whole number of grams.");
    if (parsedCapabilities.length > 20 || parsedCapabilities.some(value => value.length > 80)) {
      return setError("Use up to 20 capability labels, each at most 80 characters.");
    }
    setStep(2);
  };

  const createMission = async () => {
    setError(null);
    if (!sessionReady || accountRole !== "requester") {
      setError("A connected requester account is required.");
      return;
    }
    const pickupGeo = inputAddress(pickup);
    const destinationGeo = inputAddress(destination);
    const valueMinor = minorUnits(declaredValue, currency);
    const weight = Number(weightGrams);
    if (description.trim().length < 3) return setError("Add a clear item description.");
    if (!pickupGeo || !destinationGeo) return setError("Complete both addresses and place both P & D pins on the map.");
    if (valueMinor === null) return setError("Enter a valid declared value.");
    if (!Number.isSafeInteger(weight) || weight < 0) return setError("Weight must be a whole number of grams.");
    const terms: MissionTerms = {
      category,
      description: description.trim(),
      currency,
      declaredValueMinor: valueMinor,
      weightGrams: weight,
      pickup: pickupGeo,
      destination: destinationGeo,
      requiredCapabilities: parsedCapabilities,
      ...(vehicleClass ? { requiredVehicleClass: vehicleClass } : {}),
      prohibitedItemScreeningPassed: false,
    };
    const client = getRunnerOperationsClient();
    if (!client) return setError("Runner API session is not connected.");
    setCreateAttempted(true);
    setBusy(true);
    try {
      const created = await client.createMission(terms, createKey);
      setMission(created);
    } catch (cause) {
      setError(errorLabel(cause));
    } finally {
      setBusy(false);
    }
  };

  const requestQuote = async () => {
    if (!mission) return;
    const client = getRunnerOperationsClient();
    if (!client) return setError("Runner API session is not connected.");
    setBusy(true);
    setError(null);
    try {
      setMission(await client.quoteMission(mission.id, mission.version, quoteKey));
    } catch (cause) {
      setError(errorLabel(cause));
    } finally {
      setBusy(false);
    }
  };

  const publishMission = async () => {
    if (!mission) return;
    const client = getRunnerOperationsClient();
    if (!client) return setError("Runner API session is not connected.");
    setBusy(true);
    setError(null);
    try {
      const published = await client.publishMission(mission.id, mission.version, publishKey);
      router.replace({ pathname: "/mission/[missionId]", params: { missionId: published.id } });
    } catch (cause) {
      setError(errorLabel(cause));
    } finally {
      setBusy(false);
    }
  };

  if (!sessionReady || accountRole !== "requester") {
    return (
      <SafeAreaView style={s.safe}>
        <ScrollView contentContainerStyle={s.page}>
          <RunnerTopBar logoSource={runnerIcon} backLabel="OPERATIONS" onBack={() => router.back()} />
          <RunnerNotice
            title={t("requester.accessRequired")}
            body={t("requester.accessMessage")}
            tone="warning"
            action={<RunnerButton label={t("requester.back")} variant="secondary" compact onPress={() => router.back()} />}
          />
        </ScrollView>
      </SafeAreaView>
    );
  }

  const currentStage = mission ? 3 : step;

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <RunnerTopBar logoSource={runnerIcon} backLabel="OPERATIONS" onBack={() => router.back()} />

        <View style={s.heading}>
          <Text style={s.eyebrow}>{t("requester.eyebrow")}</Text>
          <Text style={s.title}>{t("requester.title")}</Text>
          <Text style={s.subtitle}>{t("requester.subtitle")}</Text>
        </View>

        <View style={s.stepBar}>
          {[
            { num: 1 as const, label: "1. MANIFEST" },
            { num: 2 as const, label: "2. ROUTE & PINS" },
            { num: 3 as const, label: "3. QUOTE & PUBLISH" },
          ].map(item => (
            <Pressable
              key={item.num}
              disabled={mission !== null || item.num === 3}
              onPress={() => { if (!mission && (item.num === 1 || item.num === 2)) setStep(item.num); }}
              style={[s.stepPill, currentStage === item.num ? s.stepPillActive : null]}
            >
              <Text style={[s.stepPillText, currentStage === item.num ? s.stepPillTextActive : null]}>
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {!mission && step === 1 ? (
          <RunnerCard style={s.panel}>
            <Text style={s.sectionTitle}>{t("requester.itemDetails")}</Text>
            <View style={s.chipRow}>
              {(["document", "parcel", "retail_collection", "other"] as const).map(value => (
                <Pressable
                  key={value}
                  onPress={() => setCategory(value)}
                  style={[s.chip, category === value ? s.chipActive : null]}
                >
                  <Text style={[s.chipText, category === value ? s.chipTextActive : null]}>
                    {value.replace("_", " ").toUpperCase()}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Field
              label="DESCRIPTION"
              value={description}
              onChangeText={setDescription}
              placeholder="Describe cargo contents and handling instructions"
              multiline
            />

            <View style={s.twoColumns}>
              <View style={s.flex}>
                <Field
                  label="CURRENCY"
                  value={currency}
                  onChangeText={value => setCurrency(value.toUpperCase().slice(0, 3))}
                  placeholder="ZAR"
                  autoCapitalize="characters"
                />
              </View>
              <View style={s.flex}>
                <Field
                  label="DECLARED VALUE"
                  value={declaredValue}
                  onChangeText={setDeclaredValue}
                  placeholder="e.g. 250.00"
                  keyboardType="decimal-pad"
                />
              </View>
            </View>

            <Field
              label="WEIGHT (GRAMS)"
              value={weightGrams}
              onChangeText={setWeightGrams}
              placeholder="e.g. 850"
              keyboardType="number-pad"
            />

            <Text style={s.label}>{t("requester.vehicleClass")}</Text>
            <View style={s.chipRow}>
              {([null, "foot", "bicycle", "motorcycle", "car", "van"] as const).map(value => (
                <Pressable
                  key={value ?? "any"}
                  onPress={() => setVehicleClass(value)}
                  style={[s.chip, vehicleClass === value ? s.chipActive : null]}
                >
                  <Text style={[s.chipText, vehicleClass === value ? s.chipTextActive : null]}>
                    {value ? value.toUpperCase() : "ANY VEHICLE"}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={s.label}>REQUIRED CAPABILITIES</Text>
            <View style={s.chipRow}>
              {CAPABILITY_PRESETS.map(tag => {
                const selected = parsedCapabilities.includes(tag);
                return (
                  <Pressable
                    key={tag}
                    onPress={() => toggleCapabilityPreset(tag)}
                    style={[s.chip, selected ? s.chipActive : null]}
                  >
                    <Text style={[s.chipText, selected ? s.chipTextActive : null]}>
                      {selected ? `✓ ${tag.toUpperCase()}` : `+ ${tag.toUpperCase()}`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Field
              label="CUSTOM CAPABILITIES (COMMA SEPARATED)"
              value={capabilities}
              onChangeText={setCapabilities}
              placeholder="e.g. fragile, cold-chain"
            />

            {error ? <RunnerNotice title="CHECK DETAILS" body={error} tone="danger" /> : null}

            <RunnerButton label="CONTINUE TO ROUTE & MAP ↗" onPress={advanceToRouteStep} />
          </RunnerCard>
        ) : null}

        {!mission && step === 2 ? (
          <View pointerEvents={createAttempted ? "none" : "auto"} style={s.stack}>
            <RunnerCard style={s.panel}>
              <View style={s.routeHeaderRow}>
                <Text style={s.sectionTitle}>{t("requester.pickupDelivery")}</Text>
                <RunnerButton label="SWAP P ↔ D" variant="subtle" compact onPress={swapEndpoints} />
              </View>

              <Text style={s.label}>TARGET FOR MAP TAP & OPENSTREETMAP SEARCH</Text>
              <View style={s.chipRow}>
                <Pressable
                  onPress={() => setPinTarget("pickup")}
                  style={[s.chip, pinTarget === "pickup" ? s.chipActive : null]}
                >
                  <Text style={[s.chipText, pinTarget === "pickup" ? s.chipTextActive : null]}>
                    P · {t("requester.pickupPin")}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setPinTarget("destination")}
                  style={[s.chip, pinTarget === "destination" ? s.chipActive : null]}
                >
                  <Text style={[s.chipText, pinTarget === "destination" ? s.chipTextActive : null]}>
                    D · {t("requester.destinationPin")}
                  </Text>
                </Pressable>
                <RunnerButton
                  label={t("requester.useLocation")}
                  variant="secondary"
                  compact
                  busy={locating}
                  onPress={() => void locateForSelectedPin()}
                />
              </View>

              <View style={s.searchBox}>
                <TextInput
                  value={placeQuery}
                  onChangeText={setPlaceQuery}
                  placeholder={`Search OpenStreetMap for ${pinTarget} address…`}
                  placeholderTextColor={RunnerTheme.color.textSecondary}
                  style={s.searchInput}
                />
                <RunnerButton
                  label="SEARCH OSM"
                  variant="secondary"
                  compact
                  busy={searchingPlace}
                  disabled={placeQuery.trim().length < 3}
                  onPress={() => void lookupPlace()}
                />
              </View>

              {placeResults.length ? (
                <View style={s.resultsList}>
                  {placeResults.map((place, index) => (
                    <Pressable
                      key={`${place.latitude}:${place.longitude}:${index}`}
                      onPress={() => applyGeocodedPlace(place)}
                      style={s.resultItem}
                    >
                      <Text style={s.resultTitle}>{place.addressLine}{place.locality ? `, ${place.locality}` : ""}</Text>
                      <Text style={s.resultSub} numberOfLines={2}>{place.displayName}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              <View style={s.mapWrap}>
                <Map
                  style={s.map}
                  mapStyle={MAP_STYLE}
                  attribution
                  logo
                  compass
                  scaleBar
                  onPress={selectMapPin}
                  onDidFailLoadingMap={() => setMapError("Map tiles could not be loaded.")}
                >
                  <Camera
                    key={`${mapCenter.longitude.toFixed(5)}:${mapCenter.latitude.toFixed(5)}:${mapZoom}`}
                    initialViewState={{ center: [mapCenter.longitude, mapCenter.latitude], zoom: mapZoom }}
                  />
                  {routeGeoJson ? (
                    <GeoJSONSource id="draft-route" data={routeGeoJson}>
                      <Layer
                        id="draft-route-line"
                        type="line"
                        source="draft-route"
                        paint={{
                          "line-color": "#283618",
                          "line-width": 3,
                          "line-dasharray": [2, 1.5],
                        }}
                      />
                    </GeoJSONSource>
                  ) : null}
                  {pickup.pin ? (
                    <Marker id="pickup-pin" lngLat={[pickup.pin.longitude, pickup.pin.latitude]}>
                      <View style={[s.marker, s.pickupMarker]}><Text style={s.markerText}>P</Text></View>
                    </Marker>
                  ) : null}
                  {destination.pin ? (
                    <Marker id="destination-pin" lngLat={[destination.pin.longitude, destination.pin.latitude]}>
                      <View style={[s.marker, s.destinationMarker]}><Text style={s.markerText}>D</Text></View>
                    </Marker>
                  ) : null}
                </Map>
              </View>

              <View style={s.pinSummaryRow}>
                <Text style={s.pinText}>
                  P: {pickup.pin ? `${pickup.pin.latitude.toFixed(5)}, ${pickup.pin.longitude.toFixed(5)}` : "Not pinned"}
                </Text>
                <Text style={s.pinText}>
                  D: {destination.pin ? `${destination.pin.latitude.toFixed(5)}, ${destination.pin.longitude.toFixed(5)}` : "Not pinned"}
                </Text>
                {straightKm !== null ? (
                  <RunnerStatusBadge label={`~${straightKm.toFixed(1)} KM DIRECT`} tone="info" />
                ) : null}
              </View>
              {mapError ? <RunnerNotice title="MAP NOTICE" body={mapError} tone="warning" /> : null}

              <View style={s.twoColumns}>
                <View style={s.flex}>
                  <Text style={s.label}>PICKUP ADDRESS</Text>
                  <TextInput value={pickup.countryCode} onChangeText={v => setPickup(c => ({ ...c, countryCode: v.toUpperCase().slice(0, 2) }))} placeholder="ZA" placeholderTextColor={RunnerTheme.color.textSecondary} autoCapitalize="characters" style={s.input} />
                  <TextInput value={pickup.locality} onChangeText={v => setPickup(c => ({ ...c, locality: v }))} placeholder="City or town" placeholderTextColor={RunnerTheme.color.textSecondary} style={s.input} />
                  <TextInput value={pickup.addressLine} onChangeText={v => setPickup(c => ({ ...c, addressLine: v }))} placeholder="Street address" placeholderTextColor={RunnerTheme.color.textSecondary} style={s.input} />
                </View>
                <View style={s.flex}>
                  <Text style={s.label}>DESTINATION ADDRESS</Text>
                  <TextInput value={destination.countryCode} onChangeText={v => setDestination(c => ({ ...c, countryCode: v.toUpperCase().slice(0, 2) }))} placeholder="ZA" placeholderTextColor={RunnerTheme.color.textSecondary} autoCapitalize="characters" style={s.input} />
                  <TextInput value={destination.locality} onChangeText={v => setDestination(c => ({ ...c, locality: v }))} placeholder="City or town" placeholderTextColor={RunnerTheme.color.textSecondary} style={s.input} />
                  <TextInput value={destination.addressLine} onChangeText={v => setDestination(c => ({ ...c, addressLine: v }))} placeholder="Street address" placeholderTextColor={RunnerTheme.color.textSecondary} style={s.input} />
                </View>
              </View>
            </RunnerCard>

            {error ? <RunnerNotice title="CHECK ROUTE" body={error} tone="danger" /> : null}

            <View style={s.actions}>
              <RunnerButton label="← EDIT MANIFEST" variant="secondary" disabled={createAttempted} onPress={() => setStep(1)} />
              <RunnerButton
                label={createAttempted ? "RETRY WITH SAME KEY ↗" : "CREATE MISSION DRAFT ↗"}
                busy={busy}
                onPress={() => void createMission()}
                style={{ flex: 1 }}
              />
            </View>
            <Text style={s.footnote}>
              {createAttempted
                ? "Inputs are locked so retries reuse the same idempotency key and never duplicate drafts."
                : "Manifest screening runs server-side before draft creation. Quotes use real route distances."}
            </Text>
          </View>
        ) : null}

        {mission ? (
          <RunnerCard tone="live" style={s.panel}>
            <View style={s.routeHeaderRow}>
              <Text style={s.sectionTitle}>{t("requester.workflow")}</Text>
              <RunnerStatusBadge label={mission.status} tone="live" />
            </View>
            <Text style={s.successTitle}>{t("requester.draftCreated")}</Text>
            <Text style={s.meta}>MISSION {mission.id.slice(0, 8).toUpperCase()} · VERSION {mission.version}</Text>

            {mission.quote ? (
              <View style={s.quoteBox}>
                <Text style={s.label}>{t("requester.total")}</Text>
                <Text style={s.quoteValue}>
                  {formatRunnerMoney(mission.quote.requesterTotal.amountMinor, mission.quote.requesterTotal.currency, locale)}
                </Text>
                <Text style={s.quoteBreakdown}>
                  Base {formatRunnerMoney(mission.quote.base.amountMinor, mission.quote.base.currency, locale)} · Distance {formatRunnerMoney(mission.quote.distance.amountMinor, mission.quote.distance.currency, locale)} · Handling {formatRunnerMoney(mission.quote.handling.amountMinor, mission.quote.handling.currency, locale)} · Platform {formatRunnerMoney(mission.quote.platformFee.amountMinor, mission.quote.platformFee.currency, locale)}
                </Text>
                <Text style={s.meta}>
                  Expires {formatRunnerDateTime(mission.quote.expiresAt, locale)} · {mission.quote.pricingVersion}
                </Text>
              </View>
            ) : null}

            {error ? <RunnerNotice title="WORKFLOW ERROR" body={error} tone="danger" /> : null}

            {mission.status === "draft" ? (
              <RunnerButton label={t("requester.requestQuote")} busy={busy} onPress={() => void requestQuote()} />
            ) : null}
            {mission.status === "quoted" ? (
              <RunnerButton label={t("requester.publish")} busy={busy} onPress={() => void publishMission()} />
            ) : null}
          </RunnerCard>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = "default",
  autoCapitalize = "sentences",
  multiline = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType?: "default" | "decimal-pad" | "number-pad";
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  multiline?: boolean;
}) {
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={RunnerTheme.color.textSecondary}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        multiline={multiline}
        style={[s.input, multiline ? s.multiline : null]}
      />
    </View>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  page: { width: "100%", maxWidth: 880, alignSelf: "center", paddingHorizontal: 20, paddingBottom: 44, gap: 14 },
  heading: { paddingTop: 10, gap: 6 },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.6 },
  title: { color: RunnerTheme.color.text, fontSize: 32, fontWeight: "900", letterSpacing: -1 },
  subtitle: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 20 },
  stepBar: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stepPill: {
    flex: 1,
    minWidth: 110,
    minHeight: 38,
    borderRadius: RunnerTheme.radius.control,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    backgroundColor: RunnerTheme.color.surface,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  stepPillActive: { backgroundColor: RunnerTheme.color.signal, borderColor: RunnerTheme.color.signal },
  stepPillText: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 0.7 },
  stepPillTextActive: { color: RunnerTheme.color.canvas },
  stack: { gap: 12 },
  panel: { gap: 12 },
  sectionTitle: { color: RunnerTheme.color.text, fontSize: 16, fontWeight: "900", letterSpacing: 0.4 },
  routeHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 },
  field: { gap: 6 },
  label: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  input: {
    minHeight: 46,
    backgroundColor: RunnerTheme.color.canvas,
    borderWidth: 1,
    borderColor: RunnerTheme.color.lineStrong,
    borderRadius: RunnerTheme.radius.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: RunnerTheme.color.text,
    fontSize: 14,
  },
  multiline: { minHeight: 82, textAlignVertical: "top" },
  twoColumns: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  flex: { flex: 1, minWidth: 220, gap: 8 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, alignItems: "center" },
  chip: {
    minHeight: 36,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    borderRadius: RunnerTheme.radius.pill,
    backgroundColor: RunnerTheme.color.canvas,
    paddingHorizontal: 12,
    paddingVertical: 7,
    justifyContent: "center",
  },
  chipActive: { borderColor: RunnerTheme.color.signal, backgroundColor: RunnerTheme.color.signal },
  chipText: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 0.6 },
  chipTextActive: { color: RunnerTheme.color.canvas },
  searchBox: { flexDirection: "row", gap: 8, alignItems: "center" },
  searchInput: {
    flex: 1,
    minHeight: 44,
    backgroundColor: RunnerTheme.color.canvas,
    borderWidth: 1,
    borderColor: RunnerTheme.color.lineStrong,
    borderRadius: RunnerTheme.radius.control,
    paddingHorizontal: 12,
    color: RunnerTheme.color.text,
    fontSize: 13,
  },
  resultsList: {
    borderWidth: 1,
    borderColor: RunnerTheme.color.lineStrong,
    borderRadius: RunnerTheme.radius.control,
    backgroundColor: RunnerTheme.color.canvas,
    overflow: "hidden",
  },
  resultItem: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: RunnerTheme.color.line,
    gap: 3,
  },
  resultTitle: { color: RunnerTheme.color.text, fontSize: 13, fontWeight: "800" },
  resultSub: { color: RunnerTheme.color.textSecondary, fontSize: 11 },
  mapWrap: {
    height: 260,
    borderRadius: RunnerTheme.radius.card,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    overflow: "hidden",
  },
  map: { flex: 1 },
  marker: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  pickupMarker: { backgroundColor: RunnerTheme.color.live },
  destinationMarker: { backgroundColor: RunnerTheme.color.info },
  markerText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },
  pinSummaryRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 },
  pinText: { color: RunnerTheme.color.text, fontSize: 11, fontWeight: "800" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  footnote: { color: RunnerTheme.color.textSecondary, fontSize: 11, lineHeight: 16, textAlign: "center" },
  successTitle: { color: RunnerTheme.color.text, fontSize: 20, fontWeight: "900" },
  meta: { color: RunnerTheme.color.textSecondary, fontSize: 11, fontWeight: "700" },
  quoteBox: {
    backgroundColor: RunnerTheme.color.surfaceElevated,
    borderRadius: RunnerTheme.radius.control,
    borderWidth: 1,
    borderColor: RunnerTheme.color.lineStrong,
    padding: 14,
    gap: 6,
  },
  quoteValue: { color: RunnerTheme.color.text, fontSize: 28, fontWeight: "900" },
  quoteBreakdown: { color: RunnerTheme.color.text, fontSize: 12, fontWeight: "600" },
});
