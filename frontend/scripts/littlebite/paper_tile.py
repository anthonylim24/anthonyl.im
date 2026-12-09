#!/usr/bin/env python3
"""Paper tooth tiles (direction 2.3): paper-light.webp and paper-dark.webp, 512 x 512, seeded.

  python3 paper_tile.py --out ../../public/littlebite

Clear tiles that hold only the flecks and fibres, so they repeat over `background-color: var(--lb-paper)`
(or any other stock) with no blend mode. They wrap without a seam.

512 px, not the direction's 256: at 256 the fibres, the tile's largest marks, recur on a grid the eye
finds at 1440 wide. The tile has four times the area at the same density of flecks and fibres, and the
fibres are fainter than the flecks, so no single mark stands out to be found again.
"""
import argparse
import math
import os
import random

import numpy as np
from PIL import Image, ImageDraw

SIZE, SS = 512, 4
# Per 256 x 256 of paper: the direction's density.
FLECKS, FIBRES = 900, 10
AREA = (SIZE // 256) ** 2
# theme: (pale fleck colour, dark fleck colour)
THEMES = {"light": ((255, 255, 255), (23, 19, 15)), "dark": ((247, 242, 234), (0, 0, 0))}


def layer(draw_fn):
    """Coverage 0..1 of what draw_fn paints, drawn 3 x 3 so it wraps, supersampled."""
    im = Image.new("L", (SIZE * SS, SIZE * SS), 0)
    d = ImageDraw.Draw(im)
    for ox in (-SIZE, 0, SIZE):
        for oy in (-SIZE, 0, SIZE):
            draw_fn(d, ox, oy)
    return np.asarray(im.resize((SIZE, SIZE), Image.BOX), dtype=np.float32) / 255


def tile(theme, seed=20261209):
    rnd = random.Random(seed)
    pale, dark = THEMES[theme]
    rgb = np.zeros((SIZE, SIZE, 3), np.float32)   # premultiplied
    a = np.zeros((SIZE, SIZE), np.float32)

    def over(cov, colour, alpha):
        nonlocal rgb, a
        sa = cov * alpha
        rgb = np.asarray(colour, np.float32) / 255 * sa[..., None] + rgb * (1 - sa[..., None])
        a = sa + a * (1 - sa)

    # flecks of 1 to 2 px, half paler and half darker than the stock, at 3 to 6 percent
    flecks = [(rnd.uniform(0, SIZE), rnd.uniform(0, SIZE), rnd.uniform(0.5, 1.0), rnd.uniform(0.03, 0.06), i % 2)
              for i in range(FLECKS * AREA)]
    for bucket in range(4):                       # four alpha steps keep it to a few layers
        lo, hi = 0.03 + bucket * 0.0075, 0.03 + (bucket + 1) * 0.0075
        for tone in (0, 1):
            pick = [f for f in flecks if f[4] == tone and lo <= f[3] < hi + (1e-9 if bucket == 3 else 0)]

            def draw(d, ox, oy, pick=pick):
                for x, y, r, _, _ in pick:
                    cx, cy = (x + ox) * SS, (y + oy) * SS
                    d.ellipse((cx - r * SS, cy - r * SS, cx + r * SS, cy + r * SS), fill=255)
            over(layer(draw), pale if tone == 0 else dark, (lo + hi) / 2)

    # fibres of 12 to 30 px at 2.5 percent, each a shallow arc
    for i in range(FIBRES * AREA):
        x, y = rnd.uniform(0, SIZE), rnd.uniform(0, SIZE)
        ln, ang, bend = rnd.uniform(12, 30), rnd.uniform(0, math.tau), rnd.uniform(-0.6, 0.6)
        pts = []
        for k in range(13):
            t = k / 12
            th = ang + bend * (t - 0.5)
            pts.append((x + math.cos(th) * ln * (t - 0.5), y + math.sin(th) * ln * (t - 0.5)))

        def draw(d, ox, oy, pts=pts):
            d.line([((px + ox) * SS, (py + oy) * SS) for px, py in pts], fill=255, width=round(0.8 * SS), joint="curve")
        over(layer(draw), dark if i % 2 else pale, 0.025)

    out = np.dstack([rgb / np.maximum(a, 1e-6)[..., None], a])
    return Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/littlebite"))
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    for theme in THEMES:
        path = os.path.join(args.out, f"paper-{theme}.webp")
        tile(theme).save(path, "WEBP", lossless=True, quality=100, method=6, exact=True)
        print(path, os.path.getsize(path))
