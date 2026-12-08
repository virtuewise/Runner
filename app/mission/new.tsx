import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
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
import { Camera, Map, Marker } from "@maplibre/maplibre-react-native";
import type { Mission, MissionTerms, GeoAddress } from "../../src/domain/mission/types.ts";
import { ApiSessionError } from "../../src/api/api-session.ts";
import {
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
} from "../../src/api/operations-runtime.ts";
import { runnerSupabaseAuth } from "../../src/mobile/supabase-auth.ts";
import type { RunnerRole } from "../../src/mobile/runner-role.ts";

type Pin = { latitude: number; longitude: number };
type AddressDraft = {
  countryCode: string;
  locality: string;
  addressLine: string;
  pin: Pin | null;
};
type Category = MissionTerms["category"];
type VehicleClass = NonNullable<MissionTerms["requiredVehicleClass"]>;

const MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const C = {
  bg: "#080B10",
  panel: "#111923",
  raised: "#17212C",
  border: "#293746",
  text: "#F3F6F9",
  muted: "#98A7B5",
  orange: "#FF7138",
  green: "#64D6A2",
  red: "#FF8878",
};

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
  const factor = 10 ** digits;
  const minor = Math.round(amount * factor);
  return Number.isSafeInteger(minor) ? minor : null;
}

function moneyLabel(amountMinor: number, currency: string): string {
  const factor = 10 ** currencyDigits(currency);
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amountMinor / factor);
  } catch {
    return currency + " " + String(amountMinor);
  }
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
    return error.code + " · " + error.status;
  }
  return error instanceof Error ? error.message : "The mission request could not be completed.";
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
        placeholderTextColor="#667584"
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        multiline={multiline}
        style={[s.input, multiline ? s.multiline : null]}
      />
    </View>
  );
}

export default function NewMissionScreen() {
  const router = useRouter();
  const [sessionReady, setSessionReady] = useState(hasRunnerOperationsSession());
  const [accountRole, setAccountRole] = useState<RunnerRole | null>(() => {
    const state = runnerSupabaseAuth.getState();
    return state.status === "signed_in" ? state.user.runnerRole ?? null : null;
  });
  const [category, setCategory] = useState<Category>("parcel");
  const [description, setDescription] = useState("");
  const [currency, setCurrency] = useState("ZAR");
  const [declaredValue, setDeclaredValue] = useState("");
  const [weightGrams, setWeightGrams] = useState("");
  const [capabilities, setCapabilities] = useState("");
  const [vehicleClass, setVehicleClass] = useState<VehicleClass | null>(null);
  const [pickup, setPickup] = useState<AddressDraft>({
    countryCode: "ZA", locality: "", addressLine: "", pin: null,
  });
  const [destination, setDestination] = useState<AddressDraft>({
    countryCode: "ZA", locality: "", addressLine: "", pin: null,
  });
  const [pinTarget, setPinTarget] = useState<"pickup" | "destination">("pickup");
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

  const pickupAddress = useMemo(() => inputAddress(pickup), [pickup]);
  const destinationAddress = useMemo(() => inputAddress(destination), [destination]);
  const mapPoints = [pickup.pin, destination.pin, deviceLocation].filter((point): point is Pin => point !== null);
  const mapCenter = mapPoints.length
    ? {
        longitude: mapPoints.reduce((sum, point) => sum + point.longitude, 0) / mapPoints.length,
        latitude: mapPoints.reduce((sum, point) => sum + point.latitude, 0) / mapPoints.length,
      }
    : { longitude: 0, latitude: 0 };
  const mapZoom = mapPoints.length ? 9 : 2;

  const selectMapPin = (event: { nativeEvent: { lngLat: readonly [number, number] } }) => {
    const [longitude, latitude] = event.nativeEvent.lngLat;
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return;
    const pin = { latitude, longitude };
    if (pinTarget === "pickup") setPickup(current => ({ ...current, pin }));
    else setDestination(current => ({ ...current, pin }));
    setMapError(null);
  };

  const locateForSelectedPin = async () => {
    setLocating(true);
    setMapError(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        setMapError("Location permission was not granted. You can still place the pin manually.");
        return;
      }
      const fix = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const pin = { latitude: fix.coords.latitude, longitude: fix.coords.longitude };
      setDeviceLocation(pin);
      if (pinTarget === "pickup") setPickup(current => ({ ...current, pin }));
      else setDestination(current => ({ ...current, pin }));
    } catch {
      setMapError("The device location could not be read. No location was shared.");
    } finally {
      setLocating(false);
    }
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
    const requiredCapabilities = capabilities.split(",").map(value => value.trim()).filter(Boolean);
    if (description.trim().length < 3) return setError("Add a clear description of the item to be transported.");
    if (!pickupGeo || !destinationGeo) return setError("Complete both addresses and place both pins on the map.");
    if (valueMinor === null) return setError("Enter a valid declared value for the selected currency.");
    if (!Number.isSafeInteger(weight) || weight < 0) return setError("Weight must be a non-negative whole number of grams.");
    if (requiredCapabilities.length > 20 || requiredCapabilities.some(value => value.length > 80))
      return setError("Use no more than 20 capability labels, each up to 80 characters.");
    const terms: MissionTerms = {
      category,
      description: description.trim(),
      currency,
      declaredValueMinor: valueMinor,
      weightGrams: weight,
      pickup: pickupGeo,
      destination: destinationGeo,
      requiredCapabilities,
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
        <View style={s.center}>
          <Text style={s.brand}>RUNNER<Text style={s.orange}>.</Text></Text>
          <Text style={s.title}>REQUESTER ACCESS REQUIRED</Text>
          <Text style={s.body}>Mission creation is available only to authenticated requester accounts with a connected Runner API session.</Text>
          <Pressable onPress={() => router.back()} style={s.secondaryButton}><Text style={s.secondaryText}>BACK TO OPERATIONS</Text></Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <View style={s.header}>
          <Pressable accessibilityRole="button" onPress={() => router.back()}><Text style={s.back}>← OPERATIONS</Text></Pressable>
          <Text style={s.brand}>RUNNER<Text style={s.orange}>.</Text></Text>
          <Text style={s.eyebrow}>REQUESTER WORKSPACE / MISSION INTAKE</Text>
          <Text style={s.title}>CREATE A MISSION.</Text>
          <Text style={s.body}>Submit real collection and delivery details. Screening, distance, pricing and publication are decided by the live service.</Text>
        </View>

        {!mission ? (
          <>
            <View pointerEvents={createAttempted ? "none" : "auto"} style={s.panel}>
              <Text style={s.section}>01 / ITEM DETAILS</Text>
              <View style={s.choiceRow}>
                {(["document", "parcel", "retail_collection", "other"] as const).map(value => (
                  <Pressable key={value} onPress={() => setCategory(value)} style={[s.choice, category === value ? s.choiceActive : null]}>
                    <Text style={[s.choiceText, category === value ? s.choiceTextActive : null]}>{value.replace("_", " ").toUpperCase()}</Text>
                  </Pressable>
                ))}
              </View>
              <Field label="DESCRIPTION" value={description} onChangeText={setDescription} placeholder="Describe the item and handling requirements" multiline />
              <View style={s.twoColumns}>
                <View style={s.flex}><Field label="CURRENCY" value={currency} onChangeText={value => setCurrency(value.toUpperCase().slice(0, 3))} placeholder="ZAR" autoCapitalize="characters" /></View>
                <View style={s.flex}><Field label="DECLARED VALUE" value={declaredValue} onChangeText={setDeclaredValue} placeholder="e.g. 125.00" keyboardType="decimal-pad" /></View>
              </View>
              <View style={s.twoColumns}>
                <View style={s.flex}><Field label="WEIGHT (GRAMS)" value={weightGrams} onChangeText={setWeightGrams} placeholder="e.g. 500" keyboardType="number-pad" /></View>
                <View style={s.flex}>
                  <Text style={s.label}>VEHICLE CLASS</Text>
                  <View style={s.vehicleRow}>
                    {([null, "foot", "bicycle", "motorcycle", "car", "van"] as const).map(value => (
                      <Pressable key={value ?? "any"} onPress={() => setVehicleClass(value)} style={[s.vehicleChoice, vehicleClass === value ? s.choiceActive : null]}>
                        <Text style={[s.choiceText, vehicleClass === value ? s.choiceTextActive : null]}>{value ? value.toUpperCase() : "ANY"}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </View>
              <Field label="REQUIRED CAPABILITIES (COMMA SEPARATED)" value={capabilities} onChangeText={setCapabilities} placeholder="e.g. fragile, temperature-controlled" />
            </View>

            <View pointerEvents={createAttempted ? "none" : "auto"} style={s.panel}>
              <Text style={s.section}>02 / COLLECTION AND DELIVERY</Text>
              <View style={s.twoColumns}>
                <View style={s.flex}>
                  <Text style={s.label}>PICKUP COUNTRY</Text>
                  <TextInput value={pickup.countryCode} onChangeText={value => setPickup(current => ({ ...current, countryCode: value.toUpperCase().slice(0, 2) }))} placeholder="ZA" placeholderTextColor="#667584" autoCapitalize="characters" style={s.input} />
                  <Text style={s.label}>PICKUP LOCALITY</Text>
                  <TextInput value={pickup.locality} onChangeText={value => setPickup(current => ({ ...current, locality: value }))} placeholder="City or town" placeholderTextColor="#667584" style={s.input} />
                  <Text style={s.label}>PICKUP ADDRESS</Text>
                  <TextInput value={pickup.addressLine} onChangeText={value => setPickup(current => ({ ...current, addressLine: value }))} placeholder="Street address" placeholderTextColor="#667584" style={s.input} />
                </View>
                <View style={s.flex}>
                  <Text style={s.label}>DESTINATION COUNTRY</Text>
                  <TextInput value={destination.countryCode} onChangeText={value => setDestination(current => ({ ...current, countryCode: value.toUpperCase().slice(0, 2) }))} placeholder="ZA" placeholderTextColor="#667584" autoCapitalize="characters" style={s.input} />
                  <Text style={s.label}>DESTINATION LOCALITY</Text>
                  <TextInput value={destination.locality} onChangeText={value => setDestination(current => ({ ...current, locality: value }))} placeholder="City or town" placeholderTextColor="#667584" style={s.input} />
                  <Text style={s.label}>DESTINATION ADDRESS</Text>
                  <TextInput value={destination.addressLine} onChangeText={value => setDestination(current => ({ ...current, addressLine: value }))} placeholder="Street address" placeholderTextColor="#667584" style={s.input} />
                </View>
              </View>
              <Text style={s.label}>SELECT WHICH LOCATION TO PIN</Text>
              <View style={s.choiceRow}>
                <Pressable onPress={() => setPinTarget("pickup")} style={[s.choice, pinTarget === "pickup" ? s.choiceActive : null]}><Text style={[s.choiceText, pinTarget === "pickup" ? s.choiceTextActive : null]}>PICKUP PIN</Text></Pressable>
                <Pressable onPress={() => setPinTarget("destination")} style={[s.choice, pinTarget === "destination" ? s.choiceActive : null]}><Text style={[s.choiceText, pinTarget === "destination" ? s.choiceTextActive : null]}>DESTINATION PIN</Text></Pressable>
                <Pressable onPress={() => void locateForSelectedPin()} disabled={locating} style={s.locateButton}>
                  {locating ? <ActivityIndicator color={C.orange} /> : <Text style={s.locateText}>USE MY LOCATION</Text>}
                </Pressable>
              </View>
              <View style={s.mapWrap}>
                <Map
                  style={s.map}
                  mapStyle={MAP_STYLE}
                  attribution
                  logo
                  compass
                  scaleBar
                  onPress={selectMapPin}
                  onDidFailLoadingMap={() => setMapError("Map tiles could not be loaded. Check your connection.") }
                >
                  <Camera key={centerKey(mapCenter)} initialViewState={{ center: [mapCenter.longitude, mapCenter.latitude], zoom: mapZoom }} />
                  {pickup.pin ? <Marker id="pickup-pin" lngLat={[pickup.pin.longitude, pickup.pin.latitude]}><View style={[s.marker, s.pickupMarker]}><Text style={s.markerText}>P</Text></View></Marker> : null}
                  {destination.pin ? <Marker id="destination-pin" lngLat={[destination.pin.longitude, destination.pin.latitude]}><View style={[s.marker, s.destinationMarker]}><Text style={s.markerText}>D</Text></View></Marker> : null}
                </Map>
              </View>
              <Text style={s.helper}>Tap the map to place the selected pin. The map does not invent an address; enter the street address above and verify the pin before submitting.</Text>
              <View style={s.pinStatus}>
                <Text style={s.pinText}>PICKUP: {pickup.pin ? pickup.pin.latitude.toFixed(5) + ", " + pickup.pin.longitude.toFixed(5) : "NOT PINNED"}</Text>
                <Text style={s.pinText}>DESTINATION: {destination.pin ? destination.pin.latitude.toFixed(5) + ", " + destination.pin.longitude.toFixed(5) : "NOT PINNED"}</Text>
              </View>
              {mapError ? <Text style={s.error}>{mapError}</Text> : null}
            </View>

            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void createMission()} style={[s.primaryButton, busy ? s.disabled : null]}>
              {busy ? <ActivityIndicator color={C.bg} /> : <Text style={s.primaryText}>{createAttempted ? "RETRY WITH THE SAME REQUEST ↗" : "CREATE MISSION DRAFT ↗"}</Text>}
            </Pressable>
            <Text style={s.footnote}>{createAttempted ? "Request details are locked so a retry reuses the same idempotency key and cannot create a second draft." : "No payment is collected here. Mission creation is subject to server-side manifest screening."}</Text>
          </>
        ) : (
          <View style={s.panel}>
            <Text style={s.section}>03 / MISSION WORKFLOW</Text>
            <Text style={s.successTitle}>DRAFT CREATED</Text>
            <Text style={s.body}>Mission ID: {mission.id}</Text>
            <Text style={s.pinText}>VERSION {mission.version} · {mission.status.toUpperCase()}</Text>
            {mission.quote ? (
              <View style={s.quotePanel}>
                <Text style={s.label}>SERVER-GENERATED REQUESTER TOTAL</Text>
                <Text style={s.quoteValue}>{moneyLabel(mission.quote.requesterTotal.amountMinor, mission.quote.requesterTotal.currency)}</Text>
                <Text style={s.helper}>Quote expires {new Date(mission.quote.expiresAt).toLocaleString()} · {mission.quote.pricingVersion}</Text>
              </View>
            ) : null}
            {mission.status === "draft" ? (
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => void requestQuote()} style={[s.primaryButton, busy ? s.disabled : null]}>
                {busy ? <ActivityIndicator color={C.bg} /> : <Text style={s.primaryText}>REQUEST SERVER QUOTE ↗</Text>}
              </Pressable>
            ) : null}
            {mission.status === "quoted" ? (
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => void publishMission()} style={[s.primaryButton, busy ? s.disabled : null]}>
                {busy ? <ActivityIndicator color={C.bg} /> : <Text style={s.primaryText}>PUBLISH MISSION TO DISPATCH ↗</Text>}
              </Pressable>
            ) : null}
            {error ? <Text style={s.error}>{error}</Text> : null}
          </View>
        )}
        {error && !mission ? <Text style={s.error}>{error}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function centerKey(center: Pin): string {
  return center.latitude.toFixed(5) + ":" + center.longitude.toFixed(5);
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  page: { padding: 18, paddingBottom: 42, gap: 16 },
  header: { gap: 10, paddingVertical: 8 },
  back: { color: C.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  brand: { color: C.text, fontSize: 16, fontWeight: "900", letterSpacing: 2 },
  orange: { color: C.orange },
  eyebrow: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 1.5 },
  title: { color: C.text, fontSize: 27, fontWeight: "900", letterSpacing: -0.8 },
  body: { color: C.muted, fontSize: 12, lineHeight: 19 },
  panel: { backgroundColor: C.panel, borderWidth: 1, borderColor: C.border, padding: 16, gap: 14 },
  section: { color: C.orange, fontSize: 10, fontWeight: "900", letterSpacing: 1.4 },
  field: { gap: 6, flex: 1 },
  label: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 1.1, marginTop: 4 },
  input: { minHeight: 44, backgroundColor: C.raised, borderWidth: 1, borderColor: C.border, paddingHorizontal: 12, paddingVertical: 10, color: C.text, fontSize: 12 },
  multiline: { minHeight: 82, textAlignVertical: "top" },
  twoColumns: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  flex: { flex: 1, gap: 7 },
  choiceRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, alignItems: "center" },
  choice: { borderWidth: 1, borderColor: C.border, paddingHorizontal: 10, paddingVertical: 9 },
  choiceActive: { borderColor: C.orange, backgroundColor: "#392116" },
  choiceText: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 0.7 },
  choiceTextActive: { color: C.orange },
  vehicleRow: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  vehicleChoice: { borderWidth: 1, borderColor: C.border, paddingHorizontal: 7, paddingVertical: 8 },
  locateButton: { borderWidth: 1, borderColor: C.orange, paddingHorizontal: 10, paddingVertical: 9, minHeight: 34, justifyContent: "center" },
  locateText: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 0.6 },
  mapWrap: { height: 260, borderWidth: 1, borderColor: C.border, overflow: "hidden" },
  map: { flex: 1 },
  marker: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  pickupMarker: { backgroundColor: C.orange },
  destinationMarker: { backgroundColor: "#467BC8" },
  markerText: { color: "#FFFFFF", fontSize: 10, fontWeight: "900" },
  helper: { color: C.muted, fontSize: 10, lineHeight: 16 },
  pinStatus: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 10, gap: 6 },
  pinText: { color: C.text, fontSize: 9, fontWeight: "800", letterSpacing: 0.4 },
  primaryButton: { minHeight: 54, backgroundColor: C.orange, alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  primaryText: { color: C.bg, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  disabled: { opacity: 0.55 },
  footnote: { color: C.muted, fontSize: 9, lineHeight: 15, textAlign: "center" },
  quotePanel: { backgroundColor: C.raised, padding: 14, gap: 8 },
  quoteValue: { color: C.green, fontSize: 26, fontWeight: "900" },
  successTitle: { color: C.green, fontSize: 17, fontWeight: "900" },
  error: { color: C.red, fontSize: 11, lineHeight: 17 },
  center: { flex: 1, padding: 26, justifyContent: "center", gap: 14 },
  secondaryButton: { alignSelf: "flex-start", borderWidth: 1, borderColor: C.orange, padding: 14 },
  secondaryText: { color: C.orange, fontSize: 9, fontWeight: "900" },
});
