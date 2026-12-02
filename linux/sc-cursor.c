// sc-cursor: hides the mouse pointer of an X11 desktop while someone controls this PC with SC-Remote / ScreenShare,
// and says which shape it has, so the controlling computer shows its own pointer (which moves at once) in that
// shape, instead of the one in the video, which trails behind.
//
// The screen capture draws into every frame the pointer it gets from XFixes, and neither hiding the pointer
// (XFixesHideCursor) nor renaming cursors changes that (Chromium-based programs make unnamed cursors). So the windows
// under the pointer get a blank pointer (XDefineCursor, and XIDefineCursor for the mouse itself: GTK 3 programs such
// as terminals set theirs that way, and it wins over the window's), again whenever the pointer changes or moves to
// another window; and they get theirs back afterwards (their program sets its pointer again on the next change).
//
// stdin, one per line:  hide | show | quit        (end of input: show, then exit)
// stdout:               ready
//                       shape <kind>              default text pointer wait progress crosshair move not-allowed help
//                                                 ew-resize ns-resize nwse-resize nesw-resize grab grabbing copy
//
// Build: cc -O2 -o sc-cursor sc-cursor.c -lX11 -lXfixes -lXcursor -lXi
#include <X11/Xlib.h>
#include <X11/Xcursor/Xcursor.h>
#include <X11/extensions/Xfixes.h>
#include <X11/extensions/XInput2.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static Display *dpy;
static Window root;
static Cursor blank;
static int hidden = 0;
static int pointer_dev = -1;            // the mouse (the "client pointer"), for XIDefineCursor; -1: no XInput 2

/* ---- the windows given a blank pointer (to give theirs back) ---- */
static Window *touched; static size_t n_touched, cap_touched;
static void remember(Window w) {
  for (size_t i = 0; i < n_touched; i++) if (touched[i] == w) return;
  if (n_touched == cap_touched) { cap_touched = cap_touched ? cap_touched * 2 : 64; touched = realloc(touched, cap_touched * sizeof *touched); }
  touched[n_touched++] = w;
}
static int ignore_errors(Display *d, XErrorEvent *e) { (void)d; (void)e; return 0; }   // (windows that closed meanwhile)

// every window from the top down to the one under the pointer: a blank pointer
static void blank_under_pointer(void) {
  Window w = root, r, child; int rx, ry, wx, wy; unsigned mask;
  for (int depth = 0; depth < 32; depth++) {
    if (!XQueryPointer(dpy, w, &r, &child, &rx, &ry, &wx, &wy, &mask) || !child) break;
    XDefineCursor(dpy, child, blank);
    if (pointer_dev >= 0) XIDefineCursor(dpy, pointer_dev, child, blank);
    remember(child);
    w = child;
  }
  XFlush(dpy);
}
static void give_back(void) {
  for (size_t i = 0; i < n_touched; i++) {
    XUndefineCursor(dpy, touched[i]);
    if (pointer_dev >= 0) XIUndefineCursor(dpy, pointer_dev, touched[i]);
  }
  n_touched = 0;
  XSync(dpy, False);
}

/* ---- which shape: by name, or (unnamed cursors) by comparing with the theme's pictures ---- */
static const struct { const char *kind; const char *names[8]; } KINDS[] = {
  { "text",        { "xterm", "text", "ibeam", "vertical-text" } },
  { "pointer",     { "hand2", "pointer", "hand1", "pointing_hand", "hand" } },
  { "wait",        { "watch", "wait" } },
  { "progress",    { "left_ptr_watch", "progress", "half-busy" } },
  { "crosshair",   { "crosshair", "cross", "tcross", "cell", "plus" } },
  { "move",        { "fleur", "move", "all-scroll", "size_all" } },
  { "not-allowed", { "not-allowed", "crossed_circle", "forbidden", "no-drop", "circle" } },
  { "help",        { "question_arrow", "help", "whats_this", "left_ptr_help" } },
  { "ew-resize",   { "sb_h_double_arrow", "ew-resize", "col-resize", "h_double_arrow", "size_hor", "left_side", "right_side", "e-resize" } },
  { "ns-resize",   { "sb_v_double_arrow", "ns-resize", "row-resize", "v_double_arrow", "size_ver", "top_side", "bottom_side", "n-resize" } },
  { "nwse-resize", { "bottom_right_corner", "nwse-resize", "fd_double_arrow", "size_fdiag", "top_left_corner", "se-resize", "nw-resize" } },
  { "nesw-resize", { "bottom_left_corner", "nesw-resize", "bd_double_arrow", "size_bdiag", "top_right_corner", "sw-resize", "ne-resize" } },
  { "grab",        { "grab", "openhand", "hand1" } },
  { "grabbing",    { "grabbing", "closedhand", "dnd-none" } },
  { "copy",        { "copy", "dnd-copy" } },
  { "default",     { "left_ptr", "default", "arrow", "top_left_arrow" } },
};
#define N_KINDS (sizeof KINDS / sizeof *KINDS)
static XcursorImage *theme[N_KINDS][8];

static void load_theme(void) {
  int size = XcursorGetDefaultSize(dpy);
  const char *name = XcursorGetTheme(dpy);
  for (size_t k = 0; k < N_KINDS; k++)
    for (int i = 0; i < 8 && KINDS[k].names[i]; i++) theme[k][i] = XcursorLibraryLoadImage(KINDS[k].names[i], name, size);
}
// how far a picture is from the pointer showing now (alpha masks compared where both fit)
static double distance(XcursorImage *t, XFixesCursorImage *im) {
  if (!t) return 1e18;
  long dx = (long)im->xhot - (long)t->xhot, dy = (long)im->yhot - (long)t->yhot;
  double sum = 0; long n = 0;
  for (unsigned y = 0; y < im->height; y++) for (unsigned x = 0; x < im->width; x++) {
    long tx = (long)x - dx, ty = (long)y - dy;
    unsigned a = (im->pixels[y * im->width + x] >> 24) & 0xff, b = 0;
    if (tx >= 0 && ty >= 0 && tx < (long)t->width && ty < (long)t->height) b = (t->pixels[ty * t->width + tx] >> 24) & 0xff;
    sum += (double)((int)a - (int)b) * ((int)a - (int)b); n++;
  }
  for (unsigned y = 0; y < t->height; y++) for (unsigned x = 0; x < t->width; x++) {      // theme pixels outside the image
    long ix = (long)x + dx, iy = (long)y + dy;
    if (ix >= 0 && iy >= 0 && ix < (long)im->width && iy < (long)im->height) continue;
    unsigned b = (t->pixels[y * t->width + x] >> 24) & 0xff; sum += (double)b * b; n++;
  }
  return n ? sum / n : 1e18;
}
static int is_blank(XFixesCursorImage *im) {
  for (unsigned i = 0; i < im->width * im->height; i++) if ((im->pixels[i] >> 24) & 0xff) return 0;
  return 1;
}
static const char *kind_of(XFixesCursorImage *im) {
  if (im->name && *im->name)
    for (size_t k = 0; k < N_KINDS; k++) for (int i = 0; i < 8 && KINDS[k].names[i]; i++)
      if (!strcmp(im->name, KINDS[k].names[i])) return KINDS[k].kind;
  size_t best = N_KINDS - 1; double bd = 1e18;
  for (size_t k = 0; k < N_KINDS; k++) for (int i = 0; i < 8 && KINDS[k].names[i]; i++) {
    double d = distance(theme[k][i], im);
    if (d < bd) { bd = d; best = k; }
  }
  return KINDS[best].kind;
}

static char last_kind[32] = "";
static void on_cursor_change(void) {
  XFixesCursorImage *im = XFixesGetCursorImage(dpy);
  if (!im) return;
  if (!is_blank(im)) {
    const char *k = kind_of(im);
    if (strcmp(k, last_kind)) { snprintf(last_kind, sizeof last_kind, "%s", k); printf("shape %s\n", k); fflush(stdout); }
    if (hidden) blank_under_pointer();
  }
  XFree(im);
}

int main(void) {
  dpy = XOpenDisplay(NULL);
  if (!dpy) { fprintf(stderr, "no X display\n"); return 2; }
  int ev, er;
  if (!XFixesQueryExtension(dpy, &ev, &er)) { fprintf(stderr, "no XFixes\n"); return 2; }
  XSetErrorHandler(ignore_errors);
  root = DefaultRootWindow(dpy);
  int xi_op, xi_ev, xi_err, major = 2, minor = 0;
  if (XQueryExtension(dpy, "XInputExtension", &xi_op, &xi_ev, &xi_err) && XIQueryVersion(dpy, &major, &minor) == Success) {
    // the master pointer ("Virtual core pointer"; programs set their device pointer for it)
    int n = 0; XIDeviceInfo *devs = XIQueryDevice(dpy, XIAllMasterDevices, &n);
    for (int i = 0; i < n; i++) if (devs[i].use == XIMasterPointer) { pointer_dev = devs[i].deviceid; break; }
    if (devs) XIFreeDeviceInfo(devs);
  }
  char zero = 0;
  Pixmap p = XCreateBitmapFromData(dpy, root, &zero, 1, 1);
  XColor black = { 0 };
  blank = XCreatePixmapCursor(dpy, p, p, &black, &black, 0, 0);
  XFreePixmap(dpy, p);
  load_theme();
  XFixesSelectCursorInput(dpy, root, XFixesDisplayCursorNotifyMask);
  XFlush(dpy);
  printf("ready\n"); fflush(stdout);
  on_cursor_change();

  char line[64]; size_t len = 0;
  Window last_under = 0;
  for (;;) {
    struct pollfd fds[2] = { { 0, POLLIN, 0 }, { ConnectionNumber(dpy), POLLIN, 0 } };
    if (poll(fds, 2, hidden ? 30 : 1000) < 0) break;
    if (fds[0].revents & (POLLIN | POLLHUP | POLLERR)) {
      char c; ssize_t r = read(0, &c, 1);
      if (r <= 0) break;                                 // SC-Remote went away: the pointer comes back
      if (c != '\n') { if (len < sizeof line - 1) line[len++] = c; }
      else {
        line[len] = 0; len = 0;
        if (!strcmp(line, "hide")) { hidden = 1; blank_under_pointer(); }
        else if (!strcmp(line, "show")) { hidden = 0; give_back(); }
        else if (!strcmp(line, "quit")) break;
      }
    }
    while (XPending(dpy)) {
      XEvent e; XNextEvent(dpy, &e);
      if (e.type == ev + XFixesCursorNotify) on_cursor_change();
    }
    // the pointer moved into another window (that one may show its own pointer for a moment): blank it too
    if (hidden) {
      Window r, child, w = root, deepest = 0; int rx, ry, wx, wy; unsigned mask;
      for (int depth = 0; depth < 32 && XQueryPointer(dpy, w, &r, &child, &rx, &ry, &wx, &wy, &mask) && child; depth++) deepest = w = child;
      if (deepest != last_under) { last_under = deepest; blank_under_pointer(); }
    }
  }
  if (n_touched) give_back();
  XCloseDisplay(dpy);
  return 0;
}
