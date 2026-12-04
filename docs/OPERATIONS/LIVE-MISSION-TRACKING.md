# Live Mission Tracking Client

Status: Implemented as foreground, authenticated conditional polling. No server push transport is deployed.

## Client lifecycle

- The mission screen creates one feed for the current mission and authenticated app session.
- The feed reads through the typed operations client; it never sends actor identity or role supplied by the screen.
- The initial read is immediate. Subsequent reads default to a five-second interval.
- A manual refresh clears the pending timer and requests an immediate read.
- Polling pauses when the device reports no usable network, the app enters the background, or the authenticated session is removed.
- Polling resumes immediately when the app returns to the foreground with connectivity or the network recovers.
- Repeated read failures use bounded exponential backoff. A successful read resets the backoff.
- The feed suppresses duplicate and stale snapshots using mission version and event sequence. A stopped feed ignores late in-flight responses.

## User-visible behavior

- The screen identifies the transport as live polling, not push.
- The last successful synchronization time is shown.
- During transient failures, the last verified snapshot remains visible with a degraded-sync notice rather than being replaced with fabricated or empty data.
- A fresh authenticated read remains the source of truth. Location is supplemental, consent-gated and expiry-limited.

## Security and resource boundaries

- Every read goes through the authenticated operations client and server authorization.
- The feed stores no mission payload in persistent local storage.
- Polling is stopped and listeners are removed when the screen unmounts or the mission/session changes.
- App background and offline states stop network reads; no background location or background tracking is introduced.
- This client polling foundation does not imply a deployed SSE/WebSocket service, push notifications, production uptime SLO or production identity provider.

## Validation

Tests cover initial reads, monotonic version/event updates, duplicate suppression, offline pause/reconnect, bounded backoff, stop-during-flight behavior and immediate manual refresh. Repository CI also validates TypeScript, Android bundle export, lint and documentation.
