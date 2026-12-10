import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { onError } from "./observability";
import { reportError, reportServerErrors, scrubEvent, scrubText, sentryConfigured, startSentry } from "./sentry";

describe("sentryConfigured", () => {
  test("off without a DSN", () => {
    expect(sentryConfigured({})).toBe(false);
    expect(sentryConfigured({ SENTRY_DSN: "  " })).toBe(false);
  });

  test("off in tests, whatever is set", () => {
    expect(sentryConfigured({ SENTRY_DSN: "https://k@o1.ingest.sentry.io/1", NODE_ENV: "test" })).toBe(false);
  });

  test("on with a DSN", () => {
    expect(sentryConfigured({ SENTRY_DSN: "https://k@o1.ingest.sentry.io/1", NODE_ENV: "production" })).toBe(true);
  });
});

describe("with Sentry off", () => {
  test("startSentry starts nothing and reportError is a no-op", async () => {
    expect(await startSentry({ NODE_ENV: "production" })).toBe(false);
    expect(await startSentry({ SENTRY_DSN: "https://k@o1.ingest.sentry.io/1", NODE_ENV: "test" })).toBe(false);
    expect(() => reportError(new Error("boom"), { source: "test" })).not.toThrow();
  });

  test("the error handler answers as it did", async () => {
    const app = new Hono();
    app.onError(reportServerErrors(onError));
    app.get("/boom", () => {
      throw new Error("boom");
    });
    app.get("/teapot", () => {
      throw new HTTPException(418, { message: "teapot" });
    });
    const originalError = console.error;
    console.error = () => {};
    try {
      const crashed = await app.request("/boom");
      expect(crashed.status).toBe(500);
      expect(await crashed.json()).toMatchObject({ success: false, error: "Internal server error" });
    } finally {
      console.error = originalError;
    }
    const refused = await app.request("/teapot");
    expect(refused.status).toBe(418);
  });
});

describe("scrubbing", () => {
  test("a URL's query string never leaves", () => {
    expect(scrubText("GET https://maps.googleapis.com/maps/api/place?key=AIzaSECRET&q=x failed: 403")).toBe(
      "GET https://maps.googleapis.com/maps/api/place?[query] failed: 403",
    );
  });

  test("an invite token never leaves", () => {
    expect(scrubText("no route for /trips/join/abc123DEF")).toBe("no route for /trips/join/[token]");
    expect(scrubText("no route for /Trips/%6Aoin/abc123DEF")).toBe("no route for /Trips/%6Aoin/[token]");
    expect(scrubText("DELETE /api/trips/t1/%69nvites/tok9 failed")).toBe("DELETE /api/trips/t1/%69nvites/[token] failed");
  });

  test("a relative URL's query string never leaves", () => {
    expect(scrubText("PATCH /instagram_places?id=eq.42&user_id=eq.user_abc failed: 500")).toBe(
      "PATCH /instagram_places?[query] failed: 500",
    );
  });

  test("every string of an event is scrubbed, a rejected object's copy included", () => {
    const event = scrubEvent({
      message: "failed https://x.test/a?key=1",
      exception: { values: [{ value: "at /trips/t1/invites/tok9" }, {}] as { value?: string }[] },
      tags: { path: "/trips/join/tok9" },
      extra: { __serialized__: { url: "/rest/v1/trips?user_id=eq.user_abc", nested: [{ link: "/trips/join/tok9" }], count: 3 } },
    });
    expect(event.message).toBe("failed https://x.test/a?[query]");
    expect(event.exception.values[0].value).toBe("at /trips/t1/invites/[token]");
    expect(event.tags.path).toBe("/trips/join/[token]");
    expect(event.extra.__serialized__).toEqual({
      url: "/rest/v1/trips?[query]",
      nested: [{ link: "/trips/join/[token]" }],
      count: 3,
    });
  });

  test("stack frames are left as they are", () => {
    const frames = [{ filename: "/app/server/src/a.ts?x=1", context_line: 'fetch("/a?b=1")' }];
    const event = scrubEvent({ exception: { values: [{ value: "x", stacktrace: { frames } }] } });
    expect(event.exception.values[0].stacktrace.frames).toEqual([
      { filename: "/app/server/src/a.ts?x=1", context_line: 'fetch("/a?b=1")' },
    ]);
  });

  test("an object that holds itself does not loop", () => {
    const loop: Record<string, unknown> = { url: "/a?b=1" };
    loop.self = loop;
    expect(() => scrubEvent({ extra: loop })).not.toThrow();
  });
});
