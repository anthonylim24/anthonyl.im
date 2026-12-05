import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { resolve } from "path";
import { injectPreviewMeta, stripExistingPreviewMeta } from "./shellMeta";

// The real template, so a change to index.html's head is tested too.
const template = stripExistingPreviewMeta(
  readFileSync(resolve(import.meta.dir, "../../frontend/index.html"), "utf8"),
);
const render = (path: string) => injectPreviewMeta(template, path, "https://anthonyl.im");
const contentOf = (html: string, name: string) =>
  [...html.matchAll(new RegExp(`<meta name="${name}" content="([^"]*)"`, "g"))].map((m) => m[1]);

describe("injectPreviewMeta", () => {
  test("writes the tags straight after <meta charset>, ahead of the route scripts", () => {
    const html = render("/trips");
    const charset = html.search(/<meta charset/i);
    const title = html.indexOf("<title>");
    const firstScript = html.indexOf("<script");
    expect(charset).toBeGreaterThanOrEqual(0);
    expect(title).toBeGreaterThan(charset);
    expect(title).toBeLessThan(firstScript);
    expect(html.indexOf('property="og:image"')).toBeLessThan(firstScript);
    expect(html.match(/<title>/g)).toHaveLength(1);
  });

  test("gives each app its short Home Screen name, once", () => {
    for (const [path, name] of [
      ["/trips", "Trips"],
      ["/trips/tokyo/day/1", "Trips"],
      ["/", "Lim"],
      ["/breathwork/session", "BreathFlow"],
      ["/lab", "anthonyl.im"],
    ] as const) {
      const html = render(path);
      expect(contentOf(html, "apple-mobile-web-app-title")).toEqual([name]);
      expect(contentOf(html, "application-name")).toEqual([name]);
    }
  });

  test("every page links the one Trips manifest, once", () => {
    for (const path of ["/trips", "/trips/new", "/trips/tokyo/day/1", "/", "/lab", "/breathwork"]) {
      const links = [...render(path).matchAll(/<link rel="manifest" href="([^"]*)"/g)].map((m) => m[1]);
      expect(links).toEqual(["/trips.webmanifest"]);
    }
  });

  test("gives Trips its own Home Screen icon, and the other apps the shared one", () => {
    for (const [path, icon] of [
      ["/trips", "/apple-touch-icon-trips.png"],
      ["/trips/tokyo/day/1", "/apple-touch-icon-trips.png"],
      ["/", "/apple-touch-icon.png"],
      ["/breathwork/session", "/apple-touch-icon.png"],
      ["/lab", "/apple-touch-icon.png"],
    ] as const) {
      const links = [...render(path).matchAll(/<link rel="apple-touch-icon"[^>]*href="([^"]*)"/g)].map((m) => m[1]);
      expect(links).toEqual([icon]);
    }
  });

  test("never puts the full page title in the install name", () => {
    expect(contentOf(render("/trips"), "apple-mobile-web-app-title")).not.toContain("Trips — Plan trips on a map");
  });

  test("inserts the request path literally, with no $& expansion", () => {
    const html = render("/trips/$&$'$`");
    expect(html).toContain('content="https://anthonyl.im/trips/$&amp;$&#39;$`"');
    expect(html).toContain('<link rel="canonical" href="https://anthonyl.im/trips/$&amp;$&#39;$`" />');
    expect(html.match(/<title>/g)).toHaveLength(1);
  });

  test("falls back to just inside <head> when there is no charset tag", () => {
    const html = injectPreviewMeta("<html><head><script></script></head></html>", "/", "https://anthonyl.im");
    expect(html.indexOf("<title>")).toBeLessThan(html.indexOf("<script>"));
    expect(html.startsWith("<html><head>\n")).toBe(true);
  });
});
