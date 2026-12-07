# ADR-0011: Dispatcher native map renderer and tile-provider boundary

- Status: Proposed
- Date: 2026-12-07
- Owners: Runner engineering
- Related requirements / RFCs / code: ADR-0008; ADR-0009;
  `src/domain/mission/dispatcher-geography.ts`; PR #91

## Context

Runner uses Expo SDK 58, React Native 0.88 and an Android-first
field-testing workflow. The dispatcher needs a native geographic view for
explicit pickup and destination coordinates and fresh, consented Runner
location snapshots.

The geographic projection must remain independent of any map SDK. The map
must not geocode address text, manufacture coordinates, expose stale or
non-consented Runner fixes, or treat a map-provider response as authoritative
mission state.

A native renderer and a production tile/style service are separate decisions.
Open-source renderer licensing does not make tile hosting, bandwidth,
geocoding or routing free.

## Decision

Propose MapLibre React Native as the native map-rendering candidate, behind
the existing provider-neutral geographic projection.

Before adoption:

- Pin and install a MapLibre React Native release compatible with React
  Native 0.88 and Expo SDK 58.
- Apply the documented Expo config plugin and rebuild a native development
  client; Expo Go is not a supported runtime for this native module.
- Verify the repository's New Architecture configuration and Android native
  build in CI.
- Inject the map style URL through validated deployment configuration. Do
  not hardcode credentials or a paid provider key.
- Keep the tile/style provider unresolved until its attribution, usage limits,
  caching, availability, privacy and zero-cost/free-tier constraints have
  been reviewed.
- Do not ship MapLibre demo tiles as a production tile service.
- Keep routing, geocoding, ETA and distance estimation outside this renderer
  decision.

The map consumes only markers produced by the dispatcher geographic
projection. It is a visualization, never a source of mission truth.

## Alternatives

- `react-native-maps`: mature Expo integration, but the provider/runtime
  model is less aligned with Runner's desire for an open renderer and
  independently selected style/tile service.
- `expo-maps`: Expo-maintained alternative, but its platform map-provider
  model does not provide the same MapLibre style/tile-provider separation.
- External OpenStreetMap handoff: already available as a safe fallback, but
  does not provide an embedded operational map.
- Custom web map: rejected for the native field application because it adds a
  separate embedded web runtime and interaction boundary.

## Consequences

- Native Android development builds are required; Expo Go cannot exercise
  the MapLibre native module.
- The application can retain a provider-neutral domain model and replace
  renderer implementations without changing mission APIs.
- A usable map still depends on a separately selected style/tile service and
  network availability.
- Map rendering must degrade gracefully to the existing textual location
  details and OpenStreetMap handoff.
- No routing, geocoding or paid API dependency is introduced by this proposal.

## Security, privacy and compliance

- Only dispatcher-authorized mission data is eligible for projection.
- Runner markers require active-mission location consent and a fresh,
  validated snapshot.
- Do not persist location history or send location to a tile/style provider.
- Avoid embedding provider secrets in the mobile bundle; use public,
  restricted style identifiers only where the provider explicitly supports
  them.
- Preserve required map data attribution and provider terms.

## Operational impact

- Validate native Android install/build, app startup, marker rendering,
  offline/error behavior, style loading and attribution before rollout.
- Define tile-provider quotas, availability expectations and fallback
  behavior before production.
- Monitor map-style load failures without logging precise location coordinates.
- No production tile provider or routing service is approved by this ADR.

## Review triggers

Revisit this proposal if MapLibre cannot build reliably with the pinned Expo
SDK 58 / React Native 0.88 toolchain, if its New Architecture requirement
conflicts with Runner's runtime, or if a tile provider cannot meet privacy,
availability, attribution and cost requirements.
