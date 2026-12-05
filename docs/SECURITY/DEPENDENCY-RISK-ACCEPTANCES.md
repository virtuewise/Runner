# Dependency risk acceptances

## Expo SDK 58 tooling-only minimatch advisories

**Status:** Time-limited, scoped exception  
**Reviewed:** 2026-12-05  
**Review by:** 2027-06-05  
**Affected package:** `minimatch@10.2.6`, reached through Expo SDK 58 build tooling in the committed npm lockfile

The dependency scanner currently reports:

- `CVE-2026-118764`
- `CVE-2026-140006`

Both findings concern resource exhaustion while processing specially constructed glob patterns.

Expo maintainers reviewed the SDK 58 dependency-range issue and stated that these findings do not represent an application-runtime vulnerability in the affected Expo tooling. The relevant glob patterns are supplied by the local project/build environment, not by untrusted remote mission users.

The upstream issue also records why forcing `minimatch@11` through an override is not a safe workaround for the SDK 58 dependency graph.

Upstream assessment and resolution tracking: [expo/expo#52735](https://github.com/expo/expo/issues/52735).

### Controls and boundaries

- The exception applies only to the two named CVEs; all other Trivy findings remain active.
- No broad vulnerability scanner, severity threshold, or security workflow is disabled.
- No transitive dependency override is forced across an upstream-declared compatibility boundary.
- The affected package is part of Expo build tooling and is not intended to be imported by RUNNER's application runtime.
- The two IDs are recorded in the root `.trivyignore` with a fixed review expiry.
- Checkov's CKV_OPENAPI_5 exception is limited to the intentionally anonymous `GET /health` liveness route. Other API operations inherit the documented bearer-authentication requirement.

### Removal criteria

Remove both ignore entries as soon as the supported Expo SDK patch line no longer resolves the affected minimatch range, or if the package becomes reachable from a remote-input runtime path.

Reassess by 2027-06-05 even if upstream has not yet released the replacement.

This is a documented risk acceptance, not a claim that the package has been patched.
