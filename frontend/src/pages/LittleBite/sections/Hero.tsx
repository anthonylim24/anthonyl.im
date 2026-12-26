import { Volume2, VolumeX } from 'lucide-react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { APP_STORE_URL, HERO, MENU, NAME, SECTION_IDS } from '../content'
import { FOODS } from '../foods'
import { skyInk } from '../hours'
import { button, ring, text } from '../tokens.stylex'
import type { Show } from '../useShow'
import { Mark } from './Mark'

const CALM = '@media (prefers-reduced-motion: reduce)'
const WIDE = '@media (min-width: 960px)'
/* A phone on its side: too short for words under the creature, so they stand beside it. The same shape as `SIDEWAYS` in chapters.ts. */
const SIDE = '@media (min-width: 560px) and (max-width: 959.98px) and (max-height: 500px)'
const BESIDE = '@media (min-width: 960px), (min-width: 560px) and (max-width: 959.98px) and (max-height: 500px)'
const TINY = '@media (max-width: 359px)'

/** The opening: type on the sky, the creature, and food standing in the grass for the visitor to feed it. */
export function Hero({ show }: { show: Show }) {
  const { scene, visitorHour, line, pick, carry, sound, turnSound } = show
  const live = scene === 'live'
  return (
    <section
      id={SECTION_IDS.hero}
      data-chapter="hero"
      aria-labelledby={`${SECTION_IDS.hero}-title`}
      {...sx(styles.hero)}
      style={{ color: skyInk(visitorHour) }}
    >
      <header {...sx(styles.bar)}>
        <a href={`#${SECTION_IDS.hero}`} {...sx(styles.brand, ring.sky)}>
          <Mark size={34} />
          {NAME}
        </a>
        <button type="button" onClick={turnSound} aria-pressed={sound} aria-label={sound ? HERO.soundOff : HERO.soundOn} {...sx(styles.sound, ring.sky)}>
          {sound ? <Volume2 size={22} strokeWidth={2.4} aria-hidden /> : <VolumeX size={22} strokeWidth={2.4} aria-hidden />}
        </button>
      </header>
      <div data-panel {...sx(styles.words)}>
        <h1 id={`${SECTION_IDS.hero}-title`} {...sx(text.display, styles.title)}>
          {HERO.title}
        </h1>
        <div {...sx(styles.about)}>
          <p {...sx(styles.body)}>{HERO.body}</p>
          {APP_STORE_URL === null ? (
            <p {...sx(styles.status)}>{HERO.status}</p>
          ) : (
            <a href={APP_STORE_URL} {...sx(button.base, button.main, styles.store, ring.sky)}>
              {HERO.statusLive}
            </a>
          )}
        </div>
        <p key={line} {...sx(styles.says)}>
          {line}
          <svg aria-hidden="true" width="22" height="18" viewBox="0 0 22 18" {...sx(styles.tail)}>
            <path d="M0 0c4 8 11 14 22 17C14 17 6 14 0 18Z" fill="#FFFBF0" />
          </svg>
        </p>
      </div>
      <ul aria-label={HERO.table} {...sx(styles.table)}>
        {MENU.map(({ id }) => {
          const food = FOODS[id]
          return (
            <li key={id} {...sx(styles.place)}>
              <button type="button" onClick={(e) => pick(id, e)} onPointerDown={(e) => carry(id, e)} aria-label={HERO.feed(food.name)} {...sx(styles.food, ring.sky)}>
                <span data-food={id} {...sx(styles.dish)}>
                  <img src={food.picture} width={food.width} height={food.height} alt="" draggable={false} {...sx(styles.picture, live && styles.gone)} />
                </span>
                <span {...sx(styles.name)}>{food.name}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const arrive = stylex.keyframes({ from: { opacity: 0, transform: 'translateY(8px) scale(.94)' } })

const styles = stylex.create({
  hero: { position: 'relative', minHeight: '100svh', boxSizing: 'border-box', pointerEvents: 'none', display: 'flex', flexDirection: 'column' },
  bar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingInline: 'var(--lb-side)',
    paddingTop: { default: 'max(10px, env(safe-area-inset-top))', [WIDE]: '24px' },
  },
  brand: {
    pointerEvents: 'auto',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '10px',
    minHeight: '44px',
    borderRadius: '14px',
    color: 'inherit',
    textDecorationLine: 'none',
    fontFamily: 'var(--lb-display)',
    fontWeight: 800,
    fontSize: '1.375rem',
    letterSpacing: '-0.03em',
  },
  sound: {
    pointerEvents: 'auto',
    display: 'grid',
    placeItems: 'center',
    width: '48px',
    height: '48px',
    borderRadius: '999px',
    borderWidth: 0,
    backgroundColor: '#FFFBF0',
    color: '#10243F',
    cursor: 'pointer',
  },
  words: {
    paddingInline: 'var(--lb-side)',
    paddingTop: { default: '14px', [WIDE]: 'clamp(12px, min(9svh, 36svh - 170px), 120px)', [SIDE]: '4px' },
    maxWidth: { default: '620px', [WIDE]: 'min(48vw, 720px)', [SIDE]: '54vw' },
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    gap: { default: '10px', [WIDE]: '20px' },
  },
  title: { fontSize: { default: 'clamp(2.5rem, 11.6vw, 4rem)', [WIDE]: 'clamp(3rem, min(6.6vw, 11.5svh), 7rem)', [SIDE]: 'min(6vw, 13svh)' }, lineHeight: 0.92, letterSpacing: '-0.045em' },
  /* Beside the creature this sits over the trees, so it gets porcelain under it. */
  about: {
    display: 'flex',
    flexDirection: 'column',
    gap: { default: '6px', [WIDE]: '12px' },
    boxSizing: 'border-box',
    position: { default: 'static', [WIDE]: 'absolute' },
    left: 'var(--lb-side)',
    bottom: '40px',
    maxWidth: { default: '36rem', [WIDE]: 'min(36vw, 440px)' },
    padding: { default: 0, [WIDE]: '26px 30px', [SIDE]: '10px 16px' },
    borderRadius: { default: '32px', [SIDE]: '22px' },
    backgroundColor: { default: 'transparent', [BESIDE]: '#FFFBF0' },
    color: { default: 'inherit', [BESIDE]: '#10243F' },
    boxShadow: { default: 'none', [BESIDE]: '0 18px 50px -12px rgba(8, 19, 50, .34)' },
  },
  body: { margin: 0, fontSize: { default: '1rem', [WIDE]: '1.1875rem', [SIDE]: '0.9375rem' }, lineHeight: 1.42, fontWeight: 500, textWrap: 'pretty' },
  status: { margin: 0, fontWeight: 700, fontSize: { default: '1rem', [WIDE]: '1.125rem', [SIDE]: '0.9375rem' } },
  store: { pointerEvents: 'auto', alignSelf: 'flex-start' },
  /* Beside its mouth on a wide screen, but never down over the panel (its 239px, then a gap); over its head on a narrow one. */
  says: {
    opacity: 'var(--lb-names, 1)',
    position: { default: 'relative', [WIDE]: 'absolute' },
    right: { default: 'auto', [WIDE]: 'calc(100% - var(--nib-x, 68vw) + var(--nib-r, 240px) * 1.12)' },
    bottom: { default: 'auto', [WIDE]: 'min(max(251px, 100svh - var(--nib-y, 60svh) + var(--nib-r, 240px) * .12 - 3.6em), 100svh - 5em)' },
    alignSelf: { default: 'center', [SIDE]: 'flex-end' },
    boxSizing: 'border-box',
    margin: 0,
    width: 'max-content',
    maxWidth: { default: '100%', [WIDE]: '13.4em' },
    paddingBlock: { default: '10px', [WIDE]: '.64em' },
    paddingInline: { default: '18px', [WIDE]: '1em' },
    borderRadius: '24px',
    backgroundColor: '#FFFBF0',
    color: '#10243F',
    fontFamily: 'var(--lb-display)',
    fontWeight: 800,
    fontSize: { default: '1.0625rem', [WIDE]: 'clamp(1.0625rem, min(1.75vw, 2.8svh), 1.375rem)' },
    letterSpacing: '-0.02em',
    lineHeight: 1.15,
    textWrap: 'balance',
    boxShadow: '0 10px 28px -8px rgba(8, 19, 50, .34)',
    animationName: { default: arrive, [CALM]: 'none' },
    animationDuration: '320ms',
    animationTimingFunction: 'cubic-bezier(.3, 1.5, .5, 1)',
  },
  tail: {
    position: 'absolute',
    right: { default: '50%', [BESIDE]: '-14px' },
    bottom: { default: '-13px', [BESIDE]: '12px' },
    transform: { default: 'rotate(74deg)', [BESIDE]: 'none' },
  },
  table: {
    position: { default: 'relative', [BESIDE]: 'absolute' },
    /* Holds room for the creature when large type makes the opening taller than the screen. */
    marginTop: { default: 'auto', [BESIDE]: 0 },
    paddingTop: { default: 'min(40vw, 30svh)', [BESIDE]: 0 },
    marginInline: { default: '6px', [BESIDE]: 0 },
    flexWrap: { default: 'wrap', [BESIDE]: 'nowrap' },
    right: { default: null, [WIDE]: 'max(2vw, calc(34vw - 390px))', [SIDE]: 'env(safe-area-inset-right)' },
    width: { default: null, [SIDE]: 'calc(46vw - env(safe-area-inset-right))' },
    bottom: { default: '8px', [WIDE]: '18px', [SIDE]: 'max(6px, env(safe-area-inset-bottom))' },
    marginBottom: 0,
    paddingInline: 0,
    paddingBottom: 0,
    listStyle: 'none',
    display: 'flex',
    justifyContent: 'center',
    gap: { default: 0, [WIDE]: '10px' },
  },
  place: { flex: { default: '1 1 min(18%, 4rem)', [BESIDE]: '0 0 auto' }, maxWidth: '120px' },
  food: {
    pointerEvents: 'auto',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: { default: '4px', [SIDE]: '2px', [WIDE]: '8px' },
    width: '100%',
    padding: 0,
    borderWidth: 0,
    borderRadius: '20px',
    backgroundColor: 'transparent',
    color: '#10243F',
    cursor: 'grab',
    touchAction: 'none',
    WebkitTapHighlightColor: 'transparent',
  },
  /* On a wide screen five of these fit beside the panel. */
  dish: {
    display: 'grid',
    placeItems: 'center',
    width: { default: 'min(17vw, 84px)', [WIDE]: 'min(11.4vw - 12px, 116px)', [SIDE]: 'min(8vw, 60px)' },
    height: { default: 'min(17vw, 84px)', [WIDE]: 'min(11.4vw - 12px, 116px)', [SIDE]: 'min(8vw, 60px)' },
  },
  picture: { width: '86%', height: '86%', objectFit: 'contain', minHeight: 0, transitionProperty: 'opacity', transitionDuration: '200ms' },
  gone: { opacity: 0 },
  name: {
    opacity: 'var(--lb-names, 1)',
    paddingInline: { default: '4px', [TINY]: '2px', [SIDE]: 'min(3px, .35vw)', [WIDE]: 'clamp(8px, 2.4vw - 15px, 12px)' },
    paddingBlock: '4px',
    borderRadius: '999px',
    backgroundColor: '#FFFBF0',
    fontFamily: 'var(--lb-body)',
    fontWeight: 700,
    fontSize: { default: '0.75rem', [TINY]: '0.6875rem', [SIDE]: 'clamp(0.625rem, 1.65vw, 0.6875rem)', [WIDE]: 'clamp(0.8125rem, 1.3vw, 0.9375rem)' },
    lineHeight: 1.3,
    whiteSpace: 'nowrap',
  },
})
