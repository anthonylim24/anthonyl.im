import { useEffect, useRef, useState } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FieldTag, Toast } from '../../foundation/Buttons'
import { APP_STORE_URL, CLOSING, HERO, SECTION_IDS } from '../../foundation/content'
import { Field } from '../../foundation/Field'
import { Eyebrow, GiantWord } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'
import { Footer } from './Footer'
import { Mark } from './Mark'
import { browserShareEnv, pageAddress, sharePage } from './share'

/*
 * Coming soon, and the footer (direction 3.9). The honest call to action: the app is not on the
 * App Store, so the one thing to do here is pass the page on.
 *
 * Top to bottom: the tomato field (eyebrow, the giant word, one sentence, the button) with the
 * mark standing across its lower edge; the paper the mark's lower half stands on; then the
 * footer. A strip of screenshots, when there is one, goes between those last two (see STRIP).
 *
 * With `APP_STORE_URL` set, the word becomes `Out now.` and the button is the store link.
 */

/** How long the toast stays, in ms. */
const TOAST_MS = 2600

/** Where a strip of phone-frame screenshots will stand, above the footer. Nothing yet. */
const STRIP = null

export function Closing() {
  const id = SECTION_IDS.closing
  const [hot, setHot] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mounted = useRef(true)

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
    setToast(CLOSING.toast)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setToast(null), TOAST_MS)
  }

  const warm = { onPointerEnter: () => setHot(true), onPointerLeave: () => setHot(false), onFocus: () => setHot(true), onBlur: () => setHot(false) }

  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(styles.section)}>
      <Field tone="tomato" minHeight="72svh" edge={<Mark hot={hot} />}>
        <div {...sx(styles.content)}>
          <Eyebrow on="tomato">{CLOSING.eyebrow}</Eyebrow>
          <div {...sx(styles.word)}>
            <GiantWord as="h2" id={`${id}-title`}>
              {APP_STORE_URL === null ? CLOSING.word : CLOSING.wordLive}
            </GiantWord>
          </div>
          <p {...sx(text.body, tone.onTomato, styles.body)}>{CLOSING.body}</p>
          <div {...sx(styles.action)}>
            {APP_STORE_URL === null ? (
              <FieldTag on="tomato" onClick={() => void share()} {...warm}>
                {CLOSING.button}
              </FieldTag>
            ) : (
              <FieldTag on="tomato" href={APP_STORE_URL} {...warm}>
                {HERO.statusLive}
              </FieldTag>
            )}
          </div>
        </div>
      </Field>
      <div {...sx(styles.hang)} aria-hidden="true" />
      {STRIP}
      <Footer />
      <Toast message={toast} />
    </section>
  )
}

const styles = stylex.create({
  section: {
    position: 'relative',
    // The mark's scale: 240px under 600px, 320px, 360px, then 420px from 1100px.
    '--mark-k': {
      default: 0.5714,
      '@media (min-width: 600px)': 0.762,
      '@media (min-width: 900px)': 0.857,
      '@media (min-width: 1100px)': 1,
    },
  },
  content: {
    flexGrow: 1,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'flex-start',
    paddingTop: 'clamp(72px, 10vw, 160px)',
    // Under 900px the mark stands under the words, so the field keeps the mark's upper half clear of them.
    paddingBottom: {
      default: 'calc(222px * var(--mark-k) + 32px)',
      '@media (min-width: 900px)': 'clamp(72px, 10vw, 160px)',
    },
    // Columns 1 to 7 of 12 from 900px; the mark has 8 to 12.
    maxWidth: { default: 'none', '@media (min-width: 900px)': '58%' },
  },
  word: {
    marginTop: { default: '16px', '@media (min-width: 900px)': '24px' },
  },
  body: {
    marginTop: { default: '24px', '@media (min-width: 900px)': '32px' },
    maxWidth: '26em',
  },
  action: {
    marginTop: { default: '28px', '@media (min-width: 900px)': '32px' },
  },
  // The paper the mark's lower half stands on.
  hang: {
    height: 'calc(222px * var(--mark-k) + 56px)',
  },
})
