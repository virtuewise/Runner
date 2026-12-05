# Trust Operations Incident Read Model

## Scope

The incident operations read model gives trust operators a bounded, filterable queue and gives incident participants an authorized event timeline. It is a read-only layer over the existing incident aggregate and append-only incident event ledger.

## Queue

- Trust-operator role is required; dispatcher, requester and Runner roles cannot enumerate the global incident queue.
- Filters are limited to known status, severity and category values.
- Pages are capped at 100 records (30 by default).
- Pagination uses a stable descending (created_at, ID) cursor and fetches one extra row to determine whether another page exists.
- Queue ordering is newest first. The query is parameterized; caller values are never interpolated into SQL.

## Timeline access

A timeline is available to a trust operator, the reporting actor, the mission requester, or a Runner assigned to a leg on that mission. Other actors are denied. Missing incident IDs return null, avoiding disclosure of whether an inaccessible incident exists.

Timeline entries are returned in sequence order. Evidence references remain opaque identifiers; this query does not resolve them to object keys or download URLs.

## Security boundary

This module does not issue signed object-storage URLs, validate binary object digests, or grant access to raw media. Those operations require a production storage adapter and authorization-aware retrieval service. Trust-operator access to the global queue must be backed by a host-supplied verified principal; client-supplied role claims are not authoritative.

## Validation

The queue and timeline have isolated query tests for role enforcement, bounded pagination, stable cursors and participant access. CI remains the authoritative test environment for this repository integration.
