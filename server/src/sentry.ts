// Sentry error reporting (docs/observability.md#sentry). Errors only: the
// traces are OpenTelemetry's (tracing.ts), and Sentry registers no tracer
// provider of its own, so the two do not meet.
//
// Nothing loads without SENTRY_DSN, and never under `bun test`: the SDK is
// imported inside `startSentry`, and every helper below is a no-op until it
// has run. /health never reaches this module.
import type { ErrorHandler } from "hono";
import { logPath, redactInviteTokens } from "./observability";

type Env = Record<string, string | undefined>;
type Sdk = typeof import("@sentry/bun");

let sdk: Sdk | null = null;

/** Whether this process should report to Sentry at all. */
export function sentryConfigured(env: Env = process.env): boolean {
  return Boolean(env.SENTRY_DSN?.trim()) && env.NODE_ENV !== "test";
}

/**
 * The default integrations that only describe an error. Left out: the ones
 * that wrap `Bun.serve`, `fetch` and `node:http` (requests are traced by
 * tracing.ts, and a request's headers and body are not Sentry's to read),
 * console breadcrumbs, sessions, and the unhandled-rejection handler, which
 * index.ts owns.
 */
const INTEGRATIONS = new Set([
  "EventFilters",
  "FunctionToString",
  "LinkedErrors",
  "Dedupe",
  "NodeSystemError",
  "OnUncaughtException",
  "ContextLines",
  "Context",
  "Modules",
]);

const URL_QUERY = /(https?:\/\/[^\s"'?#]+)\?[^\s"']*/gi;

/**
 * An upstream SDK's error message can quote the URL it called, and Gemini and
 * Google Maps carry their key in the query string; an invite token is a key
 * to a trip. Neither leaves the process.
 */
export const scrubText = (value: string) => redactInviteTokens(value.replace(URL_QUERY, "$1?[query]"));

interface ScrubbableEvent {
  message?: string;
  exception?: { values?: { value?: string }[] };
}

/** Scrub every place an error's own words appear in an event. */
export function scrubEvent<E extends ScrubbableEvent>(event: E): E {
  if (event.message) event.message = scrubText(event.message);
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = scrubText(exception.value);
  }
  return event;
}

/** Start reporting. Resolves to whether Sentry is on. */
export async function startSentry(env: Env = process.env): Promise<boolean> {
  if (sdk) return true;
  if (!sentryConfigured(env)) return false;
  const Sentry = await import("@sentry/bun");
  Sentry.init({
    dsn: env.SENTRY_DSN?.trim(),
    // Railway names the environment; a PR environment reports under its own name.
    environment: env.RAILWAY_ENVIRONMENT_NAME || env.NODE_ENV || "development",
    release: env.APP_COMMIT || env.RAILWAY_GIT_COMMIT_SHA || undefined,
    integrations: (defaults) => defaults.filter((integration) => INTEGRATIONS.has(integration.name)),
    // No patching of modules as they load: nothing here listens for it.
    enableRuntimeChannelInjection: false,
    // Unset, each of these collects.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    beforeSend: (event) => scrubEvent(event),
  });
  sdk = Sentry;
  return true;
}

/** Report one error with a few searchable tags. Never throws. */
export function reportError(error: unknown, tags?: Record<string, string>): void {
  if (!sdk) return;
  try {
    sdk.captureException(error, tags ? { tags } : undefined);
  } catch {
    /* reporting a failure must never become a second failure */
  }
}

/**
 * Report what the app's error handler answered with a 500. A 4xx is the
 * caller's mistake and stays out. The tags are the ones the error log line
 * carries, so an issue can be matched to its request.
 */
export const reportServerErrors =
  (handler: ErrorHandler): ErrorHandler =>
  async (error, c) => {
    const response = await handler(error, c);
    if (response.status >= 500) {
      const id = c.get("requestId" as never) as string | undefined;
      reportError(error, { method: c.req.method, path: logPath(c.req.path), ...(id ? { request_id: id } : {}) });
    }
    return response;
  };

/** Send what is still queued, on shutdown. */
export async function flushSentry(timeoutMs = 2_000): Promise<void> {
  await sdk?.flush(timeoutMs).catch(() => false);
}
