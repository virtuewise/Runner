import React from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { RunnerAssignedWorkItem } from "../../domain/mission/network-operations-queries.ts";
import type { RunnerLocale } from "../../i18n/locale.ts";
import { formatRunnerDateTime } from "../../i18n/format.ts";
import { RunnerButton, RunnerRoutePreview, RunnerStatusBadge } from "../components/index.ts";
import { placeLabel } from "../format/presentation.ts";
import { RunnerTheme, RunnerToneColors } from "../theme/runner-design-system.ts";
import { resolveRunnerNextActionState, type RunnerNextActionState } from "./runner-next-action-state.ts";

export interface RunnerNextActionCardProps {
  readonly assignment: RunnerAssignedWorkItem | null;
  readonly loadState: "idle" | "loading" | "ready" | "error";
  readonly online: boolean;
  readonly lastSyncedAt: string | null;
  readonly locale: RunnerLocale;
  readonly actionBusy?: boolean;
  readonly actionDisabled?: boolean;
  readonly serverConfirmed?: boolean;
  readonly errorMessage?: string | null;
  readonly onRetry: () => void;
  readonly onPrimaryAction: (assignment: RunnerAssignedWorkItem) => void;
  readonly onOpenMission: (missionId: string) => void;
}

function actionCopy(action: RunnerAssignedWorkItem["nextAction"]): { label: string; title: string; helper: string; custody: boolean } {
  switch (action) {
    case "navigate_to_pickup": return { label: "NAVIGATE TO PICKUP", title: "Move toward pickup", helper: "Keep the mission open while travelling to the verified pickup point.", custody: false };
    case "verify_pickup": return { label: "VERIFY PICKUP", title: "Verify pickup custody", helper: "Confirm the handover only when the item and receiving evidence are in front of you.", custody: true };
    case "navigate_to_destination": return { label: "NAVIGATE TO DESTINATION", title: "Move toward destination", helper: "The next safe move is the destination leg. Keep location sharing mission-scoped.", custody: false };
    case "verify_delivery": return { label: "VERIFY DELIVERY", title: "Verify delivery custody", helper: "Complete the delivery evidence before leaving the destination.", custody: true };
    default: return { label: "OPEN MISSION AUDIT", title: "Review an exception", helper: "Movement is paused until the server-authoritative exception is reviewed.", custody: false };
  }
}

function stateCopy(state: RunnerNextActionState): { label: string; tone: "neutral" | "live" | "warning" | "danger" | "info"; body: string } {
  switch (state) {
    case "loading": return { label: "SYNCING", tone: "info", body: "Retrieving your next safe action from the Runner API." };
    case "empty": return { label: "STANDBY", tone: "neutral", body: "No active assignment is currently confirmed for this Runner account." };
    case "error": return { label: "SYNC FAILED", tone: "danger", body: "The server state could not be refreshed. Do not infer a mission action from cached labels." };
    case "offline": return { label: "OFFLINE", tone: "warning", body: "The last mission state is shown for context. Reconnect before taking a custody action." };
    case "stale": return { label: "STALE DATA", tone: "warning", body: "The last server confirmation is older than two minutes. Refresh before moving or handing over custody." };
    case "disabled": return { label: "ACTION LOCKED", tone: "neutral", body: "This action is unavailable until the required Runner conditions are satisfied." };
    case "confirmed": return { label: "SERVER CONFIRMED", tone: "live", body: "The latest action has been confirmed by the Runner API." };
    case "live": return { label: "LIVE", tone: "live", body: "Current assignment and next action are server-confirmed." };
  }
}

function freshnessLabel(lastSyncedAt: string | null, locale: RunnerLocale): string {
  if (!lastSyncedAt) return "LAST VERIFIED · UNKNOWN";
  return `LAST VERIFIED · ${formatRunnerDateTime(lastSyncedAt, locale)}`;
}

export function RunnerNextActionCard({
  assignment,
  loadState,
  online,
  lastSyncedAt,
  locale,
  actionBusy = false,
  actionDisabled = false,
  serverConfirmed = false,
  errorMessage,
  onRetry,
  onPrimaryAction,
  onOpenMission,
}: RunnerNextActionCardProps) {
  const state = resolveRunnerNextActionState({
    hasAssignment: Boolean(assignment),
    loadState,
    online,
    actionDisabled,
    serverConfirmed,
    lastSyncedAt,
  });
  const statePresentation = stateCopy(state);
  const palette = RunnerToneColors[statePresentation.tone];
  const copy = assignment ? actionCopy(assignment.nextAction) : null;

  return (
    <View
      accessibilityRole="summary"
      accessibilityLabel={`Runner next safe action: ${copy?.title ?? statePresentation.label}`}
      style={[styles.card, { borderColor: palette.border }]}
    >
      <View style={styles.accentBar} />
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>NEXT SAFE MOVE</Text>
          <Text style={styles.title}>{copy?.title ?? statePresentation.label}</Text>
        </View>
        <RunnerStatusBadge label={statePresentation.label} tone={statePresentation.tone} pulse={state === "live"} />
      </View>

      {state === "loading" ? (
        <View style={styles.centerState}>
          <ActivityIndicator color={RunnerTheme.color.info} />
          <Text style={styles.stateBody}>{statePresentation.body}</Text>
        </View>
      ) : state === "error" ? (
        <View style={styles.stateBlock}>
          <Text style={styles.stateBody}>{errorMessage ?? statePresentation.body}</Text>
          <RunnerButton label="RETRY SYNC" variant="secondary" compact onPress={onRetry} />
        </View>
      ) : state === "empty" ? (
        <View style={styles.stateBlock}>
          <Text style={styles.stateBody}>{statePresentation.body}</Text>
          <Text style={styles.meta}>Offers and assignments will appear here only after server confirmation.</Text>
        </View>
      ) : (
        <>
          {assignment && copy ? (
            <>
              <RunnerRoutePreview
                pickupLabel={placeLabel(assignment.pickup)}
                destinationLabel={placeLabel(assignment.destination)}
                pickupCaption="FROM"
                destinationCaption="TO"
              />
              <View style={styles.contextRow}>
                <View style={styles.contextBlock}>
                  <Text style={styles.contextLabel}>MISSION</Text>
                  <Text style={styles.contextValue}>{assignment.missionId.slice(0, 8).toUpperCase()}</Text>
                </View>
                <View style={styles.contextBlock}>
                  <Text style={styles.contextLabel}>LEG</Text>
                  <Text style={styles.contextValue}>{assignment.legNumber} · {assignment.legStatus.replaceAll("_", " ")}</Text>
                </View>
                <View style={styles.contextBlock}>
                  <Text style={styles.contextLabel}>WINDOW</Text>
                  <Text style={styles.contextValue}>{assignment.serviceWindowStart ? formatRunnerDateTime(assignment.serviceWindowStart, locale) : "OPEN"}</Text>
                </View>
              </View>
              <Text style={styles.helper}>{statePresentation.body}</Text>
              <View style={styles.confirmationRow}>
                <Text style={assignment.locationSharingEnabled ? styles.confirmedMeta : styles.warningMeta}>
                  {assignment.locationSharingEnabled ? "LOCATION CONSENT · ACTIVE MISSION ONLY" : "LOCATION CONSENT · REQUIRED FOR TELEMETRY"}
                </Text>
                <Text style={styles.meta}>{freshnessLabel(lastSyncedAt, locale)}</Text>
              </View>
              <View style={styles.actionRow}>
                <RunnerButton label="OPEN MISSION" variant="secondary" compact onPress={() => onOpenMission(assignment.missionId)} />
                <RunnerButton
                  label={actionBusy ? "CONFIRMING…" : copy.label}
                  variant={copy.custody ? "danger" : "primary"}
                  compact
                  busy={actionBusy}
                  disabled={actionDisabled || state === "stale" || state === "offline"}
                  onPress={() => onPrimaryAction(assignment)}
                />
              </View>
            </>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: "relative",
    overflow: "hidden",
    backgroundColor: RunnerTheme.color.surface,
    borderWidth: 1,
    borderRadius: RunnerTheme.radius.panel,
    padding: RunnerTheme.space.lg,
    gap: RunnerTheme.space.md,
  },
  accentBar: { position: "absolute", left: 0, top: 0, bottom: 0, width: 5, backgroundColor: RunnerTheme.color.signal },
  headerRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: RunnerTheme.space.md },
  headerCopy: { flex: 1, gap: 5 },
  eyebrow: { ...RunnerTheme.typography.label, color: RunnerTheme.color.live },
  title: { ...RunnerTheme.typography.sectionTitle, color: RunnerTheme.color.text },
  centerState: { alignItems: "center", justifyContent: "center", gap: RunnerTheme.space.sm, minHeight: 100 },
  stateBlock: { gap: RunnerTheme.space.md },
  stateBody: { ...RunnerTheme.typography.body, color: RunnerTheme.color.textSecondary },
  meta: { ...RunnerTheme.typography.meta, color: RunnerTheme.color.textSecondary },
  contextRow: { flexDirection: "row", flexWrap: "wrap", gap: RunnerTheme.space.lg, borderTopWidth: 1, borderTopColor: RunnerTheme.color.line, paddingTop: RunnerTheme.space.sm },
  contextBlock: { minWidth: 90, flexGrow: 1, gap: 3 },
  contextLabel: { ...RunnerTheme.typography.label, color: RunnerTheme.color.textMuted, fontSize: 10 },
  contextValue: { ...RunnerTheme.typography.meta, color: RunnerTheme.color.text, fontWeight: "700" },
  helper: { ...RunnerTheme.typography.body, color: RunnerTheme.color.text },
  confirmationRow: { gap: 5, borderTopWidth: 1, borderTopColor: RunnerTheme.color.line, paddingTop: RunnerTheme.space.sm },
  confirmedMeta: { ...RunnerTheme.typography.label, color: RunnerTheme.color.live, fontSize: 10 },
  warningMeta: { ...RunnerTheme.typography.label, color: RunnerTheme.color.warning, fontSize: 10 },
  actionRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: RunnerTheme.space.sm },
});
