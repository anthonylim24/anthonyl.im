// Rasterises the Trips compass rose (public/favicon-trips.svg) into the install
// icons. macOS only: `sips` draws the SVG. Run from frontend/: bun scripts/trips-icons.ts
import { $ } from "bun";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = readFileSync("public/favicon-trips.svg", "utf8");
const rose = source.match(/<g id="rose">[\s\S]*?<\/g>/)?.[0];
if (!rose) throw new Error("public/favicon-trips.svg has no <g id=\"rose\">");

// Full bleed: the platform cuts the shape. The rose's reach (13 of 16) times
// `scale` stays inside the maskable safe zone, a circle of 0.4 × the size.
const fullBleed = (scale: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#F1F0EB"/>` +
  `<g transform="translate(16 16) scale(${scale}) translate(-16 -16)">${rose}</g></svg>`;
// The favicon's tile without its hairline edge, which only helps at tab size.
const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#F1F0EB"/>${rose}</svg>`;

const icons = [
  { out: "public/icons/trips-192.png", px: 192, svg: tile },
  { out: "public/icons/trips-512.png", px: 512, svg: tile },
  { out: "public/icons/trips-maskable-512.png", px: 512, svg: fullBleed(0.8) },
  { out: "public/apple-touch-icon-trips.png", px: 180, svg: fullBleed(0.86) },
];

const dir = mkdtempSync(join(tmpdir(), "trips-icons-"));
try {
  for (const { out, px, svg } of icons) {
    const sized = svg.replace(/<svg /, `<svg width="${px}" height="${px}" `);
    const file = join(dir, `${px}.svg`);
    await Bun.write(file, sized);
    await $`sips -s format png ${file} --out ${out}`.quiet();
    console.log(out);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
