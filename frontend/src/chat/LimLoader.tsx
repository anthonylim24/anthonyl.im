import { sx } from '@/styles/merge'
import { pill as p } from '@/styles/limLoader.stylex'
import type { LoaderState, LoadStep } from './loader'

/** What the stage is really doing, in Lim's words. */
const STEPS: Record<LoadStep, string> = {
  code: 'Downloading the wobble',
  gpu: 'Waking up your graphics card',
  toys: 'Unpacking the toy box',
  light: 'Switching on the studio lights',
  warm: 'Letting the jelly set',
}
/** Placed from the right: only the leading end of the jelly is in the bar. */
const BUBBLES = [
  { right: '6%', delay: '0s' },
  { right: '24%', delay: '-0.8s' },
  { right: '47%', delay: '-1.4s' },
  { right: '71%', delay: '-0.5s' },
]

const percent = (done: number) => Math.round(done * 100)
/** The jelly moves by transform alone, so it keeps moving while the page is busy. */
const fillAt = (done: number) => ({ transform: `translateX(${((done - 1) * 100).toFixed(2)}%)` })

/**
 * On the stage under Lim's drawing while the live scene comes up: a jelly bar that fills with the real
 * progress and says what is happening, then a cheer as Lim arrives. The chat beside it is usable all
 * along. The stage is hidden from assistive tech; the page announces the start and the arrival.
 */
export function StageLoader({ state }: { state: LoaderState }) {
  const arrived = state.phase === 'gone' && state.arrived
  if (state.phase !== 'loading' && !arrived) return null
  const done = state.phase === 'loading' ? state.done : 1
  const line = state.phase === 'loading' ? STEPS[state.step] : "Lim's here!"
  return (
    <div data-stage-loader={arrived ? 'arrived' : 'loading'} {...sx(p.root, arrived && p.arrived)}>
      <span
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent(done)}
        aria-valuetext={`${percent(done)}%, ${line}`}
        {...sx(p.track)}
      >
        <span {...sx(p.fill)} style={fillAt(done)}>
          <span {...sx(p.gloss)} />
          {BUBBLES.map((b) => (
            <span key={b.right} {...sx(p.bubble)} style={{ right: b.right, animationDelay: b.delay }} />
          ))}
        </span>
      </span>
      <span {...sx(p.line)}>
        <span>{line}</span>
        {!arrived && <span {...sx(p.percent)}>{percent(done)}%</span>}
      </span>
    </div>
  )
}
