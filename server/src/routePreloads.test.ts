import { describe, expect, test } from "bun:test";
import { buildRoutePreloadMap, renderRoutePreloadTags, routeKeyForPath, type ViteManifest } from "./routePreloads";

describe("routeKeyForPath", () => {
  test("maps each app route and subroute to its preload key", () => {
    expect(routeKeyForPath("/")).toBe("lim");
    expect(routeKeyForPath("/lab")).toBe("lab");
    expect(routeKeyForPath("/Lab/")).toBe("lab");
    expect(routeKeyForPath("/littlebite")).toBe("littlebite");
    expect(routeKeyForPath("/breathwork")).toBe("breathwork-home");
    expect(routeKeyForPath("/breathwork/session")).toBe("breathwork-session");
    expect(routeKeyForPath("/breathwork/progress")).toBe("breathwork-progress");
    expect(routeKeyForPath("/breathwork/settings")).toBe("breathwork-settings");
    expect(routeKeyForPath("/trips")).toBe("trips-index");
    expect(routeKeyForPath("/trips/new")).toBe("trips-new");
    expect(routeKeyForPath("/trips/join/abc")).toBe("trips-join");
    expect(routeKeyForPath("/trips/seoul-2026/day/day-1")).toBe("trips-workspace");
    expect(routeKeyForPath("/sign-in")).toBe("auth");
    expect(routeKeyForPath("/sign-up")).toBe("auth");
  });
});

describe("buildRoutePreloadMap", () => {
  const manifest: ViteManifest = {
    "index.html": {
      file: "assets/index-aaa.js",
      css: ["assets/index-aaa.css"],
      imports: ["_react.js"],
      isEntry: true,
    },
    "_react.js": { file: "assets/react-aaa.js" },
    "src/App.tsx": {
      file: "assets/App-aaa.js",
      css: ["assets/chat-aaa.css"],
      imports: ["_react.js", "_effect.js"],
    },
    "_effect.js": { file: "assets/effect-aaa.js" },
    "src/pages/Trips/TripsLayout.tsx": {
      file: "assets/TripsLayout-aaa.js",
      css: ["assets/TripsLayout-aaa.css"],
      imports: ["_react.js"],
    },
    "src/pages/Trips/TripsIndex.tsx": {
      file: "assets/TripsIndex-aaa.js",
      imports: ["_react.js"],
    },
    "src/lib/clerkProvider.tsx": {
      file: "assets/clerk-aaa.js",
      imports: ["_react.js"],
    },
  };

  test("excludes entry static closure and includes route-specific JS and CSS", () => {
    const map = buildRoutePreloadMap(manifest);
    const lim = map.get("lim")!;
    expect(lim.modulepreloads).toEqual(["/assets/App-aaa.js", "/assets/effect-aaa.js"]);
    expect(lim.stylePreloads).toEqual(["/assets/chat-aaa.css"]);
    expect(lim.linkHeader).toBe(
      [
        "</assets/index-aaa.css>; rel=preload; as=style; crossorigin",
        "</assets/chat-aaa.css>; rel=preload; as=style; crossorigin",
        "</assets/index-aaa.js>; rel=modulepreload; crossorigin",
        "</assets/App-aaa.js>; rel=modulepreload; crossorigin",
        "</assets/effect-aaa.js>; rel=modulepreload; crossorigin",
      ].join(", "),
    );

    const tags = renderRoutePreloadTags(lim);
    expect(tags).toContain('<link rel="preload" as="style" crossorigin href="/assets/chat-aaa.css" />');
    expect(tags).toContain('<link rel="modulepreload" crossorigin href="/assets/App-aaa.js" />');
  });

  test("combines layout, page, and clerk roots for /trips", () => {
    const map = buildRoutePreloadMap(manifest);
    const trips = map.get("trips-index")!;
    expect(trips.modulepreloads).toEqual([
      "/assets/TripsLayout-aaa.js",
      "/assets/TripsIndex-aaa.js",
      "/assets/clerk-aaa.js",
    ]);
    expect(trips.stylePreloads).toEqual(["/assets/TripsLayout-aaa.css"]);
  });
});
