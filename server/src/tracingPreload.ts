// Loaded by `bun --preload` ahead of index.ts (the Dockerfile's CMD), so
// tracing is on before any module of the app is evaluated and before the
// server takes a request. Does nothing unless Railway (or anyone) set an
// OTLP endpoint: server/src/tracing.ts.
import { startTracing } from "./tracing";

if (startTracing()) console.log("[tracing] exporting OpenTelemetry traces");
