# Little Bite assets

Everything under `public/littlebite/` except the two HTML pages and their stylesheet, plus `public/og-littlebite.jpg`,
`public/collection/littlebite.jpg` and the Little Bite icons, is generated and committed. Run from `frontend/`.
The Python steps need Pillow, numpy and scipy; the two render steps need Vite running and a GPU.

```bash
python3 scripts/littlebite/bake_minis.py                    # public/littlebite/minis, src/pages/LittleBite/foods.manifest.json
node scripts/littlebite/stills.mjs http://localhost:5173    # public/littlebite/stills
node scripts/littlebite/cards.mjs http://localhost:5173     # link preview, icons, home cover, document banners
```

Rerun `stills.mjs` after a change to the renderer, the light or where the creature stands in the opening, or the live
scene will not line up with the still it fades in over.

## Foods

`sources/<food>.webp` are cutouts of food generated with an image model (Nano Banana, 2026-12); the page's footer says so.
To add one, generate it on a flat saturated blue or green ground, cut it with `cut_out.py in.png sources/<id>.webp`, bake,
and give it a row in `FACTS` (`src/pages/LittleBite/foods.ts`).

## The scan

`public/littlebite/scan/` and `src/pages/LittleBite/scan.manifest.json` are one real run of the app's scan prototype on
"Full English Breakfast - Foodilic" by Andy Li (Wikimedia Commons, CC0): the photo, each food it cut out, and the relief it
read from depth. The names, amounts and calories in `content.ts` are what it answered. The butter it found is left out, and
is painted over in the photo, because the packets carry a brand.
