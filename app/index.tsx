import React, { useCallback, useEffect, useState } from "react";
import runnerIcon from "../assets/runner-icon.png";
import { RUNNER_LOCALE_LABELS, RUNNER_LOCALES, useRunnerLanguage } from "../src/i18n/runner-language.tsx";
import { useRouter } from "expo-router";
import { runnerSupabaseAuth } from "../src/mobile/supabase-auth.ts";
import { hasRunnerOperationsSession, subscribeRunnerOperationsSession } from "../src/api/operations-runtime.ts";
import {
  ActivityIndicator,
  Image,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

const C = {
  bg: "#FEFAE0",
  surface: "#F5F0D8",
  raised: "#EAE5CA",
  border: "#C8C9AD",
  text: "#283618",
  muted: "#606C38",
  orange: "#606C38",
  green: "#606C38",
  red: "#A33C32",
};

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
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const readinessUrl = getReadinessUrl();

  useEffect(() => {
    // Identity alone is not an operational session. Only enter the workspace
    // after the authenticated API session has been installed successfully.
    const redirectWhenOperational = () => {
      if (runnerSupabaseAuth.getState().status === "signed_in" && hasRunnerOperationsSession()) {
        router.replace("/operations");
      }
    };
    redirectWhenOperational();
    const authSubscription = runnerSupabaseAuth.subscribe(redirectWhenOperational);
    const operationsSubscription = subscribeRunnerOperationsSession(redirectWhenOperational);
    return () => {
      authSubscription();
      operationsSubscription();
    };
  }, [router]);

  const checkBackend = useCallback(async () => {
    if (!readinessUrl) {
      setReadiness("unconfigured");
      setLastChecked(null);
      return;
    }

    setReadiness("checking");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(readinessUrl, {
        method: "GET",
        headers: { accept: "application/json", "cache-control": "no-store" },
        signal: controller.signal,
      });
      const payload = await response.json() as { status?: unknown };
      setReadiness(response.ok && payload.status === "ready" ? "ready" : "unavailable");
      setLastChecked(new Date().toLocaleTimeString());
    } catch {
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

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
        <View style={s.topbar}>
          <View style={s.brandRow}>
            <Image source={runnerIcon} style={s.brandLogo} resizeMode="contain" />
            <View style={s.brandCopy}>
              <Text style={s.brand}>RUNNER<Text style={s.orange}>.</Text></Text>
              <Text style={s.brandDescriptor}>GLOBAL DELIVERY NETWORK</Text>
            </View>
          </View>
          <View style={s.buildPill}><Text style={s.buildText}>FIELD OPERATIONS</Text></View>
        </View>

        <View style={s.languageSection}>
          <Text style={s.languageLabel}>{t("home.language")}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.languageOptions}>
            {RUNNER_LOCALES.map(code => (
              <Pressable
                key={code}
                accessibilityRole="button"
                accessibilityState={{ selected: locale === code }}
                onPress={() => void setLocale(code)}
                style={[s.languageOption, locale === code ? s.languageOptionActive : null]}
              >
                <Text style={[s.languageOptionText, locale === code ? s.languageOptionTextActive : null]}>
                  {RUNNER_LOCALE_LABELS[code]}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        <View style={s.hero}>
          <Text style={s.eyebrow}>{t("home.eyebrow")}</Text>
          <Text style={s.headline}>{t("home.headline")}</Text>
          <Text style={s.intro}>
            {t("home.intro")}
          </Text>
        </View>

        <Pressable accessibilityRole="button" onPress={() => router.push("/auth")} style={s.authButton}>
          <Text style={s.authButtonText}>{t("home.account")} ↗</Text>
        </Pressable>

        <View style={s.statusPanel}>
          <View style={s.panelHeader}>
            <View style={s.panelHeading}>
              <Text style={s.panelEyebrow}>{t("home.gateway")}</Text>
              <Text style={s.panelTitle}>{t("home.readiness")}</Text>
            </View>
            {readiness === "checking"
              ? <ActivityIndicator color={C.orange} />
              : <View style={[s.statusDot, readiness === "ready" ? s.dotReady : s.dotOff]} />}
          </View>
          <Text accessibilityLiveRegion="polite" style={[s.statusValue, readiness === "ready" ? s.readyText : null]}>
            {backendLabel}
          </Text>
          <Text style={s.panelBody}>
            {readiness === "ready"
              ? "The configured API readiness endpoint responded successfully. This does not by itself mean identity, maps, dispatch or payments are enabled."
              : readiness === "unconfigured"
                ? "Set EXPO_PUBLIC_RUNNER_API_URL to the HTTPS origin of the deployed Runner API. No local or sample service is substituted."
                : readiness === "checking"
                  ? "Contacting the configured API readiness endpoint. No sample data is loaded while this check runs."
                  : "The API did not report ready. Live operations remain unavailable; no sample missions or simulated activity will be displayed."}
          </Text>
          <View style={s.panelFooter}>
            <Text style={s.checkedAt}>{lastChecked ? `LAST CHECKED ${lastChecked}` : "LIVE CONNECTION NOT VERIFIED"}</Text>
            <Pressable accessibilityRole="button" onPress={() => void checkBackend()} disabled={readiness === "checking"} style={s.refreshButton}>
              <Text style={s.refreshText}>{readiness === "checking" ? "CHECKING…" : "CHECK AGAIN ↗"}</Text>
            </Pressable>
          </View>
        </View>

        <View style={s.section}>
          <Text style={s.sectionEyebrow}>LIVE CAPABILITIES</Text>
          <Text style={s.sectionTitle}>Not enabled yet</Text>
          <Text style={s.sectionBody}>
            These capabilities will become available only after their production integrations
            are configured, tested and connected to this mobile client.
          </Text>
          <Capability title="Account registration & sign-in" detail="Supabase registration and sign-in screens are now connected; production credentials must be configured on this build." />
          <Capability title="Interactive maps & routing" detail="No native map renderer or routing provider is connected." />
          <Capability title="Real missions & dispatch" detail="No live mission feed is exposed to this screen." />
          <Capability title="Live location sharing" detail="Location remains off until authenticated, consented mission workflows are ready." />
        </View>

        <View style={s.promise}>
          <Text style={s.promiseMark}>{t("home.noMock")}</Text>
          <Text style={s.promiseBody}>
            If a service is offline or not configured, Runner will say so clearly.
            Your account, location and mission data must come from verified services.
          </Text>
        </View>

        <View style={s.footer}>
          <Text style={s.footerBrand}>RUNNER®</Text>
          <Text style={s.footerMeta}>FOUNDATION CLIENT · LIVE SERVICES NOT YET ENABLED</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Capability(props: { title: string; detail: string }) {
  return (
    <View style={s.capability}>
      <View style={s.capabilityMarker} />
      <View style={s.capabilityCopy}>
        <Text style={s.capabilityTitle}>{props.title}</Text>
        <Text style={s.capabilityDetail}>{props.detail}</Text>
      </View>
      <Text style={s.pending}>PENDING</Text>
    </View>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  page: { width: "100%", maxWidth: 760, alignSelf: "center", paddingHorizontal: 22, paddingBottom: 40 },
  topbar: { minHeight: 72, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: C.border },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  brandLogo: { width: 48, height: 48 },
  brandCopy: { gap: 3 },
  brand: { color: C.text, fontSize: 19, fontWeight: "900", letterSpacing: 3 },
  brandDescriptor: { color: C.muted, fontSize: 7, fontWeight: "900", letterSpacing: 1.4 },
  orange: { color: C.orange },
  buildPill: { borderWidth: 1, borderColor: C.border, paddingHorizontal: 9, paddingVertical: 7 },
  buildText: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  languageSection: { paddingTop: 18, gap: 9 },
  languageLabel: { color: C.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1.5 },
  languageOptions: { flexDirection: "row", gap: 8, paddingBottom: 4 },
  languageOption: { borderWidth: 1, borderColor: C.border, borderRadius: 16, paddingHorizontal: 11, paddingVertical: 8 },
  languageOptionActive: { borderColor: C.orange, backgroundColor: "#E5E8D4" },
  languageOptionText: { color: C.muted, fontSize: 10, fontWeight: "700" },
  languageOptionTextActive: { color: C.orange },
  hero: { paddingTop: 34, paddingBottom: 30, gap: 14 },
  eyebrow: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 2.3 },
  headline: { color: C.text, fontSize: 35, lineHeight: 41, fontWeight: "900", letterSpacing: -1.5 },
  intro: { color: C.muted, fontSize: 14, lineHeight: 23, maxWidth: 580 },
  authButton: { alignSelf: "flex-start", borderWidth: 1, borderColor: C.orange, paddingHorizontal: 17, paddingVertical: 13, marginBottom: 20 },
  authButtonText: { color: C.orange, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  statusPanel: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 19, gap: 13 },
  panelHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  panelHeading: { gap: 6 },
  panelEyebrow: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 1.7 },
  panelTitle: { color: C.text, fontSize: 19, fontWeight: "900" },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  dotReady: { backgroundColor: C.green },
  dotOff: { backgroundColor: C.orange },
  statusValue: { color: C.orange, fontSize: 13, fontWeight: "900", letterSpacing: 0.3 },
  readyText: { color: C.green },
  panelBody: { color: C.muted, fontSize: 12, lineHeight: 19 },
  panelFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 13, marginTop: 3 },
  checkedAt: { color: C.muted, fontSize: 8, fontWeight: "800", letterSpacing: 0.8 },
  refreshButton: { borderWidth: 1, borderColor: C.orange, paddingHorizontal: 12, paddingVertical: 10 },
  refreshText: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 0.8 },
  section: { paddingTop: 38, gap: 11 },
  sectionEyebrow: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 1.8 },
  sectionTitle: { color: C.text, fontSize: 23, fontWeight: "900", letterSpacing: -0.5 },
  sectionBody: { color: C.muted, fontSize: 12, lineHeight: 19, marginBottom: 4 },
  capability: { flexDirection: "row", alignItems: "center", gap: 11, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 14 },
  capabilityMarker: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.orange },
  capabilityCopy: { flex: 1, gap: 4 },
  capabilityTitle: { color: C.text, fontSize: 11, fontWeight: "900" },
  capabilityDetail: { color: C.muted, fontSize: 10, lineHeight: 15 },
  pending: { color: C.orange, fontSize: 7, fontWeight: "900", letterSpacing: 0.7 },
  promise: { marginTop: 34, borderLeftWidth: 2, borderLeftColor: C.orange, paddingLeft: 15, gap: 8 },
  promiseMark: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 1.3 },
  promiseBody: { color: C.muted, fontSize: 11, lineHeight: 18 },
  footer: { marginTop: 40, paddingTop: 17, borderTopWidth: 1, borderTopColor: C.border, gap: 7 },
  footerBrand: { color: C.text, fontSize: 10, fontWeight: "900", letterSpacing: 2 },
  footerMeta: { color: C.muted, fontSize: 7, fontWeight: "800", letterSpacing: 1 },
});
