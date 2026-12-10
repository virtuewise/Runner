import React, { useEffect, useState } from "react";
import { ActivityIndicator, Linking, SafeAreaView, StyleSheet, Text, TextInput, Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import { runnerSupabaseAuth } from "../../src/mobile/supabase-auth.ts";

const C = { bg: "#FEFAE0", surface: "#F5F0D8", border: "#C8C9AD", text: "#283618", muted: "#606C38", orange: "#606C38", red: "#A33C32", green: "#606C38" };

export default function PasswordRecoveryScreen() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let handling = false;
    const complete = (url: string | null | undefined) => {
      if (!url || !active || handling) return;
      handling = true;
      void runnerSupabaseAuth.completePasswordRecovery(url)
        .then(() => { if (active) setReady(true); })
        .catch(cause => { if (active) setError(cause instanceof Error ? cause.message.replaceAll("_", " ").slice(0, 180) : "RECOVERY_LINK_INVALID"); });
    };
    void Linking.getInitialURL().then(complete).catch(() => setError("RECOVERY_LINK_UNAVAILABLE"));
    const subscription = Linking.addEventListener("url", event => complete(event.url));
    return () => { active = false; subscription.remove(); };
  }, []);

  const submit = async () => {
    if (busy || !ready) return;
    if (password !== confirm) { setError("The passwords do not match."); return; }
    setBusy(true);
    setError(null);
    try {
      await runnerSupabaseAuth.updatePassword(password);
      setNotice("Your password has been updated. Your account is ready to use.");
      setTimeout(() => router.replace("/operations"), 900);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message.replaceAll("_", " ").slice(0, 180) : "PASSWORD_UPDATE_FAILED");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <View style={s.page}>
        <Text style={s.brand}>RUNNER<Text style={{ color: C.orange }}>.</Text></Text>
        <Text style={s.eyebrow}>ACCOUNT SECURITY</Text>
        <Text style={s.title}>Reset your password.</Text>
        <Text style={s.subtitle}>Use a new password to secure your Runner account.</Text>
        {!ready && !error && <View style={s.loading}><ActivityIndicator color={C.orange} /><Text style={s.muted}>Verifying your secure recovery link…</Text></View>}
        {ready && <View style={s.form}>
          <Text style={s.label}>NEW PASSWORD</Text>
          <TextInput value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" maxLength={128} placeholder="At least 8 characters" placeholderTextColor={C.muted} style={s.input} editable={!busy} />
          <Text style={s.label}>CONFIRM PASSWORD</Text>
          <TextInput value={confirm} onChangeText={setConfirm} secureTextEntry autoComplete="new-password" textContentType="newPassword" maxLength={128} placeholder="Enter it again" placeholderTextColor={C.muted} style={s.input} editable={!busy} />
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit()} style={s.submit}>
            {busy ? <ActivityIndicator color={C.bg} /> : <Text style={s.submitText}>UPDATE PASSWORD ↗</Text>}
          </Pressable>
        </View>}
        {error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        {notice && <Text accessibilityLiveRegion="polite" style={s.notice}>{notice}</Text>}
        <Pressable accessibilityRole="button" onPress={() => router.replace("/auth")} style={s.back}><Text style={s.muted}>RETURN TO SIGN IN</Text></Pressable>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  page: { flex: 1, width: "100%", maxWidth: 620, alignSelf: "center", justifyContent: "center", padding: 24, gap: 14 },
  brand: { color: C.text, fontSize: 20, fontWeight: "900", letterSpacing: 3, marginBottom: 24 },
  eyebrow: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 1.8 },
  title: { color: C.text, fontSize: 34, fontWeight: "900", letterSpacing: -1 },
  subtitle: { color: C.muted, fontSize: 13, lineHeight: 21, marginBottom: 12 },
  form: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 18, gap: 12 },
  label: { color: C.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1.2 },
  input: { minHeight: 50, color: C.text, backgroundColor: C.bg, borderWidth: 1, borderColor: C.border, paddingHorizontal: 13, fontSize: 14, marginBottom: 7 },
  submit: { minHeight: 52, backgroundColor: C.orange, alignItems: "center", justifyContent: "center", marginTop: 8 },
  submitText: { color: C.bg, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  loading: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 20 },
  muted: { color: C.muted, fontSize: 11 },
  error: { color: C.red, fontSize: 12, lineHeight: 18 },
  notice: { color: C.green, fontSize: 12, lineHeight: 18 },
  back: { alignSelf: "flex-start", paddingVertical: 18 },
});
