# Installing Trip Splitter on your Android phone

## 1. Download the APK

1. Open **github.com/mohandasrajadhani-droid/trip-splitter**, then go to **Releases**. Look for the newest release named "Trip Splitter 1.0.0 (build N)".
2. Download one APK:

| File | Use it for | App name on the phone |
|---|---|---|
| `TripSplitter-1.0.0-release-signed.apk` | **Real trips.** Production build, signed with your key, not debuggable | Trip Splitter |
| `TripSplitter-1.0.0-test.apk` | Testing before you trust a new version | Trip Splitter Test |
| `TripSplitter-1.0.0-dev-debug.apk` | Development only, debuggable | Trip Splitter Dev |

The three builds have different package names, so they can sit side by side, and **each keeps its own separate data**.

## 2. Install

1. Open the downloaded file from Chrome's download bar or the **Files** app.
2. Android asks to allow installs from this source: tap **Settings**, turn on **Allow from this source**, then go back.
3. Tap **Install**. If Play Protect warns that the app is unknown, tap **More details**, then **Install anyway**. It warns because the app isn't from the Play Store.
4. Open **Trip Splitter**.

## 3. First steps

1. **Settings (⚙) → Daily automatic backup → Choose folder.** Pick a folder that survives uninstalling, such as *Download/TripSplitter* or a Google Drive folder. Daily backup is on by default at 21:00.
2. **Bring old trips across:** in the old HTML/web app tap **Save to phone** (or **Backup**). Then in the new app go to **Settings → Import from the earlier app** and choose that file. Every amount is checked against the old totals.
3. Create a trip, choose its currency, add members, then record advances and expenses.

## 4. Updating to a newer APK

- Install the newer APK of the **same kind** (release over release) over the old one. **Your data stays.**
- Android only accepts the update if the new APK is signed with the same key and has a higher `versionCode`. The build workflow takes care of the second part when the version number in `android/app/build.gradle` is increased.
- **Take a backup before every update** (Settings → Back up now).

## 5. Uninstalling

Uninstalling deletes the app's data and any backups kept only inside the app. Backups saved to your chosen folder remain.

## Permissions

The app asks for **no permissions**:

- **Contacts:** picked through the system contact picker, which grants access to one chosen number only.
- **Photos:** come through the system camera or the photo picker.
- **Backup folder:** you grant access to that one folder.
- **Internet:** the app has no internet permission at all.
