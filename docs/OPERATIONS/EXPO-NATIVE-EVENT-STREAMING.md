# Expo native event streaming

Runner uses the Fetch streaming implementation supplied by Expo SDK 58 for
mobile Server-Sent Events. The expo/fetch API exposes a WHATWG
ReadableStream response body on Android and iOS; it also provides the
streaming text decoder primitives used by the adapter.

## Architecture

- src/api/fetch-event-stream-adapter.ts adapts a streaming Fetch implementation
  to Runner's decoded-text async-iterable contract.
- src/mobile/expo-api-session.ts injects Expo's fetch into the existing
  authenticated API session. Bearer-token acquisition, /v1/ origin checks,
  Last-Event-ID, response validation and abort ownership remain in the
  authenticated session boundary.
- The adapter decodes UTF-8 incrementally, so multibyte characters split across
  network chunks are preserved. It cancels the reader when iteration stops
  early and closes unused error/non-SSE response bodies.
- The existing incremental SSE decoder remains responsible for framing and
  event parsing. The replay API remains the durable recovery source of truth.

## Platform and release constraints

- This removes the need for a custom Kotlin/OkHttp bridge on the current Expo
  SDK 58 baseline; no additional runtime dependency is introduced.
- The Expo session factory is an explicit mobile-host integration point. A
  host must construct its authenticated session with createExpoApiSession;
  generic/server API sessions remain transport-neutral.
- The mission screen is not switched to SSE by this adapter alone. A later
  integration must connect the stream to validated mission events, acknowledge
  sequence cursors only after successful snapshot/replay processing, reconnect
  with bounded backoff and server Retry-After, and retain polling fallback.
- Android bundle export is not equivalent to a native device build. The
  Android development build and real-device lifecycle/cancellation checks are
  still required before enabling streaming in the mission experience.

## Validation

Unit tests cover incremental UTF-8 decoding across chunk boundaries, request
signal/header propagation, no-store GET semantics, early-consumer cancellation,
and cleanup of error response bodies.
