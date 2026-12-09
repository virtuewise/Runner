import assert from "node:assert/strict";
import test from "node:test";
import { formatRunnerDateTime, formatRunnerMoney } from "../src/i18n/format.ts";

test("money formatting follows the selected Runner locale", () => {
  const expected = new Intl.NumberFormat("af", {
    style: "currency",
    currency: "ZAR",
  }).format(125);
  assert.equal(formatRunnerMoney(12500, "ZAR", "af"), expected);
});

test("money formatting preserves currency minor units", () => {
  const expected = new Intl.NumberFormat("en", {
    style: "currency",
    currency: "JPY",
  }).format(125);
  assert.equal(formatRunnerMoney(125, "JPY", "en"), expected);
});

test("invalid currency falls back to an explicit amount and currency code", () => {
  assert.equal(formatRunnerMoney(12500, "INVALID", "en"), "INVALID 12500");
});

test("date formatting follows the selected locale and handles invalid values", () => {
  const value = "2026-12-09T08:00:00.000Z";
  const expected = new Intl.DateTimeFormat("zu", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
  assert.equal(formatRunnerDateTime(value, "zu"), expected);
  assert.equal(formatRunnerDateTime("not-a-date", "en"), "Time pending");
  assert.equal(formatRunnerDateTime(null, "en"), "Not scheduled");
});
