"""The committed signature must describe the committed plymouth artwork.

make-splash.py derives both files in one run. If the theme image is replaced
without regenerating the signature, every boot validation would fail against
the real splash; this test catches that drift. It needs Pillow, the same
build-time dependency make-splash.py documents.
"""
import json
import pathlib
import unittest

try:
    from PIL import Image, ImageStat
except ImportError:  # pragma: no cover - environment without build tooling
    Image = None

LIVE = pathlib.Path(__file__).resolve().parents[1] / 'live'


class SplashSignatureTest(unittest.TestCase):
    def setUp(self):
        if Image is None:
            self.skipTest('Pillow is required to derive the splash; install python3-pil to check the signature')

    def test_signature_matches_the_plymouth_artwork(self):
        signature = json.loads((LIVE / 'plymouth' / 'signature.json').read_text())
        image = Image.open(LIVE / 'plymouth' / 'fcc' / 'splash.png').convert('RGB')
        self.assertEqual((image.width, image.height), (signature['width'], signature['height']))
        self.assertEqual(signature['version'], 1)
        self.assertEqual(len(signature['grid']), 8)
        for row in range(8):
            for column in range(8):
                box = (column * image.width // 8, row * image.height // 8,
                       (column + 1) * image.width // 8, (row + 1) * image.height // 8)
                mean = ImageStat.Stat(image.crop(box)).mean
                for actual, expected in zip(mean, signature['grid'][row][column]):
                    self.assertLessEqual(abs(actual - expected), 1.0,
                                         f'the signature is stale at row {row} column {column}: '
                                         f'{actual:.1f} vs {expected}; run live/make-splash.py')


if __name__ == '__main__':
    unittest.main()
