import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { sx } from '@/styles/merge'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { stage as s, chatbot } from '@/styles/chatbot.stylex'
import { canRender3D, mayRender3D } from '@/three/canRender3D'
import { LimArt } from './LimArt'
import type { Stunt } from './eggs'
import type { BodyBox, LimMood, LimReaction, LimScene, LimWorld, LoadStep, Score, ScoreEvent } from './scene/limScene'
import type { Graphics, Rung, Tier } from './scene/quality'
import type { WorldOp } from './world/spec'
import { loadWorld, saveWorld } from './world/worldApi'

export type LimStageHandle = {
  hop(): void
  talk(): void
  cheer(confetti: boolean): void
  lookAt(clientX: number, clientY: number): void
  /** Act out a typed easter egg. False when there's no live Lim to do it. */
  stunt(kind: Stunt): boolean
  react(kind: LimReaction): void
  /** Change Lim's world. False when there is no live scene, or the first thing asked for could not be done. */
  apply(ops: WorldOp[]): boolean
  /** Lim conjures while something is being made. */
  conjure(on: boolean, made?: boolean): void
  /** What is in the world now, or null without a live scene. */
  world(): LimWorld | null
}

const POKE_WORDS = ['hehe!', 'boop!', 'eep!', 'squish!', 'tee-hee', 'wobble!', 'again!']
const DOT_COLORS = ['#FF7E6B', '#B9A6FF', '#7FD6B5']

/**
 * Where the stage is. `drawing` while the scene's chunk downloads; `loading`
 * while the scene and its GPU come up; `ready` once it exists, `live` from its
 * first frame. `failed` keeps the drawing for good: no WebGPU / WebGL2
 * (`unsupported`), the scene would not start
 * (`init`), or the GPU took the context away later (`lost`).
 */
export type StageState =
  | { kind: 'drawing' }
  | { kind: 'loading' }
  | { kind: 'ready'; scene: LimScene }
  | { kind: 'live'; scene: LimScene }
  | { kind: 'failed'; reason: 'unsupported' | 'init' | 'lost' }

/**
 * How far the live stage has come, for a loading screen: its code downloading (`code`), then the
 * scene's own steps. `done` runs from 0 to 1. `ready` once its first frame is drawn (it then waits
 * for `revealed`); `failed` when the drawing stays.
 */
export type StageLoad =
  | { kind: 'loading'; step: 'code' | LoadStep; done: number; renderer?: StageRenderer }
  | { kind: 'ready' }
  | { kind: 'failed' }

/** What the live stage draws with, once its GPU is up: the backend, and the look (`toon`) or lit rung it starts on. */
export type StageRenderer = { backend: 'webgpu' | 'webgl2'; tier: 'toon' | Rung }

/**
 * The hand-off, in ms: the drawing, face and all, settles onto the live Lim's still first frame
 * (`MORPH_MS`), then the drawing fades out as the canvas fades in (`FADE_MS`). The drawing is traced
 * from that frame (`LimArt`), so the two are one shape and the faces fade one into the other. Lim makes
 * its entrance after both, and the rug and the toys come in after Lim; the still frame costs nothing meanwhile.
 */
const MORPH_MS = 320
const FADE_MS = 260

/** The share of the bar the code download stands for (most of the wait on a slow line); the scene's steps fill the rest. */
const CODE_SHARE = 0.4

/**
 * Imports the live scene and reports the share of its bytes that has arrived, file by file, from the
 * list of its files and sizes the build writes into index.html (`lim-scene`, vite.config.ts). The
 * browser's own download is watched rather than streamed here: a copy fetched first would not serve
 * the import, which sends an Origin header that the files' `Vary: Origin` keys apart. Without the list
 * (the dev server) it reports nothing.
 */
function importScene(report: (share: number) => void) {
  const sizes = new Map(
    (document.querySelector<HTMLMetaElement>('meta[name="lim-scene"]')?.content ?? '')
      .split(' ')
      .map((entry) => entry.split(':'))
      .filter(([file, bytes]) => file && Number(bytes) > 0)
      .map(([file, bytes]) => [import.meta.env.BASE_URL + file, Number(bytes)] as const),
  )
  const total = [...sizes.values()].reduce((sum, bytes) => sum + bytes, 0)
  let got = 0
  const watch =
    total > 0 && typeof PerformanceObserver !== 'undefined'
      ? new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const bytes = sizes.get(new URL(entry.name).pathname)
            if (!bytes) continue
            sizes.delete(new URL(entry.name).pathname)
            got += bytes
            report(Math.min(1, got / total))
          }
        })
      : null
  watch?.observe({ type: 'resource', buffered: true })
  return import('./scene/limScene').finally(() => watch?.disconnect())
}

const sceneOf = (state: StageState) => (state.kind === 'ready' || state.kind === 'live' ? state.scene : null)

/**
 * Lim's stage. The vector drawing paints first (and stays if there's no
 * WebGPU/WebGL2, or the GPU is lost); the jelly scene lazy-loads in a
 * separate chunk and fades in on its first frame. The canvas is created per
 * effect run so StrictMode's double mount never shares a GPU context.
 */
export function LimStage({
  mood,
  night,
  graphics,
  onTier,
  onWorld,
  onScore,
  onNotice,
  onLoad,
  revealed = true,
  ref,
}: {
  mood: LimMood
  night: boolean
  /** Auto, High or Low (see `scene/quality.ts`). A change builds the scene again. */
  graphics: Graphics
  /** Where the stage is running: the look and, under Auto, how much of it this device keeps up with. */
  onTier?: (tier: Tier) => void
  /** The items or the place changed (also called once when the scene comes up); null once there is no live scene. */
  onWorld?: (world: LimWorld | null) => void
  onScore?: (event: ScoreEvent) => void
  /** A line the page says in its live region: what the stage is doing that a reader cannot see. */
  onNotice?: (line: string) => void
  /** Progress while the live stage comes up, then `ready` or `failed`. */
  onLoad?: (load: StageLoad) => void
  /** Whether the page shows the stage. Lim makes its entrance once the scene is ready and this is true. */
  revealed?: boolean
  ref?: Ref<LimStageHandle>
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const slotRef = useRef<HTMLDivElement>(null)
  const anchorRef = useRef<HTMLDivElement>(null)
  const morphRef = useRef<HTMLDivElement>(null)
  /** The live Lim's silhouette on its first frame, in host px: where the drawing lands. */
  const bodyAt = useRef<BodyBox | null>(null)
  const initial = useRef({ mood, night })
  const [stage, setStageState] = useState<StageState>({ kind: 'drawing' })
  // The imperative handle reads the scene synchronously; this mirrors `stage` and is written only by `setStage`.
  const stageRef = useRef<StageState>(stage)
  const setStage = useCallback((next: StageState) => {
    stageRef.current = next
    setStageState(next)
  }, [])
  const [beat, setBeat] = useState<{ kind: 'hop' | 'poke'; n: number }>({ kind: 'hop', n: 0 })
  const [pop, setPop] = useState<{ n: number; word: string; kind?: 'bounce' } | null>(null)
  // Shown only while there is something to score in.
  const [score, setScore] = useState<Score | null>(null)
  const reducedMotion = useReducedMotion()
  const live = stage.kind === 'live'
  const scene = sceneOf(stage)
  // The canvas is shown once the drawing has settled onto this scene's first frame (at once under reduced motion).
  const [settled, setSettled] = useState<LimScene | null>(null)
  const shown = live && (reducedMotion || settled === scene)

  const onWorldRef = useRef(onWorld)
  const onScoreRef = useRef(onScore)
  const onNoticeRef = useRef(onNotice)
  const onTierRef = useRef(onTier)
  const onLoadRef = useRef(onLoad)
  // Auto gave up the lit look mid-visit: the scene is built again on the toon look.
  const [rebuilds, setRebuilds] = useState(0)
  useLayoutEffect(() => {
    initial.current = { mood, night }
    onWorldRef.current = onWorld
    onScoreRef.current = onScore
    onNoticeRef.current = onNotice
    onTierRef.current = onTier
    onLoadRef.current = onLoad
  })

  const emote = useCallback((word: string, kind?: 'bounce') => {
    setPop((p) => ({ n: (p?.n ?? 0) + 1, word, kind }))
  }, [])

  useImperativeHandle(ref, () => {
    const current = () => sceneOf(stageRef.current)
    return {
      hop: () => {
        const now = current()
        if (now) now.hop()
        else setBeat((b) => ({ kind: 'hop', n: b.n + 1 }))
      },
      talk: () => current()?.talk(),
      cheer: (confetti) => current()?.cheer(confetti),
      lookAt: (x, y) => current()?.lookAt(x, y),
      stunt: (kind) => {
        const now = current()
        now?.stunt(kind)
        return Boolean(now)
      },
      react: (kind) => current()?.react(kind),
      apply: (ops) => {
        const target = current()
        if (!target) return false
        let did = ops.length === 0
        ops.forEach((op, i) => {
          // One thing at a time, so each gets its moment.
          const run = () => {
            if (current() !== target) return false
            if (op.op === 'item') target.addItem(op.spec, op.then)
            else if (op.op === 'place') target.setPlace(op.spec)
            else if (op.op === 'clear') target.clear(op.what)
            else if (op.op === 'tweak') target.tweak(op.set)
            else return target.act(op.action, op.target)
            return true
          }
          // Whether the first thing asked for could be done (there may be nothing by that name to act on).
          if (i === 0) did = run()
          // If the first could not be done, the rest of the order is off too.
          else if (did) window.setTimeout(run, i * 900)
        })
        return did
      },
      conjure: (on, made) => current()?.conjure(on, made),
      world: () => current()?.world() ?? null,
    }
  }, [])

  useEffect(() => {
    const host = hostRef.current
    const slot = slotRef.current
    if (!host || !slot) return
    let disposed = false
    let created: LimScene | null = null
    let painted = false
    const gl = document.createElement('canvas')
    gl.setAttribute('aria-hidden', 'true')
    Object.assign(gl.style, { width: '100%', height: '100%', display: 'block' })
    slot.appendChild(gl)

    /** Let go of the scene and its canvas; the page stops offering Lim's world. */
    const teardown = () => {
      created?.dispose()
      created = null
      gl.remove()
      setScore(null)
      onWorldRef.current?.(null)
      const a = anchorRef.current
      if (a) {
        a.style.transform = ''
        a.style.removeProperty('--u')
      }
    }

    let renderer: StageRenderer | undefined
    let last: { step: 'code' | LoadStep; done: number } = { step: 'code', done: 0 }
    const progress = (step: 'code' | LoadStep, done: number) => {
      last = { step, done }
      if (!disposed) onLoadRef.current?.({ kind: 'loading', step, done, ...(renderer && { renderer }) })
    }
    // The scene's code downloads while the probe asks for a GPU: waiting for its answer first cost
    // about 2 s on a slow line. Only a browser with WebGL2 but no accelerated GPU fetches it for nothing.
    // The bar shows the bytes as they arrive, once the probe has said there will be a scene.
    let probed = false
    let fetched = 0
    const code = mayRender3D()
      ? importScene((share) => {
          fetched = share
          if (probed && last.step === 'code') progress('code', CODE_SHARE * share)
        })
      : null
    code?.catch(() => {})
    void (async () => {
      const supported = await canRender3D()
      if (disposed) return
      if (!supported) {
        setStage({ kind: 'failed', reason: 'unsupported' })
        return
      }
      probed = true
      progress('code', CODE_SHARE * fetched)
      const { createLimScene } = await (code ?? import('./scene/limScene'))
      if (disposed) return
      progress('gpu', CODE_SHARE)
      setStage({ kind: 'loading' })
      const next = await createLimScene({
        canvas: gl,
        host,
        reducedMotion,
        graphics,
        onTier: (tier) => onTierRef.current?.(tier),
        onProgress: (step, done) => progress(step, CODE_SHARE + (1 - CODE_SHARE) * done),
        onRenderer: (backend, tier) => {
          renderer = { backend, tier: tier.look === 'toon' ? 'toon' : tier.rung }
          progress(last.step, last.done)
        },
        onRebuild: () => setRebuilds((n) => n + 1),
        night: initial.current.night,
        mood: initial.current.mood,
        onEmote: emote,
        world: loadWorld(),
        onWorld: (world) => {
          saveWorld(world)
          setScore(world.score ?? null)
          onWorldRef.current?.(world)
        },
        onScore: (event) => onScoreRef.current?.(event),
        onNotice: (line) => onNoticeRef.current?.(line),
        onAnchor: (x, y, unit) => {
          const a = anchorRef.current
          if (!a) return
          a.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
          a.style.setProperty('--u', `${unit.toFixed(1)}px`)
        },
        onFirstFrame: (body) => {
          bodyAt.current = body
          // The first frame can land before `createLimScene` resolves.
          painted = true
          const now = stageRef.current
          if (!disposed && now.kind === 'ready') setStage({ kind: 'live', scene: now.scene })
        },
        onLost: (reason) => {
          if (disposed) return
          console.warn(`[chat] Lim's GPU context was lost (${reason}); showing the drawing.`)
          teardown()
          setStage({ kind: 'failed', reason: 'lost' })
        },
      })
      if (disposed) {
        next.dispose()
        return
      }
      created = next
      setStage({ kind: painted ? 'live' : 'ready', scene: next })
      next.setMood(initial.current.mood)
      next.setNight(initial.current.night)
      setScore(next.world().score ?? null)
      onWorldRef.current?.(next.world())
    })().catch((error: unknown) => {
      if (disposed) return
      console.warn('[chat] live Lim unavailable; showing the drawing.', error)
      teardown()
      setStage({ kind: 'failed', reason: 'init' })
    })

    return () => {
      disposed = true
      teardown()
      setStage({ kind: 'drawing' })
    }
  }, [reducedMotion, graphics, rebuilds, emote, setStage])

  // In the commit that shows the stage, so the bar never says it is loading over a live Lim.
  useLayoutEffect(() => {
    if (stage.kind === 'live') onLoadRef.current?.({ kind: 'ready' })
    else if (stage.kind === 'failed') onLoadRef.current?.({ kind: 'failed' })
  }, [stage.kind])
  useEffect(() => {
    if (!live || reducedMotion || !scene) return
    const timer = window.setTimeout(() => setSettled(scene), MORPH_MS)
    return () => window.clearTimeout(timer)
  }, [live, reducedMotion, scene])
  useEffect(() => {
    if (!revealed || !shown || !scene) return
    const timer = window.setTimeout(() => scene.enter(), reducedMotion ? 0 : FADE_MS)
    return () => window.clearTimeout(timer)
  }, [revealed, shown, scene, reducedMotion])

  // The hand-off: the drawing's body stretches onto the live Lim's silhouette on its still first frame,
  // width and height each on its own, so the fade that follows swaps one Lim for the same Lim in place.
  useLayoutEffect(() => {
    const morph = morphRef.current
    const host = hostRef.current
    const art = morph?.querySelector('svg')
    const at = bodyAt.current
    if (!morph) return
    morph.style.transform = ''
    if (!live || !host || !art || !at) return
    const box = host.getBoundingClientRect()
    const m = morph.getBoundingClientRect()
    const r = art.getBoundingClientRect()
    // LimArt's viewBox is 26 28 188 178, fitted to the box and centered; the body's inked edge spans x 21–219, y 34–199.
    const k = Math.min(r.width / 188, r.height / 178)
    const x0 = r.left + (r.width - 188 * k) / 2 - m.left
    const y0 = r.top + (r.height - 178 * k) / 2 - m.top
    const left = x0 + (21 - 26) * k
    const top = y0 + (34 - 28) * k
    const sx = (at.right - at.left) / (198 * k)
    const sy = (at.bottom - at.top) / (165 * k)
    const dx = at.left - (left + m.left - box.left)
    const dy = at.top - (top + m.top - box.top)
    morph.style.transformOrigin = `${left.toFixed(1)}px ${top.toFixed(1)}px`
    morph.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`
  }, [live])

  useEffect(() => {
    scene?.setMood(mood)
  }, [mood, scene])
  useEffect(() => {
    scene?.setNight(night)
  }, [night, scene])

  const pokeDrawing = () => {
    if (live || reducedMotion) return
    setBeat((b) => ({ kind: 'poke', n: b.n + 1 }))
    emote(POKE_WORDS[Math.floor(Math.random() * POKE_WORDS.length)])
  }

  return (
    <div ref={hostRef} {...sx(s.host)} aria-hidden="true" data-stage={stage.kind}>
      <div {...sx(s.fallback, shown && s.hidden)}>
        <div {...sx(s.floorBand)} />
        <div {...sx(s.rug)} />
        <div ref={morphRef} {...sx(s.morph)}>
          <LimArt
            key={beat.n}
            mood={mood}
            shadow
            {...sx(
              s.art,
              !reducedMotion && !live && beat.n === 0 && s.artBreathe,
              !reducedMotion && beat.n > 0 && (beat.kind === 'hop' ? s.artHop : s.artPoke),
            )}
            onPointerDown={pokeDrawing}
          />
        </div>
      </div>
      <div ref={slotRef} {...sx(s.live, shown && s.liveShown)} />
      {live && score && (
        <div key={`${score.you}-${score.lim}`} {...sx(s.score)}>
          <span>You</span>
          <span {...sx(s.scoreNum)}>{score.you}</span>
          <span {...sx(s.scoreNum, s.scoreLim)}>{score.lim}</span>
          <span>Lim</span>
        </div>
      )}
      {pop?.kind === 'bounce' && !reducedMotion && (
        <span key={pop.n} {...sx(s.hehe, s.bounceCount)}>{pop.word}</span>
      )}
      <div ref={anchorRef} {...sx(s.anchor, !live && s.anchorStatic)}>
        {mood === 'thinking' && (
          <div {...sx(s.thought)}>
            <div {...sx(s.thoughtCloud)}>
              <span {...sx(s.thoughtPuff, s.puffBig)} />
              <span {...sx(s.thoughtPuff, s.puffSmall)} />
              {DOT_COLORS.map((c, i) => (
                <span key={c} {...sx(chatbot.thinkingDot)} style={{ backgroundColor: c, animationDelay: `${i * 140}ms` }} />
              ))}
            </div>
          </div>
        )}
        {pop && !pop.kind && !reducedMotion && (
          <span key={pop.n} {...sx(s.hehe, pop.n % 2 === 1 && s.heheAlt, pop.word === 'z' && s.zed)}>
            {pop.word}
          </span>
        )}
      </div>
    </div>
  )
}
