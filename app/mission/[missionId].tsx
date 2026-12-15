import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as Crypto from "expo-crypto";
import * as Network from "expo-network";
import { Camera, GeoJSONSource, Layer, Map, Marker } from "@maplibre/maplibre-react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import runnerIcon from "../../assets/runner-icon.png";
import { useRunnerLanguage } from "../../src/i18n/runner-language.tsx";
import type { IncidentCategory, IncidentSeverity } from "../../src/domain/mission/incident-management.ts";
import type { MissionTrackingView } from "../../src/domain/mission/network-operations-queries.ts";
import { resolveDispatcherMapStyleUrl } from "../../src/domain/mission/dispatcher-map-style.ts";
import { createMissionTrackingFeed } from "../../src/api/mission-tracking-feed.ts";
import { createMissionEventStreamWatcher } from "../../src/api/mission-event-stream-watcher.ts";
import { isRunnerNetworkAvailable } from "../../src/mobile/runner-network-state.ts";
import { straightLineDistanceKm } from "../../src/mobile/free-geocoding.ts";
import {
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
} from "../../src/api/operations-runtime.ts";
import { RunnerTheme } from "../../src/ui/theme/runner-design-system.ts";
import {
  RunnerButton,
  RunnerCard,
  RunnerEmptyState,
  RunnerLiveSignal,
  RunnerNotice,
  RunnerRoutePreview,
  RunnerStatusBadge,
  RunnerTopBar,
} from "../../src/ui/components/index.ts";
import {
  buildRouteGeoJson,
  coordinateOf,
  friendlyApiError,
  placeLabel,
  statusTone,
} from "../../src/ui/format/presentation.ts";

const MAP_STYLE =
  resolveDispatcherMapStyleUrl(process.env.EXPO_PUBLIC_RUNNER_MAP_STYLE_URL) ??
  "https://tiles.openfreemap.org/styles/liberty";

const INCIDENT_CATEGORIES: readonly IncidentCategory[] = [
  "delay", "damage", "custody_dispute", "safety", "loss", "other",
];
const INCIDENT_SEVERITIES: readonly IncidentSeverity[] = ["low", "medium", "high", "critical"];

function timeLabel(value: string | null | undefined): string {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Time pending"
    : date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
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

  const [incidentOpen, setIncidentOpen] = useState(false);
  const [incidentCategory, setIncidentCategory] = useState<IncidentCategory>("delay");
  const [incidentSeverity, setIncidentSeverity] = useState<IncidentSeverity>("medium");
  const [incidentTitle, setIncidentTitle] = useState("");
  const [incidentDescription, setIncidentDescription] = useState("");
  const [incidentBusy, setIncidentBusy] = useState(false);
  const [incidentFeedback, setIncidentFeedback] = useState<string | null>(null);
  const [incidentError, setIncidentError] = useState<string | null>(null);
  const [incidentKey, setIncidentKey] = useState(() => Crypto.randomUUID());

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
        setError(friendlyApiError(cause));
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
    return !latest || Date.parse(leg.location.capturedAt) > Date.parse(latest.capturedAt) ? leg.location : latest;
  }, null as MissionTrackingView["legs"][number]["location"] | null) ?? null;

  const mapCoordinates = useMemo(() => [
    mapPickup,
    runnerLocation ? { latitude: runnerLocation.latitude, longitude: runnerLocation.longitude } : null,
    mapDestination,
  ].filter((point): point is { latitude: number; longitude: number } => point !== null), [mapPickup, mapDestination, runnerLocation]);

  const routeGeoJson = useMemo(() => buildRouteGeoJson(mapCoordinates), [mapCoordinates]);
  const directKm = mapPickup && mapDestination ? straightLineDistanceKm(mapPickup, mapDestination) : null;
  const mapCenter = runnerLocation ?? mapPickup ?? mapDestination ?? { latitude: 0, longitude: 0 };
  const mapBounds = mapCoordinates.length > 1
    ? [
        Math.min(...mapCoordinates.map(point => point.longitude)),
        Math.min(...mapCoordinates.map(point => point.latitude)),
        Math.max(...mapCoordinates.map(point => point.longitude)),
        Math.max(...mapCoordinates.map(point => point.latitude)),
      ] as [number, number, number, number]
    : null;

  const refresh = () => {
    if (!feedRef.current || !networkOnline) return;
    setError(null);
    setFeedStatus("connecting");
    setLoading(mission === null);
    feedRef.current.refresh();
  };

  const submitIncident = async () => {
    const client = getRunnerOperationsClient();
    if (!client || !missionId || !mission) return;
    setIncidentBusy(true);
    setIncidentError(null);
    setIncidentFeedback(null);
    try {
      const primaryLeg = mission.legs.find(leg => leg.status !== "delivered" && leg.status !== "cancelled") ?? mission.legs[0];
      const result = await client.reportIncident({
        missionId,
        ...(primaryLeg ? { legId: primaryLeg.legId } : {}),
        category: incidentCategory,
        severity: incidentSeverity,
        title: incidentTitle,
        description: incidentDescription,
        idempotencyKey: incidentKey,
      });
      setIncidentFeedback(`Incident ${result.incident.id.slice(0, 8).toUpperCase()} recorded and routed to Trust Operations.`);
      setIncidentTitle("");
      setIncidentDescription("");
      setIncidentKey(Crypto.randomUUID());
      setIncidentOpen(false);
      feedRef.current?.refresh();
    } catch (cause) {
      setIncidentError(friendlyApiError(cause));
    } finally {
      setIncidentBusy(false);
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
        <RunnerTopBar
          logoSource={runnerIcon}
          backLabel="OPERATIONS"
          onBack={() => router.back()}
          statusLabel={feedStatus === "live" ? "SERVER SYNCED" : feedStatus.toUpperCase()}
          statusActive={feedStatus === "live"}
          rightSlot={(
            <RunnerButton
              label="REFRESH ↻"
              variant="secondary"
              compact
              disabled={!sessionReady || !networkOnline}
              onPress={refresh}
            />
          )}
        />

        <View style={s.heading}>
          <Text style={s.eyebrow}>MISSION TRACKING / SERVER SNAPSHOT</Text>
          <View style={s.titleRow}>
            <Text style={s.title}>
              Mission {missionId ? missionId.slice(0, 8).toUpperCase() : "Unknown"}
            </Text>
            {mission ? (
              <RunnerStatusBadge
                label={mission.status.replaceAll("_", " ")}
                tone={statusTone(mission.status)}
                pulse={feedStatus === "live"}
              />
            ) : null}
          </View>
          <View style={s.syncMetaRow}>
            <RunnerLiveSignal active={feedStatus === "live"} size={6} />
            <Text style={s.meta}>
              {streamingEnabled ? "STREAM WAKE-UP · 30S REFRESH" : "POLLING SYNC"} · LAST {timeLabel(lastSyncAt)}
            </Text>
          </View>
        </View>

        {!sessionReady ? (
          <RunnerNotice
            title="AUTHENTICATED SESSION REQUIRED"
            body="Connect your Runner account before accessing authorized mission telemetry and audit history."
            tone="warning"
          />
        ) : loading && !mission ? (
          <RunnerCard>
            <Text style={s.cardTitle}>RETRIEVING AUTHORIZED TRACKING…</Text>
            <Text style={s.body}>Verifying role permissions and loading mission snapshot…</Text>
          </RunnerCard>
        ) : error && !mission ? (
          <RunnerNotice title="TRACKING UNAVAILABLE" body={error} tone="danger" />
        ) : mission ? (
          <>
            {error ? (
              <RunnerNotice title="SYNC DEGRADED" body={`Showing last verified snapshot. ${error}`} tone="warning" />
            ) : null}

            <RunnerCard style={s.summaryCard}>
              <View style={s.cardTop}>
                <Text style={s.cardEyebrow}>VERSION {mission.version} · UPDATED {timeLabel(mission.updatedAt)}</Text>
                {directKm !== null ? (
                  <RunnerStatusBadge label={`~${directKm.toFixed(1)} KM DIRECT`} tone="neutral" />
                ) : null}
              </View>

              <RunnerRoutePreview
                pickupLabel={placeLabel(mission.pickup)}
                destinationLabel={placeLabel(mission.destination)}
              />

              {mapCoordinates.length ? (
                <View style={s.liveMapBox}>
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
                          ? { bounds: mapBounds, padding: { top: 36, right: 36, bottom: 36, left: 36 } }
                          : { center: [mapCenter.longitude, mapCenter.latitude], zoom: runnerLocation ? 13 : 11 }}
                      />
                      {routeGeoJson ? (
                        <GeoJSONSource id="mission-route-source" data={routeGeoJson}>
                          <Layer
                            id="mission-route-line"
                            type="line"
                            source="mission-route-source"
                            paint={{
                              "line-color": "#283618",
                              "line-width": 3,
                              "line-dasharray": [2, 1.5],
                            }}
                          />
                        </GeoJSONSource>
                      ) : null}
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
                    {mapPickup ? <Text style={s.legendItem}>P · {t("ops.pickup")}</Text> : null}
                    {mapDestination ? <Text style={s.legendItem}>D · {t("ops.destination")}</Text> : null}
                    <Text style={s.legendItem}>
                      {runnerLocation ? `R · ${t("ops.runnerLocation")}` : t("ops.locationPending")}
                    </Text>
                  </View>
                  {mapError ? <Text style={s.mapWarn}>{t("ops.mapUnavailable")}</Text> : null}
                </View>
              ) : null}

              <View style={s.cardActions}>
                {mapCoordinates.length ? (
                  <RunnerButton
                    label="FULL-SCREEN MAP & STREET VIEW ↗"
                    variant="secondary"
                    compact
                    onPress={() => router.push({
                      pathname: "/map",
                      params: {
                        pickupLabel: placeLabel(mission.pickup),
                        destinationLabel: placeLabel(mission.destination),
                        ...(mapPickup ? { pickupLat: String(mapPickup.latitude), pickupLng: String(mapPickup.longitude) } : {}),
                        ...(mapDestination ? { destinationLat: String(mapDestination.latitude), destinationLng: String(mapDestination.longitude) } : {}),
                        ...(runnerLocation ? { runnerLat: String(runnerLocation.latitude), runnerLng: String(runnerLocation.longitude) } : {}),
                      },
                    })}
                  />
                ) : null}
                <RunnerButton
                  label={incidentOpen ? "HIDE INCIDENT FORM" : "REPORT INCIDENT"}
                  variant="subtle"
                  compact
                  onPress={() => setIncidentOpen(open => !open)}
                />
              </View>
            </RunnerCard>

            {incidentFeedback ? <RunnerNotice title="INCIDENT LOGGED" body={incidentFeedback} tone="live" /> : null}

            {incidentOpen ? (
              <RunnerCard tone="warning">
                <Text style={s.sectionTitle}>Report Operational Incident</Text>
                <Text style={s.body}>Submit a verified safety, delay, damage or custody report directly to Trust Operations.</Text>
                <Text style={s.label}>CATEGORY</Text>
                <View style={s.chipRow}>
                  {INCIDENT_CATEGORIES.map(category => (
                    <Pressable
                      key={category}
                      onPress={() => setIncidentCategory(category)}
                      style={[s.chip, incidentCategory === category ? s.chipActive : null]}
                    >
                      <Text style={[s.chipText, incidentCategory === category ? s.chipTextActive : null]}>
                        {category.replaceAll("_", " ").toUpperCase()}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={s.label}>SEVERITY</Text>
                <View style={s.chipRow}>
                  {INCIDENT_SEVERITIES.map(severity => (
                    <Pressable
                      key={severity}
                      onPress={() => setIncidentSeverity(severity)}
                      style={[s.chip, incidentSeverity === severity ? s.chipActive : null]}
                    >
                      <Text style={[s.chipText, incidentSeverity === severity ? s.chipTextActive : null]}>
                        {severity.toUpperCase()}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <TextInput
                  value={incidentTitle}
                  onChangeText={setIncidentTitle}
                  placeholder="Summary title (min 3 characters)"
                  placeholderTextColor={RunnerTheme.color.textSecondary}
                  maxLength={140}
                  style={s.input}
                />
                <TextInput
                  value={incidentDescription}
                  onChangeText={setIncidentDescription}
                  placeholder="Describe observations, timing and custody state (min 5 characters)…"
                  placeholderTextColor={RunnerTheme.color.textSecondary}
                  multiline
                  maxLength={1000}
                  style={[s.input, s.multiline]}
                />
                {incidentError ? <RunnerNotice title="CHECK INCIDENT" body={incidentError} tone="danger" /> : null}
                <RunnerButton
                  label="SUBMIT INCIDENT REPORT ↗"
                  variant="danger"
                  busy={incidentBusy}
                  disabled={incidentTitle.trim().length < 3 || incidentDescription.trim().length < 5}
                  onPress={() => void submitIncident()}
                />
              </RunnerCard>
            ) : null}

            <Text style={s.sectionTitle}>Relay Execution</Text>
            {mission.legs.map((leg, index) => {
              const nextLeg = mission.legs[index + 1];
              return (
                <RunnerCard key={leg.legId} tone={statusTone(leg.status)}>
                  <View style={s.cardTop}>
                    <Text style={s.cardEyebrow}>LEG {leg.legNumber}</Text>
                    <RunnerStatusBadge label={leg.status.replaceAll("_", " ")} tone={statusTone(leg.status)} />
                  </View>
                  <RunnerRoutePreview
                    pickupLabel={placeLabel(leg.origin)}
                    destinationLabel={placeLabel(leg.destination)}
                  />
                  <Text style={s.meta}>
                    WINDOW · {timeLabel(leg.serviceWindowStart)} — {timeLabel(leg.serviceWindowEnd)}
                  </Text>
                  <Text style={leg.location ? s.liveLocation : s.meta}>
                    {leg.location
                      ? `● FRESH CONSENTED FIX (±${Math.round(leg.location.accuracyMetres)}m) · ${timeLabel(leg.location.capturedAt)}`
                      : "LOCATION NOT SHARED OR EXPIRED"}
                  </Text>
                  <View style={s.cardActions}>
                    <RunnerButton
                      label="VERIFY CUSTODY ↗"
                      compact
                      onPress={() => router.push({
                        pathname: "/custody/[missionId]/[legId]",
                        params: {
                          missionId: mission.missionId,
                          legId: leg.legId,
                          ...(nextLeg ? { receivingLegId: nextLeg.legId } : {}),
                        },
                      })}
                    />
                  </View>
                </RunnerCard>
              );
            })}

            <Text style={s.sectionTitle}>Audit Event Timeline</Text>
            {mission.events.length ? (
              <RunnerCard style={s.timeline}>
                {mission.events.map(event => (
                  <View key={event.sequence} style={s.eventRow}>
                    <View style={s.eventDot} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={s.eventType}>{event.type.replaceAll(".", " · ").replaceAll("_", " ").toUpperCase()}</Text>
                      <Text style={s.meta}>SEQUENCE {event.sequence} · {timeLabel(event.occurredAt)}</Text>
                    </View>
                  </View>
                ))}
              </RunnerCard>
            ) : (
              <RunnerEmptyState
                title="NO RECORDED EVENTS"
                body="No mission audit events are visible in this projection yet."
              />
            )}
          </>
        ) : null}

        <Text style={s.footerMeta}>
          Location appears only while active-mission Runner consent is enabled. Custody relies strictly on mutual challenge confirmation.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  page: { width: "100%", maxWidth: 920, alignSelf: "center", paddingHorizontal: 20, paddingBottom: 44, gap: 14 },
  heading: { paddingTop: 10, gap: 8 },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.6 },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 },
  title: { color: RunnerTheme.color.text, fontSize: 30, fontWeight: "900", letterSpacing: -0.9 },
  syncMetaRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  summaryCard: { gap: 12 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 },
  cardEyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  cardTitle: { color: RunnerTheme.color.text, fontSize: 16, fontWeight: "900" },
  body: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 19 },
  meta: { color: RunnerTheme.color.textSecondary, fontSize: 11, fontWeight: "700" },
  liveLocation: { color: RunnerTheme.color.live, fontSize: 11, fontWeight: "800" },
  liveMapBox: { gap: 8 },
  liveMap: { height: 240, borderRadius: RunnerTheme.radius.control, borderWidth: 1, borderColor: RunnerTheme.color.line, overflow: "hidden" },
  liveMapCanvas: { flex: 1 },
  mapMarker: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  mapPickup: { backgroundColor: RunnerTheme.color.live },
  mapDestination: { backgroundColor: RunnerTheme.color.info },
  mapRunner: { backgroundColor: RunnerTheme.color.text },
  mapMarkerText: { color: "#FFFFFF", fontSize: 10, fontWeight: "900" },
  mapLegend: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  legendItem: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "800" },
  mapWarn: { color: RunnerTheme.color.danger, fontSize: 11 },
  cardActions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
  sectionTitle: { color: RunnerTheme.color.text, fontSize: 18, fontWeight: "900", marginTop: 4 },
  label: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 0.9 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: RunnerTheme.radius.pill, borderWidth: 1, borderColor: RunnerTheme.color.line, backgroundColor: RunnerTheme.color.canvas },
  chipActive: { backgroundColor: RunnerTheme.color.signal, borderColor: RunnerTheme.color.signal },
  chipText: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900" },
  chipTextActive: { color: RunnerTheme.color.canvas },
  input: { minHeight: 46, backgroundColor: RunnerTheme.color.canvas, borderWidth: 1, borderColor: RunnerTheme.color.lineStrong, borderRadius: RunnerTheme.radius.control, paddingHorizontal: 12, paddingVertical: 10, color: RunnerTheme.color.text, fontSize: 13 },
  multiline: { minHeight: 84, textAlignVertical: "top" },
  timeline: { gap: 14 },
  eventRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: RunnerTheme.color.line },
  eventDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: RunnerTheme.color.live, marginTop: 5 },
  eventType: { color: RunnerTheme.color.text, fontSize: 12, fontWeight: "900" },
  footerMeta: { color: RunnerTheme.color.textSecondary, fontSize: 11, lineHeight: 16, marginTop: 8 },
});
