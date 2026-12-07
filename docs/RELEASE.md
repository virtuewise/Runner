# Release, package and deployment policy

Runner uses semantic versioning for app releases and public APIs where practical. Keep CHANGELOG.md current with user-visible changes, breaking changes, migrations and known limits.

## Release channels

The first automated channel is an Android preview prerelease. Pushing a version tag matching `v*` starts `.github/workflows/preview-release.yml`.

Before creating a tag:

1. Update `expo.version` in `app.json` and `version` in `package.json` to the same semantic version.
2. Update `CHANGELOG.md` with shipped changes, migrations and known limitations.
3. Merge the release candidate to `main` and confirm all required CI checks pass.
4. Create and push the matching tag, for example `v0.1.0`.

The workflow checks that the tag, Expo app version and package version match. It installs from `package-lock.json`, validates Expo, creates a clean Android native project, builds the standalone Android preview APK, and creates a **draft prerelease** containing the APK, build provenance and SHA-256 checksums. A maintainer reviews the draft and its assets before publishing it.

Preview APKs are not production Play Store releases. Production Android distribution requires a managed signing key, protected signing secrets, release signing configuration, Play Console ownership, privacy/legal review and a separately approved production workflow. Never commit signing keys or credentials.

## Package policy

- The Expo application is private (`package.json` has `private: true`); do not publish it to the public npm registry.
- JavaScript dependencies are installed reproducibly from `package-lock.json` with `npm ci`; dependency audit and Expo validation are release prerequisites.
- The Rust dispatch crate remains an internal workspace component. Do not publish it as a public crate until its API, ownership, licensing, compatibility and support policy are explicitly approved.
- Android APKs, provenance and checksums are attached to versioned GitHub draft prereleases. Ordinary CI artifacts remain temporary validation outputs, not stable release channels.
- Any future container or service package must have an identified runtime, owner, registry, vulnerability scanning, immutable version tags and retention policy before publication.

## Deployment policy

See [Deployment architecture and operational contract](DEPLOYMENT.md) for environment separation, deployment gates, migration safety and rollback requirements.

Pushes and pull requests currently run validation and build workflows; they do not deploy Runner to production. No production deployment target, hosting account, runtime topology or deployment credentials are configured in this repository.

Do not create a pretend deployment or publish a successful deployment status
without a real target. Before enabling automated deployments, establish separate
staging and production GitHub Environments, restrict production approvals, use
short-lived/OIDC credentials where supported, pin deployment actions, run
database migrations as a separately controlled step, verify health after rollout,
and document rollback and backup-restore procedures.

Production deployment must be gated on required CI, security/privacy review,
migration compatibility, observability, support ownership and operational
approval for the launch geography.

## Release gates

- Product acceptance.
- Security and privacy review.
- Unit, integration, contract and end-to-end tests.
- Migration compatibility.
- Observability and operational runbooks.
- Backup and restore verification.
- Support ownership.
- Canary rollout and rollback readiness.
- Legal, insurance and operational approval for the launch geography.

Release notes include a summary, user impact, features, fixes, breaking changes, migrations, known issues and support contact. Never announce proposed or undeployed features.
