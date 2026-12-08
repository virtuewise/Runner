import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Linking,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { isRunnerNetworkAvailable } from "../src/mobile/runner-network-state.ts";
import { disconnectRunnerIdentity } from "../src/mobile/runner-auth-runtime.ts";
import * as Network from "expo-network";
import type { IncidentStatus } from "../src/domain/mission/incident-management.ts";
import type { IncidentTimelineEntry } from "../src/domain/mission/incident-operations-queries.ts";
import type { DispatcherQueueFilter } from "../src/domain/mission/dispatch-queue-insights.ts";
import { assessDispatcherTriage, rankDispatcherQueueForTriage } from "../src/domain/mission/dispatcher-triage.ts";
import { filterDispatcherQueue, summarizeDispatcherQueue, summarizeDispatcherNetworkPulse } from "../src/domain/mission/dispatch-queue-insights.ts";
import { dispatcherOpenStreetMapUrl, formatDispatcherLocation } from "../src/domain/mission/dispatcher-location-presentation.ts";
import type {
  DispatcherCapacitySnapshot,
  DispatcherQueueItem,
  IncidentQueueItem,
  RunnerAvailabilityView,
  RunnerOfferInboxItem,
} from "../src/domain/mission/network-operations-queries.ts";
import { RunnerLiveSignal } from "../src/ui/components/RunnerLiveSignal.tsx";
import { RunnerReveal } from "../src/ui/components/RunnerReveal.tsx";
import { RunnerMotionPressable } from "../src/ui/components/RunnerMotionPressable.tsx";
import { RunnerTheme } from "../src/ui/theme/runner-design-system.ts";
import {
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
  getRunnerLocationRuntime,
} from "../src/api/operations-runtime.ts";

type Workspace = "runner" | "dispatch" | "trust";
type LoadState = "idle" | "loading" | "ready" | "error";

const C = {
  bg: RunnerTheme.color.canvas,
  surface: RunnerTheme.color.surface,
  raised: RunnerTheme.color.surfaceRaised,
  border: RunnerTheme.color.line,
  text: RunnerTheme.color.text,
  muted: RunnerTheme.color.textSecondary,
  orange: RunnerTheme.color.signal,
  orangeSoft: RunnerTheme.color.signalSoft,
  green: RunnerTheme.color.live,
  red: RunnerTheme.color.danger,
};

function placeLabel(value: Readonly<Record<string, unknown>>): string {
  for (const key of ["label", "name", "address", "formattedAddress", "city"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  return "Location details restricted";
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
  return "The operations service could not complete this request.";
}

export default function OperationsScreen() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace>("runner");
  const [loadState, setLoadState] = useState<LoadState>("idle");
  const [offers, setOffers] = useState<readonly RunnerOfferInboxItem[]>([]);
  const [availability, setAvailability] = useState<readonly RunnerAvailabilityView[]>([]);
  const [locationSharing, setLocationSharing] = useState<boolean | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [dispatchQueue, setDispatchQueue] = useState<readonly DispatcherQueueItem[]>([]);
  const [dispatchCapacity, setDispatchCapacity] = useState<DispatcherCapacitySnapshot | null>(null);
  const [dispatchFilter, setDispatchFilter] = useState<DispatcherQueueFilter>("all");
  const [incidents, setIncidents] = useState<readonly IncidentQueueItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pendingOfferId, setPendingOfferId] = useState<string | null>(null);
  const [pendingIncidentId, setPendingIncidentId] = useState<string | null>(null);
  const [pendingSafetyMissionId, setPendingSafetyMissionId] = useState<string | null>(null);
  const [sessionReady, setSessionReady] = useState(hasRunnerOperationsSession());
  const refreshInFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    const client = getRunnerOperationsClient();
    setSessionReady(Boolean(client));
    if (!client) {
      setLoadState("idle");
      setError(null);
      setOffers([]);
      setAvailability([]);
      setLocationSharing(null);
      setDispatchQueue([]);
      setDispatchCapacity(null);
      setIncidents([]);
      refreshInFlight.current = false;
      return;
    }

    setLoadState("loading");
    setError(null);
    try {
      if (workspace === "runner") {
        const [nextOffers, nextAvailability, sharing] = await Promise.all([
          client.getOffers(), client.getAvailability(), client.getLocationSharing(),
        ]);
        setOffers(nextOffers);
        setAvailability(nextAvailability);
        setLocationSharing(sharing.enabled);
      } else if (workspace === "dispatch") {
        const [queue, capacity] = await Promise.all([
          client.getDispatcherQueue(), client.getDispatcherCapacitySnapshot(),
        ]);
        setDispatchQueue(queue);
        setDispatchCapacity(capacity);
      } else {
        setIncidents(await client.getIncidentQueue());
      }
      setLoadState("ready");
    } catch (cause) {
      setLoadState("error");
      setError(errorLabel(cause));
    } finally {
      refreshInFlight.current = false;
    }
  }, [workspace]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let foreground = AppState.currentState === "active";
    let online = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const synchronize = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
      if (!foreground || !online) return;
      void refresh();
      timer = setInterval(() => void refresh(), 15_000);
    };

    const applyNetworkState = (state: Network.NetworkState) => {
      online = isRunnerNetworkAvailable(state);
      synchronize();
    };

    const networkSubscription = Network.addNetworkStateListener(applyNetworkState);
    const appSubscription = AppState.addEventListener("change", state => {
      foreground = state === "active";
      if (!foreground) {
        synchronize();
        return;
      }
      void Network.getNetworkStateAsync().then(applyNetworkState).catch(() => {
        online = false;
        synchronize();
      });
    });

    void Network.getNetworkStateAsync().then(applyNetworkState).catch(() => {
      online = false;
      synchronize();
    });

    return () => {
      if (timer !== null) clearInterval(timer);
      networkSubscription.remove();
      appSubscription.remove();
    };
  }, [refresh]);

  useEffect(() => {
    return subscribeRunnerOperationsSession(() => {
      setSessionReady(hasRunnerOperationsSession());
      void refresh();
    });
  }, [refresh]);

  const respond = async (offer: RunnerOfferInboxItem, decision: "accept" | "decline") => {
    const client = getRunnerOperationsClient();
    if (!client) return;
    setPendingOfferId(offer.offerId);
    setError(null);
    try {
      await client.respondToOffer(offer.offerId, decision);
      await refresh();
    } catch (cause) {
      setError(errorLabel(cause));
    } finally {
      setPendingOfferId(null);
    }
  };

  const loadIncidentTimeline = async (incidentId: string): Promise<readonly IncidentTimelineEntry[]> => {
    const client = getRunnerOperationsClient();
    if (!client) throw new Error("Operations session unavailable");
    return await client.getIncidentTimeline(incidentId);
  };

  const transitionIncident = async (
    incident: IncidentQueueItem,
    nextStatus: IncidentStatus,
    resolutionCode?: string,
    resolutionNote?: string,
  ) => {
    const client = getRunnerOperationsClient();
    if (!client) return;
    setPendingIncidentId(incident.incidentId);
    setError(null);
    try {
      await client.transitionIncident(incident.incidentId, {
        expectedVersion: incident.version,
        nextStatus,
        idempotencyKey: `incident:${incident.incidentId}:${incident.version}:${nextStatus}:${Date.now()}`,
        ...(resolutionCode ? { resolutionCode } : {}),
        ...(resolutionNote ? { resolutionNote } : {}),
      });
      await refresh();
    } catch (cause) {
      setError(errorLabel(cause));
      if (cause && typeof cause === "object" && "status" in cause && cause.status === 409) {
        await refresh();
      }
    } finally {
      setPendingIncidentId(null);
    }
  };

  const placeSafetyHold = async (missionId: string, reason: string): Promise<boolean> => {
    const client = getRunnerOperationsClient();
    if (!client) return false;
    setPendingSafetyMissionId(missionId);
    setError(null);
    try {
      await client.placeMissionSafetyHold(missionId, {
        reason,
        idempotencyKey: `safety-hold:${missionId}:${Date.now()}`,
      });
      await refresh();
      return true;
    } catch (cause) {
      setError(errorLabel(cause));
      return false;
    } finally {
      setPendingSafetyMissionId(null);
    }
  };

  const releaseSafetyHold = async (missionId: string, justification: string): Promise<boolean> => {
    const client = getRunnerOperationsClient();
    if (!client) return false;
    setPendingSafetyMissionId(missionId);
    setError(null);
    try {
      const mission = await client.getMissionTracking(missionId);
      if (mission.status !== "safety_hold") throw new Error("MISSION_IS_NOT_ON_SAFETY_HOLD");
      await client.releaseMissionSafetyHold(missionId, {
        expectedVersion: mission.version,
        justification,
        idempotencyKey: `safety-release:${missionId}:${Date.now()}`,
      });
      await refresh();
      return true;
    } catch (cause) {
      setError(errorLabel(cause));
      return false;
    } finally {
      setPendingSafetyMissionId(null);
    }
  };

  const setAvailabilityForNextEightHours = async (status: "available" | "unavailable") => {
    const client = getRunnerOperationsClient();
    if (!client) return;
    setAvailabilityBusy(true);
    setError(null);
    try {
      const start = new Date();
      const end = new Date(start.getTime() + 8 * 60 * 60 * 1000);
      await client.setAvailability({
        availableFrom: start.toISOString(),
        availableUntil: end.toISOString(),
        status,
      });
      await refresh();
    } catch (cause) {
      setError(errorLabel(cause));
    } finally {
      setAvailabilityBusy(false);
    }
  };

  const updateLocationSharing = async (enabled: boolean) => {
    const client = getRunnerOperationsClient();
    if (!client) return;
    setLocationBusy(true);
    setError(null);
    try {
      const runtime = getRunnerLocationRuntime();
      if (!runtime) throw new Error("NATIVE_LOCATION_RUNTIME_NOT_CONFIGURED");
      if (enabled) {
        const result = await runtime.enableSharing();
        if (result.status !== "started") {
          throw new Error(result.status === "consent_required" ? "LOCATION_CONSENT_REQUIRED" : "LOCATION_PERMISSION_REQUIRED");
        }
        setLocationSharing(true);
      } else {
        await runtime.disableSharing();
        setLocationSharing(false);
      }
    } catch (cause) {
      setError(errorLabel(cause));
    } finally {
      setLocationBusy(false);
    }
  };

  const dispatchSummary = summarizeDispatcherQueue(dispatchQueue);
  const networkPulse = summarizeDispatcherNetworkPulse(dispatchQueue);
  const visibleDispatchQueue = filterDispatcherQueue(dispatchQueue, dispatchFilter);
  const rankedDispatchQueue = rankDispatcherQueueForTriage(visibleDispatchQueue);
  const dispatchSignals: readonly {
    id: DispatcherQueueFilter;
    label: string;
    detail: string;
    count: number;
    urgent: boolean;
  }[] = [
    {
      id: "overdue" as const,
      label: "SERVICE WINDOW BREACH",
      detail: "Review active legs whose service windows have elapsed.",
      count: dispatchSummary.overdue,
      urgent: true,
    },
    {
      id: "priority" as const,
      label: "TRUST-CRITICAL MISSIONS",
      detail: "Review safety holds, customs holds and disputed missions.",
      count: dispatchSummary.priority,
      urgent: true,
    },
    {
      id: "unassigned" as const,
      label: "ASSIGNMENT REQUIRED",
      detail: "Active legs do not yet have a Runner assigned.",
      count: dispatchSummary.unassigned,
      urgent: false,
    },
    {
      id: "location_gap" as const,
      label: "LOCATION VISIBILITY GAP",
      detail: "Assigned active legs have no fresh consented location fix.",
      count: dispatchSummary.locationGaps,
      urgent: false,
    },
    {
      id: "offer_pending" as const,
      label: "OFFER AWAITING RESPONSE",
      detail: "Review active offers and their expiry windows.",
      count: dispatchSummary.offersPending,
      urgent: false,
    },
  ].filter(signal => signal.count > 0);

  const dispatchFilters: readonly { id: DispatcherQueueFilter; label: string; count: number }[] = [
    { id: "all", label: "ALL", count: dispatchSummary.activeLegs },
    { id: "priority", label: "PRIORITY", count: dispatchSummary.priority },
    { id: "unassigned", label: "UNASSIGNED", count: dispatchSummary.unassigned },
    { id: "offer_pending", label: "OFFER PENDING", count: dispatchSummary.offersPending },
    { id: "location_gap", label: "LOCATION GAP", count: dispatchSummary.locationGaps },
    { id: "overdue", label: "OVERDUE", count: dispatchSummary.overdue },
  ];

  const title = workspace === "runner"
    ? "YOUR OFFER INBOX"
    : workspace === "dispatch" ? "LIVE DISPATCH QUEUE" : "TRUST & INCIDENTS";

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
        <View style={s.topbar}>
          <RunnerMotionPressable accessibilityRole="button" onPress={() => router.replace("/")} style={s.wordmark}>
            <View style={s.mark}><View style={s.markCut} /></View>
            <Text style={s.logo}>RUNNER<Text style={s.orange}>.</Text></Text>
          </RunnerMotionPressable>
          <View style={s.sessionPill}>
            <RunnerLiveSignal active={sessionReady} />
            <Text style={s.sessionText}>{sessionReady ? "SESSION CONNECTED" : "AUTH NOT CONFIGURED"}</Text>
          </View>
          <RunnerMotionPressable accessibilityRole="button" onPress={() => {
            void disconnectRunnerIdentity().catch(cause => setError(errorLabel(cause))).finally(() => router.replace("/auth"));
          }} style={s.signOutButton}>
            <Text style={s.signOutText}>SIGN OUT</Text>
          </RunnerMotionPressable>
        </View>

        <View style={s.heading}>
          <Text style={s.eyebrow}>NETWORK OPERATIONS / FIELD CONSOLE</Text>
          <Text style={s.title}>MOVE WITH INTENT.</Text>
          <Text style={s.subtitle}>
            Operational views are backed by authenticated API requests. Your account permissions determine which queues you can access.
          </Text>
        </View>

        <View style={s.tabs} accessibilityRole="tablist">
          <Tab label="RUNNER" active={workspace === "runner"} onPress={() => setWorkspace("runner")} />
          <Tab label="DISPATCH" active={workspace === "dispatch"} onPress={() => setWorkspace("dispatch")} />
          <Tab label="TRUST" active={workspace === "trust"} onPress={() => setWorkspace("trust")} />
        </View>

        <View style={s.sectionHead}>
          <View>
            <Text style={s.sectionTitle}>{title}</Text>
            <Text style={s.sectionSub}>SERVER-AUTHORITATIVE · NO DEMO RECORDS</Text>
          </View>
          <RunnerMotionPressable accessibilityRole="button" onPress={() => void refresh()} style={s.refresh}>
            <Text style={s.refreshText}>↻ REFRESH</Text>
          </RunnerMotionPressable>
          {workspace === "trust" ? (
            <RunnerMotionPressable accessibilityRole="button" onPress={() => router.push("/outbox")} style={s.refresh}>
              <Text style={s.refreshText}>OUTBOX CONTROL ↗</Text>
            </RunnerMotionPressable>
          ) : null}
        </View>

        {!sessionReady ? (
          <View style={s.notice}>
            <Text style={s.noticeTitle}>AUTHENTICATED SESSION REQUIRED</Text>
            <Text style={s.body}>
              No identity-provider session has been connected to this screen. Once the app&apos;s approved sign-in provider is configured, its authenticated API session can be registered with the operations runtime. No sample missions are shown as if they were live.
            </Text>
            <Text style={s.noticeFoot}>SECURITY: USER IDENTITY AND ROLE ARE VERIFIED BY THE SERVER.</Text>
          </View>
        ) : loadState === "loading" ? (
          <View style={s.empty}><Text style={s.emptyTitle}>CONNECTING TO THE NETWORK</Text><Text style={s.body}>Retrieving the latest authorized operational records…</Text></View>
        ) : loadState === "error" ? (
          <View style={s.errorBox}>
            <Text style={s.errorTitle}>REQUEST NOT COMPLETED</Text>
            <Text style={s.body}>{error ?? "An unexpected error occurred."}</Text>
            <Text style={s.noticeFoot}>Access is controlled by your authenticated server-side role.</Text>
          </View>
        ) : workspace === "runner" ? (
          <>
          <View style={s.controlPanel}>
            <Text style={s.controlTitle}>AVAILABILITY</Text>
            <Text style={s.body}>Set an eight-hour availability window. The server records the window against your authenticated Runner account.</Text>
            <View style={s.actions}>
              <RunnerMotionPressable accessibilityRole="button" disabled={availabilityBusy} onPress={() => void setAvailabilityForNextEightHours("available")} style={s.primaryButton}>
                <Text style={s.primaryText}>{availabilityBusy ? "SAVING…" : "AVAILABLE · 8 HOURS"}</Text>
              </RunnerMotionPressable>
              <RunnerMotionPressable accessibilityRole="button" disabled={availabilityBusy} onPress={() => void setAvailabilityForNextEightHours("unavailable")} style={s.secondaryButton}>
                <Text style={s.secondaryText}>UNAVAILABLE · 8 HOURS</Text>
              </RunnerMotionPressable>
            </View>
            {availability.length ? availability.map(window => (
              <View key={window.id} style={s.availabilityRow}>
                <Text style={[s.status, window.status === "available" ? s.consent : s.statusAlert]}>{window.status.toUpperCase()}</Text>
                <Text style={s.smallMeta}>{timeLabel(window.availableFrom)} — {timeLabel(window.availableUntil)}</Text>
              </View>
            )) : <Text style={s.smallMeta}>NO UPCOMING AVAILABILITY WINDOWS</Text>}
            <View style={s.consentRow}>
              <View style={s.consentCopy}>
                <Text style={s.controlTitle}>ACTIVE-MISSION LOCATION SHARING</Text>
                <Text style={s.body}>Allow fresh location updates only for active missions. You can withdraw this consent at any time.</Text>
              </View>
              <Switch
                accessibilityLabel="Active mission location sharing"
                value={locationSharing ?? false}
                disabled={locationBusy || locationSharing === null}
                onValueChange={updateLocationSharing}
                trackColor={{ false: C.border, true: C.orange }}
                thumbColor={C.text}
              />
            </View>
            <Text style={s.smallMeta}>FOREGROUND GPS · ENCRYPTED ON-DEVICE QUEUE · SERVER-CHECKED ACTIVE-MISSION CONSENT</Text>
            {!getRunnerLocationRuntime() ? <Text style={s.smallMeta}>NATIVE LOCATION RUNTIME NOT CONNECTED · SHARING REMAINS OFF</Text> : null}
          </View>
          {offers.length ? offers.map((offer, index) => (
            <RunnerReveal key={offer.offerId} delayMs={index * 45}>
            <View style={s.card}>
              <View style={s.cardTop}>
                <Text style={s.cardEyebrow}>MISSION OFFER · LEG {offer.legNumber}</Text>
                <Text style={s.status}>{offer.status.toUpperCase()}</Text>
              </View>
              <Text style={s.cardTitle}>{offer.missionCategory.replaceAll("_", " ").toUpperCase()}</Text>
              <View style={s.route}>
                <View style={s.routeRail}><View style={s.routeDot} /><View style={s.routeStem} /><View style={[s.routeDot, s.routeDotEnd]} /></View>
                <View style={s.routeLabels}>
                  <Text style={s.place}>{placeLabel(offer.pickup)}</Text>
                  <Text style={s.place}>{placeLabel(offer.destination)}</Text>
                </View>
              </View>
              <View style={s.metaRow}>
                <Text style={s.meta}>OFFER EXPIRES {timeLabel(offer.expiresAt)}</Text>
                <Text style={s.meta}>MISSION {offer.missionId.slice(0, 8).toUpperCase()}</Text>
              </View>
              <View style={s.actions}>
                <RunnerMotionPressable accessibilityRole="button" disabled={pendingOfferId === offer.offerId} onPress={() => void respond(offer, "decline")} style={s.secondaryButton}>
                  <Text style={s.secondaryText}>DECLINE</Text>
                </RunnerMotionPressable>
                <RunnerMotionPressable accessibilityRole="button" disabled={pendingOfferId === offer.offerId} onPress={() => void respond(offer, "accept")} style={s.primaryButton}>
                  <Text style={s.primaryText}>{pendingOfferId === offer.offerId ? "SENDING…" : "ACCEPT OFFER ↗"}</Text>
                </RunnerMotionPressable>
              </View>
            </View>
            </RunnerReveal>
          )) : <Empty title="NO ACTIVE OFFERS" body="When a mission is offered to your verified Runner account, it will appear here with its route and expiry." />}
          </>
        ) : workspace === "dispatch" ? (
          <>
            <View style={s.dispatchSummary}>
              <View style={s.dispatchMetric}><Text style={s.dispatchMetricValue}>{dispatchSummary.activeLegs}</Text><Text style={s.dispatchMetricLabel}>ACTIVE LEGS</Text></View>
              <View style={s.dispatchMetric}><Text style={[s.dispatchMetricValue, dispatchSummary.priority > 0 && s.metricAlert]}>{dispatchSummary.priority}</Text><Text style={s.dispatchMetricLabel}>PRIORITY</Text></View>
              <View style={s.dispatchMetric}><Text style={s.dispatchMetricValue}>{dispatchSummary.unassigned}</Text><Text style={s.dispatchMetricLabel}>UNASSIGNED</Text></View>
              <View style={s.dispatchMetric}><Text style={[s.dispatchMetricValue, dispatchSummary.overdue > 0 && s.metricAlert]}>{dispatchSummary.overdue}</Text><Text style={s.dispatchMetricLabel}>OVERDUE</Text></View>
            </View>
            <Text style={s.dispatchAge}>OLDEST ACTIVE MISSION · {formatAge(dispatchSummary.oldestMissionAgeSeconds)}</Text>
            {dispatchCapacity ? (
              <View style={s.networkPulsePanel}>
                <View style={s.intelligenceHead}>
                  <View>
                    <Text style={s.intelligenceEyebrow}>NETWORK CAPACITY / DECLARED AVAILABILITY</Text>
                    <Text style={s.controlTitle}>AVAILABLE RUNNER CAPACITY</Text>
                  </View>
                  <Text style={s.intelligenceCount}>AS OF {timeLabel(dispatchCapacity.asOf)}</Text>
                </View>
                <View style={s.capacityGrid}>
                  <View style={s.capacityCell}>
                    <Text style={s.capacityValue}>{dispatchCapacity.availableVerifiedRunners}</Text>
                    <Text style={s.dispatchMetricLabel}>AVAILABLE VERIFIED RUNNERS</Text>
                  </View>
                  <View style={s.capacityCell}>
                    <Text style={s.capacityValue}>{dispatchCapacity.uncommittedCapacitySlots}</Text>
                    <Text style={s.dispatchMetricLabel}>DECLARED OPEN SLOTS</Text>
                  </View>
                  <View style={s.capacityCell}>
                    <Text style={s.capacityValue}>{dispatchCapacity.occupiedActiveLegs}</Text>
                    <Text style={s.dispatchMetricLabel}>ACTIVE ASSIGNMENTS</Text>
                  </View>
                  <View style={s.capacityCell}>
                    <Text style={s.capacityValue}>{dispatchCapacity.runnersAtDeclaredCapacity}</Text>
                    <Text style={s.dispatchMetricLabel}>AT DECLARED CAPACITY</Text>
                  </View>
                </View>
                <Text style={s.intelligenceFoot}>LIVE AVAILABILITY WINDOWS · VERIFIED AND QUALIFIED PROFILES · DECLARED SLOTS ONLY · NOT ROUTE-ELIGIBLE SUPPLY</Text>
              </View>
            ) : null}
            <View style={s.networkPulsePanel}>
              <View style={s.intelligenceHead}>
                <View>
                  <Text style={s.intelligenceEyebrow}>NETWORK PULSE / AUTHORIZED QUEUE SNAPSHOT</Text>
                  <Text style={s.controlTitle}>EXECUTION COVERAGE</Text>
                </View>
                <Text style={s.intelligenceCount}>{networkPulse.activeLegs} ACTIVE LEGS</Text>
              </View>
              <View style={s.coverageMetric}>
                <View style={s.coverageLabels}>
                  <Text style={s.coverageTitle}>ASSIGNMENT COVERAGE</Text>
                  <Text style={s.coverageValue}>{networkPulse.assignmentCoveragePercent === null ? "—" : `${networkPulse.assignmentCoveragePercent}%`}</Text>
                </View>
                <View style={s.coverageTrack}>
                  <View style={[s.coverageFill, { width: `${networkPulse.assignmentCoveragePercent ?? 0}%` }]} />
                </View>
                <Text style={s.coverageDetail}>{networkPulse.assignedLegs} assigned · {networkPulse.unassignedLegs} awaiting assignment</Text>
              </View>
              <View style={s.coverageMetric}>
                <View style={s.coverageLabels}>
                  <Text style={s.coverageTitle}>FRESH LOCATION VISIBILITY</Text>
                  <Text style={s.coverageValue}>{networkPulse.locationFreshnessPercent === null ? "—" : `${networkPulse.locationFreshnessPercent}%`}</Text>
                </View>
                <View style={s.coverageTrack}>
                  <View style={[s.coverageFill, s.coverageFillLocation, { width: `${networkPulse.locationFreshnessPercent ?? 0}%` }]} />
                </View>
                <Text style={s.coverageDetail}>{networkPulse.freshLocationLegs} fresh · {networkPulse.locationVisibilityGaps} visibility gaps · {networkPulse.pendingOffers} pending offers</Text>
              </View>
              <Text style={s.intelligenceFoot}>OBSERVED QUEUE COVERAGE ONLY · NOT TOTAL RUNNER SUPPLY, CAPACITY OR PREDICTIVE DEMAND</Text>
            </View>
            <View style={s.intelligencePanel}>
              <View style={s.intelligenceHead}>
                <View>
                  <Text style={s.intelligenceEyebrow}>RUNNER INTELLIGENCE / LIVE QUEUE</Text>
                  <Text style={s.controlTitle}>OPERATIONAL SIGNALS</Text>
                </View>
                <Text style={s.intelligenceCount}>{dispatchSignals.length} ACTIVE</Text>
              </View>
              {dispatchSignals.length ? dispatchSignals.map(signal => (
                <RunnerMotionPressable
                  key={signal.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Show ${signal.count} ${signal.label.toLowerCase()} records`}
                  onPress={() => setDispatchFilter(signal.id)}
                  style={s.intelligenceSignal}
                >
                  <View style={[s.signalMarker, signal.urgent && s.signalMarkerUrgent]} />
                  <View style={s.signalCopy}>
                    <Text style={[s.signalTitle, signal.urgent && s.signalTitleUrgent]}>{signal.label}</Text>
                    <Text style={s.signalDetail}>{signal.detail}</Text>
                  </View>
                  <Text style={[s.signalValue, signal.urgent && s.signalValueUrgent]}>{signal.count}</Text>
                  <Text style={s.signalArrow}>↗</Text>
                </RunnerMotionPressable>
              )) : (
                <View style={s.intelligenceClear}>
                  <RunnerLiveSignal active={sessionReady} />
                  <Text style={s.signalClearText}>NO QUEUE EXCEPTIONS DETECTED IN THIS SNAPSHOT</Text>
                </View>
              )}
              <Text style={s.intelligenceFoot}>RULE-BASED SIGNALS · DERIVED FROM THE AUTHORIZED SERVER QUEUE · NOT PREDICTIONS</Text>
            </View>
            <View style={s.filterRow} accessibilityRole="tablist">
              {dispatchFilters.map(filter => (
                <RunnerMotionPressable key={filter.id} accessibilityRole="tab" accessibilityState={{ selected: dispatchFilter === filter.id }} onPress={() => setDispatchFilter(filter.id)} style={[s.filterButton, dispatchFilter === filter.id && s.filterButtonActive]}>
                  <Text style={[s.filterText, dispatchFilter === filter.id && s.filterTextActive]}>{filter.label} · {filter.count}</Text>
                </RunnerMotionPressable>
              ))}
            </View>
            {rankedDispatchQueue.length ? rankedDispatchQueue.map((item, index) => {
              const triage = assessDispatcherTriage(item);
              const overdue = Boolean(item.serviceWindowEnd) && Date.parse(item.serviceWindowEnd!) < Date.now() && !["delivered", "cancelled", "failed"].includes(item.legStatus);
              const locationLabel = formatDispatcherLocation(item);
              const locationMapUrl = dispatcherOpenStreetMapUrl(item);
              return (
                <RunnerReveal key={item.legId} delayMs={index * 35}>
                <RunnerMotionPressable accessibilityRole="button" accessibilityLabel={`Open mission ${item.missionId}`} onPress={() => router.push({ pathname: "/mission/[missionId]", params: { missionId: item.missionId } })} style={[s.card, overdue && s.overdueCard, ["safety_hold", "customs_hold", "disputed"].includes(item.missionStatus) && s.priorityCard]}>
                  <View style={s.cardTop}>
                    <Text style={s.cardEyebrow}>MISSION · LEG {item.legNumber}</Text>
                    <Text style={[s.status, (overdue || ["safety_hold", "customs_hold", "disputed"].includes(item.missionStatus)) && s.statusAlert]}>{overdue ? "SERVICE WINDOW MISSED" : item.missionStatus.replaceAll("_", " ").toUpperCase()}</Text>
                  </View>
                  <View style={s.triageRow}>
                    <Text style={[s.triageBadge, triage.level === "critical" && s.triageCritical, triage.level === "urgent" && s.triageUrgent, triage.level === "attention" && s.triageAttention, triage.level === "watch" && s.triageWatch]}>{triage.label}</Text>
                    {triage.reasons.length ? <Text style={s.triageReasons}>{triage.reasons.map(reason => reason.replaceAll("_", " ").toUpperCase()).join(" · ")}</Text> : null}
                  </View>
                  <Text style={s.cardTitle}>{item.category.replaceAll("_", " ").toUpperCase()}</Text>
                  <View style={s.route}>
                    <View style={s.routeRail}><View style={s.routeDot} /><View style={s.routeStem} /><View style={[s.routeDot, s.routeDotEnd]} /></View>
                    <View style={s.routeLabels}>
                      <Text style={s.place}>{placeLabel(item.pickup)}</Text>
                      <Text style={s.place}>{placeLabel(item.destination)}</Text>
                    </View>
                  </View>
                  <View style={s.metaRow}>
                    <Text style={s.meta}>LEG {item.legStatus.replaceAll("_", " ").toUpperCase()}</Text>
                    <Text style={s.meta}>{item.assignedRunnerId ? "RUNNER ASSIGNED" : "UNASSIGNED"}</Text>
                  </View>
                  <Text style={s.smallMeta}>SERVICE WINDOW · {timeLabel(item.serviceWindowStart)} — {timeLabel(item.serviceWindowEnd)}</Text>
                  <Text style={s.smallMeta}>{item.activeOfferStatus ? `OFFER ${item.activeOfferStatus.toUpperCase()} · ${timeLabel(item.offerExpiresAt)}` : "NO ACTIVE OFFER"}</Text>
                  {locationLabel ? <Text style={s.consent}>● {locationLabel}</Text> : <Text style={s.smallMeta}>{!item.assignedRunnerId ? "LOCATION PENDING RUNNER ASSIGNMENT" : item.runnerLocationStatus === "stale" ? `LOCATION STALE · LAST FIX EXPIRED ${timeLabel(item.runnerLocationExpiresAt)}` : item.runnerLocationStatus === "not_shared" ? "LOCATION SHARING DISABLED BY RUNNER" : "NO LOCATION FIX AVAILABLE"}</Text>}
                  {locationMapUrl ? <Text accessibilityRole="link" accessibilityLabel="Open fresh consented runner location in OpenStreetMap" onPress={() => { void Linking.openURL(locationMapUrl).catch(() => setError("MAP_LINK_UNAVAILABLE")); }} style={s.mapLink}>OPEN IN OPENSTREETMAP ↗</Text> : null}
                </RunnerMotionPressable>
                </RunnerReveal>
              );
            }) : <Empty title={dispatchQueue.length ? "NO MATCHING LEGS" : "DISPATCH QUEUE CLEAR"} body={dispatchQueue.length ? "No active legs match this exception filter. Select ALL to review the complete queue." : "No active mission legs are currently visible to this dispatcher account."} />}
          </>
        ) : (
          incidents.length ? incidents.map((incident, index) => (
            <RunnerReveal key={incident.incidentId} delayMs={index * 35}>
            <IncidentCard
              key={incident.incidentId}
              incident={incident}
              busy={pendingIncidentId === incident.incidentId}
              onTransition={transitionIncident}
              onLoadTimeline={loadIncidentTimeline}
              safetyHoldBusy={pendingSafetyMissionId === incident.missionId}
              onPlaceSafetyHold={placeSafetyHold}
              safetyReleaseBusy={pendingSafetyMissionId === incident.missionId}
              onReleaseSafetyHold={releaseSafetyHold}
            />
            </RunnerReveal>
          )) : <Empty title="NO OPEN INCIDENTS OR SAFETY HOLDS" body="No active incidents or held missions currently require Trust review or recovery." />
        )}

        {error && loadState !== "error" ? <Text accessibilityRole="alert" style={s.inlineError}>{error}</Text> : null}

        <View style={s.footer}>
          <Text style={s.footerBrand}>RUNNER® / OPERATIONS</Text>
          <Text style={s.footerCopy}>VERIFIED CUSTODY. ACCOUNTABLE MOVEMENT.</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function IncidentCard(props: {
  incident: IncidentQueueItem;
  busy: boolean;
  onLoadTimeline: (incidentId: string) => Promise<readonly IncidentTimelineEntry[]>;
  safetyHoldBusy: boolean;
  onPlaceSafetyHold: (missionId: string, reason: string) => Promise<boolean>;
  safetyReleaseBusy: boolean;
  onReleaseSafetyHold: (missionId: string, justification: string) => Promise<boolean>;
  onTransition: (
    incident: IncidentQueueItem,
    nextStatus: IncidentStatus,
    resolutionCode?: string,
    resolutionNote?: string,
  ) => void;
}) {
  const [resolutionCode, setResolutionCode] = useState("");
  const [resolutionNote, setResolutionNote] = useState("");
  const [timeline, setTimeline] = useState<readonly IncidentTimelineEntry[] | null>(null);
  const [timelineBusy, setTimelineBusy] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [safetyHoldReason, setSafetyHoldReason] = useState("");
  const [safetyHoldPlaced, setSafetyHoldPlaced] = useState(false);
  const [safetyReleaseJustification, setSafetyReleaseJustification] = useState("");
  const [safetyHoldReleased, setSafetyHoldReleased] = useState(false);
  const incident = props.incident;
  const canResolve = incident.status === "investigating";
  const terminalReady = resolutionCode.trim().length >= 2 && resolutionNote.trim().length >= 3;
  const toggleTimeline = async () => {
    if (timeline !== null) { setTimeline(null); setTimelineError(null); return; }
    setTimelineBusy(true);
    setTimelineError(null);
    try { setTimeline(await props.onLoadTimeline(incident.incidentId)); }
    catch { setTimelineError("AUDIT HISTORY COULD NOT BE LOADED"); }
    finally { setTimelineBusy(false); }
  };
  return (
    <View style={s.card}>
      <View style={s.cardTop}>
        <Text style={s.cardEyebrow}>{incident.category.replaceAll("_", " ").toUpperCase()}</Text>
        <Text style={[s.status, incident.severity === "critical" || incident.severity === "high" ? s.statusAlert : null]}>{incident.severity.toUpperCase()}</Text>
      </View>
      <Text style={s.cardTitle}>{incident.title}</Text>
      <Text style={s.body}>{incident.description}</Text>
      <View style={s.metaRow}>
        <Text style={s.meta}>{incident.status.toUpperCase()} · V{incident.version}</Text>
        <Text style={s.meta}>MISSION {incident.missionId.slice(0, 8).toUpperCase()}</Text>
      </View>
      <Text style={s.smallMeta}>UPDATED {timeLabel(incident.updatedAt)} · {incident.evidenceRefs.length} EVIDENCE REFERENCES</Text>
      <View style={s.actions}>
        <RunnerMotionPressable accessibilityRole="button" accessibilityState={{ expanded: timeline !== null }} disabled={timelineBusy} onPress={() => void toggleTimeline()} style={s.secondaryButton}>
          <Text style={s.secondaryText}>{timelineBusy ? "LOADING HISTORY…" : timeline === null ? "VIEW AUDIT HISTORY" : "HIDE AUDIT HISTORY"}</Text>
        </RunnerMotionPressable>
      </View>
      {timelineError ? <Text accessibilityRole="alert" style={s.inlineError}>{timelineError}</Text> : null}
      {timeline !== null ? (
        <View style={s.resolutionPanel}>
          <Text style={s.controlTitle}>APPEND-ONLY INCIDENT HISTORY</Text>
          {timeline.length ? timeline.map(event => (
            <View key={`${event.sequence}`} style={s.timelineEvent}>
              <Text style={s.meta}>#{event.sequence} · {event.eventType.replaceAll(".", " ").toUpperCase()}</Text>
              <Text style={s.smallMeta}>{event.actorRole.replaceAll("_", " ").toUpperCase()} · {event.actorId.slice(0, 8).toUpperCase()} · {timeLabel(event.occurredAt)}</Text>
              {Object.keys(event.payload).length ? <Text style={s.body}>{JSON.stringify(event.payload)}</Text> : null}
            </View>
          )) : <Text style={s.smallMeta}>NO AUDIT EVENTS RECORDED</Text>}
        </View>
      ) : null}
      {incident.missionStatus !== "safety_hold" && !safetyHoldPlaced ? (
        <View style={s.resolutionPanel}>
          <Text style={s.controlTitle}>MISSION-LEVEL SAFETY CONTROL</Text>
          <Text style={s.body}>Pause this mission immediately while the safety concern is reviewed. This action is audited and cannot be automatically reversed when the incident is resolved.</Text>
          <TextInput
            accessibilityLabel="Mission safety hold reason"
            value={safetyHoldReason}
            onChangeText={setSafetyHoldReason}
            placeholder="Document why this mission must be paused"
            placeholderTextColor={C.muted}
            maxLength={500}
            multiline
            textAlignVertical="top"
            style={[s.resolutionInput, s.resolutionNote]}
          />
          <View style={s.actions}>
            <RunnerMotionPressable accessibilityRole="button" disabled={props.safetyHoldBusy || safetyHoldReason.trim().length < 3} onPress={() => void props.onPlaceSafetyHold(incident.missionId, safetyHoldReason).then(placed => { if (placed) setSafetyHoldPlaced(true); })} style={[s.secondaryButton, (props.safetyHoldBusy || safetyHoldReason.trim().length < 3) && s.disabledButton]}>
              <Text style={s.secondaryText}>{props.safetyHoldBusy ? "PLACING HOLD…" : "PLACE MISSION SAFETY HOLD"}</Text>
            </RunnerMotionPressable>
          </View>
        </View>
      ) : <Text style={s.statusAlert}>MISSION SAFETY HOLD ACTIVE · INCIDENT RESOLUTION DOES NOT RELEASE IT</Text>}
      {incident.missionStatus === "safety_hold" ? (
        !safetyHoldReleased ? (
          <View style={s.resolutionPanel}>
            <Text style={s.controlTitle}>SAFETY-HOLD RECOVERY</Text>
            <Text style={s.body}>A Trust Operator must verify that the hazard is mitigated before restoring the mission. Release checks the latest mission version and restores its pre-hold status; resolving this incident never releases the hold.</Text>
            <TextInput
              accessibilityLabel="Mission safety-hold release justification"
              value={safetyReleaseJustification}
              onChangeText={setSafetyReleaseJustification}
              placeholder="Document the independent safety review and why movement can resume"
              placeholderTextColor={C.muted}
              maxLength={1000}
              multiline
              textAlignVertical="top"
              style={[s.resolutionInput, s.resolutionNote]}
            />
            <View style={s.actions}>
              <RunnerMotionPressable accessibilityRole="button" disabled={props.safetyReleaseBusy || safetyReleaseJustification.trim().length < 10} onPress={() => void props.onReleaseSafetyHold(incident.missionId, safetyReleaseJustification).then(released => { if (released) setSafetyHoldReleased(true); })} style={[s.primaryButton, (props.safetyReleaseBusy || safetyReleaseJustification.trim().length < 10) && s.disabledButton]}>
                <Text style={s.primaryText}>{props.safetyReleaseBusy ? "VERIFYING & RELEASING…" : "AUTHORIZE SAFETY-HOLD RELEASE"}</Text>
              </RunnerMotionPressable>
            </View>
          </View>
        ) : <Text style={s.consent}>MISSION SAFETY HOLD RELEASED · RECOVERY EVENT AUDITED</Text>
      ) : null}
      {props.busy ? <Text style={s.smallMeta}>UPDATING INCIDENT STATE…</Text> : null}
      {!props.busy && incident.status === "open" ? (
        <View style={s.actions}>
          <RunnerMotionPressable accessibilityRole="button" onPress={() => props.onTransition(incident, "triaged")} style={s.primaryButton}>
            <Text style={s.primaryText}>MARK TRIAGED</Text>
          </RunnerMotionPressable>
        </View>
      ) : null}
      {!props.busy && incident.status === "triaged" ? (
        <View style={s.actions}>
          <RunnerMotionPressable accessibilityRole="button" onPress={() => props.onTransition(incident, "investigating")} style={s.primaryButton}>
            <Text style={s.primaryText}>START INVESTIGATION</Text>
          </RunnerMotionPressable>
        </View>
      ) : null}
      {!props.busy && canResolve ? (
        <View style={s.resolutionPanel}>
          <Text style={s.controlTitle}>RESOLUTION RECORD</Text>
          <TextInput
            accessibilityLabel="Incident resolution code"
            value={resolutionCode}
            onChangeText={setResolutionCode}
            placeholder="Resolution code"
            placeholderTextColor={C.muted}
            maxLength={80}
            style={s.resolutionInput}
          />
          <TextInput
            accessibilityLabel="Incident resolution note"
            value={resolutionNote}
            onChangeText={setResolutionNote}
            placeholder="Document the outcome and evidence reviewed"
            placeholderTextColor={C.muted}
            maxLength={1000}
            multiline
            textAlignVertical="top"
            style={[s.resolutionInput, s.resolutionNote]}
          />
          <View style={s.actions}>
            <RunnerMotionPressable accessibilityRole="button" disabled={!terminalReady} onPress={() => props.onTransition(incident, "dismissed", resolutionCode, resolutionNote)} style={[s.secondaryButton, !terminalReady && s.disabledButton]}>
              <Text style={s.secondaryText}>DISMISS</Text>
            </RunnerMotionPressable>
            <RunnerMotionPressable accessibilityRole="button" disabled={!terminalReady} onPress={() => props.onTransition(incident, "resolved", resolutionCode, resolutionNote)} style={[s.primaryButton, !terminalReady && s.disabledButton]}>
              <Text style={s.primaryText}>RESOLVE INCIDENT</Text>
            </RunnerMotionPressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Tab(props: { label: string; active: boolean; onPress: () => void }) {
  return (
    <RunnerMotionPressable accessibilityRole="tab" accessibilityState={{ selected: props.active }} onPress={props.onPress} style={[s.tab, props.active && s.tabActive]}>
      <Text style={[s.tabText, props.active && s.tabTextActive]}>{props.label}</Text>
    </RunnerMotionPressable>
  );
}

function formatAge(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

function Empty(props: { title: string; body: string }) {
  return <View style={s.empty}><Text style={s.emptyTitle}>{props.title}</Text><Text style={s.body}>{props.body}</Text></View>;
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  page: { paddingHorizontal: 22, paddingBottom: 44, maxWidth: 1000, width: "100%", alignSelf: "center" },
  topbar: { minHeight: 76, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: C.border },
  wordmark: { flexDirection: "row", alignItems: "center", gap: 11 },
  mark: { width: 24, height: 24, borderWidth: 2, borderColor: C.orange, transform: [{ rotate: "45deg" }], alignItems: "center", justifyContent: "center" },
  markCut: { width: 7, height: 7, backgroundColor: C.orange },
  logo: { color: C.text, fontSize: 19, fontWeight: "900", letterSpacing: 3 },
  orange: { color: C.orange },
  signOutButton: { borderWidth: 1, borderColor: C.border, paddingHorizontal: 10, paddingVertical: 8 },
  signOutText: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 0.8 },
  sessionPill: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: C.border },
  dot: { width: 6, height: 6, borderRadius: 4 },
  dotLive: { backgroundColor: C.green },
  dotOff: { backgroundColor: C.orange },
  sessionText: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  heading: { paddingTop: 38, paddingBottom: 30, gap: 11 },
  eyebrow: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 2 },
  title: { color: C.text, fontSize: 38, lineHeight: 42, fontWeight: "900", letterSpacing: -1.5 },
  subtitle: { color: C.muted, fontSize: 13, lineHeight: 21, maxWidth: 640 },
  tabs: { flexDirection: "row", gap: 8, borderBottomWidth: 1, borderBottomColor: C.border, paddingBottom: 13 },
  tab: { paddingHorizontal: 13, paddingVertical: 11, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  tabActive: { borderColor: C.orange, backgroundColor: C.orangeSoft },
  tabText: { color: C.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  tabTextActive: { color: C.orange },
  sectionHead: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 12, paddingTop: 24, paddingBottom: 15 },
  sectionTitle: { color: C.text, fontSize: 17, fontWeight: "900", letterSpacing: 0.2 },
  sectionSub: { color: C.muted, fontSize: 8, fontWeight: "800", letterSpacing: 1, marginTop: 6 },
  refresh: { borderWidth: 1, borderColor: C.border, paddingHorizontal: 12, paddingVertical: 10 },
  refreshText: { color: C.text, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  notice: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.orange, padding: 20, gap: 12 },
  noticeTitle: { color: C.orange, fontSize: 12, fontWeight: "900", letterSpacing: 1 },
  noticeFoot: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 0.9, lineHeight: 14 },
  body: { color: C.muted, fontSize: 12, lineHeight: 20 },
  empty: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 22, gap: 9 },
  emptyTitle: { color: C.text, fontSize: 13, fontWeight: "900", letterSpacing: 1 },
  errorBox: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.red, padding: 20, gap: 10 },
  errorTitle: { color: C.red, fontSize: 12, fontWeight: "900", letterSpacing: 1 },
  controlPanel: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 18, marginBottom: 14, gap: 13 },
  controlTitle: { color: C.text, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  availabilityRow: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.border },
  consentRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: C.border },
  consentCopy: { flex: 1, gap: 6 },
  dispatchSummary: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 4 },
  dispatchMetric: { flexGrow: 1, minWidth: 120, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 13, gap: 4 },
  dispatchMetricValue: { color: C.text, fontSize: 22, fontWeight: "900" },
  dispatchMetricLabel: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  metricAlert: { color: C.red },
  dispatchAge: { color: C.muted, fontSize: 8, fontWeight: "800", letterSpacing: 1, marginBottom: 4 },
  intelligencePanel: { backgroundColor: C.raised, borderWidth: 1, borderColor: C.border, padding: 15, marginBottom: 14, gap: 12 },
  networkPulsePanel: { backgroundColor: C.raised, borderWidth: 1, borderColor: C.border, padding: 15, marginBottom: 14, gap: 14 },
  capacityGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  capacityCell: { minWidth: "46%", flexGrow: 1, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 10, gap: 5 },
  capacityValue: { color: C.orange, fontSize: 22, fontWeight: "900" },
  coverageMetric: { gap: 6 },
  coverageLabels: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  coverageTitle: { color: C.text, fontSize: 8, fontWeight: "900", letterSpacing: 0.8 },
  coverageValue: { color: C.orange, fontSize: 15, fontWeight: "900" },
  coverageTrack: { height: 5, backgroundColor: C.border, overflow: "hidden" },
  coverageFill: { height: 5, backgroundColor: C.orange },
  coverageFillLocation: { backgroundColor: C.green },
  coverageDetail: { color: C.muted, fontSize: 8, lineHeight: 12 },
  intelligenceHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  intelligenceEyebrow: { color: C.orange, fontSize: 7, fontWeight: "900", letterSpacing: 1.2, marginBottom: 6 },
  intelligenceCount: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 0.8 },
  intelligenceSignal: { flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 11, paddingBottom: 2 },
  signalMarker: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.orange },
  signalMarkerUrgent: { backgroundColor: C.red },
  signalCopy: { flex: 1, gap: 4 },
  signalTitle: { color: C.text, fontSize: 8, fontWeight: "900", letterSpacing: 0.8 },
  signalTitleUrgent: { color: C.red },
  signalDetail: { color: C.muted, fontSize: 9, lineHeight: 14 },
  signalValue: { color: C.orange, fontSize: 17, fontWeight: "900", minWidth: 22, textAlign: "right" },
  signalValueUrgent: { color: C.red },
  signalArrow: { color: C.muted, fontSize: 13 },
  intelligenceClear: { flexDirection: "row", alignItems: "center", gap: 9, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 12 },
  signalClearText: { color: C.green, fontSize: 8, fontWeight: "900", letterSpacing: 0.7 },
  intelligenceFoot: { color: C.muted, fontSize: 7, lineHeight: 12, letterSpacing: 0.6 },
  filterRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 6 },
  filterButton: { borderWidth: 1, borderColor: C.border, paddingHorizontal: 10, paddingVertical: 9, backgroundColor: C.surface },
  filterButtonActive: { borderColor: C.orange, backgroundColor: C.orangeSoft },
  filterText: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 0.5 },
  filterTextActive: { color: C.orange },
  priorityCard: { borderColor: C.red },
  overdueCard: { borderLeftWidth: 3, borderLeftColor: C.red },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 18, marginBottom: 12, gap: 14 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  cardEyebrow: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 1.3 },
  status: { color: C.green, fontSize: 8, fontWeight: "900", letterSpacing: 0.8 },
  statusAlert: { color: C.red },
  triageRow: { gap: 5, marginTop: 2 },
  triageBadge: { alignSelf: "flex-start", color: C.green, borderWidth: 1, borderColor: C.border, paddingHorizontal: 7, paddingVertical: 4, fontSize: 7, fontWeight: "900", letterSpacing: 0.9 },
  triageCritical: { color: C.red, borderColor: C.red },
  triageUrgent: { color: C.red, borderColor: C.red },
  triageAttention: { color: C.orange, borderColor: C.orange },
  triageWatch: { color: C.muted, borderColor: C.border },
  triageReasons: { color: C.muted, fontSize: 7, lineHeight: 12, letterSpacing: 0.45 },
  cardTitle: { color: C.text, fontSize: 18, fontWeight: "900", letterSpacing: 0.2 },
  route: { flexDirection: "row", gap: 12, minHeight: 48 },
  routeRail: { width: 10, alignItems: "center", paddingTop: 4, paddingBottom: 4 },
  routeDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.orange },
  routeDotEnd: { backgroundColor: C.text },
  routeStem: { flex: 1, width: 1, backgroundColor: C.border, marginVertical: 3 },
  routeLabels: { flex: 1, justifyContent: "space-between", gap: 10 },
  place: { color: C.muted, fontSize: 11, fontWeight: "600" },
  metaRow: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 12 },
  meta: { color: C.muted, fontSize: 8, fontWeight: "800", letterSpacing: 0.7 },
  smallMeta: { color: C.muted, fontSize: 8, letterSpacing: 0.5 },
  consent: { color: C.green, fontSize: 8, fontWeight: "800", letterSpacing: 0.6 },
  mapLink: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 0.8, textDecorationLine: "underline" },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  secondaryButton: { paddingHorizontal: 14, paddingVertical: 12, borderWidth: 1, borderColor: C.border },
  secondaryText: { color: C.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  primaryButton: { paddingHorizontal: 14, paddingVertical: 12, backgroundColor: C.orange },
  primaryText: { color: "#111", fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  resolutionPanel: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 14, gap: 10 },
  timelineEvent: { borderLeftWidth: 2, borderLeftColor: C.orange, paddingLeft: 12, paddingVertical: 8, gap: 5 },
  resolutionInput: { borderWidth: 1, borderColor: C.border, backgroundColor: C.raised, color: C.text, paddingHorizontal: 12, paddingVertical: 11, fontSize: 12 },
  resolutionNote: { minHeight: 84 },
  disabledButton: { opacity: 0.4 },
  inlineError: { color: C.red, fontSize: 11, marginTop: 10 },
  footer: { borderTopWidth: 1, borderTopColor: C.border, marginTop: 40, paddingTop: 18, gap: 6 },
  footerBrand: { color: C.text, fontSize: 9, fontWeight: "900", letterSpacing: 1.6 },
  footerCopy: { color: C.muted, fontSize: 8, fontWeight: "800", letterSpacing: 1 },
});
