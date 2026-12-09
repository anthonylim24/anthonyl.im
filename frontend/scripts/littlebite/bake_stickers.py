#!/usr/bin/env python3
"""Bake the Little Bite stickers (direction 2.4, 6.2, 6.3) and write the manifest.

  python3 bake_stickers.py --src /home/user/littlebite --out ../../public/littlebite \
      [--manifest ../../src/pages/LittleBite/foundation/stickers.manifest.json] [--only croissant,latte]

Per sticker and width W (the die-cut long edge): stickers/{id}/face-{W}.{avif,webp},
lift-{W/2}.webp and one face-{smallest W}.png. Files are the die-cut box plus 10 percent of the
file on every side (file = box / 0.8 on each axis), so face and lift share one box.
"""
import argparse
import base64
import io
import json
import os
import sys

import numpy as np
from PIL import Image, features

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lb_common import (FOODS, STREAKS, STREAK_WIDTHS, catmull_rom_path, contours, dilate_disc, gauss,  # noqa: E402
                       holes, rdp_closed, smooth_closed, smoothstep)

# Per-source tuning of step 2: (alpha blur as a fraction of the food's long edge, erosion likewise).
TUNE = {}
PAD = 0.10
BORDER = 0.055          # of the food's long edge
SS = 2                  # supersampling
INK = np.array([23, 19, 15], dtype=np.float32) / 255
HAVE_AVIF = bool(features.check("avif"))


# ---------- sources ----------

def _rgba(path):
    return np.asarray(Image.open(path).convert("RGBA"), dtype=np.float32) / 255


def _replay(src, name):
    d = json.load(open(os.path.join(src, "Fixtures/replays", name + ".json")))
    out = {}
    for s in d["steps"]:
        st = s["event"].get("sticker", {}).get("_0")
        if st:
            b = {k: float(v) for k, v in st["bounds"].items()}
            out[st["name"]] = (Image.open(io.BytesIO(base64.b64decode(st["png"]))).convert("RGBA"), b)
    return out


def load_source(src, sid, name):
    """-> (rgb HxWx3, alpha HxW, rgb_is_full). rgb_is_full: colour exists outside the alpha too."""
    generated = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sources", sid + ".webp")
    if os.path.exists(generated):
        # Art made for this page (see README): a clean cutout, used in place of the 256 px fixture.
        a = _rgba(generated)
        return a[..., :3], a[..., 3], False
    if sid in ("croissant", "latte"):
        a = _rgba(os.path.join(src, f"App/Assets.xcassets/welcome-{sid}.imageset/{sid}.png"))
        return a[..., :3], a[..., 3], False
    if sid in ("pancake", "scrambled-eggs", "bacon"):
        # Recut from the photo at the replay's bounds with the replay's alpha (6.2).
        cut, b = _replay(src, "pancakes")[name]
        photo = Image.open(os.path.join(src, "Fixtures/photos/pancakes.jpg")).convert("RGB")
        pw, ph = photo.size
        x0, y0 = round(b["x"] * pw), round(b["y"] * ph)
        w, h = round(b["width"] * pw), round(b["height"] * ph)
        crop = np.asarray(photo.crop((x0, y0, x0 + w, y0 + h)), dtype=np.float32) / 255
        alpha = np.asarray(cut.getchannel("A").resize((w, h), Image.BICUBIC), dtype=np.float32) / 255
        return crop, alpha, True
    if sid.startswith("streak-"):
        a = _rgba(os.path.join(src, f"App/Assets.xcassets/{sid}.imageset/{sid}.png"))
        return a[..., :3], a[..., 3], False
    fixture = {"chicken-curry": "chicken-curry-4", "rice": "rice-5",
               "beef-noodle-soup": "beef-noodle-soup-9", "cupcake": "cupcake-3"}[sid]
    a = _rgba(os.path.join(src, "Fixtures/stickers", fixture + ".png"))
    return a[..., :3], a[..., 3], False


# ---------- the bake ----------

def _resize(arr, size, resample):
    """Resize a float array (HxW or HxWxC) channel by channel in 32-bit float."""
    if arr.ndim == 2:
        return np.asarray(Image.fromarray(np.ascontiguousarray(arr, dtype=np.float32), "F").resize(size, resample), dtype=np.float32)
    return np.stack([_resize(arr[..., i], size, resample) for i in range(arr.shape[2])], axis=2)


def _lab(rgb):
    c = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    m = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]], dtype=np.float32)
    xyz = c @ m.T / np.array([0.9505, 1.0, 1.089], dtype=np.float32)
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], axis=2)


def _edge(mask, radius, sigma, ramp_px=1.6):
    """Dilate by a disc, round the result, and return it antialiased (0..1) and as a bool."""
    field = gauss(dilate_disc(mask, radius).astype(np.float32), sigma)
    k = max(sigma, 0.6) * 2.5 / ramp_px
    return np.clip((field - 0.5) * k + 0.5, 0, 1), field > 0.5


def bake(rgb, alpha, rgb_full, W, tune=(0.004, 0.0)):
    """One sticker at die-cut long edge W. -> (face RGBA uint8, lift L uint8, die-cut (w, h), border bool, box)"""
    ys, xs = np.nonzero(alpha > 0.5)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    fh, fw = y1 - y0, x1 - x0
    L = W / (1 + 2 * BORDER) * SS                      # the food's long edge, supersampled
    s = L / max(fw, fh)
    b = BORDER * L
    margin = int(round(b + 0.30 * W * SS))             # border + padding + blur room
    # colour, resized premultiplied so clear pixels do not bleed black in
    a_src = alpha[y0:y1, x0:x1]
    c_src = rgb[y0:y1, x0:x1]
    size = (max(1, round(fw * s)), max(1, round(fh * s)))
    if rgb_full:
        col = _resize(c_src, size, Image.LANCZOS)
        a = _resize(a_src, size, Image.BICUBIC)
    else:
        pm = _resize(c_src * a_src[..., None], size, Image.LANCZOS)
        a = _resize(a_src, size, Image.BICUBIC)
        col = pm / np.maximum(_resize(a_src, size, Image.LANCZOS), 1e-3)[..., None]
    col = np.clip(col, 0, 1)
    a = np.clip(a, 0, 1)
    H, Wc = size[1] + 2 * margin, size[0] + 2 * margin
    A = np.zeros((H, Wc), np.float32)
    A[margin:margin + size[1], margin:margin + size[0]] = a
    C = np.zeros((H, Wc, 3), np.float32)
    C[margin:margin + size[1], margin:margin + size[0]] = col

    # 2. clean the alpha
    clean, erode = tune
    A = smoothstep(gauss(A, clean * L), 0.35, 0.65)
    if erode:
        # pull the cut in: a recut from the photo otherwise carries a rim of the dark plate
        A = smoothstep(gauss(A, erode * L), 0.78, 0.96)
    solid = A > 0.5
    total = int(solid.sum())
    drop = np.zeros_like(solid)
    for _, area, filled in contours(solid):
        if area < 0.04 * total:
            drop |= filled
    fill = np.zeros_like(solid)
    for area, filled in holes(solid & ~drop):
        if area < 0.09 * total:
            fill |= filled
    if drop.any():
        A = A * (1 - np.clip(gauss(dilate_disc(drop, 2 * SS).astype(np.float32), SS), 0, 1))
    if fill.any():
        A = np.maximum(A, np.clip(gauss(dilate_disc(fill, 2 * SS).astype(np.float32), SS) * 1.5, 0, 1))
    solid = A > 0.5
    if not rgb_full:
        # extend colour past the old alpha so the cleaned edge and filled holes have something to show
        w0 = np.zeros((H, Wc), np.float32)
        w0[margin:margin + size[1], margin:margin + size[0]] = (a > 0.6)
        have = w0 > 0
        for sg in (0.004 * L, 0.012 * L, 0.04 * L, 0.12 * L):
            wb = gauss(w0, sg)
            new = (wb > 0.03) & ~have
            if new.any():
                for i in range(3):
                    C[..., i][new] = (gauss(C[..., i] * w0, sg) / np.maximum(wb, 1e-4))[new]
                have |= new
        C = np.clip(C, 0, 1)

    # 3. die-cut edge
    # The border follows a calmer silhouette than the food, so a ragged cut does not ripple the edge.
    calm = gauss(solid.astype(np.float32), 0.015 * L) > 0.5
    edge, border = _edge(calm, b, 0.35 * b)
    edge = np.maximum(edge, A)
    border |= solid
    for area, filled in holes(border):                 # no pinholes inside a border
        if area < 0.09 * border.sum():
            edge = np.maximum(edge, filled.astype(np.float32))
            border |= filled
    hair = max(1.0, W / 320) * SS
    inner, _ = _edge(calm, max(b - hair, 0), 0.35 * b)
    inner = np.minimum(inner, edge)

    # 6. pale foods must not read as holes in the white
    de = np.sqrt(((_lab(C) - np.array([100, 0, 0], np.float32)) ** 2).sum(2))
    # ... but a pale rim (a white plate under the food) is left to join the border instead of ringing it
    inside = smoothstep(gauss(A, 0.025 * L), 0.80, 0.98)
    pale = (np.clip((14 - de) / 6, 0, 1) * inside)[..., None]
    C = C * (1 - pale * (1 - np.array([0.96, 0.94, 0.90], np.float32)))

    face = C * A[..., None] + (1 - A[..., None])       # the food on white stock
    # 4. hairline just inside the outer edge
    hl = np.clip(edge - inner, 0, 1)[..., None] * 0.14
    face = face * (1 - hl) + INK * hl
    # 5. foot
    by, bx = np.nonzero(border)
    top, bot, left, right = by.min(), by.max() + 1, bx.min(), bx.max() + 1
    bh, bw = bot - top, right - left
    ramp = np.clip((np.arange(H, dtype=np.float32) - (top + 0.65 * bh)) / (0.35 * bh), 0, 1)[:, None, None] * 0.06
    face = face * (1 - ramp) + INK * ramp
    # 7. contact shadow under the border
    off = int(round(0.006 * L))
    sh = gauss(np.roll(edge, off, axis=0), 0.008 * L) * 0.30
    out_a = edge + sh * (1 - edge)
    out_c = np.clip((face * edge[..., None] + INK * (sh * (1 - edge))[..., None]) / np.maximum(out_a, 1e-4)[..., None], 0, 1)

    # lift: the border silhouette, dropped and blurred, faded out before the file's edge
    lift = gauss(np.roll(edge, int(round(0.035 * W * SS)), axis=0), 0.035 * W * SS)

    # 8. the padded box: the die-cut box plus PAD of the file on each side
    long_px = max(bw, bh)
    w_out = W if bw >= bh else max(1, round(W * bw / bh))
    h_out = W if bh > bw else max(1, round(W * bh / bw))
    k = 1 / (1 - 2 * PAD)
    cx, cy = (left + right) / 2, (top + bot) / 2
    box = (cx - bw * k / 2, cy - bh * k / 2, cx + bw * k / 2, cy + bh * k / 2)
    fsize = (round(w_out * k), round(h_out * k))

    def crop(arr, size):
        return np.asarray(Image.fromarray(np.ascontiguousarray(arr, dtype=np.float32), "F").resize(size, Image.LANCZOS, box=box), dtype=np.float32)

    pa = np.clip(crop(out_a, fsize), 0, 1)
    pc = np.stack([crop(out_c[..., i] * out_a, fsize) for i in range(3)], axis=2) / np.maximum(pa, 1e-3)[..., None]
    pc = np.where((pa > 0.02)[..., None], np.clip(np.nan_to_num(pc), 0, 1), INK)   # shadow-only pixels are flat ink
    rgba = np.dstack([pc, pa])
    rgba[pa < 1 / 510] = 0
    face_img = Image.fromarray((rgba * 255 + 0.5).astype(np.uint8), "RGBA")

    lsize = (max(1, round(fsize[0] / 2)), max(1, round(fsize[1] / 2)))
    la = np.clip(crop(lift, lsize), 0, 1)
    yy = np.linspace(0, 1, lsize[1], dtype=np.float32)[:, None]
    xx = np.linspace(0, 1, lsize[0], dtype=np.float32)[None, :]
    win = lambda t: smoothstep(np.minimum(t, 1 - t), 0.0, 0.035)
    la = la * win(yy) * win(xx)
    lift_img = Image.fromarray((la * 255 + 0.5).astype(np.uint8), "L")
    return face_img, lift_img, (w_out, h_out), border, (left, top, right, bot), long_px


def outline_path(border, box):
    """The kiss-cut outline of the baked border, in a 0..1 by 0..(h/w) box (6.4 item 1)."""
    left, top, right, bot = box
    scale = 1 / (right - left)
    parts = []
    for poly, area, _ in contours(border):
        if area < 0.002 * border.sum():
            continue
        p = smooth_closed(poly, 4 * SS + 1)
        p = rdp_closed(p, 1.2 * SS)
        p = (p - np.array([left, top])) * scale
        parts.append(catmull_rom_path(p))
    return "".join(parts)


def save_face(img, base, png):
    os.makedirs(os.path.dirname(base), exist_ok=True)
    img.save(base + ".webp", "WEBP", quality=82, alpha_quality=90, method=6, exact=False)
    if HAVE_AVIF:
        img.save(base + ".avif", "AVIF", quality=60, subsampling="4:4:4", speed=3)
    if png:
        img.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG).save(base + ".png", optimize=True)


def save_lift(img, path):
    rgba = Image.merge("RGBA", (Image.new("L", img.size, 0),) * 3 + (img,))
    rgba.save(path, "WEBP", quality=40, alpha_quality=70, method=6)


def main():
    ap = argparse.ArgumentParser()
    here = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--src", default="/home/user/littlebite")
    ap.add_argument("--out", default=os.path.join(here, "../../public/littlebite"))
    ap.add_argument("--manifest", default=os.path.join(here, "../../src/pages/LittleBite/foundation/stickers.manifest.json"))
    ap.add_argument("--only", default="")
    args = ap.parse_args()
    only = set(filter(None, args.only.split(",")))

    entries = []
    for sid, name, kcal, p, c, f, meal, tilt, widths in FOODS:
        entries.append(dict(id=sid, name=name, tilt=tilt, widths=widths, kcal=kcal, protein=p, carbs=c, fat=f, meal=meal))
    for days, tilt in STREAKS:
        entries.append(dict(id=f"streak-{days}", name=f"{days} day streak", tilt=tilt, widths=STREAK_WIDTHS))

    try:
        old = json.load(open(args.manifest)).get("stickers", {})
    except (OSError, ValueError):
        old = {}
    stickers = {}
    for e in entries:
        sid = e["id"]
        if only and sid not in only:
            if sid in old:
                stickers[sid] = old[sid]
            continue
        rgb, alpha, full = load_source(args.src, sid, e["name"])
        meta = None
        for W in sorted(e["widths"], reverse=True):
            face, lift, (w, h), border, box, _ = bake(rgb, alpha, full, W, TUNE.get(sid, (0.004, 0.0)))
            d = os.path.join(args.out, "stickers", sid)
            save_face(face, os.path.join(d, f"face-{W}"), png=(W == min(e["widths"])))
            save_lift(lift, os.path.join(d, f"lift-{W // 2}.webp"))
            if meta is None:
                meta = dict(id=sid, name=e["name"], w=w, h=h, pad=PAD, widths=e["widths"],
                            outline=outline_path(border, box), tilt=e["tilt"])
                for k in ("kcal", "protein", "carbs", "fat", "meal"):
                    if k in e:
                        meta[k] = e[k]
            print(f"{sid} {W}: die-cut {w}x{h}, file {face.size[0]}x{face.size[1]}", flush=True)
        stickers[sid] = meta
    manifest = dict(version=1, avif=HAVE_AVIF, png=True, stickers=stickers)
    with open(args.manifest, "w") as fh:
        json.dump(manifest, fh, indent=1)
        fh.write("\n")


if __name__ == "__main__":
    main()
