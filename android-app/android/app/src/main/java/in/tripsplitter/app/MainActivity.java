package in.tripsplitter.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TripNativePlugin.class);
        super.onCreate(savedInstanceState);
        // Long-press the app icon -> "Add expense"
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("tripsplitter://quick-expense"), this, MainActivity.class);
            ShortcutInfoCompat s = new ShortcutInfoCompat.Builder(this, "add_expense")
                    .setShortLabel(getString(R.string.shortcut_add_short))
                    .setLongLabel(getString(R.string.shortcut_add_long))
                    .setIcon(IconCompat.createWithResource(this, R.mipmap.ic_launcher))
                    .setIntent(i)
                    .build();
            ShortcutManagerCompat.pushDynamicShortcut(this, s);
        } catch (Exception ignore) { }
    }
}
