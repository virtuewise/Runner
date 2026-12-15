import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Mission } from "../../domain/mission/types.ts";
import type { RunnerLocale } from "../../i18n/locale.ts";
import { formatRunnerDateTime, formatRunnerMoney } from "../../i18n/format.ts";
import { RunnerTheme } from "../theme/runner-design-system.ts";
import {
  RunnerButton,
  RunnerCard,
  RunnerEmptyState,
  RunnerMetricTile,
  RunnerRoutePreview,
  RunnerStatusBadge,
} from "../components/index.ts";
import { placeLabel, statusTone } from "../format/presentation.ts";

type MissionFilter = "all" | "action" | "active" | "completed" | "attention";

export interface RequesterWorkspaceProps {
  readonly missions: readonly Mission[];
  readonly locale: RunnerLocale;
  readonly pendingMissionActionId: string | null;
  readonly onCreateMission: () => void;
  readonly onQuoteMission: (mission: Mission) => void;
  readonly onPublishMission: (mission: Mission) => void;
  readonly onOpenMission: (missionId: string) => void;
}

export function RequesterWorkspace({
  missions,
  locale,
  pendingMissionActionId,
  onCreateMission,
  onQuoteMission,
  onPublishMission,
  onOpenMission,
}: RequesterWorkspaceProps) {
  const [filter, setFilter] = useState<MissionFilter>("all");

  const counts = useMemo(() => {
    const action = missions.filter(m => m.status === "draft" || m.status === "quoted").length;
    const completed = missions.filter(m => ["delivered", "closed"].includes(m.status)).length;
    const attention = missions.filter(m => ["safety_hold", "customs_hold", "disputed", "failed", "cancelled"].includes(m.status)).length;
    const active = missions.length - action - completed - attention;
    return { total: missions.length, action, active, completed, attention };
  }, [missions]);

  const filtered = useMemo(() => {
    if (filter === "action") return missions.filter(m => m.status === "draft" || m.status === "quoted");
    if (filter === "completed") return missions.filter(m => ["delivered", "closed"].includes(m.status));
    if (filter === "attention") {
      return missions.filter(m => ["safety_hold", "customs_hold", "disputed", "failed", "cancelled"].includes(m.status));
    }
    if (filter === "active") {
      return missions.filter(m => ![
        "draft", "quoted", "delivered", "closed", "safety_hold", "customs_hold", "disputed", "failed", "cancelled",
      ].includes(m.status));
    }
    return missions;
  }, [filter, missions]);

  const filters: readonly { readonly id: MissionFilter; readonly label: string; readonly count: number }[] = [
    { id: "all", label: "ALL", count: counts.total },
    { id: "action", label: "DRAFT & QUOTED", count: counts.action },
    { id: "active", label: "IN PROGRESS", count: counts.active },
    { id: "completed", label: "COMPLETED", count: counts.completed },
    { id: "attention", label: "ATTENTION", count: counts.attention },
  ];

  return (
    <View style={s.stack}>
      <View style={s.metrics}>
        <RunnerMetricTile label="Loaded From API" value={counts.total} hint="Current returned set" />
        <RunnerMetricTile label="Awaiting Action" value={counts.action} hint="Drafts and quotes" tone={counts.action > 0 ? "info" : "neutral"} />
        <RunnerMetricTile label="In Progress" value={counts.active} hint="Non-terminal missions" tone={counts.active > 0 ? "live" : "neutral"} />
        <RunnerMetricTile label="Needs Attention" value={counts.attention} hint="Server status requires review" tone={counts.attention > 0 ? "danger" : "neutral"} />
      </View>
      <Text style={s.dataScope}>COUNTS REFLECT THE CURRENT SERVER RESPONSE, NOT A SYNTHETIC ACCOUNT TOTAL.</Text>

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

      {filtered.length ? filtered.map(mission => {
        const busy = pendingMissionActionId === mission.id;
        return (
          <RunnerCard key={mission.id} tone={statusTone(mission.status)}>
            <View style={s.cardTop}>
              <Text style={s.eyebrow}>MISSION {mission.id.slice(0, 8).toUpperCase()} · V{mission.version}</Text>
              <RunnerStatusBadge
                label={mission.status.replaceAll("_", " ")}
                tone={statusTone(mission.status)}
              />
            </View>

            <View>
              <Text style={s.cardTitle}>{mission.terms.category.replaceAll("_", " ").toUpperCase()}</Text>
              <Text style={s.description}>{mission.terms.description}</Text>
            </View>

            <RunnerRoutePreview
              pickupLabel={placeLabel(mission.terms.pickup as unknown as Readonly<Record<string, unknown>>)}
              destinationLabel={placeLabel(mission.terms.destination as unknown as Readonly<Record<string, unknown>>)}
            />

            {mission.quote ? (
              <View style={s.quoteBox}>
                <View style={s.quoteRow}>
                  <Text style={s.quoteLabel}>SERVER QUOTE TOTAL</Text>
                  <Text style={s.quoteTotal}>
                    {formatRunnerMoney(mission.quote.requesterTotal.amountMinor, mission.quote.requesterTotal.currency, locale)}
                  </Text>
                </View>
                <Text style={s.quoteDetail}>
                  Base {formatRunnerMoney(mission.quote.base.amountMinor, mission.quote.base.currency, locale)} · Distance {formatRunnerMoney(mission.quote.distance.amountMinor, mission.quote.distance.currency, locale)} · Handling {formatRunnerMoney(mission.quote.handling.amountMinor, mission.quote.handling.currency, locale)}
                </Text>
                <Text style={s.meta}>
                  Expires {formatRunnerDateTime(mission.quote.expiresAt, locale)} · {mission.quote.pricingVersion}
                </Text>
              </View>
            ) : null}

            <View style={s.metaRow}>
              <Text style={s.meta}>
                VALUE {formatRunnerMoney(mission.terms.declaredValueMinor, mission.terms.currency, locale)} · {mission.terms.weightGrams}G
              </Text>
              <Text style={s.meta}>CREATED {formatRunnerDateTime(mission.createdAt, locale)}</Text>
            </View>

            <View style={s.actions}>
              {mission.status === "draft" ? (
                <RunnerButton
                  label="REQUEST SERVER QUOTE ↗"
                  busy={busy}
                  onPress={() => onQuoteMission(mission)}
                />
              ) : mission.status === "quoted" ? (
                <RunnerButton
                  label="PUBLISH TO DISPATCH ↗"
                  busy={busy}
                  onPress={() => onPublishMission(mission)}
                />
              ) : null}
              <RunnerButton
                label="TRACK & CUSTODY ↗"
                variant={mission.status === "draft" || mission.status === "quoted" ? "secondary" : "primary"}
                onPress={() => onOpenMission(mission.id)}
              />
            </View>
          </RunnerCard>
        );
      }) : (
        <RunnerEmptyState
          title={missions.length ? "NO MISSIONS MATCH FILTER" : "NO MISSIONS CREATED YET"}
          body={missions.length
            ? "Select ALL to view all requester missions or adjust your filter."
            : "Create a mission draft to verify manifest screening, get server-derived route pricing, and publish into live dispatch."}
          action={<RunnerButton label="CREATE MISSION DRAFT ↗" onPress={onCreateMission} />}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  stack: { gap: 12 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  dataScope: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "800", letterSpacing: 0.8 },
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
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  cardTitle: { color: RunnerTheme.color.text, fontSize: 18, fontWeight: "900" },
  description: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 19, marginTop: 4 },
  quoteBox: {
    backgroundColor: RunnerTheme.color.surfaceElevated,
    borderRadius: RunnerTheme.radius.control,
    borderWidth: 1,
    borderColor: RunnerTheme.color.lineStrong,
    padding: 12,
    gap: 5,
  },
  quoteRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  quoteLabel: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 0.9 },
  quoteTotal: { color: RunnerTheme.color.text, fontSize: 18, fontWeight: "900" },
  quoteDetail: { color: RunnerTheme.color.text, fontSize: 12, fontWeight: "600" },
  metaRow: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8, borderTopWidth: 1, borderTopColor: RunnerTheme.color.line, paddingTop: 10 },
  meta: { color: RunnerTheme.color.textSecondary, fontSize: 11, fontWeight: "700" },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
});
