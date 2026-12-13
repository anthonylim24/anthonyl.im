import { ArrowDownRight } from 'lucide-react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { APP_STORE_URL, SECTION_IDS, TOP_BAR } from '../foundation/content'
import { lbAsset } from '../foundation/stickers'
import { frame, ring } from '../foundation/tokens.stylex'

export function TopBar() {
  return (
    <nav {...sx(styles.bar)} aria-label={TOP_BAR.name}>
      <div {...sx(frame.container, styles.row)}>
        <a href={`#${SECTION_IDS.hero}`} {...sx(styles.link, styles.brand, ring.hero)}>
          <picture>
            <source media="(prefers-color-scheme: dark)" srcSet={lbAsset('icon-dark.webp?v=porcelain-1')} />
            <img {...sx(styles.icon)} src={lbAsset('icon.webp?v=porcelain-1')} width={144} height={144} alt="" />
          </picture>
          {TOP_BAR.name}
        </a>
        <div {...sx(styles.links)}>
          <a href={`#${SECTION_IDS.scan}`} {...sx(styles.link, ring.hero)}>How it works</a>
          <a href={`#${SECTION_IDS.stickItOn}`} {...sx(styles.link, ring.hero)}>Try it</a>
          <a href={`#${SECTION_IDS.privacy}`} {...sx(styles.link, ring.hero)}>Privacy</a>
        </div>
        <a
          href={APP_STORE_URL ?? TOP_BAR.pillHref}
          {...(APP_STORE_URL === null ? {} : { target: '_blank', rel: 'noreferrer' })}
          {...sx(styles.link, styles.pill, ring.hero)}
        >
          {APP_STORE_URL === null ? TOP_BAR.pill : TOP_BAR.pillLive}
          <ArrowDownRight size={18} strokeWidth={2.5} aria-hidden />
        </a>
      </div>
    </nav>
  )
}

const styles = stylex.create({
  bar: {
    position: 'sticky',
    top: 0,
    zIndex: 30,
    paddingTop: 'env(safe-area-inset-top, 0px)',
    backgroundColor: 'var(--lb-hero)',
    color: 'var(--lb-ink)',
  },
  row: {
    display: 'flex',
    height: '56px',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: '8px',
  },
  links: {
    display: { default: 'none', '@media (min-width: 750px)': 'flex' },
    columnGap: 'clamp(24px, 3.5vw, 56px)',
  },
  link: {
    display: 'inline-flex',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: '44px',
    minWidth: '44px',
    borderRadius: '999px',
    fontWeight: 700,
    fontSize: '16px',
    color: { default: 'inherit', ':hover': 'var(--lb-accent-text)' },
    textDecorationLine: 'none',
  },
  brand: {
    columnGap: '0.28em',
    fontFamily: 'var(--lb-display)',
    fontSize: 'clamp(21px, 6.8vw, 34px)',
    fontWeight: 800,
    letterSpacing: '-0.02em',
    lineHeight: 1,
  },
  icon: {
    display: 'block',
    width: '1.25em',
    height: '1.25em',
    borderRadius: '24%',
  },
  pill: {
    columnGap: '6px',
    paddingInline: 'clamp(12px, 3vw, 22px)',
    fontSize: 'clamp(14px, 3.8vw, 16px)',
    backgroundColor: { default: 'var(--lb-breakfast)', ':hover': 'var(--lb-dinner)' },
    color: { default: 'inherit', ':hover': 'var(--lb-ink)' },
  },
})
