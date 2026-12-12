# Release 2: moving to Google Play

Release 1 is already set up so that publishing later needs no rewrite.

## Already in place

- **Stable application ID** `in.tripsplitter.app`. **Never change it**, or the Play app becomes a different app. The dev and test builds use `.dev` and `.test` suffixes, so they can never clash with it.
- **Version numbers:** `versionCode` (a whole number that must rise for every upload) and `versionName` (1.0.0) are set in `android/app/build.gradle`.
- **Signing:** an RSA-4096 key valid until 2057. In Play App Signing, use it as the **upload key** and let Google hold the app signing key, or upload this key as the app signing key. Either way, keep the keystore safe (see 05-signing.md).
- **AAB:** the workflow already builds `TripSplitter-<v>-release.aab` (`bundleRelease`) once the signing secrets are set. Play requires an AAB, not an APK.
- **SDK levels:** target and compile SDK 36 meet Play's current target-API rule. Check the rule again before uploading, because Play raises the minimum every year.
- **Permissions and privacy:** no dangerous permissions and no INTERNET permission. Nothing is collected or shared. In the Play **Data safety** form, answer "No data collected" and "No data shared".
- **No Play-only libraries:** nothing depends on Play Services, Firebase, ads or billing.

## Still needed for Release 2

1. **A Google Play developer account.** There is a one-time fee. New personal accounts must also run a closed test with testers for a set period before production. Check Play Console's current rules.
2. **A privacy policy URL.** A short page is enough ("Trip Splitter stores data only on your device; no data is collected or transmitted"), and it can be hosted on GitHub Pages.
3. **Store listing:** title, short and full description, at least 2 phone screenshots, a 512×512 icon and a 1024×500 feature graphic.
   - **Choose the store title carefully:** an iOS app named "Trip Splitter" by another developer already exists. A distinct listing name, such as "Trip Splitter – Group Trip Fund", avoids confusion. Changing the title does **not** require changing the application ID.
4. **Content rating** questionnaire, and target audience (adults).
5. **Shrinking (optional):** set `minifyEnabled true` with `shrinkResources true` in the release build, add keep-rules for Capacitor plugins, and test the result thoroughly before uploading.
6. **Version:** raise `versionCode` before every upload.

## Not needed

- Play Billing (the app is free, with no in-app purchases).
- A Play Integrity API or login.
