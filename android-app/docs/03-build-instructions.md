# Building Trip Splitter

## Versions

| Part | Version |
|---|---|
| App | 1.0.0 (versionCode 1), application ID `in.tripsplitter.app` |
| Capacitor | 8.7.1 (core, android, cli) |
| Plugins | @capacitor-community/sqlite 8.1.1, camera 8.2.8, filesystem 8.1.6, share 8.0.3, app 8.1.2, keyboard 8.0.6, splash-screen 8.0.2 |
| Android | minSdk 24 (Android 7.0), target/compile SDK 36, Java 21, Android Gradle Plugin 8.13, Gradle 8.14.3 |
| Web | Vite 8, plain JavaScript modules (no UI framework), jsPDF 4 + autotable 5, fflate, sql.js (tests and browser preview only) |
| Database | SQLite, schema version 1 (`src/db/schema.js`) |

## Automatic build (GitHub Actions)

Every push to `main` that touches `android-app/` runs `.github/workflows/android.yml`:

1. `npm ci`, then `npm test` (finance engine, database, migration, currency, importer tests). **A failing test stops the build.**
2. `vite build`, then `npx cap sync android`.
3. `./gradlew assembleDebug assembleStaging` (and `assembleRelease bundleRelease` when the signing secrets exist). The run retries automatically if Maven downloads are rate-limited.
4. Checks every APK (package, debuggable flag, signature), then publishes the APKs to a GitHub **Release** and as a run artifact.
5. Saves the test and build logs to the `ci-logs` branch.

To build manually, go to **Actions → Android APK → Run workflow**.

## Local build (Android Studio)

```
cd android-app
npm ci
npm test
npm run build
npx cap sync android
npx cap open android        # opens Android Studio; or:
cd android && ./gradlew assembleDebug
```

Outputs:

- `android/app/build/outputs/apk/debug/`
- `.../apk/staging/` (the testing APK)
- `.../apk/release/`

## Releasing a new version

1. Edit `android/app/build.gradle`: raise `versionCode` by 1 and set `versionName` (for example 1.0.1).
2. If the database changes, **add** a new entry to `MIGRATIONS` in `src/db/schema.js`. Never edit an old one.
3. Push. The release appears under GitHub Releases.

## Project layout

```
android-app/
  src/core/      money.js (integer minor units, conversion, allocation) · currency.js · engine.js (balances, reconciliation)
                 reports.js (reports, CSV, PDF, share texts) · legacy.js (old-app migration) · importers.js (VCF, WhatsApp, lists)
  src/db/        schema.js (migrations) · store.js (all reads/writes, transactions, audit log) · drivers.js (native SQLite / sql.js)
  src/platform/  platform.js (camera, share, files, contacts, native backup bridge)
  src/ui/        forms.js · backup.js · ui.js · ctx.js        src/main.js (screens, navigation)
  android/app/src/main/java/in/tripsplitter/app/
                 TripNativePlugin.java (contact picker, backup bridge) · BackupEngine.java (ZIP create/verify/restore, SAF folder)
                 BackupWorker.java (WorkManager daily backup) · MainActivity.java
  tests/         node --test suites
```
