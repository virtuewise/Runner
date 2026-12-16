import React, { useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { DispatcherQueueFilter } from "../../domain/mission/dispatch-queue-insights.ts";
import { filterDispatcherQueue, summarizeDispatcherQueue } from "../../domain/mission/dispatch-queue-insights.ts";
import { dispatcherOpenStreetMapUrl, formatDispatcherLocation } from "../../domain/mission/dispatcher-location-presentation.ts";
import type {
  DispatcherCandidateRecommendationSet,
  DispatcherQueueItem,
} from "../../domain/mission/network-operations-queries.ts";
import type { ProviderHealthReport } from "../../server/provider-runtime.ts";
import type { RunnerLocale } from "../../i18n/locale.ts";
import type { RunnerTranslationKey } from "../../i18n/runner-language.tsx";
import { formatRunnerDateTime } from "../../i18n/format.ts";
import { RunnerTheme } from "../theme/runner-design-system.ts";
import {
  RunnerButton,
  RunnerCard,
  RunnerEmptyState,
  RunnerMetricTile,
  RunnerNotice,
  RunnerRoutePreview,
  RunnerStatusBadge,
} from "../components/index.ts";
import { formatDurationSeconds, placeLabel, statusTone } from "../format/presentation.ts";

export interface DispatchWorkspaceProps {
  readonly queue: readonly DispatcherQueueItem[];
  readonly providerHealth: ProviderHealthReport | null;
  readonly candidateLegId: string | null;
  readonly candidateSet: DispatcherCandidateRecommendationSet | null;
  readonly candidateBusyLegId: string | null;
  readonly pendingDispatchRunnerId: string | null;
  readonly dispatchOfferNotice: string | null;
  readonly locale: RunnerLocale;
  readonly t: (key: RunnerTranslationKey) => string;
  readonly onOpenGlobalMap: () => void;
  readonly onOpenMission: (missionId: string) => void;
  readonly onToggleCandidates: (legId: string) => void;
  readonly onConfirmOffer: (legId: string, runnerId: string) => void;
  readonly onMapLinkError: () => void;
}

export function DispatchWorkspace({
  queue,
  providerHealth,
  candidateLegId,
  candidateSet,
  candidateBusyLegId,
  pendingDispatchRunnerId,
  dispatchOfferNotice,
  locale,
  t,
  onOpenGlobalMap,
  onOpenMission,
  onToggleCandidates,
  onConfirmOffer,
  onMapLinkError,
}: DispatchWorkspaceProps) {
  const [filter, setFilter] = useState<DispatcherQueueFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const summary = useMemo(() => summarizeDispatcherQueue(queue), [queue]);
  const visibleQueue = useMemo(() => {
    const filtered = filterDispatcherQueue(queue, filter);
    const term = searchQuery.trim().toLowerCase();
    if (!term) return filtered;
    return filtered.filter(item =>
      item.missionId.toLowerCase().includes(term) ||
      item.category.toLowerCase().includes(term) ||
      placeLabel(item.pickup).toLowerCase().includes(term) ||
      placeLabel(item.destination).toLowerCase().includes(term),
    );
  }, [filter, queue, searchQuery]);

  const filters: readonly { readonly id: DispatcherQueueFilter; readonly label: string; readonly count: number }[] = [
    { id: "all", label: "ALL", count: summary.activeLegs },
    { id: "priority", label: "PRIORITY", count: summary.priority },
    { id: "unassigned", label: "UNASSIGNED", count: summary.unassigned },
    { id: "offer_pending", label: "OFFER PENDING", count: summary.offersPending },
    { id: "location_gap", label: "GPS GAP", count: summary.locationGaps },
    { id: "overdue", label: "OVERDUE", count: summary.overdue },
  ];

  return (
    <View style={s.stack}>
      <View style={s.workspaceActions}>
        <RunnerButton label="OPEN GLOBAL TRACKING MAP ↗" compact onPress={onOpenGlobalMap} />
      </View>
      {providerHealth ? (
        <RunnerCard style={s.providerCard}>
          <View style={s.cardTop}>
            <Text style={s.eyebrow}>LIVE INFRASTRUCTURE READINESS</Text>
            <RunnerStatusBadge
              label={`SYSTEM ${providerHealth.status}`}
              tone={statusTone(providerHealth.status)}
              pulse={providerHealth.status === "ready"}
            />
          </View>
          <View style={s.providerChips}>
            {providerHealth.providers.map(provider => (
              <RunnerStatusBadge
                key={provider.id}
                label={`${provider.capability}: ${provider.state}`}
                tone={statusTone(provider.state)}
              />
            ))}
          </View>
        </RunnerCard>
      ) : null}

      <View style={s.metrics}>
        <RunnerMetricTile label="Active Legs" value={summary.activeLegs} />
        <RunnerMetricTile label="Priority" value={summary.priority} tone={summary.priority > 0 ? "danger" : "neutral"} />
        <RunnerMetricTile label="Unassigned" value={summary.unassigned} tone={summary.unassigned > 0 ? "info" : "neutral"} />
        <RunnerMetricTile label="Overdue" value={summary.overdue} tone={summary.overdue > 0 ? "warning" : "neutral"} />
      </View>

      <View style={s.searchRow}>
        <TextInput
          accessibilityLabel="Search dispatch queue by mission ID, category or street"
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search mission ID, category, pickup or dropoff…"
          placeholderTextColor={RunnerTheme.color.textSecondary}
          style={s.searchInput}
        />
        <Text style={s.ageLabel}>OLDEST ACTIVE · {formatDurationSeconds(summary.oldestMissionAgeSeconds)}</Text>
      </View>

      <View style={s.filterRow} accessibilityRole="tablist">
        {filters.map(item => {
          const active = filter === item.id;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setFilter(item.id)}
              style={[s.filterChip, active ? s.filterChipActive : null]}
            >
              <Text style={[s.filterText, active ? s.filterTextActive : null]}>
                {item.label} · {item.count}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {visibleQueue.length ? visibleQueue.map(item => {
        const overdue = Boolean(item.serviceWindowEnd) &&
          Date.parse(item.serviceWindowEnd ?? "") < Date.now() &&
          !["delivered", "cancelled", "failed"].includes(item.legStatus);
        const locationLabel = formatDispatcherLocation(item);
        const locationMapUrl = dispatcherOpenStreetMapUrl(item);
        const urgent = ["safety_hold", "customs_hold", "disputed"].includes(item.missionStatus);

        return (
          <View key={item.legId} style={s.legBlock}>
            <RunnerCard tone={overdue || urgent ? "danger" : statusTone(item.missionStatus)}>
              <View style={s.cardTop}>
                <Text style={s.eyebrow}>MISSION {item.missionId.slice(0, 8).toUpperCase()} · LEG {item.legNumber}</Text>
                <RunnerStatusBadge
                  label={overdue ? "WINDOW MISSED" : item.missionStatus.replaceAll("_", " ")}
                  tone={overdue || urgent ? "danger" : statusTone(item.missionStatus)}
                />
              </View>

              <Text style={s.cardTitle}>{item.category.replaceAll("_", " ").toUpperCase()}</Text>

              <RunnerRoutePreview
                pickupLabel={placeLabel(item.pickup)}
                destinationLabel={placeLabel(item.destination)}
              />

              <View style={s.metaRow}>
                <Text style={s.meta}>LEG {item.legStatus.replaceAll("_", " ").toUpperCase()}</Text>
                <Text style={s.meta}>
                  {item.assignedRunnerId ? `RUNNER ${item.assignedRunnerId.slice(0, 8).toUpperCase()}` : "UNASSIGNED"}
                </Text>
              </View>

              <Text style={s.smallMeta}>
                WINDOW · {formatRunnerDateTime(item.serviceWindowStart, locale)} — {formatRunnerDateTime(item.serviceWindowEnd, locale)}
              </Text>
              <Text style={s.smallMeta}>
                {item.activeOfferStatus
                  ? `ACTIVE OFFER ${item.activeOfferStatus.toUpperCase()} · EXPIRES ${formatRunnerDateTime(item.offerExpiresAt, locale)}`
                  : "NO ACTIVE OFFER"}
              </Text>

              <Text style={locationLabel ? s.gpsLive : s.smallMeta}>
                {locationLabel
                  ? `● ${locationLabel}`
                  : !item.assignedRunnerId
                    ? "LOCATION PENDING RUNNER ASSIGNMENT"
                    : item.runnerLocationStatus === "stale"
                      ? `LOCATION STALE · EXPIRED ${formatRunnerDateTime(item.runnerLocationExpiresAt, locale)}`
                      : item.runnerLocationStatus === "not_shared"
                        ? "LOCATION SHARING DISABLED BY RUNNER"
                        : "NO LOCATION FIX AVAILABLE"}
              </Text>

              <View style={s.actions}>
                {locationMapUrl ? (
                  <RunnerButton
                    label="OPEN OSM FIX ↗"
                    variant="subtle"
                    compact
                    onPress={() => {
                      void Linking.openURL(locationMapUrl).catch(onMapLinkError);
                    }}
                  />
                ) : null}
                <RunnerButton
                  label="MISSION CONTROL ↗"
                  variant="secondary"
                  compact
                  onPress={() => onOpenMission(item.missionId)}
                />
              </View>
            </RunnerCard>

            {item.legStatus === "open" && !item.assignedRunnerId ? (
              <View style={s.candidatePanel}>
                <View style={s.candidateHeader}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={s.candidateTitle}>{t("ops.dispatchIntelligence")}</Text>
                    <Text style={s.smallMeta}>ELIGIBILITY-FIRST · EXPLAINABLE · HUMAN-CONTROLLED</Text>
                  </View>
                  <RunnerButton
                    label={candidateLegId === item.legId ? "HIDE CANDIDATES" : "VIEW CANDIDATES ↗"}
                    variant="secondary"
                    compact
                    busy={candidateBusyLegId === item.legId}
                    onPress={() => onToggleCandidates(item.legId)}
                  />
                </View>

                {candidateLegId === item.legId && candidateSet ? (
                  <View style={s.candidateResults}>
                    <RunnerStatusBadge
                      label={candidateSet.rankingBasis === "workload_then_proximity"
                        ? "WORKLOAD PRIORITY · PROXIMITY TIE-BREAK"
                        : "WORKLOAD PRIORITY · STABLE ORDER"}
                      tone="info"
                    />
                    {candidateSet.recommendations.length ? candidateSet.recommendations.map(candidate => (
                      <View key={candidate.runnerId} style={s.candidateRow}>
                        <View style={s.rankCircle}>
                          <Text style={s.rankText}>{String(candidate.rank).padStart(2, "0")}</Text>
                        </View>
                        <View style={s.candidateDetails}>
                          <Text style={s.candidateName}>RUNNER {candidate.runnerId.slice(0, 8).toUpperCase()}</Text>
                          <Text style={s.smallMeta}>
                            {candidate.committedCapacitySlots} committed / {candidate.capacity} declared capacity slots
                          </Text>
                          <Text style={s.smallMeta}>
                            {candidate.straightLineDistanceKm === null
                              ? "Location not shared or stale · not used for tie-break"
                              : `${candidate.straightLineDistanceKm.toFixed(1)} km straight-line · ±${Math.round(candidate.locationAccuracyMetres ?? 0)} m`}
                          </Text>
                          <RunnerButton
                            label="REVIEW & ISSUE OFFER · 5 MIN"
                            compact
                            busy={pendingDispatchRunnerId === candidate.runnerId}
                            disabled={pendingDispatchRunnerId !== null && pendingDispatchRunnerId !== candidate.runnerId}
                            onPress={() => onConfirmOffer(item.legId, candidate.runnerId)}
                          />
                        </View>
                      </View>
                    )) : (
                      <Text style={s.emptyCandidates}>{t("ops.noEligibleCandidates")}</Text>
                    )}
                    {dispatchOfferNotice ? (
                      <RunnerNotice title="OFFER ISSUED" body={dispatchOfferNotice} tone="live" />
                    ) : null}
                    <Text style={s.smallMeta}>
                      {candidateSet.distanceDisclaimer.toUpperCase()} · AS OF {formatRunnerDateTime(candidateSet.asOf, locale)}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      }) : (
        <RunnerEmptyState
          title={queue.length ? "NO LEGS MATCH FILTERS" : "DISPATCH QUEUE CLEAR"}
          body={queue.length
            ? "Clear your search query or switch filter tabs to view all active legs."
            : "No active mission legs currently appear in this dispatcher queue."}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  stack: { gap: 12 },
  workspaceActions: { flexDirection: "row", justifyContent: "flex-end" },
  providerCard: { gap: 10 },
  providerChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  searchRow: { gap: 6 },
  searchInput: {
    minHeight: 46,
    backgroundColor: RunnerTheme.color.surface,
    borderWidth: 1,
    borderColor: RunnerTheme.color.lineStrong,
    borderRadius: RunnerTheme.radius.control,
    paddingHorizontal: 14,
    color: RunnerTheme.color.text,
    fontSize: 13,
  },
  ageLabel: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "800", letterSpacing: 0.7 },
  filterRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  filterChip: {
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RunnerTheme.radius.pill,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    backgroundColor: RunnerTheme.color.surface,
    justifyContent: "center",
  },
  filterChipActive: { borderColor: RunnerTheme.color.signal, backgroundColor: RunnerTheme.color.signal },
  filterText: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 0.7 },
  filterTextActive: { color: RunnerTheme.color.canvas },
  legBlock: { gap: 6 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  cardTitle: { color: RunnerTheme.color.text, fontSize: 18, fontWeight: "900" },
  metaRow: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8, borderTopWidth: 1, borderTopColor: RunnerTheme.color.line, paddingTop: 10 },
  meta: { color: RunnerTheme.color.textSecondary, fontSize: 11, fontWeight: "800" },
  smallMeta: { color: RunnerTheme.color.textSecondary, fontSize: 11, lineHeight: 16 },
  gpsLive: { color: RunnerTheme.color.live, fontSize: 11, fontWeight: "800" },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, marginTop: 4 },
  candidatePanel: {
    backgroundColor: RunnerTheme.color.surfaceRaised,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    borderRadius: RunnerTheme.radius.card,
    padding: 14,
    gap: 12,
  },
  candidateHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" },
  candidateTitle: { color: RunnerTheme.color.text, fontSize: 13, fontWeight: "900", letterSpacing: 0.8 },
  candidateResults: { borderTopWidth: 1, borderTopColor: RunnerTheme.color.line, paddingTop: 12, gap: 10, alignItems: "flex-start" },
  candidateRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: RunnerTheme.color.line,
  },
  rankCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: RunnerTheme.color.signal,
    backgroundColor: RunnerTheme.color.canvas,
    alignItems: "center",
    justifyContent: "center",
  },
  rankText: { color: RunnerTheme.color.text, fontSize: 11, fontWeight: "900" },
  candidateDetails: { flex: 1, gap: 5, alignItems: "flex-start" },
  candidateName: { color: RunnerTheme.color.text, fontSize: 13, fontWeight: "900" },
  emptyCandidates: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 19 },
});
