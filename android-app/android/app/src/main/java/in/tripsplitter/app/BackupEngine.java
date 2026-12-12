package in.tripsplitter.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;

import androidx.documentfile.provider.DocumentFile;

import net.zetetic.database.sqlcipher.SQLiteDatabase;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * Creates, checks and restores Trip Splitter backups.
 * A backup is a ZIP with manifest.json, database/tripsplitter.db and receipts/*.
 * Used by the app (manual backup / restore) and by BackupWorker (automatic daily backup).
 */
public class BackupEngine {
    public static final String DB_NAME = "tripsplitterSQLite.db";
    public static final String FORMAT = "tripsplitter-backup";
    public static final int FORMAT_VERSION = 1;
    public static final String PREFS = "trip_backup";
    static final Object LOCK = new Object();

    private final Context ctx;

    public BackupEngine(Context ctx) { this.ctx = ctx.getApplicationContext(); }

    public File dbFile() { return ctx.getDatabasePath(DB_NAME); }
    public File receiptsDir() { return new File(ctx.getFilesDir(), "receipts"); }
    public File photosDir() { return new File(ctx.getFilesDir(), "photos"); }
    public File privateBackupDir() { File d = new File(ctx.getFilesDir(), "backups"); d.mkdirs(); return d; }
    public SharedPreferences prefs() { return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static String stamp() {
        SimpleDateFormat f = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US);
        return f.format(new Date());
    }
    static String isoNow() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    // ------------------------------------------------------------------ create

    /** Create a verified backup ZIP in the private backups folder. kind = manual | auto | safety. */
    public JSONObject create(String kind, String appVersion) throws Exception {
        synchronized (LOCK) {
            File db = dbFile();
            if (!db.exists()) throw new IOException("No database yet. Add a trip first.");
            File work = new File(ctx.getCacheDir(), "backup-work");
            deleteRecursive(work);
            work.mkdirs();
            File snap = new File(work, "tripsplitter.db");
            snapshotDatabase(db, snap);

            JSONObject check = inspectDatabase(snap);
            if (!check.optBoolean("integrity_ok")) throw new IOException("Database check failed: " + check.optString("integrity"));

            String name = "TripSplitter-" + kind + "-" + stamp() + ".zip";
            File zip = new File(privateBackupDir(), name);
            File[] receipts = receiptsDir().listFiles();
            if (receipts == null) receipts = new File[0];
            File[] photos = photosDir().listFiles();
            if (photos == null) photos = new File[0];

            JSONObject manifest = new JSONObject();
            manifest.put("format", FORMAT);
            manifest.put("format_version", FORMAT_VERSION);
            manifest.put("created_at", isoNow());
            manifest.put("kind", kind);
            manifest.put("app_version", appVersion == null ? "" : appVersion);
            manifest.put("schema_version", check.optInt("schema_version"));
            manifest.put("db_file", "database/tripsplitter.db");
            manifest.put("db_size", snap.length());
            manifest.put("db_sha256", sha256(snap));
            manifest.put("counts", check.getJSONObject("counts"));
            manifest.put("totals", check.getJSONArray("totals"));
            JSONArray rl = new JSONArray();
            for (File f : receipts) if (f.isFile()) rl.put(f.getName());
            manifest.put("receipts", rl);
            JSONArray pl = new JSONArray();
            for (File f : photos) if (f.isFile()) pl.put(f.getName());
            manifest.put("photos", pl);

            try (ZipOutputStream zo = new ZipOutputStream(new FileOutputStream(zip))) {
                zo.putNextEntry(new ZipEntry("manifest.json"));
                zo.write(manifest.toString(2).getBytes("UTF-8"));
                zo.closeEntry();
                addFile(zo, snap, "database/tripsplitter.db");
                for (File f : receipts) if (f.isFile()) addFile(zo, f, "receipts/" + f.getName());
                for (File f : photos) if (f.isFile()) addFile(zo, f, "photos/" + f.getName());
            }
            // Verify what was written before anyone relies on it.
            JSONObject v = inspectZip(zip, Integer.MAX_VALUE, "backup-verify");
            deleteRecursive(new File(v.optString("staging")));
            if (!v.optBoolean("valid")) { zip.delete(); throw new IOException("New backup failed verification: " + v.optJSONArray("errors")); }
            deleteRecursive(work);

            JSONObject out = new JSONObject();
            out.put("path", zip.getAbsolutePath());
            out.put("name", name);
            out.put("size", zip.length());
            out.put("manifest", manifest);
            return out;
        }
    }

    /** Copy the live database while holding a write lock, so no transaction is half-written. */
    private void snapshotDatabase(File db, File dest) throws Exception {
        System.loadLibrary("sqlcipher");
        SQLiteDatabase live = SQLiteDatabase.openDatabase(db.getAbsolutePath(), "", null, SQLiteDatabase.OPEN_READWRITE, null);
        try {
            live.beginTransactionNonExclusive(); // BEGIN IMMEDIATE: blocks other writers while we copy
            try { copy(db, dest); } finally { live.endTransaction(); }
        } finally { live.close(); }
    }

    /** Open a database file read-only and report integrity, schema version, row counts and money totals. */
    public JSONObject inspectDatabase(File f) throws Exception {
        System.loadLibrary("sqlcipher");
        JSONObject o = new JSONObject();
        SQLiteDatabase db = SQLiteDatabase.openDatabase(f.getAbsolutePath(), "", null, SQLiteDatabase.OPEN_READONLY, null);
        try {
            String integrity = scalar(db, "PRAGMA integrity_check");
            o.put("integrity", integrity);
            o.put("integrity_ok", "ok".equalsIgnoreCase(integrity));
            o.put("schema_version", Integer.parseInt(scalar(db, "SELECT COALESCE(MAX(version),0) FROM schema_migrations")));
            JSONObject counts = new JSONObject();
            for (String t : Arrays.asList("trips", "members", "advances", "expenses", "settlements", "expense_receipts"))
                counts.put(t, Long.parseLong(scalar(db, "SELECT COUNT(*) FROM " + t)));
            o.put("counts", counts);
            JSONArray totals = new JSONArray();
            Cursor c = db.rawQuery("SELECT t.base_currency_code, COUNT(*), " +
                    "COALESCE(SUM((SELECT SUM(amount_minor) FROM advances a WHERE a.trip_id=t.id)),0), " +
                    "COALESCE(SUM((SELECT SUM(converted_amount_minor) FROM expenses e WHERE e.trip_id=t.id)),0) " +
                    "FROM trips t GROUP BY t.base_currency_code", new String[0]);
            try {
                while (c.moveToNext()) {
                    JSONObject r = new JSONObject();
                    r.put("currency", c.getString(0));
                    r.put("trips", c.getLong(1));
                    r.put("advances_minor", c.getLong(2));
                    r.put("expenses_minor", c.getLong(3));
                    totals.put(r);
                }
            } finally { c.close(); }
            o.put("totals", totals);
        } finally { db.close(); }
        return o;
    }

    private static String scalar(SQLiteDatabase db, String sql) {
        Cursor c = db.rawQuery(sql, new String[0]);
        try { return c.moveToFirst() ? c.getString(0) : ""; } finally { c.close(); }
    }

    // ------------------------------------------------------------------ inspect / restore

    /** Unpack and check a backup ZIP. maxSchema = newest schema this app understands. */
    public JSONObject inspectZip(File zip, int maxSchema) throws Exception { return inspectZip(zip, maxSchema, "restore-check"); }

    public JSONObject inspectZip(File zip, int maxSchema, String workDir) throws Exception {
        JSONObject res = new JSONObject();
        JSONArray errors = new JSONArray();
        File dir = new File(ctx.getCacheDir(), workDir);
        deleteRecursive(dir);
        dir.mkdirs();
        JSONObject manifest = null;
        List<String> receipts = new ArrayList<>();
        try (ZipInputStream zi = new ZipInputStream(new BufferedInputStream(new FileInputStream(zip)))) {
            ZipEntry e;
            byte[] buf = new byte[65536];
            while ((e = zi.getNextEntry()) != null) {
                String n = e.getName();
                if (n.contains("..") || n.startsWith("/")) { errors.put("Unsafe file name in backup: " + n); continue; }
                if (e.isDirectory()) continue;
                File out = new File(dir, n);
                out.getParentFile().mkdirs();
                try (OutputStream os = new FileOutputStream(out)) { int r; while ((r = zi.read(buf)) > 0) os.write(buf, 0, r); }
                if (n.startsWith("receipts/")) receipts.add(n.substring(9));
            }
        }
        File mf = new File(dir, "manifest.json");
        File db = new File(dir, "database/tripsplitter.db");
        if (!mf.exists()) errors.put("manifest.json is missing: this is not a Trip Splitter backup.");
        else {
            manifest = new JSONObject(readText(mf));
            if (!FORMAT.equals(manifest.optString("format"))) errors.put("This is not a Trip Splitter backup.");
            if (manifest.optInt("format_version") > FORMAT_VERSION) errors.put("This backup was made by a newer app version. Update the app first.");
        }
        if (!db.exists()) errors.put("The database file is missing from the backup.");
        JSONObject check = null;
        if (db.exists() && manifest != null) {
            if (!sha256(db).equals(manifest.optString("db_sha256"))) errors.put("The database file is damaged (checksum does not match).");
            check = inspectDatabase(db);
            if (!check.optBoolean("integrity_ok")) errors.put("The database inside the backup is damaged: " + check.optString("integrity"));
            if (check.optInt("schema_version") > maxSchema) errors.put("This backup needs a newer version of the app.");
            JSONArray want = manifest.optJSONArray("receipts");
            if (want != null) for (int i = 0; i < want.length(); i++) if (!receipts.contains(want.getString(i))) errors.put("Receipt missing from backup: " + want.getString(i));
        }
        res.put("valid", errors.length() == 0);
        res.put("errors", errors);
        res.put("manifest", manifest == null ? JSONObject.NULL : manifest);
        res.put("check", check == null ? JSONObject.NULL : check);
        res.put("receipt_count", receipts.size());
        res.put("size", zip.length());
        res.put("staging", dir.getAbsolutePath());
        return res;
    }

    /** Replace the live database and receipts with a checked backup. The caller must have closed the database. */
    public JSONObject restore(File zip, int maxSchema, String appVersion) throws Exception {
        synchronized (LOCK) {
            JSONObject check = inspectZip(zip, maxSchema);
            if (!check.optBoolean("valid")) throw new IOException("Backup failed checks: " + check.optJSONArray("errors"));
            JSONObject safety = null;
            if (dbFile().exists()) safety = create("safety", appVersion);
            // keep a copy of the safety backup in the chosen folder too, if there is one
            if (safety != null) try { copyToFolder(new File(safety.getString("path"))); } catch (Exception ignore) { }

            File staging = new File(check.getString("staging"));
            File newDb = new File(staging, "database/tripsplitter.db");
            File live = dbFile();
            live.getParentFile().mkdirs();
            File tmp = new File(live.getParentFile(), DB_NAME + ".restoring");
            copy(newDb, tmp);
            for (String sfx : new String[]{"-journal", "-wal", "-shm"}) new File(live.getAbsolutePath() + sfx).delete();
            if (live.exists() && !live.delete()) throw new IOException("Could not replace the database file.");
            if (!tmp.renameTo(live)) throw new IOException("Could not move the restored database into place.");

            File rd = receiptsDir();
            File old = new File(ctx.getFilesDir(), "receipts.old");
            deleteRecursive(old);
            if (rd.exists() && !rd.renameTo(old)) throw new IOException("Could not move old receipts aside.");
            File newR = new File(staging, "receipts");
            rd.mkdirs();
            File[] list = newR.listFiles();
            if (list != null) for (File f : list) copy(f, new File(rd, f.getName()));
            deleteRecursive(old);

            // member photos (older backups have none: then existing photos are cleared, matching the restored data)
            File pd = photosDir();
            deleteRecursive(pd);
            pd.mkdirs();
            File[] plist = new File(staging, "photos").listFiles();
            if (plist != null) for (File f : plist) copy(f, new File(pd, f.getName()));
            deleteRecursive(staging);

            JSONObject out = new JSONObject();
            out.put("restored", true);
            out.put("manifest", check.get("manifest"));
            out.put("safety_backup", safety == null ? JSONObject.NULL : safety.getString("name"));
            return out;
        }
    }

    // ------------------------------------------------------------------ folder (Storage Access Framework)

    public Uri folderUri() {
        String s = prefs().getString("folder_uri", null);
        return s == null ? null : Uri.parse(s);
    }

    /** Copy a backup into the chosen folder and verify the copy. Returns the folder file name. */
    public String copyToFolder(File zip) throws Exception {
        Uri tree = folderUri();
        if (tree == null) throw new IOException("No backup folder chosen.");
        DocumentFile dir = DocumentFile.fromTreeUri(ctx, tree);
        if (dir == null || !dir.canWrite()) throw new IOException("The backup folder is no longer available. Choose it again in Backup settings.");
        DocumentFile f = dir.createFile("application/zip", zip.getName());
        if (f == null) throw new IOException("Could not create a file in the backup folder.");
        try (InputStream in = new FileInputStream(zip); OutputStream os = ctx.getContentResolver().openOutputStream(f.getUri())) {
            if (os == null) throw new IOException("Could not write to the backup folder.");
            pipe(in, os);
        }
        String a = sha256(zip), b;
        try (InputStream in = ctx.getContentResolver().openInputStream(f.getUri())) { b = sha256(in); }
        if (!a.equals(b)) { f.delete(); throw new IOException("The copy in the backup folder did not verify."); }
        return f.getName();
    }

    /** Keep the newest `keep` automatic backups in the folder. Never deletes when fewer than 2 would remain. */
    public int pruneFolder(int keep) {
        Uri tree = folderUri();
        if (tree == null) return 0;
        DocumentFile dir = DocumentFile.fromTreeUri(ctx, tree);
        if (dir == null) return 0;
        List<DocumentFile> autos = new ArrayList<>();
        for (DocumentFile f : dir.listFiles()) { String n = f.getName(); if (n != null && n.startsWith("TripSplitter-auto-") && n.endsWith(".zip")) autos.add(f); }
        autos.sort((x, y) -> y.getName().compareTo(x.getName()));
        int removed = 0;
        keep = Math.max(keep, 2);
        for (int i = keep; i < autos.size(); i++) if (autos.get(i).delete()) removed++;
        return removed;
    }

    /** Keep the newest `keep` files of each kind in private storage. */
    public void prunePrivate(int keep) {
        keep = Math.max(keep, 2);
        for (String kind : new String[]{"auto", "manual", "safety"}) {
            File[] fs = privateBackupDir().listFiles((d, n) -> n.startsWith("TripSplitter-" + kind + "-") && n.endsWith(".zip"));
            if (fs == null || fs.length <= keep) continue;
            Arrays.sort(fs, (x, y) -> y.getName().compareTo(x.getName()));
            for (int i = keep; i < fs.length; i++) fs[i].delete();
        }
    }

    /** Record the result of a backup (shown in the app and imported into backup_history). */
    public void logResult(String kind, boolean ok, String location, String file, long size, String error) {
        try {
            JSONArray log = new JSONArray(prefs().getString("log", "[]"));
            JSONObject r = new JSONObject();
            r.put("at", isoNow()); r.put("kind", kind); r.put("status", ok ? "ok" : "failed");
            r.put("location", location == null ? "" : location); r.put("file_name", file == null ? "" : file);
            r.put("size_bytes", size); r.put("error", error == null ? "" : error);
            JSONArray keep = new JSONArray();
            keep.put(r);
            for (int i = 0; i < log.length() && i < 49; i++) keep.put(log.get(i));
            SharedPreferences.Editor e = prefs().edit().putString("log", keep.toString());
            if (ok) e.putString("last_ok_at", r.getString("at")).putString("last_ok_file", file);
            else e.putString("last_error_at", r.getString("at")).putString("last_error", error);
            e.apply();
        } catch (Exception ignore) { }
    }

    // ------------------------------------------------------------------ helpers

    static void addFile(ZipOutputStream zo, File f, String name) throws IOException {
        zo.putNextEntry(new ZipEntry(name));
        try (InputStream in = new FileInputStream(f)) { pipe(in, zo); }
        zo.closeEntry();
    }
    static void pipe(InputStream in, OutputStream out) throws IOException {
        byte[] b = new byte[65536]; int r;
        while ((r = in.read(b)) > 0) out.write(b, 0, r);
    }
    static void copy(File a, File b) throws IOException {
        b.getParentFile().mkdirs();
        try (InputStream in = new FileInputStream(a); OutputStream out = new FileOutputStream(b)) { pipe(in, out); }
    }
    static String readText(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            pipe(in, bo);
            return bo.toString("UTF-8");
        }
    }
    static String sha256(File f) throws Exception { try (InputStream in = new FileInputStream(f)) { return sha256(in); } }
    static String sha256(InputStream in) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] b = new byte[65536]; int r;
        while ((r = in.read(b)) > 0) md.update(b, 0, r);
        StringBuilder sb = new StringBuilder();
        for (byte x : md.digest()) sb.append(String.format("%02x", x));
        return sb.toString();
    }
    static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        File[] k = f.listFiles();
        if (k != null) for (File c : k) deleteRecursive(c);
        f.delete();
    }
    /** Display name of a folder chosen with the Storage Access Framework. */
    public String folderName() {
        Uri u = folderUri();
        if (u == null) return null;
        try { String id = DocumentsContract.getTreeDocumentId(u); return id.contains(":") ? id.substring(id.indexOf(':') + 1) : id; }
        catch (Exception e) { return u.getLastPathSegment(); }
    }
}
