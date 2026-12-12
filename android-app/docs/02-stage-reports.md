# Stage reports — Release 1

| Stage | Completed | Main files | Tests | Result | Open items |
|---|---|---|---|---|---|
| 1 Audit | Every feature traced in the code (see 01-audit-and-plan.md) | docs/01 | Code reading | 5 features partial, 6 missing, settlement flag unsafe | — |
| 2 Capacitor project | Capacitor 8.7 Android project; dev / test / release build types; no permissions; Actions build + Release + logs | package.json, capacitor.config.json, android/, .github/workflows/android.yml | GitHub Actions builds 4–5 | APKs built successfully | Signing secrets to be added by you |
| 3 SQLite | 17 tables, foreign keys, indexes, transactions, migrations, audit log, integer minor units | src/db/schema.js, store.js, drivers.js | store, backup tests | Pass | — |
| 4 Legacy migration | localStorage key, JSON and “Save to phone” HTML; exact historical shares; old vs new totals compared per member; original JSON kept; re-import skipped; old “settled” ticks kept as notes, not payments | src/core/legacy.js | legacy tests | Pass | Test with your real file on the phone |
| 5 Finance engine + ledger | Balances, fund by Cash/UPI/Bank, reconciliation identities, statements; settlement ledger with partial/multiple/refund/reversal | src/core/engine.js, store.js | store tests | Pass | — |
| 5b Multi-currency | 177 ISO 4217 currencies offline; per-trip base currency; 0/2/3/4 decimals; foreign expenses with manual approved rates; rate history; currency lock | src/core/currency.js, money.js, data/currencies.json | money + store tests | Pass | Online rates left out by choice (no internet) |
| 6 App modules | Dashboard per currency, trips (status, destination, description), members, advances, large expense entry, settle, reports, settings | src/main.js, src/ui/* | Web UI end-to-end | Pass | Device check |
| 7 Camera, share, reports | Receipt camera/gallery, preview, share; native share sheet; 9 reports + statements as PDF/CSV; reminders and final statement | platform.js, reports.js | reports test, web UI | Pass (logic) | Device check |
| 8 Backups | Native ZIP backup with manifest + SHA-256 + integrity check; restore with preview and safety backup; WorkManager daily backup to a SAF folder; retention never below 2; history | BackupEngine.java, BackupWorker.java, TripNativePlugin.java, ui/backup.js | Compiles (Actions); DB round-trip test | Compiled | **Device check required** |
| 9 Testing | 20 automated tests + web UI run; device checklist written | tests/, docs/06 | — | All automated pass | Device checklist pending |
| 10 Signed APK | Release signing wired to secrets; key generated outside the repo | build.gradle, docs/05 | — | Waiting for secrets | Add 4 secrets → release APK + AAB |
