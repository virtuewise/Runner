import type { ViewStyle } from "react-native";

/**
 * Runner's earth-and-olive identity.
 * Brand surfaces use warm ivory; deep olive carries primary emphasis; sage is
 * reserved for secondary emphasis and positive operational states.
 */
export const RunnerTheme = {
  color: {
    canvas: "#FEFAE0",
    surface: "#F5F0D8",
    surfaceRaised: "#EAE5CA",
    surfaceElevated: "#E5E8D4",
    line: "#C8C9AD",
    lineStrong: "#AEB594",
    text: "#283618",
    textSecondary: "#606C38",
    textMuted: "#606C38",
    brandOlive: "#435027",
    signal: "#283618",
    signalSoft: "#E5E8D4",
    live: "#606C38",
    liveSoft: "#E5E8D4",
    warning: "#805B16",
    danger: "#A33C32",
    info: "#385B70",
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
  shadowColor: "#283618",
  shadowOffset: { width: 0, height: 10 },
  shadowOpacity: 0.12,
  shadowRadius: 20,
  elevation: 5,
};

export const runnerCardShadow: ViewStyle = {
  shadowColor: "#283618",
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
  neutral: { background: "#EAE5CA", border: "#C8C9AD", text: "#4F5A2E", dot: "#606C38" },
  live: { background: "#DCE8D2", border: "#606C38", text: "#283618", dot: "#278D62" },
  warning: { background: "#F4E7C5", border: "#C4953A", text: "#704E0D", dot: "#805B16" },
  danger: { background: "#F6DDD8", border: "#C96A5E", text: "#8C2C23", dot: "#A33C32" },
  info: { background: "#DCE7ED", border: "#6D93A8", text: "#264354", dot: "#385B70" },
  accent: { background: "#283618", border: "#283618", text: "#FEFAE0", dot: "#FEFAE0" },
};

