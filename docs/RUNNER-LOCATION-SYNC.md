# Runner location capture and synchronization

The location sync coordinator is an adapter boundary, not a native GPS implementation.

## Host responsibilities
- Request and explain OS foreground/background location permissions before capture.
- Construct a RunnerLocationProvider backed by the approved platform location SDK.
- Construct a durable, encrypted, account-scoped RunnerLocationOutbox implementation.
- Construct the authenticated submitter using createRunnerOperationsClient(session).
- Start only when the authenticated Runner session is ready and active-mission consent is enabled.
- Call flush() when connectivity returns and after authentication is refreshed.
- Call pause() for temporary lifecycle interruptions; call revoke() immediately when consent is withdrawn or the account changes.

## Privacy and delivery guarantees
- No capture starts without both consent and an authenticated session.
- Coordinate ranges, accuracy, timestamp ordering and minimum sample interval are checked before enqueue.
- The outbox assigns monotonically increasing sequence numbers and returns records in ascending order.
- Failed network submissions remain queued; recorded and server-rejected stale fixes are removed.
- A sharing_disabled response stops capture and purges queued coordinates.
- The outbox must be encrypted at rest, scoped to one authenticated Runner identity, bounded in size, and excluded from logs/analytics.
- Never reuse an outbox across accounts; purge the previous account queue before activating another identity.

## Explicit non-goals
This increment does not provide an Expo/native GPS adapter, OS permission screens, background-task registration, battery-aware sampling, encrypted SQLite implementation, connectivity listener, or native build validation. Those require separate implementation and platform testing before production use.