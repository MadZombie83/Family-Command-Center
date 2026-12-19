#!/usr/bin/python3
"""Fail closed before starting FCC when live persistence is missing or unsafe."""
import json
import os
import pathlib
import pwd
import shutil
import subprocess
import tempfile
import sqlite3
import re
import datetime
import stat

MODES = {'persistent', 'temporary', 'installed', 'recovery'}
ROLES = {'standalone', 'server', 'display'}
# Must match live/persistence.conf: the paths the persistence volume mounts.
# A path missing from either list means the guard refuses a volume that
# live-boot did not mount, or accepts one it did not cover.
PERSISTED_DIRECTORIES = [
    '/var/lib/fcc',
    '/var/lib/fcc-os',
    '/etc/NetworkManager/system-connections',
    '/var/lib/NetworkManager',
    '/var/lib/bluetooth',
]

def boot_options(cmdline, defaults=None):
    args = dict(arg.split('=', 1) for arg in cmdline.split() if '=' in arg)
    mode = args.get('fcc.mode', 'installed' if 'boot=live' not in cmdline.split() else 'persistent')
    role = args.get('fcc.role', (defaults or {}).get('role', 'standalone'))
    if mode not in MODES or role not in ROLES:
        raise ValueError('Unknown FCC OS boot mode or device role.')
    return mode, role

def check_mount(mount, mode, available, target='/var/lib/fcc'):
    if mount.get('fstype') in {'exfat', 'vfat', 'ntfs', 'fuseblk', 'nfs', 'nfs4', 'cifs'}:
        return 'Use a local Linux filesystem for active household data, not exFAT or network storage.'
    if mode == 'persistent':
        # Nothing is mounted over /var/lib/fcc, so live-boot did not find the
        # labelled persistence volume. This is the refusal a plain dd'ed stick
        # hits, so it names the way forward on the startup screen instead of
        # leaving the household at a login prompt.
        if mount.get('target') != target:
            if target == '/var/lib/fcc':
                return ('No fcc-persistence volume was found, so FCC has not started and your saved household was not replaced. '
                        'Reboot and choose "Temporary live mode" at the boot menu to run without saving.')
            return 'Part of the persistence volume was not mounted here. FCC has not started; your saved settings were not replaced.'
        if mount.get('fstype') not in {'ext4', 'ext3', 'ext2'}:
            return 'The persistence volume must be a local Linux ext4 filesystem; FCC has not started.'
        if 'rw' not in mount.get('options', '').split(','):
            return 'Household storage is read-only. FCC has not started.'
    if available < 256 * 1024 * 1024:
        return 'Household storage has less than 256 MB free. Free space or restore a backup before continuing.'
    return None

def ensure_data_owner(data, uid, gid):
    """Make the mounted data root writable by the server account.

    live-boot mounts the persistence image root at /var/lib/fcc; its inode is
    owned by root, so tmpfiles cannot repair it and fcc-server cannot create
    the database. The storage check runs as root before the server starts.
    """
    # Open and validate descriptors before changing any ownership. In particular,
    # never let a symlink in household-controlled storage redirect this root task.
    descriptors = []
    try:
        data.mkdir(mode=0o700, exist_ok=True)
        root_fd = os.open(data, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        descriptors.append(root_fd)
        try:
            os.mkdir('backups', mode=0o700, dir_fd=root_fd)
        except FileExistsError:
            pass
        backup_fd = os.open('backups', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root_fd)
        descriptors.append(backup_fd)
        files = []
        for name in ['family-command-center.db', 'family-command-center.db-wal', 'family-command-center.db-shm']:
            try:
                fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=root_fd)
            except FileNotFoundError:
                continue
            descriptors.append(fd)
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise ValueError('Household database files must be regular files without extra hard links. FCC has not started.')
            files.append(fd)
        for fd in [root_fd, backup_fd]:
            os.fchown(fd, uid, gid)
            os.fchmod(fd, 0o700)
        for fd in files:
            os.fchown(fd, uid, gid)
    except OSError as error:
        raise ValueError('Unsafe or inaccessible household storage path. Symlinks are not allowed for the data root, backups or database files. FCC has not started.') from error
    finally:
        for fd in reversed(descriptors):
            os.close(fd)

def database_preflight(data, application_root):
    """Refuse downgrades and take a consistent snapshot before forward migrations."""
    database = data / 'family-command-center.db'
    if not database.exists():
        return
    migration_source = (application_root / 'dist/server/db.js').read_text()
    versions = [int(value) for value in re.findall(r'version:\s*(\d+)\s*,\s*name:', migration_source)]
    if not versions:
        raise ValueError('The application migration version could not be verified. FCC has not started.')
    with sqlite3.connect(database.as_uri() + '?mode=ro', uri=True) as source:
        current = source.execute('SELECT MAX(version) FROM schema_migrations').fetchone()[0] or 0
        if current > max(versions):
            raise ValueError('This household was saved by a newer FCC version. Boot the newer image; do not downgrade this database.')
        if current < max(versions):
            if shutil.disk_usage(data).free < database.stat().st_size * 2 + 256 * 1024 * 1024:
                raise ValueError('More free space is needed for a safe pre-update backup.')
            backups = data / 'backups'
            backups.mkdir(mode=0o700, exist_ok=True)
            stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
            target = backups / ('fcc-os-before-migration-' + stamp + '.db')
            with sqlite3.connect(target) as destination:
                source.backup(destination)
            target.chmod(0o600)
            owner = database.stat()
            os.chown(target, owner.st_uid, owner.st_gid)

def main():
    runtime = pathlib.Path('/run/fcc-os')
    runtime.mkdir(mode=0o755, exist_ok=True)
    for name in ['server-ready', 'headless']:
        (runtime / name).unlink(missing_ok=True)
    result = {'ok': False, 'mode': 'recovery', 'role': 'standalone', 'message': ''}
    try:
        defaults_path = pathlib.Path('/etc/fcc-os/defaults.json')
        defaults = json.loads(defaults_path.read_text()) if defaults_path.exists() else {}
        mode, role = boot_options(pathlib.Path('/proc/cmdline').read_text(), defaults)
        result.update(mode=mode, role=role)
        if role == 'server':
            (runtime / 'headless').touch()
        if mode == 'recovery':
            raise ValueError('Recovery mode: FCC is stopped. No disks are formatted or repaired automatically. Export/restore tools are pending hardware validation.')
        data = pathlib.Path('/var/lib/fcc')
        mounts = subprocess.run(['findmnt', '--json', '--target', str(data), '--output', 'TARGET,FSTYPE,OPTIONS'], check=True, capture_output=True, text=True)
        mount = json.loads(mounts.stdout)['filesystems'][0]
        error = check_mount(mount, mode, shutil.disk_usage(data).free)
        if error:
            raise ValueError(error)
        account = pwd.getpwnam('fcc-server')
        ensure_data_owner(data, account.pw_uid, account.pw_gid)
        if mode == 'persistent':
            for directory in PERSISTED_DIRECTORIES:
                if directory == str(data):
                    continue
                mounted = subprocess.run(['findmnt', '--json', '--target', directory, '--output', 'TARGET,FSTYPE,OPTIONS'], check=True, capture_output=True, text=True)
                details = json.loads(mounted.stdout)['filesystems'][0]
                error = check_mount(details, mode, shutil.disk_usage(directory).free, directory)
                if error:
                    raise ValueError(directory + ': ' + error)
        if role != 'display':
            database_preflight(data, pathlib.Path('/opt/fcc'))
        with tempfile.NamedTemporaryFile(dir=data, prefix='.fcc-check-', delete=True) as stream:
            stream.write(b'FCC OS storage check\n')
            stream.flush()
            os.fsync(stream.fileno())
        result.update(ok=True, message='Temporary session: local changes disappear at shutdown. Changes made to a connected remote household server will still be saved there.' if mode == 'temporary' else 'Household storage is ready.')
        if role != 'display':
            (runtime / 'server-ready').touch()
        if role == 'server':
            (runtime / 'headless').touch()
    except Exception as error:
        result['message'] = str(error)
    target = runtime / 'status.json'
    target.write_text(json.dumps(result))
    target.chmod(0o644)
    print('FCC OS:', result['message'], flush=True)

if __name__ == '__main__':
    main()
