package io.github.ngskn1.scremote;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/** SC-Remote for Android: the pages in assets/web (the desktop app's session page with touch controls), in a WebView,
 *  and what they need from the phone. Only pages from inside the app are ever shown. */
public final class MainActivity extends Activity {
  private static final String TAG = "SC-Remote";
  private static final String ORIGIN = "https://appassets.androidplatform.net";      // (set aside by Android for this)
  private static final int PICK = 1, STORAGE = 2, NOTIFY = 3;

  private final Handler ui = new Handler(Looper.getMainLooper());
  private final ExecutorService fileWork = Executors.newSingleThreadExecutor(), otherWork = Executors.newCachedThreadPool();
  private WebView web;
  private SharedPreferences prefs;
  private JSONObject config = new JSONObject();
  private Files files;
  private Updater updater;
  private String version = "", session = null;              // session: the PC to connect to (only ever in memory)
  private String insets = null;
  private boolean inSession, connected, askedFiles;
  private ValueCallback<Uri[]> picking;
  private WifiManager.WifiLock wifi;
  private ClipboardManager clipboard;
  private boolean clipWatch;
  private long clipSeen;
  private String clipMine;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(null);
    prefs = getSharedPreferences("sc", MODE_PRIVATE);
    try (InputStream in = getAssets().open("web/config.json")) { config = new JSONObject(new String(all(in), StandardCharsets.UTF_8)); } catch (Exception e) { Log.e(TAG, "config", e); }
    try { version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (PackageManager.NameNotFoundException ignored) { }
    files = new Files(this);
    updater = new Updater(getApplicationContext(), prefs, config, version, s -> event("update", s));
    clipboard = getSystemService(ClipboardManager.class);
    clipboard.addPrimaryClipChangedListener(clipChanged);
    SessionService.onDisconnect = () -> event("disconnect", JSONObject.NULL);

    FrameLayout root = new FrameLayout(this);
    setContentView(root);
    if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
    if (Build.VERSION.SDK_INT >= 28) {
      WindowManager.LayoutParams lp = getWindow().getAttributes();
      lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30 ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
      getWindow().setAttributes(lp);
    }
    root.setOnApplyWindowInsetsListener((v, in) -> { noteInsets(in); return consumed(in); });
    openWeb(root);
    bars();
  }

  private void openWeb(FrameLayout root) {
    WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
    web = new WebView(this);
    web.setBackgroundColor(0xff111318);
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    root.addView(web, new FrameLayout.LayoutParams(-1, -1));
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(true);                          // (the files picked with Android's picker)
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    s.setSupportMultipleWindows(false);
    s.setSupportZoom(false);
    s.setTextZoom(100);
    web.addJavascriptInterface(new Bridge(), "SCNative");
    web.setWebViewClient(new Client());
    web.setWebChromeClient(new Chrome());
    web.loadUrl(ORIGIN + "/home.html");
  }

  /* ---------------- pages ---------------- */
  private final class Client extends WebViewClient {
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !r.getUrl().toString().startsWith(ORIGIN + "/"); }

    @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
      Uri u = r.getUrl();
      if (!u.toString().startsWith(ORIGIN + "/")) return null;             // (the connection server)
      String path = u.getPath() == null ? "" : u.getPath();
      try {
        if (path.equals("/__fs/read")) {
          byte[] b = files.read(Integer.parseInt(u.getQueryParameter("h")), Long.parseLong(u.getQueryParameter("off")), Integer.parseInt(u.getQueryParameter("len")));
          return answer(200, "OK", "application/octet-stream", new ByteArrayInputStream(b));
        }
        String name = path.substring(1);
        if (name.isEmpty() || name.contains("..") || name.contains("/")) return answer(404, "Not Found", "text/plain", new ByteArrayInputStream(new byte[0]));
        String type = name.endsWith(".html") ? "text/html" : name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : "application/json";
        return answer(200, "OK", type, getAssets().open("web/" + name));
      } catch (Exception e) {
        return answer(404, "Not Found", "text/plain", new ByteArrayInputStream(new byte[0]));
      }
    }

    @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
      inSession = url.startsWith(ORIGIN + "/session.html");
      files.closeAll();
      if (!inSession) { clipWatch = false; setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED); keyboard(false); }
      bars();
    }

    // the page's process was closed by Android (no memory left) or crashed: start over instead of closing the app
    @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
      Log.w(TAG, "the page's process is gone");
      FrameLayout root = (FrameLayout) v.getParent();
      connection(false, "", "");
      root.removeView(v); v.destroy();
      openWeb(root);
      return true;
    }
  }
  private static WebResourceResponse answer(int code, String reason, String type, InputStream in) {
    return new WebResourceResponse(type, type.startsWith("text/") || type.endsWith("json") ? "utf-8" : null, code, reason, Collections.singletonMap("Cache-Control", "no-store"), in);
  }

  private final class Chrome extends WebChromeClient {
    @Override public boolean onConsoleMessage(ConsoleMessage m) { Log.d(TAG, "page: " + m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")"); return true; }

    @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
      if (picking != null) picking.onReceiveValue(null);
      picking = done;
      Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
      try { startActivityForResult(i, PICK); } catch (Exception e) { picking = null; done.onReceiveValue(null); }
      return true;
    }
  }

  @Override protected void onActivityResult(int code, int result, Intent data) {
    if (code != PICK || picking == null) return;
    Uri[] out = null;
    if (result == RESULT_OK && data != null) {
      ClipData c = data.getClipData();
      if (c != null) { out = new Uri[c.getItemCount()]; for (int i = 0; i < out.length; i++) out[i] = c.getItemAt(i).getUri(); }
      else if (data.getData() != null) out = new Uri[] {data.getData()};
    }
    picking.onReceiveValue(out);
    picking = null;
  }

  /* ---------------- what the pages can ask for ---------------- */
  private final class Bridge {
    @JavascriptInterface public void post(int id, String method, String args) {
      ExecutorService on = method.startsWith("fs") ? fileWork : otherWork;
      on.execute(() -> {
        try { reply(id, true, handle(method, new JSONArray(args))); }
        catch (Exception e) { String m = e.getMessage(); reply(id, false, m == null ? e.toString() : m); }
      });
    }
  }

  private Object handle(String method, JSONArray a) throws Exception {
    switch (method) {
      case "info": return new JSONObject().put("version", version).put("device", device()).put("locale", Locale.getDefault().toLanguageTag()).put("feedbackUrl", config.optString("feedbackUrl"));
      case "storeGet": return new JSONObject(prefs.getString("settings", "{}"));
      case "storeSet": prefs.edit().putString("settings", a.getString(0)).commit(); return null;
      case "encrypt": return Vault.encrypt(a.getString(0));
      case "decrypt": return Vault.decrypt(a.getString(0));
      case "setSession": session = a.getString(0); return null;
      case "getSession": return session == null ? null : new JSONObject(session);
      case "log": Log.i(TAG, a.getString(0)); return null;
      case "openUrl": { String u = a.getString(0); if (u.startsWith("https://")) ui.post(() -> view(Uri.parse(u), null)); return null; }

      case "insets": ui.post(() -> { if (insets != null) js("window.__sc&&__sc.event('insets'," + insets + ")"); }); return null;
      case "keyboard": { boolean on = a.getBoolean(0); ui.post(() -> keyboard(on)); return null; }
      case "haptic": ui.post(() -> web.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)); return null;
      case "rotate": ui.post(() -> setRequestedOrientation(getResources().getConfiguration().orientation == Configuration.ORIENTATION_PORTRAIT
          ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT)); return null;
      case "session": { boolean on = a.getBoolean(0); String title = a.optString(1), end = a.optString(2); ui.post(() -> connection(on, title, end)); return null; }

      case "clipWatch": { boolean on = a.getBoolean(0); ui.post(() -> { clipWatch = on; clipSeen = clipTime(); }); return null; }
      case "clipSet": { String t = a.getString(0); ui.post(() -> { clipMine = t; clipboard.setPrimaryClip(ClipData.newPlainText("SC-Remote", t)); clipSeen = clipTime(); Log.i(TAG, "clipboard: " + t.length() + " characters from the PC"); }); return null; }

      case "updateGet": updater.glance(); return updater.get();
      case "updateCheck": return updater.check();
      case "updateInstall": ui.post(updater::install); return null;
      case "updateDismiss": return updater.dismiss();

      case "fsPlaces": return files.places();
      case "fsDownloads": legacyStorage(); return files.downloads();
      case "fsIsDir": return new java.io.File(a.getString(0)).isDirectory();
      case "fsList": return files.list(a.isNull(0) ? null : a.getString(0));
      case "fsOpenRead": return files.openRead(a.getString(0));
      case "fsOpenWrite": return files.openWrite(a.getString(0), a.getString(1));
      case "fsOpenWriteRel": return files.openWriteRel(a.getString(0), a.getString(1));
      case "fsWrite": files.write(a.getInt(0), a.getString(1)); return null;
      case "fsClose": files.close(a.getInt(0), a.isNull(1) ? null : a.getString(1)); return null;
      case "fsMkdirRel": files.mkdirRel(a.getString(0), a.getString(1)); return null;
      case "fsUnique": return files.unique(a.getString(0), new JSONArray(a.getString(1)));
      case "fsWalk": return files.walk(new JSONArray(a.getString(0)));
      case "fsOpen": show(a.getString(0)); return null;
      case "askFileAccess": ui.post(this::askFileAccess); return null;
      default: throw new IOException("unknown request: " + method);
    }
  }

  private void reply(int id, boolean ok, Object value) { js("window.__sc&&__sc.reply(" + id + "," + ok + "," + json(value) + ")"); }
  private void event(String name, Object value) { js("window.__sc&&__sc.event(" + JSONObject.quote(name) + "," + json(value) + ")"); }
  private static String json(Object v) { return v == null ? "null" : v instanceof String ? JSONObject.quote((String) v) : v.toString(); }
  private void js(String code) { ui.post(() -> { if (web != null) web.evaluateJavascript(code, null); }); }

  private String device() {
    String n = Settings.Global.getString(getContentResolver(), Settings.Global.DEVICE_NAME);
    return n != null && !n.trim().isEmpty() ? n.trim() : Build.MODEL;
  }

  /* ---------------- screen, keyboard ---------------- */
  // connected: the whole screen, without the status and navigation bars (a swipe from the edge shows them for a moment)
  private void bars() {
    if (Build.VERSION.SDK_INT >= 30) {
      WindowInsetsController c = getWindow().getInsetsController();
      if (c == null) return;
      c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
      if (inSession) c.hide(WindowInsets.Type.systemBars()); else c.show(WindowInsets.Type.systemBars());
    } else {
      int f = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
      if (inSession) f |= View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
      getWindow().getDecorView().setSystemUiVisibility(f);
    }
  }

  // the pages lay themselves out around the bars, the camera and the keyboard (in CSS pixels)
  private void noteInsets(WindowInsets in) {
    float d = getResources().getDisplayMetrics().density;
    int l, t, r, b, ime;
    if (Build.VERSION.SDK_INT >= 30) {
      Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
      l = i.left; t = i.top; r = i.right; b = i.bottom;
      ime = in.isVisible(WindowInsets.Type.ime()) ? in.getInsets(WindowInsets.Type.ime()).bottom : 0;
    } else {
      l = in.getSystemWindowInsetLeft(); t = in.getSystemWindowInsetTop(); r = in.getSystemWindowInsetRight(); b = in.getSystemWindowInsetBottom();
      ime = b > 120 * d ? b : 0;
      if (ime > 0) b = 0;
    }
    insets = String.format(Locale.US, "{\"left\":%.1f,\"top\":%.1f,\"right\":%.1f,\"bottom\":%.1f,\"ime\":%.1f}", l / d, t / d, r / d, b / d, ime / d);
    js("window.__sc&&__sc.event('insets'," + insets + ")");
  }
  @SuppressWarnings("deprecation") private static WindowInsets consumed(WindowInsets in) { return Build.VERSION.SDK_INT >= 30 ? WindowInsets.CONSUMED : in.consumeSystemWindowInsets(); }

  private void keyboard(boolean on) {
    InputMethodManager m = getSystemService(InputMethodManager.class);
    if (!on) { m.hideSoftInputFromWindow(web.getWindowToken(), 0); return; }
    web.requestFocus();
    ui.postDelayed(() -> m.showSoftInput(web, 0), 60);     // (once the page's text box has the focus)
  }

  /* ---------------- connected to a PC ---------------- */
  private void connection(boolean on, String title, String end) {
    if (on == connected) return;
    connected = on;
    if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    try {
      if (on) SessionService.start(this, title, end); else stopService(new Intent(this, SessionService.class));
    } catch (Exception e) { Log.w(TAG, "service: " + e); }
    // Wi-Fi without its power saving, which delays every packet by up to a tenth of a second
    if (wifi == null) {
      WifiManager w = getApplicationContext().getSystemService(WifiManager.class);
      if (w != null) { wifi = w.createWifiLock(Build.VERSION.SDK_INT >= 29 ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF, "scremote"); wifi.setReferenceCounted(false); }
    }
    try { if (wifi != null) { if (on) wifi.acquire(); else if (wifi.isHeld()) wifi.release(); } } catch (Exception e) { Log.w(TAG, "wifi: " + e); }
    if (on && Build.VERSION.SDK_INT >= 33 && !prefs.getBoolean("askedNotify", false) && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
      prefs.edit().putBoolean("askedNotify", true).apply();
      requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, NOTIFY);
    }
  }

  /* ---------------- clipboard ---------------- */
  // Android lets an app see the clipboard only while it's in front: a copy made in another app is noticed on coming back
  private final ClipboardManager.OnPrimaryClipChangedListener clipChanged = this::lookAtClipboard;
  private long clipTime() { ClipDescription d = clipboard.getPrimaryClipDescription(); return d == null ? 0 : d.getTimestamp(); }
  private void lookAtClipboard() {
    if (!clipWatch || !hasWindowFocus()) return;
    ClipDescription d = clipboard.getPrimaryClipDescription();
    if (d == null || d.getTimestamp() == clipSeen) return;
    clipSeen = d.getTimestamp();
    if (!d.hasMimeType(ClipDescription.MIMETYPE_TEXT_PLAIN) && !d.hasMimeType(ClipDescription.MIMETYPE_TEXT_HTML)) return;
    ClipData c = clipboard.getPrimaryClip();
    CharSequence t = c == null || c.getItemCount() == 0 ? null : c.getItemAt(0).getText();
    if (t == null || t.length() == 0 || t.length() > 1000000 || t.toString().equals(clipMine)) return;
    clipMine = null;
    Log.i(TAG, "clipboard: " + t.length() + " characters to the PC");
    event("clip", t.toString());
  }
  @Override public void onWindowFocusChanged(boolean has) { super.onWindowFocusChanged(has); if (has) { bars(); lookAtClipboard(); } }

  /* ---------------- files ---------------- */
  private void legacyStorage() {                            // Android 8–10: writing to Download needs a permission
    if (Build.VERSION.SDK_INT < 30 && !Files.allFiles(this)) ui.post(this::askFileAccess);
  }
  private void askFileAccess() {
    askedFiles = true;
    if (Build.VERSION.SDK_INT < 30) { requestPermissions(new String[] {Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE}, STORAGE); return; }
    try { startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName()))); }
    catch (Exception e) { startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)); }
  }
  @Override public void onRequestPermissionsResult(int code, String[] p, int[] r) { if (code == STORAGE) { askedFiles = false; event("fileAccess", Files.allFiles(this)); } }

  // open a downloaded file with whatever app shows its kind (through the media library's address for it)
  private void show(String path) {
    String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT), known = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
    MediaScannerConnection.scanFile(this, new String[] {path}, null, (p, uri) -> ui.post(() -> { if (uri != null) view(uri, known == null ? "*/*" : known); }));
  }
  private void view(Uri uri, String type) {
    Intent i = new Intent(Intent.ACTION_VIEW).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    if (type == null) i.setData(uri); else i.setDataAndType(uri, type);
    try { startActivity(Intent.createChooser(i, null)); } catch (Exception e) { Log.w(TAG, "view: " + e); }
  }

  /* ---------------- the activity ---------------- */
  @Override protected void onResume() {
    super.onResume();
    if (askedFiles && Build.VERSION.SDK_INT >= 30) { askedFiles = false; event("fileAccess", Files.allFiles(this)); }
    updater.resumed();
  }
  @SuppressWarnings("deprecation") @Override public void onBackPressed() {
    web.evaluateJavascript("!!(window.__sc&&__sc.back())", r -> {
      if ("true".equals(r)) return;
      if (inSession) web.loadUrl(ORIGIN + "/home.html"); else finish();
    });
  }
  @Override protected void onDestroy() {
    connection(false, "", "");
    SessionService.onDisconnect = null;
    clipboard.removePrimaryClipChangedListener(clipChanged);
    files.closeAll();
    WebView w = web; web = null;
    if (w != null) { ((FrameLayout) w.getParent()).removeView(w); w.destroy(); }
    fileWork.shutdown(); otherWork.shutdown();
    super.onDestroy();
  }

  private static byte[] all(InputStream in) throws IOException {
    java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
    byte[] b = new byte[8192]; int n;
    while ((n = in.read(b)) > 0) out.write(b, 0, n);
    return out.toByteArray();
  }
}
