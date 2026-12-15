import React, { useCallback, useEffect, useState } from "react";
import { SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import * as Crypto from "expo-crypto";
import runnerIcon from "../assets/runner-icon.png";
import type { OutboxDeadLetter, OutboxOperationalMetrics } from "../src/domain/mission/outbox-operations.ts";
import {
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
} from "../src/api/operations-runtime.ts";
import { RunnerTheme } from "../src/ui/theme/runner-design-system.ts";
import {
  RunnerButton,
  RunnerCard,
  RunnerEmptyState,
  RunnerMetricTile,
  RunnerNotice,
  RunnerStatusBadge,
  RunnerTopBar,
} from "../src/ui/components/index.ts";
import { formatDurationSeconds, friendlyApiError } from "../src/ui/format/presentation.ts";

function timestamp(iso: string | null): string {
  if (!iso) return "Not recorded";
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? "Unknown time" : parsed.toLocaleString();
}

export default function OutboxOperationsScreen() {
  const router = useRouter();
  const [sessionReady, setSessionReady] = useState(hasRunnerOperationsSession());
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [metrics, setMetrics] = useState<OutboxOperationalMetrics | null>(null);
  const [items, setItems] = useState<readonly OutboxDeadLetter[]>([]);
  const [reasonsById, setReasonsById] = useState<Readonly<Record<string, string>>>({});
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const client = getRunnerOperationsClient();
    setSessionReady(Boolean(client));
    if (!client) {
      setItems([]);
      setMetrics(null);
      setHasLoaded(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await client.getOutboxOperations();
      setMetrics(response.metrics);
      setItems(response.deadLetters);
      setHasLoaded(true);\n      setHasLoaded(true);
    } catch (cause) {
      setHasLoaded(false);
      setMetrics(null);
      setItems([]);
      setError(friendlyApiError(cause));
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
      setNotice(result.alreadyReplayed
        ? "This replay request was already processed."
        : "Replay request accepted. Delivery remains asynchronous and at-least-once.");
      setReasonsById(current =>
        Object.fromEntries(Object.entries(current).filter(([key]) => key !== messageId)),
      );
      await refresh();
    } catch {
      setError("Replay was not completed. The message may no longer be eligible or the idempotency request may conflict.");
    } finally {
      setReplayingId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
        <RunnerTopBar
          logoSource={runnerIcon}
          backLabel="OPERATIONS"
          onBack={() => router.back()}
          statusLabel={sessionReady ? "SESSION READY" : "LOCKED"}
          statusActive={false}
          rightSlot={(
            <RunnerButton
              label={loading ? "SYNCING…" : "REFRESH ↻"}
              variant="secondary"
              compact
              busy={loading}
              onPress={() => void refresh()}
            />
          )}
        />

        <View style={styles.heading}>
          <Text style={styles.eyebrow}>TRUST & DISPATCH / RELIABILITY</Text>
          <Text style={styles.title}>Outbox Control</Text>
          <Text style={styles.subtitle}>
            Inspect domain event delivery latency and recover eligible dead-letter records with audited operator justification.
          </Text>
        </View>

        {!sessionReady ? (
          <RunnerNotice
            title="AUTHENTICATED SESSION REQUIRED"
            body="Connect the approved identity session before accessing operational outbox queue data."
            tone="warning"
          />
        ) : (
          <>
            {metrics ? (
              <>
            <View style={styles.metrics}>
              <RunnerMetricTile label="Pending" value={metrics.pending} />
              <RunnerMetricTile label="Leased" value={metrics.leased} />
              <RunnerMetricTile
                label="Dead-lettered"
                value={metrics.deadLettered}
                tone={metrics.deadLettered > 0 ? "danger" : "neutral"}
              />
              <RunnerMetricTile label="Published" value={metrics.published} tone="live" />
            </View>

            <RunnerCard style={styles.healthStrip}>
              <Text style={styles.healthText}>
                OLDEST PENDING · {formatDurationSeconds(metrics.oldestPendingAgeSeconds)}
              </Text>
              <Text style={styles.healthText}>
                AVG DELIVERY · {formatDurationSeconds(metrics.averageDeliveryLatencySeconds)}
              </Text>
            </RunnerCard>
              </>
            ) : null}

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Dead-Letter Recovery Queue</Text>
              <Text style={styles.copy}>
                Only dead-lettered, unpublished messages appear here. Replay preserves the original message ID and appends an audit record.
              </Text>
            </View>

            {error ? <RunnerNotice title="RECOVERY ERROR" body={error} tone="danger" /> : null}
            {notice ? <RunnerNotice title="REPLAY QUEUED" body={notice} tone="live" /> : null}

            {hasLoaded && items.length === 0 && !loading && !error ? (
              <RunnerEmptyState
                title="RECOVERY QUEUE CLEAR"
                body="No dead-lettered outbox messages currently require operator intervention."
              />
            ) : null}

            {items.map(item => {
              const itemReason = reasonsById[item.id] ?? "";
              return (
                <RunnerCard key={item.id} tone="danger">
                  <View style={styles.cardTop}>
                    <Text style={styles.eventType}>{item.eventType.toUpperCase()}</Text>
                    <RunnerStatusBadge label={`${item.attempts} ATTEMPTS`} tone="danger" />
                  </View>
                  <Text style={styles.messageId}>MESSAGE {item.id}</Text>
                  <Text style={styles.meta}>AGGREGATE {item.aggregateId}</Text>
                  <Text style={styles.meta}>DEAD-LETTERED {timestamp(item.deadLetteredAt)} · CREATED {timestamp(item.createdAt)}</Text>
                  {item.lastErrorCode ? (
                    <Text style={styles.errorCode}>LAST ERROR · {item.lastErrorCode}</Text>
                  ) : null}
                  <TextInput
                    accessibilityLabel="Operator replay reason"
                    value={itemReason}
                    onChangeText={text => setReasonsById(current => ({ ...current, [item.id]: text }))}
                    placeholder="Document why this message is safe to replay (minimum 3 characters)…"
                    placeholderTextColor={RunnerTheme.color.textSecondary}
                    multiline
                    maxLength={500}
                    style={styles.reason}
                  />
                  <RunnerButton
                    label="REPLAY WITH AUDIT REASON ↗"
                    busy={replayingId === item.id}
                    disabled={itemReason.trim().length < 3 || (replayingId !== null && replayingId !== item.id)}
                    onPress={() => void replay(item.id)}
                  />
                </RunnerCard>
              );
            })}

            <Text style={styles.footnote}>
              EVENT PAYLOADS AND RECIPIENT IDENTITIES ARE REDACTED FROM QUEUE VIEWS. CONSUMERS DEDUPLICATE BY MESSAGE ID.
            </Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RunnerTheme.color.canvas },
  page: { width: "100%", maxWidth: 960, alignSelf: "center", paddingHorizontal: 20, paddingBottom: 48, gap: 14 },
  heading: { paddingTop: 12, gap: 8 },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.8 },
  title: { color: RunnerTheme.color.text, fontSize: 32, fontWeight: "900", letterSpacing: -1 },
  subtitle: { color: RunnerTheme.color.textSecondary, fontSize: 14, lineHeight: 21, maxWidth: 660 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  healthStrip: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    backgroundColor: RunnerTheme.color.surfaceRaised,
    paddingVertical: 12,
  },
  healthText: { color: RunnerTheme.color.text, fontSize: 11, fontWeight: "800", letterSpacing: 0.5 },
  section: { paddingTop: 8, gap: 4 },
  sectionTitle: { color: RunnerTheme.color.text, fontSize: 18, fontWeight: "900" },
  copy: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 19 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 },
  eventType: { color: RunnerTheme.color.text, fontSize: 13, fontWeight: "900", letterSpacing: 0.6 },
  messageId: { color: RunnerTheme.color.text, fontSize: 12, fontWeight: "700" },
  meta: { color: RunnerTheme.color.textSecondary, fontSize: 11, lineHeight: 16 },
  errorCode: { color: RunnerTheme.color.danger, fontSize: 12, fontWeight: "800" },
  reason: {
    minHeight: 76,
    borderWidth: 1,
    borderColor: RunnerTheme.color.lineStrong,
    borderRadius: RunnerTheme.radius.control,
    backgroundColor: RunnerTheme.color.canvas,
    color: RunnerTheme.color.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    textAlignVertical: "top",
  },
  footnote: { color: RunnerTheme.color.textSecondary, fontSize: 11, lineHeight: 16, marginTop: 8 },
});
