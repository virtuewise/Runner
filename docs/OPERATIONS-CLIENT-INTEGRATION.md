# Runner Operations Client Integration

This document defines the application-shell contract for connecting the Runner mobile operations screens to a real identity provider and deployed API.

## Current behavior

The `/operations` route is implemented, but it intentionally starts in an unauthenticated state. The repository does not yet configure an identity provider or production API origin. The screen must not display preview fixtures as live records.

The UI consumes the typed client from `src/api/runner-operations-client.ts`. Its session dependency is injected through `src/api/operations-runtime.ts`.

## Required application-shell wiring

The approved identity SDK must own sign-in, refresh-token handling, secure persistence and sign-out. The operations runtime must receive only a callback that returns a current access token:

```ts
import { createApiSession } from "../src/api/api-session.ts";
import {
  clearRunnerOperationsSession,
  configureRunnerOperationsSession,
} from "../src/api/operations-runtime.ts";

const apiSession = createApiSession({
  baseUrl: configuredRunnerApiOrigin,
  getAccessToken: async () => identityProvider.currentAccessToken(),
});

configureRunnerOperationsSession(apiSession);

// In the identity provider's sign-out completion handler:
clearRunnerOperationsSession();
```

This is an integration example, not a configured provider. Do not hard-code bearer tokens, place secrets in `EXPO_PUBLIC_*` variables, or persist access tokens in this module. The API origin may be public configuration; credentials may not.

The identity SDK adapter must:
1. Return a fresh, valid access token or `null`.
2. Refresh credentials using the SDK's supported secure lifecycle.
3. Clear the operations session on sign-out, account switch and unrecoverable authentication failure.
4. Avoid sending credentials to any origin other than the configured HTTPS API origin.
5. Treat a `401` as an authentication lifecycle event, not as an invitation to retry indefinitely.

## Authorization model

The workspace tabs are navigation only. They do not grant privileges.

- Runner routes derive the Runner ID from the verified bearer principal.
- Dispatch queue access requires a server-authorized dispatcher or trust-operator principal.
- Incident queue access requires a server-authorized trust-operator principal.
- Mission tracking is scoped to requester, assigned Runner, dispatcher or trust-operator authorization rules on the server.

The mobile client must never submit a Runner ID, dispatcher ID or role as proof of identity. A client-selected workspace must never be used as an authorization decision.

## Operational data handling

- Location sharing is purpose-scoped to active missions.
- The UI shows whether a fresh, consented location projection is available; it does not expose raw coordinates in the queue card.
- Location must remain hidden when consent is withdrawn or the snapshot expires.
- Incident evidence references are opaque IDs. This screen does not fetch or render evidence bytes.
- Offer acceptance is a command. The server must revalidate offer expiry, eligibility and assignment atomically.

## Routes used

| Capability | API route |
|---|---|
| Runner offers | `GET /v1/runner/offers` |
| Offer decision | `POST /v1/runner/offers/respond` |
| Availability | `GET/POST /v1/runner/availability` |
| Location consent | `GET/POST /v1/runner/location-sharing` |
| Dispatcher queue | `GET /v1/operations/dispatch-queue` |
| Trust incident queue | `GET /v1/operations/incidents` |
| Mission tracking | `GET /v1/missions/{missionId}/tracking` |

## Release gates

Before enabling live use:
- Select and configure the approved identity provider.
- Configure API origin, TLS, secrets management and environment separation.
- Verify role and object-level authorization with integration tests.
- Add bounded polling or a supported realtime transport; the current screen refreshes on demand and workspace changes.
- Add device-level session expiry, account switching and sign-out tests.
- Complete mobile accessibility, offline/error, security and operational UAT.
- Confirm location-consent copy and retention policy with legal/privacy reviewers.
