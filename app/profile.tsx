import React, { useEffect, useState } from "react";
import { Image, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import runnerIcon from "../assets/runner-icon.png";
import { runnerSupabaseAuth } from "../src/mobile/supabase-auth.ts";
import {
  getRunnerProfile,
  requestRunnerAgenda,
  updateRunnerEmail,
  updateRunnerProfile,
  uploadRunnerAvatar,
  type RunnerAgenda,
  type RunnerProfile,
} from "../src/mobile/runner-profile.ts";
import { RunnerTheme } from "../src/ui/theme/runner-design-system.ts";
import { RunnerButton, RunnerCard, RunnerNotice, RunnerStatusBadge, RunnerTopBar } from "../src/ui/components/index.ts";

const agendas: readonly { readonly value: RunnerAgenda; readonly label: string }[] = [
  { value: "requester", label: "REQUESTER" },
  { value: "runner", label: "RUNNER" },
  { value: "dispatcher", label: "DISPATCH" },
  { value: "trust_operator", label: "TRUST" },
];

function getSignedInUser() {
  const state = runnerSupabaseAuth.getState();
  return state.status === "signed_in" ? state.user : null;
}

type ScreenState = "loading" | "ready" | "error";

export default function ProfileScreen() {
  const router = useRouter();
  const [profile, setProfile] = useState<RunnerProfile | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [locale, setLocale] = useState("en");
  const [notifications, setNotifications] = useState(true);
  const [agenda, setAgenda] = useState<RunnerAgenda>("requester");
  const [state, setState] = useState<ScreenState>("loading");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const signedInUser = getSignedInUser();

  const load = async () => {
    setState("loading");
    setError(null);
    try {
      const next = await getRunnerProfile();
      setProfile(next);
      setDisplayName(next.displayName ?? "");
      setPhone(next.phone ?? "");
      setLocale(next.preferredLocale);
      setNotifications(next.preferences.notifications !== false);
      setAgenda(next.roleRequest?.requestedRole ?? "requester");
      const state = runnerSupabaseAuth.getState();
      setEmail(state.status === "signed_in" ? state.user.email ?? "" : "");
      setState("ready");
    } catch (cause) {
      setState("error");
      setError(cause instanceof Error ? cause.message : "PROFILE_LOAD_FAILED");
    }
  };

  useEffect(() => { void load(); }, []);

  const save = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const next = await updateRunnerProfile({ displayName, phone, preferredLocale: locale, preferences: { notifications } });
      setProfile(next);
      setNotice("PROFILE SAVED · SERVER CONFIRMED");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "PROFILE_SAVE_FAILED");
    } finally { setBusy(false); }
  };

  const changeEmail = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      await updateRunnerEmail(email);
      setNotice("EMAIL CHANGE REQUESTED · CHECK BOTH INBOXES TO CONFIRM");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "PROFILE_EMAIL_UPDATE_FAILED");
    } finally { setBusy(false); }
  };

  const changeAgenda = async (next: RunnerAgenda) => {
    setAgenda(next); setBusy(true); setError(null); setNotice(null);
    try {
      await requestRunnerAgenda(next);
      setNotice("ROLE REQUEST SUBMITTED · PRIVILEGED ACCESS IS NOT GRANTED UNTIL REVIEW");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "PROFILE_ROLE_REQUEST_FAILED");
    } finally { setBusy(false); }
  };

  const pickAvatar = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { setError("PHOTO_LIBRARY_PERMISSION_REQUIRED"); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85, allowsEditing: true, aspect: [1, 1] });
    if (result.canceled || !result.assets[0]) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const asset = result.assets[0];
      setProfile(await uploadRunnerAvatar({ uri: asset.uri, ...(asset.mimeType ? { mimeType: asset.mimeType } : {}) }));
      setNotice("PROFILE PHOTO UPLOADED · PRIVATE ACCOUNT STORAGE");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "PROFILE_AVATAR_UPLOAD_FAILED");
    } finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
        <RunnerTopBar logoSource={runnerIcon} backLabel="FIELD CONSOLE" onBack={() => router.replace("/operations")} statusLabel={state === "ready" ? "PROFILE SYNCED" : state.toUpperCase()} statusActive={state === "ready"} />
        <View style={s.heading}><Text style={s.eyebrow}>ACCOUNT CONTROL PLANE</Text><Text style={s.title}>Your Runner identity</Text><Text style={s.subtitle}>Own your contact details, operating preferences, and requested agenda. Operational authorization remains server-controlled.</Text></View>
        {state === "loading" ? <RunnerCard><Text style={s.cardTitle}>LOADING AUTHORITATIVE PROFILE…</Text></RunnerCard> : null}
        {state === "error" ? <RunnerNotice title="PROFILE UNAVAILABLE" body={error ?? "The profile service did not respond."} tone="danger" action={<RunnerButton label="RETRY SYNC ↻" compact variant="secondary" onPress={() => void load()} />} /> : null}
        {state === "ready" && profile ? <>
          <RunnerCard style={s.identityCard}>
            <Pressable accessibilityRole="button" onPress={() => void pickAvatar()} style={s.avatarButton}>
              {profile.avatarUrl ? <Image source={{ uri: profile.avatarUrl }} style={s.avatar} /> : <Image source={runnerIcon} style={s.avatar} />}
              <View style={s.avatarOverlay}><Text style={s.avatarOverlayText}>CHANGE PHOTO</Text></View>
            </Pressable>
            <View style={s.identityCopy}><Text style={s.cardTitle}>{displayName || "Runner account"}</Text><Text style={s.muted}>{email}</Text><RunnerStatusBadge label={`ACTIVE ROLE · ${signedInUser?.runnerRole ?? "requester"}`} tone="accent" /></View>
          </RunnerCard>
          <RunnerCard style={s.formCard}>
            <Text style={s.cardTitle}>IDENTITY DETAILS</Text>
            <Field label="DISPLAY NAME" value={displayName} onChangeText={setDisplayName} maxLength={80} />
            <Field label="PHONE NUMBER" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={32} />
            <Field label="PREFERRED LOCALE" value={locale} onChangeText={setLocale} maxLength={35} />
            <RunnerButton label="SAVE PROFILE" busy={busy} onPress={() => void save()} />
          </RunnerCard>
          <RunnerCard style={s.formCard}>
            <Text style={s.cardTitle}>EMAIL SECURITY</Text><Text style={s.muted}>Supabase sends a confirmation before the new address becomes active.</Text>
            <Field label="ACCOUNT EMAIL" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" maxLength={254} />
            <RunnerButton label="REQUEST EMAIL CHANGE" variant="secondary" busy={busy} onPress={() => void changeEmail()} />
          </RunnerCard>
          <RunnerCard style={s.formCard}>
            <Text style={s.cardTitle}>OPERATING PREFERENCES</Text>
            <Pressable accessibilityRole="switch" accessibilityState={{ checked: notifications }} onPress={() => setNotifications(value => !value)} style={s.preferenceRow}><View style={[s.switch, notifications ? s.switchOn : null]}><View style={s.switchKnob} /></View><View style={{ flex: 1 }}><Text style={s.preferenceTitle}>MISSION ALERTS</Text><Text style={s.muted}>Receive time-sensitive dispatch and custody notifications.</Text></View></Pressable>
          </RunnerCard>
          <RunnerCard style={s.formCard}>
            <Text style={s.cardTitle}>ROLE AGENDA</Text><Text style={s.muted}>Choose the work you want to request. A trusted review is required for Dispatcher, Trust, or Runner authorization.</Text>
            <View style={s.agendaRow}>{agendas.map(item => <Pressable key={item.value} disabled={busy} onPress={() => void changeAgenda(item.value)} style={[s.agenda, agenda === item.value ? s.agendaActive : null]}><Text style={[s.agendaText, agenda === item.value ? s.agendaTextActive : null]}>{item.label}</Text></Pressable>)}</View>
            {profile.roleRequests.length ? profile.roleRequests.map(item => <Text key={item.requestedRole} style={s.requestState}>{item.requestedRole.replaceAll("_", " ").toUpperCase()} · {item.status.toUpperCase()}</Text>) : <Text style={s.muted}>No additional role requests yet.</Text>}
          </RunnerCard>
        </> : null}
        {notice ? <RunnerNotice title="SERVER CONFIRMATION" body={notice} tone="live" /> : null}
        {error && state !== "error" ? <RunnerNotice title="ACTION BLOCKED" body={error} tone="danger" /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Field(props: { readonly label: string; readonly value: string; readonly onChangeText: (value: string) => void; readonly maxLength: number; readonly keyboardType?: "default" | "email-address" | "phone-pad"; readonly autoCapitalize?: "none" | "sentences" | "words" }) {
  return <View style={s.field}><Text style={s.label}>{props.label}</Text><TextInput value={props.value} onChangeText={props.onChangeText} maxLength={props.maxLength} keyboardType={props.keyboardType} autoCapitalize={props.autoCapitalize} style={s.input} placeholderTextColor={RunnerTheme.color.textSecondary} /></View>;
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas }, page: { width: "100%", maxWidth: 760, alignSelf: "center", paddingHorizontal: 20, paddingBottom: 48, gap: 14 }, heading: { paddingTop: 10, gap: 8 }, eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.6 }, title: { color: RunnerTheme.color.text, fontSize: 32, lineHeight: 38, fontWeight: "900" }, subtitle: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 20 }, cardTitle: { color: RunnerTheme.color.text, fontSize: 14, fontWeight: "900", letterSpacing: 0.8 }, muted: { color: RunnerTheme.color.textSecondary, fontSize: 12, lineHeight: 18 }, identityCard: { flexDirection: "row", alignItems: "center", gap: 16 }, identityCopy: { flex: 1, gap: 8 }, avatarButton: { width: 92, height: 92, borderRadius: 46, overflow: "hidden", position: "relative", backgroundColor: RunnerTheme.color.surfaceRaised }, avatar: { width: "100%", height: "100%" }, avatarOverlay: { position: "absolute", left: 0, right: 0, bottom: 0, paddingVertical: 5, backgroundColor: "rgba(40,54,24,0.8)" }, avatarOverlayText: { color: RunnerTheme.color.canvas, textAlign: "center", fontSize: 8, fontWeight: "900" }, formCard: { gap: 14 }, field: { gap: 7 }, label: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 1 }, input: { minHeight: 48, color: RunnerTheme.color.text, backgroundColor: RunnerTheme.color.canvas, borderWidth: 1, borderColor: RunnerTheme.color.lineStrong, borderRadius: RunnerTheme.radius.control, paddingHorizontal: 13, fontSize: 15 }, preferenceRow: { flexDirection: "row", alignItems: "center", gap: 12 }, preferenceTitle: { color: RunnerTheme.color.text, fontSize: 11, fontWeight: "900", letterSpacing: 0.8 }, switch: { width: 44, height: 26, borderRadius: 14, padding: 3, justifyContent: "center", backgroundColor: RunnerTheme.color.lineStrong }, switchOn: { backgroundColor: RunnerTheme.color.live }, switchKnob: { width: 20, height: 20, borderRadius: 10, backgroundColor: RunnerTheme.color.canvas }, agendaRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, agenda: { minHeight: 38, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: RunnerTheme.color.line, borderRadius: RunnerTheme.radius.pill, backgroundColor: RunnerTheme.color.surfaceRaised }, agendaActive: { backgroundColor: RunnerTheme.color.signal, borderColor: RunnerTheme.color.signal }, agendaText: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 0.8 }, agendaTextActive: { color: RunnerTheme.color.canvas }, requestState: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 0.8 },
});
