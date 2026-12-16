import { z } from "zod";
import { GEMINI_BASE } from "./igPlaces/gemini";

export const DECISION_MODEL = "gemini-decision-2";

type Choice = {
  type: "choice";
  instructions: string;
  criteria: Record<string, string>;
};

const probability = z.number().min(0).max(1);
const choiceResponse = z.object({
  answers: z.record(z.string(), z.object({
    type: z.literal("choice"),
    choice: z.string(),
    probabilities: z.record(z.string(), probability),
  })),
});

/** Ask independent questions over one shared input. Callers own the deadline and fallback. */
export async function geminiChoices(opts: {
  apiKey: string;
  input: string;
  questions: Record<string, Choice>;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
}) {
  const { apiKey, input, questions, signal, fetchImpl = fetch } = opts;
  const response = await fetchImpl(`${GEMINI_BASE}/decisions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({ model: DECISION_MODEL, input, questions }),
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Gemini Decisions HTTP ${response.status}`);
  }
  const parsed = choiceResponse.safeParse(await response.json());
  if (!parsed.success) throw new Error("Invalid Decisions response");
  const { answers } = parsed.data;
  for (const [id, question] of Object.entries(questions)) {
    const answer = answers[id];
    if (!answer || !Object.hasOwn(question.criteria, answer.choice)) throw new Error("Invalid choice");
    if (Object.keys(question.criteria).some((key) => !Object.hasOwn(answer.probabilities, key))) {
      throw new Error("Incomplete choice probabilities");
    }
  }
  return answers;
}
