import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Crypto from "expo-crypto";
import * as Network from "expo-network";
import runnerIcon from "../assets/runner-icon.png";
import { formatRunnerDateTime } from "../src/i18n/format.ts";
import { useRunnerLanguage } from "../src/i18n/runner-language.tsx";
import { runnerSupabaseAuth } from "../src/mobile/supabase-auth.ts";
import { disconnectRunnerIdentity } from "../src/mobile/runner-auth-runtime.ts";
import type { RunnerRole } from "../src/mobile/runner-role.ts";
import type { Mission } from "../src/domain/mission/types.ts";
import type { IncidentStatus } from "../src/domain/mission/incident-management.ts";
import type { IncidentTimelineEntry } from "../src/domain/mission/incident-operations-queries.ts";
import type {
  DispatcherCandidateRecommendationSet,
  DispatcherQueueItem,
  IncidentQueueItem,
  RunnerAssignedWorkItem,
  RunnerAvailabilityView,
  RunnerOfferInboxItem,
} from "../src/domain/mission/network-operations-queries.ts";
import type { ProviderHealthReport } from "../src/server/provider-runtime.ts";
import { isRunnerNetworkAvailable } from "../src/mobile/runner-network-state.ts";
import {
  getRunnerLocationRuntime,
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
} from "../src/api/operations-runtime.ts";
import { RunnerTheme } from "../src/ui/theme/runner-design-system.ts";
import {
  RunnerButton,
  RunnerCard,
  RunnerLiveSignal,
  RunnerNotice,
  RunnerStatusBadge,
  RunnerTopBar,
} from "../src/ui/components/index.ts";
import { friendlyApiError } from "../src/ui/format/presentation.ts";
import {
  DispatchWorkspace,
  RequesterWorkspace,
  RunnerWorkspace,
  TrustWorkspace,
} from "../src/ui/operations/index.ts";

type Workspace = "requester" | "runner" | "dispatch" | "trust";
type LoadState = "idle" | "loading" | "ready" | "error";

function defaultWorkspaceForRole(role: RunnerRole | null): Workspace {
  if (role === "dispatcher") return "dispatch";
  if (role === "trust_operator") return "trust";
  if (role === "runner") return "runner";
  return "requester";
}

export default function OperationsScreen() {
  const router = useRouter();
  const { locale, t } = useRunnerLanguage();
  const initialAuth = runnerSupabaseAuth.getState();
  const [accountRole, setAccountRole] = useState<RunnerRole | null>(
    () => initialAuth.status === "signed_in" ? initialAuth.user.runnerRole ?? null : null,
  );
  const [accountEmail, setAccountEmail] = useState<string | null>(
    () => initialAuth.status === "signed_in" ? initialAuth.user.email ?? null : null,
  );
  const [identityAuthenticated, setIdentityAuthenticated] = useState(
    () => initialAuth.status === "signed_in",
  );
  const [workspace, setWorkspace] = useState<Workspace>(() => defaultWorkspaceForRole(accountRole));

  useEffect(() => runnerSupabaseAuth.subscribe(state => {
    setIdentityAuthenticated(state.status === "signed_in");
    const nextRole = state.status === "signed_in" ? state.user.runnerRole ?? null : null;
    setAccountRole(nextRole);
    setAccountEmail(state.status === "signed_in" ? state.user.email ?? null : null);
  }), []);

  useEffect(() => {
    setWorkspace(defaultWorkspaceForRole(accountRole));
  }, [accountRole]);

  const selectWorkspace = (next: Workspace) => {
    setWorkspace(next);
  };

  const [loadState, setLoadState] = useState<LoadState>("idle");
  const [missions, setMissions] = useState<readonly Mission[]>([]);
  const [pendingMissionActionId, setPendingMissionActionId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [offers, setOffers] = useState<readonly RunnerOfferInboxItem[]>([]);
  const [assignedWork, setAssignedWork] = useState<readonly RunnerAssignedWorkItem[]>([]);
  const [availability, setAvailability] = useState<readonly RunnerAvailabilityView[]>([]);
  const [locationSharing, setLocationSharing] = useState<boolean | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [dispatchQueue, setDispatchQueue] = useState<readonly DispatcherQueueItem[]>([]);
  const [providerHealth, setProviderHealth] = useState<ProviderHealthReport | null>(null);
  const [candidateLegId, setCandidateLegId] = useState<string | null>(null);
  const [candidateSet, setCandidateSet] = useState<DispatcherCandidateRecommendationSet | null>(null);
  const [candidateBusyLegId, setCandidateBusyLegId] = useState<string | null>(null);
  const candidateRequestRef = useRef(0);
  const offerIdempotencyRef = useRef(new Map<string, string>());
  const [pendingDispatchRunnerId, setPendingDispatchRunnerId] = useState<string | null>(null);
  const [dispatchOfferNotice, setDispatchOfferNotice] = useState<string | null>(null);
  const [incidents, setIncidents] = useState<readonly IncidentQueueItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [networkAvailable, setNetworkAvailable] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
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
      setMissions([]);
      setOffers([]);
      setAssignedWork([]);
      setAvailability([]);
      setLocationSharing(null);
      setDispatchQueue([]);
      setProviderHealth(null);
      setIncidents([]);
      refreshInFlight.current = false;
      return;
    }

    setLoadState("loading");
    setError(null);
    try {
      if (workspace === "requester") {
        setMissions(await client.listMissions());
      } else if (workspace === "runner") {
        const [nextOffers, nextAssignedWork, nextAvailability, sharing] = await Promise.all([
          client.getOffers(),
          client.getAssignedWork(),
          client.getAvailability(),
          client.getLocationSharing(),
        ]);
        setOffers(nextOffers);
        setAssignedWork(nextAssignedWork);
        setAvailability(nextAvailability);
        setLocationSharing(sharing.enabled);
      } else if (workspace === "dispatch") {
        const [queue, health] = await Promise.all([
          client.getDispatcherQueue(),
          client.getProviderHealth().catch(() => null),
        ]);
        setDispatchQueue(queue);
        setProviderHealth(health);
      } else {
        setIncidents(await client.getIncidentQueue());
      }
      setLoadState("ready");
      setLastSyncedAt(new Date().toISOString());
    } catch (cause) {
      setLoadState("error");
      setError(friendlyApiError(cause));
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
      setNetworkAvailable(online);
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
        setNetworkAvailable(false);
        synchronize();
      });
    });

    void Network.getNetworkStateAsync().then(applyNetworkState).catch(() => {
      online = false;
      setNetworkAvailable(false);
      synchronize();
    });

    return () => {
      if (timer !== null) clearInterval(timer);
      networkSubscription.remove();
      appSubscription.remove();
    };
  }, [refresh]);

  useEffect(() => subscribeRunnerOperationsSession(() => {
    setSessionReady(hasRunnerOperationsSession());
    void refresh();
  }), [refresh]);

  const quoteMission = async (mission: Mission) => {
    const client = getRunnerOperationsClient();
    if (!client) return;
    setPendingMissionActionId(mission.id);
    setError(null);
    try {
      await client.quoteMission(mission.id, mission.version, Crypto.randomUUID());
      await refresh();
    } catch (cause) {
      setError(friendlyApiError(cause));
    } finally {
      setPendingMissionActionId(null);
    }
  };

  const publishMission = async (mission: Mission) => {
    const client = getRunnerOperationsClient();
    if (!client) return;
    setPendingMissionActionId(mission.id);
    setError(null);
    try {
      await client.publishMission(mission.id, mission.version, Crypto.randomUUID());
      await refresh();
    } catch (cause) {
      setError(friendlyApiError(cause));
    } finally {
      setPendingMissionActionId(null);
    }
  };

  const respondToOffer = async (offer: RunnerOfferInboxItem, decision: "accept" | "decline") => {
    const client = getRunnerOperationsClient();
    if (!client) return;
    setPendingOfferId(offer.offerId);
    setError(null);
    try {
      await client.respondToOffer(offer.offerId, decision);
      await refresh();
    } catch (cause) {
      setError(friendlyApiError(cause));
    } finally {
      setPendingOfferId(null);
    }
  };

  const setAvailabilityWindow = async (status: "available" | "unavailable") => {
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
      setError(friendlyApiError(cause));
    } finally {
      setAvailabilityBusy(false);
    }
  };

  const toggleLocationSharing = async (enabled: boolean) => {
    if (!getRunnerOperationsClient()) return;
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
      setError(friendlyApiError(cause));
    } finally {
      setLocationBusy(false);
    }
  };

  const toggleCandidateRecommendations = async (legId: string) => {
    const requestId = ++candidateRequestRef.current;
    if (candidateLegId === legId) {
      setCandidateLegId(null);
      setCandidateSet(null);
      setCandidateBusyLegId(null);
      return;
    }
    const client = getRunnerOperationsClient();
    if (!client) return;
    setCandidateLegId(legId);
    setCandidateSet(null);
    setCandidateBusyLegId(legId);
    setError(null);
    try {
      const recommendations = await client.getDispatcherCandidateRecommendations(legId);
      if (candidateRequestRef.current === requestId) setCandidateSet(recommendations);
    } catch (cause) {
      if (candidateRequestRef.current === requestId) {
        setError(friendlyApiError(cause));
        setCandidateLegId(null);
      }
    } finally {
      if (candidateRequestRef.current === requestId) setCandidateBusyLegId(null);
    }
  };

  const issueDispatcherOffer = async (legId: string, runnerId: string) => {
    const client = getRunnerOperationsClient();
    if (!client) return;
    setPendingDispatchRunnerId(runnerId);
    setDispatchOfferNotice(null);
    setError(null);
    try {
      const actionKey = `${legId}:${runnerId}`;
      const idempotencyKey = offerIdempotencyRef.current.get(actionKey) ?? `dispatch:${legId}:${runnerId}:${Date.now()}`;
      offerIdempotencyRef.current.set(actionKey, idempotencyKey);
      const offer = await client.createDispatcherOffer(legId, runnerId, idempotencyKey);
      offerIdempotencyRef.current.delete(actionKey);
      setDispatchOfferNotice(
        `OFFER ${offer.status.toUpperCase()} · RUNNER ${runnerId.slice(0, 8).toUpperCase()} · EXPIRES ${formatRunnerDateTime(offer.expiresAt, locale).toUpperCase()}`,
      );
      try {
        const [updatedCandidates] = await Promise.all([
          client.getDispatcherCandidateRecommendations(legId),
          refresh(),
        ]);
        if (candidateLegId === legId) setCandidateSet(updatedCandidates);
      } catch {
        setError("Offer was created, but the live queue could not refresh. Refresh before continuing.");
      }
    } catch (cause) {
      setError(friendlyApiError(cause));
    } finally {
      setPendingDispatchRunnerId(null);
    }
  };

  const confirmDispatcherOffer = (legId: string, runnerId: string) => {
    Alert.alert(
      "Issue a five-minute offer?",
      `Send this mission leg to Runner ${runnerId.slice(0, 8).toUpperCase()}? The Runner must accept before assignment is committed.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Issue offer", onPress: () => void issueDispatcherOffer(legId, runnerId) },
      ],
    );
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
      setError(friendlyApiError(cause));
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
      setError(friendlyApiError(cause));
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
      setError(friendlyApiError(cause));
      return false;
    } finally {
      setPendingSafetyMissionId(null);
    }
  };

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await disconnectRunnerIdentity();
      router.replace("/");
    } catch (cause) {
      setError(friendlyApiError(cause));
    } finally {
      setSigningOut(false);
    }
  };

  const workspaceTitle = workspace === "requester"
    ? "Your Missions"
    : workspace === "runner"
      ? "Runner Cockpit & Offers"
      : workspace === "dispatch"
        ? "Live Dispatch Queue"
        : "Trust & Safety Queue";

  const tabs: readonly { readonly id: Workspace; readonly label: string }[] = ([
    { id: "requester", label: "REQUESTER" },
    { id: "runner", label: t("ops.runner") },
    { id: "dispatch", label: t("ops.dispatch") },
    { id: "trust", label: t("ops.trust") },
  ] as readonly { readonly id: Workspace; readonly label: string }[])
    .filter(tab => tab.id === defaultWorkspaceForRole(accountRole));

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
        <RunnerTopBar
          logoSource={runnerIcon}
          onBrandPress={() => router.replace("/")}
          statusLabel={sessionReady ? "API SESSION READY" : identityAuthenticated ? "API OFFLINE" : "SIGNED OUT"}
          statusActive={false}
          rightSlot={(sessionReady || identityAuthenticated) ? (
            <View style={s.topActions}>
              <RunnerButton
                label="PROFILE"
                variant="subtle"
                compact
                onPress={() => router.push("/profile")}
              />
              <RunnerButton
                label={signingOut ? "SIGNING OUT…" : "SIGN OUT"}
                variant="secondary"
                compact
                busy={signingOut}
                onPress={() => void signOut()}
              />
            </View>
          ) : null}
        />

        <View style={s.heading}>
          <Text style={s.eyebrow}>{t("ops.eyebrow")} · {accountRole?.replaceAll("_", " ").toUpperCase() ?? "ACCOUNT"}</Text>
          <Text style={s.title}>Your work, in motion.</Text>
          <Text style={s.subtitle}>
            {accountEmail ? accountEmail : t("ops.subtitle")}
          </Text>
        </View>

        <View style={s.tabs} accessibilityRole="tablist">
          {tabs.map(tab => {
            const active = workspace === tab.id;
            return (
              <Pressable
                key={tab.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => selectWorkspace(tab.id)}
                style={[s.tab, active ? s.tabActive : null]}
              >
                <Text style={[s.tabText, active ? s.tabTextActive : null]}>{tab.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={s.sectionHead}>
          <View style={{ flex: 1, minWidth: 200 }}>
            <Text style={s.sectionTitle}>{workspaceTitle}</Text>
            <Text style={s.sectionSub}>{t("ops.authoritative")}</Text>
          </View>
          <View style={s.sectionActions}>
            <RunnerButton
              label={loadState === "loading" ? "SYNCING…" : t("ops.refresh")}
              variant="secondary"
              compact
              busy={loadState === "loading"}
              onPress={() => void refresh()}
            />
            {accountRole === "requester" && sessionReady ? (
              <RunnerButton
                label="NEW MISSION ↗"
                compact
                onPress={() => router.push("/mission/new")}
              />
            ) : null}
          </View>
        </View>

        {!sessionReady && identityAuthenticated ? (
          <View style={s.offlineNotice} accessibilityLiveRegion="polite">
            <View style={s.offlineHeader}>
              <RunnerLiveSignal active={false} size={8} />
              <Text style={s.offlineTitle}>API CONNECTION UNAVAILABLE</Text>
            </View>
            <Text style={s.offlineCopy}>Your account is signed in, but live actions are paused until Runner services reconnect. Your data has not been replaced with demo content.</Text>
          </View>
        ) : !sessionReady ? (
          <RunnerNotice
            title={t("ops.authRequired")}
            body="Sign in with your verified Runner account to access server-backed mission workflows. No demo records are substituted."
            tone="info"
            action={(
              <RunnerButton
                label="SIGN IN TO RUNNER ↗"
                compact
                onPress={() => router.replace("/auth")}
              />
            )}
          />
        ) : loadState === "loading" && !missions.length && !offers.length && !assignedWork.length && !dispatchQueue.length && !incidents.length ? (
          <RunnerCard>
            <Text style={s.loadingTitle}>{t("ops.connecting")}</Text>
            <Text style={s.subtitle}>Retrieving authoritative operational state…</Text>
          </RunnerCard>
        ) : loadState === "error" ? (
          <RunnerNotice
            title={t("ops.requestFailed")}
            body={`${error ?? "An unexpected error occurred."} Permissions follow your server-verified role.`}
            tone="danger"
            action={<RunnerButton label="RETRY SYNC ↻" variant="secondary" compact onPress={() => void refresh()} />}
          />
        ) : workspace === "requester" ? (
          <RequesterWorkspace
            missions={missions}
            locale={locale}
            pendingMissionActionId={pendingMissionActionId}
            onCreateMission={() => router.push("/mission/new")}
            onQuoteMission={mission => void quoteMission(mission)}
            onPublishMission={mission => void publishMission(mission)}
            onOpenMission={missionId => router.push({ pathname: "/mission/[missionId]", params: { missionId } })}
          />
        ) : workspace === "runner" ? (
          <RunnerWorkspace
            offers={offers}
            assignedWork={assignedWork}
            availability={availability}
            locationSharing={locationSharing}
            locationRuntimeAvailable={Boolean(getRunnerLocationRuntime())}
            availabilityBusy={availabilityBusy}
            locationBusy={locationBusy}
            pendingOfferId={pendingOfferId}
            loadState={loadState}
            online={networkAvailable}
            lastSyncedAt={lastSyncedAt}
            errorMessage={error}
            locale={locale}
            t={t}
            onSetAvailability={status => void setAvailabilityWindow(status)}
            onToggleLocationSharing={enabled => void toggleLocationSharing(enabled)}
            onRespondToOffer={(offer, decision) => void respondToOffer(offer, decision)}
            onOpenMap={() => router.push("/map")}
            onOpenMission={missionId => router.push({ pathname: "/mission/[missionId]", params: { missionId } })}
            onOpenCustody={assignment => router.push({
              pathname: "/custody/[missionId]/[legId]",
              params: { missionId: assignment.missionId, legId: assignment.legId },
            })}
            onRetry={() => void refresh()}
          />
        ) : workspace === "dispatch" ? (
          <DispatchWorkspace
            queue={dispatchQueue}
            providerHealth={providerHealth}
            candidateLegId={candidateLegId}
            candidateSet={candidateSet}
            candidateBusyLegId={candidateBusyLegId}
            pendingDispatchRunnerId={pendingDispatchRunnerId}
            dispatchOfferNotice={dispatchOfferNotice}
            locale={locale}
            t={t}
            onOpenGlobalMap={() => router.push("/map")}
            onOpenMission={missionId => router.push({ pathname: "/mission/[missionId]", params: { missionId } })}
            onToggleCandidates={legId => void toggleCandidateRecommendations(legId)}
            onConfirmOffer={confirmDispatcherOffer}
            onMapLinkError={() => setError("MAP LINK UNAVAILABLE")}
          />
        ) : (
          <TrustWorkspace
            incidents={incidents}
            pendingIncidentId={pendingIncidentId}
            pendingSafetyMissionId={pendingSafetyMissionId}
            locale={locale}
            t={t}
            onOpenOutbox={() => router.push("/outbox")}
            onOpenMission={missionId => router.push({ pathname: "/mission/[missionId]", params: { missionId } })}
            onLoadTimeline={loadIncidentTimeline}
            onPlaceSafetyHold={placeSafetyHold}
            onReleaseSafetyHold={releaseSafetyHold}
            onTransitionIncident={(incident, next, code, note) => void transitionIncident(incident, next, code, note)}
          />
        )}

        {error && loadState !== "error" ? (
          <RunnerNotice title="ACTION ERROR" body={error} tone="danger" />
        ) : null}

        <View style={s.footer}>
          <Text style={s.footerBrand}>RUNNER® / FIELD OPERATIONS</Text>
          <Text style={s.footerCopy}>VERIFIED CUSTODY · ACCOUNTABLE MOVEMENT · SERVER AUTHORITATIVE</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  page: { width: "100%", maxWidth: 1020, alignSelf: "center", paddingHorizontal: 20, paddingBottom: 48, gap: 14 },
  heading: { paddingTop: 2, gap: 5 },
  identityRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.8 },
  title: { color: RunnerTheme.color.text, fontSize: 29, lineHeight: 34, fontWeight: "900", letterSpacing: -0.9 },
  subtitle: { color: RunnerTheme.color.textSecondary, fontSize: 12, lineHeight: 18, maxWidth: 680 },
  offlineNotice: { backgroundColor: "#F5E9C9", borderColor: "#A77A2D", borderWidth: 1, borderRadius: 14, padding: 14, gap: 7 },
  offlineHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  offlineTitle: { color: "#5B451C", fontSize: 11, fontWeight: "900", letterSpacing: 0.8 },
  offlineCopy: { color: RunnerTheme.color.text, fontSize: 12, lineHeight: 18 },\n  offlineNotice: { backgroundColor: "#F5E9C9", borderColor: "#A77A2D", borderWidth: 1, borderRadius: 14, padding: 14, gap: 7 },\n  offlineHeader: { flexDirection: "row", alignItems: "center", gap: 8 },\n  offlineTitle: { color: "#5B451C", fontSize: 11, fontWeight: "900", letterSpacing: 0.8 },\n  offlineCopy: { color: RunnerTheme.color.text, fontSize: 12, lineHeight: 18 },
  tabs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: RunnerTheme.color.line,
  },
  tab: {
    minHeight: 42,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RunnerTheme.radius.control,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    backgroundColor: RunnerTheme.color.surface,
    justifyContent: "center",
  },
  tabActive: { borderColor: RunnerTheme.color.signal, backgroundColor: RunnerTheme.color.signal },
  tabText: { color: RunnerTheme.color.textSecondary, fontSize: 11, fontWeight: "900", letterSpacing: 0.9 },
  tabTextActive: { color: RunnerTheme.color.canvas },
  sectionHead: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 12,
    paddingTop: 4,
  },
  sectionActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  topActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  sectionTitle: { color: RunnerTheme.color.text, fontSize: 21, fontWeight: "900", letterSpacing: -0.3 },
  sectionSub: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "800", letterSpacing: 0.9, marginTop: 2 },
  loadingTitle: { color: RunnerTheme.color.text, fontSize: 15, fontWeight: "900" },
  footer: { borderTopWidth: 1, borderTopColor: RunnerTheme.color.line, marginTop: 20, paddingTop: 16, gap: 4 },
  footerBrand: { color: RunnerTheme.color.text, fontSize: 10, fontWeight: "900", letterSpacing: 1.5 },
  footerCopy: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "700", letterSpacing: 0.8 },
});
