# Live Mission Tracking

Status: Durable mission replay is available over authenticated HTTP. The bounded
Server-Sent Events endpoint, transport-neutral frame decoder, Expo SDK 58
streaming Fetch adapter and explicit mobile API-session factory are implemented.
The mission screen now starts a lifecycle-bound SSE wake-up watcher when its
installed authenticated session provides streaming. SSE frames only trigger a
replay read; replay plus a fresh tracking snapshot remain authoritative for
sequence acknowledgement. Sessions without streaming retain replay-aware
polling. No live production endpoint is deployed.

## Expo authenticated host installation

- `src/mobile/expo-runner-session.ts` provides the single mobile host entry
  point: `configureExpoRunnerMobileSession({ baseUrl, accountId, getAccessToken })`.
- Call it from the approved identity provider's verified sign-in/session
  callback. Supply the stable authenticated subject as `accountId`, a
  configured HTTPS API origin as `baseUrl`, and a callback that obtains a
  fresh access token from the identity SDK. Do not persist tokens or embed them directly in source code
  in Runner application code.
- The bridge creates the Expo SDK 58 streaming API session and installs it
  together with the native location runtime. The mission screen will then
  advertise SSE wake-ups when this installed session supports streaming.
- Call `signOutExpoRunnerMobileSession()` from the identity provider's
  sign-out path so queued location state, consent and the API session are
  cleared through the existing supervised runtime.
- No identity provider is selected or wired into the app in this change.
  The host integration callback, issuer/audience configuration, token
  verification keys and production API origin remain deployment inputs.
  Until that host callback is connected, the mission screen remains in its
  authenticated-session-required state; no demo identity or token is created.

## Replay API

- `GET /v1/missions/{missionId}/events?after={sequence}&limit={limit}` returns
  ordered event metadata after the supplied sequence cursor.
- Pages contain at most 100 events and expose a continuation cursor.
- The server authorizes the requester, assigned Runner, dispatcher or trust
  operator from the verified principal.
- Raw event payloads and private location data are not included in replay items.

## Server-Sent Events transport

- `GET /v1/missions/{missionId}/events/stream` opens an authenticated SSE stream.
- Resume with the standard `Last-Event-ID` header or the initial `after` query
  parameter. On reconnect, `Last-Event-ID` takes precedence.
- Each event frame uses its durable sequence as the SSE event ID. The event data
  is the same metadata-only replay item returned by the replay API.
- The stream reads at most 100 events per database page and emits one frame per
  stream pull so downstream backpressure limits further database reads.
- Empty event pages are polled at a bounded one-second cadence by default;
  comment heartbeats are emitted every 15 seconds.
- The process enforces a ceiling of 100 concurrent streams and returns HTTP 503
  with a five-second retry hint when full. Connections close after five minutes
  with a reconnect event. Clients must reconnect using the last fully processed
  event ID; the durable replay log remains the recovery source of truth.
- Request cancellation stops the stream. No background worker, broker, paid
  service or new runtime dependency is introduced.
- This is database-backed polling behind an SSE response, not PostgreSQL
  notifications or a separate message broker. Host-level connection limits,
  TLS termination, rate limiting and production deployment remain host duties.

## Mobile client lifecycle

- The mission screen creates one feed for the current mission and authenticated
  app session.
- The feed reads through the typed operations client; the optional SSE watcher
  is started only when the installed session advertises a streaming transport.
  It is stopped on background, offline, sign-out, mission change and unmount.
- The feed reads through the typed operations client; it never sends actor
  identity or role supplied by the screen.
- The initial read is immediate. Subsequent reads default to a five-second
  interval.
- Replay pages are drained in sequence order; the cursor advances only after a
  corresponding tracking snapshot succeeds.
- Polling pauses when the device reports no usable network, the app enters the
  background, or the authenticated session is removed.
- Polling resumes immediately when the app returns to the foreground with
  connectivity or the network recovers.
- Repeated read failures use bounded exponential backoff. A successful read
  resets the backoff.
- The feed suppresses duplicate and stale snapshots using mission version and
  event sequence. A stopped feed ignores late in-flight responses.

## Mobile SSE decoder and authenticated transport boundary

- `src/api/mission-event-sse.ts` incrementally parses decoded text chunks
  without owning the HTTP connection or authentication.
- Handles LF, CRLF and CR line endings, including terminators split across
  chunks.
- Supports event names, persistent last-event IDs and multi-line data fields;
  ignores comments and retry hints.
- Enforces bounded line and frame sizes and discards incomplete frames at
  end-of-stream.
- `createApiSession` now exposes `openEventStream(path, signal)` and injects
  a fresh bearer token, same-origin `/v1/` path validation, no-store headers
  and the `text/event-stream` accept header.
- The stream is opened only through an explicitly injected host adapter. The
  session validates HTTP 200 and the SSE content type, preserves numeric
  `Retry-After` guidance for server capacity responses, and passes through the
  caller's abort signal. The mobile watcher validates each metadata payload and
  requires its SSE ID to match its sequence; frames are wake-up hints only.
- The typed operations client exposes a mission-scoped stream method. It
  validates the mission ID and non-negative safe-integer cursor, supplies the
  cursor as both the initial `after` query and `Last-Event-ID` header, and
  preserves the session's fail-closed behavior when streaming is unavailable.
- The adapter contract uses an async iterable of decoded text chunks. This
  deliberately avoids assuming that React Native's global fetch exposes a
  standards-compliant streaming response body.
- The Expo SDK 58 streaming Fetch adapter is implemented in
  `src/api/fetch-event-stream-adapter.ts` and exposed through
  `src/mobile/expo-api-session.ts`; it avoids a custom Kotlin/OkHttp bridge.
  It is used by the mission screen only when the installed authenticated
  session explicitly provides this transport. Android native runtime,
  real-device lifecycle and cancellation behavior must be verified before
  treating SSE as production-ready. Replay-aware polling remains active as the
  authoritative recovery fallback.

## Dispatcher location freshness

- The dispatcher queue distinguishes `fresh`, `stale`, `not_shared` and
  `unavailable` location states for assigned Runners.
- Only an explicitly enabled `active_mission` sharing consent allows a
  location snapshot to participate in the dispatcher read model.
- Expired snapshots can signal that a fix is stale, but their latitude,
  longitude, accuracy and capture timestamp are not returned as a location.
  The UI shows the expiry time as operational freshness metadata only.
- A Runner who has disabled sharing is shown as `not_shared`; no coordinates
  are exposed. An unassigned Runner or one without a snapshot is
  `unavailable`.
- The dispatcher location-gap filter continues to include every queue item
  without a fresh location. This is an operational exception signal, not
  permission to request or infer background location.

## User-visible behavior

- The screen identifies successful synchronization as live event sync, not push.
- The last successful synchronization time is shown.
- During transient failures, the last verified snapshot remains visible with a
  degraded-sync notice rather than being replaced with fabricated or empty data.
- A fresh authenticated read remains the source of truth. Location is
  supplemental, consent-gated and expiry-limited.

## Security and resource boundaries

- Every read and stream open uses verified bearer authentication and
  server-side mission authorization.
- The stream exposes event metadata only; it never serializes raw event payloads.
- The feed stores no mission payload in persistent localStorage.
- Polling is stopped and listeners are removed when the screen unmounts or the
  mission/session changes.
- App background and offline states stop mobile network reads; no background
  location or background tracking is introduced.
- Neither replay nor SSE implies a deployed production identity provider, push
  notifications, production uptime SLO or production network operations.

## Validation

Tests cover replay cursor behavior, page draining, stale response protection,
offline pause/reconnect, bounded backoff, stop-during-flight behavior, SSE
framing, authenticated stream request construction, HTTP and content-type
validation, Retry-After handling, safe `Last-Event-ID` resume headers, typed
mission stream routing, sequence monotonicity, authentication, cursor resume
and request cancellation. Repository CI validates TypeScript, Android
bundle export, lint and documentation.
