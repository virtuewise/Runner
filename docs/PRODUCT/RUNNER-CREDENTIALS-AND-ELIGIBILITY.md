# Runner credentials, fleet and eligibility

**Status:** Schema and server-side decision foundation proposed in PR. No live credential review workflow or production authorization is implied.

## Trust model

RUNNER separates three independent decisions:

1. **Identity verified** — the person or legal entity has passed the applicable identity review.
2. **Capability verified** — the person has a current qualification for a defined activity.
3. **Mission eligible** — the person, selected vehicle, organization membership, service area and mission constraints all pass at assignment time.

A profile field, role request, uploaded file, client-side flag or self-declared vehicle is never proof of authorization.

## Records

- `runner_verification_documents`: private object reference, document type, issuer, review state and validity window. Store only a private storage path and minimal metadata; never expose document bytes through profile APIs.
- `runner_qualifications` and `runner_capabilities`: independently verified capability/qualification codes, reviewer and expiry.
- `runner_vehicles`: individual or organization vehicle, class, capacity, registration/insurance evidence and verification expiry.
- `runner_service_areas`: approved individual or organization coverage by normalized service-area code.
- `runner_organizations` and `runner_organization_memberships`: legal entity status and separately approved member permissions.
- `mission_capability_requirements`: policy mapping from mission category to mandatory capability codes.

## Assignment gate

Call `evaluate_runner_mission_eligibility` from the trusted API inside the same database transaction that creates the assignment/offer. It fails closed for missing or unverified identity, qualification, capability, jurisdiction, service-area, vehicle, fleet membership or value limit. Persist its reason codes in the assignment audit event.

Do not treat a successful eligibility check as a permanent grant. Re-evaluate when an offer is accepted and immediately before custody begins. Revocation, expiry, suspension, vehicle changes, organization removal or service-area changes must invalidate subsequent eligibility.

## Operational requirements still to implement

- Trusted document upload URL issuance, malware/type/size checks, private storage and retention/legal-hold policy.
- Reviewer queues, dual control for high-risk credentials, reason-coded approve/reject/revoke, appeals and immutable audit events.
- API endpoints and mobile workflows for applications, document status, vehicles, service areas, organizations and memberships.
- Scheduled expiry notifications and immediate revocation propagation.
- Category policy seeding, country-specific qualification rules and real Postgres concurrency tests.
- Assignment transaction integration and tests proving no offer/acceptance bypass.

The migration is a foundation, not a substitute for those operational controls.
