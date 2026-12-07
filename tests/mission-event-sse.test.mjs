import test from "node:test";
import assert from "node:assert/strict";
import { createMissionSseDecoder } from "../src/api/mission-event-sse.ts";

test("decoder handles split chunks, CRLF boundaries, multiline data and durable event IDs", () => {
  const frames = [];
  const decoder = createMissionSseDecoder({ onFrame: frame => frames.push(frame) });
  decoder.push("id: 41\r");
  decoder.push("\nevent: mission\r\ndata: {\"sequence\":41,\r\n");
  decoder.push("data: \"type\":\"mission.updated\"}\r\n\r");
  assert.equal(frames.length, 1, "a trailing CR completes the blank-line delimiter immediately");
  decoder.push("\n");
  assert.deepEqual(frames, [{
    id: "41",
    event: "mission",
    data: "{\"sequence\":41,\n\"type\":\"mission.updated\"}",
  }]);

  decoder.push("event: mission\ndata: {\"sequence\":42}\n\n");
  assert.equal(frames[1].id, "41", "SSE last-event-ID persists when a later frame omits id");
  assert.equal(frames[1].data, "{\"sequence\":42}");
  decoder.finish();
});

test("decoder dispatches CR-only frames without waiting for another chunk", () => {
  const frames = [];
  const decoder = createMissionSseDecoder({ onFrame: frame => frames.push(frame) });
  decoder.push("data: first\r\r");
  assert.deepEqual(frames, [{ id: null, event: "message", data: "first" }]);
  decoder.push("\ndata: second\r\r");
  assert.deepEqual(frames.map(frame => frame.data), ["first", "second"]);
  decoder.finish();
});

test("decoder ignores comments and retry hints and dispatches only data frames", () => {
  const frames = [];
  const decoder = createMissionSseDecoder({ onFrame: frame => frames.push(frame) });
  decoder.push(": keepalive\nretry: 500\nevent: reconnect\ndata: {}\n\n");
  decoder.push("id: 99\n\n");
  assert.deepEqual(frames, [{ id: null, event: "reconnect", data: "{}" }]);
  decoder.finish();
});

test("decoder ignores event IDs containing a null character", () => {
  const frames = [];
  const decoder = createMissionSseDecoder({ onFrame: frame => frames.push(frame) });
  decoder.push("id: invalid\0cursor\ndata: {}\n\n");
  assert.deepEqual(frames, [{ id: null, event: "message", data: "{}" }]);
});

test("decoder bounds individual lines and complete frames", () => {
  const lineDecoder = createMissionSseDecoder({
    onFrame: () => undefined,
    maxLineCharacters: 8,
    maxFrameCharacters: 16,
  });
  assert.throws(() => lineDecoder.push("123456789\n"), /MISSION_SSE_LINE_TOO_LARGE/);

  const frameDecoder = createMissionSseDecoder({
    onFrame: () => undefined,
    maxLineCharacters: 8,
    maxFrameCharacters: 8,
  });
  assert.throws(() => frameDecoder.push("data: 1\n\n"), /MISSION_SSE_FRAME_TOO_LARGE/);
});

test("decoder discards a truncated final frame and rejects use after finish", () => {
  const frames = [];
  const decoder = createMissionSseDecoder({ onFrame: frame => frames.push(frame) });
  decoder.push("id: 8\ndata: incomplete");
  decoder.finish();
  assert.deepEqual(frames, []);
  assert.deepEqual(decoder.state(), { bufferedCharacters: 0, frameCharacters: 0, closed: true });
  assert.throws(() => decoder.push("data: late\n\n"), /MISSION_SSE_DECODER_CLOSED/);
});

test("decoder validates configured bounds", () => {
  assert.throws(() => createMissionSseDecoder({ onFrame: () => undefined, maxLineCharacters: 0 }));
  assert.throws(() => createMissionSseDecoder({
    onFrame: () => undefined,
    maxLineCharacters: 100,
    maxFrameCharacters: 99,
  }));
});
