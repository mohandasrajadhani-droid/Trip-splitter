package in.tripsplitter.app;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONObject;

import java.io.File;
import java.util.Calendar;
import java.util.concurrent.TimeUnit;

/** Daily automatic backup, scheduled with WorkManager. Runs even when the app is closed. */
public class BackupWorker extends Worker {
    public static final String UNIQUE = "trip-splitter-auto-backup";

    public BackupWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    @NonNull
    @Override
    public Result doWork() {
        JSONObject r = runOnce(getApplicationContext());
        // Retry later on failure (WorkManager backs off); success otherwise.
        return r.optBoolean("ok") ? Result.success() : (getRunAttemptCount() < 3 ? Result.retry() : Result.failure());
    }

    /** Make one automatic backup now: private copy, then folder copy (if chosen), then pruning. */
    public static JSONObject runOnce(Context ctx) {
        BackupEngine eng = new BackupEngine(ctx);
        JSONObject out = new JSONObject();
        int keep = eng.prefs().getInt("keep", 10);
        String version = "";
        try { version = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName; } catch (Exception ignore) { }
        try {
            if (!eng.dbFile().exists()) { out.put("ok", true); out.put("skipped", "no data yet"); return out; }
            JSONObject b = eng.create("auto", version);
            File zip = new File(b.getString("path"));
            String location = "App storage (removed if the app is uninstalled)";
            String folderErr = null;
            if (eng.folderUri() != null) {
                try { eng.copyToFolder(zip); location = "Folder: " + eng.folderName(); eng.pruneFolder(keep); }
                catch (Exception fe) { folderErr = fe.getMessage(); }
            }
            eng.prunePrivate(keep);
            if (folderErr != null) {
                eng.logResult("auto", false, "App storage only", b.getString("name"), zip.length(), "Saved in app storage, but the folder copy failed: " + folderErr);
                out.put("ok", false); out.put("error", folderErr);
            } else {
                eng.logResult("auto", true, location, b.getString("name"), zip.length(), null);
                out.put("ok", true);
            }
            out.put("backup", b);
        } catch (Exception e) {
            eng.logResult("auto", false, "", "", 0, e.getMessage());
            try { out.put("ok", false); out.put("error", e.getMessage()); } catch (Exception ignore) { }
        }
        return out;
    }

    /** Schedule (or cancel) the daily backup at about `hour`:00 local time. */
    public static void schedule(Context ctx, boolean enabled, int hour) {
        WorkManager wm = WorkManager.getInstance(ctx);
        if (!enabled) { wm.cancelUniqueWork(UNIQUE); return; }
        Calendar now = Calendar.getInstance(), next = Calendar.getInstance();
        next.set(Calendar.HOUR_OF_DAY, hour); next.set(Calendar.MINUTE, 0); next.set(Calendar.SECOND, 0);
        if (!next.after(now)) next.add(Calendar.DAY_OF_MONTH, 1);
        long delay = next.getTimeInMillis() - now.getTimeInMillis();
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(BackupWorker.class, 24, TimeUnit.HOURS)
                .setInitialDelay(delay, TimeUnit.MILLISECONDS)
                .build();
        wm.enqueueUniquePeriodicWork(UNIQUE, ExistingPeriodicWorkPolicy.UPDATE, req);
    }
}
