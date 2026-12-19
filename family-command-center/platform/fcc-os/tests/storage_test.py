import importlib.util
import os
import pathlib
import unittest
import tempfile
import sqlite3

spec = importlib.util.spec_from_file_location('storage_check', pathlib.Path(__file__).parent.parent / 'bin/storage-check.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class BootStorageTests(unittest.TestCase):
    def test_live_defaults_fail_closed_and_role_overrides_are_explicit(self):
        self.assertEqual(module.boot_options('boot=live'), ('persistent', 'standalone'))
        self.assertEqual(module.boot_options('boot=live fcc.mode=temporary fcc.role=display'), ('temporary', 'display'))
        self.assertEqual(module.boot_options('', {'role': 'server'}), ('installed', 'server'))
        with self.assertRaises(ValueError): module.boot_options('fcc.mode=unknown')
        with self.assertRaises(ValueError): module.boot_options('fcc.role=anything')

    def test_missing_readonly_unsafe_or_full_persistence_cannot_start_a_household(self):
        mount = {'target': '/var/lib/fcc', 'fstype': 'ext4', 'options': 'rw,relatime'}
        self.assertIsNone(module.check_mount(mount, 'persistent', 1024**3))
        for invalid in [dict(mount, target='/'), dict(mount, fstype='exfat'), dict(mount, fstype='overlay'), dict(mount, options='ro,relatime')]:
            self.assertIsNotNone(module.check_mount(invalid, 'persistent', 1024**3))
        self.assertIsNotNone(module.check_mount(mount, 'persistent', 1024))

    def test_a_missing_persistence_volume_points_at_temporary_live_mode(self):
        missing = module.check_mount({'target': '/', 'fstype': 'overlay', 'options': 'rw'}, 'persistent', 1024**3)
        # These three phrases are what the boot harness reads back off the
        # startup screen; rewording the guard without updating that control
        # would only fail the slow QEMU check, so assert them here too.
        self.assertIn('No fcc-persistence volume was found', missing)
        self.assertIn('has not started', missing)
        self.assertIn('Temporary live mode', missing)
        self.assertNotIn('Temporary live mode', module.check_mount({'target': '/var/lib/fcc', 'fstype': 'ext4', 'options': 'ro'}, 'persistent', 1024**3))
        self.assertNotIn('Temporary live mode', module.check_mount({'target': '/var/lib/fcc', 'fstype': 'ext4', 'options': 'rw'}, 'persistent', 1024))

    def test_explicit_temporary_mode_can_use_volatile_root(self):
        self.assertIsNone(module.check_mount({'target': '/', 'fstype': 'overlay', 'options': 'rw'}, 'temporary', 1024**3))

    def test_data_root_and_backups_are_made_writable_by_the_server_account(self):
        with tempfile.TemporaryDirectory() as directory:
            data = pathlib.Path(directory) / 'data'
            data.mkdir(mode=0o755)
            module.ensure_data_owner(data, os.getuid(), os.getgid())
            self.assertEqual(data.stat().st_mode & 0o777, 0o700)
            backups = data / 'backups'
            self.assertEqual(backups.stat().st_mode & 0o777, 0o700)
            self.assertEqual(backups.stat().st_uid, os.getuid())
            self.assertEqual(backups.stat().st_gid, os.getgid())

    def test_ownership_repair_rejects_directory_and_database_symlinks(self):
        for name in ['backups', 'family-command-center.db', 'family-command-center.db-wal', 'family-command-center.db-shm']:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as directory:
                root = pathlib.Path(directory)
                data = root / 'data'
                data.mkdir()
                target = root / 'outside'
                if name == 'backups':
                    target.mkdir(mode=0o755)
                else:
                    target.write_text('outside data')
                    target.chmod(0o644)
                before = target.stat()
                (data / name).symlink_to(target)
                with self.assertRaises(ValueError):
                    module.ensure_data_owner(data, os.getuid(), os.getgid())
                after = target.stat()
                self.assertEqual((before.st_mode, before.st_uid, before.st_gid), (after.st_mode, after.st_uid, after.st_gid))

    def test_ownership_repair_rejects_a_linked_data_root_and_hardlinked_database(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            outside = root / 'outside'
            outside.mkdir(mode=0o755)
            alias = root / 'data'
            alias.symlink_to(outside)
            with self.assertRaises(ValueError):
                module.ensure_data_owner(alias, os.getuid(), os.getgid())
            self.assertEqual(outside.stat().st_mode & 0o777, 0o755)
            alias.unlink()
            alias.mkdir()
            source = root / 'source.db'
            source.write_text('preserve this file')
            os.link(source, alias / 'family-command-center.db')
            with self.assertRaises(ValueError):
                module.ensure_data_owner(alias, os.getuid(), os.getgid())
            self.assertEqual(source.read_text(), 'preserve this file')

    def test_database_downgrade_is_refused_and_forward_migration_gets_a_consistent_backup(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            data = root / 'data'
            data.mkdir()
            app = root / 'app'
            (app / 'dist/server').mkdir(parents=True)
            migration = app / 'dist/server/db.js'
            migration.write_text('version: 2, name: "two"')
            with sqlite3.connect(data / 'family-command-center.db') as database:
                database.execute('CREATE TABLE schema_migrations(version INTEGER)')
                database.execute('INSERT INTO schema_migrations VALUES(3)')
            with self.assertRaises(ValueError): module.database_preflight(data, app)
            migration.write_text('version: 4, name: "four"')
            module.database_preflight(data, app)
            backups = list((data / 'backups').glob('*.db'))
            self.assertEqual(len(backups), 1)
            with sqlite3.connect(backups[0]) as snapshot:
                self.assertEqual(snapshot.execute('SELECT MAX(version) FROM schema_migrations').fetchone()[0], 3)

    def test_service_namespace_preserves_rw_visibility_of_every_persistence_path(self):
        service = (pathlib.Path(__file__).parent.parent / 'systemd/fcc-os-storage.service').read_text()
        allowed = set()
        for line in service.splitlines():
            if line.startswith('ReadWritePaths='):
                allowed.update(line.split('=', 1)[1].split())
        # Otherwise ProtectSystem=strict makes a valid persistence mount look
        # read-only to the very guard which is supposed to verify it.
        self.assertEqual(allowed, set(module.PERSISTED_DIRECTORIES) | {'/run/fcc-os'})

    def test_the_guard_and_live_boot_agree_on_the_persisted_paths(self):
        conf = pathlib.Path(__file__).parent.parent / 'live/persistence.conf'
        expected = [line.strip() for line in conf.read_text().splitlines() if line.strip()]
        self.assertEqual(sorted(module.PERSISTED_DIRECTORIES), sorted(expected))

if __name__ == '__main__': unittest.main()
