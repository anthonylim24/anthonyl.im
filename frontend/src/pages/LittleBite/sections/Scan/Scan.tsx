import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { motion, useMotionValue, useMotionValueEvent, useScroll, useSpring, useTransform, type MotionValue } from 'motion/react'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { FOODS, SCAN, SECTION_IDS, sampleDays } from '../../foundation/content'
import { DayPage } from '../../foundation/DayPage'
import { springs, useLbMotion } from '../../foundation/motion'
import { Sticker, type StickerHandle } from '../../foundation/Sticker'
import { stickerAspect, type FoodId } from '../../foundation/stickers'
import { frame } from '../../foundation/tokens.stylex'
import { SectionHead } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'
import { FlightLayer, type Geometry } from './FlightLayer'
import { OUTLINES, PHOTO } from './outlines'
import { PhotoPrint } from './PhotoPrint'
import { scan } from './scan.stylex'
import { SCAN_FOODS, STAGES, TIMELINE, raiseAt, registeredBox, stageIndexAt, type Box, type ScanFood } from './timeline'

/*
 * Scan, the signature (direction 3.2): the visitor scrolls, the croissant and the latte are
 * traced, cut, peeled off the photograph and pressed onto today's page, and the day's one figure
 * counts them.
 *
 * `p` (the track's progress through a light spring) drives every continuous value straight into
 * styles. React renders only when `p` crosses a threshold (`stageIndexAt`), and what it renders is
 * a function of that stage alone.
 *
 * Under reduced motion, or on a stage shorter than 620px, there is no track: three still panels
 * say the same thing.
 */

/** A stage shorter than this gets the still panels. */
const MIN_STAGE = 620
/** Arm anyway after this long, so a lost image never leaves the page at nought. */
const ARM_TIMEOUT_MS = 6000

/** Under 900px: the step title's line, which stays while the photo comes up to it. */
const TITLE_LINE = 34
/** Under 900px: room under a slot for its two caption lines and a little paper. */
const CAPTION = 56

const WIDE = '(min-width: 900px)'

function useNear(ref: React.RefObject<Element | null>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver !== 'function')
  useEffect(() => {
    const el = ref.current
    if (near || !el) return
    // Assets are asked for when the section is within one and a half viewports.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true)
          observer.disconnect()
        }
      },
      { rootMargin: '150% 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, near])
  return near
}

/** Whether 100svh is under `MIN_STAGE`. Measured from a probe: svh does not move with the URL bar. */
function useShortStage(probe: React.RefObject<HTMLElement | null>): boolean {
  const [short, setShort] = useState(false)
  useLayoutEffect(() => {
    const el = probe.current
    if (!el) return
    const read = () => {
      const height = el.offsetHeight
      if (height > 0) setShort(height < MIN_STAGE)
    }
    read()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [probe])
  return short
}

function Steps({
  active,
  bodyOpacity,
  ref,
}: {
  active: number
  bodyOpacity: MotionValue<number>
  ref: React.Ref<HTMLOListElement>
}) {
  return (
    <ol ref={ref} {...sx(scan.steps)}>
      {SCAN.steps.map((step, index) => (
        <li key={step.title} {...sx(scan.step, index === active && scan.stepActive)} aria-current={index === active ? 'step' : undefined}>
          <h3 {...sx(scan.stepTitle)}>{step.title}</h3>
          <motion.p {...sx(scan.stepBody)} style={{ opacity: bodyOpacity }}>
            {step.body}
          </motion.p>
          <div {...sx(scan.stepRule)} role="presentation" />
        </li>
      ))}
    </ol>
  )
}

/* ── The scroll-driven stage ─────────────────────────────────── */

function ScanTrack({ load }: { load: boolean }) {
  const trackRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const stepsRef = useRef<HTMLOListElement>(null)
  const photoRef = useRef<HTMLDivElement>(null)
  const slots = useRef<Partial<Record<ScanFood, HTMLElement | null>>>({})
  const handles = useRef<Partial<Record<ScanFood, StickerHandle | null>>>({})
  const geometry = useRef<Geometry | null>(null)

  const days = useMemo(() => sampleDays(), [])

  const { scrollYProgress } = useScroll({ target: trackRef, offset: ['start start', 'end end'] })
  const followed = useSpring(scrollYProgress, {
    stiffness: springs.follow.stiffness,
    damping: springs.follow.damping,
    mass: springs.follow.mass,
  })
  // The sequence does not arm until its images have decoded: until then the stage rests at 0.
  const armed = useMotionValue(0)
  const p = useTransform(() => {
    // Both are read on every run, so both are subscribed to from the first.
    const at = followed.get()
    return armed.get() === 1 ? at : 0
  })

  const tick = useMotionValue(0)
  const raise = useTransform(() => {
    tick.get()
    const up = raiseAt(p.get())
    const by = geometry.current?.raise ?? 0
    return by === 0 ? 0 : -by * up
  })
  // The step's body gives its room to the photo as the page comes up; its title stays.
  const bodyOpacity = useTransform(() => {
    tick.get()
    const up = raiseAt(p.get())
    return geometry.current?.raise ? Math.max(0, 1 - up * 3) : 1
  })

  const [index, setIndex] = useState(0)
  const [epoch, setEpoch] = useState(0)
  const [boxes, setBoxes] = useState<Record<ScanFood, Box> | null>(null)
  const indexRef = useRef(0)
  const stage = STAGES[index]

  /* Rects: on mount, when the stage resizes and when the fonts are in. Never per frame. */
  const measure = useCallback(() => {
    const inner = innerRef.current
    const photo = photoRef.current
    const stageEl = stageRef.current
    if (!inner || !photo || !stageEl) return
    const origin = inner.getBoundingClientRect()
    const print = photo.getBoundingClientRect()
    if (print.width === 0) return
    // The photo, the sheet and the stickers are raised together: take the raise back out.
    const raised = -raise.get()
    const k = print.width / PHOTO.width
    const from = {} as Record<ScanFood, Box>
    const to = {} as Record<ScanFood, Box>
    let lowest = 0
    for (const id of SCAN_FOODS) {
      const slot = slots.current[id]
      if (!slot) return
      const on = registeredBox(id, OUTLINES[id].bounds, stickerAspect(id))
      from[id] = {
        cx: print.left - origin.left + on.cx * k,
        cy: print.top - origin.top + raised + on.cy * k,
        w: on.w * k,
        h: on.h * k,
      }
      const rect = slot.getBoundingClientRect()
      to[id] = {
        cx: rect.left - origin.left + rect.width / 2,
        cy: rect.top - origin.top + raised + rect.height / 2,
        w: rect.width,
        h: rect.height,
      }
      lowest = Math.max(lowest, rect.bottom + raised)
    }
    const wide = typeof window.matchMedia === 'function' && window.matchMedia(WIDE).matches
    let by = 0
    if (!wide && stepsRef.current) {
      // A stage too short to show the slots brings the photo and the page up, as far as the
      // step's body allows: the photo stops whole under the step's title.
      const foot = stageEl.getBoundingClientRect().bottom
      const room = print.top + raised - (stepsRef.current.getBoundingClientRect().top + TITLE_LINE)
      by = Math.round(Math.max(0, Math.min(lowest + CAPTION - foot, room)))
    }
    geometry.current = { from, to, lift: wide ? 120 : 60, raise: by }
    tick.set(tick.get() + 1)
    setBoxes((now) => {
      const same = now && SCAN_FOODS.every((id) => Math.abs(now[id].w - from[id].w) < 0.01)
      return same ? now : from
    })
  }, [raise, tick])

  useLayoutEffect(() => {
    // An observer reports once as it starts, before the first paint: that is the mount measure.
    const stageEl = stageRef.current
    const inner = innerRef.current
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver === 'function' && stageEl && inner) {
      observer = new ResizeObserver(measure)
      observer.observe(stageEl)
      observer.observe(inner)
    }
    let live = true
    void document.fonts?.ready.then(() => {
      if (live) measure()
    })
    return () => {
      live = false
      observer?.disconnect()
    }
  }, [measure])

  /* Arming: the photo and its cutouts, then both stickers. */
  const [printReady, setPrintReady] = useState(false)
  const flyers = boxes !== null
  useEffect(() => {
    if (!load || !flyers) return
    let live = true
    const arm = () => {
      if (live) armed.set(1)
    }
    const timeout = setTimeout(arm, ARM_TIMEOUT_MS)
    if (printReady) {
      void Promise.all(SCAN_FOODS.map((id) => handles.current[id]?.decoded)).then(arm)
    }
    return () => {
      live = false
      clearTimeout(timeout)
    }
  }, [load, flyers, printReady, armed])

  /* Thresholds: the only place scrolling reaches React. */
  useMotionValueEvent(p, 'change', (value) => {
    const next = stageIndexAt(value)
    const prev = indexRef.current
    if (next === prev) return
    indexRef.current = next
    const before = STAGES[prev].landed
    const after = STAGES[next].landed
    if (next > prev) {
      // Touchdown: pressed on in the frame it arrives. Forward only.
      for (const id of after) if (!before.includes(id)) void handles.current[id]?.pressOn()
    } else if (after.length < before.length) {
      // Scrubbed back over a landing: the page is printed again as it was, with nothing counting down.
      setEpoch((value) => value + 1)
    }
    setIndex(next)
  })

  const setSlot = useCallback((id: FoodId, el: HTMLElement | null) => {
    if (id === 'croissant' || id === 'latte') slots.current[id] = el
  }, [])
  const setHandle = useCallback((id: ScanFood, value: StickerHandle | null) => {
    handles.current[id] = value
  }, [])
  const onPrintReady = useCallback(() => setPrintReady(true), [])

  // A slot shows its kiss-cut outline only while its place is empty; the sticker itself is the flyer.
  const landed = stage.landed
  const renderSlot = (id: FoodId): ReactNode =>
    (landed as readonly FoodId[]).includes(id) ? null : (
      <Sticker id={id} width="100%" state="ghost" tilt={FOODS[id].pageTilt} decorative sizes="1px" />
    )

  return (
    <div ref={trackRef} {...sx(scan.track)} data-scan-track="" data-stage={index}>
      <div ref={stageRef} {...sx(scan.stage)}>
        <div {...sx(frame.container, scan.stageBox)}>
          <div ref={innerRef} {...sx(scan.inner)}>
            <div {...sx(scan.lead)}>
              <Steps ref={stepsRef} active={stage.step} bodyOpacity={bodyOpacity} />
              <motion.div {...sx(scan.photoSpot)} style={{ y: raise }}>
                <PhotoPrint ref={photoRef} p={p} load={load} onReady={onPrintReady} />
              </motion.div>
            </div>
            <div {...sx(scan.side)}>
              <motion.div {...sx(scan.sheetSpot)} style={{ y: raise }} aria-hidden="true">
                <div {...sx(scan.sheetLift)}>
                  <DayPage
                    key={epoch}
                    day={days.today}
                    landed={landed}
                    figureSize="var(--lb-scan-figure)"
                    slotRef={setSlot}
                    renderSticker={renderSlot}
                  />
                </div>
                <div {...sx(scan.sheetEdge)} />
              </motion.div>
              {/* From 900px the note is on the stage, under the numbers it is about. */}
              <p {...sx(text.label, tone.muted, scan.noteOnStage)}>{SCAN.note}</p>
            </div>
            {load && (
              <FlightLayer
                p={p}
                tick={tick}
                geometry={geometry}
                boxes={boxes}
                phase={stage.phase}
                landed={landed}
                y={raise}
                handle={setHandle}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/* ── The still version ───────────────────────────────────────── */

function StillPanel({ step, children }: { step: number; children: ReactNode }) {
  const copy = SCAN.steps[step]
  return (
    <li {...sx(scan.panel)}>
      <div {...sx(scan.panelText)}>
        <h3 {...sx(text.title, tone.ink)}>{copy.title}</h3>
        <p {...sx(text.body, tone.muted)}>{copy.body}</p>
      </div>
      {children}
    </li>
  )
}

function ScanStill({ load }: { load: boolean }) {
  const days = useMemo(() => sampleDays(), [])
  // The same print, held at two moments of the sequence.
  const untouched = useMotionValue(0)
  const found = useMotionValue((TIMELINE.status.found + TIMELINE.foods.croissant.cut) / 2)
  return (
    <div {...sx(frame.container)}>
      <ol {...sx(scan.panels)} data-scan-still="">
        <StillPanel step={0}>
          <div {...sx(scan.panelPhoto)}>
            <PhotoPrint p={untouched} load={load} />
          </div>
        </StillPanel>
        <StillPanel step={1}>
          <div {...sx(scan.panelPhoto)}>
            <PhotoPrint p={found} load={load} />
          </div>
        </StillPanel>
        <StillPanel step={2}>
          <div {...sx(scan.panelSheet)} aria-hidden="true">
            <DayPage day={days.today} landed={SCAN_FOODS} />
            <div {...sx(scan.sheetEdge)} />
          </div>
        </StillPanel>
      </ol>
    </div>
  )
}

export function Scan() {
  const id = SECTION_IDS.scan
  const sectionRef = useRef<HTMLElement>(null)
  const probeRef = useRef<HTMLDivElement>(null)
  const { reduced } = useLbMotion()
  const short = useShortStage(probeRef)
  const near = useNear(sectionRef)
  const still = reduced || short

  return (
    <section
      ref={sectionRef}
      id={id}
      aria-labelledby={`${id}-title`}
      {...sx(scan.section, !still && scan.sectionTrack)}
      data-scan={still ? 'still' : 'track'}
    >
      <div ref={probeRef} {...sx(scan.probe)} aria-hidden="true" />
      <div {...sx(frame.container)}>
        <SectionHead id={`${id}-title`} title={SCAN.title} />
        <p {...sx(layout.srOnly)}>{SCAN.srSummary}</p>
      </div>
      {still ? <ScanStill load={near} /> : <ScanTrack load={near} />}
      <div {...sx(frame.container)}>
        <p {...sx(text.label, tone.muted, scan.note, !still && scan.noteBelowTrack)}>{SCAN.note}</p>
      </div>
    </section>
  )
}
