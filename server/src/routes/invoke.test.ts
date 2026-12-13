import { test, expect, describe, mock, beforeEach, afterEach } from "bun:test";
import { Hono } from "hono";

// Build a fake async-iterable of Groq chunks
function fakeGroqStream(contents: string[]) {
  return {
    [Symbol.asyncIterator]: async function* () {
      for (const text of contents) {
        yield { choices: [{ delta: { content: text } }] };
      }
    },
  };
}

let lastGroqMessages: { role: string; content: string }[] = [];
let groqCalls = 0;
let groqFails = false;
let groqReply = ["Hello", " world"];
let lastGroqSignal: AbortSignal | undefined;

// We mock groq-sdk before importing invoke so the module picks up the mock.
mock.module("groq-sdk", () => {
  return {
    default: class MockGroq {
      chat = {
        completions: {
          create: async (args: { messages: { role: string; content: string }[] }, opts?: { signal?: AbortSignal }) => {
            groqCalls++;
            lastGroqSignal = opts?.signal;
            if (groqFails) throw new Error("groq 503");
            lastGroqMessages = args.messages;
            return fakeGroqStream(groqReply);
          },
        },
      };
    },
  };
});

// Import invoke AFTER mock is set up
const { default: invoke } = await import("./invoke");

/** A request body that never says how long it is, 64 MB of spaces handed out as asked for. */
function hugeBody() {
  const chunk = new Uint8Array(256 * 1024).fill(0x20);
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= 64 * 1024 * 1024) return controller.close();
      pulled += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
  return { stream, pulled: () => pulled };
}

function makeApp() {
  return new Hono().route("/api/invoke", invoke);
}

// These tests mean "Gemini and Jev are not configured, so the mocked Groq
// answers". The route reads both keys from process.env per request, and Bun
// fills that from the repo's .env, so on a machine with GEMINI_API_KEY the
// route would ask the real Gemini (and, with a world, the real Jev) instead.
// Clear them for each test, and fail any test that still reaches the network:
// the Groq fallback would otherwise swallow a stray call and stay green.
const MODEL_KEYS = ["GEMINI_API_KEY", "JEV_API_KEY"] as const;
const savedKeys = MODEL_KEYS.map((key) => [key, process.env[key]] as const);
const realFetch = globalThis.fetch;
let outbound: string[] = [];

beforeEach(() => {
  for (const key of MODEL_KEYS) delete process.env[key];
  outbound = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    outbound.push(url);
    throw new TypeError(`unexpected network call in invoke.test.ts: ${url}`);
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of savedKeys) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  expect(outbound).toEqual([]);
});

describe("POST /api/invoke", () => {
  test("missing prompt returns 400", async () => {
    const res = await makeApp().request("/api/invoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [] }),
    });
    expect(res.status).toBe(400);
  });

  test("oversize messages array (41 entries) returns 400", async () => {
    const messages = Array.from({ length: 41 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: "hi",
    }));
    const res = await makeApp().request("/api/invoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "hello", messages }),
    });
    expect(res.status).toBe(400);
  });

  test("a body past what the schema allows is refused without being read to the end", async () => {
    const body = hugeBody();
    const res = await makeApp().request("/api/invoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body.stream,
      duplex: "half",
    } as RequestInit);
    expect(res.status).toBe(413);
    expect(body.pulled()).toBeLessThan(4 * 1024 * 1024);
    const declared = await makeApp().request("/api/invoke", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": String(64 * 1024 * 1024) },
      body: "{}",
    });
    expect(declared.status).toBe(413);
  });

  test("the largest request the schema allows still gets through", async () => {
    // Every turn at the cap, in characters JSON spells with six bytes each.
    const long = "\u0001".repeat(8_000);
    const messages = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content: long }));
    const res = await makeApp().request("/api/invoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: long, messages, world: { items: Array(14).fill("\u0001".repeat(32)), place: "\u0001".repeat(32), weather: "\u0001".repeat(16) } }),
    });
    expect(res.status).toBe(200);
    await res.text();
  });

  test("happy path streams data: chunks ending with [DONE]", async () => {
    const res = await makeApp().request("/api/invoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "say hi" }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain(`data: ${JSON.stringify("Hello")}`);
    expect(text).toContain(`data: ${JSON.stringify(" world")}`);
    expect(text).toContain("data: [DONE]");
  });

  const systemFor = async (body: unknown) => {
    const res = await makeApp().request("/api/invoke", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    await res.text();
    return { status: res.status, system: lastGroqMessages.find((m) => m.role === "system")?.content ?? "" };
  };

  test("the toy world rides along only when the page sends it", async () => {
    const plain = await systemFor({ prompt: "who is he?" });
    expect(plain.system).not.toContain("@@world");
    const withWorld = await systemFor({ prompt: "give him a kite", world: { items: ["ball"], place: "beach", weather: "rain" } });
    expect(withWorld.status).toBe(200);
    expect(withWorld.system.startsWith(plain.system)).toBe(true);
    expect(withWorld.system).toContain("@@world");
    expect(withWorld.system).toContain('{"items":["ball"],"place":"beach","weather":"rain"}');
    const noScene = await systemFor({ prompt: "give him a kite", world: { unavailable: true } });
    expect(noScene.system).not.toContain('"ops"');
    expect(noScene.system).toContain("isn't up right now");
  });

  test("bounds the world it is sent", async () => {
    const items = [...Array(12).fill("apple"), "hoop", "goal"];
    const full = await systemFor({ prompt: "x", world: { items, place: "studio" } });
    expect(full.status).toBe(200);
    expect(full.system).toContain(JSON.stringify(items));
    expect((await systemFor({ prompt: "x", world: { items: [...items, "bean"], place: "studio" } })).status).toBe(400);
    expect((await systemFor({ prompt: "x", world: { items: ["a".repeat(33)], place: "studio" } })).status).toBe(400);
    expect((await systemFor({ prompt: "x", world: { items: [], place: "p".repeat(33) } })).status).toBe(400);
  });

  test("a Groq open failure is an SSE error event, not a JSON 500", async () => {
    groqFails = true;
    try {
      const res = await makeApp().request("/api/invoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "say hi" }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      const text = await res.text();
      expect(text).toContain('data: {"error":');
      expect(text).not.toContain("[DONE]");
    } finally {
      groqFails = false;
    }
  });

  test("passes the request's abort signal to Groq", async () => {
    await (await makeApp().request("/api/invoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "say hi" }),
    })).text();
    expect(lastGroqSignal).toBeInstanceOf(AbortSignal);
  });

  describe("when Gemini answers with no text", () => {
    const sse = (events: unknown[]) =>
      new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
    const blocked = { promptFeedback: { blockReason: "SAFETY" } };
    const said = (text: string) => ({ candidates: [{ content: { parts: [{ text }] } }] });

    async function askWithGemini(events: unknown[]) {
      process.env.GEMINI_API_KEY = "test-key";
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("generativelanguage.googleapis.com")) return sse(events);
        outbound.push(url);
        throw new TypeError(`unexpected network call in invoke.test.ts: ${url}`);
      }) as unknown as typeof fetch;
      const res = await makeApp().request("/api/invoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "hello" }),
      });
      return res.text();
    }

    test("a blocked or empty answer is answered by Groq instead", async () => {
      const before = groqCalls;
      for (const events of [[blocked], [], [said("")]]) {
        const text = await askWithGemini(events);
        expect(text).toContain(`data: ${JSON.stringify("Hello")}`);
        expect(text).toContain("data: [DONE]");
      }
      expect(groqCalls).toBe(before + 3);
    });

    test("a Gemini answer with text never reaches Groq", async () => {
      const before = groqCalls;
      const text = await askWithGemini([said("Hi "), said("there")]);
      expect(text).toContain(`data: ${JSON.stringify("Hi ")}`);
      expect(text).toContain(`data: ${JSON.stringify("there")}`);
      expect(groqCalls).toBe(before);
    });

    test("an error inside Gemini's stream is never passed off as a finished answer", async () => {
      const overloaded = { error: { code: 503, message: "The model is overloaded.", status: "UNAVAILABLE" } };
      const before = groqCalls;
      // Before any text: Groq answers instead.
      const early = await askWithGemini([overloaded]);
      expect(early).toContain(`data: ${JSON.stringify("Hello")}`);
      expect(groqCalls).toBe(before + 1);
      // After some text: the visitor is told the answer broke off.
      const late = await askWithGemini([said("Half an "), overloaded]);
      expect(late).toContain(`data: ${JSON.stringify("Half an ")}`);
      expect(late).toContain('data: {"error":');
      expect(late).not.toContain("[DONE]");
      expect(groqCalls).toBe(before + 1);
    });

    test("when Groq has nothing to say either, the visitor gets the error event, not a blank reply", async () => {
      groqReply = [];
      try {
        const text = await askWithGemini([blocked]);
        expect(text).toContain('data: {"error":');
        expect(text).not.toContain("[DONE]");
      } finally {
        groqReply = ["Hello", " world"];
      }
    });
  });

  describe("routing with Jev", () => {
    const world = { items: [], place: "studio" };
    const sse = (text: string) =>
      new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });

    /** Jev answers `route` only once `jevMayAnswer` resolves; every Gemini call is recorded. */
    async function ask(route: "anthony" | "jelly") {
      process.env.GEMINI_API_KEY = "test-key";
      process.env.JEV_API_KEY = "test-jev";
      const calls: { model: string; signal?: AbortSignal | null; beforeJev: boolean }[] = [];
      let jevAnswered = false;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("typesafe.ai")) {
          await Bun.sleep(5);
          jevAnswered = true;
          return Response.json({ answers: { intent: { choice: route, probabilities: { jelly: route === "jelly" ? 0.9 : 0.1 } } } });
        }
        const model = /models\/([\w.-]+):/.exec(url)?.[1];
        if (model) {
          calls.push({ model, signal: init?.signal, beforeJev: !jevAnswered });
          return sse(`from ${model}`);
        }
        outbound.push(url);
        throw new TypeError(`unexpected network call in invoke.test.ts: ${url}`);
      }) as unknown as typeof fetch;
      const res = await makeApp().request("/api/invoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "hello", world }),
      });
      return { text: await res.text(), calls };
    }

    test("regular chat is asked without waiting for Jev, once", async () => {
      const { text, calls } = await ask("anthony");
      expect(calls).toEqual([expect.objectContaining({ model: "gemini-4-hydrogen", beforeJev: true })]);
      expect(text).toContain(`data: ${JSON.stringify("from gemini-4-hydrogen")}`);
    });

    test("a jelly order drops the regular request and is answered by Neon alone", async () => {
      const { text, calls } = await ask("jelly");
      expect(calls.map((c) => c.model)).toEqual(["gemini-4-hydrogen", "gemini-4-neon"]);
      expect(calls[0].signal?.aborted).toBe(true);
      expect(text).toContain(`data: ${JSON.stringify("from gemini-4-neon")}`);
      expect(text).not.toContain("from gemini-4-hydrogen");
    });
  });

  test("does not fall back to Groq when the visitor already left", async () => {
    const before = groqCalls;
    const res = await makeApp().request("/api/invoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "say hi" }),
      signal: AbortSignal.abort(),
    });
    await res.text().catch(() => "");
    expect(groqCalls).toBe(before);
  });
});
