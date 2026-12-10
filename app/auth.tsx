import React, { useState } from "react";
import runnerIcon from "../assets/runner-icon.png";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import * as Linking from "expo-linking";
import { runnerSupabaseAuth } from "../src/mobile/supabase-auth.ts";
import { connectRunnerIdentity } from "../src/mobile/runner-auth-runtime.ts";
import { useRunnerLanguage, type RunnerTranslationKey } from "../src/i18n/runner-language.tsx";

type Mode = "sign_in" | "sign_up";

const C = {
  bg: "#FEFAE0",
  surface: "#F5F0D8",
  border: "#C8C9AD",
  text: "#283618",
  muted: "#606C38",
  orange: "#606C38",
  red: "#A33C32",
  green: "#606C38",
};

function friendlyError(
  value: unknown,
  t: (key: RunnerTranslationKey) => string,
): string {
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
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
        const session = await runnerSupabaseAuth.signUp(email, password, name);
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
        // Supabase has already persisted the authenticated identity. Keep the
        // user signed in and let Operations show any API/runtime boundary.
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
        <View style={s.page}>
          <Pressable accessibilityRole="button" onPress={() => router.replace("/")} style={s.back}>
            <Text style={s.backText}>{t("auth.backHome")}</Text>
          </Pressable>
          <View style={s.brandRow}>
            <Image source={runnerIcon} style={s.brandLogo} resizeMode="contain" />
            <Text style={s.brand}>RUNNER<Text style={s.orange}>.</Text></Text>
          </View>
          <Text style={s.eyebrow}>{t("auth.secureEyebrow")}</Text>
          <Text style={s.title}>{t(mode === "sign_in" ? "auth.signIn" : "auth.signUp")}</Text>
          <Text style={s.subtitle}>
            {mode === "sign_in"
              ? t("auth.signInSubtitle")
              : t("auth.signUpSubtitle")}
          </Text>

          <View style={s.form}>
            {mode === "sign_up" && (
              <View style={s.field}>
                <Text style={s.label}>{t("auth.fullName")}</Text>
                <TextInput value={name} onChangeText={setName} placeholder={t("auth.namePlaceholder")} placeholderTextColor={C.muted}
                  autoCapitalize="words" autoComplete="name" maxLength={80} style={s.input} editable={!busy} />
              </View>
            )}
            <View style={s.field}>
              <Text style={s.label}>{t("auth.email")}</Text>
              <TextInput value={email} onChangeText={setEmail} placeholder={t("auth.emailPlaceholder")} placeholderTextColor={C.muted}
                keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email"
                textContentType="emailAddress" maxLength={254} style={s.input} editable={!busy} />
            </View>
            <View style={s.field}>
              <Text style={s.label}>{t("auth.password")}</Text>
              <TextInput value={password} onChangeText={setPassword} placeholder={t("auth.passwordPlaceholder")}
                placeholderTextColor={C.muted} secureTextEntry autoCapitalize="none" autoComplete={mode === "sign_in" ? "current-password" : "new-password"}
                textContentType={mode === "sign_in" ? "password" : "newPassword"} maxLength={128}
                style={s.input} editable={!busy} />
            </View>

            {error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
            {notice && <Text accessibilityLiveRegion="polite" style={s.notice}>{notice}</Text>}

            <Pressable accessibilityRole="button" onPress={() => void submit()} disabled={busy}
              style={({ pressed }) => [s.submit, pressed && !busy ? s.pressed : null, busy ? s.disabled : null]}>
              {busy ? <ActivityIndicator color={C.bg} /> :
                <Text style={s.submitText}>{`${t(mode === "sign_in" ? "auth.signIn" : "auth.signUp").toUpperCase()} ↗`}</Text>}
            </Pressable>

            {mode === "sign_in" && (
              <Pressable accessibilityRole="button" disabled={busy || recoveryBusy} onPress={() => {
                if (recoveryBusy) return;
                setRecoveryBusy(true);
                setError(null);
                setNotice(null);
                void runnerSupabaseAuth.requestPasswordRecovery(email, Linking.createURL("auth/callback"))
                  .then(() => setNotice(t("auth.recoveryNotice")))
                  .catch(cause => setError(friendlyError(cause, t)))
                  .finally(() => setRecoveryBusy(false));
              }} style={s.switch}>
                <Text style={s.switchText}>{recoveryBusy ? t("auth.recoverySending") : t("auth.forgotPassword")}</Text>
              </Pressable>
            )}

            <Pressable accessibilityRole="button" disabled={busy} onPress={() => {
              setMode(mode === "sign_in" ? "sign_up" : "sign_in");
              setError(null);
              setNotice(null);
            }} style={s.switch}>
              <Text style={s.switchText}>
                {mode === "sign_in" ? t("auth.newToRunner") : t("auth.alreadyHaveAccount")}
                <Text style={s.switchAccent}>{mode === "sign_in" ? t("auth.createAccountLink") : t("auth.signIn")}</Text>
              </Text>
            </Pressable>
          </View>

          <View style={s.security}>
            <Text style={s.securityTitle}>{t("auth.protected")}</Text>
            <Text style={s.securityBody}>
              {t("auth.securityBody")}
            </Text>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  keyboard: { flex: 1 },
  page: { width: "100%", maxWidth: 620, alignSelf: "center", flex: 1, paddingHorizontal: 24, paddingTop: 18, paddingBottom: 30, justifyContent: "center" },
  back: { alignSelf: "flex-start", paddingVertical: 12, marginBottom: 24 },
  backText: { color: C.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1.3 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 30 },
  brandLogo: { width: 48, height: 48 },
  brand: { color: C.text, fontSize: 19, fontWeight: "900", letterSpacing: 3 },
  orange: { color: C.orange },
  eyebrow: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 1.8, marginBottom: 13 },
  title: { color: C.text, fontSize: 35, fontWeight: "900", letterSpacing: -1.2 },
  subtitle: { color: C.muted, fontSize: 13, lineHeight: 21, marginTop: 10, marginBottom: 25, maxWidth: 470 },
  form: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 18, gap: 17 },
  field: { gap: 8 },
  label: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 1.2 },
  input: { minHeight: 50, color: C.text, backgroundColor: C.bg, borderWidth: 1, borderColor: C.border, paddingHorizontal: 13, fontSize: 14 },
  error: { color: C.red, fontSize: 12, lineHeight: 18 },
  notice: { color: C.green, fontSize: 12, lineHeight: 18 },
  submit: { minHeight: 52, backgroundColor: C.orange, alignItems: "center", justifyContent: "center", marginTop: 3 },
  submitText: { color: C.bg, fontSize: 11, fontWeight: "900", letterSpacing: 1.1 },
  pressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
  disabled: { opacity: 0.55 },
  switch: { alignItems: "center", paddingVertical: 7 },
  switchText: { color: C.muted, fontSize: 11 },
  switchAccent: { color: C.orange, fontWeight: "900" },
  security: { marginTop: 26, borderLeftWidth: 2, borderLeftColor: C.orange, paddingLeft: 13, gap: 7 },
  securityTitle: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 1.2 },
  securityBody: { color: C.muted, fontSize: 10, lineHeight: 16 },
});
