#!/usr/bin/env python3
"""Cut the approved Rudolph artwork into rig parts, without repainting it.

This is a rig-lab tool, deliberately separate from FCC's runtime extractor.
It reads the shipped Rudolph band (`web/public/effects/parts/santa-deer-5.webp`,
already cut from the owner's painting) and partitions its pixels between
medial lines: each painted pixel goes to the nearest body part path. Cuts
therefore fall along the natural boundaries between the animal's forms instead
of on a rectangular grid, and no pixel is invented.

Parts that articulate over a joint are then dilated a few pixels *into* their
neighbour. The dilated ring is a copy of the neighbour's own paint, so at rest
the composite is pixel-identical, and when a part rotates it slides its own
matching fur over the seam instead of opening a gap. That is the only
"reconstruction" here: hidden joint paint is duplicated, never generated.

The far hind leg (Rudolph's rear right) is the one place the shipped plate is
shorter than the illustration: the plate is a 1:1 crop at (1788,111), and in the
painting that leg runs ~58 px past the left edge and ~10 px past the bottom to a
painted hoof. `restore_far_hind_leg` grows the plate over it and copies those
pixels out of the painting itself, following the leg's centre line so the leg of
the deer behind (a few pixels further left) is never picked up. Nothing is
painted: the restore adds the illustration's own alpha, and the count, box and
padding go into the manifest so the widened plate is not silent.

Outputs transparent WebP parts and `rig/src/rig-data.js`.
"""
from __future__ import annotations

import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'web' / 'public' / 'effects' / 'parts' / 'santa-deer-5.webp'
OUT = ROOT / 'rig' / 'assets'
MANIFEST = ROOT / 'rig' / 'src' / 'rig-data.js'
OUT.mkdir(parents=True, exist_ok=True)

# Joint positions, read off the painting at 6x. Each chain runs root -> tip.
#   x, y      image pixel of the joint
#   width     half-thickness of the limb at that point, for the strip mesh
PARTS = {
    # The torso and all four legs stay one painted sheet. On this illustration
    # a thigh melts into the rump with no painted edge, so cutting the legs out
    # would open a socket the moment they swung: instead the whole sheet is one
    # mesh whose vertices are weighted to the spine and leg bones, and each leg
    # still bends on its own bones.
    'body': {
        'paths': [[(78, 292), (124, 276), (172, 264), (212, 254), (236, 244)]],
        'scale': 1.0,
        'cap': 0,
        'overlap': 0,
        'z': 'body',
    },
    'head': {
        # The skull and antlers: everything above the throat line, plus the
        # muzzle. The neck and collar stay with the body, so a head turn never
        # bends the painted collar.
        'paths': [[(228, 178), (248, 158), (272, 146), (300, 142), (318, 146)]],
        'scale': 1.15,
        'cap': 0,
        'overlap': 9,
        'z': 'front',
    },
    'tail': {
        'paths': [[(47, 236), (36, 222), (31, 207)]],
        'scale': 0.7,
        'cap': 28,
        'overlap': 6,
        'z': 'back',
    },
}


# The plate is a crop of the owner's painting; this is the painting and where
# the crop's top-left corner sits inside it (see web/src/lib/effect-parts.ts).
PAINTING = ROOT / 'Assets' / 'FCC_Seasonal_Animation_Transparent_Sprites' / 'santa_s_nine_reindeer_christmas_sleigh.png'
CROP = (1788, 111)

# Rudolph's far hind leg, read off the painting: the left edge of the paint per
# row (scene y, scene x), walked up from the hoof. Above y=440 the leg is inside
# the shipped plate, so the table stops there. Where the deer in front touches
# him — rows 450-458 — the edge is interpolated across the touch, which is why
# the entries are not evenly spaced.
FAR_LEG_EDGE = [
    (440, 1791),
    (448, 1789),
    (456, 1779),
    (462, 1777),
    (470, 1770),
    (480, 1760),
    (490, 1751),
    (496, 1743),
    (504, 1736),
    (512, 1733),
    (522, 1731),
    (530, 1730),
]


def far_leg_edge(y):
    """Left edge of the far hind leg at scene row `y`, interpolated."""
    first, last = FAR_LEG_EDGE[0], FAR_LEG_EDGE[-1]
    if y <= first[0]:
        return first[1]
    if y >= last[0]:
        return last[1]
    for (y0, x0), (y1, x1) in zip(FAR_LEG_EDGE, FAR_LEG_EDGE[1:]):
        if y0 <= y <= y1:
            t = (y - y0) / (y1 - y0)
            return x0 + (x1 - x0) * t
    return last[1]


def restore_far_hind_leg(plate):
    """Widen the plate over Rudolph's far hind leg, copied from the painting.

    The shipped plate stops at x=1788 and y=521; in the illustration the leg
    carries on ~58 px further left and ~14 px further down to a painted hoof, so
    a deer cut out alone loses it. For every row the restore finds the leg's left
    edge in the painting and copies the paint from there to the plate's own edge:
    the same pixels, the same alpha, nothing invented, and — because the copy
    always runs into the plate — no seam or slot can appear along the join.
    """
    painting = Image.open(PAINTING).convert('RGBA')
    ox, oy = CROP
    width, height = plate.size
    # The plate must really be this crop, or the restore would copy from the
    # wrong place: every painted plate pixel has paint under it in the painting.
    plate_alpha = plate.getchannel('A').tobytes()
    paint_alpha = painting.getchannel('A').tobytes()
    stray = sum(
        1
        for y in range(height)
        for x in range(width)
        if plate_alpha[y * width + x] > 40 and paint_alpha[(y + oy) * painting.width + x + ox] <= 40
    )
    if stray:
        raise SystemExit(f'plate is not the crop at {CROP}: {stray} painted pixels absent from the painting')

    edge = {y: round(far_leg_edge(y)) for y in range(FAR_LEG_EDGE[0][0], FAR_LEG_EDGE[-1][0] + 6)}
    source_px = painting.load()
    mask = {}
    for y, left in edge.items():
        for x in range(max(0, left - 2), ox):
            if source_px[x, y][3] > 0:
                mask[(x, y)] = source_px[x, y]
    if not mask:
        raise SystemExit('far hind leg: nothing to restore')
    # Keep the limb alone: where the two deer's legs touch, a couple of the
    # neighbour's pixels come along with a row, and on the rig they drift away
    # as a fleck in mid-air.
    remaining = set(mask)
    biggest = set()
    while remaining:
        seed = next(iter(remaining))
        group = {seed}
        queue = [seed]
        remaining.discard(seed)
        while queue:
            x, y = queue.pop()
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    neighbour = (x + dx, y + dy)
                    if neighbour in remaining:
                        remaining.discard(neighbour)
                        group.add(neighbour)
                        queue.append(neighbour)
        if len(group) > len(biggest):
            biggest = group
    dropped = len(mask) - len(biggest)
    mask = {key: mask[key] for key in biggest}

    pad_left = max(0, ox - min(x for x, _ in mask) + 2)
    pad_bottom = max(0, max(y for _, y in mask) - (oy + height) + 3)
    out = Image.new('RGBA', (width + pad_left, height + pad_bottom), (0, 0, 0, 0))
    out.alpha_composite(plate, (pad_left, 0))
    out_px = out.load()
    added = 0
    box = [width, height, -1, -1]
    for (x, y), pixel in mask.items():
        nx, ny = x - ox + pad_left, y - oy
        if not (0 <= nx < out.width and 0 <= ny < out.height):
            continue
        was = out_px[nx, ny][3]
        out_px[nx, ny] = pixel
        if was <= 10 < pixel[3]:
            added += 1
            bx = nx - pad_left
            box = [min(box[0], bx), min(box[1], ny), max(box[2], bx), max(box[3], ny)]
    return out, {
        'pixels': added,
        'box': box,
        'padLeft': pad_left,
        'padBottom': pad_bottom,
        'dropped': dropped,
    }


def near_segment(px, py, x0, y0, x1, y1):
    dx, dy = x1 - x0, y1 - y0
    length = dx * dx + dy * dy
    t = 0.0 if length == 0 else max(0.0, min(1.0, ((px - x0) * dx + (py - y0) * dy) / length))
    x, y = x0 + dx * t, y0 + dy * t
    return (px - x) ** 2 + (py - y) ** 2


def part_distance(px, py, paths, scale, cap):
    """Weighted distance to a part's medial line, or infinity past its cap.

    `scale` lets a limb win the paint that clearly belongs to it (a running
    deer's thigh melts into the rump), and `cap` stops it there: beyond the
    limb's own thickness the torso owns the paint, so the rump and belly are
    never swallowed by a leg.
    """
    best = 1e18
    for path in paths:
        for index in range(len(path) - 1):
            x0, y0 = path[index]
            x1, y1 = path[index + 1]
            best = min(best, near_segment(px, py, x0, y0, x1, y1))
    distance = best ** 0.5
    if cap and distance > cap:
        return 1e18
    return distance * scale


def main():
    plate = Image.open(SOURCE).convert('RGBA')
    source, restore = restore_far_hind_leg(plate)
    width, height = source.size
    # Every constant below was read off the shipped plate; the restore widened
    # it on the left and at the bottom, so x coordinates move with the padding.
    PAD = restore['padLeft']

    def paths_of(spec):
        return [[(px + PAD, py) for px, py in path] for path in spec['paths']]
    alpha = source.getchannel('A').tobytes()
    names = list(PARTS)

    owner = bytearray(width * height)
    for y in range(height):
        row = y * width
        for x in range(width):
            if alpha[row + x] <= 24:
                continue
            # The antlers and muzzle are head, whatever the medial lines say:
            # a head turn must never leave an antler tine behind.
            if y < 152 or (x > 268 + PAD and y < 190):
                owner[row + x] = names.index('head') + 1
                continue
            best_name = names[0]
            best = 1e18
            for name in names:
                spec = PARTS[name]
                distance = part_distance(x, y, paths_of(spec), spec['scale'], spec['cap'])
                if distance < best:
                    best, best_name = distance, name
            owner[row + x] = names.index(best_name) + 1

    # Overlap rings: copy the narrowed part's own pixels outward, so an
    # articulating part carries matching paint across the seam.
    def mask_for(name):
        index = names.index(name) + 1
        mask = bytearray(1 if value == index else 0 for value in owner)
        overlap = PARTS[name]['overlap']
        if not overlap:
            return mask
        grown = bytearray(mask)
        for _ in range(overlap):
            step = bytearray(grown)
            for y in range(1, height - 1):
                row = y * width
                for x in range(1, width - 1):
                    i = row + x
                    if grown[i] or not alpha[i]:
                        continue
                    if grown[i - 1] or grown[i + 1] or grown[i - width] or grown[i + width]:
                        step[i] = 1
            grown = step
        return grown

    manifest = {
        'size': {'w': width, 'h': height},
        # The plate is wider than the shipped sprite: the far hind leg and its
        # hoof are copied out of the painting (see restore_far_hind_leg).
        'restore': {
            'part': 'far hind leg (rear right)',
            'source': 'santa_s_nine_reindeer_christmas_sleigh.png at (1788,111)',
            'pixels': restore['pixels'], 'box': restore['box'],
            'padLeft': restore['padLeft'], 'padBottom': restore['padBottom'],
        },
        'parts': {},
    }
    for name in names:
        mask = mask_for(name)
        xs = [i % width for i, value in enumerate(mask) if value]
        ys = [i // width for i, value in enumerate(mask) if value]
        if not xs:
            raise SystemExit(f'part {name} has no pixels')
        x0, y0 = max(0, min(xs) - 2), max(0, min(ys) - 2)
        x1, y1 = min(width, max(xs) + 3), min(height, max(ys) + 3)
        crop = source.crop((x0, y0, x1, y1)).copy()
        keep = Image.new('L', crop.size, 0)
        fill = keep.load()
        for y in range(y0, y1):
            for x in range(x0, x1):
                if mask[y * width + x]:
                    fill[x - x0, y - y0] = 255
        crop.putalpha(Image.composite(crop.getchannel('A'), Image.new('L', crop.size, 0), keep))
        file = f'rudolph-{name}.webp'
        crop.save(OUT / file, 'WEBP', quality=92, method=6)
        # Limb widths along the path, so the strip mesh always covers the
        # painted limb (a strip narrower than the art would clip it).
        radii = []
        for path in paths_of(PARTS[name]):
            for index, (px, py) in enumerate(path):
                before = path[max(0, index - 1)]
                after = path[min(len(path) - 1, index + 1)]
                dx, dy = after[0] - before[0], after[1] - before[1]
                length = (dx * dx + dy * dy) ** 0.5 or 1
                nx, ny = -dy / length, dx / length
                reach = 2.0
                for step in range(2, 42):
                    hit = False
                    for side in (-1, 1):
                        sx = int(round(px + nx * step * side))
                        sy = int(round(py + ny * step * side))
                        if 0 <= sx < width and 0 <= sy < height and mask[sy * width + sx]:
                            hit = True
                    if hit:
                        reach = step
                    elif step - reach > 4:
                        break
                radii.append(round(reach + 3, 1))
        manifest['parts'][name] = {
            'src': f'../assets/{file}', 'x': x0, 'y': y0, 'w': crop.width, 'h': crop.height,
            'z': PARTS[name]['z'], 'paths': paths_of(PARTS[name]), 'radii': radii,
        }
        print(f'{name:10s} {crop.width:3d}x{crop.height:3d} at {x0},{y0}  z={PARTS[name]["z"]}')

    lines = [
        '// Generated by scripts/rig-rudolph-parts.py. Approved artwork, cut only.',
        'export const RUDOLPH = ' + json.dumps(manifest, indent=1) + ';',
        '',
    ]
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text('\n'.join(lines))
    print('manifest:', MANIFEST.relative_to(ROOT))


if __name__ == '__main__':
    main()
