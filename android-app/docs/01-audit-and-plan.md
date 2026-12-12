# Trip Splitter Android – Stage 1: Source audit and implementation plan

Source audited: `index.html` (577 lines), `sw.js`, `manifest.webmanifest`, `icons/` from `trip-splitter-app.zip` (commit `13493e6`).

The audit reads the code, not the screens. A feature counts as **working** only if the code path completes and its data is saved. **Partial** means it works in some places only. **Missing** means there is no code for it.

## 1. How the current app is built

- One HTML file. All state lives in a single JS object `S = {trips[], cur, savedAt, backupAt}`, saved as one JSON string in `localStorage['tripsplit.v1']` after every change (`save()`).
- Money is held as JavaScript floating-point rupees. `r2()` rounds to 2 decimals at each step. Every amount is assumed to be INR (`fmt()` hard-codes `₹` and `en-IN`).
- Balances are not stored. They are recalculated on every screen by `calc()`.
- The trip record is `{id, name, start, end, sample?, settled{}, members[], adv[], exp[]}`.
  - Member: `{id, name, phone, org}`
  - Advance: `{id, mid, amt, date, mode, note}`
  - Expense: `{id, date, cat, desc, amt, paidBy:'fund'|memberId, mode:'equal'|'units'|'exact', inc[], units{}, exact{}}`

## 2. Feature audit

| Feature | Where in code | Status | Finding |
|---|---|---|---|
| Trip create/edit/delete | `tripForm` | Working | Name, start and end dates only. There is no destination, description, or status (active, completed, archived). |
| Multiple trips | `S.trips`, `#tsel` | Working | Switched with a dropdown. There is no trip history view. |
| Member add/edit/remove | `memForm` | Working | A member cannot be removed while any advance or expense uses them. Duplicate names are blocked. |
| Organiser flag | `memForm` | Working | One organiser per trip. |
| Phone contact picker | `pickContacts` (Web Contact Picker API) | Partial | Works only in Chrome on Android, outside an iframe. **It will not work in an Android WebView (Capacitor)**, so a native replacement is needed. |
| VCF import | `parseVcf`, `vcfChooser` | Working | Handles folded lines, `item1.` prefixes, several numbers per contact (with a chooser), and duplicates. |
| WhatsApp export parsing | `parseChat`, `unzipChat` | Working | Handles Android and iOS line formats, plus added, joined, left and removed lines. The zip path needs `DecompressionStream` (Chrome 80+ WebView, which is fine). It cannot find silent members who joined before the export window. |
| Paste list import | `parseList` | Working | |
| Duplicate detection | `addPeople`, `memForm` | Working | Matches on name (case-insensitive) or normalised Indian phone number. |
| Advance collection | `advForm` | Working | Fields are member, amount, date, mode (Cash/UPI/Bank) and note. One form can add the same amount for several members. There is **no transaction reference field**; the note is used instead. |
| Expense entry | `expForm` | Working | Fields are amount, date, category, description and payer (common fund or a member). **Missing:** payment mode/account, receipt, reference and notes. Delete asks for confirmation. |
| Equal split | `shares()` | Working | Uses float rupees. The rounding remainder goes to the first included member. |
| Unit split | `shares()` | Working | Uses weights per member. A missing unit defaults to 1. |
| Exact split | `shares()`, `expForm` | Working | The save is blocked unless the parts add up exactly to the total. |
| Excluded participants | `inc[]` | Working | Applies in all three split modes. |
| Personal payments | `paidBy=memberId` | Working | Credited to the member's balance. |
| Member balances | `calc()` | Working | `balance = advances + personal payments − share`. Positive means a refund is due. |
| Reconciliation check | `home()` | Working | Checks that the balances add up to cash in hand (`advances − fund-paid expenses`). |
| Settlement | `act.settle` | **Partial** | Only a flag that snapshots the balance (`settled[memberId]=balance`). **No payment is recorded, so the balance never changes, and partial or multiple payments, refunds and reversals are impossible.** It needs a ledger. |
| Cash / UPI / bank balances | none | Missing | Advances record a mode, but expenses don't, so these balances cannot be calculated. |
| Member statement | `stmtRows` | Working | Shown as a table, and can be shared as text. |
| WhatsApp share | `wa.me` links | Partial | Opens WhatsApp through a URL. This is not Android's share sheet, and there is no reminder or final-statement text. |
| CSV export | `csv()`, `saveFile` | Partial | The content is correct. The download uses `<a download>`, which **does nothing in an Android WebView**. |
| PDF export | `window.print` | Missing | Print only, and only in a top-level browser. |
| Reports | `home()`, `set()` | Partial | Has a summary, category bars, a balance table and statements. There are no daily, advance, settlement, outstanding or fund reports. |
| JSON backup/restore | `backup`, `restoreTxt`, `mergeData` | Partial | The logic works (merge by trip id), but the download fails in a WebView. It has no integrity check and no preview. |
| HTML "Save to phone" | `appWithData`, `extractData` | Working (browser) | Embeds the data inside the HTML file. It is useful as a migration source. |
| Offline | `sw.js` | Working (web) | Not needed inside the APK. The service worker must not register there. |
| Receipts | none | Missing | |
| Currency | `fmt()` | Missing | INR only, hard-coded. |
| Date format | `dshow()` | Different | Shows `8 Dec 2026`. The spec asks for `DD-MM-YYYY`. |
| Audit trail | none | Missing | |

## 3. Risks found in the current code

1. **Float money:** sums like `0.1 + 0.2` can drift. Today `r2()` hides this, but storage must move to integer minor units (paise, cents or fils).
2. **Settlement flag:** once a member pays, the app still shows them as owing, so the books never close.
3. **Legacy data location:** the existing data sits in Chrome's storage for the HTML file or the GitHub Pages site. **An APK cannot read another app's storage.** The `tripsplit.v1` key will be checked inside the APK's own WebView, but on a fresh install it will be empty. **The real migration path is importing a "Save to phone" HTML file or a JSON backup.** The import is built for that, and the user guide will say so.
4. Browser downloads, `window.print`, `navigator.contacts` and `wa.me` must all be replaced by native equivalents in the APK.

## 4. Decisions (agreed 12-12-2026)

- **Build:** GitHub Actions. This workspace cannot reach Google's Android/Maven servers. Actions builds the APKs and attaches them to a GitHub Release.
- **Internet:** none. **No INTERNET permission.** Exchange rates are manual, with saved rate history per trip. Online rate lookup is left out by choice.
- **Frontend:** stays plain HTML/CSS/JavaScript, split into modules. **Vite** is added only to bundle npm modules (Capacitor plugins, sql.js for tests, jsPDF). This is a build tool, not a new UI framework.
- **Capacitor 8.7** (not 9.x), because the SQLite plugin `@capacitor-community/sqlite` 8.1 targets Capacitor 8.

## 5. Architecture

```
android-app/
  src/            web app (HTML/CSS/JS modules)
    core/         currency, money (integer minor units), finance engine, settlement ledger, reports, csv
    db/           schema + migrations (SQL), repository, drivers (native SQLite / sql.js for tests)
    platform/     native bridges (share, camera, files, contacts, backup) with browser fallbacks
    ui/           screens
  android/        Android Studio project (Capacitor) + custom Java plugin "TripNative"
  tests/          Node tests on real SQL (sql.js)
  docs/           stage reports and guides
.github/workflows/android.yml   builds debug / testing / release APKs
```

- **Database:** SQLite through `@capacitor-community/sqlite`, unencrypted, with `PRAGMA foreign_keys=ON`. Every write runs in a transaction. All money is stored as integer minor units, with the number of decimals taken from the currency.
- **Tables:** `trips, members, advances, expenses, expense_shares, settlements, payment_accounts, fund_transactions, expense_receipts, categories, currencies, exchange_rates, audit_logs, app_settings, backup_history, schema_migrations`.
- **Shares are stored.** Each expense writes its `expense_shares` rows in the same transaction, using a largest-remainder allocation so the shares always add up exactly to the expense.
- **Fund ledger:** every movement of the organiser's money (advance in, expense out, settlement in or out) is written to `fund_transactions` against a payment account (Cash / UPI / Bank). This gives the per-account balances.
- **Settlement ledger:** each settlement row records direction, amount, date, mode and reference. A reversal adds a matching opposite row that points back to the original; nothing is deleted.
  - Member balance = advances + personal payments + payments to the organiser − share − refunds received.
- **Currency:** a bundled ISO 4217 table (code, name, minor units, symbol, countries) taken from the maintained `currency-codes` dataset, with symbols from `Intl`. Each trip has its own base currency, and a trip's currency is locked once it has transactions.
  - A foreign expense stores the original amount, original currency, rate (decimal string), converted amount in base minor units, rate date and source (`manual`/`saved`). The original amount is never overwritten.
- **Native plugin `TripNative` (Java):**
  - Contact pick via `ACTION_PICK` on phone numbers. This needs **no contacts permission**.
  - Backup ZIP create/inspect/restore, which copies the DB file and the receipts folder and checks integrity.
  - WorkManager daily backup to a folder chosen with the Storage Access Framework, keeping the last 10 versions. It never deletes until a new backup has been verified.
- **Official plugins:** camera (receipt photo or gallery), filesystem, share (native share sheet), splash screen, app (back button), keyboard.
- **PDF:** jsPDF with a bundled Noto Sans font, saved to app files, then opened with the share sheet.
- **Permissions:** none dangerous. The camera plugin uses the system camera intent; picked images and contacts come through temporary URI grants; backups use a SAF folder grant. No INTERNET, CONTACTS, storage, SMS, location or phone permissions.

## 6. What can be tested where

| Area | Tested here (automated) | Tested only on your phone |
|---|---|---|
| Finance engine, splits, rounding, currencies, ledger, reconciliation | Yes (Node + real SQL via sql.js) | — |
| Legacy migration and backup JSON/HTML parsing | Yes | — |
| UI flows | Yes (headless Chrome, web build) | Visual check |
| APK compile/package/sign | Yes (GitHub Actions) | Install |
| Camera, contact pick, share sheet, SAF folder, WorkManager, back button, splash | No (needs a real device) | Yes, using the device checklist |

No feature will be reported as done until its test passes, and nothing will be called a built APK until the Actions build succeeds.
