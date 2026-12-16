import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PUSH_DELIVERY_POLICY,
  maxPushDevicesPerUser,
  parseDeviceId,
  parsePushDeviceRegistration,
  processPushDeliveries,
  processPushReceipts,
  toExpoPushMessage,
  validatePushDeliveryPolicy,
} from "../src/domain/mission/push-notifications.ts";
import { createPushDeviceHandlers } from "../src/api/push-device-handlers.ts";
import { createExpoPushTransport, EXPO_PUSH_RECEIPTS_URL, EXPO_PUSH_SEND_URL } from "../src/server/expo-push-transport.ts";
import { createRunnerOperationsClient } from "../src/api/runner-operations-client.ts";
import { parsePushRoute, pushRouteOfData } from "../src/mobile/runner-push-route.ts";

const TOKEN = "ExponentPushToken[aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee]";
const NOW = "2026-12-16T10:00:00.000Z";
const MISSION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function delivery(overrides = {}) {
  return {
    id: "d1", leaseToken: "lease-1", attempts: 1, deviceRowId: "dev-row-1",
    expoPushToken: TOKEN, route: `/mission/${MISSION}`, title: "New mission", body: "Pickup in 2 km",
    eventType: "dispatch.offer_created", ...overrides,
  };
}

function fakeDeliveryStore(due = [], receipts = []) {
  const calls = { sent: [], retried: [], failed: [], disabled: [], recorded: [] };
  let sentResult = true;
  return {
    calls,
    setSentResult(value) { sentResult = value; },
    async claimDue(input) { calls.claimDue = input; return due; },
    async markSent(input) { calls.sent.push(input); return sentResult; },
    async scheduleRetry(input) { calls.retried.push(input); return true; },
    async fail(input) { calls.failed.push(input); return true; },
    async disableDevice(input) { calls.disabled.push(input); },
    async claimReceipts(input) { calls.claimReceipts = input; return receipts; },
    async recordReceipt(input) { calls.recorded.push(input); },
  };
}

test("push device registration validates device ID, Expo token and platform", () => {
  assert.deepEqual(parsePushDeviceRegistration({ deviceId: "device-1234", token: TOKEN, platform: "android" }),
    { deviceId: "device-1234", token: TOKEN, platform: "android" });
  assert.equal(parsePushDeviceRegistration({ deviceId: "device-1234", token: TOKEN, platform: "web" }), null);
  assert.equal(parsePushDeviceRegistration({ deviceId: "device-1234", token: "fcm-raw-token", platform: "android" }), null);
  assert.equal(parsePushDeviceRegistration({ deviceId: "bad id", token: TOKEN, platform: "ios" }), null);
  assert.equal(parsePushDeviceRegistration({ deviceId: "device-1234", token: TOKEN, platform: "ios", userId: "x" }).userId, undefined);
  assert.equal(parsePushDeviceRegistration([]), null);
  assert.equal(parsePushDeviceRegistration(null), null);
  assert.equal(parseDeviceId("device-1234"), "device-1234");
  assert.equal(parseDeviceId("../../etc"), null);
  assert.equal(maxPushDevicesPerUser(), 10);
});

test("push delivery policy rejects unsafe bounds", () => {
  assert.doesNotThrow(() => validatePushDeliveryPolicy(DEFAULT_PUSH_DELIVERY_POLICY));
  assert.throws(() => validatePushDeliveryPolicy({ ...DEFAULT_PUSH_DELIVERY_POLICY, batchSize: 0 }), /Invalid push delivery policy/);
  assert.throws(() => validatePushDeliveryPolicy({ ...DEFAULT_PUSH_DELIVERY_POLICY, batchSize: 101 }), /Invalid push delivery policy/);
  assert.throws(() => validatePushDeliveryPolicy({ ...DEFAULT_PUSH_DELIVERY_POLICY, leaseSeconds: 1 }), /Invalid push delivery policy/);
  assert.throws(() => validatePushDeliveryPolicy({ ...DEFAULT_PUSH_DELIVERY_POLICY, maxBackoffSeconds: 1 }), /Invalid push delivery policy/);
});

test("Expo message carries the alert channel and allow-listed data only", () => {
  const message = toExpoPushMessage(delivery());
  assert.equal(message.to, TOKEN);
  assert.equal(message.channelId, "runner-alerts");
  assert.deepEqual(message.data, { route: `/mission/${MISSION}`, eventType: "dispatch.offer_created" });
  assert.equal(message.priority, "high");
});

test("push deliveries mark accepted tickets as sent and keep the lease token", async () => {
  const store = fakeDeliveryStore([delivery()]);
  const tickets = [];
  const transport = {
    async send(messages) { tickets.push(...messages); return [{ status: "ok", id: "11111111-2222-4333-8444-555555555555" }]; },
    async receipts() { return new Map(); },
  };
  const result = await processPushDeliveries({ store, transport, now: NOW });
  assert.deepEqual(result, { claimed: 1, sent: 1, retried: 0, failed: 0, leaseLost: 0, devicesDisabled: 0 });
  assert.equal(tickets.length, 1);
  assert.deepEqual(store.calls.claimDue, { now: NOW, limit: 50, leaseSeconds: 60 });
  assert.equal(store.calls.sent[0].leaseToken, "lease-1");
  assert.equal(store.calls.sent[0].receiptId, "11111111-2222-4333-8444-555555555555");
});

test("DeviceNotRegistered tickets disable the device and fail the delivery permanently", async () => {
  const store = fakeDeliveryStore([delivery()]);
  const transport = {
    async send() { return [{ status: "error", errorCode: "DeviceNotRegistered" }]; },
    async receipts() { return new Map(); },
  };
  const result = await processPushDeliveries({ store, transport, now: NOW });
  assert.equal(result.failed, 1);
  assert.equal(result.devicesDisabled, 1);
  assert.equal(store.calls.disabled[0].reason, "device_not_registered");
  assert.equal(store.calls.failed[0].errorCode, "DeviceNotRegistered");
  assert.equal(store.calls.retried.length, 0);
});

test("InvalidCredentials fails the delivery without disabling registered devices", async () => {
  const store = fakeDeliveryStore([delivery()]);
  const transport = {
    async send() { return [{ status: "error", errorCode: "InvalidCredentials" }]; },
    async receipts() { return new Map(); },
  };
  const result = await processPushDeliveries({ store, transport, now: NOW });
  assert.equal(result.failed, 1);
  assert.equal(result.devicesDisabled, 0);
  assert.equal(store.calls.disabled.length, 0);
  assert.equal(store.calls.failed[0].errorCode, "InvalidCredentials");
  assert.equal(store.calls.retried.length, 0);
});

test("transient failures retry with bounded exponential back-off, then fail at the attempt limit", async () => {
  const first = fakeDeliveryStore([delivery({ attempts: 1 })]);
  const transport = {
    async send() { return [{ status: "error", errorCode: "MessageRateExceeded" }]; },
    async receipts() { return new Map(); },
  };
  const result = await processPushDeliveries({ store: first, transport, now: NOW });
  assert.equal(result.retried, 1);
  const availableAt = Date.parse(first.calls.retried[0].availableAt);
  assert.ok(availableAt > Date.parse(NOW));
  assert.ok(availableAt - Date.parse(NOW) <= DEFAULT_PUSH_DELIVERY_POLICY.maxBackoffSeconds * 1000);

  const last = fakeDeliveryStore([delivery({ attempts: DEFAULT_PUSH_DELIVERY_POLICY.maxAttempts })]);
  const exhausted = await processPushDeliveries({ store: last, transport, now: NOW });
  assert.equal(exhausted.failed, 1);
  assert.equal(last.calls.retried.length, 0);
});

test("transport outages retry the batch instead of dropping alerts", async () => {
  const store = fakeDeliveryStore([delivery(), delivery({ id: "d2" })]);
  const transport = {
    async send() { throw new Error("network down"); },
    async receipts() { return new Map(); },
  };
  const result = await processPushDeliveries({ store, transport, now: NOW });
  assert.equal(result.retried, 2);
  assert.ok(store.calls.retried.every(call => call.errorCode === "transport_unavailable"));
});

test("mismatched ticket counts and lost leases are counted without acknowledging foreign work", async () => {
  const store = fakeDeliveryStore([delivery(), delivery({ id: "d2" })]);
  store.setSentResult(false);
  const transport = {
    async send() { return [{ status: "ok", id: "11111111-2222-4333-8444-555555555555" }]; },
    async receipts() { return new Map(); },
  };
  const result = await processPushDeliveries({ store, transport, now: NOW });
  assert.equal(result.retried, 2);
  assert.equal(result.leaseLost, 0);

  const leased = fakeDeliveryStore([delivery()]);
  leased.setSentResult(false);
  const single = await processPushDeliveries({
    store: leased, now: NOW,
    transport: { async send() { return [{ status: "ok" }]; }, async receipts() { return new Map(); } },
  });
  assert.equal(single.leaseLost, 1);
});

test("receipts record success, pending and device failures", async () => {
  const refs = [
    { id: "d1", receiptId: "11111111-2222-4333-8444-555555555555" },
    { id: "d2", receiptId: "22222222-2222-4333-8444-555555555555" },
    { id: "d3", receiptId: "33333333-2222-4333-8444-555555555555" },
  ];
  const store = fakeDeliveryStore([], refs);
  const transport = {
    async send() { return []; },
    async receipts() {
      return new Map([
        ["11111111-2222-4333-8444-555555555555", { status: "ok" }],
        ["22222222-2222-4333-8444-555555555555", { status: "error", errorCode: "DeviceNotRegistered" }],
      ]);
    },
  };
  const result = await processPushReceipts({ store, transport, now: NOW });
  assert.deepEqual(result, { checked: 1, failed: 1, pending: 1 });
  assert.deepEqual(store.calls.recorded.map(entry => entry.outcome), ["ok", "device_not_registered"]);

  const outage = fakeDeliveryStore([], refs);
  await assert.rejects(() => processPushReceipts({
    store: outage, now: NOW,
    transport: { async send() { return []; }, async receipts() { throw new Error("down"); } },
  }), /PUSH_RECEIPTS_UNAVAILABLE/);
});

test("push device handlers derive ownership from the verified principal", async () => {
  const registered = [];
  const revoked = [];
  const devices = {
    async register(input) {
      registered.push(input);
      return { deviceId: input.registration.deviceId, platform: input.registration.platform, enabled: true,
        disabledReason: null, createdAt: NOW, lastSeenAt: NOW };
    },
    async revoke(input) { revoked.push(input); return input.deviceId === "device-1234"; },
    async list(userId) { return [{ deviceId: userId }]; },
  };
  const principal = { actorId: "runner-1", role: "runner" };
  const handlers = createPushDeviceHandlers({
    authenticate: async request => request.headers.get("authorization") ? principal : null,
    devices, now: () => NOW,
  });
  const authed = { authorization: "Bearer token", "content-type": "application/json" };

  const ok = await handlers.register(new Request("https://api.test/v1/push/devices", {
    method: "POST", headers: authed,
    body: JSON.stringify({ deviceId: "device-1234", token: TOKEN, platform: "ios", userId: "attacker" }),
  }));
  assert.equal(ok.status, 201);
  assert.equal(registered[0].userId, "runner-1");
  assert.equal(registered[0].now, NOW);
  assert.equal("userId" in registered[0].registration, false);

  assert.equal((await handlers.register(new Request("https://api.test/v1/push/devices", {
    method: "POST", body: JSON.stringify({ deviceId: "device-1234", token: TOKEN, platform: "ios" }),
  }))).status, 401);
  assert.equal((await handlers.register(new Request("https://api.test/v1/push/devices", {
    method: "POST", headers: authed, body: "{not json",
  }))).status, 400);
  assert.equal((await handlers.register(new Request("https://api.test/v1/push/devices", { method: "PUT", headers: authed }))).status, 405);

  const listed = await handlers.list(new Request("https://api.test/v1/push/devices", { headers: authed }));
  assert.deepEqual(await listed.json(), { devices: [{ deviceId: "runner-1" }] });

  const missing = await handlers.revoke(new Request("https://api.test/v1/push/devices/revoke", {
    method: "POST", headers: authed, body: JSON.stringify({ deviceId: "device-9999" }),
  }));
  assert.equal(missing.status, 404);
  const gone = await handlers.revoke(new Request("https://api.test/v1/push/devices/revoke", {
    method: "POST", headers: authed, body: JSON.stringify({ deviceId: "device-1234" }),
  }));
  assert.equal(gone.status, 200);
  assert.deepEqual(revoked.at(-1), { userId: "runner-1", deviceId: "device-1234", now: NOW });
});

function fakeFetch(status, body) {
  const requests = [];
  const fetcher = async (url, init) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { requests, fetcher };
}

test("Expo transport sends tokens in the body and the access token only as a header", async () => {
  const ok = fakeFetch(200, { data: [
    { status: "ok", id: "11111111-2222-4333-8444-555555555555" },
    { status: "error", message: "bad", details: { error: "DeviceNotRegistered" } },
  ] });
  const transport = createExpoPushTransport({ accessToken: "secret-token", fetchImpl: ok.fetcher });
  const tickets = await transport.send([toExpoPushMessage(delivery()), toExpoPushMessage(delivery({ id: "d2" }))]);
  assert.deepEqual(tickets, [
    { status: "ok", id: "11111111-2222-4333-8444-555555555555" },
    { status: "error", errorCode: "DeviceNotRegistered" },
  ]);
  assert.equal(ok.requests[0].url, EXPO_PUSH_SEND_URL);
  assert.equal(ok.requests[0].init.headers.authorization, "Bearer secret-token");
  assert.equal(ok.requests[0].init.redirect, "error");
  assert.equal(ok.requests[0].body.length, 2);
  assert.ok(!JSON.stringify(ok.requests[0].init.headers).includes(TOKEN));

  const plain = fakeFetch(200, { data: [{ status: "ok" }] });
  await createExpoPushTransport({ fetchImpl: plain.fetcher }).send([toExpoPushMessage(delivery())]);
  assert.equal(plain.requests[0].init.headers.authorization, undefined);

  await assert.rejects(() => transport.send([]), /1 to 100/);
  const failing = fakeFetch(503, { errors: [] });
  await assert.rejects(() => createExpoPushTransport({ fetchImpl: failing.fetcher }).send([toExpoPushMessage(delivery())]),
    /PUSH_PROVIDER_UNAVAILABLE/);
  const garbage = fakeFetch(200, "not-json");
  await assert.rejects(() => createExpoPushTransport({ fetchImpl: garbage.fetcher }).send([toExpoPushMessage(delivery())]),
    /PUSH_PROVIDER_INVALID_RESPONSE/);
  const huge = fakeFetch(200, "x".repeat(1_048_577));
  await assert.rejects(() => createExpoPushTransport({ fetchImpl: huge.fetcher }).send([toExpoPushMessage(delivery())]),
    /TOO_LARGE/);
  assert.throws(() => createExpoPushTransport({ accessToken: "a".repeat(1025) }), /too long/);
});

test("Expo receipts are requested once per unique valid id", async () => {
  const fake = fakeFetch(200, { data: {
    "11111111-2222-4333-8444-555555555555": { status: "ok" },
    "22222222-2222-4333-8444-555555555555": { status: "error", details: { error: "DeviceNotRegistered" } },
    "33333333-2222-4333-8444-555555555555": { status: "weird" },
  } });
  const transport = createExpoPushTransport({ fetchImpl: fake.fetcher });
  const receipts = await transport.receipts([
    "11111111-2222-4333-8444-555555555555",
    "11111111-2222-4333-8444-555555555555",
    "22222222-2222-4333-8444-555555555555",
    "33333333-2222-4333-8444-555555555555",
    "not-a-request-id",
  ]);
  assert.equal(fake.requests[0].url, EXPO_PUSH_RECEIPTS_URL);
  assert.deepEqual(fake.requests[0].body.ids, [
    "11111111-2222-4333-8444-555555555555",
    "22222222-2222-4333-8444-555555555555",
    "33333333-2222-4333-8444-555555555555",
  ]);
  assert.deepEqual(Array.from(receipts.entries()), [
    ["11111111-2222-4333-8444-555555555555", { status: "ok" }],
    ["22222222-2222-4333-8444-555555555555", { status: "error", errorCode: "DeviceNotRegistered" }],
  ]);
  assert.equal((await transport.receipts(["not-a-request-id"])).size, 0);
});

function mockPushSession() {
  const calls = [];
  return {
    calls,
    async get(path) {
      calls.push({ method: "GET", path });
      if (path === "/v1/push/devices") return { devices: [{ deviceId: "device-1234" }] };
      throw new Error("Unexpected GET " + path);
    },
    async post(path, body) {
      calls.push({ method: "POST", path, body });
      if (path === "/v1/push/devices") return { device: { deviceId: body.deviceId, platform: body.platform } };
      return { revoked: true };
    },
  };
}

test("Runner client registers, lists and revokes push devices with validated input", async () => {
  const session = mockPushSession();
  const client = createRunnerOperationsClient(session);
  const device = await client.registerPushDevice({ deviceId: "device-1234", token: TOKEN, platform: "android" });
  assert.equal(device.deviceId, "device-1234");
  assert.deepEqual(session.calls[0], {
    method: "POST", path: "/v1/push/devices",
    body: { deviceId: "device-1234", token: TOKEN, platform: "android" },
  });
  assert.equal((await client.listPushDevices())[0].deviceId, "device-1234");
  await client.revokePushDevice("device-1234");
  assert.equal(session.calls.at(-1).path, "/v1/push/devices/revoke");

  const before = session.calls.length;
  await assert.rejects(() => client.registerPushDevice({ deviceId: "device-1234", token: "fcm-raw", platform: "android" }), /Invalid Expo push token/);
  await assert.rejects(() => client.registerPushDevice({ deviceId: "bad id", token: TOKEN, platform: "ios" }), /Invalid push device ID/);
  await assert.rejects(() => client.registerPushDevice({ deviceId: "device-1234", token: TOKEN, platform: "web" }), /Invalid push platform/);
  await assert.rejects(() => client.revokePushDevice("../x"), /Invalid push device ID/);
  assert.equal(session.calls.length, before);
});

test("notification deep links are allow-listed", () => {
  assert.deepEqual(parsePushRoute("/operations"), { pathname: "/operations" });
  assert.deepEqual(parsePushRoute(`/mission/${MISSION.toUpperCase()}`),
    { pathname: "/mission/[missionId]", missionId: MISSION });
  assert.equal(parsePushRoute("/mission/not-a-uuid"), null);
  assert.equal(parsePushRoute("/admin"), null);
  assert.equal(parsePushRoute(`https://evil.test/mission/${MISSION}`), null);
  assert.equal(parsePushRoute(`/operations/${MISSION}`), null);
  assert.equal(parsePushRoute(42), null);
  assert.equal(parsePushRoute("/" + "a".repeat(201)), null);
  assert.deepEqual(pushRouteOfData({ route: "/operations" }), { pathname: "/operations" });
  assert.equal(pushRouteOfData(null), null);
  assert.equal(pushRouteOfData(["route"]), null);
});
