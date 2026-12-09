import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { motion, useMotionValue, useMotionValueEvent, useScroll, useSpring, useTransform } from 'motion/react'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { FOODS, SCAN, SECTION_IDS, sampleDays } from '../../foundation/content'
import { DayPage } from '../../foundation/DayPage'
import { springs, useLbMotion } from '../../foundation/motion'
import { Sticker, type StickerHandle } from '../../foundation/Sticker'
import { stickerAspect, type FoodId } from '../../foundation/stickers'
import { frame } from '../../foundation/tokens.stylex'
import { text, tone } from '../../foundation/type.stylex'
import { FlightLayer, type Geometry } from './FlightLayer'
import { OUTLINES, PHOTO } from './outlines'
import { PhotoPrint } from './PhotoPrint'
import { scan } from './scan.stylex'
import { SCAN_FOODS, STAGES, TIMELINE, raiseAt, registeredBox, stageIndexAt, type Box, type ScanFood } from './timeline'

/*
 * Scan, the signature (direction 3.2): the visitor scrolls, the croissant and the latte are
 * traced, cut, peeled off the photograph and pressed onto today's page, and the day's one figure
 * counts them. The step is the headline: one display line in a box of fixed height, its folio
 * beside it, swapped by a fade. The section's name is for assistive tech only.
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

/**
 * Under 900px, how much of the photo the page may come up over on the last step: its foot, under
 * the name tags. The photo's size on a short stage counts on it (`photoSpot`, scan.stylex.ts).
 */
const COVER = 0.25
/** Under 900px: room under a slot for its two caption lines and a little paper. */
const CAPTION = 56
/**
 * From 900px, the most the gap over the photo opens so that its foot is the sheet's. A sheet taller
 * than that (a narrow window's) runs on past the photo, which stays under its step.
 */
const MAX_GAP = 48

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

/** `2 / 3`: which step, in tomato. Seen, not read: the list says which step is current. */
function Folio({ step }: { step: number }) {
  return (
    <p {...sx(scan.folio)} aria-hidden="true">
      {step + 1} / {SCAN.steps.length}
    </p>
  )
}

/**
 * The three steps in one fixed box: only the active one shows, its last line on the box's foot and
 * its folio at the right of that line. The others stay in the tree for screen readers.
 */
function Steps({ active }: { active: number }) {
  return (
    <ol {...sx(scan.steps)}>
      {SCAN.steps.map((step, index) => (
        <li key={step} {...sx(scan.step, index === active && scan.stepActive)} aria-current={index === active ? 'step' : undefined}>
          <h3 {...sx(scan.stepTitle)}>{step}</h3>
          <Folio step={index} />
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
  const leadRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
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
    const lead = leadRef.current
    const sheet = sheetRef.current
    if (!inner || !photo || !stageEl || !lead || !sheet) return
    const wide = typeof window.matchMedia === 'function' && window.matchMedia(WIDE).matches
    if (wide) {
      // The photo's foot on the sheet's, measured with the gap over the photo shut (scan.stylex.ts).
      stageEl.style.setProperty('--lb-scan-gap', '0px')
      const need = Math.round(sheet.offsetHeight - lead.offsetHeight)
      stageEl.style.setProperty('--lb-scan-gap', `${need > 0 && need <= MAX_GAP ? need : 0}px`)
      // The stage is as tall as what it holds, and rests centred under the bar.
      stageEl.style.setProperty('--lb-scan-h', `${stageEl.offsetHeight}px`)
    } else {
      stageEl.style.removeProperty('--lb-scan-gap')
      stageEl.style.removeProperty('--lb-scan-h')
    }
    const origin = inner.getBoundingClientRect()
    const print = photo.getBoundingClientRect()
    if (print.width === 0) return
    // The page is measured where it rests: take the raise back out.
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
        cy: print.top - origin.top + on.cy * k,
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
    let by = 0
    if (!wide) {
      // A stage too short to show the slots brings the page up over the photo's foot.
      const foot = stageEl.getBoundingClientRect().bottom
      by = Math.round(Math.max(0, Math.min(lowest + CAPTION - foot, print.height * COVER)))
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
            <div ref={leadRef} {...sx(scan.lead)}>
              <Steps active={stage.step} />
              <div {...sx(scan.photoSpot)}>
                <PhotoPrint ref={photoRef} p={p} load={load} onReady={onPrintReady} />
              </div>
            </div>
            <div {...sx(scan.side)}>
              <motion.div ref={sheetRef} {...sx(scan.sheetSpot)} style={{ y: raise }} aria-hidden="true">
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
              <p {...sx(text.fine, tone.muted, scan.noteOnStage)}>{SCAN.note}</p>
            </div>
            {load && (
              <FlightLayer
                p={p}
                tick={tick}
                geometry={geometry}
                boxes={boxes}
                phase={stage.phase}
                landed={landed}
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
  return (
    <li {...sx(scan.panel)}>
      <div {...sx(scan.panelText)}>
        <Folio step={step} />
        <h3 {...sx(scan.stepTitle, tone.ink)}>{SCAN.steps[step]}</h3>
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
      <h2 id={`${id}-title`} {...sx(layout.srOnly)}>
        {SCAN.title}
      </h2>
      <p {...sx(layout.srOnly)}>{SCAN.srSummary}</p>
      {still ? <ScanStill load={near} /> : <ScanTrack load={near} />}
      <div {...sx(frame.container)}>
        <p {...sx(text.fine, tone.muted, scan.note, !still && scan.noteBelowTrack)}>{SCAN.note}</p>
      </div>
    </section>
  )
}
