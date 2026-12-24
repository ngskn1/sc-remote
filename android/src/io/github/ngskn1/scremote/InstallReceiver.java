package io.github.ngskn1.scremote;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** What Android says about an update being installed: it wants the person's confirmation, or how it ended. */
public final class InstallReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent i) {
    int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
      Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
      if (ask != null) c.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      return;
    }
    Updater u = Updater.current;
    if (u != null && status != PackageInstaller.STATUS_SUCCESS)
      u.failed(status == PackageInstaller.STATUS_FAILURE_ABORTED ? "the installation was cancelled" : "Android refused the installation");
  }
}
