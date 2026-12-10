# Deployment architecture and operational contract

## Current state

Runner includes a deployable Cloudflare Workers + Hyperdrive API adapter and a manually triggered production deployment workflow at `.github/workflows/deploy-runner-api.yml`. The workflow is not an automatic deployment and cannot succeed until the external Cloudflare account, Hyperdrive binding, dedicated database role, provider endpoints, approved pricing policy and protected GitHub Environment secrets/variables are configured. A repository workflow or successful container build is not evidence that a live API exists. The Android native workflow builds signed preview APKs; it does not create a Play Store production release.

## Environment model

Create two independent GitHub Environments before enabling deployments:

- `staging`: integration environment, isolated database and non-production credentials.
- `production`: protected environment with required reviewers, restricted deployment branches/tags and production-only credentials.

Never reuse database credentials, signing keys, provider tokens or encryption keys between environments. Store secrets in the hosting platform or GitHub Environment only where the deployment mechanism requires them. Prefer OIDC/workload identity and short-lived credentials over long-lived cloud keys. Do not place secrets in build arguments, logs, artifacts or source control.

## Required deployment contract

A deployable service must provide, before automation is enabled:

1. A named service, owner, supported runtime and immutable artifact identifier.
2. A documented build command and reproducible dependency lock.
3. A configured staging target and a separately approved production target.
4. A health/readiness endpoint that checks process readiness and required dependencies without exposing secrets.
5. Explicit database migration ownership, ordering, compatibility policy and recovery procedure.
6. Structured logs, metrics, error reporting, alert ownership and operational runbooks.
7. A rollback mechanism that restores the prior application artifact without silently rolling back destructive database changes.
8. Documented backup retention and a tested restore procedure.

## Deployment sequence

1. Merge a reviewed commit after all required CI and security checks pass.
2. Apply the reviewed Supabase migration that provisions the dedicated `runner_api` database role and private Realtime publisher; set its password privately and bind it through Cloudflare Hyperdrive.
3. Configure every required GitHub `production` Environment secret and variable listed in [the Cloudflare Free API runbook](deployment/cloudflare-free-api.md). Use a real fail-closed manifest-screening provider and owner-approved non-zero pricing policies.
4. Manually dispatch **Deploy Runner API to Cloudflare Workers** from the default branch. The workflow validates configuration, deploys the Worker, installs runtime secrets, and requires `/health` and `/ready` to pass.
5. After readiness passes, the deployment workflow dispatches the Android native workflow with the exact verified Worker HTTPS origin. Download and verify that build artifact; it is still a preview-signed APK, not a Play Store production release.
6. Run the critical identity, mission intake, quote, publish, dispatch, runner acceptance, consented GPS and custody journey on real devices before enabling real customer operations.
7. Record the commit, Worker URL, artifact digest, environment, approver, migration version and outcome.
8. Stop rollout and restore the previous application artifact if health gates fail; follow the migration recovery plan where schema changes are involved.

## Database safety

Prefer expand-and-contract migrations: add compatible schema first, deploy code that supports old and new shapes, migrate data, then remove obsolete schema in a later release. Do not run destructive migrations automatically as an unreviewed side effect of application startup. Backups are not proven until restore has been tested.

## Mobile distribution

The automated GitHub release workflow produces an Android preview APK. It is not a production-signed artifact. Production distribution requires protected signing material, a release build variant, signing verification, Play Console configuration, privacy/legal review and a separate approved release process.

## Enablement gate

Do not add provider-specific deployment credentials or claim deployment readiness until the hosting provider, service topology, regions, database ownership, identity integration, secrets model, support owner and rollback procedure have been selected and reviewed.
