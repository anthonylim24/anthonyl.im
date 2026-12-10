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
  });

  test("every place an error's words appear is scrubbed", () => {
    const event = scrubEvent({
      message: "failed https://x.test/a?key=1",
      exception: { values: [{ value: "at /trips/t1/invites/tok9" }, {}] },
    });
    expect(event.message).toBe("failed https://x.test/a?[query]");
    expect(event.exception.values[0].value).toBe("at /trips/t1/invites/[token]");
  });
});
