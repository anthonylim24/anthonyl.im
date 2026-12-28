import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { APP_STORE_URL, CLOSING, FOOTER, NAME } from '../content'
import { browserShareEnv, pageAddress, sharePage } from '../share'
import { button, ring, text } from '../tokens.stylex'
import { Chapter } from './Chapter'

const NOTE_MS = 3200

/** Morning again. The app is not out yet, so the one thing to do is pass the page on. */
export function Closing() {
  const [note, setNote] = useState('')
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])

  const share = async () => {
    const outcome = await sharePage(browserShareEnv(), { title: NAME, url: pageAddress(window.location) })
    if (outcome !== 'copied' && outcome !== 'failed') return
    setNote(outcome === 'copied' ? CLOSING.copied : CLOSING.failed)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNote(''), NOTE_MS)
  }

  const soon = APP_STORE_URL === null
  return (
    <Chapter id="closing" title={soon ? CLOSING.title : CLOSING.titleLive}>
      <p {...sx(text.body)}>{soon ? CLOSING.body : CLOSING.bodyLive}</p>
      <div {...sx(styles.action)}>
        {soon ? (
          <button type="button" onClick={() => void share()} {...sx(button.base, button.main, ring.base)}>
            {CLOSING.button}
          </button>
        ) : (
          <a href={APP_STORE_URL ?? undefined} {...sx(button.base, button.main, ring.base)}>
            {CLOSING.store}
          </a>
        )}
        <span role="status" {...sx(text.strong)}>
          {note}
        </span>
      </div>
      <footer {...sx(styles.footer)}>
        <p {...sx(text.fine)}>{FOOTER.disclaimer}</p>
        <p {...sx(text.fine)}>{FOOTER.credits}</p>
        <nav aria-label={NAME} {...sx(styles.links)}>
          <a href="/littlebite/privacy" {...sx(styles.link, ring.base)}>{FOOTER.privacy}</a>
          <a href="/littlebite/support" {...sx(styles.link, ring.base)}>{FOOTER.support}</a>
          <Link to="/" {...sx(styles.link, ring.base)}>{FOOTER.madeBy}</Link>
        </nav>
      </footer>
    </Chapter>
  )
}

const styles = stylex.create({
  action: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 18px' },
  footer: { display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '4px' },
  links: { display: 'flex', flexWrap: 'wrap', gap: '0 20px' },
  link: {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: '44px',
    borderRadius: '8px',
    color: 'var(--lb-ink)',
    fontWeight: 700,
    fontSize: '0.9375rem',
    textDecorationLine: 'underline',
    textUnderlineOffset: '3px',
  },
})
