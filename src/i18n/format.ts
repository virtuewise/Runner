import type { RunnerLocale } from "./locale.ts";

export function formatRunnerMoney(
  amountMinor: number,
  currency: string,
  locale: RunnerLocale,
): string {
  try {
    const fractionDigits = new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
    }).format(amountMinor / 10 ** fractionDigits);
  } catch {
    return currency + " " + String(amountMinor);
  }
}

export function formatRunnerDateTime(
  value: string | null | undefined,
  locale: RunnerLocale,
): string {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time pending";
  try {
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }
}
