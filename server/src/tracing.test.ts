import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace";
import { Hono } from "hono";
import {
  describeFetch,
  inChildSpan,
  inSpan,
  startTracing,
  traceRequests,
  tracingConfigured,
  trackExports,
  type TracingHandle,
} from "./tracing";

const SUPABASE = "https://abc.supabase.co";

describe("tracingConfigured", () => {
  test("only with an OTLP endpoint, and not when switched off", () => {
    expect(tracingConfigured({})).toBe(false);
    expect(tracingConfigured({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318" })).toBe(true);
    expect(tracingConfigured({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://collector:4318/v1/traces" })).toBe(true);
    expect(tracingConfigured({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://c", OTEL_SDK_DISABLED: "true" })).toBe(false);
    expect(tracingConfigured({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://c", OTEL_TRACES_EXPORTER: "none" })).toBe(false);
  });

  test("without an endpoint nothing starts and fetch is left alone", () => {
    const before = globalThis.fetch;
    expect(startTracing({ env: {} })).toBeNull();
    expect(globalThis.fetch).toBe(before);
  });
});

describe("describeFetch", () => {
  test("drops the query string, which is where the API keys are", () => {
    const { name, attributes } = describeFetch(
      "POST",
      new URL("https://generativelanguage.googleapis.com/v1beta/models/x:generateContent?key=SECRET"),
      SUPABASE,
    );
    expect(name).toBe("POST generativelanguage.googleapis.com");
    expect(attributes["url.full"]).toBe("https://generativelanguage.googleapis.com/v1beta/models/x:generateContent");
    expect(JSON.stringify(attributes)).not.toContain("SECRET");
    expect(attributes["db.system.name"]).toBeUndefined();
  });

  test("a Supabase REST call is the database call it is", () => {
    const select = describeFetch("GET", new URL(`${SUPABASE}/rest/v1/trips?id=eq.42&select=*`), SUPABASE);
    expect(select.name).toBe("SELECT trips");
    expect(select.attributes).toMatchObject({
      "db.system": "postgresql",
      "db.system.name": "postgresql",
      "db.namespace": "postgres",
      "db.operation.name": "SELECT",
      "db.collection.name": "trips",
      "server.address": "abc.supabase.co",
    });
    expect(JSON.stringify(select.attributes)).not.toContain("42");

    expect(describeFetch("PATCH", new URL(`${SUPABASE}/rest/v1/trips?id=eq.1`), SUPABASE).name).toBe("UPDATE trips");
    const rpc = describeFetch("POST", new URL(`${SUPABASE}/rest/v1/rpc/ig_claim_job`), SUPABASE);
    expect(rpc.name).toBe("CALL ig_claim_job");
    expect(rpc.attributes["db.stored_procedure.name"]).toBe("ig_claim_job");
    // The setting is matched the way a URL is parsed, and a path that does
    // not decode still describes (and so still sends) the request.
    expect(describeFetch("GET", new URL(`${SUPABASE}/rest/v1/trips`), "https://ABC.supabase.co:443/").name).toBe("SELECT trips");
    expect(describeFetch("GET", new URL(`${SUPABASE}/rest/v1/a%`), SUPABASE).name).toBe("SELECT a%");
    expect(describeFetch("GET", new URL(`${SUPABASE}/rest/v1/trips`), "not a url").name).toBe("GET abc.supabase.co");
    // Storage and auth are plain HTTP, not the database.
    expect(describeFetch("GET", new URL(`${SUPABASE}/storage/v1/object/x`), SUPABASE).attributes["db.system"]).toBeUndefined();
  });
});

describe("trackExports", () => {
  test("settled waits for an export that has started and not finished", async () => {
    let finish: (() => void) | undefined;
    const tracked = trackExports({
      export: (_spans, done) => void (finish = () => done({ code: 0 })),
      shutdown: async () => {},
    });
    let reported = false;
    tracked.export([], () => void (reported = true));
    let settled = false;
    const waiting = tracked.settled().then(() => void (settled = true));
    await Bun.sleep(5);
    expect(settled).toBe(false);
    finish!();
    await waiting;
    expect(reported).toBe(true);
    await tracked.settled();
  });
});

describe("with tracing on", () => {
  let exporter: InMemorySpanExporter;
  let handle: TracingHandle;
  let upstream: ReturnType<typeof Bun.serve>;
  let seen: Headers[];

  beforeEach(() => {
    seen = [];
    upstream = Bun.serve({
      port: 0,
      fetch(req) {
        seen.push(req.headers);
        return new Response("ok", { status: new URL(req.url).pathname === "/boom" ? 503 : 200 });
      },
    });
    exporter = new InMemorySpanExporter();
    handle = startTracing({ env: {}, exporter })!;
  });
  afterEach(async () => {
    await handle.stop();
    await upstream.stop(true);
  });

  const TRACE = "0af7651916cd43dd8448eb211c80319c";
  const traceparent = `00-${TRACE}-b7ad6b7169203331-01`;

  test("a request continues the edge's trace and its fetch is a child CLIENT span", async () => {
    const app = new Hono();
    app.use("*", traceRequests());
    app.get("/api/trips/:id", async (c) => {
      await fetch(`${upstream.url}v1/thing?key=SECRET`);
      return c.json({ ok: true });
    });
    const res = await app.request("/api/trips/42", { headers: { traceparent } });
    expect(res.status).toBe(200);

    const spans = exporter.getFinishedSpans();
    const server = spans.find((s) => s.kind === SpanKind.SERVER)!;
    const client = spans.find((s) => s.kind === SpanKind.CLIENT)!;
    expect(server.name).toBe("GET /api/trips/:id");
    expect(server.attributes["http.route"]).toBe("/api/trips/:id");
    expect(server.attributes["http.response.status_code"]).toBe(200);
    expect(server.spanContext().traceId).toBe(TRACE);
    expect(server.parentSpanContext?.spanId).toBe("b7ad6b7169203331");
    expect(client.spanContext().traceId).toBe(TRACE);
    expect(client.parentSpanContext?.spanId).toBe(server.spanContext().spanId);
    expect(client.attributes["http.response.status_code"]).toBe(200);
    expect(JSON.stringify(client.attributes)).not.toContain("SECRET");
    // A third party is not handed the trace context.
    expect(seen[0].get("traceparent")).toBeNull();
  });

  test("an invite token never reaches a span, and an unmatched path names no route", async () => {
    const app = new Hono();
    app.use("*", traceRequests());
    app.get("*", (c) => c.text("page"));
    await app.request("/trips/join/s3cret-token", { headers: { traceparent } });
    const [span] = exporter.getFinishedSpans();
    expect(span.name).toBe("GET");
    expect(span.attributes["url.path"]).toBe("/trips/join/[token]");
    expect(span.attributes["http.route"]).toBeUndefined();
  });

  test("an invite token never reaches a span when its path is percent-encoded", async () => {
    const app = new Hono();
    app.use("*", traceRequests());
    app.get("*", (c) => c.text("page"));
    await app.request("/trips/%6aoin/s3cret-token", { headers: { traceparent } });
    const [span] = exporter.getFinishedSpans();
    expect(JSON.stringify(span.attributes)).not.toContain("s3cret-token");
    expect(span.attributes["url.path"]).toBe("/trips/%6aoin/[token]");
  });

  test("a failing upstream and a 500 are marked as errors", async () => {
    const app = new Hono();
    app.use("*", traceRequests());
    app.get("/x", async (c) => {
      await fetch(`${upstream.url}boom`);
      return c.text("no", 500);
    });
    await app.request("/x");
    const spans = exporter.getFinishedSpans();
    expect(spans.map((s) => s.status.code)).toEqual([SpanStatusCode.ERROR, SpanStatusCode.ERROR]);
    expect(spans.find((s) => s.kind === SpanKind.CLIENT)!.attributes["error.type"]).toBe("503");
  });

  test("the watchdog's /health is not traced; one the edge traced is", async () => {
    const app = new Hono();
    app.use("*", traceRequests());
    app.get("/health", (c) => c.text("ok"));
    await app.request("/health");
    expect(exporter.getFinishedSpans()).toHaveLength(0);
    await app.request("/health", { headers: { traceparent } });
    expect(exporter.getFinishedSpans()).toHaveLength(1);
  });

  test("background work and its subprocess share one trace", async () => {
    await inSpan("instagram import", { "job.id": "7" }, async () => {
      await Bun.spawn(["true"]).exited;
      await fetch(`${upstream.url}ok`);
    });
    const spans = exporter.getFinishedSpans();
    const root = spans.find((s) => s.name === "instagram import")!;
    const exec = spans.find((s) => s.name === "exec true")!;
    expect(exec.attributes["process.exit.code"]).toBe(0);
    expect(new Set(spans.map((s) => s.spanContext().traceId)).size).toBe(1);
    expect(exec.parentSpanContext?.spanId).toBe(root.spanContext().spanId);
    expect(spans).toHaveLength(3);
  });

  test("stage spans are children of the worker trace", async () => {
    await inSpan("instagram import", {}, () =>
      inChildSpan("instagram geocode", { "places.count": 2 }, async () => {}));
    const spans = exporter.getFinishedSpans();
    const root = spans.find((span) => span.name === "instagram import")!;
    const geocode = spans.find((span) => span.name === "instagram geocode")!;
    expect(geocode.parentSpanContext?.spanId).toBe(root.spanContext().spanId);
    expect(geocode.attributes["places.count"]).toBe(2);
  });

  test("background work claimed inside a request starts a trace of its own", async () => {
    const app = new Hono();
    app.use("*", traceRequests());
    app.post("/enqueue", async (c) => {
      await inSpan("instagram import", {}, async () => {});
      return c.text("ok");
    });
    await app.request("/enqueue", { method: "POST", headers: { traceparent } });
    const job = exporter.getFinishedSpans().find((s) => s.name === "instagram import")!;
    expect(job.spanContext().traceId).not.toBe(TRACE);
    expect(job.parentSpanContext).toBeUndefined();
  });

  test("stop puts fetch and Bun.spawn back", async () => {
    const traced = globalThis.fetch;
    await handle.stop();
    expect(globalThis.fetch).not.toBe(traced);
    await fetch(`${upstream.url}ok`);
    expect(exporter.getFinishedSpans()).toHaveLength(0);
    handle = startTracing({ env: {}, exporter })!;
  });
});
