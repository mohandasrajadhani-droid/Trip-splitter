package in.tripsplitter.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.widget.RemoteViews;

/**
 * Home-screen widget: trip name, who should pay next, cash in hand, and a big "+ Add expense" button.
 * The app writes the text with TripNative.updateWidget(); the button opens the app's quick-expense screen.
 */
public class TripWidget extends AppWidgetProvider {
    static final String PREFS = "trip_widget";

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) mgr.updateAppWidget(id, views(ctx));
    }

    static RemoteViews views(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_trip);
        v.setTextViewText(R.id.widget_title, p.getString("title", "Trip Splitter"));
        v.setTextViewText(R.id.widget_line1, p.getString("line1", "Open the app to start a trip"));
        v.setTextViewText(R.id.widget_line2, p.getString("line2", ""));
        v.setTextColor(R.id.widget_line1, (int) p.getLong("line1Color", 0xFFFF7A72L));
        v.setOnClickPendingIntent(R.id.widget_add, link(ctx, "tripsplitter://quick-expense", 1));
        v.setOnClickPendingIntent(R.id.widget_root, link(ctx, "tripsplitter://open", 2));
        return v;
    }

    static PendingIntent link(Context ctx, String url, int code) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url), ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Redraw every placed widget with the latest saved text. */
    static void refreshAll(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, TripWidget.class));
        if (ids != null && ids.length > 0) for (int id : ids) mgr.updateAppWidget(id, views(ctx));
    }
}
