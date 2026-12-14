import base64
import hashlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]

def module(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / file)
    obj = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj

AUDIT = module('fcc_license_audit', 'audit-fcc-os-licenses.py')
GO = module('fcc_go_licenses', 'collect-fcc-os-go-licenses.py')

class LicenseAuditTests(unittest.TestCase):
    def test_empty_control_header_does_not_corrupt_binary_version(self):
        record = AUDIT.fields('Package: example\nVersion: 1.2-3\nConffiles:\n /etc/example abc\nDescription: example\n description continues\n')
        self.assertEqual(record['Version'], '1.2-3')
        self.assertEqual(record['Conffiles'], '\n/etc/example abc')
        self.assertEqual(AUDIT.source_id(record), ('example', '1.2-3'))

    def test_binary_rebuild_uses_explicit_source_version(self):
        record = AUDIT.fields('Package: libexample\nVersion: 1.2-3+b1\nSource: example (1.2-3)\n')
        self.assertEqual(AUDIT.source_id(record), ('example', '1.2-3'))

    def test_module_source_sum_must_match_before_notices_are_copied(self):
        name, version = 'example.org/example', 'v1.2.3'
        filename = name + '@' + version + '/LICENSE'
        contents = b'Fixture copyright and license\n'
        line = hashlib.sha256(contents).hexdigest() + '  ' + filename + '\n'
        checksum = 'h1:' + base64.b64encode(hashlib.sha256(line.encode()).digest()).decode()
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp)
            key = hashlib.sha256((name + '@' + version).encode()).hexdigest()[:24]
            target = output / key
            target.mkdir()
            with zipfile.ZipFile(target / 'source.zip', 'w') as archive:
                archive.writestr(filename, contents)
            rejected = GO.collect((name, version, 'h1:wrong'), output)
            self.assertEqual(rejected['status'], 'FAILED')
            self.assertFalse((target / 'notices').exists())
            accepted = GO.collect((name, version, checksum), output)
            self.assertEqual(accepted['status'], 'verified')
            self.assertEqual((target / 'notices/LICENSE').read_bytes(), contents)

if __name__ == '__main__':
    unittest.main()
