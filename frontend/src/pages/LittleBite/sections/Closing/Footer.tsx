import { Link } from 'react-router-dom'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FOOTER } from '../../foundation/content'
import { frame, ring } from '../../foundation/tokens.stylex'
import { text, tone } from '../../foundation/type.stylex'

/*
 * The footer (direction 3.9): fine print on paper under one thin rule, nothing boxed. From 900px
 * three columns of the grid: the disclaimer, the credits, then who made it at the trailing edge;
 * under 900px the three stack.
 * `Privacy policy` and `Support` join the last column only once those pages are published: give
 * them an address here and they appear. Until then nothing links to nothing.
 */
const PUBLISHED: readonly { label: string; href: string }[] = [
  // { label: FOOTER.privacyPolicy, href: '…' },
  // { label: FOOTER.support, href: '…' },
]

export function Footer() {
  return (
    <footer {...sx(frame.container, styles.footer)}>
      <div {...sx(frame.grid, styles.grid)}>
        <p {...sx(text.fine, tone.muted, styles.disclaimer)}>{FOOTER.disclaimer}</p>
        <p {...sx(text.fine, tone.muted, styles.credits)}>{FOOTER.credits}</p>
        <div {...sx(styles.links)}>
          <Link to={FOOTER.madeByHref} {...sx(text.fine, styles.link, ring.paper)}>
            {FOOTER.madeBy}
          </Link>
          {PUBLISHED.map((page) => (
            <a key={page.label} href={page.href} {...sx(text.fine, styles.link, ring.paper)}>
              {page.label}
            </a>
          ))}
        </div>
      </div>
    </footer>
  )
}

const LARGE = '@media (min-width: 900px)'

const styles = stylex.create({
  footer: {
    paddingBottom: 'calc(40px + env(safe-area-inset-bottom, 0px))',
  },
  grid: {
    rowGap: '12px',
    alignItems: 'baseline',
    paddingTop: { default: '20px', [LARGE]: '24px' },
    borderTopWidth: 'var(--lb-rule-thin)',
    borderTopStyle: 'solid',
    borderTopColor: 'var(--lb-ink)',
  },
  disclaimer: {
    gridColumn: { default: '1 / -1', [LARGE]: '1 / span 4' },
    textWrap: 'balance',
  },
  credits: {
    gridColumn: { default: '1 / -1', [LARGE]: '5 / span 5' },
    textWrap: 'balance',
  },
  links: {
    gridColumn: { default: '1 / -1', [LARGE]: '10 / -1' },
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: { default: 'flex-start', [LARGE]: 'flex-end' },
    columnGap: '20px',
  },
  // A 44px target that takes no more room than its line: the padding is given back by the margin.
  link: {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: '44px',
    marginBlock: '-12px',
    textDecorationLine: 'underline',
    textDecorationThickness: '1px',
    textUnderlineOffset: '3px',
    borderRadius: '4px',
    whiteSpace: 'nowrap',
    color: { default: 'var(--lb-ink-muted)', ':hover': 'var(--lb-ink)' },
  },
})
