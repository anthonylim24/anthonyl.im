# Rendering review, December 2026

The five interactive surfaces have different bottlenecks. Lim shades a moving translucent body over a reflective floor. BreathFlow composites a full sheet of paint. Trips draws geometry at city scale, Lab processes the whole viewport, and Little Bite draws overlapping pieces of vinyl. This pass keeps the existing renderers and lazy boundaries. It adds no downloaded art, dependencies or post-processing passes.

## What changed

### Lim

The shape-matching jelly, articulated face, instanced ball pit, miniature bodies and catalog toys already share a studio rig. The floor map estimates bounce, contact shade and transmitted light even for off-screen objects. The High setting adds ambient occlusion, reflections and temporal antialiasing. See [Lim's scene notes](lim.md#scene-and-runtime-notes) for the quality ladder and idle scheduling.

The pupil now sits over a honey crescent and curved iris fibres. The scattering band uses optical depth relative to body size so miniature jellies keep a translucent edge. A second band around the key's internal focus follows the refracted exit normal. The rug carries a running stitch that fades as the hem becomes too small to resolve. Narrow headers omit the subtitle that clipped beside the four controls.

The three refraction taps share one sine and cosine pair. The floor mesh ends at the opacity cutoff, avoiding shading and depth writes beyond it. The reflection upsampler checks the material mask before reading the blur, depth and four weighted samples. Explicit mip levels keep these reads valid when neighbouring pixels take different branches.

### BreathFlow

The cat and yarn deform in the existing solver. The phase engine still controls the chest, head and expression. Home and practice share the same material. The WebGPU fluid simulation, dried WebGL wash, reduced-motion poses and painted fallback remain separate from the phase clock.

In wet paint, each shared cell face uses the thinner side's water depth for diffusion. Advection and diffusion together move at most a quarter of the cell per face. Heavy pigment settles into the same cotton valleys shaded by the composite, while the glaze stays mobile. Whisker tips bend behind the roots. Tide and Drone use the rate and direction of breath changes for their bright layer. Rain stays steady and skips breath polling.

The chest wash splits into a fan of fine tips that fade on small screens. Short ink strokes define the cheeks and toes. A loose end follows the yarn ball as a 19-knot strand with fixed 120 Hz steps, paper friction and a resting curl. A single tapered strip carries it through the same paint composite. Reduced motion poses it at rest. Without a live canvas the paper cat uses the same breath amplitude for the chest and head, with the SVG progress stroke during practice. The play hint waits for the toy to become interactive. The flank strokes follow the undeformed body and the rings follow the tail's length. The iris picks up reflected paper light under the pupil. Each fragment evaluates one eye and three whiskers, with the window reflection on the same side of both eyes. The composite evaluates both day and moonlight optics only during a theme change. Once within 0.0001 of the target, the blend settles exactly at the endpoint.

### Trips

MapLibre draws the globe and the chart from vector tiles. Street-level extrusions now take warmer day light and cooler night light as the camera zooms in. Elevated bases rise at the same rate as roofs. Stronger street labels and halos help keep names legible across lit and shaded facades.

In Fly the day, the sky scatters light toward the selected hour's sun or moon. It draws at the far plane after opaque geometry so covered fragments can fail the depth test early. The first selected stop and subsequent time edits update the light. Google imagery keeps its baked shadows and anisotropic filtering. A shared colour multiplier grades both cached and newly streamed tiles. When switching stops, sky, fog, tile colour and light direction ease together for 900 ms. Reduced motion sets them immediately. The camera inherits the chart’s bearing and pitch when available, opens its pitch at cruise and sweeps into turns. The selected stop has a raised north compass and a timed nameplate. At recognised stops, a small enamel model sits on the stem. The hall, grove, shop, inn and tower are category symbols. They share one material, cost one draw for the selected pin and are released with the scene. Disconnected line segments batch route legs by emphasis, so the overview costs three route draws and selection at most five, regardless of stop count.

Stop footprints now share one instanced plane and a derivative-filtered distance field for the centre, ring and paper edge. The buffer grows when needed and survives moves to shorter days. Its replacement and final disposal are covered by a unit test. The optional glass wallpaper remains a one-shot WebGL image that releases its context.

### Lab, Little Bite and Home

When the Lab renderer is unavailable or lost, the painted card holds a still of the glass from the project index and hides the drag hint. Lab's glass drop and satellites catch the same moving window on their deformed normals. Four octaves of ink noise now run in a band around the scroll transition. A folded ink surface displaces at the vertices and fine contours resolve at the pixels. A tapered sheet of pigment curls around it in the transmission pass. The drop projects a shadow and a broken crescent of concentrated light onto the ridged card.

Little Bite keeps the baked cutouts, flat quad and subdivided curl. The backing shows short fibres and a trace of the reversed print. Two warm strips bend around the ink relief, which uses the same four samples as the bevel. The shader skips four bevel samples where the roll has turned away. The renderer skips the back draw when even the farthest padded corner cannot turn past 90 degrees. The other page folds and stamps remain DOM artwork.

The static home page displays five illustrated covers without JavaScript. Three are small stills from the live scenes. See [Home covers](art.md#home-covers) to render them. The cover tilt respects reduced motion.

## Measurements

Baseline was e28463d4. Chromium on Apple M1 Max, 1280 × 800, device pixel ratio 1, development servers, baseline → branch → branch → baseline. WebGPU timestamp queries bracketed render and compute passes. Each value is one run's median elapsed time from the earliest pass start to the latest pass end in a frame. The 3.2 second samples started 3.5 seconds after the canvas appeared or Lim became live. Passes can overlap, so their durations cannot be added.

| Scene | Baseline runs, ms | Changed runs, ms | Passes per sampled frame |
| --- | --- | --- | --- |
| Lim, High, starter toys | 6.09 / 6.10 | 5.67 / 5.74 | 13 |
| BreathFlow home, day | 1.64 / 1.67 | 1.57 / 1.68 | 4 |
| Lab hero, top of page | 4.01 / 3.96 | 3.27 / 3.19 | 25 |

BreathFlow's ranges overlap. These short samples measure active GPU work on one laptop. They do not establish a phone frame rate, startup time or battery saving. The existing scripts in frontend/scripts cover longer Lim and BreathFlow scenarios.

The four-stop Lisbon fixture in the local model city drew 22 calls before and 15 after, with all three legs visible. The eight footprint draws became one. The absolute count depends on the ground and visible legs. The MapLibre check used real Manhattan vector tiles. The Fly the day check used the procedural ground without a Google key, so production tile streaming and imagery remain unmeasured. Little Bite was checked during a peel without a GPU timing claim.

## Repeating the scene checks

From `frontend`, start Vite with `bun run dev`. Run on the same machine and with the same viewport for baseline and candidate. Choose a separate directory for each capture.

```sh
node scripts/scene-check.mjs --out test-results/before
node scripts/scene-check.mjs --out test-results/after --baseline test-results/before --enforce
node scripts/scene-check.mjs --phone --out test-results/phone
```

Supply scene names such as `lim breath` to limit a run. The default includes `lab`, `vinyl` and a local `trips` fixture with 24 synthetic stops. Use `--url` for another Vite origin. The Trips fixture needs the development modules and model ground. The other scenes can run against previews.

The JSON records the viewport, canvas backing sizes and sample counts. The active run measures WebGPU timestamp spans across synchronous passes or WebGL draw calls per active frame. The visual run compares fixed-clock, reduced-motion screenshots except for vinyl, where the interactive canvas needs motion enabled. A change to more than 1.5% of pixels with summed RGB difference above 90 fails the comparison. Check intentional changes visually before replacing a baseline.

With `--enforce`, p95 limits are 12 ms for Lim, 8 ms for BreathFlow and 10 ms for Lab. Vinyl has a 36-draw limit and the selected route has 12. These are review budgets for the reference laptop. Missing GPU samples fail enforcement. For devices without timestamp queries, omit enforcement and keep the report with the images. `--phone` emulates 390 × 844 at 2× on the host GPU. Use `--cdp` with a connected Chromium test browser endpoint and a reachable test origin for measurements on hardware. The runner opens fresh contexts.

At runtime Lim and Lab sample WebGPU queue completion every fifth frame with at most one outstanding request. Queue latency includes waiting and callback delay. Lab steps down only with both sustained slow frames and queue pressure. Six windows with spare capacity allow a smaller step upward, bounded by the original pixel ratio.
