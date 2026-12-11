#!/usr/bin/env python3
"""Cut the owner-supplied painted effect plates into separately animated parts.

The source images are single frames, so parts only exist where the artwork
actually separates them:

  * every leaf in the autumn swirl becomes its own painted leaf;
  * the two elves are split at the transparent gap between them;
  * the sleigh team is cut into six bands along the seams that cross the fewest
    painted pixels (the harness gaps), so each band can gallop on its own;
  * the spider's eight legs are assigned to wedges around the body, so each leg
    can swing from the body while the body and silk stay whole.

Run from the project root:  python3 scripts/extract-effect-parts.py
Requires Pillow. Outputs WebP parts in web/public/effects/parts and a generated
TypeScript manifest at web/src/lib/effect-parts.ts.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from collections import deque

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / 'Assets' / 'FCC_Seasonal_Animation_Transparent_Sprites'
OUT = ROOT / 'web' / 'public' / 'effects' / 'parts'
MANIFEST = ROOT / 'web' / 'src' / 'lib' / 'effect-parts.ts'
OUT.mkdir(parents=True, exist_ok=True)


def alpha_mask(image: Image.Image, threshold: int = 24) -> bytearray:
    alpha = image.getchannel('A').tobytes()
    return bytearray(1 if value > threshold else 0 for value in alpha)


def components(mask: bytearray, width: int, height: int):
    seen = bytearray(width * height)
    found = []
    for start in range(width * height):
        if not mask[start] or seen[start]:
            continue
        queue = deque([start])
        seen[start] = 1
        pixels = []
        while queue:
            index = queue.popleft()
            pixels.append(index)
            x, y = index % width, index // width
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < width and 0 <= ny < height:
                    other = ny * width + nx
                    if mask[other] and not seen[other]:
                        seen[other] = 1
                        queue.append(other)
        found.append(pixels)
    return found


def bbox_of(pixels, width: int):
    xs = [p % width for p in pixels]
    ys = [p // width for p in pixels]
    return min(xs), min(ys), max(xs) + 1, max(ys) + 1


def save_part(image: Image.Image, mask: bytearray, pixels, bbox, max_size: int, name: str):
    x0, y0, x1, y1 = bbox
    pad = 2
    x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
    x1, y1 = min(image.width, x1 + pad), min(image.height, y1 + pad)
    crop = image.crop((x0, y0, x1, y1)).copy()
    keep = bytearray(crop.width * crop.height)
    for index in pixels:
        px, py = index % image.width, index // image.width
        if x0 <= px < x1 and y0 <= py < y1:
            keep[(py - y0) * crop.width + (px - x0)] = 1
    alpha = crop.getchannel('A')
    data = alpha.tobytes()
    crop.putalpha(Image.frombytes('L', crop.size, bytes(v if keep[i] else 0 for i, v in enumerate(data))))
    crop = crop.crop(crop.getbbox())
    scale = min(1.0, max_size / crop.width, max_size / crop.height)
    if scale < 1:
        crop = crop.resize((max(1, round(crop.width * scale)), max(1, round(crop.height * scale))), Image.LANCZOS)
    crop.save(OUT / name, 'WEBP', quality=88, method=6)
    return {'src': f'/effects/parts/{name}', 'w': crop.width, 'h': crop.height}


def extract_leaves():
    source = Image.open(ASSETS / 'autumn_leaves_in_a_magical_swirl.png').convert('RGBA')
    mask = alpha_mask(source, 40)
    binary = Image.frombytes('L', source.size, bytes(255 if value else 0 for value in mask))
    # Opening drops the thin golden swirl and the narrow stems, which are the
    # only things joining leaves together. What remains is one solid mask per
    # painted leaf, so no part carries a ribbon through the air with it.
    opened = binary.filter(ImageFilter.MinFilter(15)).filter(ImageFilter.MaxFilter(15))
    cores = bytearray(1 if value > 127 else 0 for value in opened.tobytes())
    found = []
    for pixels in components(cores, source.width, source.height):
        if len(pixels) < 1200:
            continue
        x0, y0, x1, y1 = bbox_of(pixels, source.width)
        # Leaves fill their box; the swirl is a sparse arc. A low fill means a
        # leaf fused to the ribbon, so leave it out rather than ship a clump.
        if len(pixels) / max(1, (x1 - x0) * (y1 - y0)) < 0.4:
            continue
        found.append((len(pixels), pixels, (x0, y0, x1, y1)))
    found.sort(key=lambda entry: entry[0], reverse=True)
    parts = []
    for index, (_, pixels, bbox) in enumerate(found, start=1):
        parts.append(save_part(source, mask, pixels, bbox, 320, f'leaf-{index:02d}.webp'))
    # Largest first, so the scene can bias its mix toward readable leaves.
    return parts


def extract_elves():
    source = Image.open(ASSETS.parent / 'FCC_Missing_Seasonal_Effects_Sprites_Freebuff' / 'assets' / 'FCC_Christmas_Elves.png').convert('RGBA')
    mask = alpha_mask(source, 24)
    counts = [0] * source.width
    for y in range(source.height):
        row = y * source.width
        for x in range(source.width):
            if mask[row + x]:
                counts[x] += 1
    x0, _, x1, _ = source.getbbox()
    # Find the quietest column in the middle third: the gap between the figures.
    lo, hi = int(x0 + (x1 - x0) * 0.35), int(x0 + (x1 - x0) * 0.72)
    split = min(range(lo, hi), key=lambda x: counts[x])
    figures = [(0, split), (split, source.width)]
    parts = []
    for index, (a, b) in enumerate(figures):
        # Largest component only: the pack has a stray gold fleck between the
        # figures that would otherwise travel with the girl.
        box_mask = bytearray(source.width * source.height)
        for y in range(source.height):
            row = y * source.width
            for x in range(a, b):
                if mask[row + x]:
                    box_mask[row + x] = 1
        groups = [group for group in components(box_mask, source.width, source.height) if len(group) > 400]
        if not groups:
            continue
        pixels = max(groups, key=len)
        name = f'elf-{"boy" if index == 0 else "girl"}.webp'
        parts.append(save_part(source, mask, pixels, bbox_of(pixels, source.width), 760, name))
    return parts, split


def extract_spider():
    source = Image.open(ASSETS / 'hanging_crimson_orb_weaver_spider.png').convert('RGBA')
    mask = alpha_mask(source, 20)
    # Tuned to this plate: the abdomen and head fit inside one ellipse whose top
    # carries the last few pixels of silk, and the eight legs radiate from the
    # head. The ellipse is used whole, so the abdomen keeps its rounded top.
    cx, cy = 625, 545
    body_center = (628, 505)
    body_rx, body_ry = 200, 265
    legs_top = 240
    angles = [15, 45, 58, 122, 135, 165, 211, 329]
    assignments = {degree: [] for degree in angles}
    body_pixels = []
    for y in range(source.height):
        row = y * source.width
        for x in range(source.width):
            if not mask[row + x]:
                continue
            inside = ((x - body_center[0]) / body_rx) ** 2 + ((y - body_center[1]) / body_ry) ** 2 <= 1
            if inside:
                body_pixels.append((x, y))
                continue
            if y < legs_top:
                continue
            degree = math.degrees(math.atan2(y - cy, x - cx)) % 360
            nearest = min(angles, key=lambda a: min((degree - a) % 360, (a - degree) % 360))
            assignments[nearest].append((x, y))
    bx0 = min(x for x, _ in body_pixels)
    by0 = min(y for _, y in body_pixels)
    bx1 = max(x for x, _ in body_pixels) + 1
    by1 = max(y for _, y in body_pixels) + 1
    body_crop = source.crop((bx0, by0, bx1, by1)).copy()
    keep = Image.new('L', body_crop.size, 0)
    pixels = keep.load()
    for x, y in body_pixels:
        pixels[x - bx0, y - by0] = 255
    body_crop.putalpha(Image.composite(body_crop.getchannel('A'), Image.new('L', body_crop.size, 0), keep))
    body_crop.save(OUT / 'spider-body.webp', 'WEBP', quality=90, method=6)
    body = {'src': '/effects/parts/spider-body.webp', 'w': body_crop.width, 'h': body_crop.height,
            'cx': cx - bx0, 'cy': cy - by0}

    legs = []
    for index, degree in enumerate(angles):
        points = assignments[degree]
        if not points:
            continue
        x0 = min(x for x, _ in points)
        y0 = min(y for _, y in points)
        x1 = max(x for x, _ in points) + 1
        y1 = max(y for _, y in points) + 1
        crop = source.crop((x0, y0, x1, y1)).copy()
        keep = Image.new('L', crop.size, 0)
        pixels = keep.load()
        for x, y in points:
            pixels[x - x0, y - y0] = 255
        crop.putalpha(Image.composite(crop.getchannel('A'), Image.new('L', crop.size, 0), keep))
        name = f'spider-leg-{index + 1}.webp'
        crop.save(OUT / name, 'WEBP', quality=90, method=6)
        legs.append({'src': f'/effects/parts/{name}', 'w': crop.width, 'h': crop.height,
                     'ox': x0 - cx, 'oy': y0 - cy, 'angle': degree})
    return body, legs


SANTA_SOURCE = ASSETS / 'santa_s_nine_reindeer_christmas_sleigh.png'
# Columns where the painted team is thinnest. Each seam crosses only the golden
# harness line between animals (18-37 pixels over the full plate height), never
# a body, so the bands can move without a visible cut. Scaled to this plate.
SANTA_CUTS = (583, 925, 1379, 1602, 1820)


def seam_path(paint, width, height, target, half=50):
    """Cheapest vertical path near a gap: ±3 px per row, painted pixels cost 1."""
    lo, hi = max(0, target - half), min(width - 1, target + half)
    best = {x: float(paint[x]) for x in range(lo, hi + 1)}
    back = {}
    for y in range(1, height):
        row = y * width
        nxt, step = {}, {}
        for x in range(lo, hi + 1):
            cost, source = float('inf'), x
            for offset in (-3, -2, -1, 0, 1, 2, 3):
                prev = x - offset
                if lo <= prev <= hi and best[prev] < cost:
                    cost, source = best[prev], prev
            nxt[x] = cost + paint[row + x]
            step[x] = source
        best = nxt
        back[y] = step
    end = min(best, key=lambda key: best[key])
    path = [end]
    for y in range(height - 1, 0, -1):
        end = back[y][end]
        path.append(end)
    return list(reversed(path))


def save_piece(image: Image.Image, pixels, bbox, name: str):
    """Crop a band to its content and keep only the pixels that belong to it."""
    x0, y0, x1, y1 = bbox
    crop = image.crop((x0, y0, x1, y1)).copy()
    keep = Image.new('L', crop.size, 0)
    fill = keep.load()
    for index in pixels:
        px, py = index % image.width, index // image.width
        fill[px - x0, py - y0] = 255
    crop.putalpha(Image.composite(crop.getchannel('A'), Image.new('L', crop.size, 0), keep))
    crop.save(OUT / name, 'WEBP', quality=90, method=6)
    return {'src': f'/effects/parts/{name}', 'w': crop.width, 'h': crop.height, 'x': x0, 'y': y0}


def extract_santa():
    """Cut the nine-reindeer team into bands along its cleanest seams.

    The animals are painted in two staggered rows and the harness joins them, so
    connected-component or colour cuts cannot isolate one reindeer: every body
    touches a neighbour. Cutting on the least-painted vertical seams keeps each
    band's silhouettes intact and confines the cut to thin gold harness pixels.
    """
    source = Image.open(SANTA_SOURCE).convert('RGBA')
    width, height = source.size
    mask = alpha_mask(source, 40)
    paint = [1 if value else 0 for value in mask]
    paths = [seam_path(paint, width, height, cut) for cut in SANTA_CUTS]
    knots = (0,) + SANTA_CUTS + (width,)
    pieces = []
    for index in range(len(knots) - 1):
        left, right = knots[index], knots[index + 1]
        pixels = []
        for y in range(height):
            row = y * width
            for x in range(max(0, left - 60), min(width, right + 60)):
                if not mask[row + x]:
                    continue
                band = 0
                while band < len(paths) and x >= paths[band][y]:
                    band += 1
                if band == index:
                    pixels.append(row + x)
        if not pixels:
            continue
        name = 'santa-sleigh.webp' if index == 0 else f'santa-deer-{index}.webp'
        piece = save_piece(source, pixels, bbox_of(pixels, width), name)
        piece['x0'] = left
        piece['x1'] = right
        pieces.append(piece)
    return pieces, (width, height)


def main():
    leaves = extract_leaves()
    elves, elf_split = extract_elves()
    spider_body, spider_legs = extract_spider()
    santa_pieces, santa_plate = extract_santa()

    lines = [
        '// Generated by scripts/extract-effect-parts.py. Do not edit by hand.',
        '// Parts are cut from the owner-supplied plates in Assets/.',
        'export interface EffectPart { src: string; w: number; h: number }',
        'export interface SpiderLeg extends EffectPart { ox: number; oy: number; angle: number }',
        '',
        'export const LEAF_PARTS: EffectPart[] = [',
        *[f'  {json.dumps(part)},' for part in leaves],
        '];',
        '',
        'export const ELF_PARTS: EffectPart[] = [',
        *[f'  {json.dumps(part)},' for part in elves],
        '];',
        '',
        'export const SPIDER_BODY = ' + json.dumps(spider_body) + ';',
        '',
        'export const SPIDER_LEGS: SpiderLeg[] = [',
        *[f'  {json.dumps(leg)},' for leg in spider_legs],
        '];',
        '',
        '/** The team is cut into bands; x0/x1 are its seam columns in the plate. */',
        'export interface SantaPiece extends EffectPart { x: number; y: number; x0: number; x1: number }',
        'export const SANTA_PLATE = ' + json.dumps({'w': santa_plate[0], 'h': santa_plate[1]}) + ';',
        '',
        'export const SANTA_PIECES: SantaPiece[] = [',
        *[f'  {json.dumps(piece)},' for piece in santa_pieces],
        '];',
        '',
    ]
    MANIFEST.write_text('\n'.join(lines))

    print(f'leaves: {len(leaves)} parts')
    print(f'elves: {len(elves)} parts (split column {elf_split})')
    print(f'spider: body {spider_body["w"]}x{spider_body["h"]} + {len(spider_legs)} legs '
          f'at {[leg["angle"] for leg in spider_legs]}')
    print(f'santa: {len(santa_pieces)} bands of a {santa_plate[0]}x{santa_plate[1]} plate '
          f'at seams {list(SANTA_CUTS)}')
    print(f'manifest: {MANIFEST.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
