import React, { useCallback, useEffect, useState } from "react";
import runnerIcon from "../assets/runner-icon.png";
import * as Crypto from "expo-crypto";
import { useRouter } from "expo-router";
import {
  Image,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { getRunnerOperationsClient, hasRunnerOperationsSession, subscribeRunnerOperationsSession } from "../src/api/operations-runtime.ts";
import type { OutboxDeadLetter, OutboxOperationalMetrics } from "../src/domain/mission/outbox-operations.ts";

const C = {
  bg: "#FEFAE0", surface: "#F5F0D8", raised: "#EAE5CA", border: "#C8C9AD",
  text: "#283618", muted: "#606C38", orange: "#606C38", orangeSoft: "#E5E8D4",
  green: "#606C38", red: "#A33C32",
};

const EMPTY_METRICS: OutboxOperationalMetrics = {
  pending: 0, leased: 0, deadLettered: 0, published: 0,
  oldestPendingAgeSeconds: null, averageDeliveryLatencySeconds: null,
};

function duration(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

function timestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
}

export default function OutboxOperationsScreen() {
  const router = useRouter();
  const [sessionReady, setSessionReady] = useState(hasRunnerOperationsSession());
  const [items, setItems] = useState<readonly OutboxDeadLetter[]>([]);
  const [metrics, setMetrics] = useState<OutboxOperationalMetrics>(EMPTY_METRICS);
  const [reasonsById, setReasonsById] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const client = getRunnerOperationsClient();
    setSessionReady(Boolean(client));
    if (!client) {
      setItems([]);
      setMetrics(EMPTY_METRICS);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await client.getOutboxOperations(50);
      setItems(result.deadLetters);
      setMetrics(result.metrics);
    } catch {
      setError("The authenticated operations request failed. Check dispatcher/trust-operator access and API availability.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return subscribeRunnerOperationsSession(() => {
      setSessionReady(hasRunnerOperationsSession());
      void refresh();
    });
  }, [refresh]);

  const replay = async (messageId: string) => {
    const client = getRunnerOperationsClient();
    const trimmedReason = (reasonsById[messageId] ?? "").trim();
    if (!client || trimmedReason.length < 3 || replayingId) return;
    setReplayingId(messageId);
    setError(null);
    setNotice(null);
    try {
      const result = await client.replayOutboxDeadLetter(messageId, {
        reason: trimmedReason,
        idempotencyKey: Crypto.randomUUID(),
      });
      setNotice(result.alreadyReplayed ? "This replay request was already processed." : "Replay request accepted. Delivery remains asynchronous and at-least-once.");
      setReasonsById(current => {
        const next = { ...current };
        delete next[messageId];
        return next;
      });
      await refresh();
    } catch {
      setError("Replay was not completed. The message may no longer be eligible or the idempotency request may conflict.");
    } finally {
      setReplayingId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.topbar}>
          <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.back}>
            <Text style={styles.backText}>← OPERATIONS</Text>
          </Pressable>
          <Image source={runnerIcon} style={styles.brandIcon} resizeMode="contain" />
          <Pressable accessibilityRole="button" onPress={() => void refresh()} style={styles.refresh}>
            <Text style={styles.refreshText}>↻ REFRESH</Text>
          </Pressable>
        </View>
        <View style={styles.heading}>
          <Text style={styles.eyebrow}>TRUST & DISPATCH / RELIABILITY</Text>
          <Text style={styles.title}>OUTBOX CONTROL</Text>
          <Text style={styles.subtitle}>Inspect delivery health and recover eligible dead letters with an audited, reasoned replay.</Text>
        </View>

        {!sessionReady ? (
          <View style={styles.notice}>
            <Text style={styles.noticeTitle}>AUTHENTICATED SESSION REQUIRED</Text>
            <Text style={styles.copy}>Connect the approved identity session before accessing operational queue data. This screen never substitutes demo records.</Text>
          </View>
        ) : (
          <>
            <View style={styles.metrics}>
              <Metric label="PENDING" value={metrics.pending} />
              <Metric label="LEASED" value={metrics.leased} />
              <Metric label="DEAD-LETTERED" value={metrics.deadLettered} alert={metrics.deadLettered > 0} />
              <Metric label="PUBLISHED" value={metrics.published} />
            </View>
            <View style={styles.health}>
              <Text style={styles.healthText}>OLDEST PENDING · {duration(metrics.oldestPendingAgeSeconds)}</Text>
              <Text style={styles.healthText}>AVG DELIVERY · {duration(metrics.averageDeliveryLatencySeconds)}</Text>
            </View>
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>RECOVERY QUEUE</Text>
              <Text style={styles.copy}>Only dead-lettered, unpublished messages are eligible. Replay retains the original message ID and writes an append-only audit record.</Text>
            </View>
            {loading ? <Text style={styles.copy}>Refreshing operational metadata…</Text> : null}
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
            {notice ? <Text accessibilityRole="status" style={styles.noticeText}>{notice}</Text> : null}
            {items.length === 0 && !loading && !error ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>NO DEAD LETTERS</Text>
                <Text style={styles.copy}>The authorized recovery queue is currently clear.</Text>
              </View>
            ) : null}
            {items.map(item => {
              const itemReason = reasonsById[item.id] ?? "";
              return (
              <View key={item.id} style={styles.card}>
                <View style={styles.cardTop}>
                  <Text style={styles.eventType}>{item.eventType}</Text>
                  <Text style={styles.attempts}>{item.attempts} ATTEMPTS</Text>
                </View>
                <Text style={styles.messageId}>MESSAGE {item.id}</Text>
                <Text style={styles.meta}>AGGREGATE {item.aggregateId}</Text>
                <Text style={styles.meta}>DEAD-LETTERED {timestamp(item.deadLetteredAt)}</Text>
                <Text style={styles.meta}>CREATED {timestamp(item.createdAt)}</Text>
                {item.lastErrorCode ? <Text style={styles.errorCode}>LAST ERROR · {item.lastErrorCode}</Text> : null}
                <TextInput
                  accessibilityLabel="Operator replay reason"
                  value={itemReason}
                  onChangeText={text => setReasonsById(current => ({ ...current, [item.id]: text }))}
                  placeholder="Explain why this message is safe to replay…"
                  placeholderTextColor={C.muted}
                  multiline
                  maxLength={500}
                  style={styles.reason}
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={itemReason.trim().length < 3 || replayingId !== null}
                  onPress={() => void replay(item.id)}
                  style={[styles.replayButton, (itemReason.trim().length < 3 || replayingId !== null) && styles.disabled]}
                >
                  <Text style={styles.replayText}>{replayingId === item.id ? "SUBMITTING REPLAY…" : "REPLAY WITH AUDIT REASON"}</Text>
                </Pressable>
              </View>
              );
            })}
            <Text style={styles.footnote}>EVENT PAYLOADS AND RECIPIENT DATA ARE NOT DISPLAYED. REPLAY IS ASYNCHRONOUS; CONSUMERS MUST DEDUPLICATE BY MESSAGE ID.</Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Metric({ label, value, alert = false }: { label: string; value: number; alert?: boolean }) {
  return (
    <View style={styles.metric}>
      <Text style={[styles.metricValue, alert && styles.alertValue]}>{value}</Text>
      <Text style={styles.metricLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  page: { paddingHorizontal: 22, paddingBottom: 48, maxWidth: 1000, width: "100%", alignSelf: "center" },
  brandIcon: { width: 34, height: 34 },
  topbar: { minHeight: 66, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: C.border },
  back: { paddingVertical: 10, paddingRight: 12 },
  backText: { color: C.text, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  refresh: { borderWidth: 1, borderColor: C.border, paddingHorizontal: 12, paddingVertical: 10 },
  refreshText: { color: C.text, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  heading: { paddingTop: 34, paddingBottom: 24, gap: 10 },
  eyebrow: { color: C.orange, fontSize: 9, fontWeight: "900", letterSpacing: 2 },
  title: { color: C.text, fontSize: 34, fontWeight: "900", letterSpacing: -1 },
  subtitle: { color: C.muted, fontSize: 13, lineHeight: 21, maxWidth: 650 },
  notice: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.orange, padding: 20, gap: 10 },
  noticeTitle: { color: C.orange, fontSize: 12, fontWeight: "900", letterSpacing: 1 },
  copy: { color: C.muted, fontSize: 11, lineHeight: 18 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  metric: { flexGrow: 1, minWidth: 130, padding: 14, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, gap: 5 },
  metricValue: { color: C.text, fontSize: 25, fontWeight: "900" },
  alertValue: { color: C.red },
  metricLabel: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  health: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8, padding: 13, backgroundColor: C.raised, marginTop: 9 },
  healthText: { color: C.muted, fontSize: 8, fontWeight: "900", letterSpacing: 0.7 },
  section: { paddingTop: 28, paddingBottom: 12, gap: 7 },
  sectionTitle: { color: C.text, fontSize: 15, fontWeight: "900", letterSpacing: 1 },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 16, marginTop: 10, gap: 9 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8 },
  eventType: { color: C.orange, fontSize: 10, fontWeight: "900" },
  attempts: { color: C.red, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  messageId: { color: C.text, fontSize: 10, fontWeight: "800" },
  meta: { color: C.muted, fontSize: 8, letterSpacing: 0.4 },
  errorCode: { color: C.red, fontSize: 9, fontWeight: "800" },
  reason: { minHeight: 72, borderWidth: 1, borderColor: C.border, backgroundColor: C.raised, color: C.text, padding: 11, fontSize: 12, textAlignVertical: "top" },
  replayButton: { alignItems: "center", padding: 13, backgroundColor: C.orange },
  replayText: { color: C.bg, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  disabled: { opacity: 0.4 },
  empty: { padding: 24, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, gap: 8, marginTop: 10 },
  emptyTitle: { color: C.text, fontSize: 12, fontWeight: "900", letterSpacing: 1 },
  error: { color: C.red, fontSize: 11, paddingVertical: 10 },
  noticeText: { color: C.green, fontSize: 11, paddingVertical: 10 },
  footnote: { color: C.muted, fontSize: 8, lineHeight: 15, letterSpacing: 0.6, marginTop: 22 },
});
