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

## `sources/`

Art made for the page, read before the app repo's fixtures:

- `sources/<food>.webp` for seven foods: cutouts generated with an image model (Nano Banana, 2026-12-09) to replace
  the 256 px fixtures. The footer says so. `bake_stickers.py` uses a file here whenever one exists for the id.
- `sources/croissant-photo.jpg`: the sample photo (Andy Li, CC0) restored and regraded by the same model, framing
  unchanged (checked by overlaying it on the fixture), with the croissant taken off its plate.
- `sources/studio/{croissant,latte}.webp`: studio shots of the photo's two foods, by the same model. `outlines.py` lays
  them into the print at the replay matte's bounds (the croissant on the empty plate with a contact shadow, the latte
  over the cup), makes the photo derivatives, the lit cutouts and the Scan outlines from the result, and writes
  `sources/croissant.webp` and `sources/latte.webp`. Run it before the bake.
- After a bake, `python3 scripts/littlebite/register.py` prints the `REGISTER` values for `sections/Scan/timeline.ts`.
