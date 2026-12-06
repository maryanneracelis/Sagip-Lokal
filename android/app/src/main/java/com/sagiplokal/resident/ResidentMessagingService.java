package com.sagiplokal.resident;

import android.Manifest;
import android.app.NotificationManager;
import android.app.NotificationChannel;
import android.content.SharedPreferences;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public class ResidentMessagingService extends MessagingService {
    static final String SESSION_BINDING = "sessionBinding";
    private static final String CHANNEL = "resident-updates";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        String eventId = data.get("eventId");
        String reportId = data.get("reportId");
        String kind = data.get("kind");
        String binding = data.get(SESSION_BINDING);
        String title = data.get("title");
        String body = data.get("body");
        if (eventId == null || !eventId.matches("[0-9]{1,19}") ||
            reportId == null || !reportId.matches("[0-9]{1,19}") || body == null ||
            !("message".equals(kind) || "status".equals(kind))) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED) return;

        synchronized (ResidentSessionPlugin.PUSH_SESSION_LOCK) {
            if (!ResidentSessionPlugin.matchesPushSession(this, binding)) return;
            Intent target = new Intent(this, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .setData(Uri.parse("sagiplokal://notification/" + eventId))
                .putExtra("google.message_id", eventId)
                .putExtra(SESSION_BINDING, binding)
                .putExtra("reportId", reportId)
                .putExtra("kind", kind);
            PendingIntent tap = PendingIntent.getActivity(this, 0, target,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            NotificationCompat.Builder notification = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.sagip_notification_icon)
                .setContentTitle(title == null ? getString(R.string.app_name) : title)
                .setContentText(body)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(tap);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(CHANNEL) == null) {
                manager.createNotificationChannel(new NotificationChannel(
                    CHANNEL, getString(R.string.resident_updates_channel), NotificationManager.IMPORTANCE_HIGH));
            }
            SharedPreferences delivered = getSharedPreferences("resident-push-delivered", MODE_PRIVATE);
            if (delivered.contains(eventId)) return;
            manager.notify("sagip-" + eventId, 0, notification.build());
            long now = System.currentTimeMillis();
            SharedPreferences.Editor history = delivered.edit().putLong(eventId, now);
            for (Map.Entry<String, ?> entry : delivered.getAll().entrySet()) {
                if (entry.getValue() instanceof Long && now - (Long) entry.getValue() > 86400000L) {
                    history.remove(entry.getKey());
                }
            }
            history.apply();
        }
    }
}
