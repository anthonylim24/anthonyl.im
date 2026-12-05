import { Effect } from "effect"
import { fetchApi } from "@/effect/http"
import { runPromise } from "@/effect/runtime"
import type { ClientEvent } from "./telemetry"

const send = Effect.fn("Telemetry.send")(function* (event: ClientEvent) {
  yield* fetchApi("/api/telemetry", {
    method: "POST",
    keepalive: true,
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify(event),
  })
})

/** Resolves once the server answered, whatever the status; rejects when the request did not get out. */
export function sendClientEvent(event: ClientEvent): Promise<void> {
  return runPromise(send(event))
}
