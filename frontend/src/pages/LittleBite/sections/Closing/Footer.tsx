import { Link } from 'react-router-dom'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FOOTER } from '../../foundation/content'
import { frame, ring } from '../../foundation/tokens.stylex'
import { text, tone } from '../../foundation/type.stylex'

/*
 * The footer (direction 3.9): rows of type over rules, on paper. Nothing is boxed.
 * `Privacy policy` and `Support` join the rows only once those pages are published: give them
 * an address here and they appear. Until then nothing links to nothing.
 */
const PUBLISHED: readonly { label: string; href: string }[] = [
  // { label: FOOTER.privacyPolicy, href: '…' },
  // { label: FOOTER.support, href: '…' },
]

export function Footer() {
  return (
    <footer {...sx(frame.container, styles.footer)}>
      <div {...sx(styles.row)}>
        <p {...sx(text.label, tone.muted, styles.line)}>{FOOTER.disclaimer}</p>
      </div>
      <div {...sx(styles.row)}>
        <Link to={FOOTER.madeByHref} {...sx(text.label, tone.muted, styles.link, ring.paper)}>
          {FOOTER.madeBy}
        </Link>
        {PUBLISHED.map((page) => (
          <a key={page.label} href={page.href} {...sx(text.label, tone.muted, styles.link, ring.paper)}>
            {page.label}
          </a>
        ))}
      </div>
      <div {...sx(styles.row)}>
        <p {...sx(text.label, tone.muted, styles.line)}>{FOOTER.credits}</p>
      </div>
    </footer>
  )
}

const styles = stylex.create({
  footer: {
    paddingBottom: 'calc(40px + env(safe-area-inset-bottom, 0px))',
    // Off screen for most of a visit: skip its layout until it is near (direction 4.5).
  },
  // A row is a 1.5px rule with its type under it.
  row: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: '24px',
    minHeight: '56px',
    paddingBlock: '6px',
    borderTopWidth: 'var(--lb-rule)',
    borderTopStyle: 'solid',
    borderTopColor: 'var(--lb-ink)',
  },
  line: {
    margin: 0,
    paddingBlock: '10px',
    maxWidth: '46em',
  },
  link: {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: '44px',
    textDecorationLine: 'underline',
    textDecorationThickness: '1.5px',
    textUnderlineOffset: '3px',
    borderRadius: '4px',
    color: { default: 'var(--lb-ink-muted)', ':hover': 'var(--lb-ink)' },
  },
})
