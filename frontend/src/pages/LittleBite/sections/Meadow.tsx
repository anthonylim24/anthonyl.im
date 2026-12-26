import { useEffect, type PointerEvent, type RefObject } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { lbAsset } from '../assets'
import { SIDEWAYS } from '../chapters'
import { HERO } from '../content'
import { skyTime } from '../hours'
import type { Stage } from '../nib/stage'
import { ring } from '../tokens.stylex'
import type { Show } from '../useShow'

const WIDE = '@media (min-width: 960px)'
/* A phone on its side: too short for words under the creature, so they stand beside it. The same shape as `SIDEWAYS` in chapters.ts. */
const SIDE = '@media (min-width: 560px) and (max-width: 959.98px) and (max-height: 500px)'
const BESIDE = '@media (min-width: 960px), (min-width: 560px) and (max-width: 959.98px) and (max-height: 500px)'
const CALM = '@media (prefers-reduced-motion: reduce)'

interface Props {
  show: Show
  canvas: RefObject<HTMLCanvasElement | null>
  stage: RefObject<Stage | null>
}

/**
 * The place behind the whole page: a painted still first, then the live scene over it. It holds to the screen while the
 * chapters go by, and takes every touch they leave alone.
 */
export function Meadow({ show, canvas, stage }: Props) {
  const { calm, scene, chapter, visitorHour, line, pet } = show
  /* Where the scene cannot run, the still changes with the story: a grown coat by day, asleep at night. */
  const past = scene === 'still' && chapter !== 'hero'
  const time = !past ? skyTime(visitorHour) : chapter === 'privacy' || chapter === 'app' ? 'asleep' : 'grown'
  const flipped = past && (chapter === 'week' || chapter === 'grow')
  const still = (shape: string, ext: string) => lbAsset(`stills/${time}-${shape}.${ext}`)

  const local = (event: PointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect()
    return [event.clientX - box.left, event.clientY - box.top] as const
  }
  useEffect(() => {
    // The eyes follow the pointer over the panels too.
    const onMove = (event: globalThis.PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.buttons) return
      const box = canvas.current?.getBoundingClientRect()
      if (box) stage.current?.move(event.pointerId, event.clientX - box.left, event.clientY - box.top, true)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => window.removeEventListener('pointermove', onMove)
  }, [canvas, stage])

  return (
    <div {...sx(styles.place)}>
      <span data-screen aria-hidden="true" {...sx(styles.screen)} />
      <picture key={time}>
        {(['avif', 'webp'] as const).flatMap((ext) => [
          <source key={`${ext}-wide`} media="(min-width: 960px)" type={`image/${ext}`} srcSet={still('wide', ext)} />,
          <source key={`${ext}-side`} media={SIDEWAYS} type={`image/${ext}`} srcSet={still('side', ext)} />,
          <source key={`${ext}-tall`} type={`image/${ext}`} srcSet={still('tall', ext)} />,
        ])}
        <img src={still('wide', 'webp')} alt={scene === 'live' ? '' : HERO.scene} fetchPriority="high" draggable={false} {...sx(styles.still, !past && styles.stood, flipped && styles.flipped)} />
      </picture>
      {/* A canvas whose context was let go cannot be drawn on again, so a change of motion gets a new one. */}
      <canvas
        key={calm ? 'calm' : 'lively'}
        ref={canvas}
        role="img"
        aria-label={HERO.scene}
        {...sx(styles.canvas, scene === 'live' && styles.live)}
        onPointerDown={(event) => {
          if (stage.current?.down(event.pointerId, ...local(event))) event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (event.buttons || event.pointerType !== 'mouse') stage.current?.move(event.pointerId, ...local(event), false)
        }}
        onPointerUp={(event) => stage.current?.up(event.pointerId, false)}
        onPointerCancel={(event) => stage.current?.up(event.pointerId, true)}
      />
      <button type="button" onClick={pet} {...sx(styles.pet, ring.sky)}>
        {HERO.pet}
      </button>
      <p role="status" {...sx(layout.srOnly)}>
        {line}
      </p>
    </div>
  )
}

const styles = stylex.create({
  place: { position: 'sticky', top: 0, height: '100lvh', marginBottom: '-100lvh', overflow: 'hidden' },
  screen: { position: 'absolute', height: '100svh', width: 0 },
  still: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: { default: '50% 100%', [SIDE]: '50% 30%' } },
  /* On a phone it is laid so its creature is just where the live one will be. It was painted 600 by 1230 with the creature at
   * 300, 738 and 117 in radius, or on its side 780 by 440 with it at 560, 200 and 80. `paintedAt` in chapters.ts does the same sum. */
  stood: {
    '--k': {
      default: 'max(var(--nib-r, 30vw), 19.5vw, var(--nib-y, 60svh) / 6.3, (100lvh - var(--nib-y, 60svh)) / 4.2)',
      [SIDE]: 'max(var(--nib-r, 26svh), var(--nib-x, 76vw) / 7, (100vw - var(--nib-x, 76vw)) / 2.75, var(--nib-y, 49svh) / 2.5, (100lvh - var(--nib-y, 49svh)) / 3)',
    },
    inset: { default: 'auto', [WIDE]: 0 },
    left: { default: 'calc(var(--nib-x, 50vw) - var(--k) * 300 / 117)', [WIDE]: 0, [SIDE]: 'calc(var(--nib-x, 76vw) - var(--k) * 7)' },
    top: { default: 'calc(var(--nib-y, 60svh) - var(--k) * 738 / 117)', [WIDE]: 0, [SIDE]: 'calc(var(--nib-y, 49svh) - var(--k) * 2.5)' },
    width: { default: 'calc(var(--k) * 600 / 117)', [WIDE]: '100%', [SIDE]: 'calc(var(--k) * 9.75)' },
    height: { default: 'calc(var(--k) * 1230 / 117)', [WIDE]: '100%', [SIDE]: 'calc(var(--k) * 5.5)' },
    maxWidth: 'none',
  },
  /* The words are on the other side. */
  flipped: { transform: { default: 'none', [BESIDE]: 'scaleX(-1)' } },
  canvas: {
    position: 'absolute',
    inset: 0,
    display: 'block',
    width: '100%',
    height: '100%',
    opacity: 0,
    touchAction: 'pan-y',
    transitionProperty: 'opacity',
    transitionDuration: { default: '500ms', [CALM]: '0ms' },
    WebkitTapHighlightColor: 'transparent',
    userSelect: 'none',
  },
  live: { opacity: 1 },
  /* There for the keyboard: it comes into view when it is tabbed to. */
  pet: {
    position: 'absolute',
    left: '50%',
    top: '12px',
    minHeight: '44px',
    paddingInline: '20px',
    borderWidth: 0,
    borderRadius: '999px',
    backgroundColor: '#FFFBF0',
    color: '#10243F',
    fontFamily: 'var(--lb-display)',
    fontWeight: 800,
    opacity: { default: 0, ':focus-visible': 1 },
    pointerEvents: 'none',
    transform: 'translateX(-50%)',
  },
})
