import React, { useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import * as Linking from "expo-linking";
import runnerIcon from "../assets/runner-icon.png";
import runnerMark from "../assets/runner-mark.png";
import { runnerSupabaseAuth } from "../src/mobile/supabase-auth.ts";
import { connectRunnerIdentity } from "../src/mobile/runner-auth-runtime.ts";
import type { RunnerAgenda } from "../src/mobile/runner-profile.ts";
import { useRunnerLanguage, type RunnerTranslationKey } from "../src/i18n/runner-language.tsx";
import { RunnerTheme } from "../src/ui/theme/runner-design-system.ts";
import {
  RunnerButton,
  RunnerCard,
  RunnerNotice,
  RunnerReveal,
  RunnerTopBar,
} from "../src/ui/components/index.ts";

type Mode = "sign_in" | "sign_up";

function friendlyError(value: unknown, t: (key: RunnerTranslationKey) => string): string {
  const message = value instanceof Error ? value.message : "AUTHENTICATION_FAILED";
  if (/invalid login credentials/i.test(message)) return t("auth.errorInvalid");
  if (/user already registered/i.test(message)) return t("auth.errorExists");
  if (/email not confirmed/i.test(message)) return t("auth.errorConfirm");
  if (/password/i.test(message) && /length|weak/i.test(message)) return t("auth.errorWeak");
  if (message === "SUPABASE_AUTH_NOT_CONFIGURED") return t("auth.errorUnconfigured");
  if (message === "RUNNER_API_NOT_CONFIGURED") return t("auth.errorApiNotConfigured");
  if (message.startsWith("RUNNER_API_URL_")) return t("auth.errorApiUrl");
  return `${t("auth.genericFailure")} · ${message.replaceAll("_", " ").slice(0, 120)}`;
}

export default function AuthenticationScreen() {
  const router = useRouter();
  const { t } = useRunnerLanguage();
  const [mode, setMode] = useState<Mode>("sign_in");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [agenda, setAgenda] = useState<RunnerAgenda>("requester");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    let identityAuthenticated = false;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === "sign_up") {
        const session = await runnerSupabaseAuth.signUp(email, password, name, { phone, agenda });
        if (!session) {
          setNotice(t("auth.accountRequestNotice"));
          setMode("sign_in");
          setPassword("");
          return;
        }
        identityAuthenticated = true;
        await connectRunnerIdentity(session);
      } else {
        const session = await runnerSupabaseAuth.signIn(email, password);
        identityAuthenticated = true;
        await connectRunnerIdentity(session);
      }
      router.replace("/operations");
    } catch (cause) {
      if (identityAuthenticated) {
        setPassword("");
        router.replace("/operations");
      } else {
        setError(friendlyError(cause, t));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView style={s.keyboard} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <RunnerTopBar
            logoSource={runnerIcon}
            backLabel="RUNNER HOME"
            onBack={() => router.replace("/")}
          />

          <RunnerReveal delayMs={30} style={s.heading}>
            <View style={s.brandBanner}>
              <Image source={runnerMark} style={s.brandMark} resizeMode="contain" />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={s.bannerEyebrow}>{t("auth.secureEyebrow")}</Text>
                <Text style={s.bannerTitle}>{t(mode === "sign_in" ? "auth.signIn" : "auth.signUp")}</Text>
              </View>
            </View>
            <Text style={s.subtitle}>
              {mode === "sign_in" ? t("auth.signInSubtitle") : t("auth.signUpSubtitle")}
            </Text>
          </RunnerReveal>

          <View style={s.modeRow} accessibilityRole="tablist">
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === "sign_in" }}
              onPress={() => { setMode("sign_in"); setError(null); setNotice(null); }}
              style={[s.modeTab, mode === "sign_in" ? s.modeTabActive : null]}
            >
              <Text style={[s.modeTabText, mode === "sign_in" ? s.modeTabTextActive : null]}>
                {t("auth.signIn").toUpperCase()}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === "sign_up" }}
              onPress={() => { setMode("sign_up"); setError(null); setNotice(null); }}
              style={[s.modeTab, mode === "sign_up" ? s.modeTabActive : null]}
            >
              <Text style={[s.modeTabText, mode === "sign_up" ? s.modeTabTextActive : null]}>
                {t("auth.signUp").toUpperCase()}
              </Text>
            </Pressable>
          </View>

          <RunnerReveal delayMs={80}>
            <RunnerCard style={s.formCard}>
              {mode === "sign_up" ? (
                <View style={s.field}>
                  <Text style={s.label}>{t("auth.fullName")}</Text>
                  <TextInput
                    value={name}
                    onChangeText={setName}
                    placeholder={t("auth.namePlaceholder")}
                    placeholderTextColor={RunnerTheme.color.textSecondary}
                    autoCapitalize="words"
                    autoComplete="name"
                    maxLength={80}
                    style={s.input}
                    editable={!busy}
                  />
                </View>
              ) : null}

              {mode === "sign_up" ? (
                <>
                  <View style={s.field}>
                    <Text style={s.label}>PHONE NUMBER · OPTIONAL</Text>
                    <TextInput
                      value={phone}
                      onChangeText={setPhone}
                      placeholder="+27 00 000 0000"
                      placeholderTextColor={RunnerTheme.color.textSecondary}
                      keyboardType="phone-pad"
                      autoComplete="tel"
                      maxLength={32}
                      style={s.input}
                      editable={!busy}
                    />
                  </View>
                  <View style={s.field}>
                    <Text style={s.label}>YOUR RUNNER AGENDA</Text>
                    <Text style={s.fieldHint}>This records a role request. Every new account starts as a requester until a trusted operator approves a change.</Text>
                    <View style={s.agendaGrid}>
                      {([
                        ["runner", "RUNNER", "Carry active missions"],
                        ["requester", "REQUESTER", "Create and track missions"],
                        ["dispatcher", "DISPATCH", "Coordinate qualified Runners"],
                        ["trust_operator", "TRUST", "Protect safety and custody"],
                      ] as const).map(([value, label, detail]) => (
                        <Pressable
                          key={value}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: agenda === value }}
                          onPress={() => setAgenda(value)}
                          style={[s.agendaOption, agenda === value ? s.agendaOptionActive : null]}
                        >
                          <Text style={[s.agendaLabel, agenda === value ? s.agendaLabelActive : null]}>{label}</Text>
                          <Text style={[s.agendaDetail, agenda === value ? s.agendaDetailActive : null]}>{detail}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                </>
              ) : null}

              <View style={s.field}>
                <Text style={s.label}>{t("auth.email")}</Text>
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder={t("auth.emailPlaceholder")}
                  placeholderTextColor={RunnerTheme.color.textSecondary}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  textContentType="emailAddress"
                  maxLength={254}
                  style={s.input}
                  editable={!busy}
                />
              </View>

              <View style={s.field}>
                <View style={s.passwordHeader}>
                  <Text style={s.label}>{t("auth.password")}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                    onPress={() => setShowPassword(value => !value)}
                    style={s.toggleLink}
                  >
                    <Text style={s.toggleLinkText}>{showPassword ? "HIDE" : "SHOW"}</Text>
                  </Pressable>
                </View>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder={t("auth.passwordPlaceholder")}
                  placeholderTextColor={RunnerTheme.color.textSecondary}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoComplete={mode === "sign_in" ? "current-password" : "new-password"}
                  textContentType={mode === "sign_in" ? "password" : "newPassword"}
                  maxLength={128}
                  style={s.input}
                  editable={!busy}
                />
              </View>

              {error ? <RunnerNotice title="AUTHENTICATION ERROR" body={error} tone="danger" /> : null}
              {notice ? <RunnerNotice title="ACCOUNT NOTICE" body={notice} tone="live" /> : null}

              <RunnerButton
                label={`${t(mode === "sign_in" ? "auth.signIn" : "auth.signUp").toUpperCase()} ↗`}
                busy={busy}
                onPress={() => void submit()}
              />

              {mode === "sign_in" ? (
                <RunnerButton
                  label={recoveryBusy ? t("auth.recoverySending") : t("auth.forgotPassword").toUpperCase()}
                  variant="subtle"
                  compact
                  disabled={busy}
                  busy={recoveryBusy}
                  onPress={() => {
                    if (recoveryBusy) return;
                    setRecoveryBusy(true);
                    setError(null);
                    setNotice(null);
                    void runnerSupabaseAuth.requestPasswordRecovery(email, Linking.createURL("auth/callback"))
                      .then(() => setNotice(t("auth.recoveryNotice")))
                      .catch(cause => setError(friendlyError(cause, t)))
                      .finally(() => setRecoveryBusy(false));
                  }}
                />
              ) : null}
            </RunnerCard>
          </RunnerReveal>

          <RunnerNotice
            title={t("auth.protected")}
            body={t("auth.securityBody")}
            tone="neutral"
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  keyboard: { flex: 1 },
  page: {
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingBottom: 40,
    gap: 18,
  },
  heading: { paddingTop: 10, gap: 10 },
  brandBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: RunnerTheme.color.brandOlive,
    borderRadius: RunnerTheme.radius.card,
    padding: 16,
  },
  brandMark: { width: 58, height: 46 },
  bannerEyebrow: { color: "#DCE8D2", fontSize: 10, fontWeight: "900", letterSpacing: 1.5 },
  bannerTitle: { color: RunnerTheme.color.canvas, fontSize: 28, fontWeight: "900", letterSpacing: -0.9 },
  subtitle: { color: RunnerTheme.color.textSecondary, fontSize: 14, lineHeight: 21 },
  modeRow: {
    flexDirection: "row",
    gap: 8,
    backgroundColor: RunnerTheme.color.surfaceRaised,
    padding: 4,
    borderRadius: RunnerTheme.radius.control,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
  },
  modeTab: {
    flex: 1,
    minHeight: 42,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  modeTabActive: { backgroundColor: RunnerTheme.color.signal },
  modeTabText: { color: RunnerTheme.color.textSecondary, fontSize: 11, fontWeight: "900", letterSpacing: 0.9 },
  modeTabTextActive: { color: RunnerTheme.color.canvas },
  formCard: { gap: 16 },
  field: { gap: 8 },
  passwordHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  label: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 1.1 },
  toggleLink: { paddingVertical: 4, paddingHorizontal: 8 },
  toggleLinkText: { color: RunnerTheme.color.signal, fontSize: 11, fontWeight: "900", letterSpacing: 0.8 },
  input: {
    minHeight: 50,
    color: RunnerTheme.color.text,
    backgroundColor: RunnerTheme.color.canvas,
    borderWidth: 1,
    borderColor: RunnerTheme.color.lineStrong,
    borderRadius: RunnerTheme.radius.control,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  fieldHint: { color: RunnerTheme.color.textSecondary, fontSize: 12, lineHeight: 17 },
  agendaGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  agendaOption: {
    flexGrow: 1,
    flexBasis: "46%",
    minHeight: 82,
    padding: 12,
    gap: 5,
    borderRadius: RunnerTheme.radius.control,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    backgroundColor: RunnerTheme.color.surfaceRaised,
  },
  agendaOptionActive: { borderColor: RunnerTheme.color.signal, backgroundColor: RunnerTheme.color.signal },
  agendaLabel: { color: RunnerTheme.color.text, fontSize: 11, fontWeight: "900", letterSpacing: 0.8 },
  agendaLabelActive: { color: RunnerTheme.color.canvas },
  agendaDetail: { color: RunnerTheme.color.textSecondary, fontSize: 11, lineHeight: 15 },
  agendaDetailActive: { color: "#DCE8D2" },
});
