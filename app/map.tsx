import React, { useEffect, useMemo, useRef, useState } from "react";
import runnerIcon from "../assets/runner-icon.png";
import { ActivityIndicator, Image, Linking, Pressable, SafeAreaView, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Location from "expo-location";
import { useRunnerLanguage } from "../src/i18n/runner-language.tsx";
import { Camera, Map, Marker } from "@maplibre/maplibre-react-native";

type Coordinate = { latitude: number; longitude: number };
const MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function coordinate(latitude: string | undefined, longitude: string | undefined): Coordinate | null {
  if (latitude === undefined || longitude === undefined) return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lng) || lng < -180 || lng > 180) return null;
  return { latitude: lat, longitude: lng };
}

export default function MissionMapScreen() {
  const router = useRouter();
  const { t } = useRunnerLanguage();
  const params = useLocalSearchParams<{
    pickupLat?: string; pickupLng?: string;
    destinationLat?: string; destinationLng?: string;
    runnerLat?: string; runnerLng?: string;
    pickupLabel?: string; destinationLabel?: string;
  }>();
  const pickup = useMemo(() => coordinate(first(params.pickupLat), first(params.pickupLng)), [params.pickupLat, params.pickupLng]);
  const destination = useMemo(() => coordinate(first(params.destinationLat), first(params.destinationLng)), [params.destinationLat, params.destinationLng]);
  const runner = useMemo(() => coordinate(first(params.runnerLat), first(params.runnerLng)), [params.runnerLat, params.runnerLng]);
  const [deviceLocation, setDeviceLocation] = useState<Coordinate | null>(null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const locationWatch = useRef<Location.LocationSubscription | null>(null);

  useEffect(() => () => {
    locationWatch.current?.remove();
    locationWatch.current = null;
  }, []);

  const points = [pickup, destination, runner, deviceLocation].filter((value): value is Coordinate => value !== null);
  const imageryPoint = runner ?? pickup ?? destination ?? deviceLocation;
  const center = points.length
    ? {
        longitude: points.reduce((sum, point) => sum + point.longitude, 0) / points.length,
        latitude: points.reduce((sum, point) => sum + point.latitude, 0) / points.length,
      }
    : { longitude: 0, latitude: 0 };
  const zoom = points.length ? 10 : 2;

  const openStreetImagery = async (provider: "osm" | "mapillary") => {
    if (!imageryPoint) return;
    const { latitude, longitude } = imageryPoint;
    const url = provider === "mapillary"
      ? `https://www.mapillary.com/app/?lat=${latitude}&lng=${longitude}&z=17`
      : `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=18/${latitude}/${longitude}`;
    try {
      await Linking.openURL(url);
    } catch {
      setError("Could not open external street-level map link.");
    }
  };

  const locateDevice = async () => {
    setLocating(true);
    setError(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        setError("Location permission was not granted. Mission markers remain available.");
        return;
      }
      const fix = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setDeviceLocation({ latitude: fix.coords.latitude, longitude: fix.coords.longitude });
      locationWatch.current?.remove();
      locationWatch.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, timeInterval: 5_000, distanceInterval: 10 },
        next => setDeviceLocation({ latitude: next.coords.latitude, longitude: next.coords.longitude }),
      );
    } catch {
      setError("The device location could not be read. No location was shared.");
    } finally {
      setLocating(false);
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <View style={s.topbar}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={s.back}>
          <Text style={s.backText}>← {t("ops.map")}</Text>
        </Pressable>
        <View style={s.brandRow}>
          <Image source={runnerIcon} style={s.brandIcon} resizeMode="contain" />
          <Text style={s.brand}>RUNNER<Text style={s.orange}>.</Text></Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => void locateDevice()} disabled={locating} style={s.locate}>
          {locating ? <ActivityIndicator color={C.orange} /> : <Text style={s.locateText}>{t("ops.myLocation")}</Text>}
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
          onDidFinishLoadingMap={() => { setMapReady(true); setMapFailed(false); }}
          onDidFailLoadingMap={() => setMapFailed(true)}
        >
          <Camera key={`${center.longitude.toFixed(5)}:${center.latitude.toFixed(5)}`} initialViewState={{ center: [center.longitude, center.latitude], zoom }} />
          {pickup ? <Marker id="mission-pickup" lngLat={[pickup.longitude, pickup.latitude]}>
            <View style={[s.marker, s.pickupMarker]}><Text style={s.markerText}>P</Text></View>
          </Marker> : null}
          {destination ? <Marker id="mission-destination" lngLat={[destination.longitude, destination.latitude]}>
            <View style={[s.marker, s.destinationMarker]}><Text style={s.markerText}>D</Text></View>
          </Marker> : null}
          {runner ? <Marker id="consented-runner-location" lngLat={[runner.longitude, runner.latitude]}>
            <View style={[s.marker, s.runnerMarker]}><Text style={s.markerText}>R</Text></View>
          </Marker> : null}
          {deviceLocation ? <Marker id="device-location" lngLat={[deviceLocation.longitude, deviceLocation.latitude]}>
            <View style={[s.marker, s.deviceMarker]}><Text style={s.markerText}>●</Text></View>
          </Marker> : null}
        </Map>
        {!mapReady && !mapFailed ? <View pointerEvents="none" style={s.mapStatus}><ActivityIndicator color={C.orange} /><Text style={s.mapStatusText}>{t("ops.loadingMap")}</Text></View> : null}
        {mapFailed ? <View style={s.mapStatus}><Text style={s.errorText}>{t("ops.mapUnavailable")}</Text><Text style={s.mapStatusText}>{t("ops.mapRetry")}</Text></View> : null}
      </View>
      <View style={s.legend}>
        <Text style={s.eyebrow}>{t("ops.missionGeography")}</Text>
        <View style={s.legendRow}>
          {pickup ? <Text style={s.legendItem}>PICKUP · {first(params.pickupLabel) || "Origin"}</Text> : null}
          {destination ? <Text style={s.legendItem}>DESTINATION · {first(params.destinationLabel) || "Destination"}</Text> : null}
          {runner ? <Text style={s.legendItem}>{t("ops.runnerFreshFix")}</Text> : null}
          {deviceLocation ? <Text style={s.legendItem}>{t("ops.deviceFix")}</Text> : null}
          {!points.length ? <Text style={s.legendItem}>{t("ops.noCoordinates")}</Text> : null}
        </View>
        <View style={s.imageryActions}>
          <Pressable accessibilityRole="button" disabled={!imageryPoint} onPress={() => void openStreetImagery("osm")} style={[s.imageryButton, !imageryPoint && s.imageryDisabled]}>
            <Text style={s.imageryText}>OPENSTREETMAP ↗</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={!imageryPoint} onPress={() => void openStreetImagery("mapillary")} style={[s.imageryButton, !imageryPoint && s.imageryDisabled]}>
            <Text style={s.imageryText}>MAPILLARY ↗</Text>
          </Pressable>
        </View>
        <Text style={s.disclaimer}>{t("ops.mapDisclaimer")} Street-level imagery opens in the selected open provider where coverage exists.</Text>
        {error ? <Text accessibilityLiveRegion="polite" style={s.errorText}>{error}</Text> : null}
      </View>
    </SafeAreaView>
  );
}

const C = { bg: "#FEFAE0", surface: "#F5F0D8", border: "#C8C9AD", text: "#283618", muted: "#606C38", orange: "#606C38" };
const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  topbar: { minHeight: 68, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, borderBottomWidth: 1, borderBottomColor: C.border },
  back: { paddingVertical: 10, paddingRight: 10 },
  backText: { color: C.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  brandIcon: { width: 32, height: 32 },
  brand: { color: C.text, fontSize: 16, fontWeight: "900", letterSpacing: 2 },
  orange: { color: C.orange },
  locate: { minWidth: 90, alignItems: "center", borderWidth: 1, borderColor: C.orange, paddingHorizontal: 10, paddingVertical: 9 },
  locateText: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 0.8 },
  mapWrap: { flex: 1, minHeight: 320 },
  map: { flex: 1 },
  mapStatus: { position: "absolute", top: 16, left: 16, right: 16, alignItems: "center", gap: 8, padding: 14, backgroundColor: "#FEFAE0E8", borderWidth: 1, borderColor: C.border },
  mapStatusText: { color: C.muted, fontSize: 9, fontWeight: "800", letterSpacing: 1 },
  marker: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  pickupMarker: { backgroundColor: "#606C38" },
  destinationMarker: { backgroundColor: "#4B83D1" },
  runnerMarker: { backgroundColor: "#278D62" },
  deviceMarker: { backgroundColor: "#283618" },
  markerText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },
  legend: { paddingHorizontal: 20, paddingVertical: 18, borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.surface, gap: 10 },
  eyebrow: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 1.6 },
  legendRow: { gap: 7 },
  legendItem: { color: C.text, fontSize: 9, fontWeight: "800", letterSpacing: 0.4 },
  imageryActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  imageryButton: { borderWidth: 1, borderColor: C.orange, paddingHorizontal: 12, paddingVertical: 10 },
  imageryDisabled: { opacity: 0.4 },
  imageryText: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 0.6 },
  disclaimer: { color: C.muted, fontSize: 10, lineHeight: 16 },
  errorText: { color: "#A33C32", fontSize: 10, lineHeight: 15 },
});
