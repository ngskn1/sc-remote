package io.github.ngskn1.scremote;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Updates, as on a computer (remote/update.js): the release's manifest counts only if it's signed with the release
 *  key whose public half is in this app, and the APK only if it's the one named there. Android then also checks that
 *  the APK is signed like the app that is installed, and asks the person. */
final class Updater {
  interface Listener { void changed(JSONObject state); }
  static volatile Updater current;

  private final Context context;
  private final SharedPreferences prefs;
  private final JSONObject config;
  private final String version;
  private final Listener listener;
  private final ExecutorService work = Executors.newSingleThreadExecutor();
  private volatile String state = "none", latest, step, error, url, sha256;
  private volatile double progress;
  private volatile boolean waiting;             // for the permission to install apps
  private long checked;

  Updater(Context context, SharedPreferences prefs, JSONObject config, String version, Listener listener) {
    this.context = context; this.prefs = prefs; this.config = config; this.version = version; this.listener = listener;
    String before = prefs.getString("version", null);
    if (before != null && !before.equals(version) && compare(version, before) > 0) state = "updated";
    prefs.edit().putString("version", version).apply();
    new File(context.getCacheDir(), "update.apk").delete();
    current = this;
  }

  JSONObject get() {
    try {
      return new JSONObject().put("state", state).put("current", version).put("version", latest).put("step", step).put("error", error).put("progress", progress);
    } catch (Exception e) { return new JSONObject(); }
  }
  private void set(String s, String st, String err) { state = s; step = st; error = err; listener.changed(get()); }
  void failed(String why) { set("failed", null, why); }
  JSONObject dismiss() { state = latest != null && url != null && compare(latest, version) > 0 ? "available" : "none"; error = null; return get(); }

  /** When the list of PCs shows: a look now and then, by itself. */
  void glance() {
    if (System.currentTimeMillis() - checked < 6 * 60 * 60 * 1000L || state.equals("installing")) return;
    checked = System.currentTimeMillis();
    work.execute(() -> { try { if (look() && !state.equals("installing")) set("available", null, null); } catch (Exception ignored) { } });
  }

  JSONObject check() throws Exception {
    if (state.equals("installing")) return new JSONObject().put("ok", true).put("upd", get());
    boolean ok = true;
    if (!state.equals("available") && !state.equals("permission")) { state = "none"; error = null; }
    try { checked = System.currentTimeMillis(); if (look()) state = "available"; } catch (Exception e) { ok = false; android.util.Log.w("SC-Remote", "update check: " + e); }
    return new JSONObject().put("ok", ok).put("upd", get());
  }

  private boolean look() throws Exception {
    JSONObject doc = new JSONObject(new String(fetch(config.getString("manifestUrl"), 1 << 20), StandardCharsets.UTF_8));
    String text = doc.getString("manifest");
    if (!signed(text, doc.getString("sig"), config.getString("publicKey"))) throw new IOException("the update is not signed with the release key");
    JSONObject m = new JSONObject(text);
    if (!"SC-Remote".equals(m.optString("product"))) throw new IOException("the update is for another program");
    String v = m.getString("version");
    if (!v.matches("\\d+\\.\\d+\\.\\d+") || compare(v, version) <= 0) return false;
    JSONObject all = m.optJSONObject("platforms"), a = all == null ? null : all.optJSONObject("android");
    if (a == null) return false;                // (a release without an Android version)
    String u = a.getString("url"), sum = a.getString("sha256");
    if (!u.startsWith(config.getString("allowedPrefix"))) throw new IOException("the update's address is not allowed");
    if (!sum.matches("[0-9a-f]{64}")) throw new IOException("incomplete update manifest");
    latest = v; url = u; sha256 = sum;
    return true;
  }

  static boolean signed(String text, String sig, String pem) throws Exception {
    byte[] der = Base64.decode(pem.replaceAll("-----[A-Z ]+-----", ""), Base64.DEFAULT);
    PublicKey key = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(der));
    Signature s = Signature.getInstance("SHA256withRSA");
    s.initVerify(key);
    s.update(text.getBytes(StandardCharsets.UTF_8));
    return s.verify(Base64.decode(sig, Base64.DEFAULT));
  }

  static int compare(String a, String b) {
    String[] x = a.split("\\."), y = b.split("\\.");
    for (int i = 0; i < 3; i++) { int d = num(x, i) - num(y, i); if (d != 0) return d; }
    return 0;
  }
  private static int num(String[] p, int i) { try { return i < p.length ? Integer.parseInt(p[i]) : 0; } catch (NumberFormatException e) { return 0; } }

  private static HttpURLConnection connect(String u) throws IOException {
    HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
    c.setConnectTimeout(20000); c.setReadTimeout(30000); c.setUseCaches(false);
    if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
    return c;
  }
  private static byte[] fetch(String u, int limit) throws IOException {
    HttpURLConnection c = connect(u);
    try (InputStream in = c.getInputStream()) {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[16384]; int n;
      while ((n = in.read(buf)) > 0) { out.write(buf, 0, n); if (out.size() > limit) throw new IOException("too large"); }
      return out.toByteArray();
    } finally { c.disconnect(); }
  }

  /** Update (or, waiting for the permission, open the screen that gives it). */
  void install() {
    if (url == null || state.equals("installing")) return;
    if (!context.getPackageManager().canRequestPackageInstalls()) {
      if (state.equals("permission")) {
        waiting = true;
        context.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      } else set("permission", null, null);
      return;
    }
    waiting = false; progress = 0;
    set("installing", "downloading", null);
    work.execute(() -> {
      File apk = new File(context.getCacheDir(), "update.apk");
      try { download(apk); } catch (Exception e) { apk.delete(); failed(e.getMessage() != null && e.getMessage().startsWith("the ") ? e.getMessage() : "could not download the update"); return; }
      try { set("installing", "installing", null); hand(apk); } catch (Exception e) { android.util.Log.w("SC-Remote", "install", e); failed("Android refused the installation"); }
    });
  }
  void resumed() { if (waiting && context.getPackageManager().canRequestPackageInstalls()) install(); }

  private void download(File to) throws Exception {
    MessageDigest md = MessageDigest.getInstance("SHA-256");
    HttpURLConnection c = connect(url);
    long size = c.getContentLengthLong(), got = 0, told = 0;
    try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(to)) {
      byte[] buf = new byte[65536]; int n;
      while ((n = in.read(buf)) > 0) {
        out.write(buf, 0, n); md.update(buf, 0, n); got += n;
        if (got > 300L << 20) throw new IOException("the downloaded update is damaged");
        long now = System.currentTimeMillis();
        if (size > 0 && now - told > 200) { told = now; progress = (double) got / size; listener.changed(get()); }
      }
    } finally { c.disconnect(); }
    StringBuilder hex = new StringBuilder();
    for (byte b : md.digest()) hex.append(String.format("%02x", b));
    if (!hex.toString().equals(sha256)) throw new IOException("the downloaded update is damaged");
  }

  private void hand(File apk) throws Exception {
    PackageInstaller pi = context.getPackageManager().getPackageInstaller();
    PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
    p.setAppPackageName(context.getPackageName());
    p.setSize(apk.length());
    int id = pi.createSession(p);
    try (PackageInstaller.Session s = pi.openSession(id)) {
      try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("SC-Remote.apk", 0, apk.length())) {
        byte[] buf = new byte[65536]; int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        s.fsync(out);
      }
      int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);     // (Android adds its answer to it)
      s.commit(PendingIntent.getBroadcast(context, 3, new Intent(context, InstallReceiver.class), flags).getIntentSender());
    }
    apk.delete();
  }
}
