import { DECISION_MODEL, geminiChoices } from "../geminiDecision";
import { requestDeadline } from "../igPlaces/requestDeadline";
import type { WorldState } from "./world";

// Decision 2 separates conversation ("anthony") from toy-world orders ("jelly")
// so each route receives only the prompt it needs. The regular chat call starts
// alongside the router and answers directly whenever the route is not "jelly".
export const ANTHONY_MODEL = "gemini-3.5-flash-lite";
/** Writes the toy-world orders, inventions included. */
export const JELLY_MODEL = "gemini-3.5-flash-lite";

export type LimRoute = {
  model: string;
  route: "anthony" | "jelly" | null;
  via: typeof DECISION_MODEL | "no-world" | "no-key" | "decision-failed";
  /** Decision 2's probability for "jelly", when it answered. */
  pJelly?: number;
};

type Turn = { role: "user" | "assistant"; content: string };

/** The question Decision 2 answers. Exported for tests and the eval. */
export const INTENT_QUESTION = {
  type: "choice",
  instructions:
    "A visitor is chatting on Anthony Lim's portfolio site. Beside the chat, Lim, a small jelly mascot, stands on a little stage with toys (lim_toy_world). Is latest_message a literal instruction to change that on-screen toy world, or is it conversation? previous_messages give context (\"kick it\" can mean a toy on the stage).",
  criteria: {
    anthony:
      "Conversation with the assistant: a question about Anthony (career, skills, projects, availability, meeting him, social invitations to meals), this website, or any topic; a reaction or thanks ('nice!', 'cool, thanks'); an idiom or figure of speech ('cut me some slack', 'give him a hand'); or a request to reformat an answer (including tabular format), the chat itself or an earlier answer ('reset the conversation', 'elaborate on that', 'summarize', 'shorter please').",
    jelly:
      "A literal instruction or wish to change Lim's on-screen toy world. This includes preparing a meal for the mascot. Examples: give Lim an object, gift or reward, take Lim to a place, change the weather, light or gravity, have Lim do something with a toy on the stage (kick, eat, wear, hug, put away), or tidy the stage.",
  },
} as const;

/** What Decision 2 is shown: the latest message, a little recent context, and the world. */
function routingContext(prompt: string, messages: Turn[], world: WorldState) {
  return {
    latest_message: prompt,
    previous_messages: messages.slice(-4).map((m) => ({ role: m.role, content: m.content.slice(0, 300) })),
    lim_toy_world: { items: world.items, place: world.place, ...(world.weather ? { weather: world.weather } : {}) },
  };
}

export async function routeLimModel(opts: {
  prompt: string;
  messages?: Turn[];
  world?: WorldState;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<LimRoute> {
  const { prompt, messages = [], world, apiKey = process.env.GEMINI_API_KEY, fetchImpl = fetch } = opts;
  // No live toy world: there is no jelly to play with, so everything is a question.
  if (!world || world.unavailable) return { model: ANTHONY_MODEL, route: "anthony", via: "no-world" };
  if (!apiKey) return { model: ANTHONY_MODEL, route: null, via: "no-key" };

  try {
    const { intent } = await geminiChoices({
      apiKey, fetchImpl,
      input: JSON.stringify(routingContext(prompt, messages, world)),
      questions: { intent: INTENT_QUESTION },
      signal: requestDeadline(2_000, opts.signal),
    });
    const route = intent?.choice;
    if (route !== "anthony" && route !== "jelly") throw new Error("Invalid route");
    return { model: route === "jelly" ? JELLY_MODEL : ANTHONY_MODEL, route, via: DECISION_MODEL, pJelly: intent.probabilities.jelly };
  } catch {
    if (!opts.signal?.aborted) console.warn(`[lim] Gemini Decision 2 routing failed, using ${ANTHONY_MODEL}`);
    return { model: ANTHONY_MODEL, route: null, via: "decision-failed" };
  }
}
