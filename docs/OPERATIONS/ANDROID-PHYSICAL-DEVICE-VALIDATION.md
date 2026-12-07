# Android physical-device validation

Status: CI-built debug APK available; physical-device validation is pending.

This guide installs the exact Android debug APK produced by the native-build
workflow. It is a development artifact, not a signed production release.

## Obtain the CI-built APK

1. Open the [Android native build workflow run](https://github.com/virtuewise/Runner/actions/runs/47912229528).
2. Find the artifact named
   `runner-android-debug-2e919342901fc37d73abff32a8f435e7a4935752`.
3. Download the artifact ZIP and extract `app-debug.apk`.

The artifact is attached to the PR #96 workflow run whose source branch head
was commit `1484f8cf4101e98ffe6ef29f7785fd18bd1ca5ac`. GitHub Actions names
pull-request artifacts using the workflow's merge-ref SHA, which is why the
artifact name differs from the source branch head SHA. GitHub retains it for
three days, so it may expire. A fresh run on `main` publishes a new
commit-specific artifact.

## Prepare Windows and Android

1. Install Android SDK Platform-Tools on the Windows PC. The `adb` command
   must be available in PowerShell.
2. On the Android phone, enable Developer options by tapping **Build number**
   seven times in Settings > About phone (the exact menu varies by device).
3. In Developer options, enable **USB debugging**.
4. Connect the phone with a data-capable USB cable, unlock it and approve the
   USB debugging authorization prompt.
5. In PowerShell, verify the connection:

   ```powershell
   adb devices -l
   ```

   The device must appear with status `device`, not `unauthorized` or
   `offline`.

## Install and launch

In PowerShell, change to the folder containing the extracted APK:

```powershell
adb install -r .\app-debug.apk
adb shell monkey -p com.virtuewise.runner 1
```

If the app is already installed, `-r` upgrades it while retaining app data.
To remove it and start with a clean app state:

```powershell
adb uninstall com.virtuewise.runner
adb install .\app-debug.apk
```

## Validation checklist

- [ ] App installs without an Android package or signature error.
- [ ] App launches and remains open without a crash.
- [ ] Runner, Dispatch and Trust tabs render and can be switched.
- [ ] With no identity provider configured, the app clearly reports that an
      authenticated session is required and does not show fabricated missions.
- [ ] Location sharing is off by default; no location permission is requested
      just by installing or opening the app.
- [ ] Background the app, restore it, and confirm it remains usable.
- [ ] Disconnect and reconnect network access; observe the connection state and
      retry behavior without treating cached/demo data as live.
- [ ] Check Android Settings > Apps > RUNNER > Permissions and confirm no
      location permission was granted unexpectedly.

Capture the Android version, device model, install/launch result and any
reproducible error before reporting a failure. Do not attach screenshots that
show personal addresses, live coordinates, access tokens or other secrets.

## Useful diagnostics

Capture a focused runtime log while reproducing an issue:

```powershell
adb logcat -c
adb logcat -s ReactNativeJS AndroidRuntime Expo
```

Stop log capture with Ctrl+C. Review logs before sharing them; remove tokens,
account identifiers and precise location data.

## Scope and limitations

- This artifact is a debug APK, not a signed release or store-ready build.
- The operations screen still requires a configured identity provider and
  authenticated server session for live queues.
- This test does not validate production backend connectivity, account
  provisioning, mission dispatch, payments, background GPS or production
  location sharing.
- The location integration is foreground-only and consent-gated. Do not enable
  field tracking as part of a smoke test.
- Physical-device validation must pass before enabling a native map module or
  treating Android as field-ready.
