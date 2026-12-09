# Persistent Android release signing

The normal Android native workflow creates a disposable preview key so CI can
prove that an APK is installable. That key is intentionally not reusable and
must never be treated as the app's long-term identity.

The `Android signed release` workflow builds and publishes APK and AAB files
only for tags matching `android-v*`. It requires a persistent Android
keystore stored as GitHub Actions secrets.

## One-time signing identity setup

Generate and back up a release keystore on a trusted machine. Keep at least
two encrypted offline backups. Do not commit the keystore, passwords, or
recovery material to Git. Loss of this key can prevent updates to apps signed
with it unless Play App Signing has been configured and can recover the
upload-key relationship.

Create these repository Actions secrets:

- `ANDROID_KEYSTORE_BASE64`: base64-encoded keystore bytes (single-line).
- `ANDROID_KEYSTORE_PASSWORD`: keystore password.
- `ANDROID_KEY_ALIAS`: key alias.
- `ANDROID_KEY_PASSWORD`: private-key password.
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: Supabase publishable client key.
  This is a public client key, but the workflow takes it from Actions secrets
  to avoid duplicating environment configuration. It is not a service-role
  key.

Example encoding on macOS/Linux:

```sh
base64 -w 0 runner-release.jks
```

On macOS, where `-w` is unavailable:

```sh
base64 < runner-release.jks | tr -d '\\n'
```

Never paste keystore passwords or base64 key material into chat, issues,
workflow logs or source files.

## Release

1. Confirm the four signing secrets and the publishable client key exist.
2. Confirm `app.json`, `package.json` and `CHANGELOG.md` contain the same
   release version.
3. Merge the release commit to `main`.
4. Create and push an annotated tag, for example `android-v0.1.0`.
5. Inspect the workflow, APK signature certificate, AAB signature and SHA-256
   checksums before distributing the release.

The workflow fails closed when any required secret is missing, the tag is not
on `main`, or the tag version does not match the app/package/changelog.
It does not create or rotate signing credentials automatically.
