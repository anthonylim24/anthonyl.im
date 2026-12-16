import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { bodyLimit } from "hono/body-limit";

import Groq from "groq-sdk";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { SYSTEM_PROMPT } from "./constants";
import { geminiTextStream, type GeminiTurn } from "../geminiText";
import { ANTHONY_MODEL, routeLimModel } from "../lim/route";
import { chatWorldSnapshot, jellyWorldPrompt, worldPrompt } from "../lim/world";
import { capturePosthog, posthogSubject } from "../posthogCapture";
import { scrubText } from "../sentry";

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
      // MAX_ITEMS on the stage, plus the hoop and goal.
      items: z.array(z.string().max(32)).max(14).default([]),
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
  // Regular chat skips the 5KB toy-world rules, keeping only a 1-line stage snapshot so Lim can answer questions about what is onstage.
  const chatSystem = world ? SYSTEM_PROMPT + chatWorldSnapshot(world) : SYSTEM_PROMPT;
  const jellySystem = world && !world.unavailable ? jellyWorldPrompt(world) : chatSystem;
  const fallbackSystem = world ? SYSTEM_PROMPT + worldPrompt(world) : SYSTEM_PROMPT;
  const signal = c.req.raw.signal;

  const subject = posthogSubject(c.req.raw.headers);
  const started = performance.now();

  return streamSSE(c, async (stream) => {
    let reply: LimReply | null = null;
    let firstTextMs: number | null = null;
    let chars = 0;
    let failure: unknown = null;
    try {
      reply = await openLimStream({ prompt, messages, world, chatSystem, jellySystem, fallbackSystem, signal });
      for await (const content of reply.chunks) {
        firstTextMs ??= Math.round(performance.now() - started);
        chars += content.length;
        // JSON encode to preserve newlines and special characters
        await stream.writeSSE({ data: JSON.stringify(content) });
      }
      if (firstTextMs === null) throw new Error("no model had anything to say");
      await stream.writeSSE({ data: "[DONE]" });
    } catch (error) {
      failure = error;
      // The visitor left: nobody is listening, and nothing failed.
      if (signal.aborted) return;
      console.error("[invoke] stream failed:", error instanceof Error ? error.message : String(error));
      await stream.writeSSE({
        data: JSON.stringify({ error: "Lim can't answer right now. Please try again in a moment." }),
      });
    } finally {
      // LLM analytics: which model answered, how fast, and whether it failed. Never the words.
      capturePosthog("$ai_generation", subject, {
        $ai_trace_id: c.get("requestId" as never) ?? crypto.randomUUID(),
        $ai_span_name: "lim",
        $ai_provider: reply?.provider ?? "gemini",
        $ai_model: reply?.model ?? null,
        $ai_stream: true,
        $ai_latency: (performance.now() - started) / 1000,
        $ai_is_error: failure !== null && !signal.aborted,
        ...(failure !== null && !signal.aborted ? { $ai_error: scrubText(failure instanceof Error ? failure.message : String(failure)) } : {}),
        lim_first_text_ms: firstTextMs,
        lim_output_chars: chars,
        lim_route: reply?.route ?? null,
        lim_routed_by: reply?.via ?? null,
        lim_history_turns: messages.length,
        lim_toy_world: Boolean(world),
        lim_visitor_left: signal.aborted,
      });
    }
  });
});

/** The stream that answers, and who it came from. */
type LimReply = {
  chunks: AsyncIterable<string>;
  provider: "gemini" | "groq";
  model: string;
  route?: string;
  via?: string;
};

type LimRequest = {
  prompt: string;
  messages: GeminiTurn[];
  world: z.infer<typeof invokeSchema>["world"];
  chatSystem: string;
  jellySystem: string;
  fallbackSystem: string;
  signal: AbortSignal;
};

/**
 * Gemini Decision 2 splits regular chat ("anthony") from toy-world orders
 * ("jelly"). Regular chat starts in parallel with the router using only
 * SYSTEM_PROMPT (no toy-world spec). A "jelly" decision aborts that request
 * and runs JELLY_MODEL with the compact jelly-only world prompt.
 * If Gemini fails before any text, Groq answers with the full fallback prompt.
 */
async function openLimStream({ prompt, messages, world, chatSystem, jellySystem, fallbackSystem, signal }: LimRequest): Promise<LimReply> {
  const early = new AbortController();
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("GEMINI_API_KEY missing");
    const started = performance.now();
    /** The stream on `model`, once it has said something. */
    const open = async (model: string, system: string, stop: AbortSignal): Promise<AsyncIterable<string>> => {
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
    const regular = open(ANTHONY_MODEL, chatSystem, AbortSignal.any([early.signal, signal]));
    // Awaited below only when Decision 2 keeps the regular chat route.
    regular.catch(() => {});
    const { model, route, via, pJelly } = await routeLimModel({ apiKey, prompt, messages, world, signal });
    const routedMs = Math.round(performance.now() - started);
    const isJelly = route === "jelly";
    if (isJelly) early.abort();
    const chunks = await (isJelly ? open(model, jellySystem, signal) : regular);
    console.info(
      `[invoke] ${model} (route=${route ?? "-"} via=${via}${pJelly === undefined ? "" : ` pJelly=${pJelly.toFixed(2)}`}` +
        ` routed=${routedMs}ms first-text=${Math.round(performance.now() - started)}ms)`,
    );
    return { chunks, provider: "gemini", model, route: route ?? undefined, via };
  } catch (err) {
    early.abort();
    if (signal.aborted) throw err;
    console.warn("[invoke] gemini unavailable, using groq:", err instanceof Error ? err.message : String(err));
    return { chunks: await groqStream(prompt, messages, fallbackSystem, signal), provider: "groq", model: GROQ_MODEL };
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
