# Runner HTTP API Routing

The API domain handlers are intentionally transport-independent. `src/api/http-router.ts` is the composition boundary that maps HTTP paths to the existing mission, network-operations and custody handlers.

## Composition

A hosting adapter supplies the three handler groups:

- `missionApi`: mission creation, read, quote, publish and health.
- `operations`: Runner availability/offers/location consent, dispatch queue, tracking and incident commands.
- `custody`: one-time custody challenge issue and confirmation.

The router accepts a standard Fetch `Request` and returns a standard `Response`. A Node HTTP, edge or serverless entry point can adapt its native request/response objects to this boundary.

This router is not itself a deployed HTTP server. PostgreSQL pools, cryptographic token verification, custody authorization, secrets and process supervision still need to be supplied by the production composition root.

## Route ownership

| Route | Handler |
|---|---|
| `/health`, `/v1/missions`, mission resource/quote/publish | Mission API |
| `/v1/runner/location-sharing` | Runner location-consent handler |
| `/v1/runner/availability` | Runner availability handler |
| `/v1/runner/offers`, `/respond` | Runner offer handlers |
| `/v1/operations/dispatch-queue` | Dispatcher queue handler |
| `/v1/operations/incidents` | Trust incident queue handler |
| `/v1/incidents`, `/{incidentId}/transition` | Incident report/transition handlers |
| `/v1/missions/{missionId}/tracking` | Authorized tracking projection |
| `/v1/missions/{missionId}/safety-hold` | Audited safety-hold handler |
| `/v1/custody/challenges` | Custody challenge issue handler |
| `/v1/custody/challenges/{challengeId}/confirm` | Custody challenge confirmation handler |

The router validates UUID-shaped path identifiers before dispatch. The incident transition and mission safety-hold handlers bind the path identifier to the command, rejecting a conflicting body identifier.

## Custody challenge security

- Challenge issue requires an authenticated Runner or requester and a separate authoritative authorization check for both mission participants.
- The releasing actor is derived from the verified principal; the client cannot choose that identity.
- The plaintext token is returned once only. Persisted challenge state stores its SHA-256 digest.
- Both participants authenticate and confirm the same unexpired challenge.
- Confirmation is atomic and replay-safe; the challenge is short-lived and can expire.
- The API response is marked `no-store`. The client must not log, persist in analytics, or place the token in a URL.
- Secure token delivery between participants remains a separate product/provider integration. A QR presentation/scanner must only transport the one-time token and must not bypass either party's authenticated confirmation.

## Deployment gates

Before exposing this router publicly:
1. Build a production composition root with a fixed JWT issuer, audience, algorithm and trusted key set.
2. Connect PostgreSQL repositories and migrations with least-privilege credentials.
3. Implement custody authorization against locked/authoritative mission and leg state.
4. Add rate limiting, request-size limits, structured redacted logs and security monitoring.
5. Add integration tests through the actual HTTP host and a real PostgreSQL test service.
6. Complete security review, threat modelling and operational runbooks.


## Mobile custody experience

The mission tracking route now links each relay leg to a custody handover screen. The screen supports issuing a short-lived challenge and manually entering a challenge ID/token to confirm a party's side. It deliberately does not implement QR scanning or an unapproved delivery channel.

The one-time token remains in component memory only and is cleared when the authenticated session changes. Users are warned to use an approved secure channel or an in-person handover; screenshots, public chat and notes are not approved delivery mechanisms. A production QR flow should be added only alongside a reviewed token-delivery and device-security design.


## Runner location ingestion

`POST /v1/runner/location` accepts a timestamped, sequenced location fix for the authenticated Runner. The server validates geographic bounds, maximum accuracy, timestamp freshness/future skew and sequence integrity. The repository stores the fix only when the Runner's active-mission location consent is enabled.

A recorded fix returns `status: recorded`. A stale sequence or disabled consent returns a conflict status and does not create a new snapshot. Invalid coordinates or timestamps are rejected. The client never supplies a Runner ID; the verified principal is authoritative.

This endpoint is the backend ingestion boundary only. A device location provider, OS permission flow, background location policy, battery-aware sampling, retry queue and mobile offline behavior still need to be integrated and reviewed before enabling continuous tracking.
