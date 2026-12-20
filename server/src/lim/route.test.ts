import { describe, expect, test } from "bun:test";
import { ANTHONY_MODEL, JELLY_MODEL, routeLimModel } from "./route";

const world = { items: ["ball"], place: "studio" };
const answer = (choice: string, jelly = choice === "jelly" ? 0.9 : 0.1) =>
  new Response(JSON.stringify({ answers: { intent: { type: "choice", choice, confidence: 0.9, probabilities: { anthony: 1 - jelly, jelly } } } }));

describe("routeLimModel (Decision 2)", () => {
  test("questions about Anthony go to the anthony route, playing with the jelly to the jelly route", async () => {
    const anthony = await routeLimModel({ prompt: "Where has he worked?", world, apiKey: "K", fetchImpl: (async () => answer("anthony")) as unknown as typeof fetch });
    expect(anthony).toMatchObject({ model: ANTHONY_MODEL, route: "anthony", via: "gemini-decision-2" });
    expect(ANTHONY_MODEL).toBe("gemini-3.5-flash-lite");
    const jelly = await routeLimModel({ prompt: "kick the ball", world, apiKey: "K", fetchImpl: (async () => answer("jelly")) as unknown as typeof fetch });
    expect(jelly).toMatchObject({ model: JELLY_MODEL, route: "jelly", via: "gemini-decision-2", pJelly: 0.9 });
    expect(JELLY_MODEL).toBe("gemini-3.5-flash-lite");
  });

  test("sends one Choice question with the message, recent turns and the world", async () => {
    let call: { url: string; init: RequestInit } | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => ((call = { url, init }), answer("jelly"))) as unknown as typeof fetch;
    const messages = Array.from({ length: 6 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: `m${i}` }));
    await routeLimModel({ prompt: "kick it", messages, world: { ...world, weather: "rain" }, apiKey: "K", fetchImpl });
    expect(call?.url).toBe("https://generativelanguage.googleapis.com/v1beta/decisions");
    expect((call?.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("K");
    expect(call?.init.redirect).toBe("error");
    const body = JSON.parse(String(call?.init.body));
    expect(body.model).toBe("gemini-decision-2");
    expect(Object.keys(body.questions)).toEqual(["intent"]);
    expect(body.questions.intent.type).toBe("choice");
    expect(Object.keys(body.questions.intent.criteria)).toEqual(["anthony", "jelly"]);
    const state = JSON.parse(body.input);
    expect(state.latest_message).toBe("kick it");
    expect(state.previous_messages.map((m: { content: string }) => m.content)).toEqual(["m2", "m3", "m4", "m5"]);
    expect(state.lim_toy_world).toEqual({ items: ["ball"], place: "studio", weather: "rain" });
  });

  test("no live toy world: ANTHONY_MODEL, without asking Decision 2", async () => {
    let calls = 0;
    const fetchImpl = (async () => (calls++, answer("jelly"))) as unknown as typeof fetch;
    expect(await routeLimModel({ prompt: "give him a pinwheel", apiKey: "K", fetchImpl })).toMatchObject({ model: ANTHONY_MODEL, via: "no-world" });
    expect(await routeLimModel({ prompt: "give him a pinwheel", world: { ...world, unavailable: true }, apiKey: "K", fetchImpl })).toMatchObject({ model: ANTHONY_MODEL, via: "no-world" });
    expect(calls).toBe(0);
  });

  test("no key, an error, a bad answer or a timeout falls back to ANTHONY_MODEL", async () => {
    expect(await routeLimModel({ prompt: "x", world, apiKey: "" })).toMatchObject({ model: ANTHONY_MODEL, via: "no-key" });
    const status = (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch;
    expect(await routeLimModel({ prompt: "x", world, apiKey: "K", fetchImpl: status })).toMatchObject({ model: ANTHONY_MODEL, via: "decision-failed" });
    const odd = (async () => answer("banana")) as unknown as typeof fetch;
    expect(await routeLimModel({ prompt: "x", world, apiKey: "K", fetchImpl: odd })).toMatchObject({ model: ANTHONY_MODEL, via: "decision-failed" });
    const hang = ((_: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as unknown as typeof fetch;
    const aborted = new AbortController();
    setTimeout(() => aborted.abort(), 20);
    expect(await routeLimModel({ prompt: "x", world, apiKey: "K", fetchImpl: hang, signal: aborted.signal })).toMatchObject({ via: "decision-failed" });
  });
});
