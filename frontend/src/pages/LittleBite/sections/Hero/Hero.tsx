import { useRef } from 'react'
import { ArrowDown } from 'lucide-react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { HERO, SECTION_IDS } from '../../foundation/content'
import { lbAsset } from '../../foundation/stickers'
import { frame, ring } from '../../foundation/tokens.stylex'
import { HEAP } from './heap'
import { HeroStickers } from './HeroStickers'

export function Hero() {
  const root = useRef<HTMLElement>(null)
  const host = useRef<HTMLDivElement>(null)
  return (
    <header ref={root} id={SECTION_IDS.hero} aria-labelledby="top-title" {...sx(styles.root)}>
      <div {...sx(frame.container, styles.inner)}>
        <div {...sx(styles.copy)}>
          <h1 id="top-title" {...sx(styles.title)}>
            {HERO.title} <br />{HERO.middle} <br />
            <span {...sx(styles.last)}>
              {HERO.end}
              <svg viewBox="0 0 400 32" aria-hidden="true" {...sx(styles.swash)}>
                <path d="M5 25Q174 -5 394 12Q197 7 92 26" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </h1>
          <p {...sx(styles.subtitle)}>{HERO.subtitle}</p>
          <a href={HERO.buttonHref} {...sx(styles.button, ring.lilac)}>
            {HERO.button}
            <ArrowDown size={21} strokeWidth={2.5} aria-hidden />
          </a>
        </div>
        <div {...sx(styles.art)}>
          <svg viewBox="0 0 600 640" aria-hidden="true" {...sx(styles.doodles)}>
            <g fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round">
              <path d="M58 55l-19 -21m50 6l-4 -35m33 39l9 -21M562 341l23 -16m-15 43l24 2m-30 20l15 10" />
            </g>
            <g fill="var(--lb-cream)">
              <path d="M516 103q6 37 35 40q-31 4 -35 41q-7 -37 -36 -41q30 -6 36 -40M558 88q2 18 17 20q-15 3 -17 21q-3 -18 -18 -21q15 -2 18 -20" />
              <path d="M75 318q6 35 32 39q-26 6 -32 39q-4 -33 -31 -39q27 -4 31 -39" />
            </g>
          </svg>
          <div {...sx(styles.phone)}>
            <picture>
              <source media="(prefers-color-scheme: dark)" srcSet={lbAsset('journal-dark.webp')} />
              <img
                {...sx(styles.screen)}
                src={lbAsset('journal.webp')}
                width={768}
                height={1670}
                fetchPriority="high"
                alt={HERO.screen}
              />
            </picture>
            <div {...sx(styles.island)} />
          </div>
          <HeroStickers table={HEAP} bounds={root} host={host} />
        </div>
      </div>
      <div ref={host} {...sx(styles.vinyl)} aria-hidden="true" />
    </header>
  )
}

const WIDE = '@media (min-width: 850px)'
const styles = stylex.create({
  root: {
    position: 'relative',
    scrollMarginTop: 'calc(80px + env(safe-area-inset-top, 0px))',
    backgroundColor: 'var(--lb-lilac)',
    color: 'var(--lb-ink-field)',
  },
  inner: {
    position: 'relative',
    zIndex: 1,
    display: 'grid',
    gridTemplateColumns: { default: 'minmax(0, 1fr)', [WIDE]: '46% 54%' },
    rowGap: 'clamp(20px, 3svh, 32px)',
    alignItems: 'center',
    paddingTop: { default: 'clamp(12px, 2.4svh, 30px)', [WIDE]: 'clamp(24px, 4svh, 64px)' },
    paddingBottom: { default: '42px', [WIDE]: 'clamp(66px, 10svh, 112px)' },
    minHeight: { default: null, [WIDE]: 'min(900px, calc(100svh - 80px))' },
  },
  copy: {
    textAlign: { default: 'center', [WIDE]: 'left' },
    paddingInlineStart: { default: 0, [WIDE]: '2%' },
  },
  title: {
    fontFamily: 'var(--lb-display)',
    fontSize: { default: 'min(14.5vw, 86px)', [WIDE]: 'min(7.45vw, 106px)' },
    fontWeight: 800,
    letterSpacing: 0,
    lineHeight: 0.95,
    margin: 0,
  },
  last: {
    display: 'inline-block',
    position: 'relative',
  },
  swash: {
    position: 'absolute',
    top: '104%',
    left: '1%',
    width: '94%',
    color: '#FFFAEF',
  },
  subtitle: {
    maxWidth: '22em',
    fontSize: { default: 'clamp(16px, 4.4vw, 17px)', [WIDE]: 'clamp(17px, 1.65vw, 23px)' },
    letterSpacing: '-0.02em',
    lineHeight: 1.4,
    textWrap: 'pretty',
    marginInline: { default: 'auto', [WIDE]: 0 },
    marginTop: 'clamp(24px, 3.4vw, 48px)',
    marginBottom: 'clamp(16px, 2.3vw, 34px)',
  },
  button: {
    display: 'inline-flex',
    alignItems: 'center',
    columnGap: '16px',
    borderRadius: '999px',
    backgroundColor: { default: 'var(--lb-ink-field)', ':hover': 'var(--lb-accent)' },
    paddingInline: '26px',
    minHeight: { default: '50px', [WIDE]: '62px' },
    fontSize: 'clamp(17px, 1.4vw, 20px)',
    fontWeight: 700,
    color: 'var(--lb-cream)',
    textDecorationLine: 'none',
    transitionProperty: 'background-color, transform',
    transitionDuration: { default: '220ms', '@media (prefers-reduced-motion: reduce)': '0s' },
    transform: { default: 'none', ':hover': 'translateY(-3px)', ':active': 'scale(.96)', '@media (prefers-reduced-motion: reduce)': 'none' },
  },
  art: {
    position: 'relative',
    justifySelf: 'center',
    width: { default: 'min(93vw, 560px)', [WIDE]: 'min(100%, max(440px, 73svh))' },
    marginInline: { default: '-5vw', [WIDE]: 0 },
    aspectRatio: '600 / 640',
  },
  doodles: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    color: 'var(--lb-accent)',
  },
  phone: {
    position: 'absolute',
    width: '48%',
    left: '26%',
    top: '2%',
    padding: '1.3%',
    borderRadius: '17% / 8%',
    transform: 'rotate(6deg)',
    backgroundColor: '#191320',
    boxShadow: '0 0 0 2px #98909d, 0 0 0 3px #2d2239, 0 6px 12px #43277821, 0 30px 50px -16px #43277861',
  },
  screen: {
    display: 'block',
    width: '100%',
    height: 'auto',
    borderRadius: '15% / 7%',
    backgroundColor: 'var(--lb-cream)',
  },
  island: {
    position: 'absolute',
    top: '2.6%',
    left: '35%',
    width: '30%',
    height: '3.6%',
    backgroundColor: 'black',
    borderRadius: '999px',
  },
  vinyl: {
    position: 'absolute',
    inset: 0,
    zIndex: 3,
    pointerEvents: 'none',
    overflow: 'hidden',
  },
})
