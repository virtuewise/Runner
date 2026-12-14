import React, { useCallback, useEffect, useRef, useState } from "react";
import runnerIcon from "../assets/runner-icon.png";
import * as Crypto from "expo-crypto";
import {
  AppState,
  Alert,
  Image,
  Linking,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { formatRunnerDateTime, formatRunnerMoney } from "../src/i18n/format.ts";
import { useRunnerLanguage, type RunnerTranslationKey } from "../src/i18n/runner-language.tsx";
import type { RunnerLocale } from "../src/i18n/locale.ts";
import { runnerSupabaseAuth } from "../src/mobile/supabase-auth.ts";
import { disconnectRunnerIdentity } from "../src/mobile/runner-auth-runtime.ts";
import type { RunnerRole } from "../src/mobile/runner-role.ts";
import type { Mission } from "../src/domain/mission/types.ts";
import { isRunnerNetworkAvailable } from "../src/mobile/runner-network-state.ts";
import * as Network from "expo-network";
import type { IncidentStatus } from "../src/domain/mission/incident-management.ts";
import type { IncidentTimelineEntry } from "../src/domain/mission/incident-operations-queries.ts";
import type { DispatcherQueueFilter } from "../src/domain/mission/dispatch-queue-insights.ts";
import { filterDispatcherQueue, summarizeDispatcherQueue } from "../src/domain/mission/dispatch-queue-insights.ts";
import { dispatcherOpenStreetMapUrl, formatDispatcherLocation } from "../src/domain/mission/dispatcher-location-presentation.ts";
import type {
  DispatcherCandidateRecommendationSet,
  DispatcherQueueItem,
  IncidentQueueItem,
  RunnerAvailabilityView,
  RunnerOfferInboxItem,
} from "../src/domain/mission/network-operations-queries.ts";
import {
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
  getRunnerLocationRuntime,
} from "../src/api/operations-runtime.ts";

type Workspace = "requester" | "runner" | "dispatch" | "trust";
type LoadState = "idle" | "loading" | "ready" | "error";

const C = {
  bg: "#FEFAE0",
  surface: "#F5F0D8",
  raised: "#EAE5CA",
  border: "#C8C9AD",
  text: "#283618",
  muted: "#606C38",
  orange: "#606C38",
  orangeSoft: "#E5E8D4",
  green: "#606C38",
  red: "#A33C32",
};

function defaultWorkspaceForRole(role: RunnerRole | null): Workspace {
  if (role === "dispatcher") return "dispatch";
  if (role === "trust_operator") return "trust";
  if (role === "runner") return "runner";
  return "requester";
}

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

function errorLabel(error: unknown): string {
  if (error && typeof error === "object" && "code" in error &&
      typeof error.code === "string") return error.code.replaceAll("_", " ");
  return "The operations service could not complete this request.";
}

export default function OperationsScreen() {
  const router = useRouter();
  const { locale, t } = useRunnerLanguage();
  const [accountRole, setAccountRole] = useState<RunnerRole | null>(() => {
    const state = runnerSupabaseAuth.getState();
    return state.status === "signed_in" ? state.user.runnerRole ?? null : null;
  });
  const [identityAuthenticated, setIdentityAuthenticated] = useState(
    () => runnerSupabaseAuth.getState().status === "signed_in",
  );
  const hasSelectedWorkspaceRef = useRef(false);
  const [workspace, setWorkspace] = useState<Workspace>(() => defaultWorkspaceForRole(accountRole));
  useEffect(() => runnerSupabaseAuth.subscribe(state => {
    setIdentityAuthenticated(state.status === "signed_in");
    const nextRole = state.status === "signed_in" ? state.user.runnerRole ?? null : null;
    setAccountRole(nextRole);
    if (!hasSelectedWorkspaceRef.current && nextRole) {
      setWorkspace(defaultWorkspaceForRole(nextRole));
    }
  }), []);
  const selectWorkspace = (next: Workspace) => {
    hasSelectedWorkspaceRef.current = true;
    setWorkspace(next);
  };
  const [loadState, setLoadState] = useState<LoadState>("idle");
  const [missions, setMissions] = useState<readonly Mission[]>([]);
  const [pendingMissionActionId, setPendingMissionActionId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [offers, setOffers] = useState<readonly RunnerOfferInboxItem[]>([]);
  const [availability, setAvailability] = useState<readonly RunnerAvailabilityView[]>([]);
  const [locationSharing, setLocationSharing] = useState<boolean | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [dispatchQueue, setDispatchQueue] = useState<readonly DispatcherQueueItem[]>([]);
  const [dispatchFilter, setDispatchFilter] = useState<DispatcherQueueFilter>("all");
  const [candidateLegId, setCandidateLegId] = useState<string | null>(null);
  const [candidateSet, setCandidateSet] = useState<DispatcherCandidateRecommendationSet | null>(null);
  const [candidateBusyLegId, setCandidateBusyLegId] = useState<string | null>(null);
  const candidateRequestRef = useRef(0);
  const offerIdempotencyRef = useRef(new Map<string, string>());
  const [pendingDispatchRunnerId, setPendingDispatchRunnerId] = useState<string | null>(null);
  const [dispatchOfferNotice, setDispatchOfferNotice] = useState<string | null>(null);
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
      setMissions([]);
      setOffers([]);
      setAvailability([]);
      setLocationSharing(null);
      setDispatchQueue([]);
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
        const [nextOffers, nextAvailability, sharing] = await Promise.all([
          client.getOffers(), client.getAvailability(), client.getLocationSharing(),
        ]);
        setOffers(nextOffers);
        setAvailability(nextAvailability);
        setLocationSharing(sharing.enabled);
      } else if (workspace === "dispatch") {
        setDispatchQueue(await client.getDispatcherQueue());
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
        setError(errorLabel(cause));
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
      const idempotencyKey = offerIdempotencyRef.current.get(actionKey) ??
        `dispatch:${legId}:${runnerId}:${Date.now()}`;
      offerIdempotencyRef.current.set(actionKey, idempotencyKey);
      const offer = await client.createDispatcherOffer(legId, runnerId, idempotencyKey);
      offerIdempotencyRef.current.delete(actionKey);
      setDispatchOfferNotice(`OFFER ${offer.status.toUpperCase()} · RUNNER ${runnerId.slice(0, 8).toUpperCase()} · EXPIRES ${formatRunnerDateTime(offer.expiresAt, locale).toUpperCase()}`);
      setCandidateSet(previous => previous ? {
        ...previous,
        recommendations: previous.recommendations.filter(candidate => candidate.runnerId !== runnerId),
      } : previous);
      try {
        const [updatedCandidates] = await Promise.all([
          client.getDispatcherCandidateRecommendations(legId),
          refresh(),
        ]);
        if (candidateLegId === legId) setCandidateSet(updatedCandidates);
      } catch {
        setError("Offer was created, but the live queue could not refresh. Refresh before taking another dispatch action.");
      }
    } catch (cause) {
      setError(errorLabel(cause));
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

  const quoteMission = async (mission: Mission) => {
    const client = getRunnerOperationsClient();
    if (!client) return;
    setPendingMissionActionId(mission.id);
    setError(null);
    try {
      await client.quoteMission(mission.id, mission.version, Crypto.randomUUID());
      await refresh();
    } catch (cause) {
      setError(errorLabel(cause));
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
      setError(errorLabel(cause));
    } finally {
      setPendingMissionActionId(null);
    }
  };

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await disconnectRunnerIdentity();
      router.replace("/");
    } catch (cause) {
      setError(errorLabel(cause));
    } finally {
      setSigningOut(false);
    }
  };

  const dispatchSummary = summarizeDispatcherQueue(dispatchQueue);
  const visibleDispatchQueue = filterDispatcherQueue(dispatchQueue, dispatchFilter);
  const dispatchFilters: readonly { id: DispatcherQueueFilter; label: string; count: number }[] = [
    { id: "all", label: "ALL", count: dispatchSummary.activeLegs },
    { id: "priority", label: "PRIORITY", count: dispatchSummary.priority },
    { id: "unassigned", label: "UNASSIGNED", count: dispatchSummary.unassigned },
    { id: "offer_pending", label: "OFFER PENDING", count: dispatchSummary.offersPending },
    { id: "location_gap", label: "LOCATION GAP", count: dispatchSummary.locationGaps },
    { id: "overdue", label: "OVERDUE", count: dispatchSummary.overdue },
  ];

  const title = workspace === "requester"
    ? "YOUR MISSIONS"
    : workspace === "runner"
      ? "YOUR OFFER INBOX"
      : workspace === "dispatch" ? "LIVE DISPATCH QUEUE" : "TRUST & INCIDENTS";

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
        <View style={s.topbar}>
          <Pressable accessibilityRole="button" onPress={() => router.replace("/")} style={s.wordmark}>
            <Image source={runnerIcon} style={s.brandLogo} resizeMode="contain" />
            <Text style={s.logo}>RUNNER<Text style={s.orange}>.</Text></Text>
          </Pressable>
          <View style={s.topbarActions}>
            <View style={s.sessionPill}>
              <View style={[s.dot, sessionReady ? s.dotLive : s.dotOff]} />
              <Text style={s.sessionText}>{sessionReady ? "SESSION CONNECTED" : identityAuthenticated ? "IDENTITY VERIFIED · API OFFLINE" : "SIGNED OUT"}</Text>
            </View>
            {(sessionReady || identityAuthenticated) ? (
              <Pressable accessibilityRole="button" disabled={signingOut} onPress={() => void signOut()} style={s.signOutButton}>
                <Text style={s.signOutText}>{signingOut ? "SIGNING OUT…" : "SIGN OUT"}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={s.heading}>
          <Text style={s.eyebrow}>{t("ops.eyebrow")}</Text>
          <Text style={s.title}>{t("ops.title")}</Text>
          <Text style={s.subtitle}>
            {t("ops.subtitle")}
          </Text>
        </View>

        <View style={s.tabs} accessibilityRole="tablist">
          <Tab label="REQUESTER" active={workspace === "requester"} onPress={() => selectWorkspace("requester")} />
          <Tab label={t("ops.runner")} active={workspace === "runner"} onPress={() => selectWorkspace("runner")} />
          <Tab label={t("ops.dispatch")} active={workspace === "dispatch"} onPress={() => selectWorkspace("dispatch")} />
          <Tab label={t("ops.trust")} active={workspace === "trust"} onPress={() => selectWorkspace("trust")} />
        </View>

        <View style={s.sectionHead}>
          <View>
            <Text style={s.sectionTitle}>{title}</Text>
            <Text style={s.sectionSub}>{t("ops.authoritative")}</Text>
          </View>
          <View style={s.sectionActions}>
            <Pressable accessibilityRole="button" onPress={() => void refresh()} style={s.refresh}>
              <Text style={s.refreshText}>{t("ops.refresh")}</Text>
            </Pressable>
            {workspace === "trust" ? (
              <Pressable accessibilityRole="button" onPress={() => router.push("/outbox")} style={s.refresh}>
                <Text style={s.refreshText}>OUTBOX CONTROL ↗</Text>
              </Pressable>
            ) : null}
            {accountRole === "requester" && sessionReady ? (
              <Pressable accessibilityRole="button" onPress={() => router.push("/mission/new")} style={s.primaryButton}>
                <Text style={s.primaryText}>NEW MISSION ↗</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {!sessionReady && identityAuthenticated ? (
          <View style={s.notice}>
            <Text style={s.noticeTitle}>IDENTITY VERIFIED · OPERATIONS OFFLINE</Text>
            <Text style={s.body}>
              Your Runner account is signed in and securely retained on this device. Live dispatch, mission, availability and location operations are unavailable until the Runner API is deployed and its HTTPS origin is configured in this build. No sample activity is displayed.
            </Text>
            <Text style={s.noticeFoot}>YOUR LOGIN SUCCEEDED. OPERATIONAL ACCESS REMAINS SERVER-AUTHORISED.</Text>
          </View>
        ) : !sessionReady ? (
          <View style={s.notice}>
            <Text style={s.noticeTitle}>{t("ops.authRequired")}</Text>
            <Text style={s.body}>
              Sign in with your Runner account to connect an authenticated identity. No sample missions are shown as if they were live.
            </Text>
            <Text style={s.noticeFoot}>SECURITY: USER IDENTITY AND ROLE ARE VERIFIED BY THE SERVER.</Text>
            <Pressable accessibilityRole="button" onPress={() => router.replace("/auth")} style={s.refresh}>
              <Text style={s.refreshText}>SIGN IN TO RUNNER ↗</Text>
            </Pressable>
          </View>
        ) : loadState === "loading" ? (
          <View style={s.empty}><Text style={s.emptyTitle}>{t("ops.connecting")}</Text><Text style={s.body}>Retrieving the latest authorized operational records…</Text></View>
        ) : loadState === "error" ? (
          <View style={s.errorBox}>
            <Text style={s.errorTitle}>{t("ops.requestFailed")}</Text>
            <Text style={s.body}>{error ?? "An unexpected error occurred."}</Text>
            <Text style={s.noticeFoot}>Access is controlled by your authenticated server-side role.</Text>
          </View>
        ) : workspace === "requester" ? (
          missions.length ? missions.map(mission => (
            <View key={mission.id} style={s.card}>
              <View style={s.cardTop}>
                <Text style={s.cardEyebrow}>MISSION · V{mission.version}</Text>
                <Text style={[s.status, ["safety_hold", "disputed", "failed", "cancelled"].includes(mission.status) ? s.statusAlert : null]}>
                  {mission.status.replaceAll("_", " ").toUpperCase()}
                </Text>
              </View>
              <Text style={s.cardTitle}>{mission.terms.category.replaceAll("_", " ").toUpperCase()}</Text>
              <Text style={s.body}>{mission.terms.description}</Text>
              <View style={s.route}>
                <View style={s.routeRail}><View style={s.routeDot} /><View style={s.routeStem} /><View style={[s.routeDot, s.routeDotEnd]} /></View>
                <View style={s.routeLabels}>
                  <Text style={s.place}>{placeLabel(mission.terms.pickup as unknown as Readonly<Record<string, unknown>>)}</Text>
                  <Text style={s.place}>{placeLabel(mission.terms.destination as unknown as Readonly<Record<string, unknown>>)}</Text>
                </View>
              </View>
              <View style={s.metaRow}>
                <Text style={s.meta}>CREATED {formatRunnerDateTime(mission.createdAt, locale)}</Text>
                <Text style={s.meta}>
                  {mission.quote
                    ? `QUOTE ${formatRunnerMoney(mission.quote.requesterTotal.amountMinor, mission.quote.requesterTotal.currency, locale)}`
                    : "UNQUOTED DRAFT"}
                </Text>
              </View>
              <View style={s.actions}>
                {mission.status === "draft" ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={pendingMissionActionId === mission.id}
                    onPress={() => void quoteMission(mission)}
                    style={[s.primaryButton, pendingMissionActionId === mission.id && s.disabledButton]}
                  >
                    <Text style={s.primaryText}>{pendingMissionActionId === mission.id ? "QUOTING…" : "REQUEST SERVER QUOTE ↗"}</Text>
                  </Pressable>
                ) : mission.status === "quoted" ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={pendingMissionActionId === mission.id}
                    onPress={() => void publishMission(mission)}
                    style={[s.primaryButton, pendingMissionActionId === mission.id && s.disabledButton]}
                  >
                    <Text style={s.primaryText}>{pendingMissionActionId === mission.id ? "PUBLISHING…" : "PUBLISH TO DISPATCH ↗"}</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => router.push({ pathname: "/mission/[missionId]", params: { missionId: mission.id } })}
                    style={s.primaryButton}
                  >
                    <Text style={s.primaryText}>TRACK & CUSTODY ↗</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )) : <Empty title="NO MISSIONS YET" body="Create a mission to request manifest screening, server-verified pricing and dispatch publication." />
        ) : workspace === "runner" ? (
          <>
          <View style={s.controlPanel}>
            <Text style={s.controlTitle}>{t("ops.availability")}</Text>
            <Text style={s.body}>Set an eight-hour availability window. The server records the window against your authenticated Runner account.</Text>
            <View style={s.actions}>
              <Pressable accessibilityRole="button" disabled={availabilityBusy} onPress={() => void setAvailabilityForNextEightHours("available")} style={s.primaryButton}>
                <Text style={s.primaryText}>{availabilityBusy ? "SAVING…" : t("ops.available8h")}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={availabilityBusy} onPress={() => void setAvailabilityForNextEightHours("unavailable")} style={s.secondaryButton}>
                <Text style={s.secondaryText}>{t("ops.unavailable8h")}</Text>
              </Pressable>
            </View>
            {availability.length ? availability.map(window => (
              <View key={window.id} style={s.availabilityRow}>
                <Text style={[s.status, window.status === "available" ? s.consent : s.statusAlert]}>{window.status.toUpperCase()}</Text>
                <Text style={s.smallMeta}>{formatRunnerDateTime(window.availableFrom, locale)} — {formatRunnerDateTime(window.availableUntil, locale)}</Text>
              </View>
            )) : <Text style={s.smallMeta}>NO UPCOMING AVAILABILITY WINDOWS</Text>}
            <View style={s.consentRow}>
              <View style={s.consentCopy}>
                <Text style={s.controlTitle}>{t("ops.locationSharing")}</Text>
                <Text style={s.body}>{t("ops.locationConsent")}</Text>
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
          {offers.length ? offers.map(offer => (
            <View key={offer.offerId} style={s.card}>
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
                <Text style={s.meta}>OFFER EXPIRES {formatRunnerDateTime(offer.expiresAt, locale)}</Text>
                <Text style={s.meta}>MISSION {offer.missionId.slice(0, 8).toUpperCase()}</Text>
              </View>
              <View style={s.actions}>
                <Pressable accessibilityRole="button" disabled={pendingOfferId === offer.offerId} onPress={() => void respond(offer, "decline")} style={s.secondaryButton}>
                  <Text style={s.secondaryText}>DECLINE</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={pendingOfferId === offer.offerId} onPress={() => void respond(offer, "accept")} style={s.primaryButton}>
                  <Text style={s.primaryText}>{pendingOfferId === offer.offerId ? "SENDING…" : "ACCEPT OFFER ↗"}</Text>
                </Pressable>
              </View>
            </View>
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
            <View style={s.filterRow} accessibilityRole="tablist">
              {dispatchFilters.map(filter => (
                <Pressable key={filter.id} accessibilityRole="tab" accessibilityState={{ selected: dispatchFilter === filter.id }} onPress={() => setDispatchFilter(filter.id)} style={[s.filterButton, dispatchFilter === filter.id && s.filterButtonActive]}>
                  <Text style={[s.filterText, dispatchFilter === filter.id && s.filterTextActive]}>{filter.label} · {filter.count}</Text>
                </Pressable>
              ))}
            </View>
            {visibleDispatchQueue.length ? visibleDispatchQueue.map(item => {
              const overdue = Boolean(item.serviceWindowEnd) && Date.parse(item.serviceWindowEnd!) < Date.now() && !["delivered", "cancelled", "failed"].includes(item.legStatus);
              const locationLabel = formatDispatcherLocation(item);
              const locationMapUrl = dispatcherOpenStreetMapUrl(item);
              return (
                <React.Fragment key={item.legId}>
                <Pressable accessibilityRole="button" accessibilityLabel={`Open mission ${item.missionId}`} onPress={() => router.push({ pathname: "/mission/[missionId]", params: { missionId: item.missionId } })} style={[s.card, overdue && s.overdueCard, ["safety_hold", "customs_hold", "disputed"].includes(item.missionStatus) && s.priorityCard]}>
                  <View style={s.cardTop}>
                    <Text style={s.cardEyebrow}>MISSION · LEG {item.legNumber}</Text>
                    <Text style={[s.status, (overdue || ["safety_hold", "customs_hold", "disputed"].includes(item.missionStatus)) && s.statusAlert]}>{overdue ? "SERVICE WINDOW MISSED" : item.missionStatus.replaceAll("_", " ").toUpperCase()}</Text>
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
                  <Text style={s.smallMeta}>SERVICE WINDOW · {formatRunnerDateTime(item.serviceWindowStart, locale)} — {formatRunnerDateTime(item.serviceWindowEnd, locale)}</Text>
                  <Text style={s.smallMeta}>{item.activeOfferStatus ? `OFFER ${item.activeOfferStatus.toUpperCase()} · ${formatRunnerDateTime(item.offerExpiresAt, locale)}` : "NO ACTIVE OFFER"}</Text>
                  {locationLabel ? <Text style={s.consent}>● {locationLabel}</Text> : <Text style={s.smallMeta}>{!item.assignedRunnerId ? "LOCATION PENDING RUNNER ASSIGNMENT" : item.runnerLocationStatus === "stale" ? `LOCATION STALE · LAST FIX EXPIRED ${formatRunnerDateTime(item.runnerLocationExpiresAt, locale)}` : item.runnerLocationStatus === "not_shared" ? "LOCATION SHARING DISABLED BY RUNNER" : "NO LOCATION FIX AVAILABLE"}</Text>}
                  {locationMapUrl ? <Text accessibilityRole="link" accessibilityLabel="Open fresh consented runner location in OpenStreetMap" onPress={() => { void Linking.openURL(locationMapUrl).catch(() => setError("MAP_LINK_UNAVAILABLE")); }} style={s.mapLink}>OPEN IN OPENSTREETMAP ↗</Text> : null}
                </Pressable>
                {item.legStatus === "open" && !item.assignedRunnerId ? (
                  <View style={s.candidatePanel}>
                    <View style={s.candidateHeader}>
                      <View style={{ flex: 1, gap: 4 }}>
                        <Text style={s.controlTitle}>{t("ops.dispatchIntelligence")}</Text>
                        <Text style={s.smallMeta}>ELIGIBILITY-FIRST · EXPLAINABLE · HUMAN-CONTROLLED</Text>
                      </View>
                      <Pressable accessibilityRole="button" accessibilityState={{ expanded: candidateLegId === item.legId }} disabled={candidateBusyLegId === item.legId} onPress={() => void toggleCandidateRecommendations(item.legId)} style={s.secondaryButton}>
                        <Text style={s.secondaryText}>{candidateBusyLegId === item.legId ? "ANALYSING…" : candidateLegId === item.legId ? "HIDE CANDIDATES" : "VIEW CANDIDATES ↗"}</Text>
                      </Pressable>
                    </View>
                    {candidateLegId === item.legId && candidateSet ? (
                      <View style={s.candidateResults}>
                        <Text style={s.candidateBasis}>{candidateSet.rankingBasis === "workload_then_proximity" ? "WORKLOAD PRIORITY · PROXIMITY TIE-BREAK" : "WORKLOAD PRIORITY · STABLE ORDER"}</Text>
                        {candidateSet.recommendations.length ? candidateSet.recommendations.map(candidate => (
                          <View key={candidate.runnerId} style={s.candidateRow}>
                            <View style={s.candidateRank}><Text style={s.candidateRankText}>{String(candidate.rank).padStart(2, "0")}</Text></View>
                            <View style={s.candidateDetails}>
                              <Text style={s.candidateName}>RUNNER {candidate.runnerId.slice(0, 8).toUpperCase()}</Text>
                              <Text style={s.smallMeta}>{candidate.committedCapacitySlots} COMMITTED / {candidate.capacity} DECLARED SLOTS</Text>
                              <Text style={s.smallMeta}>{candidate.straightLineDistanceKm === null ? "LOCATION NOT SHARED OR NOT FRESH · NOT USED" : candidate.straightLineDistanceKm.toFixed(1) + " KM STRAIGHT-LINE · ±" + Math.round(candidate.locationAccuracyMetres ?? 0) + " M"}</Text>
                              <Text style={s.candidateReasons}>ACTIVE WORKLOAD PRIORITY{candidate.reasons.includes("pickup_proximity_tiebreak") ? " · PROXIMITY TIE-BREAK" : ""}</Text>
                              <Pressable accessibilityRole="button" disabled={pendingDispatchRunnerId !== null} onPress={() => confirmDispatcherOffer(item.legId, candidate.runnerId)} style={[s.secondaryButton, pendingDispatchRunnerId !== null ? s.disabledButton : null]}>
                                <Text style={s.secondaryText}>{pendingDispatchRunnerId === candidate.runnerId ? "SENDING OFFER…" : "REVIEW & ISSUE OFFER · 5 MIN"}</Text>
                              </Pressable>
                            </View>
                          </View>
                        )) : <Text style={s.body}>{t("ops.noEligibleCandidates")}</Text>}
                        <Text style={s.smallMeta}>{candidateSet.distanceDisclaimer.toUpperCase()} · AS OF {formatRunnerDateTime(candidateSet.asOf, locale).toUpperCase()}</Text>
                        {dispatchOfferNotice ? <Text style={s.consent}>{dispatchOfferNotice}</Text> : null}
                        <Text style={s.candidateGuardrail}>OFFERS REQUIRE EXPLICIT DISPATCHER CONFIRMATION. RUNNER ACCEPTANCE IS REQUIRED BEFORE ASSIGNMENT.</Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}
                </React.Fragment>
              );
            }) : <Empty title={dispatchQueue.length ? "NO MATCHING LEGS" : "DISPATCH QUEUE CLEAR"} body={dispatchQueue.length ? "No active legs match this exception filter. Select ALL to review the complete queue." : "No active mission legs are currently visible to this dispatcher account."} />}
          </>
        ) : (
          incidents.length ? incidents.map(incident => (
            <IncidentCard
              locale={locale}
              t={t}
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
  locale: RunnerLocale;
  t: (key: RunnerTranslationKey) => string;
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
      <Text style={s.smallMeta}>UPDATED {formatRunnerDateTime(incident.updatedAt, props.locale)} · {incident.evidenceRefs.length} EVIDENCE REFERENCES</Text>
      <View style={s.actions}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: timeline !== null }} disabled={timelineBusy} onPress={() => void toggleTimeline()} style={s.secondaryButton}>
          <Text style={s.secondaryText}>{timelineBusy ? "LOADING HISTORY…" : timeline === null ? "VIEW AUDIT HISTORY" : "HIDE AUDIT HISTORY"}</Text>
        </Pressable>
      </View>
      {timelineError ? <Text accessibilityRole="alert" style={s.inlineError}>{timelineError}</Text> : null}
      {timeline !== null ? (
        <View style={s.resolutionPanel}>
          <Text style={s.controlTitle}>{props.t("ops.incidentHistory")}</Text>
          {timeline.length ? timeline.map(event => (
            <View key={`${event.sequence}`} style={s.timelineEvent}>
              <Text style={s.meta}>#{event.sequence} · {event.eventType.replaceAll(".", " ").toUpperCase()}</Text>
              <Text style={s.smallMeta}>{event.actorRole.replaceAll("_", " ").toUpperCase()} · {event.actorId.slice(0, 8).toUpperCase()} · {formatRunnerDateTime(event.occurredAt, props.locale)}</Text>
              {Object.keys(event.payload).length ? <Text style={s.body}>{JSON.stringify(event.payload)}</Text> : null}
            </View>
          )) : <Text style={s.smallMeta}>{props.t("ops.noAuditEvents")}</Text>}
        </View>
      ) : null}
      {incident.missionStatus !== "safety_hold" && !safetyHoldPlaced ? (
        <View style={s.resolutionPanel}>
          <Text style={s.controlTitle}>{props.t("ops.safetyControl")}</Text>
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
            <Pressable accessibilityRole="button" disabled={props.safetyHoldBusy || safetyHoldReason.trim().length < 3} onPress={() => void props.onPlaceSafetyHold(incident.missionId, safetyHoldReason).then(placed => { if (placed) setSafetyHoldPlaced(true); })} style={[s.secondaryButton, (props.safetyHoldBusy || safetyHoldReason.trim().length < 3) && s.disabledButton]}>
              <Text style={s.secondaryText}>{props.safetyHoldBusy ? "PLACING HOLD…" : "PLACE MISSION SAFETY HOLD"}</Text>
            </Pressable>
          </View>
        </View>
      ) : <Text style={s.statusAlert}>MISSION SAFETY HOLD ACTIVE · INCIDENT RESOLUTION DOES NOT RELEASE IT</Text>}
      {incident.missionStatus === "safety_hold" ? (
        !safetyHoldReleased ? (
          <View style={s.resolutionPanel}>
            <Text style={s.controlTitle}>{props.t("ops.safetyRecovery")}</Text>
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
              <Pressable accessibilityRole="button" disabled={props.safetyReleaseBusy || safetyReleaseJustification.trim().length < 10} onPress={() => void props.onReleaseSafetyHold(incident.missionId, safetyReleaseJustification).then(released => { if (released) setSafetyHoldReleased(true); })} style={[s.primaryButton, (props.safetyReleaseBusy || safetyReleaseJustification.trim().length < 10) && s.disabledButton]}>
                <Text style={s.primaryText}>{props.safetyReleaseBusy ? "VERIFYING & RELEASING…" : "AUTHORIZE SAFETY-HOLD RELEASE"}</Text>
              </Pressable>
            </View>
          </View>
        ) : <Text style={s.consent}>MISSION SAFETY HOLD RELEASED · RECOVERY EVENT AUDITED</Text>
      ) : null}
      {props.busy ? <Text style={s.smallMeta}>UPDATING INCIDENT STATE…</Text> : null}
      {!props.busy && incident.status === "open" ? (
        <View style={s.actions}>
          <Pressable accessibilityRole="button" onPress={() => props.onTransition(incident, "triaged")} style={s.primaryButton}>
            <Text style={s.primaryText}>{props.t("ops.triage")}</Text>
          </Pressable>
        </View>
      ) : null}
      {!props.busy && incident.status === "triaged" ? (
        <View style={s.actions}>
          <Pressable accessibilityRole="button" onPress={() => props.onTransition(incident, "investigating")} style={s.primaryButton}>
            <Text style={s.primaryText}>{props.t("ops.investigation")}</Text>
          </Pressable>
        </View>
      ) : null}
      {!props.busy && canResolve ? (
        <View style={s.resolutionPanel}>
          <Text style={s.controlTitle}>{props.t("ops.resolutionRecord")}</Text>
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
            <Pressable accessibilityRole="button" disabled={!terminalReady} onPress={() => props.onTransition(incident, "dismissed", resolutionCode, resolutionNote)} style={[s.secondaryButton, !terminalReady && s.disabledButton]}>
              <Text style={s.secondaryText}>DISMISS</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={!terminalReady} onPress={() => props.onTransition(incident, "resolved", resolutionCode, resolutionNote)} style={[s.primaryButton, !terminalReady && s.disabledButton]}>
              <Text style={s.primaryText}>{props.t("ops.resolveIncident")}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Tab(props: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="tab" accessibilityState={{ selected: props.active }} onPress={props.onPress} style={[s.tab, props.active && s.tabActive]}>
      <Text style={[s.tabText, props.active && s.tabTextActive]}>{props.label}</Text>
    </Pressable>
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
  brandLogo: { width: 42, height: 42 },
  logo: { color: C.text, fontSize: 19, fontWeight: "900", letterSpacing: 3 },
  orange: { color: C.orange },
  sessionPill: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: C.border },
  topbarActions: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  signOutButton: { paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: C.border },
  signOutText: { color: C.text, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  dot: { width: 6, height: 6, borderRadius: 4 },
  dotLive: { backgroundColor: C.green },
  dotOff: { backgroundColor: C.orange },
  sessionText: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  heading: { paddingTop: 38, paddingBottom: 30, gap: 11 },
  eyebrow: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 2 },
  title: { color: C.text, fontSize: 38, lineHeight: 42, fontWeight: "900", letterSpacing: -1.5 },
  subtitle: { color: C.muted, fontSize: 13, lineHeight: 21, maxWidth: 640 },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 8, borderBottomWidth: 1, borderBottomColor: C.border, paddingBottom: 13 },
  tab: { paddingHorizontal: 13, paddingVertical: 11, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  tabActive: { borderColor: C.orange, backgroundColor: C.orangeSoft },
  tabText: { color: C.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  tabTextActive: { color: C.orange },
  sectionHead: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 12, paddingTop: 24, paddingBottom: 15 },
  sectionActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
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
  candidatePanel: { backgroundColor: C.raised, borderWidth: 1, borderColor: C.border, padding: 14, marginBottom: 12, gap: 12 },
  candidateHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" },
  candidateResults: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 12, gap: 10 },
  candidateBasis: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  candidateRow: { flexDirection: "row", alignItems: "flex-start", gap: 11, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.border },
  candidateRank: { width: 30, height: 30, borderWidth: 1, borderColor: C.orange, alignItems: "center", justifyContent: "center" },
  candidateRankText: { color: C.orange, fontSize: 10, fontWeight: "900" },
  candidateDetails: { flex: 1, gap: 4 },
  candidateName: { color: C.text, fontSize: 10, fontWeight: "900", letterSpacing: 0.8 },
  candidateReasons: { color: C.green, fontSize: 8, fontWeight: "800", letterSpacing: 0.5 },
  candidateGuardrail: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 0.6, lineHeight: 14 },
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
  primaryText: { color: C.bg, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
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
