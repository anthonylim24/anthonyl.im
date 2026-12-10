import { test, expect } from "bun:test";
import { Hono } from "hono";
import { createPosthogProxy, POSTHOG_PROXY_PATH } from "./posthogProxy";

function proxiedApp(answer: () => Promise<Response> = async () => new Response("{}", { status: 200 })) {
  const calls: { url: string; init: RequestInit }[] = [];
  const app = new Hono();
  app.all(`${POSTHOG_PROXY_PATH}/*`, createPosthogProxy({
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return answer();
    }) as unknown as typeof fetch,
  }));
  return { app, calls };
}

test("sends events to PostHog's US ingest host with their query", async () => {
  const { app, calls } = proxiedApp();
  const res = await app.fetch(new Request(`https://anthonyl.im${POSTHOG_PROXY_PATH}/i/v0/e/?compression=gzip-js&ver=1`, {
    method: "POST",
    headers: { "content-type": "text/plain", cookie: "__session=secret", authorization: "Bearer x" },
    body: "payload",
  }));
  expect(res.status).toBe(200);
  expect(calls[0].url).toBe("https://us.i.posthog.com/i/v0/e/?compression=gzip-js&ver=1");
  const sent = new Headers(calls[0].init.headers);
  expect(sent.get("content-type")).toBe("text/plain");
  expect(sent.get("cookie")).toBeNull();
  expect(sent.get("authorization")).toBeNull();
  expect(await new Response(calls[0].init.body).text()).toBe("payload");
});

test("serves the SDK's scripts and config from the assets host", async () => {
  const { app, calls } = proxiedApp();
  await app.fetch(new Request(`https://anthonyl.im${POSTHOG_PROXY_PATH}/static/posthog-recorder.js?v=1.458.3`));
  await app.fetch(new Request(`https://anthonyl.im${POSTHOG_PROXY_PATH}/array/phc_x/config.js`));
  expect(calls.map((c) => c.url)).toEqual([
    "https://us-assets.i.posthog.com/static/posthog-recorder.js?v=1.458.3",
    "https://us-assets.i.posthog.com/array/phc_x/config.js",
  ]);
  expect(calls[0].init.body).toBeUndefined();
});

test("passes the visitor's address on so PostHog places them, not our server", async () => {
  const { app, calls } = proxiedApp();
  await app.fetch(new Request(`https://anthonyl.im${POSTHOG_PROXY_PATH}/flags/?v=2`, {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.9" },
    body: "{}",
  }));
  expect(new Headers(calls[0].init.headers).get("x-forwarded-for")).toBe("203.0.113.9");
});

test("never passes on PostHog's cookies or stale encoding headers", async () => {
  const { app } = proxiedApp(async () =>
    new Response("ok", { headers: { "set-cookie": "ph=1", "content-encoding": "gzip", "content-type": "application/json" } }),
  );
  const res = await app.fetch(new Request(`https://anthonyl.im${POSTHOG_PROXY_PATH}/flags/`));
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(res.headers.get("content-encoding")).toBeNull();
  expect(res.headers.get("content-type")).toBe("application/json");
});

test("answers 502 when PostHog cannot be reached", async () => {
  const { app } = proxiedApp(async () => {
    throw new Error("down");
  });
  const res = await app.fetch(new Request(`https://anthonyl.im${POSTHOG_PROXY_PATH}/i/v0/e/`, { method: "POST", body: "x" }));
  expect(res.status).toBe(502);
});
