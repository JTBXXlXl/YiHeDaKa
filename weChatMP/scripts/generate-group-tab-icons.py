"""Regenerate simple-theme group tab icons with true transparency.

Compose two user silhouettes: the rear stays outline-only; the front figure's
enclosed interior is filled so it cleanly occludes the rear within the shape
(not a rectangular white plate outside the silhouette).
"""
from __future__ import annotations

import os
import sys
from collections import deque

from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
TAB = os.path.join(ROOT, 'assets', 'tab')

NEUTRAL = (98, 101, 122, 255)  # #62657A
THEME_SELECTED = {
    'v4': (96, 66, 199, 255),  # #6042C7 lavender
    'mint': (33, 104, 88, 255),
    'sky': (49, 94, 157, 255),
    'apricot': (140, 81, 43, 255),
    'rose': (142, 73, 102, 255),
    'teal': (37, 103, 117, 255),
    'iris': (84, 92, 159, 255),
    'sage': (82, 107, 55, 255),
    'coral': (156, 81, 70, 255),
    'lemon': (96, 108, 45, 255),
    'oat': (117, 96, 76, 255),
    'lilac': (121, 83, 143, 255),
}

# Front dominant; back bottom-aligned with front, then shifted 10% canvas width right.
SIZE = 81
FRONT_SCALE = 0.78
BACK_SCALE = 0.62
FRONT_XY = (8, 8)
# Previous tight X was 26; move 10% of canvas further right.
BACK_X = 26 + round(SIZE * 0.10)
BACK_Y = FRONT_XY[1] + round(SIZE * FRONT_SCALE) - round(SIZE * BACK_SCALE)
BACK_XY = (BACK_X, BACK_Y)
FILL = (255, 255, 255, 255)  # interior fill of the front silhouette
STROKE_ALPHA = 96


def recolor(im: Image.Image, rgba: tuple[int, int, int, int]) -> Image.Image:
    """Keep alpha; replace RGB of all non-transparent pixels."""
    src = im.convert('RGBA')
    r, g, b, _ = rgba
    out = Image.new('RGBA', src.size)
    px = src.load()
    dest = out.load()
    for y in range(src.height):
        for x in range(src.width):
            _, _, _, a = px[x, y]
            if a == 0:
                dest[x, y] = (0, 0, 0, 0)
            else:
                dest[x, y] = (r, g, b, a)
    return out


def place(src: Image.Image, scale: float, xy: tuple[int, int]) -> Image.Image:
    w = max(1, int(round(src.width * scale)))
    h = max(1, int(round(src.height * scale)))
    resized = src.resize((w, h), Image.Resampling.LANCZOS)
    layer = Image.new('RGBA', (81, 81), (0, 0, 0, 0))
    layer.paste(resized, xy, resized)
    return layer


def fill_silhouette_interior(im: Image.Image, fill: tuple[int, int, int, int] = FILL) -> Image.Image:
    """Fill enclosed transparent holes inside the stroke; leave exterior transparent."""
    out = im.convert('RGBA').copy()
    w, h = out.size
    px = out.load()
    exterior = [[False] * w for _ in range(h)]
    queue: deque[tuple[int, int]] = deque()

    def is_open(x: int, y: int) -> bool:
        return px[x, y][3] < STROKE_ALPHA

    for x in range(w):
        for y in (0, h - 1):
            if is_open(x, y) and not exterior[y][x]:
                exterior[y][x] = True
                queue.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            if is_open(x, y) and not exterior[y][x]:
                exterior[y][x] = True
                queue.append((x, y))

    while queue:
        x, y = queue.popleft()
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h and not exterior[ny][nx] and is_open(nx, ny):
                exterior[ny][nx] = True
                queue.append((nx, ny))

    for y in range(h):
        for x in range(w):
            if not exterior[y][x] and is_open(x, y):
                px[x, y] = fill
    return out


def compose(user: Image.Image, color: tuple[int, int, int, int]) -> Image.Image:
    tinted = recolor(user, color)
    back = place(tinted, BACK_SCALE, BACK_XY)
    front = fill_silhouette_interior(place(tinted, FRONT_SCALE, FRONT_XY))
    return Image.alpha_composite(back, front)


def verify(path: str) -> None:
    im = Image.open(path).convert('RGBA')
    assert im.size == (81, 81), path
    for xy in ((0, 0), (80, 0), (0, 80), (80, 80)):
        assert im.getpixel(xy)[3] == 0, (path, xy, im.getpixel(xy))
    # Front silhouette interior should contain opaque white fill.
    white = sum(
        1
        for y in range(81)
        for x in range(81)
        if (lambda p: p[3] > 200 and p[0] > 240 and p[1] > 240 and p[2] > 240)(im.getpixel((x, y)))
    )
    assert white > 200, f'{path} missing interior fill ({white} white pixels)'
    opaque = sum(1 for y in range(81) for x in range(81) if im.getpixel((x, y))[3] > 200)
    assert opaque > 800, f'{path} too empty ({opaque})'


def main() -> int:
    user = Image.open(os.path.join(TAB, 'user-v4-selected.png')).convert('RGBA')
    targets = [('group-v4-neutral.png', NEUTRAL)]
    for key, color in THEME_SELECTED.items():
        name = 'group-v4-selected.png' if key == 'v4' else f'group-{key}-selected.png'
        targets.append((name, color))

    for name, color in targets:
        out_path = os.path.join(TAB, name)
        compose(user, color).save(out_path, 'PNG')
        verify(out_path)
        print('wrote', name)

    print(f'Regenerated {len(targets)} group tab icons.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
