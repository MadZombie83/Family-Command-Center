#!/usr/bin/env bash
# Builds (if needed), checks, and installs the Samsung Tizen package.
#
#   bash scripts/install-tizen.sh                       # build if missing, then install
#   bash scripts/install-tizen.sh --server http://192.168.1.20:8123
#   bash scripts/install-tizen.sh --build-only          # just produce the .wgt
#   bash scripts/install-tizen.sh --device 192.168.1.30:26101
#
# A retail TV only accepts a package signed with a Samsung author certificate
# whose distributor certificate names that TV's DUID. Sign it in Tizen Studio's
# Certificate Manager first; this script refuses to send an unsigned package to
# a retail set. See docs/TV.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WGT="$ROOT/tizen/build/family-command-center.wgt"
BUILD_ONLY=0
REBUILD=0
FORCE=0
DEVICE=""
SERVER_ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --build-only) BUILD_ONLY=1 ;;
    --rebuild) REBUILD=1 ;;
    --force) FORCE=1 ;;
    --device)
      [[ $# -ge 2 ]] || { echo "--device needs a target name or address" >&2; exit 1; }
      DEVICE="$2"; shift ;;
    --server)
      [[ $# -ge 2 ]] || { echo "--server needs an address" >&2; exit 1; }
      SERVER_ARGS=(--server "$2"); shift ;;
    -h|--help)
      sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *)
      echo "Unknown option: $1 (try --help)" >&2; exit 1 ;;
  esac
  shift
done

if (( REBUILD )) || [[ ! -f "$WGT" ]]; then
  command -v npm >/dev/null || { echo "npm is required to build the TV package." >&2; exit 1; }
  echo "==> Building the Tizen package"
  ( cd "$ROOT" && npm run tizen:build -- "${SERVER_ARGS[@]}" )
fi

[[ -f "$WGT" ]] || { echo "Missing $WGT" >&2; exit 1; }

if ! unzip -l "$WGT" 2>/dev/null | grep -q 'author-signature.xml'; then
  echo "==> This package is not signed."
  echo "    A retail Samsung TV will reject it. Sign it once in Tizen Studio:"
  echo "      cp -r tizen/build/fcc-tizen /tmp/fcc-widget"
  echo "      tizen package -t wgt -s <certificate-profile> -- /tmp/fcc-widget"
  echo "    then run this script again with the signed .wgt copied to:"
  echo "      $WGT"
  echo "    See docs/TV.md for the Samsung certificate and developer-mode steps."
  if (( !FORCE )); then exit 2; fi
  echo "==> Continuing anyway because --force was given"
fi

if (( BUILD_ONLY )); then
  echo "==> Signed package ready: $WGT"
  exit 0
fi

TIZEN="${TIZEN:-$(command -v tizen || true)}"
if [[ -z "$TIZEN" && -x "$HOME/tizen-studio/tools/ide/bin/tizen" ]]; then
  TIZEN="$HOME/tizen-studio/tools/ide/bin/tizen"
fi
if [[ -z "$TIZEN" ]]; then
  echo "==> The Tizen CLI was not found."
  echo "    Install Tizen Studio with the TV extensions, then either add its tools"
  echo "    to PATH or run: TIZEN=~/tizen-studio/tools/ide/bin/tizen bash scripts/install-tizen.sh"
  echo "    Package to install: $WGT"
  exit 1
fi

SDB="${SDB:-$(command -v sdb || true)}"
if [[ -z "$SDB" && -x "$HOME/tizen-studio/tools/sdb" ]]; then
  SDB="$HOME/tizen-studio/tools/sdb"
fi
if [[ -n "$SDB" && -z "$DEVICE" ]]; then
  DEVICES="$("$SDB" devices 2>/dev/null | awk 'NR > 1 && $2 == "device" { print $1 }')"
  if [[ -z "$DEVICES" ]]; then
    echo "==> No television is connected."
    echo "    Enable Developer mode on the TV, then:"
    echo "      $SDB connect <tv-ip>:26101"
    echo "      $SDB devices"
    exit 1
  fi
  DEVICE="$(head -n 1 <<<"$DEVICES")"
  echo "==> Using the connected television: $DEVICE"
fi

echo "==> Installing $WGT"
if [[ -n "$DEVICE" ]]; then
  "$TIZEN" install -n "$WGT" -t "$DEVICE"
else
  "$TIZEN" install -n "$WGT"
fi

echo
echo "Installed. Open the app from the TV's Apps screen (Developer mode lists it last)."
