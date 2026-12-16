# Security policy

RUNNER is early-stage engineering software. It is not approved for production logistics operations, and the security policy does not create a service-level commitment or guarantee a remediation timeline.

## Supported versions

Security fixes are applied to the default branch first. Release tags are supported only when the related release documentation identifies an active support window.

| Version or branch | Support status                                                    |
| ----------------- | ----------------------------------------------------------------- |
| `main`            | Best-effort security fixes and dependency updates                 |
| Preview tags      | Review the matching release notes and go-live evidence before use |
| Older tags        | Not actively supported unless explicitly documented               |

## Report a vulnerability privately

Do not open a public GitHub issue, pull request, discussion, or social-media post for an unpatched vulnerability.

Use GitHub's private vulnerability reporting for the repository:

[Report a vulnerability privately](https://github.com/virtuewise/Runner/security/advisories/new)

If private reporting is unavailable, contact the repository maintainers through the [GitHub security page](https://github.com/virtuewise/Runner/security) and request a private channel. Do not include credentials, production tokens, private keys, real customer data, live location data, or sensitive manifests in the report.

## Include enough detail to reproduce the issue

Please provide:

- A short description of the impact and affected trust boundary.
- The affected commit, tag, package, endpoint, workflow, or configuration.
- Reproduction steps or a minimal proof of concept.
- Expected and observed behavior.
- Any required account role, authentication state, operating system, device, or dependency version.
- Whether the issue affects confidentiality, integrity, availability, privacy, custody evidence, authorization, or dependency supply chain security.
- A safe contact handle for follow-up.

Please redact personal data and use synthetic identifiers, locations, manifests, and credentials in examples.

## What happens after a report

Maintainers will acknowledge receipt through the private channel when they can. They will validate the report, assess severity and affected versions, identify mitigations, and coordinate disclosure with the reporter where appropriate.

A report may be closed when it is not reproducible, is already tracked, is a duplicate, depends on unsupported software, or describes expected behavior. Public disclosure timing is coordinated case by case after a fix or mitigation is available.

The repository may publish a security advisory when a vulnerability affects released software and disclosure is safe. Credit is given when the reporter requests it and the attribution does not reveal private information.

## Scope

Reports are especially valuable for:

- Authentication, authorization, role switching, and resource ownership failures.
- Mission, assignment, dispatch, custody, incident, or safety-hold integrity failures.
- Location consent, freshness, retention, or mission scoping failures.
- Secret exposure, unsafe CI/CD permissions, dependency supply-chain issues, or release artifact tampering.
- SQL injection, request smuggling, SSRF, unsafe deserialization, or denial-of-service paths in supported API boundaries.

The following are generally not security vulnerabilities unless they demonstrate a practical security impact:

- Missing product features or incomplete integrations.
- Findings that require access to an already compromised maintainer account.
- Vulnerabilities in unsupported third-party services without a RUNNER-specific integration impact.
- Automated scanner output without a reproducible impact.
- Rate-limit reports that do not show meaningful abuse or availability risk.

## Security references

- [Security, privacy and threat model](docs/SECURITY-PRIVACY.md)
- [Dependency risk acceptances](docs/SECURITY/DEPENDENCY-RISK-ACCEPTANCES.md)
- [Go-live security gates](docs/GO-LIVE.md)
- [Contributing guide](CONTRIBUTING.md)
