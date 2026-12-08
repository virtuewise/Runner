import assert from "node:assert/strict";
import test from "node:test";
import { RUNNER_LOCALES, resolveRunnerLocale } from "../src/i18n/locale.ts";

test("Runner exposes the intended multilingual locale set", () => {
  assert.deepEqual(RUNNER_LOCALES, ["en", "af", "zu", "xh", "st", "fr", "pt", "es", "sw", "ar", "zh", "hi"]);
});

test("locale negotiation accepts regional and underscore variants", () => {
  assert.equal(resolveRunnerLocale("zu-ZA"), "zu");
  assert.equal(resolveRunnerLocale("af_ZA"), "af");
  assert.equal(resolveRunnerLocale("fr-CA"), "fr");
  assert.equal(resolveRunnerLocale("ZH-hans-CN"), "zh");
});

test("unsupported or missing locales safely fall back to English", () => {
  assert.equal(resolveRunnerLocale("de-DE"), "en");
  assert.equal(resolveRunnerLocale(""), "en");
  assert.equal(resolveRunnerLocale(null), "en");
  assert.equal(resolveRunnerLocale(undefined), "en");
});
