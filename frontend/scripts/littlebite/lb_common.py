"""Shared helpers for the Little Bite asset scripts (numpy + Pillow only)."""
import math

import numpy as np
from PIL import Image, ImageDraw

# Keep fractional grams from Little Bite’s week fixture until the day is summed.
# id, name, kcal, protein, carbs, fat, meal, tilt, widths
FOODS = [
    ("croissant", "Croissant", 457, 9.234206, 51.576419, 23.648576, "Breakfast", -7, [320, 640, 1040]),
    ("latte", "Latte", 60, 3.935452, 6.092248, 2.254832, "Breakfast", 6, [320, 640, 760]),
    ("pancake", "Pancake", 243, 6.37285, 30.359192, 10.406409, "Breakfast", -5, [320, 640, 960]),
    ("scrambled-eggs", "Scrambled eggs", 105, 7.061835, 1.138093, 7.775794, "Breakfast", 4, [320, 640, 960]),
    ("bacon", "Bacon", 278, 21.481594, 1.091311, 20.562595, "Breakfast", -3, [320, 640, 960]),
    ("chicken-curry", "Chicken curry", 118, 7.157836, 7.224112, 7.157836, "Dinner", 6, [320, 640, 960]),
    ("rice", "Rice", 410, 8.49546, 89.090962, 0.89091, "Dinner", -4, [320, 640, 960]),
    ("beef-noodle-soup", "Beef noodle soup", 423, 25.735356, 47.431951, 14.041736, "Lunch", 5, [320, 640, 960]),
    ("cupcake", "Cupcake", 275, 2.222652, 41.948635, 11.582832, "Snack", -6, [320, 640, 960]),
]
# days, tilt (the first three are the storyboard's -4, +3, -5; neighbours alternate sign)
STREAKS = [(3, -4), (7, 3), (14, -5), (30, 4), (100, -3), (365, 5)]
STREAK_WIDTHS = [200, 400]


# ---------- filters (float32, FFT based: there is no SciPy on the box) ----------

def gauss(a, sigma):
    """Gaussian blur of a 2D float array. The caller keeps a clear margin of 3 sigma (wraps)."""
    if sigma <= 0:
        return a
    h, w = a.shape
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.rfftfreq(w)[None, :]
    k = np.exp(-2 * (math.pi * sigma) ** 2 * (fx * fx + fy * fy)).astype(np.float32)
    return np.fft.irfft2(np.fft.rfft2(a) * k, s=a.shape).astype(np.float32)


def dilate_disc(mask, r):
    """Binary dilation of a bool array by a disc of radius r."""
    if r <= 0:
        return mask
    h, w = mask.shape
    yy = np.fft.fftfreq(h, 1 / h)[:, None]
    xx = np.fft.fftfreq(w, 1 / w)[None, :]
    disc = ((xx * xx + yy * yy) <= r * r).astype(np.float32)
    n = np.fft.irfft2(np.fft.rfft2(mask.astype(np.float32)) * np.fft.rfft2(disc), s=mask.shape)
    return n > 0.5


def smoothstep(x, lo, hi):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


# ---------- contours ----------

_DIRS = [(1, 0), (0, 1), (-1, 0), (0, -1)]  # E, S, W, N on the pixel-corner grid (y down)


def _trace(m, sx, sy):
    """Walk the crack boundary of the piece whose top-left-most pixel is (sx, sy); inside on the right."""
    h, w = m.shape

    def fg(x, y):
        return 0 <= x < w and 0 <= y < h and m[y, x]

    x, y, d = sx, sy, 0
    pts = []
    for _ in range(8 * (w + h) * 8):
        pts.append((x, y))
        dx, dy = _DIRS[d]
        # the two pixels ahead of the corner, right and left of the heading
        if d == 0:
            right, left = (x, y), (x, y - 1)
        elif d == 1:
            right, left = (x - 1, y), (x, y)
        elif d == 2:
            right, left = (x - 1, y - 1), (x - 1, y)
        else:
            right, left = (x, y - 1), (x - 1, y - 1)
        if not fg(*right):
            d = (d + 1) % 4
        elif fg(*left):
            d = (d - 1) % 4
        else:
            x, y = x + dx, y + dy
        if (x, y) == (sx, sy) and d == 0 and len(pts) > 1:
            break
    out = [pts[0]]
    for p in pts[1:]:
        if p != out[-1]:
            out.append(p)
    return out


def contours(mask):
    """Outer contours of every piece of a bool mask: [(polyline on pixel corners, filled area in px)]."""
    m = mask.copy()
    res = []
    for _ in range(4096):
        flat = np.argmax(m)
        if not m.flat[flat]:
            break
        sy, sx = divmod(int(flat), m.shape[1])
        poly = _trace(m, sx, sy)
        im = Image.new("1", (m.shape[1], m.shape[0]), 0)
        if len(poly) >= 3:
            # corner (x, y) is the top-left of pixel (x, y); shift so pixel centres inside are filled
            ImageDraw.Draw(im).polygon([(px - 0.5, py - 0.5) for px, py in poly], fill=1)
        filled = np.array(im, dtype=bool)
        filled[sy, sx] = True
        res.append((poly, int(filled.sum()), filled))
        m &= ~filled
    return res


def holes(mask):
    """Filled masks of the holes of a bool mask (background not connected to the outside)."""
    padded = np.pad(~mask, 1, constant_values=True)
    out = []
    for i, (_, area, filled) in enumerate(contours(padded)):
        if i == 0:
            continue  # the outside, which holds the padded corner
        out.append((area, filled[1:-1, 1:-1]))
    return out


# ---------- curves ----------

def smooth_closed(pts, win):
    """Moving average over a closed polyline (takes the staircase out of a pixel contour)."""
    p = np.asarray(pts, dtype=np.float64)
    if win <= 1:
        return p
    k = np.ones(win) / win
    n = len(p)
    ext = np.concatenate([p[-win:], p, p[:win]])
    return np.stack([np.convolve(ext[:, i], k, mode="same")[win:win + n] for i in (0, 1)], axis=1)


def rdp_closed(pts, eps):
    """Ramer-Douglas-Peucker on a closed polyline: split at the two farthest-apart points first."""
    p = np.asarray(pts, dtype=np.float64)
    n = len(p)
    if n < 8:
        return p
    a = 0
    b = int(np.argmax(((p - p[a]) ** 2).sum(1)))
    a = int(np.argmax(((p - p[b]) ** 2).sum(1)))
    p = np.roll(p, -a, axis=0)
    b = (b - a) % n

    def rdp(seg):
        keep = np.zeros(len(seg), dtype=bool)
        keep[0] = keep[-1] = True
        stack = [(0, len(seg) - 1)]
        while stack:
            i, j = stack.pop()
            if j <= i + 1:
                continue
            d = seg[j] - seg[i]
            ln = math.hypot(*d) or 1e-9
            q = seg[i + 1:j] - seg[i]
            dist = np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) / ln
            k = int(np.argmax(dist))
            if dist[k] > eps:
                keep[i + 1 + k] = True
                stack += [(i, i + 1 + k), (i + 1 + k, j)]
        return seg[keep]

    first = rdp(p[: b + 1])
    second = rdp(np.concatenate([p[b:], p[:1]]))
    return np.concatenate([first[:-1], second[:-1]])


def catmull_rom_path(pts, scale=1.0, digits=4):
    """Closed centripetal Catmull-Rom spline through pts as an SVG path of cubic Beziers."""
    p = np.asarray(pts, dtype=np.float64) * scale
    n = len(p)
    f = lambda v: (f"{v:.{digits}f}".rstrip("0").rstrip(".") if digits else f"{v:.0f}") or "0"
    out = [f"M{f(p[0][0])} {f(p[0][1])}"]
    for i in range(n):
        p0, p1, p2, p3 = p[(i - 1) % n], p[i], p[(i + 1) % n], p[(i + 2) % n]
        d1 = max(math.hypot(*(p1 - p0)), 1e-9) ** 0.5
        d2 = max(math.hypot(*(p2 - p1)), 1e-9) ** 0.5
        d3 = max(math.hypot(*(p3 - p2)), 1e-9) ** 0.5
        b1 = (d1 * d1 * p2 - d2 * d2 * p0 + (2 * d1 * d1 + 3 * d1 * d2 + d2 * d2) * p1) / (3 * d1 * (d1 + d2))
        b2 = (d3 * d3 * p1 - d2 * d2 * p3 + (2 * d3 * d3 + 3 * d3 * d2 + d2 * d2) * p2) / (3 * d3 * (d3 + d2))
        out.append(f"C{f(b1[0])} {f(b1[1])} {f(b2[0])} {f(b2[1])} {f(p2[0])} {f(p2[1])}")
    return "".join(out) + "Z"
