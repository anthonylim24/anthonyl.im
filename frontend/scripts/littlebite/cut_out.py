"""Cuts a generated food off its flat blue or green background: cut_out.py in.png sources/<id>.webp"""
import sys

import numpy as np
from PIL import Image
from scipy import ndimage as nd

SIDE = 900


def cut_out(source, target):
    rgb = np.asarray(Image.open(source).convert("RGB").resize((1024, 1024), Image.LANCZOS), np.float32)
    ground = np.median(np.concatenate([rgb[:12].reshape(-1, 3), rgb[-12:].reshape(-1, 3)]), axis=0)
    unit = ground / np.linalg.norm(ground)
    along = rgb @ unit
    off = np.linalg.norm(rgb - along[..., None] * unit, axis=2)
    # How far a pixel is from any brightness of the ground color.
    alpha = np.clip((off - 34) / 46, 0, 1)
    pale = np.clip((rgb.min(axis=2) - 120) / 60, 0, 1)
    dark = along < 0.42 * np.linalg.norm(ground)
    alpha = np.maximum(alpha, np.maximum(pale, dark))
    found = nd.binary_opening(alpha > 0.5, iterations=2)
    # A gap in the food is filled unless it is big and the ground really shows through it.
    holes, n = nd.label(nd.binary_fill_holes(found) & ~found)
    area = np.bincount(holes.ravel(), minlength=n + 1)
    solid = found | ((holes > 0) & (area[holes] < 700))
    lab, n = nd.label(solid)
    size = nd.sum(solid, lab, range(1, n + 1))
    solid = np.isin(lab, 1 + np.flatnonzero(size > size.max() * 0.02))
    distance = nd.gaussian_filter(nd.distance_transform_edt(solid) - nd.distance_transform_edt(~solid), 1.0)
    alpha = np.clip((distance - 1.6) / 1.8 + 0.5, 0, 1)
    # The rim takes its color from just inside, so none of the ground shows.
    deep = (distance > 5) & nd.binary_erosion(found, iterations=2)
    nearest = nd.distance_transform_edt(~deep, return_distances=False, return_indices=True)
    rgb = np.where(deep[..., None], rgb, rgb[nearest[0], nearest[1]])
    ys, xs = np.where(alpha > 0.02)
    box = slice(max(0, ys.min() - 3), ys.max() + 4), slice(max(0, xs.min() - 3), xs.max() + 4)
    out = Image.fromarray(np.dstack([rgb, alpha * 255])[box].round().astype(np.uint8))
    out.thumbnail((SIDE, SIDE), Image.LANCZOS)
    out.save(target, quality=88, method=6)


if __name__ == "__main__":
    cut_out(*sys.argv[1:3])
