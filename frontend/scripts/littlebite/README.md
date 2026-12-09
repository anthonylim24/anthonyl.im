# Little Bite assets

Everything under `public/littlebite/`, `public/og-littlebite.jpg`, and the two JSON files in
`src/pages/LittleBite/foundation/` (`stickers.manifest.json`, `scanOutlines.json`) is generated and committed.
Sources are read from a checkout of the Little Bite app repo (CC0 photos only; see its `Fixtures/photos/CREDITS.md`).
Needs Python 3 with Pillow (with AVIF) and numpy. Rerun from `frontend/`:

```bash
python3 scripts/littlebite/bake_stickers.py --src /path/to/littlebite   # stickers + manifest (about 6 minutes; --only id,id for some)
python3 scripts/littlebite/outlines.py --src /path/to/littlebite        # Scan outlines, photo derivatives, lit cutouts
python3 scripts/littlebite/paper_tile.py                                # paper-light.webp, paper-dark.webp
node scripts/littlebite/og.mjs                                          # og-littlebite.jpg (after the bake; needs Google Fonts)
```
