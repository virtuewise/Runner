import React, { useMemo, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import type { IncidentStatus } from "../../domain/mission/incident-management.ts";
import type { IncidentTimelineEntry } from "../../domain/mission/incident-operations-queries.ts";
import type { IncidentQueueItem } from "../../domain/mission/network-operations-queries.ts";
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
  RunnerStatusBadge,
} from "../components/index.ts";
import { statusTone } from "../format/presentation.ts";

export interface TrustWorkspaceProps {
  readonly incidents: readonly IncidentQueueItem[];
  readonly pendingIncidentId: string | null;
  readonly pendingSafetyMissionId: string | null;
  readonly locale: RunnerLocale;
  readonly t: (key: RunnerTranslationKey) => string;
  readonly onOpenOutbox: () => void;
  readonly onOpenMission: (missionId: string) => void;
  readonly onLoadTimeline: (incidentId: string) => Promise<readonly IncidentTimelineEntry[]>;
  readonly onPlaceSafetyHold: (missionId: string, reason: string) => Promise<boolean>;
  readonly onReleaseSafetyHold: (missionId: string, justification: string) => Promise<boolean>;
  readonly onTransitionIncident: (
    incident: IncidentQueueItem,
    nextStatus: IncidentStatus,
    resolutionCode?: string,
    resolutionNote?: string,
  ) => void;
}

export function TrustWorkspace({
  incidents,
  pendingIncidentId,
  pendingSafetyMissionId,
  locale,
  t,
  onOpenOutbox,
  onOpenMission,
  onLoadTimeline,
  onPlaceSafetyHold,
  onReleaseSafetyHold,
  onTransitionIncident,
}: TrustWorkspaceProps) {
  const counts = useMemo(() => ({
    total: incidents.length,
    criticalOrHigh: incidents.filter(i => i.severity === "critical" || i.severity === "high").length,
    safetyHolds: incidents.filter(i => i.missionStatus === "safety_hold").length,
    investigating: incidents.filter(i => i.status === "investigating").length,
  }), [incidents]);

  return (
    <View style={s.stack}>
      <View style={s.metrics}>
        <RunnerMetricTile label="Active Cases" value={counts.total} />
        <RunnerMetricTile
          label="Critical / High"
          value={counts.criticalOrHigh}
          tone={counts.criticalOrHigh > 0 ? "danger" : "neutral"}
        />
        <RunnerMetricTile
          label="Safety Holds"
          value={counts.safetyHolds}
          tone={counts.safetyHolds > 0 ? "warning" : "neutral"}
        />
        <RunnerMetricTile label="Investigating" value={counts.investigating} tone="info" />
      </View>

      <RunnerCard style={s.outboxBanner}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={s.eyebrow}>RELIABILITY GOVERNANCE</Text>
          <Text style={s.cardTitle}>Outbox Dead-Letter Control</Text>
          <Text style={s.body}>Inspect delivery latency and replay dead-lettered domain events with audit justification.</Text>
        </View>
        <RunnerButton label="OPEN OUTBOX ↗" variant="secondary" compact onPress={onOpenOutbox} />
      </RunnerCard>

      {incidents.length ? incidents.map(incident => (
        <IncidentCard
          key={incident.incidentId}
          incident={incident}
          locale={locale}
          t={t}
          busy={pendingIncidentId === incident.incidentId}
          safetyBusy={pendingSafetyMissionId === incident.missionId}
          onOpenMission={() => onOpenMission(incident.missionId)}
          onLoadTimeline={onLoadTimeline}
          onPlaceSafetyHold={onPlaceSafetyHold}
          onReleaseSafetyHold={onReleaseSafetyHold}
          onTransition={onTransitionIncident}
        />
      )) : (
        <RunnerEmptyState
          title="NO OPEN INCIDENTS OR SAFETY HOLDS"
          body="No active incidents or held missions currently require Trust & Safety intervention."
        />
      )}
    </View>
  );
}

function IncidentCard({
  incident,
  locale,
  t,
  busy,
  safetyBusy,
  onOpenMission,
  onLoadTimeline,
  onPlaceSafetyHold,
  onReleaseSafetyHold,
  onTransition,
}: {
  readonly incident: IncidentQueueItem;
  readonly locale: RunnerLocale;
  readonly t: (key: RunnerTranslationKey) => string;
  readonly busy: boolean;
  readonly safetyBusy: boolean;
  readonly onOpenMission: () => void;
  readonly onLoadTimeline: (incidentId: string) => Promise<readonly IncidentTimelineEntry[]>;
  readonly onPlaceSafetyHold: (missionId: string, reason: string) => Promise<boolean>;
  readonly onReleaseSafetyHold: (missionId: string, justification: string) => Promise<boolean>;
  readonly onTransition: TrustWorkspaceProps["onTransitionIncident"];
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

  const canResolve = incident.status === "investigating";
  const terminalReady = resolutionCode.trim().length >= 2 && resolutionNote.trim().length >= 3;

  const toggleTimeline = async () => {
    if (timeline !== null) {
      setTimeline(null);
      setTimelineError(null);
      return;
    }
    setTimelineBusy(true);
    setTimelineError(null);
    try {
      setTimeline(await onLoadTimeline(incident.incidentId));
    } catch {
      setTimelineError("Audit history could not be loaded.");
    } finally {
      setTimelineBusy(false);
    }
  };

  return (
    <RunnerCard tone={statusTone(incident.severity)}>
      <View style={s.cardTop}>
        <Text style={s.eyebrow}>{incident.category.replaceAll("_", " ").toUpperCase()}</Text>
        <View style={s.badgeRow}>
          <RunnerStatusBadge label={incident.severity} tone={statusTone(incident.severity)} />
          <RunnerStatusBadge label={incident.status} tone={statusTone(incident.status)} />
        </View>
      </View>

      <Text style={s.cardTitle}>{incident.title}</Text>
      <Text style={s.body}>{incident.description}</Text>

      <View style={s.metaRow}>
        <Text style={s.meta}>MISSION {incident.missionId.slice(0, 8).toUpperCase()} · V{incident.version}</Text>
        <Text style={s.meta}>UPDATED {formatRunnerDateTime(incident.updatedAt, locale)}</Text>
      </View>

      <View style={s.actions}>
        <RunnerButton
          label={timeline === null ? "AUDIT HISTORY" : "HIDE HISTORY"}
          variant="secondary"
          compact
          busy={timelineBusy}
          onPress={() => void toggleTimeline()}
        />
        <RunnerButton label="OPEN MISSION ↗" variant="subtle" compact onPress={onOpenMission} />
      </View>

      {timelineError ? <RunnerNotice title="AUDIT ERROR" body={timelineError} tone="danger" /> : null}

      {timeline !== null ? (
        <View style={s.panel}>
          <Text style={s.panelTitle}>{t("ops.incidentHistory")}</Text>
          {timeline.length ? timeline.map(event => (
            <View key={String(event.sequence)} style={s.timelineItem}>
              <Text style={s.meta}>#{event.sequence} · {event.eventType.replaceAll(".", " ").toUpperCase()}</Text>
              <Text style={s.smallMeta}>
                {event.actorRole.replaceAll("_", " ").toUpperCase()} · {event.actorId.slice(0, 8).toUpperCase()} · {formatRunnerDateTime(event.occurredAt, locale)}
              </Text>
              {Object.keys(event.payload).length ? (
                <Text style={s.payloadText}>{JSON.stringify(event.payload)}</Text>
              ) : null}
            </View>
          )) : <Text style={s.smallMeta}>{t("ops.noAuditEvents")}</Text>}
        </View>
      ) : null}

      {incident.missionStatus !== "safety_hold" && !safetyHoldPlaced ? (
        <View style={s.panel}>
          <Text style={s.panelTitle}>{t("ops.safetyControl")}</Text>
          <Text style={s.body}>
            Pause this mission immediately while the safety hazard is reviewed. Resolving an incident never releases a safety hold automatically.
          </Text>
          <TextInput
            accessibilityLabel="Mission safety hold reason"
            value={safetyHoldReason}
            onChangeText={setSafetyHoldReason}
            placeholder="Document why this mission must be paused (min 3 characters)"
            placeholderTextColor={RunnerTheme.color.textSecondary}
            maxLength={500}
            multiline
            style={[s.input, s.multiline]}
          />
          <RunnerButton
            label="PLACE MISSION SAFETY HOLD"
            variant="danger"
            compact
            busy={safetyBusy}
            disabled={safetyHoldReason.trim().length < 3}
            onPress={() => void onPlaceSafetyHold(incident.missionId, safetyHoldReason).then(placed => {
              if (placed) setSafetyHoldPlaced(true);
            })}
          />
        </View>
      ) : (
        <RunnerNotice
          title="MISSION SAFETY HOLD ACTIVE"
          body="Mission movement is paused. An independent Trust Operator justification is required to restore pre-hold operation."
          tone="danger"
        />
      )}

      {incident.missionStatus === "safety_hold" ? (
        !safetyHoldReleased ? (
          <View style={s.panel}>
            <Text style={s.panelTitle}>{t("ops.safetyRecovery")}</Text>
            <Text style={s.body}>
              Verify hazard mitigation and record an audited justification (minimum 10 characters) before releasing the mission hold.
            </Text>
            <TextInput
              accessibilityLabel="Mission safety-hold release justification"
              value={safetyReleaseJustification}
              onChangeText={setSafetyReleaseJustification}
              placeholder="Document independent verification before releasing…"
              placeholderTextColor={RunnerTheme.color.textSecondary}
              maxLength={1000}
              multiline
              style={[s.input, s.multiline]}
            />
            <RunnerButton
              label="AUTHORIZE SAFETY-HOLD RELEASE"
              busy={safetyBusy}
              disabled={safetyReleaseJustification.trim().length < 10}
              onPress={() => void onReleaseSafetyHold(incident.missionId, safetyReleaseJustification).then(released => {
                if (released) setSafetyHoldReleased(true);
              })}
            />
          </View>
        ) : (
          <RunnerNotice
            title="SAFETY HOLD RELEASED"
            body="Recovery event recorded in the append-only audit log."
            tone="live"
          />
        )
      ) : null}

      {incident.status === "open" ? (
        <RunnerButton
          label={t("ops.triage")}
          busy={busy}
          onPress={() => onTransition(incident, "triaged")}
        />
      ) : null}

      {incident.status === "triaged" ? (
        <RunnerButton
          label={t("ops.investigation")}
          busy={busy}
          onPress={() => onTransition(incident, "investigating")}
        />
      ) : null}

      {canResolve ? (
        <View style={s.panel}>
          <Text style={s.panelTitle}>{t("ops.resolutionRecord")}</Text>
          <TextInput
            accessibilityLabel="Incident resolution code"
            value={resolutionCode}
            onChangeText={setResolutionCode}
            placeholder="Resolution code (e.g. packaging_verified)"
            placeholderTextColor={RunnerTheme.color.textSecondary}
            maxLength={80}
            style={s.input}
          />
          <TextInput
            accessibilityLabel="Incident resolution note"
            value={resolutionNote}
            onChangeText={setResolutionNote}
            placeholder="Document outcome and evidence reviewed…"
            placeholderTextColor={RunnerTheme.color.textSecondary}
            maxLength={1000}
            multiline
            style={[s.input, s.multiline]}
          />
          <View style={s.actions}>
            <RunnerButton
              label="DISMISS"
              variant="secondary"
              disabled={!terminalReady || busy}
              onPress={() => onTransition(incident, "dismissed", resolutionCode, resolutionNote)}
            />
            <RunnerButton
              label={t("ops.resolveIncident")}
              busy={busy}
              disabled={!terminalReady}
              onPress={() => onTransition(incident, "resolved", resolutionCode, resolutionNote)}
            />
          </View>
        </View>
      ) : null}
    </RunnerCard>
  );
}

const s = StyleSheet.create({
  stack: { gap: 12 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  outboxBanner: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" },
  badgeRow: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  cardTitle: { color: RunnerTheme.color.text, fontSize: 18, fontWeight: "900" },
  body: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 19 },
  metaRow: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8, borderTopWidth: 1, borderTopColor: RunnerTheme.color.line, paddingTop: 10 },
  meta: { color: RunnerTheme.color.text, fontSize: 11, fontWeight: "800" },
  smallMeta: { color: RunnerTheme.color.textSecondary, fontSize: 11, lineHeight: 16 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" },
  panel: { borderTopWidth: 1, borderTopColor: RunnerTheme.color.line, paddingTop: 12, gap: 10 },
  panelTitle: { color: RunnerTheme.color.text, fontSize: 12, fontWeight: "900", letterSpacing: 0.9 },
  timelineItem: { borderLeftWidth: 2, borderLeftColor: RunnerTheme.color.live, paddingLeft: 10, paddingVertical: 6, gap: 3 },
  payloadText: { color: RunnerTheme.color.textSecondary, fontSize: 11, fontFamily: "monospace" },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: RunnerTheme.color.lineStrong,
    borderRadius: RunnerTheme.radius.control,
    backgroundColor: RunnerTheme.color.canvas,
    color: RunnerTheme.color.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  multiline: { minHeight: 80, textAlignVertical: "top" },
});
