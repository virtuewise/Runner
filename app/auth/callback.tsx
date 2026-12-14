import React, { useEffect, useState } from "react";
import { ActivityIndicator, Linking, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import runnerIcon from "../../assets/runner-icon.png";
import { runnerSupabaseAuth } from "../../src/mobile/supabase-auth.ts";
import { RunnerTheme } from "../../src/ui/theme/runner-design-system.ts";
import { RunnerButton, RunnerCard, RunnerNotice, RunnerTopBar } from "../../src/ui/components/index.ts";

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
        .catch(cause => {
          if (active) setError(cause instanceof Error ? cause.message.replaceAll("_", " ").slice(0, 180) : "RECOVERY LINK INVALID");
        });
    };
    void Linking.getInitialURL().then(complete).catch(() => setError("RECOVERY LINK UNAVAILABLE"));
    const subscription = Linking.addEventListener("url", event => complete(event.url));
    return () => { active = false; subscription.remove(); };
  }, []);

  const submit = async () => {
    if (busy || !ready) return;
    if (password.length < 8) {
      setError("Use a password with at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await runnerSupabaseAuth.updatePassword(password);
      setNotice("Your password has been updated. Your account is ready to use.");
      setTimeout(() => router.replace("/operations"), 900);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message.replaceAll("_", " ").slice(0, 180) : "PASSWORD UPDATE FAILED");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <RunnerTopBar logoSource={runnerIcon} backLabel="SIGN IN" onBack={() => router.replace("/auth")} />

        <View style={s.heading}>
          <Text style={s.eyebrow}>ACCOUNT SECURITY</Text>
          <Text style={s.title}>Reset your password.</Text>
          <Text style={s.subtitle}>Choose a new password to regain access to your Runner account.</Text>
        </View>

        {!ready && !error ? (
          <RunnerCard style={s.loadingRow}>
            <ActivityIndicator color={RunnerTheme.color.signal} />
            <Text style={s.muted}>Verifying your secure recovery link…</Text>
          </RunnerCard>
        ) : null}

        {ready ? (
          <RunnerCard style={s.form}>
            <Text style={s.label}>NEW PASSWORD</Text>
            <TextInput
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              maxLength={128}
              placeholder="At least 8 characters"
              placeholderTextColor={RunnerTheme.color.textSecondary}
              style={s.input}
              editable={!busy}
            />
            <Text style={s.label}>CONFIRM PASSWORD</Text>
            <TextInput
              value={confirm}
              onChangeText={setConfirm}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              maxLength={128}
              placeholder="Enter it again"
              placeholderTextColor={RunnerTheme.color.textSecondary}
              style={s.input}
              editable={!busy}
            />
            <RunnerButton
              label="UPDATE PASSWORD ↗"
              busy={busy}
              onPress={() => void submit()}
            />
          </RunnerCard>
        ) : null}

        {error ? <RunnerNotice title="RECOVERY FAILED" body={error} tone="danger" /> : null}
        {notice ? <RunnerNotice title="PASSWORD UPDATED" body={notice} tone="live" /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  page: { width: "100%", maxWidth: 620, alignSelf: "center", paddingHorizontal: 20, paddingBottom: 40, gap: 18 },
  heading: { paddingTop: 12, gap: 8 },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.8 },
  title: { color: RunnerTheme.color.text, fontSize: 32, fontWeight: "900", letterSpacing: -1 },
  subtitle: { color: RunnerTheme.color.textSecondary, fontSize: 14, lineHeight: 21 },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  form: { gap: 12 },
  label: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 1.1 },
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
  muted: { color: RunnerTheme.color.textSecondary, fontSize: 13 },
});
