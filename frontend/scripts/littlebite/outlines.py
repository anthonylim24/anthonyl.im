#!/usr/bin/env python3
"""The Scan section's assets (direction 6.2, 6.4 item 2): outlines, photo derivatives, lit cutouts.

  python3 outlines.py --src /home/user/littlebite --out ../../public/littlebite \
      [--json ../../src/pages/LittleBite/foundation/scanOutlines.json]

Fixtures/replays/croissant.json holds each food's contour, its bounds and its cutout. A food re-shot in the studio
(sources/studio/) is laid over the print, and its outline is traced from that layer's own alpha instead.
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
from lb_common import gauss, catmull_rom_path, contours, rdp_closed, smooth_closed  # noqa: E402

PW, PH = 1024, 771
LABEL_AT = {"croissant": (150, 500), "latte": (690, 490)}


def signed_area(pts):
    x, y = pts[:, 0], pts[:, 1]
    return 0.5 * float((x * np.roll(y, -1) - np.roll(x, -1) * y).sum())


def trace_layer(layer, origin, k, like):
    """The outline of a laid-over layer's alpha in photo px, turning the same way as `like` (the replay's)."""
    solid = np.asarray(layer.getchannel("A")) > 128
    poly, _, _ = max(contours(solid), key=lambda c: c[1])
    p = smooth_closed(poly, 2 * round(k) * 2 + 1)
    p = rdp_closed(p, 0.5 * k)
    p = (p + np.array(origin, dtype=np.float64)) / k
    return p[::-1] if np.sign(signed_area(p)) != np.sign(signed_area(like)) else p


def contact_shadow(layer, k):
    """The soft shadow a food laid on the plate casts, down and to the right (the photo's light is upper left)."""
    alpha = np.asarray(layer.getchannel("A"), dtype=np.float32) / 255
    pad = round(24 * k)
    wide = np.pad(alpha, pad)
    soft = gauss(np.roll(wide, (round(5 * k), round(4 * k)), axis=(0, 1)), 5 * k)[pad:-pad, pad:-pad]
    shade = Image.new("RGBA", layer.size, (38, 26, 16, 0))
    shade.putalpha(Image.fromarray((np.clip(soft, 0, 1) * 0.42 * 255).astype(np.uint8)))
    return shade


# How a studio image is fitted to the replay matte's bounds: stretched to them (it replaces the same object, so it
# must cover it), or scaled inside them keeping its shape (the plate under it is empty in the print).
STUDIO_FIT = {"croissant": "contain", "latte": "stretch"}


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="/home/user/littlebite")
    ap.add_argument("--out", default=os.path.join(here, "../../public/littlebite"))
    ap.add_argument("--json", default=os.path.join(here, "../../src/pages/LittleBite/foundation/scanOutlines.json"))
    args = ap.parse_args()
    os.makedirs(os.path.join(args.out, "scan"), exist_ok=True)
    os.makedirs(os.path.join(args.out, "photos"), exist_ok=True)

    # The photo as printed on the page: the fixture, restored to 2K (same framing, checked by overlay).
    restored = os.path.join(here, "sources", "croissant-photo.jpg")
    print_photo = Image.open(restored).convert("RGB") if os.path.exists(restored) else None

    replay = json.load(open(os.path.join(args.src, "Fixtures/replays/croissant.json")))
    foods = []
    for step in replay["steps"]:
        st = step["event"].get("sticker", {}).get("_0")
        if not st:
            continue
        sid = st["name"].lower()
        pts = np.array([[float(p["x"]) * PW, float(p["y"]) * PH] for p in st["outline"]])
        b = {k: float(v) for k, v in st["bounds"].items()}
        cut = Image.open(io.BytesIO(base64.b64decode(st["png"]))).convert("RGBA")
        bounds = dict(x=round(b["x"] * PW), y=round(b["y"] * PH), w=cut.width, h=cut.height)
        if print_photo is not None:
            # Recut from the restored print: the lit cutout at twice the replay's size, and the sticker source at
            # the print's full size (bake_stickers.py reads it from sources/).
            k = print_photo.width / PW
            box = (round(bounds["x"] * k), round(bounds["y"] * k),
                   round((bounds["x"] + cut.width) * k), round((bounds["y"] + cut.height) * k))
            size = (box[2] - box[0], box[3] - box[1])
            matte = cut.getchannel("A").resize(size, Image.LANCZOS)
            studio = os.path.join(here, "sources", "studio", sid + ".webp")
            if os.path.exists(studio):
                # A studio shot of the food (sources/studio/), laid into the print at the replay matte's bounds. The sticker and the lit cutout are then this layer, so the cut frame swaps like for like.
                x0, y0, x1, y1 = matte.point(lambda v: 255 if v > 128 else 0).getbbox()
                art = Image.open(studio).convert("RGBA")
                if STUDIO_FIT[sid] == "contain":
                    scale = min((x1 - x0) / art.width, (y1 - y0) / art.height)
                    w, h = round(art.width * scale), round(art.height * scale)
                else:
                    w, h = round((x1 - x0) * 1.02), round((y1 - y0) * 1.02)
                art = art.resize((w, h), Image.LANCZOS)
                full = Image.new("RGBA", size, (0, 0, 0, 0))
                full.paste(art, (round((x0 + x1 - w) / 2), round((y0 + y1 - h) / 2)))
                if STUDIO_FIT[sid] == "contain":
                    shade = contact_shadow(full, k)
                    print_photo.paste(shade, box[:2], shade)
                print_photo.paste(full, box[:2], full)
                pts = trace_layer(full, box[:2], k, pts)
            else:
                full = print_photo.crop(box).convert("RGBA")
                full.putalpha(matte)
            full.save(os.path.join(here, "sources", sid + ".webp"), "WEBP", quality=94, method=6, exact=True)
            cut = full.resize((cut.width * 2, cut.height * 2), Image.LANCZOS)
        start = int(np.argmin(((pts - np.array([PW / 2, PH / 2])) ** 2).sum(1)))   # start nearest the centre
        pts = np.roll(pts, -start, axis=0)
        foods.append(dict(id=sid, name=st["name"], d=catmull_rom_path(pts, digits=1), bounds=bounds,
                          labelAt=dict(x=LABEL_AT[sid][0], y=LABEL_AT[sid][1])))
        cut.save(os.path.join(args.out, "scan", f"{sid}-cut.webp"), "WEBP", quality=84, alpha_quality=100, method=6)
    with open(args.json, "w") as fh:
        json.dump(dict(width=PW, height=PH, foods=foods), fh, indent=1)
        fh.write("\n")

    photo = print_photo or Image.open(os.path.join(args.src, "Fixtures/photos/croissant.jpg")).convert("RGB")
    for w in (640, 1024, 1600) if print_photo is not None else (640, 1024):
        im = photo if w == photo.width else photo.resize((w, round(w * PH / PW)), Image.LANCZOS)
        base = os.path.join(args.out, "photos", f"croissant-{w}")
        if features.check("avif"):
            im.save(base + ".avif", "AVIF", quality=55, speed=3)
        im.save(base + ".webp", "WEBP", quality=78, method=6)
        im.save(base + ".jpg", "JPEG", quality=80, optimize=True, progressive=True)
    for f in foods:
        print(f["id"], f["bounds"], len(f["d"]))


if __name__ == "__main__":
    main()
