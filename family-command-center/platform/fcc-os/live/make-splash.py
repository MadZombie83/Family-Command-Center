#!/usr/bin/env python3
"""Derive the FCC OS splash artwork from the Assets master.

Writes live/boot/grub-splash.png (native 16:9 for GRUB),
live/boot/isolinux-splash.png (640x480 composite for ISOLINUX vesamenu),
live/plymouth/fcc/splash.png (the image plymouth keeps on screen while the OS
boots) and live/plymouth/signature.json (an 8x8 colour grid the boot harness
uses to recognise the splash in QEMU screenshots without an image library).
The committed files are what remaster.mjs maps into the ISO / the image build
installs, so the build itself needs no image tooling; run this after the master
changes. Requires Pillow. Usage: make-splash.py [MASTER.png]
"""
import hashlib
import json
import pathlib
import sys

from PIL import Image, ImageDraw, ImageFilter

here = pathlib.Path(__file__).resolve().parent
master = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else here.parents[2] / 'Assets' / 'Family Command Center OS Splash.png'
out = here / 'boot'
out.mkdir(parents=True, exist_ok=True)

src = Image.open(master).convert('RGB')
# GRUB draws its menu at the top; dim that band so the box sits on the artwork
# instead of cutting across the badge's halo.
top = Image.new('L', src.size, 0)
top_draw = ImageDraw.Draw(top)
top_band = round(src.height * 0.26)
for row in range(top_band):
    top_draw.line([(0, row), (src.width, row)], fill=int(150 * (1 - row / top_band)))
Image.composite(Image.new('RGB', src.size, (6, 7, 16)), src, top).save(out / 'grub-splash.png', optimize=True)

W, H = 640, 480
scale = max(W / src.width, H / src.height)
background = src.resize((round(src.width * scale), round(src.height * scale)), Image.LANCZOS)
background = background.crop(((background.width - W) // 2, (background.height - H) // 2,
                              (background.width - W) // 2 + W, (background.height - H) // 2 + H))
background = Image.eval(background.filter(ImageFilter.GaussianBlur(10)), lambda value: int(value * 0.32))

# The vesamenu entries sit in the quiet band above this panel.
width, height = 471, 265
panel = src.resize((width, height), Image.LANCZOS)
left, top = (W - width) // 2, 140
sharp = background.copy()
sharp.paste(panel, (left, top))
mask = Image.new('L', (W, H), 0)
mask.paste(255, (left + 6, top + 6, left + width - 6, top + height - 6))
composite = Image.composite(sharp, background, mask.filter(ImageFilter.GaussianBlur(12)))

# Keep the boot hint legible where vesamenu draws it.
shade = Image.new('L', (W, H), 0)
draw = ImageDraw.Draw(shade)
for row in range(380, H):
    draw.line([(0, row), (W, row)], fill=int(215 * min(1, (row - 380) / (H - 380))))
composite = Image.composite(Image.new('RGB', (W, H), (6, 7, 16)), composite, shade)
composite.save(out / 'isolinux-splash.png', optimize=True)

# Plymouth scales the artwork to fit, so the theme owns the master unchanged.
theme = here / 'plymouth' / 'fcc'
theme.mkdir(parents=True, exist_ok=True)
src.save(theme / 'splash.png', optimize=True)

# An 8x8 grid of block averages is enough for the boot harness to tell the
# artwork from a GRUB menu, a text console, a black screen or the kiosk UI.
resampling = getattr(Image, 'Resampling', Image)
grid = []
for row in range(8):
    cells = []
    for column in range(8):
        box = (column * src.width // 8, row * src.height // 8,
               (column + 1) * src.width // 8, (row + 1) * src.height // 8)
        cells.append(list(src.crop(box).resize((1, 1), resampling.BOX).getpixel((0, 0))))
    grid.append(cells)
signature = {'version': 1, 'width': src.width, 'height': src.height, 'grid': grid}
(here / 'plymouth' / 'signature.json').write_text(
    json.dumps(signature, sort_keys=True, separators=(',', ':')) + '\n')

for name in ('boot/grub-splash.png', 'boot/isolinux-splash.png', 'plymouth/fcc/splash.png'):
    digest = hashlib.sha256((here / name).read_bytes()).hexdigest()
    print(f'{name} {digest}')
