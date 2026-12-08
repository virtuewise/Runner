export const RUNNER_LOCALES = ["en", "af", "zu", "xh", "st", "fr", "pt", "es", "sw", "ar", "zh", "hi"] as const;
export type RunnerLocale = (typeof RUNNER_LOCALES)[number];

export const RUNNER_LOCALE_LABELS: Record<RunnerLocale, string> = {
  en: "English", af: "Afrikaans", zu: "isiZulu", xh: "isiXhosa", st: "Sesotho",
  fr: "Français", pt: "Português", es: "Español", sw: "Kiswahili", ar: "العربية",
  zh: "中文", hi: "हिन्दी",
};

export function resolveRunnerLocale(locale?: string | null): RunnerLocale {
  const language = locale?.trim().toLowerCase().split(/[-_]/)[0];
  return RUNNER_LOCALES.find(candidate => candidate === language) ?? "en";
}
