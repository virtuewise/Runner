import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { RunnerButton, RunnerCard } from "../components/index.ts";
import { RunnerTheme } from "../theme/runner-design-system.ts";
import { useRunnerLanguage } from "../../i18n/runner-language.tsx";
import { getRunnerOperationsClient } from "../../api/operations-runtime.ts";
import {
  expoProjectId,
  getRunnerPushPermission,
  registerRunnerPushDevice,
  type RunnerPushRegistrationStatus,
} from "../../mobile/runner-push-registration.ts";

type AlertsState =
  | "checking"
  | "prompt"
  | "registered"
  | "blocked"
  | "unconfigured"
  | "unavailable"
  | "unsupported";

function alertsStateOf(status: RunnerPushRegistrationStatus): AlertsState {
  return status === "denied" ? "prompt" : status;
}

/**
 * Explicit, permission-gated device registration for server-sent alerts. It
 * never prompts on mount: it re-registers silently when the OS permission is
 * already granted and otherwise waits for the user to enable alerts.
 */
export function RunnerAlertsCard({ sessionReady }: { readonly sessionReady: boolean }) {
  const { t } = useRunnerLanguage();
  const [state, setState] = useState<AlertsState>("checking");
  const [busy, setBusy] = useState(false);
  const [deviceId, setDeviceId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!sessionReady) {
      setState("checking");
      return () => { active = false; };
    }
    if (!expoProjectId()) {
      setState("unconfigured");
      return () => { active = false; };
    }
    void (async () => {
      const permission = await getRunnerPushPermission();
      if (!active) return;
      if (permission === "unsupported") return setState("unsupported");
      if (permission === "blocked") return setState("blocked");
      if (permission !== "granted") return setState("prompt");
      const client = getRunnerOperationsClient();
      if (!client) return setState("unavailable");
      const result = await registerRunnerPushDevice(client, { prompt: false });
      if (!active) return;
      setDeviceId(result.deviceId ?? null);
      setState(alertsStateOf(result.status));
    })().catch(() => { if (active) setState("unavailable"); });
    return () => { active = false; };
  }, [sessionReady]);

  const enable = useCallback(async () => {
    const client = getRunnerOperationsClient();
    if (!client) return;
    setBusy(true);
    try {
      const result = await registerRunnerPushDevice(client);
      setDeviceId(result.deviceId ?? null);
      setState(alertsStateOf(result.status));
    } catch {
      setState("unavailable");
    } finally {
      setBusy(false);
    }
  }, []);

  const disable = useCallback(async () => {
    const client = getRunnerOperationsClient();
    if (!client || !deviceId) return;
    setBusy(true);
    try {
      await client.revokePushDevice(deviceId);
      setState("prompt");
    } catch {
      setState("unavailable");
    } finally {
      setBusy(false);
    }
  }, [deviceId]);

  if (state === "checking" || state === "unsupported") return null;

  const message = state === "registered"
    ? t("push.enabled")
    : state === "blocked"
      ? t("push.blocked")
      : state === "unconfigured"
        ? t("push.unconfigured")
        : state === "unavailable"
          ? t("push.unavailable")
          : t("push.body");

  return (
    <RunnerCard tone={state === "registered" ? "live" : state === "unavailable" || state === "blocked" ? "warning" : "neutral"}>
      <View style={styles.row}>
        <View style={styles.copy}>
          <Text style={styles.title}>{t("push.title")}</Text>
          <Text style={styles.body}>{message}</Text>
        </View>
        {state === "registered" ? (
          <RunnerButton
            label={busy ? t("push.working") : t("push.disable")}
            variant="secondary"
            compact
            busy={busy}
            onPress={() => void disable()}
          />
        ) : state === "prompt" || state === "unavailable" ? (
          <RunnerButton
            label={busy ? t("push.working") : t("push.enable")}
            variant="primary"
            compact
            busy={busy}
            onPress={() => void enable()}
          />
        ) : null}
      </View>
    </RunnerCard>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, justifyContent: "space-between" },
  copy: { flex: 1, minWidth: 200, gap: 4 },
  title: { color: RunnerTheme.color.text, fontSize: 13, fontWeight: "800", letterSpacing: 1.2 },
  body: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 19 },
});
