package in.tripsplitter.app;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native features without dangerous permissions:
 * contact picking (system picker, temporary grant), backup ZIP create/inspect/restore,
 * backup folder (Storage Access Framework) and the daily WorkManager backup.
 */
@CapacitorPlugin(name = "TripNative")
public class TripNativePlugin extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private BackupEngine eng() { return new BackupEngine(getContext()); }
    private String version() {
        try { return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName; } catch (Exception e) { return ""; }
    }
    private static JSObject js(JSONObject o) { try { return JSObject.fromJSONObject(o); } catch (Exception e) { return new JSObject(); } }

    // ------------------------------------------------------------ contacts (no READ_CONTACTS permission)

    @PluginMethod
    public void pickContact(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
        startActivityForResult(call, i, "onContactPicked");
    }

    @ActivityCallback
    private void onContactPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) { call.reject("cancelled", "CANCELLED"); return; }
        Uri uri = result.getData().getData();
        String[] cols = { ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER, ContactsContract.CommonDataKinds.Phone.PHOTO_THUMBNAIL_URI };
        try (Cursor c = getContext().getContentResolver().query(uri, cols, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                JSObject r = new JSObject();
                r.put("name", c.getString(0) == null ? "" : c.getString(0));
                r.put("phone", c.getString(1) == null ? "" : c.getString(1));
                // Contact photo, if the phone allows it with the one-contact grant (no contacts permission is requested).
                try {
                    String thumb = c.getString(2);
                    if (thumb != null) {
                        try (InputStream in = getContext().getContentResolver().openInputStream(Uri.parse(thumb))) {
                            if (in != null) {
                                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                                BackupEngine.pipe(in, bo);
                                if (bo.size() > 0 && bo.size() < 2_000_000) r.put("photo", android.util.Base64.encodeToString(bo.toByteArray(), android.util.Base64.NO_WRAP));
                            }
                        }
                    }
                } catch (Exception ignore) { /* not allowed on this phone: name and number are enough */ }
                call.resolve(r);
            } else call.reject("Could not read the chosen contact.");
        } catch (Exception e) { call.reject("Could not read the chosen contact: " + e.getMessage()); }
    }

    // ------------------------------------------------------------ manual backup

    /** Create a backup ZIP now (kind: manual). Also copies it to the backup folder if one is set. */
    @PluginMethod
    public void createBackup(PluginCall call) {
        final String kind = call.getString("kind", "manual");
        final boolean toFolder = call.getBoolean("toFolder", true);
        io.execute(() -> {
            BackupEngine e = eng();
            try {
                JSONObject b = e.create(kind, version());
                String location = "App storage";
                if (toFolder && e.folderUri() != null) {
                    try { e.copyToFolder(new File(b.getString("path"))); location = "Folder: " + e.folderName(); }
                    catch (Exception fe) { location = "App storage (folder copy failed: " + fe.getMessage() + ")"; }
                }
                e.prunePrivate(e.prefs().getInt("keep", 10));
                b.put("location", location);
                e.logResult(kind, true, location, b.getString("name"), b.getLong("size"), null);
                call.resolve(js(b));
            } catch (Exception ex) {
                e.logResult(kind, false, "", "", 0, ex.getMessage());
                call.reject(ex.getMessage() == null ? "Backup failed" : ex.getMessage());
            }
        });
    }

    /** Let the user choose a backup ZIP; copy it into the cache and check it. Returns a preview. */
    @PluginMethod
    public void pickBackupFile(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        startActivityForResult(call, i, "onBackupPicked");
    }

    @ActivityCallback
    private void onBackupPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) { call.reject("cancelled", "CANCELLED"); return; }
        final Uri uri = result.getData().getData();
        final int maxSchema = call.getInt("maxSchema", 1);
        io.execute(() -> {
            try {
                File dest = new File(getContext().getCacheDir(), "incoming-backup.zip");
                try (InputStream in = getContext().getContentResolver().openInputStream(uri); OutputStream out = new FileOutputStream(dest)) {
                    if (in == null) throw new Exception("Could not open the file.");
                    BackupEngine.pipe(in, out);
                }
                // Not a ZIP (e.g. a JSON or HTML file from the old app): hand the file back to the app to read.
                boolean zip;
                try (InputStream h = new java.io.FileInputStream(dest)) { zip = h.read() == 'P' && h.read() == 'K'; }
                if (!zip) { JSObject o = new JSObject(); o.put("notZip", true); o.put("path", dest.getAbsolutePath()); call.resolve(o); return; }
                JSONObject r = eng().inspectZip(dest, maxSchema);
                r.put("token", dest.getAbsolutePath());
                call.resolve(js(r));
            } catch (Exception e) { call.reject("Could not read that file: " + e.getMessage()); }
        });
    }

    /** Check a backup that is already on the device (e.g. from the list of private backups). */
    @PluginMethod
    public void inspectBackup(PluginCall call) {
        final String path = call.getString("path");
        final int maxSchema = call.getInt("maxSchema", 1);
        io.execute(() -> {
            try { JSONObject r = eng().inspectZip(new File(path), maxSchema); r.put("token", path); call.resolve(js(r)); }
            catch (Exception e) { call.reject(e.getMessage()); }
        });
    }

    /** Restore a checked backup. The web layer must close its database connection first. */
    @PluginMethod
    public void restoreBackup(PluginCall call) {
        final String token = call.getString("token");
        final int maxSchema = call.getInt("maxSchema", 1);
        io.execute(() -> {
            BackupEngine e = eng();
            try {
                JSONObject r = e.restore(new File(token), maxSchema, version());
                e.logResult("restore", true, "", new File(token).getName(), 0, null);
                call.resolve(js(r));
            } catch (Exception ex) {
                e.logResult("restore", false, "", "", 0, ex.getMessage());
                call.reject(ex.getMessage() == null ? "Restore failed" : ex.getMessage());
            }
        });
    }

    /** Backups kept in the app's private storage. */
    @PluginMethod
    public void listPrivateBackups(PluginCall call) {
        File[] fs = eng().privateBackupDir().listFiles((d, n) -> n.endsWith(".zip"));
        JSArray a = new JSArray();
        if (fs != null) {
            java.util.Arrays.sort(fs, (x, y) -> y.getName().compareTo(x.getName()));
            for (File f : fs) { JSObject o = new JSObject(); o.put("name", f.getName()); o.put("path", f.getAbsolutePath()); o.put("size", f.length()); a.put(o); }
        }
        JSObject r = new JSObject(); r.put("files", a); call.resolve(r);
    }

    // ------------------------------------------------------------ automatic backup settings

    @PluginMethod
    public void chooseBackupFolder(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "onFolderPicked");
    }

    @ActivityCallback
    private void onFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) { call.reject("cancelled", "CANCELLED"); return; }
        Uri tree = result.getData().getData();
        try {
            getContext().getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            eng().prefs().edit().putString("folder_uri", tree.toString()).apply();
            call.resolve(settings());
        } catch (Exception e) { call.reject("Could not keep access to that folder: " + e.getMessage()); }
    }

    @PluginMethod
    public void clearBackupFolder(PluginCall call) {
        BackupEngine e = eng();
        Uri u = e.folderUri();
        if (u != null) try { getContext().getContentResolver().releasePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); } catch (Exception ignore) { }
        e.prefs().edit().remove("folder_uri").apply();
        call.resolve(settings());
    }

    @PluginMethod
    public void setAutoBackup(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        int hour = Math.max(0, Math.min(23, call.getInt("hour", 21)));
        int keep = Math.max(2, Math.min(60, call.getInt("keep", 10)));
        eng().prefs().edit().putBoolean("enabled", enabled).putInt("hour", hour).putInt("keep", keep).putBoolean("configured", true).apply();
        BackupWorker.schedule(getContext(), enabled, hour);
        call.resolve(settings());
    }

    @PluginMethod
    public void getBackupSettings(PluginCall call) {
        SharedPreferences p = eng().prefs();
        // First run: turn on the default daily backup.
        if (!p.getBoolean("configured", false)) {
            p.edit().putBoolean("enabled", true).putInt("hour", 21).putInt("keep", 10).putBoolean("configured", true).apply();
            BackupWorker.schedule(getContext(), true, 21);
        }
        call.resolve(settings());
    }

    @PluginMethod
    public void runAutoBackupNow(PluginCall call) {
        io.execute(() -> call.resolve(js(BackupWorker.runOnce(getContext()))));
    }

    // ------------------------------------------------------------ home-screen widget

    /** Save the widget text (trip, who pays next, cash) and redraw any widgets on the home screen. */
    @PluginMethod
    public void updateWidget(PluginCall call) {
        getContext().getSharedPreferences(TripWidget.PREFS, android.content.Context.MODE_PRIVATE).edit()
                .putString("title", call.getString("title", "Trip Splitter"))
                .putString("line1", call.getString("line1", ""))
                .putString("line2", call.getString("line2", ""))
                .putLong("line1Color", "neg".equals(call.getString("tone", "")) ? 0xFFFF7A72L : 0xFF4FD1B5L)
                .apply();
        try { TripWidget.refreshAll(getContext()); } catch (Exception ignore) { }
        call.resolve();
    }

    private JSObject settings() {
        BackupEngine e = eng();
        SharedPreferences p = e.prefs();
        JSObject r = new JSObject();
        r.put("enabled", p.getBoolean("enabled", true));
        r.put("hour", p.getInt("hour", 21));
        r.put("keep", p.getInt("keep", 10));
        r.put("folderUri", e.folderUri() == null ? null : e.folderUri().toString());
        r.put("folderName", e.folderName());
        r.put("lastOkAt", p.getString("last_ok_at", null));
        r.put("lastOkFile", p.getString("last_ok_file", null));
        r.put("lastErrorAt", p.getString("last_error_at", null));
        r.put("lastError", p.getString("last_error", null));
        try { r.put("log", new JSArray(p.getString("log", "[]"))); } catch (Exception ex) { r.put("log", new JSArray()); }
        return r;
    }
}
