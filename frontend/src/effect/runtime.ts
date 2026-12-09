import { Cause, Effect, Exit, Option } from "effect"

/** Unwrap Effect failures as the original tagged / native Error so existing
 *  `instanceof Error` and `.message` checks (tests + UI) keep working. A
 *  failure that is not an Error is wrapped in one; `Effect.runPromise` would
 *  reject with the bare value. */
export async function runPromise<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isSuccess(exit)) return exit.value
  const failure = Cause.findErrorOption(exit.cause)
  if (Option.isSome(failure)) {
    const err = failure.value
    throw err instanceof Error ? err : new Error(String(err))
  }
  throw Cause.squash(exit.cause)
}
