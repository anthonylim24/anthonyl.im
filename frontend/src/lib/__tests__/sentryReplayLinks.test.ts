import { describe, expect, it, vi } from "vitest"

const sdkSend = vi.hoisted(() => vi.fn())
vi.mock("@sentry/react", () => ({ makeFetchTransport: () => ({ send: sdkSend, flush: vi.fn() }) }))
vi.mock("../sentryReplayGate", () => ({ onNavigation: vi.fn(), onRouteCommit: vi.fn(), startReplayWhenIdle: vi.fn() }))

import type { makeFetchTransport } from "@sentry/react"

type Envelope = Parameters<ReturnType<typeof makeFetchTransport>["send"]>[0]
import { maskingTransport } from "../sentryClient"
import { maskRecordingLinks, maskReplayEnvelope } from "../sentryReplayLinks"

const TRIP = "https://anthonyl.im/trips/0b6f0a52-7c0e-4f0e-9a43-1f2e3d4c5b6a"
const SHEET = "https://anthonyl.im/assets/index-abc.css"

const element = (tagName: string, attributes: Record<string, string>, childNodes: unknown[] = []) => ({
  type: 2,
  tagName,
  attributes,
  childNodes,
})

/** A recording as rrweb emits it: a snapshot, an added subtree, a changed attribute, a click. */
const recording = () => [
  { type: 4, data: { href: "https://anthonyl.im/trips", width: 1, height: 1 } },
  {
    type: 2,
    data: {
      node: {
        type: 0,
        childNodes: [
          element("html", {}, [
            element("head", {}, [element("link", { rel: "stylesheet", href: SHEET })]),
            element("body", {}, [
              element("a", { href: TRIP, class: "card" }, [{ type: 3, textContent: "*****" }]),
              element("svg", {}, [element("a", { "xlink:href": TRIP })]),
              element("map", {}, [element("AREA", { href: TRIP })]),
            ]),
          ]),
        ],
      },
    },
  },
  { type: 3, data: { source: 0, adds: [{ parentId: 1, node: element("div", {}, [element("a", { href: TRIP })]) }], attributes: [] } },
  { type: 3, data: { source: 0, adds: [], attributes: [{ id: 7, attributes: { href: TRIP, class: "on" } }] } },
  { type: 3, data: { source: 2, type: 2, id: 7 } },
]

const envelope = (payload: unknown): Envelope =>
  [
    { event_id: "r1" },
    [
      [{ type: "replay_event" }, { type: "replay_event", replay_id: "r1" }],
      [{ type: "replay_recording", length: 1 }, payload],
    ],
  ] as unknown as Envelope

describe("maskRecordingLinks", () => {
  it("masks a link's address wherever rrweb writes one, and keeps a stylesheet's", () => {
    const events = recording()
    maskRecordingLinks(events)
    const text = JSON.stringify(events)
    expect(text).not.toContain("0b6f0a52")
    expect(text).toContain(SHEET)
    expect(text).toContain('"class":"card"')
    expect(text).toContain('"class":"on"')
    // The page's own address is the scrubber's to handle, not this pass's.
    expect(text).toContain("https://anthonyl.im/trips")
  })

  it("ignores what is not a recording", () => {
    expect(() => maskRecordingLinks(null)).not.toThrow()
    expect(() => maskRecordingLinks([null, 1, { type: 2 }, { type: 3, data: { source: 0 } }])).not.toThrow()
  })
})

describe("maskReplayEnvelope", () => {
  it("rewrites a text recording and its length, leaving the segment header", () => {
    const payload = `{"segment_id":0}\n${JSON.stringify(recording())}`
    const [, items] = maskReplayEnvelope(envelope(payload)) as unknown as [unknown, [Record<string, unknown>, unknown][]]
    const [header, body] = items[1]
    expect(items[0][0].type).toBe("replay_event")
    expect(body).not.toContain("0b6f0a52")
    expect((body as string).startsWith('{"segment_id":0}\n')).toBe(true)
    expect(header.length).toBe(new TextEncoder().encode(body as string).length)
    expect(() => JSON.parse((body as string).split("\n")[1])).not.toThrow()
  })

  it.each([
    ["compressed", new Uint8Array([1, 2, 3])],
    ["without a header line", "[]"],
    ["not JSON", "{}\nnot json"],
    ["not a list", '{}\n{"a":1}'],
  ])("drops a replay whose recording is %s", (_, payload) => {
    const [, items] = maskReplayEnvelope(envelope(payload))
    expect(items).toEqual([])
  })

  it("passes every other envelope through as it is", () => {
    const error = [{ event_id: "e1" }, [[{ type: "event" }, { message: `see ${TRIP}` }]]] as unknown as Envelope
    expect(maskReplayEnvelope(error)).toBe(error)
  })
})

describe("maskingTransport", () => {
  it("masks before the SDK's transport sends", () => {
    const transport = maskingTransport({} as Parameters<typeof maskingTransport>[0])
    void transport.send(envelope(`{}\n${JSON.stringify(recording())}`))
    expect(JSON.stringify(sdkSend.mock.calls[0][0])).not.toContain("0b6f0a52")
  })
})
