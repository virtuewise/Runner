import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, SafeAreaView, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Location from "expo-location";
import { Camera, GeoJSONSource, Layer, Map, Marker } from "@maplibre/maplibre-react-native";
import runnerIcon from "../assets/runner-icon.png";
import { useRunnerLanguage } from "../src/i18n/runner-language.tsx";
import { resolveDispatcherMapStyleUrl } from "../src/domain/mission/dispatcher-map-style.ts";
import { straightLineDistanceKm } from "../src/mobile/free-geocoding.ts";
import { RunnerTheme } from "../src/ui/theme/runner-design-system.ts";
import { RunnerButton, RunnerNotice, RunnerStatusBadge, RunnerTopBar } from "../src/ui/components/index.ts";
import { buildRouteGeoJson } from "../src/ui/format/presentation.ts";
import type { DispatcherQueueItem } from "../src/domain/mission/network-operations-queries.ts";
import { getRunnerOperationsClient } from "../src/api/operations-runtime.ts";

type Coordinate = { latitude: number; longitude: number };
const MAP_STYLE =
  resolveDispatcherMapStyleUrl(process.env.EXPO_PUBLIC_RUNNER_MAP_STYLE_URL) ??
  "https://tiles.openfreemap.org/styles/liberty";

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
  const [focusGps, setFocusGps] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [globalMissions, setGlobalMissions] = useState<readonly DispatcherQueueItem[]>([]);
  const [globalAsOf, setGlobalAsOf] = useState<string | null>(null);
  const [globalBusy, setGlobalBusy] = useState(false);
  const locationWatch = useRef<Location.LocationSubscription | null>(null);

  const globalMode = !pickup && !destination && !runner;

  const refreshGlobal = async () => {
    const client = getRunnerOperationsClient();
    if (!client) { setError("GLOBAL TRACKING REQUIRES AN ACTIVE OPERATIONS SESSION"); return; }
    setGlobalBusy(true); setError(null);
    try {
      const result = await client.getGlobalTracking(250);
      setGlobalMissions(result.missions);
      setGlobalAsOf(result.asOf);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "GLOBAL TRACKING UNAVAILABLE");
    } finally { setGlobalBusy(false); }
  };

  useEffect(() => {
    if (globalMode) void refreshGlobal();
  }, [globalMode]);

  useEffect(() => () => {
    locationWatch.current?.remove();
    locationWatch.current = null;
  }, []);

  const routePoints = useMemo(() => [pickup, runner, destination].filter((value): value is Coordinate => value !== null), [pickup, runner, destination]);
  const routeGeoJson = useMemo(() => buildRouteGeoJson(routePoints), [routePoints]);
  const directKm = pickup && destination ? straightLineDistanceKm(pickup, destination) : null;
  const globalPoints = globalMissions
    .map(item => item.runnerLocation ? { latitude: item.runnerLocation.latitude, longitude: item.runnerLocation.longitude } : null)
    .filter((value): value is Coordinate => value !== null);
  const allPoints = [...[pickup, destination, runner, deviceLocation], ...globalPoints].filter((value): value is Coordinate => value !== null);
  const imageryPoint = runner ?? deviceLocation ?? pickup ?? destination;

  const center = focusGps && deviceLocation
    ? deviceLocation
    : allPoints.length
      ? {
          longitude: allPoints.reduce((sum, point) => sum + point.longitude, 0) / allPoints.length,
          latitude: allPoints.reduce((sum, point) => sum + point.latitude, 0) / allPoints.length,
        }
      : { longitude: 0, latitude: 0 };
  const zoom = focusGps && deviceLocation ? 15 : globalMode && globalPoints.length ? 4 : allPoints.length ? 11 : 2;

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
      setFocusGps(true);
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
      <RunnerTopBar
        logoSource={runnerIcon}
        backLabel={t("ops.map")}
        onBack={() => router.back()}
        statusLabel={globalMode ? `${globalMissions.length} ACTIVE MISSIONS` : deviceLocation ? "GPS FIX" : "OPENFREEMAP"}
        statusActive={globalMode ? globalPoints.length > 0 : Boolean(deviceLocation)}
        rightSlot={(
          <View style={s.topActions}>
            {globalMode ? <RunnerButton label={globalBusy ? "SYNCING…" : "SYNC TRACKING ↻"} variant="secondary" compact busy={globalBusy} onPress={() => void refreshGlobal()} /> : null}
            {!globalMode ? <RunnerButton label={t("ops.myLocation")} variant="secondary" compact busy={locating} onPress={() => void locateDevice()} /> : null}
          </View>
        )}
      />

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
          <Camera
            key={`${center.longitude.toFixed(5)}:${center.latitude.toFixed(5)}:${zoom}:${focusGps}`}
            initialViewState={{ center: [center.longitude, center.latitude], zoom }}
          />
          {routeGeoJson ? (
            <GeoJSONSource id="map-route-source" data={routeGeoJson}>
              <Layer
                id="map-route-line"
                type="line"
                source="map-route-source"
                paint={{ "line-color": "#283618", "line-width": 3, "line-dasharray": [2, 1.5] }}
              />
            </GeoJSONSource>
          ) : null}
          {pickup ? (
            <Marker id="mission-pickup" lngLat={[pickup.longitude, pickup.latitude]}>
              <View style={[s.marker, s.pickupMarker]}><Text style={s.markerText}>P</Text></View>
            </Marker>
          ) : null}
          {destination ? (
            <Marker id="mission-destination" lngLat={[destination.longitude, destination.latitude]}>
              <View style={[s.marker, s.destinationMarker]}><Text style={s.markerText}>D</Text></View>
            </Marker>
          ) : null}
          {runner ? (
            <Marker id="consented-runner-location" lngLat={[runner.longitude, runner.latitude]}>
              <View style={[s.marker, s.runnerMarker]}><Text style={s.markerText}>R</Text></View>
            </Marker>
          ) : null}
          {deviceLocation ? (
            <Marker id="device-location" lngLat={[deviceLocation.longitude, deviceLocation.latitude]}>
              <View style={[s.marker, s.deviceMarker]}><Text style={s.markerText}>●</Text></View>
            </Marker>
          ) : null}
          {globalMode ? globalMissions.map(item => item.runnerLocation ? (
            <Marker key={`${item.missionId}:${item.legId}`} id={`global-${item.missionId}-${item.legId}`} lngLat={[item.runnerLocation.longitude, item.runnerLocation.latitude]}>
              <View style={[s.marker, item.runnerLocationStatus === "fresh" ? s.runnerMarker : s.staleMarker]}><Text style={s.markerText}>R</Text></View>
            </Marker>
          ) : null) : null}
        </Map>

        {!mapReady && !mapFailed ? (
          <View pointerEvents="none" style={s.mapStatus}>
            <ActivityIndicator color={RunnerTheme.color.signal} />
            <Text style={s.mapStatusText}>{t("ops.loadingMap")}</Text>
          </View>
        ) : null}
        {mapFailed ? (
          <View style={s.mapStatus}>
            <Text style={s.errorText}>{t("ops.mapUnavailable")}</Text>
            <Text style={s.mapStatusText}>{t("ops.mapRetry")}</Text>
          </View>
        ) : null}
      </View>

      <View style={s.legendCard}>
        <View style={s.legendTop}>
          <Text style={s.eyebrow}>{globalMode ? "GLOBAL ACTIVE MISSION TRACKING" : t("ops.missionGeography")}</Text>
          {directKm !== null ? <RunnerStatusBadge label={`~${directKm.toFixed(1)} KM DIRECT`} tone="info" /> : null}
        </View>
        <View style={s.legendItems}>
          {globalMode ? <Text style={s.legendItem}>{globalMissions.length} active mission legs · {globalPoints.length} fresh consented locations</Text> : null}
          {pickup ? <Text style={s.legendItem}>P · {first(params.pickupLabel) || "Pickup"}</Text> : null}
          {destination ? <Text style={s.legendItem}>D · {first(params.destinationLabel) || "Destination"}</Text> : null}
          {runner ? <Text style={s.legendItem}>{t("ops.runnerFreshFix")}</Text> : null}
          {deviceLocation ? <Text style={s.legendItem}>{t("ops.deviceFix")}</Text> : null}
          {!allPoints.length ? <Text style={s.legendItem}>{globalMode ? "No active mission location is currently shared or fresh." : t("ops.noCoordinates")}</Text> : null}
        </View>
        <View style={s.actions}>
          {!globalMode && deviceLocation && routePoints.length ? (
            <RunnerButton
              label={focusGps ? "FIT ROUTE" : "CENTER GPS"}
              variant="subtle"
              compact
              onPress={() => setFocusGps(v => !v)}
            />
          ) : null}
          <RunnerButton
            label="OPENSTREETMAP ↗"
            variant="secondary"
            compact
            disabled={!imageryPoint}
            onPress={() => void openStreetImagery("osm")}
          />
          <RunnerButton
            label="MAPILLARY ↗"
            variant="secondary"
            compact
            disabled={!imageryPoint}
            onPress={() => void openStreetImagery("mapillary")}
          />
        </View>
        {error ? <RunnerNotice title="LOCATION NOTICE" body={error} tone="warning" /> : null}
        <Text style={s.disclaimer}>
          {globalMode ? `Server snapshot ${globalAsOf ? new Date(globalAsOf).toLocaleTimeString() : "not verified"}. Only active missions with enabled consent and fresh, accurate coordinates are plotted; stale or private locations remain hidden.` : `${t("ops.mapDisclaimer")} Street-level imagery opens in OpenStreetMap or Mapillary where community coverage exists.`}
        </Text>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas, paddingHorizontal: 14 },
  topActions: { flexDirection: "row", gap: 8 },
  mapWrap: { flex: 1, minHeight: 300, borderRadius: RunnerTheme.radius.card, borderWidth: 1, borderColor: RunnerTheme.color.line, overflow: "hidden", marginTop: 10 },
  map: { flex: 1 },
  mapStatus: { position: "absolute", top: 16, left: 16, right: 16, alignItems: "center", gap: 8, padding: 14, backgroundColor: "#FEFAE0EE", borderRadius: RunnerTheme.radius.control, borderWidth: 1, borderColor: RunnerTheme.color.line },
  mapStatusText: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "800", letterSpacing: 0.9 },
  marker: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  pickupMarker: { backgroundColor: RunnerTheme.color.live },
  destinationMarker: { backgroundColor: RunnerTheme.color.info },
  runnerMarker: { backgroundColor: "#278D62" },
  staleMarker: { backgroundColor: RunnerTheme.color.warning },
  deviceMarker: { backgroundColor: RunnerTheme.color.text },
  markerText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },
  legendCard: { paddingVertical: 14, paddingHorizontal: 4, gap: 10 },
  legendTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.4 },
  legendItems: { gap: 4 },
  legendItem: { color: RunnerTheme.color.text, fontSize: 11, fontWeight: "700" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  disclaimer: { color: RunnerTheme.color.textSecondary, fontSize: 11, lineHeight: 16 },
  errorText: { color: RunnerTheme.color.danger, fontSize: 12, fontWeight: "800" },
});
