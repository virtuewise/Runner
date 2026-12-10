# Expo Runner location integration

## Native dependencies and configuration

This integration uses the Expo SDK 58-compatible packages `expo-location`, `expo-sqlite`, `expo-secure-store`, and `expo-crypto`.

- Foreground permission is requested explicitly through `requestRunnerLocationPermission()`; do this only after the Runner explains the active-mission purpose and the user opts in.
- The provider checks that foreground permission remains granted before subscribing.
- Sampling requests balanced accuracy, a 15-second time interval and 25-metre distance interval. The sync coordinator applies its own stricter acceptance filters.
- No background permission, background service, task manager, or background mode is enabled by this increment.
- Location capture must still be started only after the authenticated session and active-mission consent are confirmed by the host.

## Encrypted durable outbox

- `openEncryptedRunnerLocationOutbox(accountId)` creates/opens a SQLCipher database.
- A 256-bit random database key is generated with Expo Crypto and stored in SecureStore using device-only keychain accessibility.
- The factory verifies `PRAGMA cipher_version` and fails closed if the installed native binary lacks SQLCipher. It never falls back to plaintext.
- Sequence allocation and insertion happen in an exclusive SQLite transaction. Counters are retained per account so clearing a queue does not reset the server-facing sequence.
- When a different authenticated account opens the outbox, pending coordinates from the previous account are purged before the new account can use it.
- The database must be rebuilt as a native binary after enabling the SQLCipher config plugin.

## Host lifecycle

1. Explain active-mission location sharing and obtain the user's in-app consent.
2. Request foreground OS permission with a clear rationale.
3. Resolve the authenticated Runner identity and create the account-scoped outbox.
4. Create the authenticated API submitter and `RunnerLocationSync`.
5. Start capture only when both permission and server-backed consent are granted.
6. Upload each accepted foreground fix immediately; call `flush()` on connectivity restoration and after session refresh to retry queued fixes.
7. Call `pause()` for temporary lifecycle interruptions and `revoke()` immediately on consent withdrawal or account change.

## Platform and release caveats

This increment is foreground-only. Background location needs a separate reviewed permission rationale, foreground-service/notification design on Android, iOS background mode, task lifecycle and store-policy review. SQLCipher availability is a native-build property: Expo Go or an older binary without the plugin will fail closed. A real Android/iOS development build and physical-device permission/restore tests are still required before field deployment.
