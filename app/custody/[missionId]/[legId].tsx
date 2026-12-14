import React, { useEffect, useState } from "react";
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import runnerIcon from "../../../assets/runner-icon.png";
import type { CustodyChallenge } from "../../../src/domain/mission/custody.ts";
import {
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
} from "../../../src/api/operations-runtime.ts";
import { RunnerTheme } from "../../../src/ui/theme/runner-design-system.ts";
import {
  RunnerButton,
  RunnerCard,
  RunnerNotice,
  RunnerStatusBadge,
  RunnerTopBar,
} from "../../../src/ui/components/index.ts";
import { formatCountdownRemaining, friendlyApiError, statusTone } from "../../../src/ui/format/presentation.ts";

type Purpose = "pickup" | "relay_handover" | "final_delivery";
type CustodyMode = "issue" | "confirm";

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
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
  const [mode, setMode] = useState<CustodyMode>("issue");
  const [purpose, setPurpose] = useState<Purpose>("pickup");
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<CustodyChallenge | null>(null);
  const [challengeId, setChallengeId] = useState("");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => subscribeRunnerOperationsSession(() => {
    setSessionReady(hasRunnerOperationsSession());
    setChallenge(null);
    setChallengeId("");
    setToken("");
    setShowToken(false);
  }), []);

  useEffect(() => {
    if (!challenge || challenge.status !== "pending") return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [challenge]);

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
      setMessage("The custody challenge expired. Issue a fresh code before continuing handover.");
    }, delay);
    return () => clearTimeout(expiryTimer);
  }, [challenge, token]);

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
      setShowToken(true);
      setMessage("Challenge issued. Share the ID and token only with the verified counterparty in person or an approved secure channel.");
    } catch (cause) {
      setError(friendlyApiError(cause));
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
        ? "Both parties have confirmed. Verifiable custody transfer is complete."
        : "Your side is confirmed. Awaiting the other authenticated participant.");
    } catch (cause) {
      setError(friendlyApiError(cause));
    } finally {
      setBusy(false);
    }
  };

  const pending = challenge?.status === "pending";
  const countdown = challenge ? formatCountdownRemaining(challenge.expiresAt, nowMs) : null;

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <RunnerTopBar
          logoSource={runnerIcon}
          backLabel="MISSION"
          onBack={() => router.back()}
          statusLabel={challenge ? challenge.status.toUpperCase() : "READY"}
          statusActive={challenge?.status === "confirmed"}
        />

        <View style={s.heading}>
          <Text style={s.eyebrow}>VERIFIABLE CUSTODY / MUTUAL HANDOFF</Text>
          <Text style={s.title}>Confirm Chain of Custody</Text>
          <Text style={s.subtitle}>
            Custody only moves when two authenticated accounts confirm the same short-lived challenge code.
          </Text>
        </View>

        {!sessionReady ? (
          <RunnerNotice
            title="AUTHENTICATED SESSION REQUIRED"
            body="Connect your approved Runner identity before issuing or confirming custody handovers."
            tone="warning"
          />
        ) : (
          <>
            <RunnerCard style={s.contextCard}>
              <Text style={s.metaLabel}>MISSION {missionId ? missionId.slice(0, 8).toUpperCase() : "MISSING"} · RELEASING LEG {legId ? legId.slice(0, 8).toUpperCase() : "MISSING"}</Text>
              {receivingLegId ? (
                <Text style={s.metaValue}>NEXT RELAY LEG · {receivingLegId.slice(0, 8).toUpperCase()}</Text>
              ) : null}
              <View style={s.progressRow}>
                <RunnerStatusBadge label={challenge ? "1. CODE ISSUED" : "1. ISSUE CODE"} tone={challenge ? "live" : "neutral"} />
                <RunnerStatusBadge
                  label={challenge?.status === "confirmed" ? "2. MUTUAL CONFIRM COMPLETE" : "2. BOTH CONFIRM"}
                  tone={challenge ? statusTone(challenge.status) : "neutral"}
                />
              </View>
            </RunnerCard>

            <View style={s.modeRow} accessibilityRole="tablist">
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === "issue" }}
                onPress={() => setMode("issue")}
                style={[s.modeTab, mode === "issue" ? s.modeTabActive : null]}
              >
                <Text style={[s.modeTabText, mode === "issue" ? s.modeTabTextActive : null]}>1 · ISSUE CODE</Text>
              </Pressable>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === "confirm" }}
                onPress={() => setMode("confirm")}
                style={[s.modeTab, mode === "confirm" ? s.modeTabActive : null]}
              >
                <Text style={[s.modeTabText, mode === "confirm" ? s.modeTabTextActive : null]}>2 · CONFIRM CODE</Text>
              </Pressable>
            </View>

            {mode === "issue" ? (
              <RunnerCard>
                <Text style={s.sectionTitle}>Issue a 5-Minute Handover Code</Text>
                <Text style={s.subtitle}>Select the handover event. The server validates your role and leg assignment.</Text>
                <View style={s.chipRow}>
                  {([
                    { id: "pickup" as const, label: "PICKUP", disabled: false },
                    { id: "relay_handover" as const, label: "RELAY HANDOVER", disabled: !receivingLegId },
                    { id: "final_delivery" as const, label: "FINAL DELIVERY", disabled: false },
                  ]).map(item => (
                    <Pressable
                      key={item.id}
                      disabled={item.disabled}
                      onPress={() => setPurpose(item.id)}
                      style={[s.chip, purpose === item.id ? s.chipActive : null, item.disabled ? s.disabled : null]}
                    >
                      <Text style={[s.chipText, purpose === item.id ? s.chipTextActive : null]}>{item.label}</Text>
                    </Pressable>
                  ))}
                </View>

                <RunnerButton
                  label={pending ? "CHALLENGE ALREADY ACTIVE" : "ISSUE 5-MINUTE CHALLENGE ↗"}
                  busy={busy}
                  disabled={pending || !missionId || !legId}
                  onPress={() => void issue()}
                />

                {challenge ? (
                  <View style={s.tokenBox}>
                    <View style={s.tokenHeader}>
                      <RunnerStatusBadge label={challenge.status} tone={statusTone(challenge.status)} pulse={pending} />
                      {countdown ? <RunnerStatusBadge label={`TTL ${countdown}`} tone={countdown === "Expired" ? "danger" : "info"} /> : null}
                    </View>
                    <Text style={s.metaLabel}>CHALLENGE ID</Text>
                    <Text selectable style={s.monoCode}>{challenge.id}</Text>
                    {pending && token ? (
                      <>
                        <Text style={s.metaLabel}>ONE-TIME SECRET TOKEN</Text>
                        <Text selectable style={s.monoCode}>{showToken ? token : "••••••••••••••••••••"}</Text>
                        <View style={s.tokenActions}>
                          <RunnerButton
                            label={showToken ? "HIDE TOKEN" : "REVEAL TOKEN"}
                            variant="secondary"
                            compact
                            onPress={() => setShowToken(v => !v)}
                          />
                          <RunnerButton
                            label="CONFIRM MY SIDE NOW ↗"
                            compact
                            onPress={() => setMode("confirm")}
                          />
                        </View>
                      </>
                    ) : null}
                  </View>
                ) : null}
              </RunnerCard>
            ) : (
              <RunnerCard>
                <Text style={s.sectionTitle}>Confirm Your Side of the Handover</Text>
                <Text style={s.subtitle}>Both parties authenticate independently and submit the shared Challenge ID and one-time token.</Text>
                <Text style={s.metaLabel}>CHALLENGE ID</Text>
                <TextInput
                  accessibilityLabel="Custody challenge identifier"
                  value={challengeId}
                  onChangeText={setChallengeId}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Paste challenge ID"
                  placeholderTextColor={RunnerTheme.color.textSecondary}
                  style={s.input}
                />
                <Text style={s.metaLabel}>ONE-TIME TOKEN</Text>
                <TextInput
                  accessibilityLabel="Custody confirmation token"
                  value={token}
                  onChangeText={setToken}
                  secureTextEntry={!showToken}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Enter one-time token"
                  placeholderTextColor={RunnerTheme.color.textSecondary}
                  style={s.input}
                />
                <View style={s.tokenActions}>
                  <RunnerButton
                    label={showToken ? "HIDE TOKEN" : "SHOW TOKEN"}
                    variant="subtle"
                    compact
                    onPress={() => setShowToken(v => !v)}
                  />
                  <RunnerButton
                    label="CONFIRM CUSTODY ↗"
                    busy={busy}
                    disabled={!challengeId.trim() || !token.trim()}
                    onPress={() => void confirm()}
                    style={{ flex: 1 }}
                  />
                </View>
              </RunnerCard>
            )}
          </>
        )}

        {message ? <RunnerNotice title="CUSTODY UPDATE" body={message} tone="live" /> : null}
        {error ? <RunnerNotice title="CUSTODY REQUEST FAILED" body={error} tone="danger" /> : null}

        <RunnerNotice
          title="KEEP TOKENS PRIVATE"
          body="Tokens live only in session memory and auto-clear at expiry. Never send custody codes via public messaging."
          tone="neutral"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  page: { width: "100%", maxWidth: 740, alignSelf: "center", paddingHorizontal: 20, paddingBottom: 44, gap: 14 },
  heading: { paddingTop: 10, gap: 6 },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.6 },
  title: { color: RunnerTheme.color.text, fontSize: 30, fontWeight: "900", letterSpacing: -0.9 },
  subtitle: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 20 },
  contextCard: { gap: 10 },
  metaLabel: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 0.9 },
  metaValue: { color: RunnerTheme.color.text, fontSize: 13, fontWeight: "800" },
  progressRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  modeRow: { flexDirection: "row", gap: 8, backgroundColor: RunnerTheme.color.surfaceRaised, padding: 4, borderRadius: RunnerTheme.radius.control, borderWidth: 1, borderColor: RunnerTheme.color.line },
  modeTab: { flex: 1, minHeight: 42, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  modeTabActive: { backgroundColor: RunnerTheme.color.signal },
  modeTabText: { color: RunnerTheme.color.textSecondary, fontSize: 11, fontWeight: "900", letterSpacing: 0.8 },
  modeTabTextActive: { color: RunnerTheme.color.canvas },
  sectionTitle: { color: RunnerTheme.color.text, fontSize: 17, fontWeight: "900" },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: RunnerTheme.radius.pill, borderWidth: 1, borderColor: RunnerTheme.color.line, backgroundColor: RunnerTheme.color.canvas },
  chipActive: { backgroundColor: RunnerTheme.color.signal, borderColor: RunnerTheme.color.signal },
  chipText: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900" },
  chipTextActive: { color: RunnerTheme.color.canvas },
  disabled: { opacity: 0.4 },
  tokenBox: { backgroundColor: RunnerTheme.color.canvas, borderWidth: 1, borderColor: RunnerTheme.color.lineStrong, borderRadius: RunnerTheme.radius.control, padding: 14, gap: 8 },
  tokenHeader: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 },
  monoCode: { color: RunnerTheme.color.text, fontSize: 15, fontWeight: "800", fontFamily: "monospace", letterSpacing: 0.5 },
  tokenActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  input: { minHeight: 48, backgroundColor: RunnerTheme.color.canvas, borderWidth: 1, borderColor: RunnerTheme.color.lineStrong, borderRadius: RunnerTheme.radius.control, paddingHorizontal: 12, color: RunnerTheme.color.text, fontSize: 14 },
});
