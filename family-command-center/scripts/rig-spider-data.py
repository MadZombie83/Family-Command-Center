#!/usr/bin/env python3
"""Derive the spider rig from the approved painting.

FCC's spider parts are wedge slices, which is right for the decorative scene but
leaves each leg piece in two disconnected chunks. A rig needs one continuous
limb per bone chain, so this tool re-cuts the approved plate itself: the body
ellipse is removed exactly as FCC does, and the remaining large connected
components are the eight complete legs (the silk thread and the two fangs are
filtered out by size and shape).

Each leg is then traced from its attachment point — breadth-first distance from
the body, centroid per band — to recover the centre line, the knee as the point
farthest from the attachment-tip chord, and the limb's thickness along the way.
Nothing is repainted; the leg pixels are copied straight out of the plate.
"""
from __future__ import annotations

import json
import math
from collections import deque
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PLATE = ROOT / 'Assets' / 'FCC_Seasonal_Animation_Transparent_Sprites' / 'hanging_crimson_orb_weaver_spider.png'
ASSETS = ROOT / 'rig' / 'assets'
MANIFEST = ROOT / 'rig' / 'src' / 'spider-data.js'
BODY_CENTRE = (625, 545)
BODY_ELLIPSE = (628, 505, 200, 265)


def components(solid, width, height):
    seen = bytearray(width * height)
    found = []
    for start in range(width * height):
        if not solid[start] or seen[start]:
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
                    if solid[other] and not seen[other]:
                        seen[other] = 1
                        queue.append(other)
        found.append(pixels)
    return found


def trace(solid, width, height, pixels, pivot):
    """Centre line, knee and thickness of one limb."""
    start = min(pixels, key=lambda i: (i % width - pivot[0]) ** 2 + (i // width - pivot[1]) ** 2)
    distance = {start: 0}
    queue = deque([start])
    farthest = 0
    while queue:
        index = queue.popleft()
        x, y = index % width, index // width
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1), (x + 1, y + 1), (x - 1, y - 1), (x + 1, y - 1), (x - 1, y + 1)):
            if 0 <= nx < width and 0 <= ny < height:
                other = ny * width + nx
                if solid[other] and other not in distance:
                    distance[other] = distance[index] + 1
                    farthest = max(farthest, distance[other])
                    queue.append(other)

    bands = 20
    step = max(1.0, farthest / bands)
    sums = [[0.0, 0.0, 0] for _ in range(bands + 1)]
    for index, value in distance.items():
        band = min(bands, int(value / step))
        sums[band][0] += index % width
        sums[band][1] += index // width
        sums[band][2] += 1
    points = [(s[0] / s[2], s[1] / s[2]) for s in sums if s[2]]
    if len(points) < 4:
        raise SystemExit('leg has too few bands')

    radii = []
    for cx, cy in points:
        reach = step * 1.3
        best = 2.0
        for y in range(max(0, int(cy - reach)), min(height, int(cy + reach) + 1)):
            row = y * width
            for x in range(max(0, int(cx - reach)), min(width, int(cx + reach) + 1)):
                if solid[row + x]:
                    best = max(best, math.hypot(x - cx, y - cy))
        radii.append(best)

    ax, ay = points[0]
    bx, by = points[-1]
    chord = math.hypot(bx - ax, by - ay) or 1
    knee, bend = 1, -1.0
    for index in range(1, len(points) - 1):
        px, py = points[index]
        area = abs((bx - ax) * (py - ay) - (by - ay) * (px - ax)) / chord
        if area > bend:
            bend, knee = area, index

    return {
        'points': [[round(x, 1), round(y, 1)] for x, y in points],
        'radii': [round(r, 1) for r in radii],
        'knee': knee,
        'length': round(sum(math.dist(points[i], points[i + 1]) for i in range(len(points) - 1)), 1),
    }


def main():
    ASSETS.mkdir(parents=True, exist_ok=True)
    plate = Image.open(PLATE).convert('RGBA')
    width, height = plate.size
    alpha = plate.getchannel('A').tobytes()
    solid = bytearray(1 if value > 28 else 0 for value in alpha)
    cx, cy, rx, ry = BODY_ELLIPSE
    for y in range(height):
        for x in range(width):
            if solid[y * width + x] and ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1:
                solid[y * width + x] = 0

    found = [group for group in components(solid, width, height) if len(group) > 5000]
    if len(found) != 8:
        raise SystemExit(f'expected 8 legs, found {len(found)}')

    legs = []
    for pixels in found:
        xs = [i % width for i in pixels]
        ys = [i // width for i in pixels]
        box = (min(xs), min(ys), max(xs) + 1, max(ys) + 1)
        trace_data = trace(solid, width, height, pixels, BODY_CENTRE)
        legs.append({
            'box': box,
            'pixels': pixels,
            'trace': trace_data,
            'side': 'left' if sum(xs) / len(xs) < BODY_CENTRE[0] else 'right',
            'root': [round(sum(xs) / len(xs), 1), round(sum(ys) / len(ys), 1)],
        })

    # Number the legs the way a viewer reads them: left side top to bottom,
    # then right side top to bottom.
    legs.sort(key=lambda leg: (leg['side'] != 'left', leg['root'][1]))
    out_legs = []
    for index, leg in enumerate(legs, start=1):
        x0, y0, x1, y1 = leg['box']
        crop = plate.crop(leg['box']).copy()
        keep = Image.new('L', crop.size, 0)
        fill = keep.load()
        for pixel in leg['pixels']:
            fill[pixel % width - x0, pixel // width - y0] = 255
        crop.putalpha(Image.composite(crop.getchannel('A'), Image.new('L', crop.size, 0), keep))
        name = f'spider-leg-{index}.webp'
        crop.save(ASSETS / name, 'WEBP', quality=92, method=6)
        trace_data = leg['trace']
        out_legs.append({
            'name': f'leg-{index}',
            'src': f'../assets/{name}',
            'w': crop.width, 'h': crop.height,
            'ox': x0 - BODY_CENTRE[0], 'oy': y0 - BODY_CENTRE[1],
            'joints': [trace_data['points'][0], trace_data['points'][trace_data['knee']], trace_data['points'][-1]],
            'radii': trace_data['radii'],
            'points': trace_data['points'],
            'knee': trace_data['knee'],
            'length': trace_data['length'],
            'side': leg['side'],
        })
        print(f"leg-{index} {leg['side']:5s} {crop.width}x{crop.height} at {x0},{y0} "
              f"joints {out_legs[-1]['joints']} length {trace_data['length']}")

    body_source = ROOT / 'web' / 'public' / 'effects' / 'parts' / 'spider-body.webp'
    (ASSETS / 'spider-body.webp').write_bytes(body_source.read_bytes())
    body = Image.open(body_source)
    payload = {
        'body': {'src': '../assets/spider-body.webp', 'w': body.width, 'h': body.height, 'cx': 196, 'cy': 305},
        'legs': out_legs,
    }
    lines = [
        '// Generated by scripts/rig-spider-data.py from the approved spider plate.',
        'export const SPIDER = ' + json.dumps(payload, indent=1) + ';',
        '',
    ]
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text('\n'.join(lines))
    print('manifest:', MANIFEST.relative_to(ROOT))


if __name__ == '__main__':
    main()
