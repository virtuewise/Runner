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
