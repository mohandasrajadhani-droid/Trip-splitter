# Testing report — Release 1 (1.0.0)

Results are kept in three groups so nothing is claimed that has not been run:

- **Automated** tests run on every build (`npm test`, 20 tests in 7 files). They use the real SQL schema on SQLite (sql.js), so the database, money and migration logic is exercised for real.
- **Web UI** tests drive the same app screens in headless Chrome at phone size (390 × 844), using the browser preview build.
- **Device** tests need a real Android phone. Those marked *pending* have **not been run yet**; use the checklist at the end.

| # | Test | Automated | Web UI | Device |
|---|---|---|---|---|
| 1 | Fresh installation | DB created, schema v1, currencies and categories seeded | Empty-state home screen | pending |
| 2 | Create trip | Pass (dates validated, organiser added, 3 accounts) | Pass (AED trip via currency search) | pending |
| 3 | 100 participants | Pass (100 members; 100 × 300 expenses computed in under 3 s) | — | pending |
| 4 | Multiple advances | Pass (bulk + top-up, Cash/UPI/Bank) | Pass (4 members in one entry) | pending |
| 5 | Record expenses | Pass | Pass | pending |
| 6 | Equal split | Pass (₹1,000 ÷ 3 = 333.34/333.33/333.33) | Pass | pending |
| 7 | Unit split | Pass (1 : 1 : 1 : 1.5) | — | pending |
| 8 | Exact split | Pass (a mismatch is rejected) | Pass (live “left to assign”) | pending |
| 9 | Excluded participants | Pass | Pass | pending |
| 10 | Personal payments | Pass (credited to payer) | Pass | pending |
| 11 | Partial settlements | Pass | Pass (“Part payment” hint) | pending |
| 12 | Multiple settlements | Pass | — | pending |
| 13 | Refunds | Pass (overpay, then refund) | Pass | pending |
| 14 | Expense modification | Pass (edit, delete, audit log) | — | pending |
| 15 | Duplicate prevention | Pass (members by name/phone; expense and advance warnings) | Pass | pending |
| 16 | Financial reconciliation | Pass (Σ balances = cash = Σ accounts, checked on every screen) | Pass (“Reconciled”) | pending |
| 17 | PDF export | Pass (all reports, embedded font with ₹ € £ ¥) | Pass (download) | pending (share sheet) |
| 18 | CSV export | Pass (quoting, totals) | Pass | pending (share sheet) |
| 19 | WhatsApp sharing | Pass (texts generated) | — | pending (share sheet) |
| 20 | Receipt photographs | Pass (DB records, kept in backup) | — | pending (camera, gallery) |
| 21 | Manual backup | Pass (DB round-trip identical) | — | pending (ZIP + folder) |
| 22 | Automatic backup | — | — | pending (WorkManager) |
| 23 | Full restoration | Pass (all tables identical after reopen) | — | pending (preview, safety copy) |
| 24 | Application restart | Pass (reopen keeps data; migrations idempotent) | Pass (reload) | pending |
| 25 | Offline operation | No INTERNET permission in the manifest | — | pending (airplane mode) |
| 26 | Legacy migration | Pass (old totals = new totals to the paisa; sample skipped; re-import skipped; original JSON kept) | — | pending (real file) |
| 27 | Database error recovery | Pass (failed write rolls back fully; damaged file reported) | — | pending |

**Multi-currency validation:**

- INR, USD, EUR, AED, JPY (0 decimals) and KWD (3 decimals) trips all pass and reconcile.
- A USD 100 expense in an AED trip at 3.6725 converts to AED 367.25. The original amount, currency, rate, date and source are all stored, and the rate is saved in the history.
- The save is refused until the rate is confirmed. The trip currency locks once entries exist.
- Searching offline by currency name, code or country works.
- Dashboard totals are kept per currency and never added across currencies.
- Backup round-trips keep currency and rate data.

## Device checklist (do these on your phone with the test APK first)

1. Install `TripSplitter-1.0.0-test.apk`. It opens with no permission prompts and shows the splash, then the home screen.
2. Turn on **airplane mode**. Everything below must still work.
3. Create a trip in another currency, for example AED. Add members **from contacts**: pick one, then another. Add a contact with two numbers and choose one.
4. Import members from a **WhatsApp export** (.txt or .zip) and from a **.vcf** file.
5. Add advances for all members at once. Add expenses with **equal, units and exact** splits, one paid personally by a member, and one in **USD** with a rate.
6. Attach a receipt with **Take photo** and with **Choose photo**. Open it, share it, then remove one.
7. **Settle:** record a part payment, a second payment, a refund, then **Reverse** one entry.
8. **Reports:** open each report and share a **PDF** and a **CSV** to WhatsApp. Share the trip summary, a reminder and the final settlement.
9. **Back button:** it closes forms, then goes back to the trip list, then leaves the app.
10. Close the app from Recents and reopen it. All data must still be there.
11. Settings → **Choose folder** (e.g. Download/TripSplitter) → **Back up now**. Check the ZIP appears in that folder.
12. Run **automatic backup now**, then wait until after the scheduled time the next day and confirm a new `TripSplitter-auto-…zip` appears.
13. Add a test expense, then **Restore** the earlier backup. The preview must show the counts, the expense must be gone afterwards, and a safety backup must be listed.
14. In the old HTML app tap **Save to phone**, then use **Import from the earlier app**. Compare the totals.
15. Install the **release** APK (once the signing secrets are set) and repeat steps 1–3 and 10.

Report any failure with a screenshot.
