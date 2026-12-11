#!/bin/bash
# Test-overlay only. Never included by prepare.mjs in a distributed image.
set -u
grep -qw 'fcc.test=1' /proc/cmdline || exit 1
echo FCC_OS_VM_PROBE_BEGIN
cat /run/fcc-os/status.json
findmnt -T /var/lib/fcc -o TARGET,FSTYPE,OPTIONS
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 2 http://127.0.0.1:8123/api/health; then break; fi
  sleep 5
done
curl -fsS --max-time 5 http://127.0.0.1:8123/api/bootstrap || true
curl -fsS --max-time 5 http://127.0.0.1:8125/api/status || true
if [ -f /run/fcc-os/server-ready ]; then
  runuser -u fcc-server -- python3 - <<'PY'
import sqlite3
db = sqlite3.connect('/var/lib/fcc/family-command-center.db', timeout=30)
print('FCC_OS_VM_SQLITE_CHECK', db.execute('PRAGMA quick_check').fetchone()[0])
db.execute('CREATE TABLE IF NOT EXISTS fcc_os_vm_probe (id INTEGER PRIMARY KEY, value TEXT)')
print('FCC_OS_VM_PRIOR_BOOT_MARKERS', db.execute('SELECT COUNT(*) FROM fcc_os_vm_probe').fetchone()[0])
db.execute("INSERT INTO fcc_os_vm_probe(value) VALUES ('isolated-vm-test')")
db.commit()
db.close()
PY
fi
sleep 20
systemctl --no-pager --full status fcc-os-storage fcc-os-server fcc-os-shell fcc-os-kiosk || true
journalctl --no-pager -b -u fcc-os-kiosk -u fcc-os-shell -n 50
pgrep -a chromium || true
pgrep -a wvkbd || true
echo FCC_OS_VM_PROBE_END
