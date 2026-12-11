import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react"
import { errorMessage } from "../../../effect/errors"
import { isLive, jobProgress } from "./instagram"
import {
  deleteJob,
  IgNotConfiguredError,
  listJobs,
  reextractJob,
  retryJob,
  submitPosts,
  type GetToken,
  type IgJob,
  type IgJobProgress,
} from "./instagramApi"

const POLL_MS = 1600
/** Longest a card may say "Watching the video" on our word alone, whatever the server says. */
export const DEEPEN_LIMIT_MS = 45_000

function mergeProgress(before: IgJob[], updates: IgJobProgress[]): IgJob[] | undefined {
  if (before.length !== updates.length) return
  const current = new Map(before.map((job) => [job.id, job]))
  const next: IgJob[] = []
  for (const update of updates) {
    const job = current.get(update.id)
    if (!job) return
    const { status, step, updated_at } = update
    const terminal = step === "done" || (status !== "pending" && status !== "running")
    if (terminal && (status !== job.status || step !== job.step || updated_at !== job.updated_at || update.post_id !== job.post_id)) return
    next.push({ ...job, ...update, places: job.places, post_preview: job.post_preview })
  }
  return next
}

/** `error`: the first read of the jobs failed, so the list is unknown, not empty. */
type ImportStatus = "loading" | "ready" | "error" | "unconfigured"

/**
 * Jobs for the import sheet. Posts are read quickly first (caption and
 * comments); a post that names nothing there is read again with its video,
 * without the traveller asking. Polls only while something is in flight and
 * the tab is visible.
 */
export function useInstagramImport(getToken: GetToken, open: boolean) {
  const [jobs, setJobs] = useState<IgJob[]>([])
  const snapshot = useRef<IgJob[]>([])
  const [status, setStatus] = useState<ImportStatus>("loading")
  /** Imports started here or still working when we found them. Keep their cards through completion. */
  const [sessionIds, setSessionIds] = useState<number[]>([])
  const [, startTransition] = useTransition()
  /** Submits in flight, one batch of links each. Pastes can overlap. */
  const [batches, setBatches] = useState<ReadonlyArray<{ id: number; urls: string[] }>>([])
  const batchSeq = useRef(0)
  const submitting = batches.length > 0
  /** Links sent but not yet answered by the server: shown at once as cards. */
  const pendingUrls = useMemo(() => [...new Set(batches.flatMap((batch) => batch.urls))], [batches])
  const [problem, setProblem] = useState<string | null>(null)
  /**
   * Jobs being re-read with video. An id is held only until the server can
   * speak for the job: it shows the job running, or any refresh that began
   * after the re-read was accepted comes back (finished, failed, or off the
   * list). `DEEPEN_LIMIT_MS` is the backstop when no refresh gets through.
   */
  const [deepening, setDeepening] = useState<ReadonlySet<number>>(() => new Set())
  const deepened = useRef(new Set<number>())
  /** Re-reads the server has accepted: the next refresh to start settles them. */
  const accepted = useRef(new Set<number>())
  const limits = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const seq = useRef(0)
  /** List reads not yet answered. A poll waits for them: one started on top
   *  would supersede it, so on a network slower than `POLL_MS` none landed. */
  const reading = useRef(0)
  /** Imports deleted here: a list read before the delete landed must not bring one back. */
  const gone = useRef(new Set<number>())

  const settle = useCallback((ids: readonly number[]) => {
    if (ids.length === 0) return
    for (const id of ids) {
      accepted.current.delete(id)
      clearTimeout(limits.current.get(id))
      limits.current.delete(id)
    }
    setDeepening((current) => {
      const still = new Set([...current].filter((id) => !ids.includes(id)))
      return still.size === current.size ? current : still
    })
  }, [])

  useEffect(() => {
    const timers = limits.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const refresh = useCallback(async (progress = false) => {
    const mine = ++seq.current
    const answered = [...accepted.current]
    reading.current += 1
    try {
      const visible = (job: IgJobProgress) => !gone.current.has(job.id)
      let next: IgJob[] | undefined
      if (progress) {
        const updates = await listJobs(getToken, 30, "progress")
        if (mine !== seq.current) return
        next = mergeProgress(snapshot.current.filter(visible), updates.filter(visible))
      }
      next ??= await listJobs(getToken)
      if (mine !== seq.current) return
      next = next.filter(visible)
      snapshot.current = next
      const liveIds = next.filter(isLive).map((job) => job.id)
      const running = [...limits.current.keys()].filter((id) => liveIds.includes(id))
      startTransition(() => {
        setJobs(next)
        setSessionIds((ids) => {
          const discovered = liveIds.filter((id) => !ids.includes(id))
          return discovered.length ? [...ids, ...discovered] : ids
        })
        setStatus("ready")
        settle([...answered, ...running])
      })
    } catch (err) {
      if (mine !== seq.current) return
      if (err instanceof IgNotConfiguredError) setStatus("unconfigured")
      // A failed poll keeps the list it had; a failed first read says so.
      else setStatus((current) => (current === "loading" ? "error" : current))
    } finally {
      reading.current -= 1
    }
  }, [getToken, settle, startTransition])

  /** Try the first read again after it failed. */
  const reload = useCallback(() => {
    setStatus("loading")
    void refresh()
  }, [refresh])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the list commits only after the request resolves
    if (open) void refresh()
  }, [open, refresh])

  const session = useMemo(
    () => sessionIds.flatMap((id) => jobs.find((job) => job.id === id) ?? []),
    [jobs, sessionIds],
  )
  /** Finished posts from before this sitting, newest first. The sheet decides how many to show. */
  const recent = useMemo(
    () => jobs.filter((job) => !sessionIds.includes(job.id) && jobProgress(job).phase === "done"),
    [jobs, sessionIds],
  )
  const live = jobs.some(isLive) || deepening.size > 0

  useEffect(() => {
    if (!open || !live) return
    const tick = () => {
      if (document.visibilityState === "visible" && reading.current === 0) void refresh(true)
    }
    const timer = setInterval(tick, POLL_MS)
    document.addEventListener("visibilitychange", tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [open, live, refresh])

  /** Read a post again, this time with its video. */
  const deepen = useCallback(
    async (job: IgJob) => {
      deepened.current.add(job.id)
      setDeepening((current) => new Set(current).add(job.id))
      clearTimeout(limits.current.get(job.id))
      limits.current.set(
        job.id,
        setTimeout(() => settle([job.id]), DEEPEN_LIMIT_MS),
      )
      setSessionIds((ids) => (ids.includes(job.id) ? ids : [job.id, ...ids]))
      try {
        // Re-submitting flips the job to "watch the video"; re-extract runs it.
        await submitPosts(getToken, [job.url], false)
        await reextractJob(getToken, job.id)
        if (limits.current.has(job.id)) accepted.current.add(job.id)
        await refresh()
      } catch (err) {
        settle([job.id])
        setProblem(`Couldn’t read that post again. (${errorMessage(err)})`)
      }
    },
    [getToken, refresh, settle],
  )

  // A quick read that finds nothing gets one deeper pass on its own.
  useEffect(() => {
    for (const job of session) {
      if (deepened.current.has(job.id)) continue
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reacts to a server result by starting a second request; its bookkeeping must be set before that request goes out
      if (jobProgress(job).phase === "empty" && job.skip_video !== false) void deepen(job)
    }
  }, [session, deepen])

  const submit = useCallback(
    async (urls: string[]) => {
      if (urls.length === 0) return
      const batch = { id: ++batchSeq.current, urls: urls.slice(0, 20) }
      setBatches((current) => [...current, batch])
      setProblem(null)
      try {
        const result = await submitPosts(getToken, batch.urls, true)
        const ids = result.jobs.map((job) => job.jobId)
        setSessionIds((current) => [...ids.filter((id) => !current.includes(id)).reverse(), ...current])
        await refresh()
      } catch (err) {
        if (err instanceof IgNotConfiguredError) setStatus("unconfigured")
        else setProblem(`That link didn’t go through. (${errorMessage(err)})`)
      } finally {
        setBatches((current) => current.filter((other) => other.id !== batch.id))
      }
    },
    [getToken, refresh],
  )

  const retry = useCallback(
    async (job: IgJob) => {
      try {
        await retryJob(getToken, job.id)
        setSessionIds((ids) => (ids.includes(job.id) ? ids : [job.id, ...ids]))
        await refresh()
      } catch (err) {
        setProblem(`Couldn’t retry that post. (${errorMessage(err)})`)
      }
    },
    [getToken, refresh],
  )

  /** Delete an import for good. The sheet has already taken it out of view (and offered Undo). */
  const remove = useCallback(
    async (job: IgJob) => {
      settle([job.id])
      gone.current.add(job.id)
      setJobs((current) => current.filter((other) => other.id !== job.id))
      setSessionIds((ids) => ids.filter((id) => id !== job.id))
      try {
        await deleteJob(getToken, job.id)
      } catch (err) {
        gone.current.delete(job.id)
        setProblem(`Couldn’t delete that post. (${errorMessage(err)})`)
        await refresh()
      }
    },
    [getToken, refresh, settle],
  )

  return { status, session, recent, remove, submitting, pendingUrls, problem, setProblem, deepening, submit, retry, deepen, reload }
}
