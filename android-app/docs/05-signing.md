# Signing the production APK

The production APK is signed with **your** key. Android only installs an update over an existing app if both are signed with the same key, and Google Play (Release 2) also needs this key as its *upload key*. **Keep it safe. If it is lost, installed copies can never be updated; you would have to uninstall them, losing their data unless backed up.**

## Files (never commit these)

| Item | Value |
|---|---|
| Keystore | `tripsplitter-release.jks` (PKCS12, RSA 4096, valid until 2057) |
| Key alias | `tripsplitter` |
| Passwords | Store and key password are the same, given to you separately |

Keep two copies in places you control, for example a password manager plus a USB drive. `.gitignore` already blocks `*.jks`, `*.keystore` and `keystore.properties`.

## GitHub Actions secrets (one-time)

Repo → **Settings → Secrets and variables → Actions → New repository secret**. Add these four:

| Name | Value |
|---|---|
| `TS_KEYSTORE_BASE64` | The whole text of `keystore-base64.txt` |
| `TS_KEYSTORE_PASSWORD` | The password |
| `TS_KEY_ALIAS` | `tripsplitter` |
| `TS_KEY_PASSWORD` | The password (same) |

After that, every build also produces `TripSplitter-<version>-release-signed.apk` and an `.aab` bundle for later Play Store use. Without the secrets the workflow still builds the dev and test APKs and prints a warning.

## Building a signed APK in Android Studio (alternative)

Create `android-app/android/keystore.properties` (it is git-ignored):

```
storeFile=/full/path/to/tripsplitter-release.jks
storePassword=YOUR_PASSWORD
keyAlias=tripsplitter
keyPassword=YOUR_PASSWORD
```

Then run `./gradlew assembleRelease` (APK) or `./gradlew bundleRelease` (AAB). You can also use **Build → Generate Signed App Bundle / APK** with the same values.

## Checking a signed APK

`apksigner verify --print-certs TripSplitter-1.0.0-release-signed.apk` should show the certificate digest below. The workflow prints it on every build.

Certificate SHA-256: `3C:DC:5F:39:BB:68:E2:A1:14:46:56:5E:E7:F4:06:27:27:F1:B4:BA:3A:05:09:D7:54:44:77:95:F3:0F:22:FB`
