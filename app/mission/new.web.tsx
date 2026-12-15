import React, { useState } from "react";
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import * as Crypto from "expo-crypto";
import runnerIcon from "../../assets/runner-icon.png";
import type { GeoAddress, Mission, MissionTerms } from "../../src/domain/mission/types.ts";
import {
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
} from "../../src/api/operations-runtime.ts";
import { runnerSupabaseAuth } from "../../src/mobile/supabase-auth.ts";
import { searchOpenStreetMapPlace, straightLineDistanceKm, type GeocodedPlace } from "../../src/mobile/free-geocoding.ts";
import { formatRunnerDateTime, formatRunnerMoney } from "../../src/i18n/format.ts";
import { useRunnerLanguage } from "../../src/i18n/runner-language.tsx";
import { RunnerTheme } from "../../src/ui/theme/runner-design-system.ts";
import { RunnerButton, RunnerCard, RunnerNotice, RunnerStatusBadge, RunnerTopBar } from "../../src/ui/components/index.ts";
import { friendlyApiError } from "../../src/ui/format/presentation.ts";

type PlaceState = {
  countryCode: string;
  locality: string;
  addressLine: string;
  latitude: string;
  longitude: string;
};

function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

function minorUnits(value: string, currency: string): number | null {
  const normalizedCurrency = currency.trim().toUpperCase();
  const normalizedValue = value.trim();
  if (!/^[A-Z]{3}$/.test(normalizedCurrency) || !/^\d+(?:\.\d{1,4})?$/.test(normalizedValue)) return null;
  const amount = Number(normalizedValue);
  const digits = currencyDigits(normalizedCurrency);
  const fraction = normalizedValue.split(".")[1] ?? "";
  if (!Number.isFinite(amount) || amount < 0 || fraction.length > digits) return null;
  const minor = Math.round(amount * 10 ** digits);
  return Number.isSafeInteger(minor) ? minor : null;
}

function parseGeo(state: PlaceState): GeoAddress | null {
  if (!state.latitude.trim() || !state.longitude.trim()) return null;
  const lat = Number(state.latitude);
  const lng = Number(state.longitude);
  const cc = state.countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc) || !state.locality.trim() || !state.addressLine.trim() ||
      !Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return null;
  }
  return {
    countryCode: cc,
    locality: state.locality.trim(),
    addressLine: state.addressLine.trim(),
    latitude: lat,
    longitude: lng,
  };
}

export default function NewMissionWebScreen() {
  const router = useRouter();
  const { locale, t } = useRunnerLanguage();
  const authState = runnerSupabaseAuth.getState();
  const role = authState.status === "signed_in" ? authState.user.runnerRole ?? null : null;
  const sessionReady = hasRunnerOperationsSession();

  const [category, setCategory] = useState<MissionTerms["category"]>("parcel");
  const [description, setDescription] = useState("");
  const [currency, setCurrency] = useState("ZAR");
  const [declaredValue, setDeclaredValue] = useState("");
  const [weightGrams, setWeightGrams] = useState("500");
  const [searchTarget, setSearchTarget] = useState<"pickup" | "destination">("pickup");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<readonly GeocodedPlace[]>([]);
  const [searching, setSearching] = useState(false);
  const [pickup, setPickup] = useState<PlaceState>({ countryCode: "ZA", locality: "", addressLine: "", latitude: "", longitude: "" });
  const [destination, setDestination] = useState<PlaceState>({ countryCode: "ZA", locality: "", addressLine: "", latitude: "", longitude: "" });
  const [mission, setMission] = useState<Mission | null>(null);
  const [createKey] = useState(() => Crypto.randomUUID());
  const [quoteKey] = useState(() => Crypto.randomUUID());
  const [publishKey] = useState(() => Crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const searchOsm = async () => {
    setSearching(true);
    setError(null);
    try {
      setResults(await searchOpenStreetMapPlace(query));
    } catch (cause) {
      setError(friendlyApiError(cause));
    } finally {
      setSearching(false);
    }
  };

  const applyResult = (place: GeocodedPlace) => {
    const next: PlaceState = {
      countryCode: place.countryCode || "ZA",
      locality: place.locality,
      addressLine: place.addressLine,
      latitude: place.latitude.toFixed(6),
      longitude: place.longitude.toFixed(6),
    };
    if (searchTarget === "pickup") setPickup(next);
    else setDestination(next);
    setResults([]);
    setQuery("");
  };

  const pickupGeo = parseGeo(pickup);
  const destinationGeo = parseGeo(destination);
  const directKm = pickupGeo && destinationGeo && pickupGeo.latitude !== undefined && pickupGeo.longitude !== undefined &&
    destinationGeo.latitude !== undefined && destinationGeo.longitude !== undefined
    ? straightLineDistanceKm(
        { latitude: pickupGeo.latitude, longitude: pickupGeo.longitude },
        { latitude: destinationGeo.latitude, longitude: destinationGeo.longitude },
      )
    : null;

  const createDraft = async () => {
    const client = getRunnerOperationsClient();
    const valueMinor = minorUnits(declaredValue, currency);
    const weight = Number(weightGrams);
    if (!client) return setError("Operations session unavailable.");
    if (description.trim().length < 3 || !pickupGeo || !destinationGeo || valueMinor === null || !Number.isSafeInteger(weight) || weight < 0) {
      return setError("Enter item description, valid declared value, weight, and geocoded pickup/destination coordinates.");
    }
    setBusy(true);
    setError(null);
    try {
      const created = await client.createMission({
        category,
        description: description.trim(),
        currency: currency.trim().toUpperCase(),
        declaredValueMinor: valueMinor,
        weightGrams: weight,
        pickup: pickupGeo,
        destination: destinationGeo,
        requiredCapabilities: [],
        prohibitedItemScreeningPassed: false,
      }, createKey);
      setMission(created);
    } catch (cause) {
      setError(friendlyApiError(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page}>
        <RunnerTopBar logoSource={runnerIcon} backLabel="OPERATIONS" onBack={() => router.back()} />
        <Text style={s.title}>Create Mission (Web)</Text>
        <Text style={s.body}>Use OpenStreetMap Nominatim search or verified GPS coordinates to create, quote, and publish missions directly on web.</Text>

        {!sessionReady || role !== "requester" ? (
          <RunnerNotice title={t("requester.accessRequired")} body={t("requester.accessMessage")} tone="warning" />
        ) : !mission ? (
          <RunnerCard style={s.card}>
            <View style={s.chipRow}>
              {(["document", "parcel", "retail_collection", "other"] as const).map(cat => (
                <Pressable key={cat} onPress={() => setCategory(cat)} style={[s.chip, category === cat ? s.chipActive : null]}>
                  <Text style={[s.chipText, category === cat ? s.chipTextActive : null]}>{cat.replace("_", " ").toUpperCase()}</Text>
                </Pressable>
              ))}
            </View>
            <TextInput value={description} onChangeText={setDescription} placeholder="Item description" placeholderTextColor={RunnerTheme.color.textSecondary} style={s.input} />
            <View style={s.row}>
              <TextInput value={currency} onChangeText={v => setCurrency(v.toUpperCase().slice(0, 3))} placeholder="ZAR" style={[s.input, s.half]} />
              <TextInput value={declaredValue} onChangeText={setDeclaredValue} placeholder="Declared value (e.g. 200)" style={[s.input, s.half]} />
              <TextInput value={weightGrams} onChangeText={setWeightGrams} placeholder="Weight (g)" style={[s.input, s.half]} />
            </View>
            <View style={s.chipRow}>
              <Pressable onPress={() => setSearchTarget("pickup")} style={[s.chip, searchTarget === "pickup" ? s.chipActive : null]}>
                <Text style={[s.chipText, searchTarget === "pickup" ? s.chipTextActive : null]}>TARGET: PICKUP</Text>
              </Pressable>
              <Pressable onPress={() => setSearchTarget("destination")} style={[s.chip, searchTarget === "destination" ? s.chipActive : null]}>
                <Text style={[s.chipText, searchTarget === "destination" ? s.chipTextActive : null]}>TARGET: DESTINATION</Text>
              </Pressable>
            </View>
            <View style={s.row}>
              <TextInput value={query} onChangeText={setQuery} placeholder={`Search OpenStreetMap for ${searchTarget}…`} style={[s.input, { flex: 1 }]} />
              <RunnerButton label="SEARCH OSM" variant="secondary" compact busy={searching} onPress={() => void searchOsm()} />
            </View>
            {results.map((place, i) => (
              <Pressable key={i} onPress={() => applyResult(place)} style={s.resultItem}>
                <Text style={s.resultTitle}>{place.addressLine}, {place.locality}</Text>
                <Text style={s.resultSub}>{place.displayName}</Text>
              </Pressable>
            ))}
            <Text style={s.label}>PICKUP ({pickup.latitude || "?"}, {pickup.longitude || "?"})</Text>
            <View style={s.row}>
              <TextInput value={pickup.locality} onChangeText={v => setPickup(c => ({ ...c, locality: v }))} placeholder="City" style={[s.input, s.half]} />
              <TextInput value={pickup.addressLine} onChangeText={v => setPickup(c => ({ ...c, addressLine: v }))} placeholder="Street" style={[s.input, { flex: 1 }]} />
            </View>
            <Text style={s.label}>DESTINATION ({destination.latitude || "?"}, {destination.longitude || "?"})</Text>
            <View style={s.row}>
              <TextInput value={destination.locality} onChangeText={v => setDestination(c => ({ ...c, locality: v }))} placeholder="City" style={[s.input, s.half]} />
              <TextInput value={destination.addressLine} onChangeText={v => setDestination(c => ({ ...c, addressLine: v }))} placeholder="Street" style={[s.input, { flex: 1 }]} />
            </View>
            {directKm !== null ? <RunnerStatusBadge label={`~${directKm.toFixed(1)} KM DIRECT ROUTE`} tone="info" /> : null}
            {error ? <RunnerNotice title="CHECK INPUT" body={error} tone="danger" /> : null}
            <RunnerButton label="CREATE MISSION DRAFT ↗" busy={busy} onPress={() => void createDraft()} />
          </RunnerCard>
        ) : (
          <RunnerCard tone="live" style={s.card}>
            <RunnerStatusBadge label={mission.status} tone="live" />
            <Text style={s.resultTitle}>Mission {mission.id}</Text>
            {error ? <RunnerNotice title="WORKFLOW ERROR" body={error} tone="danger" /> : null}
            {mission.quote ? (
              <Text style={s.resultTitle}>
                Total: {formatRunnerMoney(mission.quote.requesterTotal.amountMinor, mission.quote.requesterTotal.currency, locale)} · Expires {formatRunnerDateTime(mission.quote.expiresAt, locale)}
              </Text>
            ) : null}
            {mission.status === "draft" ? (
              <RunnerButton
                label="REQUEST SERVER QUOTE ↗"
                busy={busy}
                onPress={async () => {
                  const client = getRunnerOperationsClient();
                  if (!client) return;
                  setBusy(true);
                  try { setMission(await client.quoteMission(mission.id, mission.version, quoteKey)); }
                  catch (e) { setError(friendlyApiError(e)); }
                  finally { setBusy(false); }
                }}
              />
            ) : null}
            {mission.status === "quoted" ? (
              <RunnerButton
                label="PUBLISH TO DISPATCH ↗"
                busy={busy}
                onPress={async () => {
                  const client = getRunnerOperationsClient();
                  if (!client) return;
                  setBusy(true);
                  try {
                    const published = await client.publishMission(mission.id, mission.version, publishKey);
                    router.replace({ pathname: "/mission/[missionId]", params: { missionId: published.id } });
                  } catch (e) { setError(friendlyApiError(e)); }
                  finally { setBusy(false); }
                }}
              />
            ) : null}
          </RunnerCard>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  page: { width: "100%", maxWidth: 820, alignSelf: "center", paddingHorizontal: 20, paddingBottom: 40, gap: 14 },
  title: { color: RunnerTheme.color.text, fontSize: 30, fontWeight: "900" },
  body: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 20 },
  card: { gap: 12 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: RunnerTheme.radius.pill, borderWidth: 1, borderColor: RunnerTheme.color.line },
  chipActive: { backgroundColor: RunnerTheme.color.signal, borderColor: RunnerTheme.color.signal },
  chipText: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900" },
  chipTextActive: { color: RunnerTheme.color.canvas },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  half: { minWidth: 140, flex: 1 },
  input: { minHeight: 44, backgroundColor: RunnerTheme.color.canvas, borderWidth: 1, borderColor: RunnerTheme.color.lineStrong, borderRadius: RunnerTheme.radius.control, paddingHorizontal: 12, color: RunnerTheme.color.text, fontSize: 13 },
  label: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900" },
  resultItem: { padding: 10, borderWidth: 1, borderColor: RunnerTheme.color.line, borderRadius: RunnerTheme.radius.control, backgroundColor: RunnerTheme.color.canvas },
  resultTitle: { color: RunnerTheme.color.text, fontSize: 13, fontWeight: "800" },
  resultSub: { color: RunnerTheme.color.textSecondary, fontSize: 11 },
});
