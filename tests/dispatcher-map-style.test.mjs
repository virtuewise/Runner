import test from "node:test";
import assert from "node:assert/strict";
import { resolveDispatcherMapStyleUrl } from "../src/domain/mission/dispatcher-map-style.ts";

test("accepts a public HTTPS style URL and normalizes it", () => {
  assert.equal(
    resolveDispatcherMapStyleUrl(" https://tiles.example.com/styles/runner "),
    "https://tiles.example.com/styles/runner",
  );
});

test("missing, non-string and blank configuration disables embedded maps", () => {
  for (const value of [undefined, null, 42, "", "   "]) {
    assert.equal(resolveDispatcherMapStyleUrl(value), null);
  }
});

test("rejects non-HTTPS, malformed and overlong URLs", () => {
  for (const value of [
    "http://tiles.example.com/style.json",
    "file:///tmp/style.json",
    "not a URL",
    `https://tiles.example.com/${"a".repeat(2_049)}`,
  ]) assert.equal(resolveDispatcherMapStyleUrl(value), null);
});

test("rejects explicit HTTPS ports including the normalized default port", () => {
  for (const value of [
    "https://tiles.example.com:443/style.json",
    "https://tiles.example.com:8443/style.json",
  ]) assert.equal(resolveDispatcherMapStyleUrl(value), null);
});

test("rejects malformed DNS hostnames", () => {
  for (const value of [
    "https://-tiles.example.com/style.json",
    "https://tiles-.example.com/style.json",
    "https://tiles..example.com/style.json",
    "https://tiles_example.com/style.json",
    `https://${"a".repeat(64)}.example.com/style.json`,
  ]) assert.equal(resolveDispatcherMapStyleUrl(value), null);
});

test("rejects embedded credentials, query tokens and fragments", () => {
  for (const value of [
    "https://user:password@tiles.example.com/style.json",
    "https://tiles.example.com/style.json?key=secret",
    "https://tiles.example.com/style.json#access-token",
  ]) assert.equal(resolveDispatcherMapStyleUrl(value), null);
});

test("rejects demo tiles and all public OpenStreetMap tile subdomains", () => {
  for (const value of [
    "https://demotiles.maplibre.org/style.json",
    "https://demotiles.maplibre.org./style.json",
    "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    "https://tile.openstreetmap.org./{z}/{x}/{y}.png",
    "https://a.tile.openstreetmap.org/{z}/{x}/{y}.png",
    "https://b.tile.openstreetmap.org/{z}/{x}/{y}.png",
    "https://c.tile.openstreetmap.org/{z}/{x}/{y}.png",
  ]) assert.equal(resolveDispatcherMapStyleUrl(value), null);
});

test("rejects local development hosts and private network IP literals", () => {
  for (const value of [
    "https://localhost:8443/style.json",
    "https://map.local/style.json",
    "https://dev.localhost/style.json",
    "https://maps.internal/style.json",
    "https://maps.home.arpa/style.json",
    "https://127.0.0.1/style.json",
    "https://192.168.1.10/style.json",
    "https://10.0.0.4/style.json",
    "https://169.254.169.254/style.json",
    "https://2130706433/style.json",
    "https://0x7f000001/style.json",
    "https://0177.0.0.1/style.json",
    "https://0x7f.0.0.1/style.json",
    "https://[::1]/style.json",
    "https://[::ffff:127.0.0.1]/style.json",
  ]) assert.equal(resolveDispatcherMapStyleUrl(value), null);
});
