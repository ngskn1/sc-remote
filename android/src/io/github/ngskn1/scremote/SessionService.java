package io.github.ngskn1.scremote;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/** Runs while connected to a PC, so that Android keeps the app going in the background (a file transfer, a look at
 *  another app). It does nothing itself: the connection lives in the page. Its notification says so and can end it. */
public final class SessionService extends Service {
  static final String DISCONNECT = "disconnect";
  static volatile Runnable onDisconnect;
  private PowerManager.WakeLock awake;

  static void start(Context c, String title, String action) {
    Intent i = new Intent(c, SessionService.class).putExtra("title", title).putExtra("action", action);
    c.startForegroundService(i);
  }

  @Override public IBinder onBind(Intent i) { return null; }

  @Override public int onStartCommand(Intent i, int flags, int id) {
    if (i != null && DISCONNECT.equals(i.getAction())) {
      Runnable r = onDisconnect;
      if (r != null) r.run(); else stopSelf();
      return START_NOT_STICKY;
    }
    NotificationManager nm = getSystemService(NotificationManager.class);
    NotificationChannel ch = new NotificationChannel("session", "SC-Remote", NotificationManager.IMPORTANCE_LOW);
    ch.setShowBadge(false);
    nm.createNotificationChannel(ch);
    String title = i == null ? null : i.getStringExtra("title"), action = i == null ? null : i.getStringExtra("action");
    PendingIntent open = PendingIntent.getActivity(this, 1, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
    PendingIntent end = PendingIntent.getService(this, 2, new Intent(this, SessionService.class).setAction(DISCONNECT), PendingIntent.FLAG_IMMUTABLE);
    Notification.Builder b = new Notification.Builder(this, "session").setSmallIcon(R.drawable.notif).setContentTitle(title == null ? "SC-Remote" : title)
        .setContentIntent(open).setOngoing(true).setCategory(Notification.CATEGORY_SERVICE)
        .addAction(new Notification.Action.Builder(null, action == null ? "Disconnect" : action, end).build());
    if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
    if (Build.VERSION.SDK_INT >= 29) startForeground(1, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
    else startForeground(1, b.build());
    if (awake == null) {
      awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "scremote:session");
      awake.setReferenceCounted(false);
    }
    awake.acquire(6 * 60 * 60 * 1000L);
    return START_NOT_STICKY;
  }

  @Override public void onTaskRemoved(Intent i) { stopSelf(); }          // the app was swiped away
  @Override public void onDestroy() { if (awake != null && awake.isHeld()) awake.release(); super.onDestroy(); }
}
