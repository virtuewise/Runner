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

## Explainable candidate recommendations

The read-only endpoint `GET /v1/operations/dispatch-legs/{legId}/candidates` exposes eligible candidate recommendations for an open leg to authenticated dispatchers and trust operators.

- Eligibility mirrors dispatch gates: verified identity, qualified and active profile, uncommitted capacity including pending offers, availability covering the complete service window, verified required capabilities, approved origin and destination jurisdictions, and required vehicle class.
- Recommendations are ordered by active workload first. Proximity breaks ties only when every candidate in the same workload tier has a fresh, consented location; if any candidate lacks one, that tier uses a stable identifier order. This prevents opting out of location sharing from lowering a Runner's rank.
- Location is usable only when active-mission sharing consent is enabled and the snapshot is unexpired, not future-dated, and has accuracy at or below 100 metres. Candidate coordinates are never returned.
- A missing or stale location is explicitly explained and does not disqualify or disadvantage a Runner. No location history is queried.
- Distance is a rounded straight-line approximation from the leg origin to the fresh location. It is not road distance, travel time, route feasibility or an ETA. No routing provider is configured.
- The endpoint is a read model only. It does not create offers, reserve capacity, assign a leg or replace transactional revalidation when dispatch creates an offer and when a Runner accepts it.

The mobile dispatch queue exposes an on-demand candidate panel for open,
unassigned legs. It shows rank, committed versus declared capacity, whether
proximity was used as a tie-break, and the accuracy of any displayed
straight-line distance. Candidate identifiers are shortened in the UI.

The panel is collapsed by default and never exposes coordinates. A dispatcher
can select a recommended Runner and explicitly confirm a five-minute offer.
The command locks the selected open leg, checks that the Runner remains in the
eligible candidate set, and revalidates profile, capacity, availability,
capability, vehicle and jurisdiction rules in the transaction. The offer,
mission event and outbox message are committed atomically with an idempotency
key. A pending offer counts against available capacity; it does not assign the
leg. The Runner must accept through the separate authenticated offer-response
command before assignment is committed.
