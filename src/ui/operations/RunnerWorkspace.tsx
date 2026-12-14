import React, { useEffect, useState } from "react";
import { StyleSheet, Switch, Text, View } from "react-native";
import type {
  RunnerAvailabilityView,
  RunnerOfferInboxItem,
} from "../../domain/mission/network-operations-queries.ts";
import type { RunnerLocale } from "../../i18n/locale.ts";
import type { RunnerTranslationKey } from "../../i18n/runner-language.tsx";
import { formatRunnerDateTime, formatRunnerMoney } from "../../i18n/format.ts";
import { RunnerTheme } from "../theme/runner-design-system.ts";
import {
  RunnerButton,
  RunnerCard,
  RunnerEmptyState,
  RunnerLiveSignal,
  RunnerMetricTile,
  RunnerRoutePreview,
  RunnerStatusBadge,
} from "../components/index.ts";
import { formatCountdownRemaining, placeLabel, statusTone } from "../format/presentation.ts";

export interface RunnerWorkspaceProps {
  readonly offers: readonly RunnerOfferInboxItem[];
  readonly availability: readonly RunnerAvailabilityView[];
  readonly locationSharing: boolean | null;
  readonly locationRuntimeAvailable: boolean;
  readonly availabilityBusy: boolean;
  readonly locationBusy: boolean;
  readonly pendingOfferId: string | null;
  readonly locale: RunnerLocale;
  readonly t: (key: RunnerTranslationKey) => string;
  readonly onSetAvailability: (status: "available" | "unavailable") => void;
  readonly onToggleLocationSharing: (enabled: boolean) => void;
  readonly onRespondToOffer: (offer: RunnerOfferInboxItem, decision: "accept" | "decline") => void;
  readonly onOpenMap: () => void;
}

export function RunnerWorkspace({
  offers,
  availability,
  locationSharing,
  locationRuntimeAvailable,
  availabilityBusy,
  locationBusy,
  pendingOfferId,
  locale,
  t,
  onSetAvailability,
  onToggleLocationSharing,
  onRespondToOffer,
  onOpenMap,
}: RunnerWorkspaceProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!offers.length && !availability.length) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [offers.length, availability.length]);

  const activeWindow = availability.find(window =>
    window.status === "available" && Date.parse(window.availableUntil) > nowMs,
  ) ?? null;

  return (
    <View style={s.stack}>
      <View style={s.metrics}>
        <RunnerMetricTile
          label="Pending Offers"
          value={offers.length}
          tone={offers.length > 0 ? "info" : "neutral"}
        />
        <RunnerMetricTile
          label="Shift State"
          value={activeWindow ? "ONLINE" : "STANDBY"}
          hint={activeWindow ? `Ends in ${formatCountdownRemaining(activeWindow.availableUntil, nowMs)}` : "Set an 8-hour shift"}
          tone={activeWindow ? "live" : "neutral"}
        />
        <RunnerMetricTile
          label="GPS Consent"
          value={locationSharing ? "ACTIVE" : "PAUSED"}
          hint={locationSharing ? "Foreground active-mission sharing" : "Only shares with explicit toggle"}
          tone={locationSharing ? "live" : "neutral"}
        />
      </View>

      <RunnerCard>
        <View style={s.cardTop}>
          <View>
            <Text style={s.eyebrow}>SHIFT GOVERNANCE</Text>
            <Text style={s.controlTitle}>{t("ops.availability")}</Text>
          </View>
          <RunnerStatusBadge
            label={activeWindow ? "AVAILABLE" : "UNAVAILABLE"}
            tone={activeWindow ? "live" : "neutral"}
          />
        </View>
        <Text style={s.body}>
          Declare an eight-hour operational window against your authenticated Runner account. Dispatch only recommends eligible online Runners.
        </Text>
        <View style={s.actions}>
          <RunnerButton
            label={t("ops.available8h")}
            busy={availabilityBusy}
            onPress={() => onSetAvailability("available")}
          />
          <RunnerButton
            label={t("ops.unavailable8h")}
            variant="secondary"
            disabled={availabilityBusy}
            onPress={() => onSetAvailability("unavailable")}
          />
        </View>
        {availability.length ? availability.map(window => (
          <View key={window.id} style={s.windowRow}>
            <RunnerStatusBadge label={window.status} tone={statusTone(window.status)} />
            <Text style={s.windowTime}>
              {formatRunnerDateTime(window.availableFrom, locale)} — {formatRunnerDateTime(window.availableUntil, locale)}
            </Text>
          </View>
        )) : (
          <Text style={s.smallMeta}>No upcoming availability windows recorded on server.</Text>
        )}

        <View style={s.consentBox}>
          <View style={s.consentHeader}>
            <View style={s.consentCopy}>
              <View style={s.signalLine}>
                <RunnerLiveSignal active={Boolean(locationSharing)} size={7} />
                <Text style={s.controlTitle}>{t("ops.locationSharing")}</Text>
              </View>
              <Text style={s.body}>{t("ops.locationConsent")}</Text>
            </View>
            <Switch
              accessibilityLabel="Active mission location sharing"
              value={locationSharing ?? false}
              disabled={locationBusy || locationSharing === null}
              onValueChange={onToggleLocationSharing}
              trackColor={{ false: RunnerTheme.color.lineStrong, true: RunnerTheme.color.live }}
              thumbColor={RunnerTheme.color.signal}
            />
          </View>
          <View style={s.consentFooter}>
            <Text style={s.smallMeta}>
              {locationRuntimeAvailable
                ? "FOREGROUND GPS · ENCRYPTED LOCAL OUTBOX · AUTOMATIC RETRY"
                : "NATIVE LOCATION RUNTIME NOT CONNECTED · SHARING REMAINS OFF"}
            </Text>
            <RunnerButton label="OPEN GPS MAP ↗" variant="subtle" compact onPress={onOpenMap} />
          </View>
        </View>
      </RunnerCard>

      {offers.length ? offers.map(offer => {
        const countdown = formatCountdownRemaining(offer.expiresAt, nowMs);
        const expired = countdown === "Expired";
        return (
          <RunnerCard key={offer.offerId} tone={expired ? "warning" : "info"}>
            <View style={s.cardTop}>
              <Text style={s.eyebrow}>MISSION OFFER · LEG {offer.legNumber}</Text>
              <RunnerStatusBadge
                label={expired ? "EXPIRED" : `EXPIRES ${countdown}`}
                tone={expired ? "warning" : "info"}
                pulse={!expired}
              />
            </View>
            <View style={s.offerTitleRow}>
              <Text style={s.cardTitle}>{offer.missionCategory.replaceAll("_", " ").toUpperCase()}</Text>
              <RunnerStatusBadge
                label={`DECLARED ${formatRunnerMoney(offer.declaredValueMinor, offer.currency, locale)}`}
                tone="neutral"
              />
            </View>
            <RunnerRoutePreview
              pickupLabel={placeLabel(offer.pickup)}
              destinationLabel={placeLabel(offer.destination)}
            />
            <View style={s.metaRow}>
              <Text style={s.meta}>MISSION {offer.missionId.slice(0, 8).toUpperCase()}</Text>
              <Text style={s.meta}>
                WINDOW {offer.serviceWindowStart ? formatRunnerDateTime(offer.serviceWindowStart, locale) : "Open"}
              </Text>
            </View>
            <View style={s.actions}>
              <RunnerButton
                label="DECLINE"
                variant="secondary"
                disabled={pendingOfferId === offer.offerId}
                onPress={() => onRespondToOffer(offer, "decline")}
              />
              <RunnerButton
                label="ACCEPT MISSION ↗"
                busy={pendingOfferId === offer.offerId}
                disabled={expired || pendingOfferId === offer.offerId}
                onPress={() => onRespondToOffer(offer, "accept")}
              />
            </View>
          </RunnerCard>
        );
      }) : (
        <RunnerEmptyState
          title="OFFER INBOX CLEAR"
          body="When dispatch sends a mission offer to your verified Runner account, the full route, declared value, and countdown window will appear here."
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  stack: { gap: 12 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" },
  eyebrow: { color: RunnerTheme.color.live, fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  controlTitle: { color: RunnerTheme.color.text, fontSize: 15, fontWeight: "900" },
  body: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 19 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" },
  windowRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: RunnerTheme.color.line,
  },
  windowTime: { color: RunnerTheme.color.text, fontSize: 12, fontWeight: "700" },
  consentBox: {
    borderTopWidth: 1,
    borderTopColor: RunnerTheme.color.line,
    paddingTop: 14,
    gap: 10,
  },
  consentHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 14 },
  consentCopy: { flex: 1, gap: 4 },
  signalLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  consentFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  smallMeta: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "700", letterSpacing: 0.4 },
  offerTitleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 },
  cardTitle: { color: RunnerTheme.color.text, fontSize: 18, fontWeight: "900" },
  metaRow: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8, borderTopWidth: 1, borderTopColor: RunnerTheme.color.line, paddingTop: 10 },
  meta: { color: RunnerTheme.color.textSecondary, fontSize: 11, fontWeight: "700" },
});
