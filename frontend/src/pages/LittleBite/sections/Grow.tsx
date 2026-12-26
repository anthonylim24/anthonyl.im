import { useRef, type PointerEvent } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { GROW, WEARABLES } from '../content'
import { text } from '../tokens.stylex'
import type { Show } from '../useShow'
import { Chapter } from './Chapter'

const WIDE = '@media (min-width: 960px)'

/** Growing up and dressing up, both on the creature itself. */
export function Grow({ show }: { show: Show }) {
  const { age, setAge, ages, wearable, setWearable } = show
  const from = useRef<number | null>(null)
  const slide = (e: PointerEvent<HTMLElement>) => {
    if (from.current === null) return
    const track = e.currentTarget
    if (!track.hasPointerCapture(e.pointerId)) {
      if (Math.abs(e.clientX - from.current) < 6) return
      track.setPointerCapture(e.pointerId)
    }
    const box = track.getBoundingClientRect()
    const at = Math.floor(((e.clientX - box.left) / box.width) * ages.length)
    setAge(Math.min(ages.length - 1, Math.max(0, at)))
  }
  const release = () => {
    from.current = null
  }
  return (
    <Chapter id="grow" title={GROW.title} side="right" screens={2}>
      <p {...sx(text.body)}>{GROW.body}</p>
      <fieldset {...sx(styles.set)}>
        <legend {...sx(styles.legend)}>{GROW.ages}</legend>
        <div
          onPointerDown={(e) => {
            if (e.isPrimary && e.button === 0) from.current = e.clientX
          }}
          onPointerMove={slide}
          onPointerUp={release}
          onPointerCancel={release}
          onPointerLeave={release}
          {...sx(styles.ages)}
        >
          {ages.map((id, i) => (
            <label key={id} {...sx(styles.age)}>
              <input type="radio" name="age" checked={age === i} onChange={() => setAge(i)} {...sx(layout.srOnly)} />
              <span aria-hidden="true" {...sx(styles.track, i < age && styles.passed, i === age && i > 0 && i < ages.length - 1 && styles.half, i === age && i === ages.length - 1 && styles.passed, i === 0 && styles.first, i === ages.length - 1 && styles.last)}>
                <span {...sx(styles.dot, i <= age && styles.reached, i === age && styles.here)} style={{ width: `${12 + i * 5}px`, height: `${12 + i * 5}px` }} />
              </span>
              <span {...sx(styles.name, i === age && styles.on)}>{GROW.names[id]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset {...sx(styles.set)}>
        <legend {...sx(styles.legend)}>{GROW.wear}</legend>
        <div {...sx(styles.clothes)}>
          {WEARABLES.map(({ id, name }) => (
            <label key={id} {...sx(styles.garment, wearable === id && styles.chosen)}>
              <input type="radio" name="wear" checked={wearable === id} onChange={() => setWearable(id)} {...sx(layout.srOnly)} />
              {name}
            </label>
          ))}
        </div>
      </fieldset>
      <p {...sx(text.fine)}>{GROW.streak}</p>
    </Chapter>
  )
}

const focus = {
  outlineStyle: { default: 'none', ':has(:focus-visible)': 'solid' },
  outlineWidth: '3px',
  outlineOffset: '3px',
  outlineColor: 'var(--lb-link)',
} as const

const styles = stylex.create({
  set: { margin: 0, padding: 0, borderWidth: 0, minWidth: 0 },
  legend: { padding: 0, marginBottom: '8px', fontWeight: 700, fontSize: '1rem' },
  ages: { userSelect: 'none', touchAction: 'pan-y', display: 'grid', gridTemplateColumns: 'repeat(5, minmax(min-content, 1fr))' },
  age: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '2px',
    minHeight: '56px',
    borderRadius: '16px',
    cursor: 'pointer',
    ...focus,
  },
  track: {
    display: 'grid',
    placeItems: 'center',
    width: '100%',
    height: '34px',
    backgroundImage: 'linear-gradient(var(--lb-rule), var(--lb-rule))',
    backgroundRepeat: 'no-repeat',
    backgroundSize: '100% 4px',
    backgroundPosition: 'center',
  },
  passed: { backgroundImage: 'linear-gradient(var(--lb-ink), var(--lb-ink))' },
  half: { backgroundImage: 'linear-gradient(90deg, var(--lb-ink) 50%, var(--lb-rule) 50%)' },
  first: { backgroundSize: '50% 4px', backgroundPosition: '100% 50%' },
  last: { backgroundSize: '50% 4px', backgroundPosition: '0 50%' },
  dot: { borderRadius: '999px', backgroundColor: 'var(--lb-rule)' },
  reached: { backgroundColor: 'var(--lb-ink)' },
  here: { boxShadow: '0 0 0 4px var(--lb-paper), 0 0 0 7px var(--lb-ink)' },
  name: { fontWeight: 700, fontSize: { default: 'min(0.875rem, 4.6vw)', [WIDE]: '1rem' }, color: 'var(--lb-soft)' },
  on: { color: 'var(--lb-ink)' },
  clothes: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  garment: {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: '44px',
    paddingInline: { default: '14px', [WIDE]: '18px' },
    borderRadius: '999px',
    backgroundColor: { default: 'var(--lb-deep)', ':hover': 'var(--lb-rule)' },
    fontWeight: 700,
    fontSize: { default: '0.875rem', [WIDE]: '1rem' },
    cursor: 'pointer',
    ...focus,
  },
  chosen: { backgroundColor: 'var(--lb-ink)', color: 'var(--lb-paper)' },
})
