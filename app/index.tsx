import React, { useCallback, useEffect, useState } from "react";
import { Image, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import runnerIcon from "../assets/runner-icon.png";
import runnerMark from "../assets/runner-mark.png";
import { RUNNER_LOCALE_LABELS, RUNNER_LOCALES, useRunnerLanguage } from "../src/i18n/runner-language.tsx";
import { runnerSupabaseAuth } from "../src/mobile/supabase-auth.ts";
import { hasRunnerOperationsSession, subscribeRunnerOperationsSession } from "../src/api/operations-runtime.ts";
import { RunnerTheme, type RunnerTone } from "../src/ui/theme/runner-design-system.ts";
import {
  RunnerButton,
  RunnerCard,
  RunnerLiveSignal,
  RunnerMotionPressable,
  RunnerStatusBadge,
  RunnerTopBar,
} from "../src/ui/components/index.ts";

type Readiness = "checking" | "ready" | "unavailable" | "unconfigured";

function getReadinessUrl(): string | null {
  const configured = process.env.EXPO_PUBLIC_RUNNER_API_URL?.trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return null;
    return `${url.origin}/ready`;
  } catch {
    return null;
  }
}

export default function HomeScreen() {
  const router = useRouter();
  const { locale, setLocale, t } = useRunnerLanguage();
  const [readiness, setReadiness] = useState<Readiness>("checking");
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [signedInIdentity, setSignedInIdentity] = useState(
    () => runnerSupabaseAuth.getState().status === "signed_in",
  );
  const readinessUrl = getReadinessUrl();

  useEffect(() => {
    const syncAuthAndRedirect = () => {
      const isSignedIn = runnerSupabaseAuth.getState().status === "signed_in";
      setSignedInIdentity(isSignedIn);
      if (isSignedIn && hasRunnerOperationsSession()) router.replace("/operations");
    };
    syncAuthAndRedirect();
    const authSubscription = runnerSupabaseAuth.subscribe(syncAuthAndRedirect);
    const operationsSubscription = subscribeRunnerOperationsSession(syncAuthAndRedirect);
    return () => {
      authSubscription();
      operationsSubscription();
    };
  }, [router]);

  const checkBackend = useCallback(async () => {
    if (!readinessUrl) {
      setReadiness("unconfigured");
      setLatencyMs(null);
      setLastChecked(null);
      return;
    }
    setReadiness("checking");
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(readinessUrl, {
        method: "GET",
        headers: { accept: "application/json", "cache-control": "no-store" },
        signal: controller.signal,
      });
      const payload = await response.json() as { status?: unknown };
      setLatencyMs(Date.now() - startedAt);
      setReadiness(response.ok && payload.status === "ready" ? "ready" : "unavailable");
      setLastChecked(new Date().toLocaleTimeString());
    } catch {
      setLatencyMs(null);
      setReadiness("unavailable");
      setLastChecked(new Date().toLocaleTimeString());
    } finally {
      clearTimeout(timeout);
    }
  }, [readinessUrl]);

  useEffect(() => { void checkBackend(); }, [checkBackend]);

  const readinessTone: RunnerTone = readiness === "ready"
    ? "live"
    : readiness === "checking"
      ? "info"
      : readiness === "unconfigured"
        ? "warning"
        : "danger";
  const backendLabel = readiness === "ready"
    ? t("home.ready")
    : readiness === "checking"
      ? t("home.checking")
      : readiness === "unconfigured"
        ? t("home.unconfigured")
        : t("home.unavailable");

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
        <RunnerTopBar
          logoSource={runnerIcon}
          statusLabel={readiness === "ready" ? "SERVICE READY" : readiness === "checking" ? "CHECKING" : "SERVICE OFFLINE"}
          statusActive={readiness === "ready"}
        />

        <View style={s.languageRow}>
          <Text style={s.languageLabel}>{t("home.language")}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.languageOptions}>
            {RUNNER_LOCALES.map(code => {
              const active = locale === code;
              return (
                <RunnerMotionPressable
                  key={code}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => void setLocale(code)}
                  style={[s.languageChip, active ? s.languageChipActive : null]}
                >
                  <Text style={[s.languageChipText, active ? s.languageChipTextActive : null]}>
                    {RUNNER_LOCALE_LABELS[code]}
                  </Text>
                </RunnerMotionPressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={s.hero}>
          <View style={s.heroTop}>
            <View style={s.heroBrand}>
              <Text style={s.heroKicker}>THE MOVEMENT NETWORK</Text>
              <Text style={s.heroTitle}>Move what matters.</Text>
            </View>
            <Image source={runnerMark} style={s.heroMark} resizeMode="contain" />
          </View>
          <Text style={s.heroCopy}>
            {t("home.intro")}
          </Text>
          <View style={s.heroActions}>
            <RunnerButton
              label={signedInIdentity ? "OPEN YOUR WORKSPACE" : t("home.account")}
              variant="secondary"
              onPress={() => router.push(signedInIdentity ? "/operations" : "/auth")}
              style={s.primaryCta}
            />
            {signedInIdentity ? (
              <RunnerButton label="SWITCH ACCOUNT" variant="subtle" onPress={() => router.push("/auth")} />
            ) : null}
          </View>
          <Text style={s.heroFootnote}>PEOPLE · COURIERS · BUSINESSES</Text>
        </View>

        <RunnerCard style={s.statusCard}>
          <View style={s.statusTop}>
            <View style={s.statusTitleGroup}>
              <Text style={s.statusEyebrow}>RUNNER NETWORK</Text>
              <Text style={s.statusTitle}>Service status</Text>
            </View>
            <View style={s.statusPill}>
              <RunnerLiveSignal active={readiness === "ready"} size={8} />
              <RunnerStatusBadge
                label={readiness === "ready" ? (latencyMs !== null ? `ONLINE · ${latencyMs}MS` : "ONLINE") : readiness.toUpperCase()}
                tone={readinessTone}
              />
            </View>
          </View>
          <Text accessibilityLiveRegion="polite" style={s.statusMessage}>{backendLabel}</Text>
          <Text style={s.statusDetail}>
            {readiness === "ready"
              ? "The Runner API gateway has confirmed readiness."
              : readiness === "unconfigured"
                ? "Live operations are unavailable until the deployed Runner API address is configured."
                : readiness === "checking"
                  ? "Checking the live gateway. No sample missions or local mock services are shown."
                  : "The live gateway did not confirm readiness. Operational actions remain safely paused."}
          </Text>
          <View style={s.statusFooter}>
            <Text style={s.lastChecked}>{lastChecked ? `CHECKED ${lastChecked}` : "LIVE SERVICE NOT VERIFIED"}</Text>
            <RunnerButton
              label={readiness === "checking" ? "CHECKING…" : "RECHECK"}
              variant="subtle"
              compact
              busy={readiness === "checking"}
              onPress={() => void checkBackend()}
            />
          </View>
        </RunnerCard>

        <View style={s.footer}>
          <Text style={s.footerBrand}>RUNNER®</Text>
          <Text style={s.footerCopy}>GLOBAL FIELD NETWORK</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  page: {
    width: "100%",
    maxWidth: 760,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingBottom: 32,
    gap: 18,
  },
  languageRow: { gap: 7, paddingTop: 2 },
  languageLabel: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 1.4 },
  languageOptions: { flexDirection: "row", gap: 8, paddingVertical: 2 },
  languageChip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: RunnerTheme.radius.pill,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    backgroundColor: RunnerTheme.color.surface,
    justifyContent: "center",
  },
  languageChipActive: { borderColor: RunnerTheme.color.signal, backgroundColor: RunnerTheme.color.signal },
  languageChipText: { color: RunnerTheme.color.textSecondary, fontSize: 12, fontWeight: "700" },
  languageChipTextActive: { color: RunnerTheme.color.canvas },
  hero: {
    backgroundColor: RunnerTheme.color.brandOlive,
    borderRadius: 28,
    padding: 22,
    gap: 16,
    overflow: "hidden",
  },
  heroTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  heroBrand: { flex: 1, gap: 10, paddingTop: 4 },
  heroKicker: { color: "#C9D9C6", fontSize: 10, fontWeight: "900", letterSpacing: 1.8 },
  heroTitle: { color: RunnerTheme.color.canvas, fontSize: 34, lineHeight: 39, fontWeight: "900", letterSpacing: -1.2 },
  heroMark: { width: 76, height: 72 },
  heroCopy: { color: "#EAE5CA", fontSize: 15, lineHeight: 22, maxWidth: 520 },
  heroActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10, paddingTop: 2 },
  primaryCta: { minWidth: 190 },
  heroFootnote: { color: "#C9D9C6", fontSize: 9, fontWeight: "800", letterSpacing: 1.4, marginTop: 2 },
  statusCard: { gap: 10, padding: 16 },
  statusTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 },
  statusTitleGroup: { gap: 3 },
  statusEyebrow: { color: RunnerTheme.color.live, fontSize: 9, fontWeight: "900", letterSpacing: 1.4 },
  statusTitle: { color: RunnerTheme.color.text, fontSize: 18, fontWeight: "800" },
  statusPill: { flexDirection: "row", alignItems: "center", gap: 7 },
  statusMessage: { color: RunnerTheme.color.text, fontSize: 14, fontWeight: "800" },
  statusDetail: { color: RunnerTheme.color.textSecondary, fontSize: 12, lineHeight: 18 },
  statusFooter: {
    borderTopWidth: 1,
    borderTopColor: RunnerTheme.color.line,
    paddingTop: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  lastChecked: { color: RunnerTheme.color.textSecondary, fontSize: 9, fontWeight: "800", letterSpacing: 0.6 },
  footer: { paddingTop: 8, gap: 3 },
  footerBrand: { color: RunnerTheme.color.text, fontSize: 10, fontWeight: "900", letterSpacing: 1.8 },
  footerCopy: { color: RunnerTheme.color.textSecondary, fontSize: 9, fontWeight: "700", letterSpacing: 1.1 },
});
