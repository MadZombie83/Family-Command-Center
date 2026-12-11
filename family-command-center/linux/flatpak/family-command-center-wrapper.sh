#!/bin/sh
set -eu
export FCC_APP_DIR=/app/share/family-command-center
export FCC_NODE_BIN=/app/bin/node
export FCC_FLATPAK=1
export FCC_STOP_CMD="flatpak kill org.familycommandcenter.FamilyCommandCenter"
exec /app/libexec/family-command-center/launcher.sh "$@"
