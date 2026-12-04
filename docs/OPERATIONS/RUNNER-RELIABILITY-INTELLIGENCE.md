# Runner Reliability Intelligence

Status: descriptive reporting foundation; not a production reputation or automated allocation system.

## Measures

The reliability read model reports, per Runner and reporting window:

- Offers received, accepted, declined, expired and awaiting outcome.
- Acceptance rate among offers with a recorded outcome only.
- Completed and failed mission events attributed to the authenticated Runner actor.
- Confirmed two-party custody handovers.
- Evidence level based on resolved offer sample size.

## Interpretation rules

- An offer with no recorded response remains awaiting outcome. It is not a decline.
- Declines and expiries are separate outcomes. Neither is automatically misconduct.
- Acceptance rate is descriptive and is not a quality score. It is calculated only for offers created inside the same reporting window and resolved before that window ends.
- Completed missions, failed missions and confirmed handovers remain separate counters.
- Evidence levels describe sample size only: insufficient (<10 resolved offers), early (10-29), established (30+).
- Missing history must not be converted into zero performance or a negative score.
- This read model must not independently rank, suspend, price or penalize Runners.

## Reporting window

Use a half-open UTC interval: include events at or after the start and strictly before the end. This prevents boundary events from appearing in adjacent reporting periods.

## Next data requirements

Before measuring on-time performance, persist and validate service-window commitments and actual milestone timestamps at leg level. Before using outcomes in allocation, establish dispute handling, attribution corrections, minimum sample sizes, cohort normalization, appeal workflows and human oversight.

## Operational boundary

The aggregation helper is pure and testable. Production access still requires a read-only PostgreSQL adapter, authenticated dispatcher/trust-operator authorization, bounded date ranges, privacy review and monitoring. CI validation does not constitute production deployment.
