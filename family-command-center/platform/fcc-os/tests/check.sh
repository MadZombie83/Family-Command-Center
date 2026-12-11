#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../../.." && pwd)
cd "$root"
node --check platform/fcc-os/tests/boot-harness.mjs
node --test platform/fcc-os/tests/*.test.mjs
python3 -m unittest discover -s platform/fcc-os/tests -p '*_test.py'
bash -n platform/fcc-os/live/build-live.sh platform/fcc-os/live/build-guest.sh
sh -n platform/fcc-os/bin/browser-session.sh
