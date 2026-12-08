import type { ViewStyle } from "react-native";

/**
 * Runner's shared visual language.
 * Keep operational status colors semantic and motion restrained: clarity wins over spectacle.
 */
export const RunnerTheme = {
  color: {
    canvas: "#080D12",
    surface: "#101820",
    surfaceRaised: "#17232D",
    surfaceElevated: "#1D2B36",
    line: "#293946",
    lineStrong: "#3A4C59",
    text: "#F4F8FA",
    textSecondary: "#A7B6C2",
    textMuted: "#718391",
    signal: "#FF7138",
    signalSoft: "#3B241B",
    live: "#65E6B1",
    liveSoft: "#14372D",
    warning: "#FFC46B",
    danger: "#FF817D",
    info: "#78C8FF",
  },
  radius: {
    control: 12,
    card: 18,
    panel: 24,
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
  shadowColor: "#000000",
  shadowOffset: { width: 0, height: 10 },
  shadowOpacity: 0.22,
  shadowRadius: 20,
  elevation: 8,
};
