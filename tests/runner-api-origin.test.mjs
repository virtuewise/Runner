import assert from "node:assert/strict";
import test from "node:test";
import { resolveRunnerApiOrigin } from "../src/mobile/runner-api-origin.ts";

test("requires an explicit Runner API origin", () => {
  assert.throws(() => resolveRunnerApiOrigin(undefined), /RUNNER_API_NOT_CONFIGURED/);
  assert.throws(() => resolveRunnerApiOrigin("  "), /RUNNER_API_NOT_CONFIGURED/);
});

test("accepts a clean HTTPS production origin", () => {
  assert.equal(
    resolveRunnerApiOrigin("https://api.runner.example"),
    "https://api.runner.example",
  );
});

test("allows HTTP only for local development loopback", () => {
  assert.equal(resolveRunnerApiOrigin("http://localhost:8080"), "http://localhost:8080");
  assert.equal(resolveRunnerApiOrigin("http://127.0.0.1:3000"), "http://127.0.0.1:3000");
  assert.equal(resolveRunnerApiOrigin("http://[::1]:3000"), "http://[::1]:3000");
});

test("rejects insecure, credentialed, or path-scoped API URLs", () => {
  for (const value of [
    "http://api.runner.example",
    "https://user:pass@api.runner.example",
    "https://api.runner.example/v1",
    "https://api.runner.example?token=unsafe",
    "https://api.runner.example#fragment",
    "not-a-url",
  ]) {
    assert.throws(() => resolveRunnerApiOrigin(value), undefined, value);
  }
});
