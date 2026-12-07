# Dispatcher Operations Intelligence v2.0

Status: Implemented in the mobile operations workspace; server-side queue remains authoritative.

## Purpose

Give dispatchers an actionable view of execution exceptions without presenting inferred or synthetic telemetry as fact. The dashboard summarizes the authenticated dispatcher queue and filters the same server-returned records; it does not assign runners, alter mission state or bypass trust controls.

## Queue signals

- **Priority:** mission status is `safety_hold`, `customs_hold` or `disputed`.
- **Unassigned:** no runner is assigned to the leg.
- **Offer pending:** the latest active offer has status `offered`.
- **Location gap:** an assigned, non-terminal leg has no currently available consented location snapshot.
- **Overdue:** the service-window end is a valid timestamp earlier than the dashboard clock and the leg is not delivered, cancelled or failed.

Signals may overlap. For example, a priority mission can also be unassigned and overdue. Counts are intentionally independent so dispatchers can understand multiple simultaneous risks.

## Network execution coverage

The dispatch workspace also derives an execution-coverage snapshot from the same authorized queue:

- Assignment coverage is assigned non-terminal legs divided by all non-terminal legs in the returned queue.
- Fresh-location visibility is assigned non-terminal legs with a fresh consented location snapshot divided by all assigned non-terminal legs.
- Pending offers are counted independently and may overlap with unassigned legs.
- Terminal legs are excluded from the coverage denominators.

A percentage is shown as unavailable when its denominator is zero. These figures describe only the records returned to the current dispatcher. They do not represent total Runner supply, declared availability, geographic capacity, demand forecasts, route feasibility or predicted service performance. A missing fresh location is a visibility gap, not proof that a Runner is offline.

## Declared availability capacity snapshot

A separate dispatcher-only API snapshot aggregates currently available Runner profiles without exposing Runner identities:

- Available Runner count includes only active profiles with verified identity, qualified status and an availability window marked available that contains the snapshot time.
- Occupied assignments count non-terminal mission legs currently assigned to those Runners.
- Declared capacity slots sum each included profile's configured maximum active legs.
- Uncommitted capacity slots subtract occupied active legs from each profile's declared maximum, floored at zero.
- Runners at declared capacity count included profiles whose occupied assignments meet or exceed their configured maximum.

The snapshot is global to the records in the database; it is not filtered by mission geography,
route, vehicle requirement, capability match, or jurisdiction. It is therefore a declared
availability and workload indicator, not a count of dispatchable candidates or a guarantee
that an offer can be accepted. Availability windows are operator/Runner declarations and can
change after the snapshot. Every actual dispatch must continue to revalidate identity,
qualification, active status, capability, vehicle, jurisdiction, service window and capacity
inside the authoritative transaction.

The endpoint is available only to dispatcher and trust-operator principals. It returns aggregate counts and an asOf timestamp, never Runner IDs, locations or contact details. Zero values mean no matching eligible profiles were found in the snapshot, not that the wider network has no Runners.

## Explainable triage ordering

The mobile queue applies a deterministic, non-scoring review order to the same authorized queue snapshot:

1. Critical review: safety hold, customs hold or disputed mission status.
2. Time-window breached: a valid service-window end earlier than the review clock.
3. Action required: unassigned leg or an active offer awaiting response.
4. Visibility watch: assigned, non-terminal leg without a fresh consented location snapshot.
5. Standard: no listed exception observed.

Within a level, the earliest valid service-window end is shown first, followed by the oldest mission creation timestamp. If the available fields do not distinguish two records, their original queue order is preserved. Reasons are displayed on each mission card so the operator can see why it appears at that level.

This is a transparent triage heuristic, not a probability, predictive ETA, runner quality score or automated dispatch decision. The order never mutates mission state, changes eligibility or replaces operator judgement. The underlying queue and all mission actions remain server-authoritative.

## Time and privacy rules

- Overdue uses a strict less-than comparison; a deadline equal to the current instant is not overdue.
- Invalid or absent service-window timestamps are not classified as overdue.
- Terminal legs are excluded from location-gap and overdue counts.
- Location-gap means only that no fresh consented snapshot is present in the queue response. It does not mean the Runner is offline, unsafe or outside a geofence.
- The dashboard displays opaque Runner and mission identifiers only; it does not add address, contact or identity data.
- Queue age is a client-side elapsed-time estimate from the authoritative mission creation timestamp. It is not an SLA breach measurement.

## Operational boundaries

The current dashboard is a queue intelligence and triage surface. Automated assignment, route optimization, geofencing, predictive ETAs, service-level breach escalation and real-time push delivery require separate policy, data and infrastructure work. Do not treat this dashboard as evidence that those capabilities are deployed.

## Validation

Pure domain helpers are covered for overlapping exception counts, stable filter ordering, deadline boundaries, terminal-state handling and invalid clock inputs. The normal repository CI workflows validate type safety, tests, lint, documentation and Android JavaScript bundle export.
