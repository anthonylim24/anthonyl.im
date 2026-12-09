#!/usr/bin/env python3
"""The Scan section's assets (direction 6.2, 6.4 item 2): outlines, photo derivatives, lit cutouts.

  python3 outlines.py --src /home/user/littlebite --out ../../public/littlebite \
      [--json ../../src/pages/LittleBite/foundation/scanOutlines.json]

Nothing is traced: Fixtures/replays/croissant.json holds each food's contour, its bounds and its cutout.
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
from lb_common import catmull_rom_path  # noqa: E402

PW, PH = 1024, 771
LABEL_AT = {"croissant": (150, 500), "latte": (690, 490)}


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="/home/user/littlebite")
    ap.add_argument("--out", default=os.path.join(here, "../../public/littlebite"))
    ap.add_argument("--json", default=os.path.join(here, "../../src/pages/LittleBite/foundation/scanOutlines.json"))
    args = ap.parse_args()
    os.makedirs(os.path.join(args.out, "scan"), exist_ok=True)
    os.makedirs(os.path.join(args.out, "photos"), exist_ok=True)

    replay = json.load(open(os.path.join(args.src, "Fixtures/replays/croissant.json")))
    foods = []
    for step in replay["steps"]:
        st = step["event"].get("sticker", {}).get("_0")
        if not st:
            continue
        sid = st["name"].lower()
        pts = np.array([[float(p["x"]) * PW, float(p["y"]) * PH] for p in st["outline"]])
        start = int(np.argmin(((pts - np.array([PW / 2, PH / 2])) ** 2).sum(1)))   # start nearest the centre
        pts = np.roll(pts, -start, axis=0)
        b = {k: float(v) for k, v in st["bounds"].items()}
        cut = Image.open(io.BytesIO(base64.b64decode(st["png"]))).convert("RGBA")
        bounds = dict(x=round(b["x"] * PW), y=round(b["y"] * PH), w=cut.width, h=cut.height)
        foods.append(dict(id=sid, name=st["name"], d=catmull_rom_path(pts, digits=1), bounds=bounds,
                          labelAt=dict(x=LABEL_AT[sid][0], y=LABEL_AT[sid][1])))
        cut.save(os.path.join(args.out, "scan", f"{sid}-cut.webp"), "WEBP", quality=84, alpha_quality=100, method=6)
    with open(args.json, "w") as fh:
        json.dump(dict(width=PW, height=PH, foods=foods), fh, indent=1)
        fh.write("\n")

    photo = Image.open(os.path.join(args.src, "Fixtures/photos/croissant.jpg")).convert("RGB")
    for w in (640, 1024):
        im = photo if w == photo.width else photo.resize((w, round(photo.height * w / photo.width)), Image.LANCZOS)
        base = os.path.join(args.out, "photos", f"croissant-{w}")
        if features.check("avif"):
            im.save(base + ".avif", "AVIF", quality=55, speed=3)
        im.save(base + ".webp", "WEBP", quality=78, method=6)
        im.save(base + ".jpg", "JPEG", quality=80, optimize=True, progressive=True)
    for f in foods:
        print(f["id"], f["bounds"], len(f["d"]))


if __name__ == "__main__":
    main()
