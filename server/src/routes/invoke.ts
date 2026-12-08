import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { bodyLimit } from "hono/body-limit";

import Groq from "groq-sdk";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { SYSTEM_PROMPT } from "./constants";
import { geminiTextStream, type GeminiTurn } from "../geminiText";
import { ANTHONY_MODEL, routeLimModel } from "../lim/jev";
import { worldPrompt } from "../lim/world";

const invoke = new Hono();

const GROQ_MODEL = "openai/gpt-oss-120b";

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(8_000),
});

const invokeSchema = z.object({
  prompt: z.string().min(1, "Prompt is required").max(8_000),
  messages: z.array(messageSchema).max(40).optional(),
  /** Lim's toy world as the page has it. When present, the model may answer an order for it (lim/world.ts). */
  world: z
    .object({
      items: z.array(z.string().max(32)).max(8).default([]),
      place: z.string().max(32).default("studio"),
      weather: z.string().max(16).optional(),
      /** The page has no live 3D scene. */
      unavailable: z.boolean().optional(),
    })
    .optional(),
});

/**
 * The largest body the schema can accept: 41 turns of 8,000 characters, each
 * character spelled in at most six bytes of JSON (`\u0001`), plus the world.
 * Without a cap the validator read whatever arrived (Bun allows 128 MB)
 * before refusing it.
 */
const MAX_BODY_BYTES = 41 * 8_000 * 6 + 16 * 1024;
const sized = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: "too_large" }, 413) });

invoke.post("/", sized, zValidator("json", invokeSchema), async (c) => {
  const { prompt, messages = [], world } = c.req.valid("json");
  const system = world ? SYSTEM_PROMPT + worldPrompt(world) : SYSTEM_PROMPT;
  const signal = c.req.raw.signal;

  return streamSSE(c, async (stream) => {
    try {
      const chunks = await openLimStream({ prompt, messages, world, system, signal });
      let said = false;
      for await (const content of chunks) {
        said = true;
        // JSON encode to preserve newlines and special characters
        await stream.writeSSE({ data: JSON.stringify(content) });
      }
      if (!said) throw new Error("no model had anything to say");
      await stream.writeSSE({ data: "[DONE]" });
    } catch (error) {
      // The visitor left: nobody is listening, and nothing failed.
      if (signal.aborted) return;
      console.error("[invoke] stream failed:", error instanceof Error ? error.message : String(error));
      await stream.writeSSE({
        data: JSON.stringify({ error: "Lim can't answer right now. Please try again in a moment." }),
      });
    }
  });
});

type LimRequest = {
  prompt: string;
  messages: GeminiTurn[];
  world: z.infer<typeof invokeSchema>["world"];
  system: string;
  signal: AbortSignal;
};

/**
 * Jev (lim/jev.ts) picks the Gemini model: Hydrogen for regular chat, Neon
 * for playing with the jelly (toy-world orders and the toys Lim invents).
 * Hydrogen is asked at once, alongside Jev, so regular chat never waits for
 * the routing answer; when Jev says "jelly", that request is dropped and
 * Neon is asked instead.
 * If the Gemini stream cannot be opened (no key, quota, outage) or ends
 * before any text (a blocked or empty answer), the previous model on Groq
 * answers instead, unless the visitor already left, when opening a second
 * paid stream would only bill for nobody. Once Gemini has said something,
 * Groq never starts: the visitor would get two half answers.
 */
async function openLimStream({ prompt, messages, world, system, signal }: LimRequest): Promise<AsyncIterable<string>> {
  const early = new AbortController();
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("GEMINI_API_KEY missing");
    const started = performance.now();
    /** The stream on `model`, once it has said something. */
    const open = async (model: string, stop: AbortSignal): Promise<AsyncIterable<string>> => {
      const reply = await geminiTextStream({
        apiKey,
        model,
        system,
        messages: [...messages, { role: "user", content: prompt }],
        signal: AbortSignal.any([AbortSignal.timeout(120_000), stop]),
      });
      const first = await reply.next();
      if (first.done) throw new Error("gemini sent no text");
      return (async function* () {
        yield first.value;
        yield* reply;
      })();
    };
    const regular = open(ANTHONY_MODEL, AbortSignal.any([early.signal, signal]));
    // Awaited below only when Jev keeps the regular model.
    regular.catch(() => {});
    const { model, route, via, pJelly } = await routeLimModel({ prompt, messages, world, signal });
    const routedMs = Math.round(performance.now() - started);
    if (model !== ANTHONY_MODEL) early.abort();
    const chunks = await (model === ANTHONY_MODEL ? regular : open(model, signal));
    console.info(
      `[invoke] ${model} (route=${route ?? "-"} via=${via}${pJelly === undefined ? "" : ` pJelly=${pJelly.toFixed(2)}`}` +
        ` routed=${routedMs}ms first-text=${Math.round(performance.now() - started)}ms)`,
    );
    return chunks;
  } catch (err) {
    early.abort();
    if (signal.aborted) throw err;
    console.warn("[invoke] gemini unavailable, using groq:", err instanceof Error ? err.message : String(err));
    return groqStream(prompt, messages, system, signal);
  }
}

async function groqStream(
  prompt: string,
  messages: GeminiTurn[],
  system: string,
  signal: AbortSignal,
): Promise<AsyncIterable<string>> {
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
  const completion = await groq.chat.completions.create(
    {
      messages: [{ role: "system", content: system }, ...messages, { role: "user", content: prompt }],
      max_completion_tokens: 2500,
      model: GROQ_MODEL,
      stream: true,
    },
    { signal: AbortSignal.any([AbortSignal.timeout(120_000), signal]) },
  );
  return (async function* () {
    for await (const chunk of completion) {
      const content = chunk.choices[0]?.delta?.content || "";
      if (content) yield content;
    }
  })();
}

export default invoke;
