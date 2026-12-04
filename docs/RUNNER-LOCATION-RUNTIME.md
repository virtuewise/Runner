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


## Application integration

Native app shells should call `configureRunnerMobileSession(session, accountId)` only after their identity provider has established a verified Runner principal. The account ID must come from that verified principal. The function installs the typed API client, creates the Expo foreground runtime and checks existing server consent without prompting. Use `signOutRunnerOperationsSession()` before disposing the identity session; it revokes local queued coordinates and requests server consent withdrawal first.

The Expo Router root forwards app-state transitions: foreground resumes only after rechecking server consent and OS permission; background pauses foreground capture while preserving the encrypted outbox. Hosts should call `notifyRunnerConnectivityRestored()` from their approved connectivity listener to flush pending fixes. Do not call the connectivity callback merely because an arbitrary API request succeeded.

The repository does not yet include an identity-provider SDK or a production sign-in flow. Until one is configured, the mobile-session bridge remains unconfigured and location capture stays off. This is deliberate fail-closed behaviour, not a simulated login.


## Connectivity recovery integration

The Expo Router root subscribes to `expo-network` and performs an initial network-state read. A transition from offline/unknown to online calls `notifyRunnerConnectivityRestored()`, which flushes the encrypted location outbox only while the consented foreground runtime is active. App foregrounding independently rechecks server consent and OS permission before resuming and flushing.

The connectivity signal is advisory: it does not grant location consent, create an authenticated session, or enable capture. The API remains authoritative. Network listener errors are non-fatal and do not change the privacy state. The host must still forward identity-provider refresh and sign-out events.

`isRunnerNetworkAvailable` requires `isConnected === true` and rejects an explicit `isInternetReachable === false`; a null reachability value is treated as provisionally available because captive portals and platform probes can report unknown.


## Live mission tracking feed

`createMissionTrackingFeed` provides a transport-neutral, version-aware polling lifecycle over the authenticated `getMissionTracking(missionId)` client method. It publishes the initial snapshot and only subsequent snapshots with a newer mission version or event sequence. Duplicate and stale snapshots are ignored.

- Starts with an immediate read and then polls at a configurable interval (default 5 seconds).
- Stops scheduling while offline; call `setOnline(false)` and `setOnline(true)` from the host network lifecycle.
- Uses bounded exponential backoff after read failures and reports errors through `onError`.
- Prevents overlapping reads, ignores responses that complete after stop, and clears scheduled work on stop.
- Does not grant authorization: the supplied read function must be the authenticated API client's `getMissionTracking` method.

This is the resilient polling adapter, not a claim of server push. A future SSE/WebSocket transport can implement the same version monotonicity and lifecycle contract once an authenticated production event endpoint exists.
