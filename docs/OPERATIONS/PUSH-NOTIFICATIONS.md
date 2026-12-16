# Push notifications

Runner alerts are server-authored and delivered through the Expo Push API. The client never decides who receives an alert, and notification content never includes coordinates, custody tokens, push tokens or evidence.

## Flow

1. The mobile app registers the device only after the user enables alerts (`ENABLE ALERTS`). It requests OS permission, creates the Android `runner-alerts` channel (high importance) and obtains an Expo push token using the public EAS project ID in `app.json` (`expo.extra.eas.projectId`).
2. `POST /v1/push/devices` stores the token for the verified principal. A client-supplied user ID is ignored. Each account keeps at most 10 devices; the least recently seen are trimmed. A token that moves to another account is reassigned.
3. Business events append rows to `transactional_outbox`. When a row is published, the Supabase-only trigger `runner_internal.enqueue_push_for_outbox` resolves recipients (`runner_internal.notification_for_event`) and inserts one `push_notification_deliveries` row per enabled device.
4. The Worker cron maintenance pass and the Node worker (`startPushDeliveryWorker`) claim due rows with a fencing lease, send batches of up to 100 messages (10 on the Cloudflare Free runtime), retry transient failures with capped exponential back-off plus jitter and disable devices on `DeviceNotRegistered` or `InvalidCredentials`.
5. Accepted tickets are checked for Expo receipts on later passes. A receipt of `DeviceNotRegistered` disables the device.

Recipients:

| Event                                                       | Recipients                                         |
| ----------------------------------------------------------- | -------------------------------------------------- |
| `dispatch.offer_created`                                    | The offered Runner                                 |
| `dispatch.offer_accepted`, `declined`, `expired`, `revoked` | Dispatchers                                        |
| `incident.*`                                                | Dispatchers and trust operators                    |
| `mission.status_changed`, `custody.challenge_issued`        | Mission requester, assigned Runner and leg Runners |

## Security

- `runner_push_devices` and `push_notification_deliveries` enable RLS and revoke all access from `public`, `anon` and `authenticated`. Tokens are returned only to the owning API through the `runner_api` login.
- `runner_internal.notification_for_event(text, jsonb)` is not executable by client roles and is granted only to `runner_api`.
- The API authenticates to Expo with `RUNNER_EXPO_ACCESS_TOKEN` when configured; the token is sent only in the `Authorization` header and is never logged.
- Sign-out revokes the stored device binding before the session is cleared. Users can also turn alerts off from the operations screen.

## Deep links

Notification data contains `{ route, eventType }`. The app allow-lists only `/operations` and `/mission/<uuid>`; anything else is ignored. Taps navigate once per notification identifier, including cold starts.

## Configuration

- `app.json` → `expo.extra.eas.projectId`: run `eas init` (or paste the project UUID) before building. Without it the app shows "Alerts are not available in this build" and never requests permission.
- Worker / Node: optional `RUNNER_EXPO_ACCESS_TOKEN` secret.
- Database: apply `supabase/migrations/20261216220000_runner_push_notifications.sql` and `20261216223000_runner_push_notification_recipients.sql` (the first mirrors `database/migrations/202612160001_push_notifications.sql`).

## Verification

- Unit tests: `tests/push-notifications.test.mjs` (validation, leases, retries, receipts, transport, client, handlers, deep links).
- PostgreSQL integration: `tests/postgres-execution.integration.test.mjs` registers, sends and revokes a device against a clean database.
- Physical device: enable alerts, confirm the row in `runner_push_devices`, trigger an offer or status change, confirm the banner and tap navigation. Record the evidence in `RUNNER-1.0-ACCEPTANCE.md`. Do not seed demo missions to prove this.
