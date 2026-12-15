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
  RunnerNotice,
  RunnerReveal,
  RunnerStatusBadge,
  RunnerTopBar,
} from "../src/ui/components/index.ts";

type Readiness = "checking" | "ready" | "unavailable" | "unconfigured";

function getReadinessUrl(): string | null {
  const configured = process.env.EXPO_PUBLIC_RUNNER_API_URL?.trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      return null;
    }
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
      if (isSignedIn && hasRunnerOperationsSession()) {
        router.replace("/operations");
      }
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

  useEffect(() => {
    void checkBackend();
  }, [checkBackend]);

  const backendLabel = readiness === "ready"
    ? t("home.ready")
    : readiness === "checking"
      ? t("home.checking")
      : readiness === "unconfigured"
        ? t("home.unconfigured")
        : t("home.unavailable");

  const readinessTone: RunnerTone = readiness === "ready"
    ? "live"
    : readiness === "checking"
      ? "info"
      : readiness === "unconfigured"
        ? "warning"
        : "danger";

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
        <RunnerTopBar
          logoSource={runnerIcon}
          statusLabel={readiness === "ready" ? "API READY" : readiness.toUpperCase()}
          statusActive={readiness === "ready"}
        />

        <RunnerReveal delayMs={30} style={s.languageSection}>
          <Text style={s.sectionEyebrow}>{t("home.language")}</Text>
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
        </RunnerReveal>

        <RunnerReveal delayMs={80}>
          <View style={s.heroCard}>
            <View style={s.heroTopRow}>
              <RunnerStatusBadge
                label="OPERATIONAL FIELD CLIENT · V0.1.0"
                tone="live"
              />
              <Image source={runnerMark} style={s.heroMark} resizeMode="contain" />
            </View>
            <Text style={s.heroEyebrow}>{t("home.eyebrow")}</Text>
            <Text style={s.headline}>{t("home.headline")}</Text>
            <Text style={s.intro}>{t("home.intro")}</Text>
            <View style={s.ctaRow}>
              <RunnerButton
                label={signedInIdentity ? "OPEN FIELD CONSOLE ↗" : `${t("home.account")} ↗`}
                variant="secondary"
                onPress={() => router.push(signedInIdentity ? "/operations" : "/auth")}
                style={s.primaryCta}
              />
              {signedInIdentity ? (
                <RunnerButton
                  label="SWITCH ACCOUNT"
                  variant="subtle"
                  onPress={() => router.push("/auth")}
                />
              ) : null}
            </View>
          </View>
        </RunnerReveal>

        <RunnerReveal delayMs={130}>
          <RunnerCard tone={readinessTone} style={s.gatewayCard}>
            <View style={s.gatewayHeader}>
              <View style={s.gatewayHeading}>
                <Text style={s.cardEyebrow}>{t("home.gateway")}</Text>
                <Text style={s.cardTitle}>{t("home.readiness")}</Text>
              </View>
              <View style={s.gatewaySignal}>
                <RunnerLiveSignal active={readiness === "ready"} size={8} />
                <RunnerStatusBadge
                  label={readiness === "ready" ? (latencyMs !== null ? `READY · ${latencyMs}MS` : "READY") : readiness.toUpperCase()}
                  tone={readinessTone}
                />
              </View>
            </View>
            <Text accessibilityLiveRegion="polite" style={s.gatewayHeadline}>
              {backendLabel}
            </Text>
            <Text style={s.gatewayCopy}>
              {readiness === "ready"
                ? "The configured Runner API gateway reported database and required providers ready. Authenticated role permissions are derived server-side on sign-in."
                : readiness === "unconfigured"
                  ? "Configure EXPO_PUBLIC_RUNNER_API_URL to the HTTPS origin of the deployed Runner Worker. No local mock backend or sample missions are substituted."
                  : readiness === "checking"
                    ? "Verifying database and provider readiness against the configured HTTPS gateway."
                    : "The gateway did not confirm readiness. Operational workflows fail closed until live services recover."}
            </Text>
            <View style={s.gatewayFooter}>
              <Text style={s.metaText}>
                {lastChecked ? `LAST VERIFIED ${lastChecked}` : "LIVE GATEWAY NOT VERIFIED"}
              </Text>
              <RunnerButton
                label={readiness === "checking" ? "CHECKING…" : "CHECK GATEWAY ↻"}
                variant="secondary"
                compact
                busy={readiness === "checking"}
                onPress={() => void checkBackend()}
              />
            </View>
          </RunnerCard>
        </RunnerReveal>

        <RunnerReveal delayMs={180} style={s.section}>
          <Text style={s.sectionEyebrow}>PRODUCT READINESS</Text>
          <Text style={s.sectionTitle}>Engineering foundations — not yet production-verified</Text>
          <Text style={s.sectionBody}>
            These capabilities have implementation foundations in this build. They are not represented as live operational services until deployment and real-device end-to-end verification are complete.
          </Text>
          <Capability
            title="Supabase identity & secure token storage"
            detail="Authentication code and secure token persistence are present. Real-device signup, recovery, role provisioning and operations handoff still require acceptance testing."
            badge="FOUNDATION"
            tone="warning"
          />
          <Capability
            title="MapLibre maps & place lookup"
            detail="Map rendering and open-map provider adapters are present. Live mission positions, road routes and ETAs are not claimed until verified against deployed services."
            badge="NOT VERIFIED"
            tone="warning"
          />
          <Capability
            title="Consented GPS telemetry"
            detail="A consent-aware native location runtime and persistence path are implemented. A real authenticated mission tracking journey has not been verified."
            badge="NOT VERIFIED"
            tone="warning"
          />
          <Capability
            title="Custody, dispatch & trust workflows"
            detail="Domain logic, API contracts and role workspaces exist. Real offer acceptance, physical two-party handover and audited trust operations remain release blockers."
            badge="NOT VERIFIED"
            tone="warning"
          />
        </RunnerReveal>

        <RunnerNotice
          title={t("home.noMock")}
          body="If a gateway or provider is offline or unconfigured, Runner reports its exact state clearly. Account sessions, telemetry, pricing quotes, and custody transfers always require authoritative verification."
          tone="neutral"
        />

        <View style={s.footer}>
          <Text style={s.footerBrand}>RUNNER® NETWORK</Text>
          <Text style={s.footerMeta}>CLOUDFLARE WORKERS · SUPABASE POSTGRES · OPENFREEMAP · ZERO MOCK DATA</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Capability({
  title,
  detail,
  badge,
  tone,
}: {
  readonly title: string;
  readonly detail: string;
  readonly badge: string;
  readonly tone: RunnerTone;
}) {
  return (
    <RunnerCard style={s.capabilityCard}>
      <View style={s.capabilityCopy}>
        <Text style={s.capabilityTitle}>{title}</Text>
        <Text style={s.capabilityDetail}>{detail}</Text>
      </View>
      <RunnerStatusBadge label={badge} tone={tone} />
    </RunnerCard>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  page: {
    width: "100%",
    maxWidth: 820,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingBottom: 44,
    gap: 18,
  },
  languageSection: { paddingTop: 6, gap: 8 },
  sectionEyebrow: {
    color: RunnerTheme.color.textSecondary,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1.5,
  },
  languageOptions: { flexDirection: "row", gap: 8, paddingVertical: 2 },
  languageChip: {
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RunnerTheme.radius.pill,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    backgroundColor: RunnerTheme.color.surface,
    justifyContent: "center",
  },
  languageChipActive: {
    borderColor: RunnerTheme.color.signal,
    backgroundColor: RunnerTheme.color.signal,
  },
  languageChipText: { color: RunnerTheme.color.textSecondary, fontSize: 12, fontWeight: "800" },
  languageChipTextActive: { color: RunnerTheme.color.canvas },
  heroCard: {
    backgroundColor: RunnerTheme.color.brandOlive,
    borderRadius: RunnerTheme.radius.panel,
    borderWidth: 1,
    borderColor: RunnerTheme.color.signal,
    padding: 22,
    gap: 12,
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  heroMark: { width: 78, height: 62 },
  heroEyebrow: {
    color: "#DCE8D2",
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 2,
    marginTop: 2,
  },
  headline: {
    color: RunnerTheme.color.canvas,
    fontSize: 34,
    lineHeight: 40,
    fontWeight: "900",
    letterSpacing: -1.2,
  },
  intro: { color: "#EAE5CA", fontSize: 15, lineHeight: 22, maxWidth: 600 },
  ctaRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 6 },
  primaryCta: { minWidth: 210 },
  gatewayCard: { gap: 12 },
  gatewayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 10,
  },
  gatewayHeading: { gap: 4 },
  gatewaySignal: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardEyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.5 },
  cardTitle: { color: RunnerTheme.color.text, fontSize: 20, fontWeight: "900" },
  gatewayHeadline: { color: RunnerTheme.color.text, fontSize: 15, fontWeight: "800" },
  gatewayCopy: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 20 },
  gatewayFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: RunnerTheme.color.line,
    paddingTop: 12,
  },
  metaText: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "800", letterSpacing: 0.7 },
  section: { paddingTop: 10, gap: 10 },
  sectionTitle: { color: RunnerTheme.color.text, fontSize: 22, fontWeight: "900", letterSpacing: -0.4 },
  sectionBody: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 20, marginBottom: 4 },
  capabilityCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  capabilityCopy: { flex: 1, gap: 4 },
  capabilityTitle: { color: RunnerTheme.color.text, fontSize: 14, fontWeight: "800" },
  capabilityDetail: { color: RunnerTheme.color.textSecondary, fontSize: 12, lineHeight: 18 },
  footer: {
    marginTop: 14,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: RunnerTheme.color.line,
    gap: 6,
  },
  footerBrand: { color: RunnerTheme.color.text, fontSize: 11, fontWeight: "900", letterSpacing: 1.8 },
  footerMeta: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "700", letterSpacing: 0.8 },
});
