// OpenTelemetry traces (docs/observability.md#traces).
//
// Bun serves with `Bun.serve` and calls out with its own `fetch`, neither of
// which goes through the `node:http` module that OpenTelemetry's Node.js
// auto-instrumentation patches. So the spans are made here: one SERVER span
// per request (`traceRequests`, a Hono middleware), one CLIENT span per
// outgoing `fetch`, and one span per subprocess (yt-dlp, ffmpeg, dev-browser).
//
// Where the spans go is never written in this repository. Railway sets
// OTEL_EXPORTER_OTLP_ENDPOINT, _PROTOCOL, _HEADERS, OTEL_SERVICE_NAME and
// OTEL_SERVICE_VERSION on a service with tracing on, and the exporter reads
// them. Without an endpoint (a laptop, CI, `docker run`) nothing starts and
// every helper below is a pass-through.
import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type Span,
  type TextMapGetter,
  type TextMapSetter,
} from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { isTracingSuppressed, W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { defaultResource, detectResources, envDetector, resourceFromAttributes } from "@opentelemetry/resources";
import {
  AlwaysOnSampler,
  BatchSpanProcessor,
  ParentBasedSampler,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
  type SpanExporter,
} from "@opentelemetry/sdk-trace";
import type { MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
import { redactInviteTokens } from "./observability";

const SCOPE = "anthonyl.im";
const tracer = () => trace.getTracer(SCOPE);

type Env = Record<string, string | undefined>;

/** Whether this process has somewhere to send spans. */
export function tracingConfigured(env: Env = process.env): boolean {
  if (env.OTEL_SDK_DISABLED === "true" || env.OTEL_TRACES_EXPORTER === "none") return false;
  return Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT || env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT);
}

// ── Outgoing calls ───────────────────────────────────────────────────────

const DB_OPERATION: Record<string, string> = {
  GET: "SELECT",
  HEAD: "SELECT",
  POST: "INSERT",
  PATCH: "UPDATE",
  PUT: "UPDATE",
  DELETE: "DELETE",
};

/**
 * The name and attributes of the span for one outgoing request. The query
 * string never leaves the process: Gemini and Google Maps carry their key in
 * it, and a Supabase query carries row ids.
 *
 * The database is Supabase's Postgres, reached through its REST gateway
 * (PostgREST) and not a Postgres driver. A call under `<supabase>/rest/v1/`
 * is therefore described as the database call it is (`db.*`), so a trace
 * shows `SELECT trips` rather than an anonymous GET.
 */
export function describeFetch(
  method: string,
  url: URL,
  supabaseUrl?: string,
): { name: string; attributes: Attributes } {
  const full = `${url.origin}${url.pathname}`;
  const attributes: Attributes = {
    "http.request.method": method,
    "url.full": full,
    "url.scheme": url.protocol.replace(":", ""),
    "server.address": url.hostname,
  };
  if (url.port) attributes["server.port"] = Number(url.port);

  const rest = restPrefix(supabaseUrl);
  if (rest && full.startsWith(rest)) {
    const target = full.slice(rest.length);
    const rpc = target.startsWith("rpc/");
    const operation = rpc ? "CALL" : (DB_OPERATION[method] ?? method);
    const object = decoded((rpc ? target.slice("rpc/".length) : target).split("/")[0]);
    attributes["db.system.name"] = "postgresql";
    attributes["db.system"] = "postgresql";
    attributes["db.namespace"] = "postgres";
    attributes["db.operation.name"] = operation;
    if (object) attributes[rpc ? "db.stored_procedure.name" : "db.collection.name"] = object;
    return { name: object ? `${operation} ${object}` : operation, attributes };
  }
  return { name: `${method} ${url.hostname}`, attributes };
}

/** `<supabase>/rest/v1/`, spelled the way a parsed request URL is (lowercase
 *  host, no default port), or null when the setting is missing or not a URL. */
function restPrefix(supabaseUrl: string | undefined): string | null {
  if (!supabaseUrl) return null;
  try {
    const base = new URL(supabaseUrl);
    return `${base.origin}${base.pathname.replace(/\/+$/, "")}/rest/v1/`;
  } catch {
    return null;
  }
}

/** Describing a request must never be what stops it. */
function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const headerSetter: TextMapSetter<Headers> = {
  set: (headers, key, value) => headers.set(key, value),
};

/**
 * Only another service on Railway's private network is handed the trace
 * context. Every other host is a third party: a `traceparent` header means
 * nothing to it, and on the Instagram CDN it would mark the request as not
 * coming from a browser.
 */
const continuesTrace = (hostname: string) => hostname.endsWith(".railway.internal");

function requestTarget(input: Parameters<typeof fetch>[0], init?: RequestInit): { method: string; url: URL } | null {
  try {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input));
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return { method: (init?.method ?? request?.method ?? "GET").toUpperCase(), url };
  } catch {
    return null;
  }
}

/** `fetch`, with a CLIENT span around each call. The span ends when the
 *  response headers arrive (a streamed body is not timed). */
export function tracedFetch(original: typeof fetch, supabaseUrl?: string): typeof fetch {
  const traced = (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const target = isTracingSuppressed(context.active()) ? null : requestTarget(input, init);
    if (!target) return original(input, init);

    const { name, attributes } = describeFetch(target.method, target.url, supabaseUrl);
    const span = tracer().startSpan(name, { kind: SpanKind.CLIENT, attributes });
    let nextInit = init;
    if (continuesTrace(target.url.hostname)) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      propagation.inject(trace.setSpan(context.active(), span), headers, headerSetter);
      nextInit = { ...init, headers };
    }
    let pending: Promise<Response>;
    try {
      pending = original(input, nextInit);
    } catch (error) {
      failSpan(span, error);
      span.end();
      throw error;
    }
    return pending.then(
      (response) => {
        span.setAttribute("http.response.status_code", response.status);
        if (response.status >= 400) {
          span.setAttribute("error.type", String(response.status));
          span.setStatus({ code: SpanStatusCode.ERROR });
        }
        span.end();
        return response;
      },
      (error) => {
        failSpan(span, error);
        span.end();
        throw error;
      },
    );
  };
  // Bun's fetch carries `preconnect`; keep whatever the original has.
  return Object.assign(traced, original);
}

function failSpan(span: Span, error: unknown): void {
  const name = error instanceof Error ? error.name : "Error";
  span.setAttribute("error.type", name);
  // The message of a failed upstream call can quote its URL, key included.
  span.setStatus({ code: SpanStatusCode.ERROR, message: name });
}

/** `Bun.spawn`, with a span that lasts until the subprocess exits. */
export function tracedSpawn(original: typeof Bun.spawn): typeof Bun.spawn {
  const traced = (...args: unknown[]) => {
    const first = args[0] as string[] | { cmd?: string[] } | undefined;
    const command = Array.isArray(first) ? first[0] : first?.cmd?.[0];
    const executable = String(command ?? "subprocess").split("/").pop() ?? "subprocess";
    const span = tracer().startSpan(`exec ${executable}`, {
      kind: SpanKind.INTERNAL,
      attributes: { "process.executable.name": executable },
    });
    try {
      const proc = (original as (...a: unknown[]) => ReturnType<typeof Bun.spawn>).apply(Bun, args);
      void proc.exited.then(
        (code) => {
          span.setAttribute("process.exit.code", code);
          if (code !== 0) span.setStatus({ code: SpanStatusCode.ERROR });
          span.end();
        },
        (error) => {
          failSpan(span, error);
          span.end();
        },
      );
      return proc;
    } catch (error) {
      failSpan(span, error);
      span.end();
      throw error;
    }
  };
  return traced as typeof Bun.spawn;
}

// ── Incoming requests ────────────────────────────────────────────────────

const headerGetter: TextMapGetter<Headers> = {
  get: (headers, key) => headers.get(key) ?? undefined,
  keys: (headers) => [...headers.keys()],
};

/**
 * One SERVER span per request, continuing the trace Railway's edge started
 * (the W3C `traceparent` header). A streamed answer's span ends when the
 * handler returns the response, not when the stream closes.
 *
 * `/health` without a trace to continue is the in-process watchdog and
 * Railway's deploy check; those would be a trace every few seconds.
 */
export function traceRequests(): MiddlewareHandler {
  return async (c, next) => {
    const headers = c.req.raw.headers;
    if (c.req.path === "/health" && !headers.has("traceparent")) return next();

    const parent = propagation.extract(context.active(), headers, headerGetter);
    const url = new URL(c.req.url);
    const span = tracer().startSpan(
      c.req.method,
      {
        kind: SpanKind.SERVER,
        attributes: {
          "http.request.method": c.req.method,
          "url.path": redactInviteTokens(url.pathname),
          "url.scheme": headers.get("x-forwarded-proto") ?? url.protocol.replace(":", ""),
          "server.address": url.hostname,
        },
      },
      parent,
    );
    try {
      await context.with(trace.setSpan(parent, span), next);
    } catch (error) {
      failSpan(span, error);
      span.end();
      throw error;
    }
    // The pattern, never the path: a span name must not vary per trip. A
    // catch-all ("/*", the static site) names no route.
    const route = routePath(c, -1);
    if (route && !route.endsWith("*")) {
      span.updateName(`${c.req.method} ${route}`);
      span.setAttribute("http.route", route);
    }
    const status = c.res.status;
    span.setAttribute("http.response.status_code", status);
    if (status >= 500) {
      span.setAttribute("error.type", String(status));
      span.setStatus({ code: SpanStatusCode.ERROR });
    }
    span.end();
  };
}

/**
 * Runs background work (an import job, a review) as a trace of its own, so
 * its outgoing calls hang together. Always a new root: the loop that claims
 * a job is often kicked from inside a request, and the job it then picks up
 * (maybe another user's) is no part of that request, nor bound by whether
 * that request was sampled.
 */
export function inSpan<T>(name: string, attributes: Attributes, work: () => Promise<T>): Promise<T> {
  return internalSpan(name, attributes, work, true);
}

export function inChildSpan<T>(name: string, attributes: Attributes, work: () => Promise<T>): Promise<T> {
  return internalSpan(name, attributes, work, false);
}

function internalSpan<T>(name: string, attributes: Attributes, work: () => Promise<T>, root: boolean): Promise<T> {
  return tracer().startActiveSpan(name, { kind: SpanKind.INTERNAL, attributes, root }, async (span) => {
    try {
      return await work();
    } catch (error) {
      failSpan(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}

// ── Start and stop ───────────────────────────────────────────────────────

export interface TracingHandle {
  /** Send what is buffered. Never rejects. */
  flush(): Promise<void>;
  /** Flush, stop exporting and put `fetch` and `Bun.spawn` back. */
  stop(): Promise<void>;
}

/**
 * The batch processor's `forceFlush()` waits only for spans still queued: a
 * batch already handed to the exporter is forgotten. This remembers those, so
 * a flush on SIGTERM also waits for an export that is under way.
 */
export function trackExports(exporter: SpanExporter): SpanExporter & { settled(): Promise<void> } {
  const pending = new Set<Promise<void>>();
  return {
    export(spans: ReadableSpan[], done: Parameters<SpanExporter["export"]>[1]) {
      let finish!: () => void;
      const sent = new Promise<void>((resolve) => (finish = resolve));
      pending.add(sent);
      const settle: typeof done = (result) => {
        pending.delete(sent);
        finish();
        done(result);
      };
      try {
        exporter.export(spans, settle);
      } catch (error) {
        pending.delete(sent);
        finish();
        throw error;
      }
    },
    shutdown: () => exporter.shutdown(),
    forceFlush: () => exporter.forceFlush?.() ?? Promise.resolve(),
    settled: () => Promise.all([...pending]).then(() => {}),
  };
}

let active: TracingHandle | null = null;

/**
 * Starts tracing for this process. Called once, before the app is imported
 * (`server/src/tracingPreload.ts`), so every module sees the traced `fetch`.
 * Returns null, and changes nothing, when there is nowhere to send spans.
 * Tests pass their own exporter.
 */
export function startTracing(opts: { env?: Env; exporter?: SpanExporter } = {}): TracingHandle | null {
  const env = opts.env ?? process.env;
  if (active) return active;
  if (!opts.exporter && !tracingConfigured(env)) return null;

  const protocol = env.OTEL_EXPORTER_OTLP_TRACES_PROTOCOL ?? env.OTEL_EXPORTER_OTLP_PROTOCOL;
  if (!opts.exporter && protocol && protocol !== "http/protobuf") {
    console.warn(`[tracing] OTEL_EXPORTER_OTLP_PROTOCOL is ${protocol}; this server speaks http/protobuf only, so tracing stays off`);
    return null;
  }

  // service.name comes from OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES.
  // OTEL_SERVICE_VERSION is Railway's own variable, not one the SDK reads.
  let resource = defaultResource().merge(detectResources({ detectors: [envDetector] }));
  if (env.OTEL_SERVICE_VERSION && resource.attributes["service.version"] === undefined) {
    resource = resource.merge(resourceFromAttributes({ "service.version": env.OTEL_SERVICE_VERSION }));
  }

  const exporter = trackExports(opts.exporter ?? new OTLPTraceExporter());
  const provider = new TracerProvider({
    resource,
    // The edge decides whether a request is sampled; work with no parent
    // (the background jobs) always is.
    sampler: new ParentBasedSampler({ root: new AlwaysOnSampler() }),
    spanProcessors: [
      opts.exporter ? new SimpleSpanProcessor({ exporter }) : new BatchSpanProcessor({ exporter }),
    ],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);

  const originalFetch = globalThis.fetch;
  const originalSpawn = Bun.spawn;
  globalThis.fetch = tracedFetch(originalFetch, env.SUPABASE_URL ?? env.VITE_SUPABASE_URL);
  Bun.spawn = tracedSpawn(originalSpawn);

  const quiet = (work: Promise<void>) =>
    work.catch((error) => console.warn("[tracing] export failed:", error instanceof Error ? error.message : error));
  active = {
    // A failed flush of the queue must not skip the wait for a batch under way.
    flush: () => quiet(provider.forceFlush().finally(() => exporter.settled())),
    async stop() {
      active = null;
      globalThis.fetch = originalFetch;
      Bun.spawn = originalSpawn;
      await quiet(provider.shutdown());
      trace.disable();
      propagation.disable();
      context.disable();
    },
  };
  return active;
}

/** Sends the spans still buffered; for the shutdown path. */
export function flushTracing(): Promise<void> {
  return active ? active.flush() : Promise.resolve();
}
