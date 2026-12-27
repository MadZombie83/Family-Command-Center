#!/bin/sh
# Shared launcher for the AppImage, Debian and Flatpak builds.
#
# The normal path starts a small Node supervisor, which owns the Fastify server
# and exposes loopback-only Start/Stop/Restart controls. The tray and the web
# Settings page use that control endpoint. No terminal or config file is needed
# for normal setup: the browser side has a guided Server setup page.
set -eu
umask 077

APP_DIR="${FCC_APP_DIR:?FCC_APP_DIR is not set}"
NODE_BIN="${FCC_NODE_BIN:?FCC_NODE_BIN is not set}"
DATA="${FCC_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/family-command-center}"
PORT="${FCC_PORT:-8123}"
CONTROL_PORT="${FCC_CONTROL_PORT:-8124}"
OPEN_BROWSER=1
TRAY=1
ACTION=run
OPEN_PATH=""
ARG_DOMAIN=""
ARG_EMAIL=""
ARG_HTTPS_PORT=""
ARG_HTTP_PORT=""

fail() {
  printf 'Family Command Center: %s\n' "$*" >&2
  exit 1
}

version() {
  sed -n 's/^  "version": "\([^"]*\)",$/\1/p' "$APP_DIR/package.json" 2>/dev/null | head -n 1
}

usage() {
  cat <<EOF
Family Command Center $(version)

Normal use: double-click the app or use its Start-menu entries. The tray icon
has Open, Start server, Stop server, Restart server and Server & Caddy settings.

Usage: family-command-center [options]

  --settings        Open the Server setup page (HTTPS, Caddy, provider values)
  --tray            Start the server manager and tray without opening a browser
  --no-tray         Start without a tray icon
  --no-browser      Start the server without opening a browser
  --start           Start the server manager
  --stop            Stop the server (the tray remains available)
  --restart         Restart the server
  --status          Print the server manager status
  --quit            Stop the server and close the tray manager
  --port N          Internal server port (default 8123, or FCC_PORT)
  --data-dir DIR    Where the database, settings and backups live
  --domain NAME     Legacy/advanced: enable public HTTPS for a domain
  --email ADDR      Legacy/advanced: optional Let's Encrypt account email
  --https-port N    Legacy/advanced: local Caddy HTTPS port (default 8443)
  --http-port N     Legacy/advanced: local Caddy HTTP/ACME port (default 8080)
  --version         Print the version
  -h, --help        Show this help
EOF
}

health() {
  "$NODE_BIN" -e '
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); process.exit(1); }, 700);
    fetch(process.argv[1], { signal: controller.signal })
      .then((response) => { clearTimeout(timer); process.exit(response.ok ? 0 : 1); })
      .catch(() => process.exit(1));
  ' "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1
}

token_file() { printf '%s/control.token' "$DATA"; }

control() {
  ACTION_NAME="$1"
  TOKEN="$(cat "$(token_file)" 2>/dev/null || true)"
  [ -n "$TOKEN" ] || return 1
  METHOD=POST
  [ "$ACTION_NAME" = status ] && METHOD=GET
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 35 -H "x-fcc-control-token: $TOKEN" -X "$METHOD" \
      "http://127.0.0.1:$CONTROL_PORT/$ACTION_NAME" 2>/dev/null
    return $?
  fi
  "$NODE_BIN" -e '
    const [port, action, token, method] = process.argv.slice(1);
    fetch(`http://127.0.0.1:${port}/${action}`, {
      method,
      headers: { "x-fcc-control-token": token },
    }).then(async (response) => {
      process.stdout.write(await response.text());
      process.exit(response.ok ? 0 : 1);
    }).catch((error) => { console.error(error.message); process.exit(1); });
  ' "$CONTROL_PORT" "$ACTION_NAME" "$TOKEN" "$METHOD"
}

control_available() {
  TOKEN="$(cat "$(token_file)" 2>/dev/null || true)"
  [ -n "$TOKEN" ] || return 1
  "$NODE_BIN" -e '
    const [port, token] = process.argv.slice(1);
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); process.exit(1); }, 900);
    fetch(`http://127.0.0.1:${port}/status`, { headers: { "x-fcc-control-token": token }, signal: controller.signal })
      .then((response) => { clearTimeout(timer); process.exit(response.ok ? 0 : 1); })
      .catch(() => process.exit(1));
  ' "$CONTROL_PORT" "$TOKEN" >/dev/null 2>&1
}

open_url() {
  [ "$OPEN_BROWSER" = 1 ] || return 0
  if [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
    printf 'Open %s on this computer or another device in the house.\n' "$OPEN_URL"
    return 0
  fi
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$OPEN_URL" >/dev/null 2>&1 || true
  elif command -v gio >/dev/null 2>&1; then
    gio open "$OPEN_URL" >/dev/null 2>&1 || true
  fi
}

start_supervisor() {
  if control_available; then
    if health; then return 0; fi
    control start >/dev/null 2>&1 || true
    I=0
    while [ "$I" -lt 120 ]; do
      health && return 0
      sleep 0.25
      I=$((I + 1))
    done
    return 1
  fi
  if health; then
    # Old AppImage/.deb launches wrote server.pid and ran the server directly.
    # When upgrading in place, stop that unmanaged process once so the tray can
    # take ownership instead of leaving Start/Stop permanently unavailable.
    PID_FILE="$DATA/server.pid"
    if [ -f "$PID_FILE" ]; then
      OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
      if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
        kill "$OLD_PID" 2>/dev/null || true
        I=0
        while [ "$I" -lt 40 ] && kill -0 "$OLD_PID" 2>/dev/null; do sleep 0.25; I=$((I + 1)); done
      fi
      rm -f "$PID_FILE"
    fi
    if health; then
      printf 'Family Command Center is already running on http://localhost:%s\n' "$PORT"
      return 0
    fi
  fi
  [ -f "$APP_DIR/dist/server/supervisor.js" ] || return 2
  mkdir -p "$DATA/logs"
  LOG="$DATA/logs/server.log"
  if [ -f "$LOG" ] && [ "$(wc -c <"$LOG" 2>/dev/null || printf 0)" -gt 5242880 ]; then
    : >"$LOG"
  fi
  if command -v setsid >/dev/null 2>&1; then
    nohup setsid env NODE_ENV=production FCC_ROOT="$APP_DIR" FCC_DATA_DIR="$DATA" \
      FCC_PORT="$PORT" FCC_CONTROL_PORT="$CONTROL_PORT" \
      "$NODE_BIN" "$APP_DIR/dist/server/supervisor.js" >>"$LOG" 2>&1 &
  else
    nohup env NODE_ENV=production FCC_ROOT="$APP_DIR" FCC_DATA_DIR="$DATA" \
      FCC_PORT="$PORT" FCC_CONTROL_PORT="$CONTROL_PORT" \
      "$NODE_BIN" "$APP_DIR/dist/server/supervisor.js" >>"$LOG" 2>&1 &
  fi
  I=0
  while [ "$I" -lt 120 ]; do
    if health; then return 0; fi
    sleep 0.25
    I=$((I + 1))
  done
  printf 'Family Command Center did not start. See %s\n' "$LOG" >&2
  return 1
}

start_tray() {
  [ "$TRAY" = 1 ] || return 0
  rm -f "$DATA/tray.quit"
  [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || return 0
  [ -f "$APP_DIR/fcc-tray.py" ] || return 0
  command -v python3 >/dev/null 2>&1 || return 0
  if ! python3 -c 'import gi; gi.require_version("Gtk", "3.0"); from gi.repository import Gtk' >/dev/null 2>&1; then
    return 0
  fi
  nohup python3 "$APP_DIR/fcc-tray.py" \
    --data-dir "$DATA" --control-port "$CONTROL_PORT" --url "$BASE_URL" \
    --icon "$APP_DIR/family-command-center.png" >>"$DATA/logs/tray.log" 2>&1 &
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port)
      [ $# -ge 2 ] || fail '--port needs a number'
      PORT="$2"; shift 2 ;;
    --port=*) PORT="${1#*=}"; shift ;;
    --data-dir)
      [ $# -ge 2 ] || fail '--data-dir needs a path'
      DATA="$2"; shift 2 ;;
    --data-dir=*) DATA="${1#*=}"; shift ;;
    --domain)
      [ $# -ge 2 ] || fail '--domain needs a hostname'
      ARG_DOMAIN="$2"; shift 2 ;;
    --domain=*) ARG_DOMAIN="${1#*=}"; shift ;;
    --email)
      [ $# -ge 2 ] || fail '--email needs an address'
      ARG_EMAIL="$2"; shift 2 ;;
    --email=*) ARG_EMAIL="${1#*=}"; shift ;;
    --https-port)
      [ $# -ge 2 ] || fail '--https-port needs a number'
      ARG_HTTPS_PORT="$2"; shift 2 ;;
    --https-port=*) ARG_HTTPS_PORT="${1#*=}"; shift ;;
    --http-port)
      [ $# -ge 2 ] || fail '--http-port needs a number'
      ARG_HTTP_PORT="$2"; shift 2 ;;
    --http-port=*) ARG_HTTP_PORT="${1#*=}"; shift ;;
    --no-browser) OPEN_BROWSER=0; shift ;;
    --no-tray) TRAY=0; shift ;;
    --tray) ACTION=tray; OPEN_BROWSER=0; shift ;;
    --settings) ACTION=settings; OPEN_PATH='/settings/network'; shift ;;
    --start) ACTION=start; OPEN_BROWSER=0; shift ;;
    --stop) ACTION=stop; OPEN_BROWSER=0; shift ;;
    --restart) ACTION=restart; OPEN_BROWSER=0; shift ;;
    --status) ACTION=status; OPEN_BROWSER=0; shift ;;
    --quit) ACTION=quit; OPEN_BROWSER=0; shift ;;
    --version) ACTION=version; shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail "unknown option: $1 (try --help)" ;;
  esac
done

case "$PORT" in ''|*[!0-9]*) fail "invalid port: $PORT" ;; esac

if [ -n "$ARG_DOMAIN" ]; then
  case "$ARG_DOMAIN" in
    *[!a-zA-Z0-9.-]*|.*|*.) fail "invalid HTTPS domain: $ARG_DOMAIN" ;;
  esac
  if [ -n "$ARG_EMAIL" ]; then
    case "$ARG_EMAIL" in
      ?*@?*) ;;
      *) fail "invalid HTTPS email: $ARG_EMAIL" ;;
    esac
    case "$ARG_EMAIL" in
      *[!a-zA-Z0-9._%+@-]*) fail "invalid HTTPS email: $ARG_EMAIL" ;;
    esac
  fi
  mkdir -p "$DATA"
  {
    printf 'FCC_HTTPS_DOMAIN=%s\n' "$(printf '%s' "$ARG_DOMAIN" | tr '[:upper:]' '[:lower:]')"
    [ -z "$ARG_EMAIL" ] || printf 'FCC_HTTPS_EMAIL=%s\n' "$ARG_EMAIL"
    printf 'FCC_HTTPS_PORT=%s\n' "${ARG_HTTPS_PORT:-8443}"
    printf 'FCC_HTTP_PORT=%s\n' "${ARG_HTTP_PORT:-8080}"
    printf 'FCC_TRUST_PROXY=1\n'
    printf 'FCC_PUBLIC_URL=https://%s\n' "$(printf '%s' "$ARG_DOMAIN" | tr '[:upper:]' '[:lower:]')"
    printf 'FCC_ALLOWED_ORIGINS=https://%s,https://%s:%s\n' "$(printf '%s' "$ARG_DOMAIN" | tr '[:upper:]' '[:lower:]')" "$(printf '%s' "$ARG_DOMAIN" | tr '[:upper:]' '[:lower:]')" "${ARG_HTTPS_PORT:-8443}"
  } >"$DATA/https.env"
fi

# Optional public HTTPS settings written by the GUI or an installer. Keeping
# this file next to the database means upgrades never lose the domain.
if [ -f "$DATA/https.env" ]; then
  set -a
  . "$DATA/https.env"
  set +a
fi
BASE_URL="http://localhost:$PORT"

OPEN_URL="${BASE_URL}${OPEN_PATH}"

case "$ACTION" in
  version)
    version
    exit 0 ;;
  status)
    if control_available; then
      control status
      printf '\n'
      exit 0
    fi
    if health; then
      printf '{"state":"running","health":true,"url":"%s","managed":false}\n' "$OPEN_URL"
      exit 0
    fi
    printf '{"state":"stopped","health":false,"managed":false}\n'
    exit 1 ;;
  stop)
    if control_available; then
      control stop || fail 'the server manager could not stop the server'
      printf 'Family Command Center stopped. The tray remains available.\n'
      exit 0
    fi
    PID_FILE="$DATA/server.pid"
    if [ -f "$PID_FILE" ]; then
      PID="$(cat "$PID_FILE" 2>/dev/null || true)"
      if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
        kill "$PID" 2>/dev/null || true
        rm -f "$PID_FILE"
        printf 'Family Command Center stopped.\n'
        exit 0
      fi
    fi
    fail 'the server manager is not running' ;;
  restart)
    if ! control_available; then
      if ! health; then start_supervisor || fail 'the server manager could not start'; fi
      if ! control_available; then fail 'the server manager is not available'; fi
    fi
    control restart || fail 'the server manager could not restart the server'
    printf 'Restarting Family Command Center…\n'
    exit 0 ;;
  quit)
    if control_available; then control shutdown || true; fi
    : >"$DATA/tray.quit" 2>/dev/null || true
    printf 'Family Command Center stopped.\n'
    exit 0 ;;
esac

[ -x "$NODE_BIN" ] || fail "the bundled Node runtime is missing: $NODE_BIN"
[ -f "$APP_DIR/dist/server/index.js" ] || fail "the server build is missing: $APP_DIR/dist/server/index.js"

if [ "$ACTION" = settings ]; then
  OPEN_BROWSER=1
  TRAY=1
fi

# Flatpak keeps the sandbox alive by keeping the supervisor in the foreground.
if [ "${FCC_FLATPAK:-0}" = 1 ]; then
  mkdir -p "$DATA/logs"
  if [ -f "$DATA/https.env" ]; then set -a; . "$DATA/https.env"; set +a; fi
  ( sleep 1; while ! health; do sleep 0.5; done; if [ "$OPEN_BROWSER" = 1 ]; then open_url; fi ) &
  if [ -f "$APP_DIR/dist/server/supervisor.js" ]; then
    exec env NODE_ENV=production FCC_ROOT="$APP_DIR" FCC_DATA_DIR="$DATA" \
      FCC_PORT="$PORT" FCC_CONTROL_PORT="$CONTROL_PORT" \
      "$NODE_BIN" "$APP_DIR/dist/server/supervisor.js"
  fi
fi

mkdir -p "$DATA/logs"
start_supervisor
status_code=$?
if [ "$status_code" = 2 ]; then
  # Very old package without supervisor.js: preserve the old foreground path.
  printf 'Family Command Center %s\n' "$(version)"
  printf '  URL:  %s\n' "$OPEN_URL"
  printf '  Data: %s\n' "$DATA"
  printf '  Log:  %s\n' "$DATA/logs/server.log"
  printf '%s\n' "$$" >"$DATA/server.pid"
  if [ "$OPEN_BROWSER" = 1 ]; then
    ( I=0; while [ "$I" -lt 40 ]; do health && open_url && exit 0; sleep 0.5; I=$((I + 1)); done ) &
  fi
  exec env NODE_ENV=production FCC_ROOT="$APP_DIR" FCC_PORT="$PORT" FCC_DATA_DIR="$DATA" \
    "$NODE_BIN" "$APP_DIR/dist/server/index.js" >>"$DATA/logs/server.log" 2>&1
fi
[ "$status_code" = 0 ] || fail 'the server did not become ready; see the log below'

start_tray
printf 'Family Command Center is running at %s\n' "$OPEN_URL"
printf '  Data: %s\n' "$DATA"
printf '  Tray: use the icon to start, stop or restart the server.\n'
if [ "$ACTION" = status ]; then control status; printf '\n'; fi
open_url
exit 0
