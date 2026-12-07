import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { startRunnerProcess } from "../src/server/runner-process.ts";

function fakeWorker(events, stopError = null) {
  return {
    stopCalls: 0,
    async stop() {
      this.stopCalls += 1;
      events.push("worker-stopped");
      if (stopError) throw stopError;
    },
  };
}

test("process supervisor starts HTTP before worker and drains both before closing PostgreSQL", async () => {
  const events = [];
  const server = createServer((_request, response) => response.end("RUNNER"));
  const worker = fakeWorker(events);
  const runtime = await startRunnerProcess({
    server, host: "127.0.0.1", port: 0,
    startOutboxWorker() {
      assert.equal(server.listening, true);
      events.push("worker-started");
      return worker;
    },
    async closeDatabase() { events.push("database-closed"); },
    onError() {}, installSignalHandlers: false,
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const response = await fetch("http://127.0.0.1:" + address.port);
  assert.equal(await response.text(), "RUNNER");
  await Promise.all([runtime.stop(), runtime.stop()]);
  assert.equal(worker.stopCalls, 1);
  assert.deepEqual(events, ["worker-started", "worker-stopped", "database-closed"]);
  assert.equal(server.listening, false);
});

test("process supervisor cleans up HTTP and PostgreSQL if worker startup fails", async () => {
  const server = createServer((_request, response) => response.end("RUNNER"));
  let databaseClosed = false;
  await assert.rejects(startRunnerProcess({
    server, host: "127.0.0.1", port: 0,
    startOutboxWorker() { throw new Error("publisher initialization failed"); },
    async closeDatabase() { databaseClosed = true; },
    onError() {}, installSignalHandlers: false,
  }), /publisher initialization failed/);
  assert.equal(server.listening, false);
  assert.equal(databaseClosed, true);
});

test("process supervisor still closes PostgreSQL when worker shutdown reports an error", async () => {
  const server = createServer((_request, response) => response.end("RUNNER"));
  let databaseClosed = false;
  const workerError = new Error("worker shutdown failed");
  const worker = fakeWorker([], workerError);
  const runtime = await startRunnerProcess({
    server, host: "127.0.0.1", port: 0,
    startOutboxWorker: () => worker,
    async closeDatabase() { databaseClosed = true; },
    onError() {}, installSignalHandlers: false,
  });
  await assert.rejects(runtime.stop(), AggregateError);
  assert.equal(server.listening, false);
  assert.equal(databaseClosed, true);
  assert.equal(worker.stopCalls, 1);
});

test("process supervisor rejects invalid bind configuration and closes PostgreSQL", async () => {
  const server = createServer();
  let databaseClosed = false;
  await assert.rejects(startRunnerProcess({
    server, host: " ", port: 70_000,
    startOutboxWorker: () => fakeWorker([]),
    async closeDatabase() { databaseClosed = true; },
    onError() {}, installSignalHandlers: false,
  }), /host must not be empty/);
  assert.equal(server.listening, false);
  assert.equal(databaseClosed, true);
});

test("process supervisor closes PostgreSQL when the HTTP port cannot be bound", async () => {
  const blocker = createServer();
  blocker.listen(0, "127.0.0.1");
  await once(blocker, "listening");
  const address = blocker.address();
  assert.ok(address && typeof address !== "string");

  const server = createServer();
  let databaseClosed = false;
  try {
    await assert.rejects(startRunnerProcess({
      server, host: "127.0.0.1", port: address.port,
      startOutboxWorker: () => fakeWorker([]),
      async closeDatabase() { databaseClosed = true; },
      onError() {}, installSignalHandlers: false,
    }), /EADDRINUSE/);
    assert.equal(server.listening, false);
    assert.equal(databaseClosed, true);
  } finally {
    await new Promise((resolve, reject) => blocker.close(error => error ? reject(error) : resolve()));
  }
});
