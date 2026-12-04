# Network Liquidity Intelligence

Status: country-level operational planning read model; not a dispatch eligibility oracle.

## Measures

For each UTC hour and country, the read model reports:

- Verified, qualified, active Runners with an approved jurisdiction and an availability window overlapping the hour.
- Remaining declared capacity slots after active legs and unexpired offers are reserved.
- Open mission-leg demand whose service window overlaps the hour.
- Capacity-to-demand ratio and a coarse liquidity state.

## Interpretation

- `no_demand`: no open leg demand in the bucket.
- `no_supply`: open demand exists but no available capacity slots were found.
- `undersupplied`: capacity slots are below open-leg demand.
- `balanced`: capacity slots are from 1.0x to less than 1.5x demand.
- `surplus`: capacity slots are at least 1.5x demand.

This is a planning signal, not a promise that every capacity slot can serve every mission. It does not fully apply each leg's required capabilities, vehicle class, destination jurisdiction or service-window fit. The dispatch transaction remains the authority for candidate eligibility and revalidation.

## Privacy and geographic resolution

The current schema has Runner-approved country jurisdictions and availability windows, but no Runner-declared service-area polygons or coarse availability regions. Therefore this read model is country-level. It deliberately does not infer supply from active-mission GPS snapshots, which are purpose-limited and consent-controlled. No individual Runner location is exposed.

Before adding city or zone resolution, collect explicit Runner service areas with clear purpose, retention and consent controls. Do not use private active-mission coordinates as a substitute.

## Query controls

- UTC-aligned hourly buckets.
- Maximum planning horizon: 168 hours.
- Aggregated output only; no Runner IDs or coordinates.
- Read access limited to authenticated dispatcher and trust-operator principals.
- Query is bounded by horizon and result count.

## Release boundary

The query and classification helpers are a reporting foundation. They do not create supply, reserve capacity, auto-move Runners, price missions or alter dispatch. Production use requires read-replica/load validation, privacy review, alert thresholds and operational interpretation training.
