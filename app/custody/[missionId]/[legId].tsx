import React, { useEffect, useState } from "react";
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { CustodyChallenge } from "../../../src/domain/mission/custody.ts";
import {
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
} from "../../../src/api/operations-runtime.ts";

type Purpose = "pickup" | "relay_handover" | "final_delivery";
const C = {
  bg: "#FEFAE0", surface: "#F5F0D8", border: "#C8C9AD",
  text: "#283618", muted: "#606C38", orange: "#606C38",
  orangeSoft: "#E5E8D4", green: "#606C38", red: "#A33C32",
};

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function timeLabel(value: string | undefined): string {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not available"
    : date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function errorLabel(error: unknown): string {
  if (error && typeof error === "object" && "code" in error &&
      typeof error.code === "string") return error.code.replaceAll("_", " ");
  if (error instanceof Error) return error.message;
  return "The custody service could not complete this request.";
}

export default function CustodyHandoverScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    missionId: string;
    legId: string;
    receivingLegId?: string;
  }>();
  const missionId = firstParam(params.missionId);
  const legId = firstParam(params.legId);
  const receivingLegId = firstParam(params.receivingLegId);

  const [sessionReady, setSessionReady] = useState(hasRunnerOperationsSession());
  const [purpose, setPurpose] = useState<Purpose>("pickup");
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<CustodyChallenge | null>(null);
  const [challengeId, setChallengeId] = useState("");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => subscribeRunnerOperationsSession(() => {
    setSessionReady(hasRunnerOperationsSession());
    // Never carry a one-time token across sign-out or account changes.
    setChallenge(null);
    setChallengeId("");
    setToken("");
    setShowToken(false);
  }), []);

  useEffect(() => {
    if (!challenge || challenge.status !== "pending" || !token) return;
    const expiresAt = Date.parse(challenge.expiresAt);
    if (!Number.isFinite(expiresAt)) {
      setToken("");
      setShowToken(false);
      return;
    }
    const delay = Math.max(0, expiresAt - Date.now());
    const expiryTimer = setTimeout(() => {
      setToken("");
      setShowToken(false);
      setMessage("The custody challenge has expired. Issue a new challenge before attempting the handover.");
    }, delay);
    return () => clearTimeout(expiryTimer);
  }, [challenge?.expiresAt, challenge?.status, token]);

  const issue = async () => {
    const client = getRunnerOperationsClient();
    if (!client || !missionId || !legId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await client.issueCustodyChallenge({
        missionId,
        legId,
        purpose,
        ...(purpose === "relay_handover" && receivingLegId ? { receivingLegId } : {}),
        ttlSeconds: 300,
      });
      setChallenge(result.challenge);
      setChallengeId(result.challenge.id);
      setToken(result.token);
      setShowToken(false);
      setMessage("Challenge issued. The one-time token is shown only in this session. Deliver it to the receiving party through an approved secure channel.");
    } catch (cause) {
      setError(errorLabel(cause));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    const client = getRunnerOperationsClient();
    if (!client || !challengeId.trim() || !token.trim()) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await client.confirmCustodyChallenge(challengeId.trim(), token.trim());
      setChallenge(result.challenge);
      setToken("");
      setShowToken(false);
      setMessage(result.challenge.status === "confirmed"
        ? "Both parties have confirmed. The custody handover is complete."
        : "Your confirmation is recorded. The handover remains pending until the other authenticated party confirms.");
    } catch (cause) {
      setError(errorLabel(cause));
    } finally {
      setBusy(false);
    }
  };

  const pending = challenge?.status === "pending";

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <View style={s.topbar}>
          <Pressable accessibilityRole="button" onPress={() => router.back()} style={s.back}>
            <Text style={s.backText}>← MISSION</Text>
          </Pressable>
          <Text style={s.brand}>RUNNER<Text style={s.orange}>.</Text></Text>
        </View>

        <View style={s.heading}>
          <Text style={s.eyebrow}>VERIFIABLE CUSTODY / LEG HANDOVER</Text>
          <Text style={s.title}>MAKE THE HANDOFF COUNT.</Text>
          <Text style={s.subtitle}>
            A handover is complete only when both authenticated participants confirm the same short-lived challenge.
          </Text>
        </View>

        {!sessionReady ? (
          <Notice title="AUTHENTICATED SESSION REQUIRED" body="Connect the approved identity provider before issuing or confirming a custody challenge." alert />
        ) : (
          <>
            <View style={s.context}>
              <Text style={s.contextLabel}>MISSION</Text>
              <Text style={s.contextValue}>{missionId ?? "Missing mission identifier"}</Text>
              <Text style={s.contextLabel}>RELEASING LEG</Text>
              <Text style={s.contextValue}>{legId ?? "Missing leg identifier"}</Text>
              {receivingLegId ? (
                <>
                  <Text style={s.contextLabel}>NEXT RELAY LEG</Text>
                  <Text style={s.contextValue}>{receivingLegId}</Text>
                </>
              ) : null}
            </View>

            <View style={s.panel}>
              <Text style={s.panelTitle}>1 / ISSUE A CHALLENGE</Text>
              <Text style={s.subtitle}>Choose the custody event. The server verifies your role, mission assignment and both participants.</Text>
              <View style={s.purposes}>
                <PurposeButton label="PICKUP" active={purpose === "pickup"} onPress={() => setPurpose("pickup")} />
                <PurposeButton label="RELAY HANDOVER" active={purpose === "relay_handover"} disabled={!receivingLegId} onPress={() => setPurpose("relay_handover")} />
                <PurposeButton label="FINAL DELIVERY" active={purpose === "final_delivery"} onPress={() => setPurpose("final_delivery")} />
              </View>
              {!receivingLegId ? <Text style={s.small}>Relay handover is available only when a receiving leg exists.</Text> : null}
              <Pressable accessibilityRole="button" disabled={busy || pending || !missionId || !legId} onPress={() => void issue()} style={[s.primaryButton, (busy || pending || !missionId || !legId) && s.disabled]}>
                <Text style={s.primaryText}>{busy ? "WORKING…" : pending ? "CHALLENGE ALREADY PENDING" : "ISSUE 5-MINUTE CHALLENGE ↗"}</Text>
              </Pressable>
              {challenge ? (
                <View style={s.challengeBox}>
                  <View style={s.cardTop}>
                    <Text style={s.contextLabel}>CHALLENGE STATUS</Text>
                    <Text style={[s.challengeStatus, challenge.status === "confirmed" ? s.success : null]}>{challenge.status.toUpperCase()}</Text>
                  </View>
                  <Text style={s.contextLabel}>CHALLENGE ID</Text>
                  <Text selectable style={s.tokenText}>{challenge.id}</Text>
                  <Text style={s.small}>EXPIRES {timeLabel(challenge.expiresAt)}</Text>
                  {challenge.status === "pending" && token ? (
                    <>
                      <Text style={s.contextLabel}>ONE-TIME TOKEN · SECRET</Text>
                      <TextInput
                        accessibilityLabel="One-time custody token"
                        value={token}
                        onChangeText={setToken}
                        secureTextEntry={!showToken}
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={s.input}
                      />
                      <Pressable accessibilityRole="button" onPress={() => setShowToken(value => !value)} style={s.reveal}>
                        <Text style={s.revealText}>{showToken ? "HIDE TOKEN" : "REVEAL TOKEN"}</Text>
                      </Pressable>
                    </>
                  ) : null}
                </View>
              ) : null}
            </View>

            <View style={s.panel}>
              <Text style={s.panelTitle}>2 / CONFIRM YOUR SIDE</Text>
              <Text style={s.subtitle}>Both parties must sign in to their own Runner account and confirm with the challenge ID and one-time token.</Text>
              <Text style={s.contextLabel}>CHALLENGE ID</Text>
              <TextInput
                accessibilityLabel="Custody challenge identifier"
                value={challengeId}
                onChangeText={setChallengeId}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="Enter challenge ID"
                placeholderTextColor={C.muted}
                style={s.input}
              />
              <Text style={s.contextLabel}>ONE-TIME TOKEN</Text>
              <TextInput
                accessibilityLabel="Custody confirmation token"
                value={token}
                onChangeText={setToken}
                secureTextEntry={!showToken}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="Enter one-time token"
                placeholderTextColor={C.muted}
                style={s.input}
              />
              <Pressable accessibilityRole="button" onPress={() => setShowToken(value => !value)} style={s.reveal}>
                <Text style={s.revealText}>{showToken ? "HIDE TOKEN" : "REVEAL TOKEN"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={busy || !challengeId.trim() || !token.trim()} onPress={() => void confirm()} style={[s.primaryButton, (busy || !challengeId.trim() || !token.trim()) && s.disabled]}>
                <Text style={s.primaryText}>{busy ? "CONFIRMING…" : "CONFIRM CUSTODY ↗"}</Text>
              </Pressable>
            </View>
          </>
        )}

        {message ? <Notice title="CUSTODY UPDATE" body={message} success /> : null}
        {error ? <Notice title="CUSTODY REQUEST FAILED" body={error} alert /> : null}

        <View style={s.security}>
          <Text style={s.securityTitle}>KEEP THE TOKEN PRIVATE</Text>
          <Text style={s.subtitle}>
            This screen does not send tokens by SMS, email or public chat. Use only an approved secure delivery channel or an in-person handover. Never share a screenshot or store the token in notes. QR scanning and secure in-app delivery are not enabled in this build.
          </Text>
          <Text style={s.small}>TOKEN LIVES IN SCREEN MEMORY ONLY · 5-MINUTE DEFAULT TTL · BOTH PARTIES MUST AUTHENTICATE</Text>
        </View>

        <View style={s.footer}>
          <Text style={s.footerBrand}>RUNNER® / CHAIN OF CUSTODY</Text>
          <Text style={s.small}>Every transfer creates an auditable event. A challenge alone is not proof of a completed handover.</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function PurposeButton(props: { label: string; active: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: props.active, disabled: props.disabled }} disabled={props.disabled} onPress={props.onPress} style={[s.purposeButton, props.active && s.purposeActive, props.disabled && s.disabled]}>
      <Text style={[s.purposeText, props.active && s.purposeTextActive]}>{props.label}</Text>
    </Pressable>
  );
}

function Notice(props: { title: string; body: string; alert?: boolean; success?: boolean }) {
  return (
    <View style={[s.notice, props.alert && s.noticeAlert, props.success && s.noticeSuccess]}>
      <Text style={[s.noticeTitle, props.alert && s.alert, props.success && s.success]}>{props.title}</Text>
      <Text style={s.subtitle}>{props.body}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  page: { paddingHorizontal: 22, paddingBottom: 44, maxWidth: 760, width: "100%", alignSelf: "center" },
  topbar: { minHeight: 72, flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: 1, borderBottomColor: C.border },
  back: { paddingVertical: 10, paddingRight: 14 },
  backText: { color: C.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  brand: { color: C.text, fontSize: 17, fontWeight: "900", letterSpacing: 2 },
  orange: { color: C.orange },
  heading: { paddingTop: 36, paddingBottom: 26, gap: 10 },
  eyebrow: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 2 },
  title: { color: C.text, fontSize: 30, lineHeight: 36, fontWeight: "900", letterSpacing: -1 },
  subtitle: { color: C.muted, fontSize: 11, lineHeight: 19 },
  context: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 16, gap: 7, marginBottom: 14 },
  contextLabel: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 1.1, marginTop: 5 },
  contextValue: { color: C.text, fontSize: 10, fontWeight: "700" },
  panel: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 18, gap: 13, marginBottom: 14 },
  panelTitle: { color: C.text, fontSize: 12, fontWeight: "900", letterSpacing: 1.1 },
  purposes: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  purposeButton: { paddingHorizontal: 11, paddingVertical: 10, borderWidth: 1, borderColor: C.border },
  purposeActive: { borderColor: C.orange, backgroundColor: C.orangeSoft },
  purposeText: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 0.7 },
  purposeTextActive: { color: C.orange },
  primaryButton: { backgroundColor: C.orange, paddingHorizontal: 14, paddingVertical: 14, alignItems: "center", marginTop: 2 },
  primaryText: { color: "#111", fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  disabled: { opacity: 0.4 },
  challengeBox: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 13, gap: 8 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  challengeStatus: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  success: { color: C.green },
  tokenText: { color: C.text, fontSize: 11, fontWeight: "800", letterSpacing: 0.3 },
  input: { minHeight: 46, borderWidth: 1, borderColor: C.border, backgroundColor: C.bg, color: C.text, paddingHorizontal: 12, paddingVertical: 10, fontSize: 12 },
  reveal: { alignSelf: "flex-start", paddingVertical: 6 },
  revealText: { color: C.orange, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  small: { color: C.muted, fontSize: 8, lineHeight: 15, letterSpacing: 0.3 },
  notice: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 16, gap: 9, marginBottom: 12 },
  noticeAlert: { borderColor: C.red },
  noticeSuccess: { borderColor: C.green },
  noticeTitle: { color: C.orange, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  alert: { color: C.red },
  security: { backgroundColor: C.orangeSoft, borderWidth: 1, borderColor: C.orange, padding: 16, gap: 9, marginTop: 8 },
  securityTitle: { color: C.orange, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  footer: { borderTopWidth: 1, borderTopColor: C.border, marginTop: 30, paddingTop: 16, gap: 7 },
  footerBrand: { color: C.text, fontSize: 9, fontWeight: "900", letterSpacing: 1.2 },
});
