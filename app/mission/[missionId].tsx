import React, { useEffect, useRef, useState } from "react";
import { AppState, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import * as Network from "expo-network";
import { Camera, Map, Marker } from "@maplibre/maplibre-react-native";
import { useRunnerLanguage } from "../../src/i18n/runner-language.tsx";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { MissionTrackingView } from "../../src/domain/mission/network-operations-queries.ts";
import { createMissionTrackingFeed } from "../../src/api/mission-tracking-feed.ts";
import { createMissionEventStreamWatcher } from "../../src/api/mission-event-stream-watcher.ts";
import { isRunnerNetworkAvailable } from "../../src/mobile/runner-network-state.ts";
import {
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
} from "../../src/api/operations-runtime.ts";

const MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";

const C = {
  bg: "#FEFAE0", surface: "#F5F0D8", border: "#C8C9AD",
  text: "#283618", muted: "#606C38", orange: "#606C38",
  green: "#606C38", red: "#A33C32",
};

function placeLabel(value: Readonly<Record<string, unknown>>): string {
  const addressLine = typeof value.addressLine === "string" && value.addressLine.trim() ? value.addressLine.trim() : null;
  const locality = typeof value.locality === "string" && value.locality.trim() ? value.locality.trim() : null;
  if (addressLine && locality) return `${addressLine}, ${locality}`;
  if (addressLine) return addressLine;
  if (locality) return locality;
  for (const key of ["label", "name", "address", "formattedAddress", "city"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  return "Location details restricted";
}


function coordinateOf(value: Readonly<Record<string, unknown>>): { latitude: number; longitude: number } | null {
  const latitudeValue = value.latitude;
  const longitudeValue = value.longitude;
  if ((typeof latitudeValue !== "number" && typeof latitudeValue !== "string") ||
      (typeof longitudeValue !== "number" && typeof longitudeValue !== "string") ||
      String(latitudeValue).trim() === "" || String(longitudeValue).trim() === "") return null;
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function timeLabel(value: string | null | undefined): string {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Time pending"
    : date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function errorLabel(error: unknown): string {
  if (error && typeof error === "object" && "code" in error &&
      typeof error.code === "string") return error.code.replaceAll("_", " ");
  return "The tracking service could not complete this request.";
}

export default function MissionTrackingScreen() {
  const router = useRouter();
  const { t } = useRunnerLanguage();
  const params = useLocalSearchParams<{ missionId: string }>();
  const missionId = Array.isArray(params.missionId) ? params.missionId[0] : params.missionId;
  const [mission, setMission] = useState<MissionTrackingView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mapError, setMapError] = useState(false);
  const [sessionReady, setSessionReady] = useState(hasRunnerOperationsSession());
  const [sessionRevision, setSessionRevision] = useState(0);
  const [networkOnline, setNetworkOnline] = useState(false);
  const [streamingEnabled, setStreamingEnabled] = useState(false);
  const [feedStatus, setFeedStatus] = useState<"connecting" | "live" | "offline" | "degraded">("connecting");
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const feedRef = useRef<ReturnType<typeof createMissionTrackingFeed> | null>(null);

  useEffect(() => subscribeRunnerOperationsSession(() => {
    setSessionRevision(revision => revision + 1);
    const ready = hasRunnerOperationsSession();
    setSessionReady(ready);
    if (!ready) {
      setMission(null);
      setLoading(false);
      setError(null);
      setFeedStatus("offline");
      setNetworkOnline(false);
    }
  }), []);

  useEffect(() => {
    const client = getRunnerOperationsClient();
    if (!sessionReady || !client || !missionId) {
      setStreamingEnabled(false);
      setMission(null);
      setLoading(false);
      setError(null);
      setNetworkOnline(false);
      setFeedStatus("offline");
      return;
    }

    setStreamingEnabled(client.supportsEventStreaming);
    let foreground = AppState.currentState === "active";
    let disposed = false;
    setLoading(true);
    setError(null);
    setLastSyncAt(null);
    setFeedStatus("connecting");

    const feed = createMissionTrackingFeed({
      missionId,
      pollIntervalMs: 5_000,
      snapshotRefreshIntervalMs: 10_000,
      read: async id => {
        const activeClient = getRunnerOperationsClient();
        if (!activeClient) throw new Error("SESSION_UNAVAILABLE");
        return activeClient.getMissionTracking(id);
      },
      readEvents: async (id, afterSequence) => {
        const activeClient = getRunnerOperationsClient();
        if (!activeClient) throw new Error("SESSION_UNAVAILABLE");
        return activeClient.getMissionEvents(id, afterSequence);
      },
      onUpdate: snapshot => {
        if (disposed) return;
        setMission(snapshot);
        setLoading(false);
        setError(null);
        setLastSyncAt(new Date().toISOString());
        setFeedStatus("live");
      },
      onError: cause => {
        if (disposed) return;
        setLoading(false);
        setError(errorLabel(cause));
        setFeedStatus("degraded");
      },
    });
    feedRef.current = feed;
    feed.setOnline(false);
    const streamWatcher = client.supportsEventStreaming
      ? createMissionEventStreamWatcher({
          acknowledgedSequence: () => Math.max(0, feed.state().lastEventSequence),
          open: (afterSequence, signal) => client.openMissionEventStream(missionId, signal, afterSequence),
          onEvent: () => feed.refresh(),
        })
      : null;
    streamWatcher?.setOnline(false);

    const applyNetworkState = (state: Network.NetworkState) => {
      const online = foreground && isRunnerNetworkAvailable(state);
      feed.setOnline(online);
      streamWatcher?.setOnline(online);
      if (disposed) return;
      setNetworkOnline(online);
      if (!online) setFeedStatus("offline");
      else setFeedStatus(current => current === "live" ? current : "connecting");
    };

    const networkSubscription = Network.addNetworkStateListener(applyNetworkState);
    const appSubscription = AppState.addEventListener("change", state => {
      foreground = state === "active";
      if (!foreground) {
        feed.setOnline(false);
        streamWatcher?.setOnline(false);
        setNetworkOnline(false);
        setFeedStatus("offline");
        return;
      }
      void Network.getNetworkStateAsync().then(applyNetworkState).catch(() => {
        feed.setOnline(false);
        streamWatcher?.setOnline(false);
        if (!disposed) {
          setNetworkOnline(false);
          setFeedStatus("offline");
        }
      });
    });

    feed.start();
    streamWatcher?.start();
    void Network.getNetworkStateAsync().then(applyNetworkState).catch(() => {
      feed.setOnline(false);
      streamWatcher?.setOnline(false);
      if (!disposed) {
        setNetworkOnline(false);
        setFeedStatus("offline");
      }
    });

    return () => {
      disposed = true;
      feed.stop();
      streamWatcher?.stop();
      if (feedRef.current === feed) feedRef.current = null;
      networkSubscription.remove();
      appSubscription.remove();
    };
  }, [missionId, sessionReady, sessionRevision]);

  const mapPickup = mission ? coordinateOf(mission.pickup) : null;
  const mapDestination = mission ? coordinateOf(mission.destination) : null;
  const runnerLocation = mission?.legs.reduce((latest, leg) => {
    if (!leg.location) return latest;
    return !latest || Date.parse(leg.location.capturedAt) > Date.parse(latest.capturedAt)
      ? leg.location
      : latest;
  }, null as MissionTrackingView["legs"][number]["location"] | null) ?? null;
  const mapCenter = runnerLocation ?? mapPickup ?? mapDestination ?? { latitude: 0, longitude: 0 };
  const mapCoordinates = [
    mapPickup,
    mapDestination,
    runnerLocation ? { latitude: runnerLocation.latitude, longitude: runnerLocation.longitude } : null,
  ].filter((point): point is { latitude: number; longitude: number } => point !== null);
  const mapBounds = mapCoordinates.length > 1
    ? [
        Math.min(...mapCoordinates.map(point => point.longitude)),
        Math.min(...mapCoordinates.map(point => point.latitude)),
        Math.max(...mapCoordinates.map(point => point.longitude)),
        Math.max(...mapCoordinates.map(point => point.latitude)),
      ] as [number, number, number, number]
    : null;
  const hasMapPoints = Boolean(mapPickup || mapDestination || runnerLocation);

  const refresh = () => {
    if (!feedRef.current || !networkOnline) return;
    setError(null);
    setFeedStatus("connecting");
    setLoading(mission === null);
    feedRef.current.refresh();
  };

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page}>
        <View style={s.topbar}>
          <Pressable accessibilityRole="button" onPress={() => router.back()} style={s.back}>
            <Text style={s.backText}>← OPERATIONS</Text>
          </Pressable>
          <Text style={s.brand}>RUNNER<Text style={s.orange}>.</Text></Text>
        </View>

        <View style={s.heading}>
          <Text style={s.eyebrow}>MISSION CONTROL / TRACKING</Text>
          <Text style={s.title}>FOLLOW THE MISSION.</Text>
          <Text style={s.subtitle}>A verified view of mission state, relay legs and recorded events.</Text>
        </View>

        <View style={s.sectionHead}>
          <Text style={s.sectionTitle}>MISSION {missionId ? missionId.slice(0, 8).toUpperCase() : "NOT FOUND"}</Text>
          <Pressable accessibilityRole="button" disabled={!sessionReady || !networkOnline} onPress={refresh} style={[s.refresh, (!sessionReady || !networkOnline) && s.refreshDisabled]}>
            <Text style={s.refreshText}>↻ REFRESH NOW</Text>
          </Pressable>
        </View>

        <View style={s.syncRow}>
          <Text style={[s.syncStatus, feedStatus === "live" ? s.syncLive : feedStatus === "degraded" ? s.alert : null]}>{feedStatus === "live" ? "LIVE · EVENT SYNC" : feedStatus === "offline" ? "OFFLINE · PAUSED" : feedStatus === "degraded" ? "SYNC DEGRADED" : "CONNECTING"}</Text>
          <Text style={s.small}>{streamingEnabled ? "STREAM WAKE-UP · SNAPSHOT 30S" : "EVENT POLL 5S · SNAPSHOT 30S"} · LAST SYNC {timeLabel(lastSyncAt)}</Text>
        </View>

        {!sessionReady ? (
          <Notice title="AUTHENTICATED SESSION REQUIRED" body="Connect the approved identity provider to retrieve authorized mission tracking." />
        ) : loading && !mission ? (
          <Notice title="RETRIEVING MISSION" body="Checking your authorization and loading the latest tracking projection…" />
        ) : error && !mission ? (
          <Notice title="TRACKING UNAVAILABLE" body={error} alert />
        ) : mission ? (
          <>
            {error ? <Notice title="LIVE SYNC DEGRADED" body={`Showing the last verified snapshot. ${error}`} alert /> : null}
            <View style={s.summary}>
              <Text style={s.status}>{mission.status.replaceAll("_", " ").toUpperCase()}</Text>
              <Text style={s.summaryMeta}>VERSION {mission.version} · UPDATED {timeLabel(mission.updatedAt)}</Text>
              <View style={s.route}>
                <View style={s.routeDot} />
                <View style={s.routeText}>
                  <Text style={s.place}>{placeLabel(mission.pickup)}</Text>
                  <Text style={s.place}>{placeLabel(mission.destination)}</Text>
                </View>
                <View style={s.routeDotEnd} />
              </View>
              {hasMapPoints ? (
                <View style={s.liveMapPanel}>
                  <View style={s.liveMapHeader}>
                    <Text style={s.liveMapTitle}>{t("ops.liveMap")}</Text>
                    <Text style={[s.syncStatus, feedStatus === "live" ? s.syncLive : null]}>
                      {feedStatus === "live" ? "LIVE" : feedStatus === "offline" ? "OFFLINE" : "SYNCING"}
                    </Text>
                  </View>
                  <View style={s.liveMap}>
                    <Map
                      style={s.liveMapCanvas}
                      mapStyle={MAP_STYLE}
                      attribution
                      logo
                      compass
                      onDidFailLoadingMap={() => setMapError(true)}
                      onDidFinishLoadingMap={() => setMapError(false)}
                    >
                      <Camera
                        key={`${mapCenter.longitude.toFixed(5)}:${mapCenter.latitude.toFixed(5)}`}
                        initialViewState={mapBounds && mapBounds[0] !== mapBounds[2] && mapBounds[1] !== mapBounds[3]
                          ? {
                              bounds: mapBounds,
                              padding: { top: 36, right: 36, bottom: 36, left: 36 },
                            }
                          : {
                              center: [mapCenter.longitude, mapCenter.latitude],
                              zoom: runnerLocation ? 13 : 11,
                            }}
                      />
                      {mapPickup ? (
                        <Marker id="tracking-pickup" lngLat={[mapPickup.longitude, mapPickup.latitude]}>
                          <View style={[s.mapMarker, s.mapPickup]}><Text style={s.mapMarkerText}>P</Text></View>
                        </Marker>
                      ) : null}
                      {mapDestination ? (
                        <Marker id="tracking-destination" lngLat={[mapDestination.longitude, mapDestination.latitude]}>
                          <View style={[s.mapMarker, s.mapDestination]}><Text style={s.mapMarkerText}>D</Text></View>
                        </Marker>
                      ) : null}
                      {runnerLocation ? (
                        <Marker id="tracking-runner" lngLat={[runnerLocation.longitude, runnerLocation.latitude]}>
                          <View style={[s.mapMarker, s.mapRunner]}><Text style={s.mapMarkerText}>R</Text></View>
                        </Marker>
                      ) : null}
                    </Map>
                  </View>
                  <View style={s.mapLegend}>
                    {mapPickup ? <Text style={s.mapLegendText}>P · {t("ops.pickup")}</Text> : null}
                    {mapDestination ? <Text style={s.mapLegendText}>D · {t("ops.destination")}</Text> : null}
                    {runnerLocation ? <Text style={s.mapLegendText}>R · {t("ops.runnerLocation")}</Text> : <Text style={s.mapLegendText}>{t("ops.locationPending")}</Text>}
                  </View>
                  {mapError ? (
                    <Text style={s.mapWarning}>{t("ops.mapUnavailable")}. {t("ops.mapRetry")}</Text>
                  ) : null}
                  <Text style={s.mapDisclaimer}>Runner position appears only while active-mission consent is enabled and the server confirms a fresh location.</Text>
                </View>
              ) : null}
              {(() => {
                const pickup = coordinateOf(mission.pickup);
                const destination = coordinateOf(mission.destination);
                const runnerLocation = mission.legs.find(leg => leg.location)?.location ?? null;
                if (!pickup && !destination && !runnerLocation) return null;
                return (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => router.push({
                      pathname: "/map",
                      params: {
                        pickupLabel: placeLabel(mission.pickup),
                        destinationLabel: placeLabel(mission.destination),
                        ...(pickup ? { pickupLat: String(pickup.latitude), pickupLng: String(pickup.longitude) } : {}),
                        ...(destination ? { destinationLat: String(destination.latitude), destinationLng: String(destination.longitude) } : {}),
                        ...(runnerLocation ? { runnerLat: String(runnerLocation.latitude), runnerLng: String(runnerLocation.longitude) } : {}),
                      },
                    })}
                    style={s.mapButton}
                  >
                    <Text style={s.mapButtonText}>OPEN INTERACTIVE MAP ↗</Text>
                  </Pressable>
                );
              })()}
            </View>

            <Text style={s.sectionTitle}>RELAY EXECUTION</Text>
            {mission.legs.map((leg, index) => {
              const nextLeg = mission.legs[index + 1];
              return (
              <View key={leg.legId} style={s.legCard}>
                <View style={s.cardTop}>
                  <Text style={s.legTitle}>LEG {leg.legNumber}</Text>
                  <Text style={[s.legStatus, ["failed", "cancelled"].includes(leg.status) ? s.alert : null]}>{leg.status.replaceAll("_", " ").toUpperCase()}</Text>
                </View>
                <View style={s.routeText}>
                  <Text style={s.place}>{placeLabel(leg.origin)}</Text>
                  <Text style={s.place}>{placeLabel(leg.destination)}</Text>
                </View>
                <Text style={s.small}>SERVICE WINDOW · {timeLabel(leg.serviceWindowStart)} — {timeLabel(leg.serviceWindowEnd)}</Text>
                <Text style={leg.location ? s.location : s.small}>
                  {leg.location
                    ? `● FRESH, CONSENTED LOCATION · CAPTURED ${timeLabel(leg.location.capturedAt)}`
                    : "LOCATION NOT AVAILABLE OR NOT SHARED"}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push({
                    pathname: "/custody/[missionId]/[legId]",
                    params: {
                      missionId: mission.missionId,
                      legId: leg.legId,
                      ...(nextLeg ? { receivingLegId: nextLeg.legId } : {}),
                    },
                  })}
                  style={s.custodyButton}
                >
                  <Text style={s.custodyButtonText}>VERIFY CUSTODY ↗</Text>
                </Pressable>
              </View>
              );
            })}

            <Text style={s.sectionTitle}>MISSION EVENT TIMELINE</Text>
            {mission.events.length ? (
              <View style={s.timeline}>
                {mission.events.map(event => (
                  <View key={event.sequence} style={s.event} >
                    <View style={s.eventMarker} />
                    <View style={s.eventContent}>
                      <Text style={s.eventType}>{event.type.replaceAll(".", " · ").replaceAll("_", " ").toUpperCase()}</Text>
                      <Text style={s.small}>SEQUENCE {event.sequence} · {timeLabel(event.occurredAt)}</Text>
                    </View>
                  </View>
                ))}
              </View>
            ) : <Notice title="NO RECORDED EVENTS" body="No mission events are available in this tracking projection yet." />}
          </>
        ) : (
          <Notice title="MISSION NOT AVAILABLE" body="The mission may not exist, or your authenticated account may not have permission to view it." />
        )}

        <View style={s.footer}>
          <Text style={s.footerBrand}>RUNNER® / VERIFIED MOVEMENT</Text>
          <Text style={s.small}>Location appears only while the Runner&apos;s active-mission consent is enabled and the location snapshot is fresh.</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Notice(props: { title: string; body: string; alert?: boolean }) {
  return (
    <View style={[s.notice, props.alert && s.noticeAlert]}>
      <Text style={[s.noticeTitle, props.alert && s.alert]}>{props.title}</Text>
      <Text style={s.subtitle}>{props.body}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  page: { paddingHorizontal: 22, paddingBottom: 44, maxWidth: 900, width: "100%", alignSelf: "center" },
  topbar: { minHeight: 72, flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: 1, borderBottomColor: C.border },
  back: { paddingVertical: 10, paddingRight: 14 },
  backText: { color: C.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  brand: { color: C.text, fontSize: 17, fontWeight: "900", letterSpacing: 2 },
  orange: { color: C.orange },
  heading: { paddingTop: 38, paddingBottom: 28, gap: 10 },
  eyebrow: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 2 },
  title: { color: C.text, fontSize: 34, fontWeight: "900", letterSpacing: -1.2 },
  subtitle: { color: C.muted, fontSize: 12, lineHeight: 20 },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingBottom: 14 },
  sectionTitle: { color: C.text, fontSize: 13, fontWeight: "900", letterSpacing: 0.8, marginTop: 22, marginBottom: 12 },
  refresh: { borderWidth: 1, borderColor: C.border, paddingHorizontal: 12, paddingVertical: 9 },
  refreshText: { color: C.text, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  refreshDisabled: { opacity: 0.4 },
  syncRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, paddingBottom: 12 },
  syncStatus: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  syncLive: { color: C.green },
  summary: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 18, gap: 12 },
  status: { color: C.orange, fontSize: 11, fontWeight: "900", letterSpacing: 1.2 },
  liveMapPanel: { marginTop: 12, gap: 10 },
  liveMapHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  liveMapTitle: { color: C.text, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  liveMap: { height: 250, borderWidth: 1, borderColor: C.border, overflow: "hidden" },
  liveMapCanvas: { flex: 1 },
  mapMarker: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  mapPickup: { backgroundColor: C.orange },
  mapDestination: { backgroundColor: "#263443" },
  mapRunner: { backgroundColor: C.green },
  mapMarkerText: { color: "#FFFFFF", fontSize: 10, fontWeight: "900" },
  mapLegend: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  mapLegendText: { color: C.muted, fontSize: 8, fontWeight: "800", letterSpacing: 0.6 },
  mapDisclaimer: { color: C.muted, fontSize: 8, lineHeight: 13 },
  mapWarning: { color: C.red, fontSize: 9, lineHeight: 14 },
  mapButton: { alignSelf: "flex-start", borderWidth: 1, borderColor: C.orange, paddingHorizontal: 14, paddingVertical: 12, marginTop: 8 },
  mapButtonText: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  summaryMeta: { color: C.muted, fontSize: 8, fontWeight: "800", letterSpacing: 0.7 },
  route: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 14, borderTopWidth: 1, borderTopColor: C.border },
  routeDot: { width: 8, height: 8, borderRadius: 5, backgroundColor: C.orange },
  routeDotEnd: { width: 8, height: 8, borderRadius: 5, backgroundColor: C.text },
  routeText: { flex: 1, gap: 10 },
  place: { color: C.text, fontSize: 11, fontWeight: "600" },
  legCard: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 16, marginBottom: 10, gap: 12 },
  custodyButton: { alignSelf: "flex-start", backgroundColor: C.orange, paddingHorizontal: 14, paddingVertical: 11, marginTop: 2 },
  custodyButtonText: { color: C.bg, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  legTitle: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 1.2 },
  legStatus: { color: C.green, fontSize: 8, fontWeight: "900", letterSpacing: 0.8 },
  alert: { color: C.red },
  small: { color: C.muted, fontSize: 8, lineHeight: 14, letterSpacing: 0.4 },
  location: { color: C.green, fontSize: 8, fontWeight: "800", letterSpacing: 0.5 },
  timeline: { borderLeftWidth: 1, borderLeftColor: C.border, marginLeft: 5, paddingLeft: 18, gap: 18 },
  event: { flexDirection: "row", gap: 12, marginLeft: -23 },
  eventMarker: { width: 9, height: 9, borderRadius: 5, backgroundColor: C.orange, marginTop: 3 },
  eventContent: { flex: 1, gap: 5 },
  eventType: { color: C.text, fontSize: 9, fontWeight: "900", letterSpacing: 0.6 },
  notice: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 20, gap: 10 },
  noticeAlert: { borderColor: C.red },
  noticeTitle: { color: C.orange, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  footer: { borderTopWidth: 1, borderTopColor: C.border, marginTop: 38, paddingTop: 16, gap: 8 },
  footerBrand: { color: C.text, fontSize: 9, fontWeight: "900", letterSpacing: 1.2 },
});
