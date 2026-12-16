import type { TextStyle, ViewStyle } from "react-native";

/**
 * Runner's shared visual contract.
 *
 * The palette is intentionally calm and operational: mineral surfaces for
 * routine work, deep green for verified identity and live state, amber for
 * attention, and red only for risk or safety conditions.
 */
export const RunnerTheme = {
  color: {
    canvas: "#F4F7F5",
    surface: "#FFFFFF",
    surfaceRaised: "#E8EFEB",
    surfaceElevated: "#DDE9E2",
    line: "#C7D5CC",
    lineStrong: "#9FB4A6",
    text: "#10251D",
    textSecondary: "#52645B",
    textMuted: "#718178",
    brandOlive: "#163D2C",
    brandBright: "#6FAE83",
    signal: "#163D2C",
    signalSoft: "#DDE9E2",
    live: "#20B26B",
    liveSoft: "#D7F0E1",
    warning: "#B97819",
    warningSoft: "#F5E8C9",
    danger: "#C7443E",
    dangerSoft: "#F7DEDB",
    info: "#397A9B",
    infoSoft: "#DCEAF1",
    night: "#0E1B16",
    nightSurface: "#162820",
    onDark: "#F4F7F5",
  },
  typography: {
    display: { fontSize: 40, lineHeight: 46, fontWeight: "800" as const, letterSpacing: -1.1 },
    screenTitle: { fontSize: 30, lineHeight: 36, fontWeight: "800" as const, letterSpacing: -0.7 },
    sectionTitle: { fontSize: 20, lineHeight: 26, fontWeight: "700" as const, letterSpacing: -0.2 },
    body: { fontSize: 16, lineHeight: 23, fontWeight: "400" as const },
    bodyStrong: { fontSize: 16, lineHeight: 23, fontWeight: "700" as const },
    label: { fontSize: 12, lineHeight: 16, fontWeight: "700" as const, letterSpacing: 0.8 },
    meta: { fontSize: 12, lineHeight: 17, fontWeight: "500" as const },
    numeric: { fontSize: 34, lineHeight: 38, fontWeight: "800" as const, fontVariant: ["tabular-nums"] as const },
    code: { fontSize: 14, lineHeight: 20, fontWeight: "600" as const, fontFamily: "monospace" },
  } satisfies Record<string, TextStyle>,
  radius: {
    control: 8,
    card: 12,
    panel: 16,
    pill: 999,
  },
  space: {
    xxs: 4,
    xs: 8,
    sm: 12,
    md: 16,
    lg: 24,
    xl: 32,
    xxl: 40,
  },
  motion: {
    pressScale: 0.975,
    pressInMs: 110,
    pressOutMs: 190,
    entranceMs: 260,
    standardSpring: { damping: 18, stiffness: 240, mass: 0.8 },
  },
} as const;

export const runnerElevation: ViewStyle = {
  shadowColor: RunnerTheme.color.night,
  shadowOffset: { width: 0, height: 10 },
  shadowOpacity: 0.12,
  shadowRadius: 20,
  elevation: 5,
};

export const runnerCardShadow: ViewStyle = {
  shadowColor: RunnerTheme.color.night,
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.06,
  shadowRadius: 12,
  elevation: 2,
};

export type RunnerTone = "neutral" | "live" | "warning" | "danger" | "info" | "accent";

export const RunnerToneColors: Readonly<Record<RunnerTone, {
  readonly background: string;
  readonly border: string;
  readonly text: string;
  readonly dot: string;
}>> = {
  neutral: { background: RunnerTheme.color.surfaceRaised, border: RunnerTheme.color.line, text: RunnerTheme.color.textSecondary, dot: RunnerTheme.color.textMuted },
  live: { background: RunnerTheme.color.liveSoft, border: RunnerTheme.color.live, text: RunnerTheme.color.text, dot: RunnerTheme.color.live },
  warning: { background: RunnerTheme.color.warningSoft, border: RunnerTheme.color.warning, text: "#704E0D", dot: RunnerTheme.color.warning },
  danger: { background: RunnerTheme.color.dangerSoft, border: RunnerTheme.color.danger, text: "#8C2C23", dot: RunnerTheme.color.danger },
  info: { background: RunnerTheme.color.infoSoft, border: RunnerTheme.color.info, text: "#264354", dot: RunnerTheme.color.info },
  accent: { background: RunnerTheme.color.signal, border: RunnerTheme.color.signal, text: RunnerTheme.color.onDark, dot: RunnerTheme.color.onDark },
};
