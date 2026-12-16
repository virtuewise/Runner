import React, { useEffect, useState } from "react";
import { Linking, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import runnerIcon from "../assets/runner-icon.png";
import { RunnerTheme } from "../src/ui/theme/runner-design-system.ts";
import { RunnerButton, RunnerCard, RunnerNotice, RunnerTopBar } from "../src/ui/components/index.ts";
import type { DispatcherQueueItem } from "../src/domain/mission/network-operations-queries.ts";
import { getRunnerOperationsClient } from "../src/api/operations-runtime.ts";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function MissionMapWebFallback() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    pickupLat?: string; pickupLng?: string;
    destinationLat?: string; destinationLng?: string;
    runnerLat?: string; runnerLng?: string;
  }>();

  const focusLat = first(params.runnerLat) ?? first(params.pickupLat) ?? first(params.destinationLat);
  const focusLng = first(params.runnerLng) ?? first(params.pickupLng) ?? first(params.destinationLng);
  const validCoords = focusLat !== undefined && focusLng !== undefined &&
    Number.isFinite(Number(focusLat)) && Number.isFinite(Number(focusLng));
  const globalMode = !validCoords;
  const [globalMissions, setGlobalMissions] = useState<readonly DispatcherQueueItem[]>([]);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [globalBusy, setGlobalBusy] = useState(false);

  const loadGlobal = async () => {
    const client = getRunnerOperationsClient();
    if (!client) { setGlobalError("GLOBAL TRACKING REQUIRES AN ACTIVE OPERATIONS SESSION"); return; }
    setGlobalBusy(true); setGlobalError(null);
    try { setGlobalMissions((await client.getGlobalTracking(250)).missions); }
    catch (cause) { setGlobalError(cause instanceof Error ? cause.message : "GLOBAL TRACKING UNAVAILABLE"); }
    finally { setGlobalBusy(false); }
  };

  useEffect(() => { if (globalMode) void loadGlobal(); }, [globalMode]);

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page}>
        <RunnerTopBar logoSource={runnerIcon} backLabel="MISSION" onBack={() => router.back()} />
        <RunnerCard>
          <Text style={s.eyebrow}>{globalMode ? "GLOBAL ACTIVE MISSION TRACKING" : "WEB GEOGRAPHY VIEW"}</Text>
          <Text style={s.title}>{globalMode ? "Live operations snapshot" : "Open Map & Street Imagery"}</Text>
          <Text style={s.body}>
            {globalMode ? "The web fallback reads the same server-authorized dispatch snapshot as native MapLibre. Only fresh, consented coordinates are disclosed." : "Interactive native MapLibre vector tiles run on Android and iOS builds. On web preview, inspect verified coordinates directly in OpenStreetMap or Mapillary."}
          </Text>
          {globalMode ? <>
            <RunnerButton label={globalBusy ? "SYNCING…" : "SYNC GLOBAL TRACKING ↻"} busy={globalBusy} onPress={() => void loadGlobal()} />
            {globalError ? <RunnerNotice title="TRACKING UNAVAILABLE" body={globalError} tone="danger" /> : null}
            {globalMissions.map(item => {
              const location = item.runnerLocation;
              return location ? <RunnerCard key={`${item.missionId}:${item.legId}`} style={s.missionCard}>
                <Text style={s.missionTitle}>{item.category.toUpperCase()} · {item.runnerLocationStatus.toUpperCase()}</Text>
                <Text style={s.body}>Mission {item.missionId} · leg {item.legNumber} · {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}</Text>
                <RunnerButton label="OPEN COORDINATE ↗" variant="secondary" compact onPress={() => void Linking.openURL(`https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=17/${location.latitude}/${location.longitude}`)} />
              </RunnerCard> : null;
            })}
          </> : null}
          {validCoords ? (
            <View style={s.actions}>
              <RunnerButton
                label="OPEN IN OPENSTREETMAP ↗"
                onPress={() => void Linking.openURL(`https://www.openstreetmap.org/?mlat=${focusLat}&mlon=${focusLng}#map=17/${focusLat}/${focusLng}`)}
              />
              <RunnerButton
                label="OPEN IN MAPILLARY ↗"
                variant="secondary"
                onPress={() => void Linking.openURL(`https://www.mapillary.com/app/?lat=${focusLat}&lng=${focusLng}&z=17`)}
              />
            </View>
          ) : (
            <RunnerNotice
              title="NO COORDINATES SUPPLIED"
              body="Open this screen from an active mission or candidate recommendation to launch its coordinates in OpenStreetMap."
              tone="neutral"
            />
          )}
        </RunnerCard>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  page: { width: "100%", maxWidth: 740, alignSelf: "center", paddingHorizontal: 20, paddingBottom: 40, gap: 16 },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.6 },
  title: { color: RunnerTheme.color.text, fontSize: 26, fontWeight: "900" },
  body: { color: RunnerTheme.color.textSecondary, fontSize: 14, lineHeight: 21 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  missionCard: { gap: 8 },
  missionTitle: { color: RunnerTheme.color.text, fontSize: 12, fontWeight: "900", letterSpacing: 0.8 },
});
