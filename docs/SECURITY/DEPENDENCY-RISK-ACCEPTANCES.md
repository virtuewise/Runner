# Dependency risk acceptances

## Expo SDK 58 tooling-only minimatch advisories

- **Status:** Remediated via npm override + time-limited Trivy fallback exception
- **Reviewed:** 2026-12-14
- **Review by:** 2027-06-05
- **Affected package:** `minimatch`, overridden to `11.0.11` in `package.json` (`overrides.minimatch`) and verified by `npm ls minimatch@11.0.11 --all` in CI (`node.js.yml`)

The dependency scanner previously reported:

- `CVE-2026-118764`
- `CVE-2026-140006`

Both findings concern resource exhaustion while processing specially constructed glob patterns in Expo SDK 58 build tooling.

Expo maintainers reviewed the SDK 58 dependency-range issue in [expo/expo#52735](https://github.com/expo/expo/issues/52735). This repository currently pins `"minimatch": "11.0.11"` via `package.json` `overrides` (producing 0 advisories in `npm audit --audit-level=moderate`) and validates Expo SDK compatibility in CI (`npm run doctor` and Android native builds).

### Controls and boundaries

- `package-lock.json` resolves `minimatch@11.0.11` across the workspace, enforced in `.github/workflows/node.js.yml`.
- Any scanner exception in `.trivyignore` applies only to the two named CVEs with a fixed review expiry (`2027-06-05`); all other Trivy findings remain active.
- No broad vulnerability scanner, severity threshold, or security workflow is disabled.
- `minimatch` is part of Expo/build tooling and is not imported by RUNNER's application runtime.
- Checkov's `CKV_OPENAPI_5` exception is limited to the intentionally anonymous `GET /health` and `GET /ready` probe routes. Other API operations inherit the documented bearer-authentication requirement.

### Removal criteria

Remove the `minimatch` override in `package.json` and the `.trivyignore` entries once the supported Expo SDK patch line natively resolves a non-vulnerable `minimatch` release.

Reassess by 2027-06-05.
