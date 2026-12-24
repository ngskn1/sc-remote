package io.github.ngskn1.scremote;

import android.content.Context;
import android.media.MediaScannerConnection;
import android.os.Build;
import android.os.Environment;
import android.util.Base64;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The phone's files for the pages: the same operations, and the same answers, as remote/fsops.js on a computer. */
final class Files {
  private static final class Open {
    final RandomAccessFile f; final File path; final boolean writing;
    Open(RandomAccessFile f, File path, boolean writing) { this.f = f; this.path = path; this.writing = writing; }
  }

  private final Context context;
  private final ConcurrentHashMap<Integer, Open> open = new ConcurrentHashMap<>();
  private final AtomicInteger next = new AtomicInteger(1);

  Files(Context context) { this.context = context; }

  static File home() { return Environment.getExternalStorageDirectory(); }
  static boolean allFiles(Context c) {
    if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
    return c.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) == android.content.pm.PackageManager.PERMISSION_GRANTED;
  }

  JSONObject places() throws JSONException {
    return new JSONObject().put("home", home().getPath())
        .put("downloads", dir(Environment.DIRECTORY_DOWNLOADS)).put("documents", dir(Environment.DIRECTORY_DOCUMENTS))
        .put("pictures", dir(Environment.DIRECTORY_PICTURES)).put("camera", new File(dir(Environment.DIRECTORY_DCIM), "Camera").getPath());
  }
  private static String dir(String kind) { return Environment.getExternalStoragePublicDirectory(kind).getPath(); }

  // Download/SC-Remote: an app may always write there, without any permission (Android 11+)
  String downloads() throws IOException {
    File d = new File(dir(Environment.DIRECTORY_DOWNLOADS), "SC-Remote");
    if (!d.isDirectory() && !d.mkdirs()) throw new IOException("could not create " + d);
    return d.getPath();
  }

  JSONObject list(String path) throws Exception {
    File d = path == null || path.isEmpty() ? home() : new File(path).getCanonicalFile();
    File[] all = d.listFiles();
    if (all == null) throw new IOException(d.exists() ? "EACCES: access denied" : "no such folder");
    JSONArray entries = new JSONArray();
    for (File f : all) {
      if (f.getName().startsWith(".")) continue;
      entries.put(new JSONObject().put("name", f.getName()).put("dir", f.isDirectory()).put("size", f.length()).put("mtime", f.lastModified()));
    }
    boolean top = d.equals(home()) || d.getParentFile() == null;
    return new JSONObject().put("path", d.getPath()).put("parent", top ? JSONObject.NULL : d.getParent()).put("sep", "/")
        .put("home", home().getPath()).put("needAccess", !allFiles(context)).put("entries", entries);
  }

  // rel uses '/' and must stay inside base (no "..", no absolute paths): it can come from the other computer
  private static File join(String base, String rel) throws IOException {
    File f = new File(base);
    int n = 0;
    for (String part : rel.split("[\\\\/]+")) {
      if (part.isEmpty() || part.equals(".")) continue;
      if (part.equals("..")) throw new IOException("bad path");
      f = new File(f, clean(part)); n++;
    }
    if (n == 0) throw new IOException("bad path");
    return f;
  }
  private static String clean(String name) { return name.replaceAll("[:*?\"<>|\\\\/\\x00-\\x1f]", "_"); }
  private static String numbered(String name, int i) {
    if (i < 2) return name;
    int dot = name.lastIndexOf('.');
    return dot > 0 ? name.substring(0, dot) + " (" + i + ")" + name.substring(dot) : name + " (" + i + ")";
  }

  private JSONObject keep(RandomAccessFile f, File path, boolean writing) throws JSONException {
    int h = next.getAndIncrement();
    open.put(h, new Open(f, path, writing));
    return new JSONObject().put("handle", h).put("path", path.getPath());
  }

  JSONObject openRead(String path) throws Exception {
    File f = new File(path);
    if (f.isDirectory()) throw new IOException("That is a folder");
    RandomAccessFile r = new RandomAccessFile(f, "r");
    return keep(r, f, false).put("size", r.length()).put("name", f.getName());
  }

  byte[] read(int h, long off, int len) throws IOException {
    Open o = open.get(h);
    if (o == null) throw new IOException("closed");
    byte[] buf = new byte[Math.max(0, Math.min(len, 1024 * 1024))];
    int got = 0;
    synchronized (o) {
      o.f.seek(off);
      while (got < buf.length) { int n = o.f.read(buf, got, buf.length - got); if (n < 0) break; got += n; }
    }
    return got == buf.length ? buf : java.util.Arrays.copyOf(buf, got);
  }

  // a new file (never an existing one) in dir. A file that this app can't see (left from an earlier installation)
  // still takes its name: createNewFile says so.
  JSONObject openWrite(String dir, String name) throws Exception {
    String wanted = clean(new File(name).getName());
    if (wanted.isEmpty() || wanted.equals(".") || wanted.equals("..")) wanted = "file";
    IOException last = null;
    for (int i = 1; i < 1000; i++) {
      File f = new File(dir, numbered(wanted, i));
      try { if (f.exists() || !f.createNewFile()) continue; } catch (IOException e) { last = e; if (i > 20) break; continue; }
      return keep(new RandomAccessFile(f, "rw"), f, true);
    }
    throw last != null ? last : new IOException("no free name");
  }

  JSONObject openWriteRel(String base, String rel) throws Exception {
    File f = join(base, rel);
    File parent = f.getParentFile();
    if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("could not create " + parent);
    RandomAccessFile w = new RandomAccessFile(f, "rw");
    w.setLength(0);
    return keep(w, f, true);
  }

  void write(int h, String b64) throws IOException {
    Open o = open.get(h);
    if (o == null) throw new IOException("closed");
    synchronized (o) { o.f.write(Base64.decode(b64, Base64.DEFAULT)); }
  }

  void close(int h, String remove) throws IOException {
    Open o = open.remove(h);
    if (o != null) {
      o.f.close();
      if (o.writing && remove == null) MediaScannerConnection.scanFile(context, new String[] {o.path.getPath()}, null, null);     // (photos show in the gallery)
    }
    if (remove != null) new File(remove).delete();
  }

  void closeAll() { for (Integer h : open.keySet()) try { Open o = open.remove(h); if (o != null) o.f.close(); } catch (IOException ignored) { } }

  void mkdirRel(String base, String rel) throws IOException {
    File d = join(base, rel);
    if (!d.isDirectory() && !d.mkdirs()) throw new IOException("could not create " + d);
  }

  JSONArray unique(String base, JSONArray names) throws JSONException {
    Set<String> used = new HashSet<>();
    JSONArray out = new JSONArray();
    for (int k = 0; k < names.length(); k++) {
      String wanted = clean(names.getString(k)), name = wanted;
      for (int i = 1; i < 1000; i++) { name = numbered(wanted, i); if (!used.contains(name) && free(new File(base, name))) break; }
      used.add(name); out.put(name);
    }
    return out;
  }
  private static boolean free(File f) {
    if (f.exists()) return false;
    try { if (!f.createNewFile()) return false; f.delete(); return true; } catch (IOException e) { return false; }
  }

  JSONObject walk(JSONArray paths) throws Exception {
    JSONArray items = new JSONArray(), roots = new JSONArray();
    long[] total = {0};
    for (int i = 0; i < paths.length(); i++) { File f = new File(paths.getString(i)); roots.put(f.getName()); add(f, f.getName(), items, total); }
    return new JSONObject().put("items", items).put("total", total[0]).put("roots", roots);
  }
  private void add(File f, String rel, JSONArray items, long[] total) throws Exception {
    if (items.length() >= 50000) throw new IOException("too many files");
    if (f.isDirectory()) {
      items.put(new JSONObject().put("path", f.getPath()).put("rel", rel).put("dir", true).put("size", 0));
      File[] in = f.listFiles();
      if (in != null) for (File x : in) add(x, rel + "/" + x.getName(), items, total);
    } else {
      if (!f.canRead()) throw new IOException("EACCES: access denied");
      items.put(new JSONObject().put("path", f.getPath()).put("rel", rel).put("dir", false).put("size", f.length()));
      total[0] += f.length();
    }
  }
}
