#!/usr/bin/env bash
# Installs or upgrades Family Command Center on this machine as a systemd user
# service.
#
#   bash scripts/install.sh              # install or upgrade in place
#   bash scripts/install.sh --build-only # build only (useful on a NAS without systemd)
#   bash scripts/install.sh --rebuild    # force a fresh dependency install and build
#   bash scripts/install.sh --domain family.example.com --email you@example.com
#   bash scripts/install.sh --no-https   # turn off public HTTPS
#   bash scripts/install.sh --data-dir /srv/fcc-data
#   FCC_PORT=9000 bash scripts/install.sh
#
# No sudo: the service runs as you, keeps its data in ./data by default and is
# stopped with `systemctl --user stop family-command-center`. Re-running the
# script is safe: an existing service's data folder and HTTPS settings are
# reused unless you explicitly replace them.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${FCC_PORT:-8123}"
BUILD_ONLY=0
REBUILD=0
DATA_DIR="${FCC_DATA_DIR:-}"
DATA_DIR_SET=0
DOMAIN="${FCC_HTTPS_DOMAIN:-}"
ACME_EMAIL="${FCC_HTTPS_EMAIL:-}"
HTTPS_PORT="${FCC_HTTPS_PORT:-8443}"
HTTP_PORT="${FCC_HTTP_PORT:-8080}"
DOMAIN_SET=0
EMAIL_SET=0
HTTPS_PORT_SET=0
HTTP_PORT_SET=0
while [ $# -gt 0 ]; do
  case "$1" in
    --build-only) BUILD_ONLY=1 ;;
    --rebuild) REBUILD=1 ;;
    --data-dir) [ $# -ge 2 ] || { echo "--data-dir needs a path" >&2; exit 1; }; DATA_DIR="$2"; DATA_DIR_SET=1; shift ;;
    --data-dir=*) DATA_DIR="${1#*=}"; DATA_DIR_SET=1 ;;
    --domain) [ $# -ge 2 ] || { echo "--domain needs a hostname" >&2; exit 1; }; DOMAIN="$2"; DOMAIN_SET=1; shift ;;
    --domain=*) DOMAIN="${1#*=}"; DOMAIN_SET=1 ;;
    --no-https) DOMAIN=""; ACME_EMAIL=""; DOMAIN_SET=2 ;;
    --email) [ $# -ge 2 ] || { echo "--email needs an address" >&2; exit 1; }; ACME_EMAIL="$2"; EMAIL_SET=1; shift ;;
    --email=*) ACME_EMAIL="${1#*=}"; EMAIL_SET=1 ;;
    --https-port) [ $# -ge 2 ] || { echo "--https-port needs a number" >&2; exit 1; }; HTTPS_PORT="$2"; HTTPS_PORT_SET=1; shift ;;
    --https-port=*) HTTPS_PORT="${1#*=}"; HTTPS_PORT_SET=1 ;;
    --http-port) [ $# -ge 2 ] || { echo "--http-port needs a number" >&2; exit 1; }; HTTP_PORT="$2"; HTTP_PORT_SET=1; shift ;;
    --http-port=*) HTTP_PORT="${1#*=}"; HTTP_PORT_SET=1 ;;
    -h|--help)
      sed -n '2,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $1 (try --help)" >&2
      exit 1
      ;;
  esac
  shift
done

fail() {
  echo "install: $*" >&2
  exit 1
}

UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT="$UNIT_DIR/family-command-center.service"
unit_line() {
  [ -f "$UNIT" ] || return 0
  sed -n "s/^$1//p" "$UNIT" 2>/dev/null | head -n 1 | sed 's/^"//; s/"$//'
}
OLD_ROOT="$(unit_line 'WorkingDirectory=')"
OLD_DATA="$(unit_line 'Environment=FCC_DATA_DIR=')"
OLD_DOMAIN="$(unit_line 'Environment=FCC_HTTPS_DOMAIN=')"
OLD_EMAIL="$(unit_line 'Environment=FCC_HTTPS_EMAIL=')"
OLD_HTTPS_PORT="$(unit_line 'Environment=FCC_HTTPS_PORT=')"
OLD_HTTP_PORT="$(unit_line 'Environment=FCC_HTTP_PORT=')"

# A server-tarball upgrade usually happens from a newly extracted folder. When
# no data path was supplied, keep using the data folder recorded by the existing
# service rather than creating an empty one beside the new code.
if (( ! DATA_DIR_SET )) && [ -z "$DATA_DIR" ]; then
  if [ -n "$OLD_DATA" ] && [ -d "$OLD_DATA" ]; then
    DATA_DIR="$OLD_DATA"
  elif [ -n "$OLD_ROOT" ] && [ -d "$OLD_ROOT/data" ]; then
    DATA_DIR="$OLD_ROOT/data"
  fi
fi
[ -n "$DATA_DIR" ] || DATA_DIR="$ROOT/data"
case "$DATA_DIR" in
  /*) ;;
  *) DATA_DIR="$ROOT/$DATA_DIR" ;;
esac

# Re-running the installer without --domain should not silently remove public
# HTTPS from an existing service. Explicit --no-https or --domain always wins.
if (( DOMAIN_SET == 0 )) && [ -n "$OLD_DOMAIN" ]; then
  DOMAIN="$OLD_DOMAIN"
fi
if [ -n "$DOMAIN" ]; then
  if (( EMAIL_SET == 0 )) && [ -n "$OLD_EMAIL" ]; then
    ACME_EMAIL="$OLD_EMAIL"
  fi
  if (( HTTPS_PORT_SET == 0 )) && [ -n "$OLD_HTTPS_PORT" ]; then
    HTTPS_PORT="$OLD_HTTPS_PORT"
  fi
  if (( HTTP_PORT_SET == 0 )) && [ -n "$OLD_HTTP_PORT" ]; then
    HTTP_PORT="$OLD_HTTP_PORT"
  fi
fi

DOMAIN="$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]' | sed 's/\.$//')"
if [ -n "$DOMAIN" ] && ! [[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
  fail "--domain must be a bare hostname such as family.example.com"
fi
if [ -n "$ACME_EMAIL" ] && [ -z "$DOMAIN" ]; then
  fail "--email is only used with --domain"
fi
for pair in "HTTPS_PORT=$HTTPS_PORT" "HTTP_PORT=$HTTP_PORT"; do
  name="${pair%%=*}"; value="${pair#*=}"
  case "$value" in ''|*[!0-9]*) fail "$name must be a number" ;; esac
  if [ "$value" -lt 1 ] || [ "$value" -gt 65535 ]; then fail "$name is out of range"; fi
done

if [ -n "$OLD_ROOT" ]; then
  echo "==> Existing installation found; keeping data in $DATA_DIR"
fi
mkdir -p "$DATA_DIR"
chmod 700 "$DATA_DIR" 2>/dev/null || true

NODE_BIN="$(command -v node || true)"
[[ -n "$NODE_BIN" ]] || fail 'Node.js 22.5 or newer is required. Install it first: https://nodejs.org'
read -r NODE_MAJOR NODE_MINOR <<<"$("$NODE_BIN" -p "process.versions.node.split('.').slice(0,2).join(' ')")"
if (( NODE_MAJOR < 22 || (NODE_MAJOR == 22 && NODE_MINOR < 5) )); then
  fail "Node.js $NODE_MAJOR.$NODE_MINOR is too old; the built-in node:sqlite module needs 22.5 or newer."
fi

cd "$ROOT"

if (( !REBUILD )) && [[ -f dist/server/index.js && -d node_modules ]]; then
  echo "==> Using the prebuilt server in dist/ (pass --rebuild to rebuild)"
else
  command -v npm >/dev/null || fail 'npm was not found next to node.'
  echo "==> Installing dependencies"
  if [[ -f package-lock.json ]]; then
    npm ci --no-audit --no-fund
  else
    npm install --no-audit --no-fund
  fi

  echo "==> Building the server and web client"
  npm run build
fi

if (( BUILD_ONLY )); then
  if [ -n "$DOMAIN" ]; then
    echo "==> Build complete. Start it with: FCC_HTTPS_DOMAIN=$DOMAIN FCC_HTTPS_EMAIL=$ACME_EMAIL FCC_HTTPS_PORT=$HTTPS_PORT FCC_HTTP_PORT=$HTTP_PORT FCC_DATA_DIR=\"$DATA_DIR\" FCC_CADDY_BIN=$ROOT/caddy/caddy node \"$ROOT/dist/server/index.js\""
  else
    echo "==> Build complete. Start it with: FCC_PORT=$PORT FCC_DATA_DIR=\"$DATA_DIR\" node \"$ROOT/dist/server/index.js\""
  fi
  exit 0
fi

# Caddy is shipped beside the server in release archives. A source checkout
# can use a system Caddy or an explicit FCC_CADDY_BIN.
CADDY_BIN=""
if [ -n "$DOMAIN" ]; then
  if [ -n "${FCC_CADDY_BIN:-}" ] && [ -x "$FCC_CADDY_BIN" ]; then
    CADDY_BIN="$FCC_CADDY_BIN"
  elif [ -x "$ROOT/caddy/caddy" ]; then
    CADDY_BIN="$ROOT/caddy/caddy"
  elif command -v caddy >/dev/null 2>&1; then
    CADDY_BIN="$(command -v caddy)"
  else
    fail 'Caddy was not found. Use the packaged release, or set FCC_CADDY_BIN to a Caddy binary.'
  fi
fi

if ! command -v systemctl >/dev/null; then
  echo "==> systemd is not available here."
  if [ -n "$DOMAIN" ]; then
    echo "    Start the app with: FCC_HTTPS_DOMAIN=$DOMAIN FCC_HTTPS_EMAIL=$ACME_EMAIL FCC_HTTPS_PORT=$HTTPS_PORT FCC_HTTP_PORT=$HTTP_PORT FCC_DATA_DIR=\"$DATA_DIR\" FCC_CADDY_BIN=$CADDY_BIN node \"$ROOT/dist/server/index.js\""
    echo "    Then forward external TCP 80 to $HTTP_PORT and TCP 443 to $HTTPS_PORT."
  else
    echo "    Start the app with: FCC_PORT=$PORT FCC_DATA_DIR=\"$DATA_DIR\" node \"$ROOT/dist/server/index.js\""
  fi
  exit 0
fi

mkdir -p "$UNIT_DIR"

echo "==> Writing $UNIT"
{
cat <<EOF
[Unit]
Description=Family Command Center
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$ROOT
ExecStart="$NODE_BIN" "$ROOT/dist/server/index.js"
Environment=NODE_ENV=production
Environment=FCC_PORT=$PORT
Environment=FCC_DATA_DIR="$DATA_DIR"
UMask=0077
Restart=on-failure
RestartSec=3

EOF
if [ -n "$DOMAIN" ]; then
cat <<EOF
Environment=FCC_TRUST_PROXY=1
Environment=FCC_HTTPS_DOMAIN=$DOMAIN
Environment=FCC_HTTPS_EMAIL=$ACME_EMAIL
Environment=FCC_HTTPS_PORT=$HTTPS_PORT
Environment=FCC_HTTP_PORT=$HTTP_PORT
Environment="FCC_CADDY_BIN=$CADDY_BIN"
Environment=FCC_PUBLIC_URL=https://$DOMAIN
Environment=FCC_ALLOWED_ORIGINS=https://$DOMAIN,https://$DOMAIN:$HTTPS_PORT
EOF
fi
cat <<EOF

[Install]
WantedBy=default.target
EOF
} >"$UNIT"

systemctl --user daemon-reload
systemctl --user enable family-command-center.service
# restart, not enable --now: an already-running old process must be replaced
# with the newly installed code.
systemctl --user restart family-command-center.service

# Keep the household server running when the desktop session logs out.
if command -v loginctl >/dev/null; then
  loginctl enable-linger "$USER" 2>/dev/null || true
fi

echo
echo "Family Command Center is installed, upgraded and running."
echo "  Status: systemctl --user status family-command-center"
echo "  Logs:   journalctl --user -u family-command-center -f"
echo "  Data:   $DATA_DIR"
if [ -n "$DOMAIN" ]; then
  echo "  Public: https://$DOMAIN"
  echo "  LAN:    https://$DOMAIN:$HTTPS_PORT"
  echo "  Local:  https://localhost:$HTTPS_PORT"
  echo "  Internal HTTP: http://localhost:$PORT (not exposed)"
  echo
  echo "Caddy will obtain the certificate on first access. Forward external TCP 80"
  echo "to this computer's port $HTTP_PORT and external TCP 443 to port $HTTPS_PORT."
  echo "If a firewall is running, allow TCP $HTTPS_PORT (and $HTTP_PORT for renewals)."
else
  echo "  Local:  http://localhost:$PORT"
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
  if [[ -n "$LAN_IP" ]]; then
    echo "  LAN:    http://$LAN_IP:$PORT"
  fi
fi
echo
echo "Open the address on a phone or laptop on the same network to run the setup wizard."
