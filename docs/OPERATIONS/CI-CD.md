# CI/CD & Environments

Status: Automated quality, security and Android native debug-build workflows
are active. Deployment pipeline not configured. Owner: Platform Engineering.

Environments: local synthetic data; isolated CI; production-like staging with
masked data; production with managed secrets, backups and monitoring.

Pipeline target: lint/format → typecheck → unit → PostgreSQL integration →
contract → security scans → native build → staging → smoke/end-to-end → approval → canary → promotion.

The Android native workflow runs Expo doctor, clean Android prebuild and
Gradle debug compilation. It verifies and publishes a commit-specific debug
APK artifact with three-day retention. This is a development/test artifact,
not a signed production release. See
[Android physical-device validation](ANDROID-PHYSICAL-DEVICE-VALIDATION.md)
for installation and smoke-test steps.

Use immutable commit artifacts, forward-compatible expand/contract migrations,
independent app rollback where schema allows, feature flags and canary health
gates. Never blindly roll back data migrations.

Current verified state includes GitHub Actions quality/security checks and
Android native debug builds. No staging or production deployment pipeline
exists; production secrets, managed hosting, backups, monitoring and release
promotion remain unconfigured.
