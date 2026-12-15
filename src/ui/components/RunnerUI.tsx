import React from "react";
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  View,
  type ImageSourcePropType,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { RunnerMotionPressable } from "./RunnerMotionPressable.tsx";
import { RunnerLiveSignal } from "./RunnerLiveSignal.tsx";
import {
  runnerCardShadow,
  RunnerTheme,
  RunnerToneColors,
  type RunnerTone,
} from "../theme/runner-design-system.ts";

export function RunnerTopBar({
  logoSource,
  backLabel,
  onBack,
  onBrandPress,
  statusLabel,
  statusActive = false,
  rightSlot,
}: {
  readonly logoSource: ImageSourcePropType;
  readonly backLabel?: string;
  readonly onBack?: () => void;
  readonly onBrandPress?: () => void;
  readonly statusLabel?: string;
  readonly statusActive?: boolean;
  readonly rightSlot?: React.ReactNode;
}) {
  return (
    <View style={styles.topbar}>
      <View style={styles.topLeft}>
        {backLabel && onBack ? (
          <RunnerMotionPressable
            accessibilityRole="button"
            onPress={onBack}
            style={styles.backChip}
          >
            <Text style={styles.backText}>← {backLabel}</Text>
          </RunnerMotionPressable>
        ) : (
          <RunnerMotionPressable
            accessibilityRole={onBrandPress ? "button" : undefined}
            disabled={!onBrandPress}
            onPress={onBrandPress}
            style={styles.brandRow}
          >
            <Image source={logoSource} style={styles.logo} resizeMode="contain" />
            <View>
              <Text style={styles.brand}>RUNNER<Text style={styles.brandDot}>.</Text></Text>
              <Text style={styles.brandSub}>GLOBAL FIELD NETWORK</Text>
            </View>
          </RunnerMotionPressable>
        )}
      </View>

      <View style={styles.topRight}>
        {statusLabel ? (
          <View style={[styles.signalPill, statusActive ? styles.signalPillLive : null]}>
            <RunnerLiveSignal active={statusActive} size={6} />
            <Text style={styles.signalText} numberOfLines={1}>{statusLabel}</Text>
          </View>
        ) : null}
        {rightSlot}
      </View>
    </View>
  );
}

export function RunnerStatusBadge({
  label,
  tone = "neutral",
  pulse = false,
}: {
  readonly label: string;
  readonly tone?: RunnerTone;
  readonly pulse?: boolean;
}) {
  const palette = RunnerToneColors[tone];
  return (
    <View style={[styles.badge, { backgroundColor: palette.background, borderColor: palette.border }]}>
      <View style={[styles.badgeDot, { backgroundColor: pulse ? palette.dot : palette.text }]} />
      <Text style={[styles.badgeText, { color: palette.text }]}>{label.toUpperCase()}</Text>
    </View>
  );
}

export function RunnerButton({
  label,
  onPress,
  variant = "primary",
  disabled = false,
  busy = false,
  compact = false,
  accessibilityLabel,
  style,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly variant?: "primary" | "secondary" | "danger" | "subtle";
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly compact?: boolean;
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const isDisabled = disabled || busy;
  return (
    <RunnerMotionPressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isDisabled, busy }}
      disabled={isDisabled}
      onPress={onPress}
      style={[
        styles.buttonBase,
        compact ? styles.buttonCompact : null,
        variant === "primary"
          ? styles.buttonPrimary
          : variant === "danger"
            ? styles.buttonDanger
            : variant === "subtle"
              ? styles.buttonSubtle
              : styles.buttonSecondary,
        isDisabled ? styles.disabled : null,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator
          size="small"
          color={variant === "primary" || variant === "danger" ? RunnerTheme.color.canvas : RunnerTheme.color.text}
        />
      ) : (
        <Text
          style={[
            styles.buttonText,
            variant === "primary" || variant === "danger" ? styles.buttonTextOnDark : styles.buttonTextOnLight,
          ]}
          numberOfLines={1}
        >
          {label}
        </Text>
      )}
    </RunnerMotionPressable>
  );
}

export function RunnerCard({
  children,
  tone = "neutral",
  style,
}: {
  readonly children: React.ReactNode;
  readonly tone?: RunnerTone;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const accentBorder = tone === "danger"
    ? RunnerToneColors.danger.border
    : tone === "warning"
      ? RunnerToneColors.warning.border
      : tone === "live"
        ? RunnerToneColors.live.border
        : RunnerTheme.color.line;

  return (
    <View style={[styles.card, runnerCardShadow, { borderColor: accentBorder }, style]}>
      {children}
    </View>
  );
}

export function RunnerMetricTile({
  label,
  value,
  hint,
  tone = "neutral",
}: {
  readonly label: string;
  readonly value: string | number;
  readonly hint?: string;
  readonly tone?: RunnerTone;
}) {
  const palette = RunnerToneColors[tone];
  return (
    <View style={[styles.metricTile, { borderColor: tone === "neutral" ? RunnerTheme.color.line : palette.border }]}>
      <Text style={styles.metricLabel}>{label.toUpperCase()}</Text>
      <Text style={[styles.metricValue, tone === "danger" ? { color: RunnerTheme.color.danger } : null]}>
        {value}
      </Text>
      {hint ? <Text style={styles.metricHint}>{hint}</Text> : null}
    </View>
  );
}

export function RunnerRoutePreview({
  pickupLabel,
  destinationLabel,
  pickupCaption = "PICKUP",
  destinationCaption = "DESTINATION",
}: {
  readonly pickupLabel: string;
  readonly destinationLabel: string;
  readonly pickupCaption?: string;
  readonly destinationCaption?: string;
}) {
  return (
    <View style={styles.routeBox}>
      <View style={styles.routeRail}>
        <View style={styles.routeStartDot} />
        <View style={styles.routeConnector} />
        <View style={styles.routeEndSquare} />
      </View>
      <View style={styles.routeContent}>
        <View style={styles.routeStop}>
          <Text style={styles.routeCaption}>{pickupCaption}</Text>
          <Text style={styles.routePlace}>{pickupLabel}</Text>
        </View>
        <View style={styles.routeStop}>
          <Text style={styles.routeCaption}>{destinationCaption}</Text>
          <Text style={styles.routePlace}>{destinationLabel}</Text>
        </View>
      </View>
    </View>
  );
}

export function RunnerNotice({
  title,
  body,
  tone = "neutral",
  action,
}: {
  readonly title: string;
  readonly body: string;
  readonly tone?: RunnerTone;
  readonly action?: React.ReactNode;
}) {
  const palette = RunnerToneColors[tone];
  return (
    <View style={[styles.notice, { backgroundColor: palette.background, borderColor: palette.border }]}>
      <Text style={[styles.noticeTitle, { color: palette.text }]}>{title}</Text>
      <Text style={styles.noticeBody}>{body}</Text>
      {action ? <View style={styles.noticeAction}>{action}</View> : null}
    </View>
  );
}

export function RunnerEmptyState({
  title,
  body,
  action,
}: {
  readonly title: string;
  readonly body: string;
  readonly action?: React.ReactNode;
}) {
  return (
    <RunnerCard style={styles.emptyCard}>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {action ? <View style={styles.emptyAction}>{action}</View> : null}
    </RunnerCard>
  );
}

const styles = StyleSheet.create({
  topbar: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: RunnerTheme.color.line,
  },
  topLeft: { flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 1 },
  topRight: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  logo: { width: 42, height: 42, borderRadius: 11, backgroundColor: RunnerTheme.color.brandOlive },
  brand: { color: RunnerTheme.color.text, fontSize: 18, fontWeight: "900", letterSpacing: 2.5 },
  brandDot: { color: RunnerTheme.color.live },
  brandSub: { color: RunnerTheme.color.textSecondary, fontSize: 9, fontWeight: "800", letterSpacing: 1.2 },
  backChip: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RunnerTheme.radius.pill,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    backgroundColor: RunnerTheme.color.surface,
    justifyContent: "center",
  },
  backText: { color: RunnerTheme.color.text, fontSize: 11, fontWeight: "800", letterSpacing: 0.8 },
  signalPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RunnerTheme.radius.pill,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
    backgroundColor: RunnerTheme.color.surface,
  },
  signalPillLive: {
    borderColor: RunnerTheme.color.live,
    backgroundColor: RunnerTheme.color.surfaceElevated,
  },
  signalText: { color: RunnerTheme.color.text, fontSize: 10, fontWeight: "800", letterSpacing: 0.7 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RunnerTheme.radius.pill,
    borderWidth: 1,
  },
  badgeDot: { width: 6, height: 6, borderRadius: 3 },
  badgeText: { fontSize: 10, fontWeight: "900", letterSpacing: 0.8 },
  buttonBase: {
    minHeight: 46,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: RunnerTheme.radius.control,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonCompact: { minHeight: 38, paddingHorizontal: 12, paddingVertical: 8 },
  buttonPrimary: { backgroundColor: RunnerTheme.color.signal },
  buttonSecondary: {
    backgroundColor: RunnerTheme.color.surface,
    borderWidth: 1,
    borderColor: RunnerTheme.color.lineStrong,
  },
  buttonDanger: { backgroundColor: RunnerTheme.color.danger },
  buttonSubtle: {
    backgroundColor: RunnerTheme.color.surfaceRaised,
    borderWidth: 1,
    borderColor: RunnerTheme.color.line,
  },
  buttonText: { fontSize: 11, fontWeight: "900", letterSpacing: 0.9 },
  buttonTextOnDark: { color: RunnerTheme.color.canvas },
  buttonTextOnLight: { color: RunnerTheme.color.text },
  disabled: { opacity: 0.45 },
  card: {
    backgroundColor: RunnerTheme.color.surface,
    borderWidth: 1,
    borderRadius: RunnerTheme.radius.card,
    padding: 16,
    gap: 12,
  },
  metricTile: {
    flexGrow: 1,
    minWidth: 125,
    backgroundColor: RunnerTheme.color.surface,
    borderWidth: 1,
    borderRadius: RunnerTheme.radius.card,
    padding: 14,
    gap: 4,
  },
  metricLabel: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 0.9 },
  metricValue: { color: RunnerTheme.color.text, fontSize: 24, fontWeight: "900" },
  metricHint: { color: RunnerTheme.color.textSecondary, fontSize: 11, lineHeight: 15 },
  routeBox: {
    flexDirection: "row",
    gap: 12,
    backgroundColor: RunnerTheme.color.surfaceRaised,
    borderRadius: RunnerTheme.radius.control,
    padding: 12,
  },
  routeRail: { width: 14, alignItems: "center", paddingTop: 6, paddingBottom: 6 },
  routeStartDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: RunnerTheme.color.live,
  },
  routeConnector: {
    flex: 1,
    width: 2,
    minHeight: 24,
    backgroundColor: RunnerTheme.color.lineStrong,
    marginVertical: 4,
  },
  routeEndSquare: {
    width: 10,
    height: 10,
    borderRadius: 2,
    backgroundColor: RunnerTheme.color.text,
  },
  routeContent: { flex: 1, gap: 10 },
  routeStop: { gap: 2 },
  routeCaption: { color: RunnerTheme.color.textSecondary, fontSize: 10, fontWeight: "900", letterSpacing: 0.8 },
  routePlace: { color: RunnerTheme.color.text, fontSize: 13, fontWeight: "700", lineHeight: 18 },
  notice: {
    borderWidth: 1,
    borderRadius: RunnerTheme.radius.card,
    padding: 16,
    gap: 8,
  },
  noticeTitle: { fontSize: 12, fontWeight: "900", letterSpacing: 0.9 },
  noticeBody: { color: RunnerTheme.color.text, fontSize: 13, lineHeight: 19 },
  noticeAction: { marginTop: 4, flexDirection: "row", flexWrap: "wrap", gap: 8 },
  emptyCard: { padding: 24, alignItems: "flex-start" },
  emptyTitle: { color: RunnerTheme.color.text, fontSize: 15, fontWeight: "900", letterSpacing: 0.6 },
  emptyBody: { color: RunnerTheme.color.textSecondary, fontSize: 13, lineHeight: 20 },
  emptyAction: { marginTop: 6 },
});
