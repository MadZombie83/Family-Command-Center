#!/usr/bin/env node
import {cp,mkdir,copyFile,writeFile,symlink,chmod} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(process.argv[2]??'');
if(!process.argv[2]||root==='/')throw new Error('Pass the staged image directory, never /.');
const here=path.dirname(fileURLToPath(import.meta.url));
await copyFile(path.join(here,'build-guest.sh'),path.join(root,'usr/lib/fcc-os/build-guest.sh'));
await chmod(path.join(root,'usr/lib/fcc-os/build-guest.sh'),0o755);
await copyFile(path.join(here,'packages.list'),path.join(root,'usr/lib/fcc-os/packages.list'));
// The builder installs this theme and regenerates the initramfs from it.
await cp(path.join(here,'plymouth'),path.join(root,'usr/lib/fcc-os/plymouth'),{recursive:true});
await mkdir(path.join(root,'etc/systemd/network'),{recursive:true});
await writeFile(path.join(root,'etc/systemd/network/20-fcc-builder.network'),'[Match]\nName=en* eth*\n[Network]\nDHCP=yes\n');
await writeFile(path.join(root,'etc/systemd/system/fcc-os-build.service'),'[Unit]\nDescription=Build FCC OS inside an isolated VM\nAfter=network.target\nConditionKernelCommandLine=fcc.build=1\n[Service]\nType=oneshot\nExecStart=/usr/lib/fcc-os/build-guest.sh\nStandardOutput=journal+console\nStandardError=journal+console\nTimeoutStartSec=2400\n[Install]\nWantedBy=multi-user.target\n');
await symlink('../fcc-os-build.service',path.join(root,'etc/systemd/system/multi-user.target.wants/fcc-os-build.service'));
await symlink('/usr/lib/systemd/system/systemd-networkd.service',path.join(root,'etc/systemd/system/multi-user.target.wants/systemd-networkd.service'));
