import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { FieldTag } from '../../foundation/Buttons'
import { APP_STORE_URL, CLOSING, HERO, SECTION_IDS } from '../../foundation/content'
import { Field } from '../../foundation/Field'
import { beats, springs, useLbMotion } from '../../foundation/motion'
import { formatFigure } from '../../foundation/figures'
import { GiantWord } from '../../foundation/Type'
import { text } from '../../foundation/type.stylex'
import { dayKcal, useVisitorDay } from '../../foundation/visitorDay'
import { Footer } from './Footer'
import { Mark } from './Mark'
import { browserShareEnv, pageAddress, sharePage } from './share'

/*
 * Coming soon, and the footer (direction 3.9). The honest call to action: the app is not on the
 * App Store, so the one thing to do here is pass the page on.
 *
 * Top to bottom: the accent field (the giant word, then the button) with the
 * mark standing across its lower edge; the paper the mark's lower half stands on; then the
 * footer. A strip of screenshots, when there is one, goes between those last two (see STRIP).
 *
 * With `APP_STORE_URL` set, the word becomes `Out now.` and the button is the store link.
 *
 * A copied link is said where the eye already is: a small stamp, pressed on beside the button.
 */

/** How long the toast stays, in ms. */
const TOAST_MS = 2600

/** What of the mark (its 444px box) hangs below the field's edge: half, less its lift. */
const HANG = '(222px - var(--mark-lift)) * var(--mark-k)'

/** The field's least height: 72svh, but never so tall that the mark's lower part falls below the first screen. */
const FIELD_MIN = `min(72svh, calc(100svh - ${HANG} - 12px))`

/** Where a strip of phone-frame screenshots will stand, above the footer. Nothing yet. */
const STRIP = null

export function Closing() {
  const id = SECTION_IDS.closing
  const [hot, setHot] = useState(false)
  // Each copy is its own stamp (a new key), so copying twice presses it on twice.
  const [toast, setToast] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mounted = useRef(true)
  const kcal = dayKcal(useVisitorDay())

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimeout(timer.current)
    }
  }, [])

  const share = async () => {
    const outcome = await sharePage(browserShareEnv(), { title: HERO.wordmarkLabel, url: pageAddress(window.location) })
    // A native sheet is its own feedback. Only a copy needs saying.
    if (outcome !== 'copied' || !mounted.current) return
    setToast((count) => (count ?? 0) + 1)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setToast(null), TOAST_MS)
  }

  // Hover lifts the corner further, and so does focus from the keyboard; a click's focus does not,
  // so the visitor's stickers are not left under the flap after they share.
  const warm = {
    onPointerEnter: () => setHot(true),
    onPointerLeave: () => setHot(false),
    onFocus: () => setHot(document.activeElement?.matches(':focus-visible') ?? false),
    onBlur: () => setHot(false),
  }

  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(styles.section)}>
      <Field
        tone="accent"
        minHeight={FIELD_MIN}
        edge={
          <>
            <Mark hot={hot} />
            {/* What the stamp under the mark's corner says. */}
            <span {...sx(layout.srOnly)}>{CLOSING.stampSpoken(formatFigure(kcal))}</span>
          </>
        }
      >
        <div {...sx(styles.content)}>
          <GiantWord as="h2" id={`${id}-title`}>
            {APP_STORE_URL === null ? CLOSING.word : CLOSING.wordLive}
          </GiantWord>
          <div {...sx(styles.action)}>
            {APP_STORE_URL === null ? (
              <>
                <FieldTag on="accent" onClick={() => void share()} {...warm}>
                  {CLOSING.button}
                </FieldTag>
                <Copied stamp={toast} />
              </>
            ) : (
              <FieldTag on="accent" href={APP_STORE_URL} {...warm}>
                {HERO.statusLive}
              </FieldTag>
            )}
          </div>
        </div>
      </Field>
      <div {...sx(styles.hang)} aria-hidden="true" />
      {STRIP}
      <Footer />
    </section>
  )
}

/**
 * "Link copied." as a small stamp beside the button: its words in one rule, leaning. It is pressed
 * on (held a little large and turned further, then down on `snappy`), and under reduced motion it
 * fades in level. The status region is always there, so the message is read when it arrives.
 */
function Copied({ stamp }: { stamp: number | null }) {
  const { reduced } = useLbMotion()
  return (
    <span {...sx(styles.status)} role="status" aria-live="polite" aria-atomic="true">
      {stamp !== null && (
        <motion.span
          key={stamp}
          {...sx(text.label, styles.stamp)}
          initial={reduced ? { opacity: 0, rotate: 0 } : { opacity: 1, rotate: -7, scale: 1.12 }}
          animate={reduced ? { opacity: 1, rotate: 0 } : { opacity: 1, rotate: -3, scale: 1 }}
          transition={reduced ? beats.fade : springs.snappy}
        >
          {CLOSING.toast}
        </motion.span>
      )}
    </span>
  )
}

/** The giant word's size (`text.giantWord`), and the room between its box and the button: a quarter of it. */
const WORD_SIZE = 'clamp(96px, 15vw, 240px)'
const WORD_GAP = `max(28px, ${WORD_SIZE} * 0.24)`

/** Half the room the first screen leaves around the words from 900px; the top takes a little more, clear of the bar. */
const DESK_ROOM = `50svh - (0.84 * ${WORD_SIZE} + ${WORD_GAP} + 44px) / 2 - (${HANG} + 12px) / 2`

const styles = stylex.create({
  section: {
    position: 'relative',
    // The mark's scale: 280px under 600px, 320px, 360px, then 420px from 1100px.
    '--mark-k': {
      default: 0.6667,
      '@media (min-width: 600px)': 0.762,
      '@media (min-width: 900px)': 0.857,
      '@media (min-width: 1100px)': 1,
    },
    // From 900px, beside the words, the mark stands higher on the field, so the paper under the field
    // is no deeper than the mark needs. 108px puts the stamp under its corner wholly on the field
    // (its foot is 97px under the disc's center), never astride the edge.
    '--mark-lift': { default: '0px', '@media (min-width: 900px)': '108px' },
  },
  content: {
    flexGrow: 1,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'flex-start',
    // From 900px the words and the whole mark share the first screen: in a short window the field
    // gives up the room around the words (the word's box, the gap, the 44px button; under the field,
    // the mark's lower part and 12px of paper).
    paddingTop: { default: 'clamp(72px, 10vw, 160px)', '@media (min-width: 900px)': `clamp(72px, min(10vw, ${DESK_ROOM} + 8px), 160px)` },
    // Under 900px the mark stands under the words, so the field keeps the mark's upper half clear of them.
    paddingBottom: {
      default: 'calc(222px * var(--mark-k) + 32px)',
      '@media (min-width: 900px)': `clamp(48px, min(10vw, ${DESK_ROOM} - 8px), 160px)`,
    },
    // Columns 1 to 7 of 12 from 900px; the mark has 8 to 12.
    maxWidth: { default: 'none', '@media (min-width: 900px)': '58%' },
  },
  // The button, and the stamp's place beside it: the stamp takes no room, so nothing moves when it comes.
  action: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    marginTop: WORD_GAP,
  },
  status: {
    position: 'absolute',
    left: 'calc(100% + 16px)',
    top: '50%',
    transform: 'translateY(-50%)',
    display: 'flex',
    pointerEvents: 'none',
  },
  stamp: {
    display: 'block',
    paddingBlock: '7px',
    paddingInline: '12px',
    borderWidth: 'var(--lb-rule)',
    borderStyle: 'solid',
    borderColor: 'currentColor',
    borderRadius: '10px',
    color: 'var(--lb-on-accent)',
    whiteSpace: 'nowrap',
  },
  // The paper the mark's lower part stands on: the footer's rule is 64px under the disc (which is
  // 12px inside its box).
  hang: {
    height: `calc(${HANG} - 12px * var(--mark-k) + 64px)`,
  },
})
