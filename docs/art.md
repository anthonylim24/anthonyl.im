# Pre-rendered art

Lim's toy pictures and stage models, BreathFlow's wax seals and the Trips engravings are made offline and committed. Everything that makes them lives in `frontend/art/`; the header of `frontend/art/render.ts` lists each set's source, output and command (run from `frontend/`).

A full toy run is about 25 minutes on an M1 Max; seals take about two. Commit the WebP and mesh files with the change to the scripts that made them.

## Stage models

The format and the build are `export` in `frontend/art/toys.py`. Anything a shader painted in the picture (the beach ball's panels) must be geometry or a spec paint to reach the stage.

## The studio

`frontend/art/studio.py` is the light, shadow catcher and materials both Blender sets share. Its Khronos PBR Neutral tone mapping is there so catalog hexes come out as themselves.

## Working live with Blender MCP

The [Blender MCP](https://github.com/ahujasid/blender-mcp) add-on is the fastest way to iterate on a model. Install `addon.py` in Blender and start its server. Register the MCP server with `uvx blender-mcp`, which gives an agent tools such as `execute_code` and `get_viewport_screenshot`; without them, `art/bmcp.py` talks to the same socket. A snippet imports `studio` and `toys` (or `seals`), reloads them and calls `toys.shoot(key, spec, out, frames=1)` or `seals.seal(spec, out, font)`.

## Drawing with ChatGPT Image

The toy concept sheet `art/concepts/toybox.webp`, which each toy in `toys.py` is modeled after by hand, and the engravings were drawn in the ChatGPT desktop app. The engraving prompts asked for an antique copperplate engraving in pure black ink on pure white, with hatching only and no text, border or color.

The nine skies were drawn as one set in one conversation so their line weight and scale match: an 18th-century almanac weather vignette, one subject centered with a wide white margin, no faces on the sun or clouds. A new sky needs a row in `CODES` (`wmo.ts`), an entry in `SKIES` and its engraving. Below about 3rem the hatching turns to gray, so small rows keep the Lucide glyph.

Two sky treatments were dropped: a second mask that filled each body and cut the lines out of it (the gaps between rain strokes filled in gray and the skies read as cut-out plates), and plain light lines on dark (the negative).

## Home covers

From `frontend/`, run `node art/collection.mjs http://localhost:5173` against Vite to render the Lim, Lab and BreathFlow covers. The script uses Playwright Chromium with reduced motion, a fixed date and an empty profile. Inspect all three frames before committing them. The map in `public/collection/trips.svg` is an illustration. Little Bite's cover comes from its own renderer ([Little Bite assets](../frontend/scripts/littlebite/README.md)).
