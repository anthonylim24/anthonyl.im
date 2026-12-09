"""Fit Scan's REGISTER (sections/Scan/timeline.ts): where a baked sticker's die-cut box lies so its food lies on the print's.

Run after outlines.py and bake_stickers.py; copy the printed fit, dx, dy into REGISTER.
"""
import json, sys
import numpy as np
from PIL import Image
import os
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
import bake_stickers as bs
outl = json.load(open(here + '/../../src/pages/LittleBite/foundation/scanOutlines.json'))
man = json.load(open(here + '/../../src/pages/LittleBite/foundation/stickers.manifest.json'))['stickers']
for f in outl['foods']:
    sid, b = f['id'], f['bounds']
    rgb, alpha, full = bs.load_source('', sid, f['name'])
    W = 640
    _, _, (w_out, h_out), border, box, _ = bs.bake(rgb, alpha, full, W, bs.TUNE.get(sid, (0.004, 0.0)))
    ys, xs = np.nonzero(alpha > 0.5)
    fw, fh = xs.max() + 1 - xs.min(), ys.max() + 1 - ys.min()
    L = W / (1 + 2 * bs.BORDER) * bs.SS
    s = L / max(fw, fh)
    margin = int(round(bs.BORDER * L + 0.30 * W * bs.SS))
    size = (max(1, round(fw * s)), max(1, round(fh * s)))
    by, bx = np.nonzero(border)
    left, top, right, bot = bx.min(), by.min(), bx.max() + 1, by.max() + 1
    bw, bh = right - left, bot - top
    f0, f1 = (margin - left) / bw, (margin + size[0] - left) / bw
    g0, g1 = (margin - top) / bh, (margin + size[1] - top) / bh
    # The same food on the print, photo px: the layer spans `bounds`.
    lay = np.asarray(Image.open(f'{here}/sources/{sid}.webp').getchannel('A')) > 127
    ly, lx = np.nonzero(lay)
    kx, ky = b['w'] / lay.shape[1], b['h'] / lay.shape[0]
    X0, X1 = b['x'] + lx.min() * kx, b['x'] + (lx.max() + 1) * kx
    Y0, Y1 = b['y'] + ly.min() * ky, b['y'] + (ly.max() + 1) * ky
    aspect = man[sid]['w'] / man[sid]['h']
    w_from_x = (X1 - X0) / (f1 - f0)
    w_from_y = (Y1 - Y0) / (g1 - g0) * aspect
    w = (w_from_x + w_from_y) / 2
    h = w / aspect
    cx = X0 - f0 * w + w / 2
    cy = Y0 - g0 * h + h / 2
    fit = b['w'] / w
    dx = (b['x'] + b['w'] / 2 - cx) / w
    dy = (b['y'] + b['h'] / 2 - cy) / w
    print(f"{sid}: bake die-cut {bw}x{bh} (aspect {bw/bh:.3f}, manifest {aspect:.3f}); food spans x {f0:.4f}..{f1:.4f}, y {g0:.4f}..{g1:.4f}")
    print(f"  w from x {w_from_x:.2f}, from y {w_from_y:.2f}  ->  fit {fit:.4f}, dx {dx:.4f}, dy {dy:.4f}")
