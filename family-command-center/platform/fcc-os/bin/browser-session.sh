#!/bin/sh
set -eu
export XDG_CACHE_HOME="${XDG_RUNTIME_DIR:?}/cache"
mkdir -p "$XDG_CACHE_HOME"
# The live journal is memory-only, so the kiosk keeps its own log on the
# household storage volume. A screen that drops can then be read back.
LOG_DIR=/var/lib/fcc-os/log
mkdir -p "$LOG_DIR" 2>/dev/null || true
log() {
  [ -d "$LOG_DIR" ] || return 0
  printf '%s kiosk: %s\n' "$(date -Is)" "$*" >>"$LOG_DIR/kiosk.log" 2>/dev/null || true
}
rotate() {
  [ -f "$1" ] || return 0
  [ "$(stat -c %s "$1" 2>/dev/null || echo 0)" -gt 4194304 ] || return 0
  mv -f "$1" "$1.1" 2>/dev/null || true
}
rotate "$LOG_DIR/kiosk.log"
log "session start, uptime $(cut -d' ' -f1 /proc/uptime)s, software rendering (WLR_RENDERER=${WLR_RENDERER:-unset})"
# The virtual keyboard is an optional capability, not a reason to crash a kiosk.
if command -v wvkbd-mobintl >/dev/null 2>&1; then
  rotate "$LOG_DIR/wvkbd.log"
  wvkbd-mobintl >>"$LOG_DIR/wvkbd.log" 2>&1 &
  log "wvkbd started pid $!"
fi
# Wait for the startup page before the first navigation. A load that races the
# local service would leave the kiosk on a blank page until the browser
# restarts, and the page's own retry loop cannot run if it never loaded.
waited=0
until curl -fsS --max-time 2 http://127.0.0.1:8125/api/status >/dev/null 2>&1; do
  waited=$((waited + 1))
  if [ "$waited" -ge 60 ]; then
    log "startup page still not answering after 60s"
    break
  fi
  sleep 1
done
log "startup page ready after ${waited}s"

# Keep Chromium's sandbox and certificate validation. No developer hostname,
# credentials, invitation token, or arbitrary command-line flags are embedded.
attempt=0
while :; do
  attempt=$((attempt + 1))
  rotate "$LOG_DIR/chromium.log"
  rotate "$LOG_DIR/kiosk.log"
  log "chromium attempt $attempt start"
  # Software rendering: the old graphics chip on the appliance drops the
  # picture when Chromium composites on it. The page is mostly static, so the
  # CPU copes and the display stays steady.
  # The kiosk has no desktop keyring. The basic store stops Chromium from
  # waiting on a secret service while reading the cookie store for each page.
  # A browser exit is expected here and restarts the loop, so it must not
  # stop the script under set -e.
  status=0
  /usr/bin/chromium --kiosk --no-first-run --no-default-browser-check \
  --password-store=basic \
  --disable-session-crashed-bubble --enable-features=UseOzonePlatform \
  --ozone-platform=wayland --disable-gpu --disable-gpu-compositing \
  --disable-accelerated-2d-canvas \
    --user-data-dir=/var/lib/fcc-os/kiosk/chromium \
    --disk-cache-dir="$XDG_CACHE_HOME/chromium" http://127.0.0.1:8125/ \
    >>"$LOG_DIR/chromium.log" 2>&1 || status=$?
  log "chromium attempt $attempt exit code $status"
  sync
  sleep 3
done
