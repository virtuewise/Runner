import React, { useState } from "react";
import {
  ActivityIndicator,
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
import { useRunnerLanguage } from "../src/i18n/runner-language.tsx";

type Mode = "sign_in" | "sign_up";

const C = {
  bg: "#080B10",
  surface: "#101720",
  border: "#263443",
  text: "#F4F7FA",
  muted: "#93A1AF",
  orange: "#FF7138",
  red: "#FF8878",
  green: "#78D6A5",
};

function friendlyError(value: unknown): string {
  const message = value instanceof Error ? value.message : "AUTHENTICATION_FAILED";
  if (/invalid login credentials/i.test(message)) return "Email or password is incorrect.";
  if (/user already registered/i.test(message)) return "An account already exists for this email. Sign in instead.";
  if (/email not confirmed/i.test(message)) return "Confirm your email before signing in.";
  if (/password/i.test(message) && /length|weak/i.test(message)) return "Choose a stronger password with at least 8 characters.";
  if (message === "SUPABASE_AUTH_NOT_CONFIGURED") return "Identity service is not configured on this build.";
  if (message === "RUNNER_API_NOT_CONFIGURED") return "Your account is authenticated, but Runner's live operations API is not configured for this build. No mission operations were started.";
  if (message.startsWith("RUNNER_API_URL_")) return "Runner's operations API address is invalid. Contact the release operator before using live services.";
  return message.replaceAll("_", " ").slice(0, 180);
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
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === "sign_up") {
        const session = await runnerSupabaseAuth.signUp(email, password, name);
        if (!session) {
          setNotice("Your account request was received. Check your email for the confirmation link, then return here to sign in.");
          setMode("sign_in");
          setPassword("");
          return;
        }
        await connectRunnerIdentity(session);
      } else {
        const session = await runnerSupabaseAuth.signIn(email, password);
        await connectRunnerIdentity(session);
      }
      router.replace("/operations");
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView style={s.keyboard} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={s.page}>
          <Pressable accessibilityRole="button" onPress={() => router.replace("/")} style={s.back}>
            <Text style={s.backText}>← RUNNER HOME</Text>
          </Pressable>
          <View style={s.brandRow}>
            <View style={s.mark}><View style={s.markCore} /></View>
            <Text style={s.brand}>RUNNER<Text style={s.orange}>.</Text></Text>
          </View>
          <Text style={s.eyebrow}>SECURE IDENTITY · SUPABASE AUTH</Text>
          <Text style={s.title}>{t(mode === "sign_in" ? "auth.signIn" : "auth.signUp")}</Text>
          <Text style={s.subtitle}>
            {mode === "sign_in"
              ? "Sign in to access your Runner account and authorized operations."
              : "Create your account. Your identity is verified by Runner's authentication provider."}
          </Text>

          <View style={s.form}>
            {mode === "sign_up" && (
              <View style={s.field}>
                <Text style={s.label}>{t("auth.fullName")}</Text>
                <TextInput value={name} onChangeText={setName} placeholder="Your name" placeholderTextColor={C.muted}
                  autoCapitalize="words" autoComplete="name" maxLength={80} style={s.input} editable={!busy} />
              </View>
            )}
            <View style={s.field}>
              <Text style={s.label}>{t("auth.email")}</Text>
              <TextInput value={email} onChangeText={setEmail} placeholder="you@example.com" placeholderTextColor={C.muted}
                keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email"
                textContentType="emailAddress" maxLength={254} style={s.input} editable={!busy} />
            </View>
            <View style={s.field}>
              <Text style={s.label}>{t("auth.password")}</Text>
              <TextInput value={password} onChangeText={setPassword} placeholder="At least 8 characters"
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
                  .then(() => setNotice("If an account exists for that email, a password recovery link is on its way. Check your inbox."))
                  .catch(cause => setError(friendlyError(cause)))
                  .finally(() => setRecoveryBusy(false));
              }} style={s.switch}>
                <Text style={s.switchText}>{recoveryBusy ? "SENDING RECOVERY EMAIL…" : "Forgot your password?"}</Text>
              </Pressable>
            )}

            <Pressable accessibilityRole="button" disabled={busy} onPress={() => {
              setMode(mode === "sign_in" ? "sign_up" : "sign_in");
              setError(null);
              setNotice(null);
            }} style={s.switch}>
              <Text style={s.switchText}>
                {mode === "sign_in" ? "New to Runner? " : "Already have an account? "}
                <Text style={s.switchAccent}>{mode === "sign_in" ? "Create an account" : "Sign in"}</Text>
              </Text>
            </Pressable>
          </View>

          <View style={s.security}>
            <Text style={s.securityTitle}>YOUR IDENTITY STAYS PROTECTED</Text>
            <Text style={s.securityBody}>
              Refresh credentials are stored in device-protected secure storage. Access tokens stay in memory and are refreshed when needed. Runner never embeds a service-role key in the mobile app.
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
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 36 },
  mark: { width: 23, height: 23, borderWidth: 2, borderColor: C.orange, transform: [{ rotate: "45deg" }], alignItems: "center", justifyContent: "center" },
  markCore: { width: 7, height: 7, backgroundColor: C.orange },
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
