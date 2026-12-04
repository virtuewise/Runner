# Runner location runtime wiring

`createRunnerLocationRuntime` binds the existing API client, server-backed active-mission consent, OS foreground permission, the Expo provider, encrypted SQLite outbox and synchronization engine.

## Host construction

The authenticated app host supplies the verified Runner account ID and session, then passes the native adapters:

- `provider: runnerForegroundLocationProvider`
- `openOutbox: openEncryptedRunnerLocationOutbox`
- `getPermission: getRunnerLocationPermissionStatus`
- `requestPermission: requestRunnerLocationPermission`

Do not construct this runtime from a client-supplied Runner ID. Use the identity established by the authenticated host session.

## Lifecycle contract

- `start()`: checks server consent and existing OS permission; does not show a permission prompt.
- `enableSharing()`: requests foreground permission in response to an explicit user action, enables server consent, then starts capture.
- `disableSharing()`: stops capture and purges pending coordinates locally before revoking server consent.
- `pauseForSessionLoss()`: stops capture but preserves queued fixes.
- `resumeAfterSessionRefresh()`: rechecks server consent and OS permission, resumes capture and attempts a queue flush.
- `onConnectivityRestored()`: flushes queued fixes while capture is active.
- `signOut()`: purges local queued coordinates and revokes server consent before the host discards the session.

The host should call `pauseForSessionLoss()` when credentials become unavailable, `resumeAfterSessionRefresh()` after the authenticated session is renewed, and `signOut()` before clearing the identity. Recreate the runtime when the authenticated account changes.

## Important boundaries

This is a foreground-only integration. It does not register background tasks or enable background permissions. Connectivity events and application lifecycle events must be forwarded by the host. Server consent and authenticated API authorization remain authoritative; UI state alone never authorizes capture.
