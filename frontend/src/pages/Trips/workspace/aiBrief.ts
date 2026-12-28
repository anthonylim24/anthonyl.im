import type { EnhancementRun, GeneratePreferences } from "../types"

// The AI panels' plain data: the brief a full-trip draft starts from, and a
// review's place in the server's queue in words. Kept apart from the panels
// so React Fast Refresh can treat AiPanels.tsx as components only.

export interface DraftBrief {
  prompt: string
  pace: string
  interests: string[]
}

export const EMPTY_BRIEF: DraftBrief = { prompt: "", pace: "Balanced", interests: [] }

export function briefToRequest(brief: DraftBrief): { prompt?: string; preferences: GeneratePreferences } {
  return {
    prompt: brief.prompt.trim() || undefined,
    preferences: {
      pace: brief.pace.toLowerCase(),
      interests: brief.interests.length > 0 ? brief.interests.join(", ") : undefined,
    },
  }
}

/** A review's place in the server's queue, in words: one line, and a quieter hint after it. */
export interface ReviewProgress {
  line: string
  hint: string | null
}

export const FIRST_TRY_HINT = "This usually takes about a minute."
/** A draft of more than four days is outlined, then drafted in parts. */
export const LONG_DRAFT_HINT = "A trip this long takes a few minutes."
const RETRY_HINT = "It keeps going if you leave this page."

/**
 * What the busy line says about a review. `live` is the run as the server
 * last described it (null before it has answered); `subject` names what is
 * reviewed ("your trip", "Day 3"). Undefined for a server without a queue,
 * whose runs say nothing about progress: the caller's `line` stands.
 */
export function reviewProgress(live: EnhancementRun | null, subject: string): ReviewProgress | undefined {
  if (!live) return { line: "Starting the review…", hint: FIRST_TRY_HINT }
  const queue = live.queue
  if (!queue) return undefined
  if (queue.state === "done") return { line: "Finishing the review…", hint: null }
  if (queue.state === "queued") {
    if (queue.attempt === 0) return { line: "Starting the review…", hint: FIRST_TRY_HINT }
    const next = Math.min(queue.attempt + 1, queue.maxAttempts)
    return { line: `The AI was slow, so it’s trying again (attempt ${next} of ${queue.maxAttempts})…`, hint: RETRY_HINT }
  }
  if (queue.attempt <= 1) return { line: `Reviewing ${subject}…`, hint: FIRST_TRY_HINT }
  return { line: `Reviewing ${subject} (attempt ${queue.attempt} of ${queue.maxAttempts})…`, hint: RETRY_HINT }
}
