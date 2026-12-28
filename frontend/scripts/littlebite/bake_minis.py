"""
Bakes the page's solid foods from the cutouts in sources/: a picture and a relief map each, and the data the page reads.

    python3 scripts/littlebite/bake_minis.py            (from frontend/; needs Pillow, numpy and scipy)

The relief follows the app's own maker: the outline inflates like a pillow, and light and dark within it add the bumps.
"""
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd

HERE = Path(__file__).parent
OUT = HERE / "../../public/littlebite/minis"
DATA = HERE / "../../src/pages/LittleBite/foods.manifest.json"
PICTURE = 400
RELIEF = 128


def relief_of(rgb, alpha):
    h, w = alpha.shape
    k = RELIEF / max(w, h)
    gw, gh = max(16, round(w * k)), max(16, round(h * k))
    small = lambda a: np.asarray(Image.fromarray(a.astype(np.float32)).resize((gw, gh), Image.BILINEAR))
    inside = small(alpha) > 0.5
    depth = nd.distance_transform_edt(inside)
    reach = max(1, np.percentile(depth[inside], 98))
    dome = np.sqrt(1 - (1 - np.clip(depth / (reach * 0.62), 0, 1)) ** 2)
    light = small(rgb.mean(axis=2)) / 255
    broad = nd.gaussian_filter(light, 6)
    span = np.ptp(np.percentile(broad[inside], [5, 95])) or 1
    bump = np.clip((broad - np.percentile(broad[inside], 5)) / span, 0, 1.1)
    fine = light - nd.gaussian_filter(light, 3)
    z = nd.gaussian_filter(dome * (0.78 + 0.22 * bump), 1.2) + dome * fine * 0.14
    dy, dx = np.gradient(z * max(gw, gh) * 0.3)
    n = np.dstack([-dx, dy, np.ones_like(z)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, np.clip(z / 1.15, 0, 1)])


def bake(source):
    name = source.stem
    im = Image.open(source).convert("RGBA")
    im.thumbnail((PICTURE, PICTURE), Image.LANCZOS)
    im.save(OUT / f"{name}.webp", quality=84, method=6)
    pixels = np.asarray(im, np.float32)
    rgb, alpha = pixels[..., :3], pixels[..., 3] / 255
    relief = Image.fromarray((relief_of(rgb, alpha) * 255).round().astype(np.uint8))
    relief.save(OUT / f"{name}-relief.webp", lossless=True, method=6)
    body = rgb[alpha > 0.95]
    chroma, light = np.ptp(body, axis=1), body.mean(axis=1)
    weight = (chroma + 12) * ((light > 35) & (light < 235)) + 0.01
    color = (body * weight[:, None]).sum(0) / weight.sum()
    crumbs = body[np.random.default_rng(1).integers(0, len(body), 5)]
    hexa = lambda c: "#" + "".join(f"{int(np.clip(v, 0, 255)):02x}" for v in c)
    return {"width": im.width, "height": im.height, "color": hexa(color), "crumbs": [hexa(c) for c in crumbs]}


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    foods = {source.stem: bake(source) for source in sorted((HERE / "sources").glob("*.webp"))}
    DATA.write_text(json.dumps(foods, indent=2) + "\n")
