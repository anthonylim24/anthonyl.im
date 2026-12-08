import { useEffect, useRef, type MouseEvent } from 'react'
import { Minus, Plus } from 'lucide-react'
import { PHASE_LABELS } from '@/lib/constants'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import {
  clampPhaseSeconds,
  getPhaseBaseSeconds,
  PHASE_SECOND_LIMITS,
  sanitizeCustomDurations,
  type CustomPhaseDurations,
} from '../protocols/cadence'
import { getHoldLadder, hasProgressiveHolds } from '../protocols/progressiveHold'
import type { BreathingProtocol } from '../protocols/types'
import { bf } from '../styles/breathflow.stylex'
import { btn } from './buttonStyles.stylex'

interface CadenceEditorProps {
  protocol: BreathingProtocol
  rounds: number
  customDurations: CustomPhaseDurations | undefined
  onChange: (custom: CustomPhaseDurations | undefined) => void
}

/**
 * Per-phase second steppers with spec clamps. For the CO2 table, editing
 * hold time changes the ladder base; the +5s-per-round increment always
 * applies, so the full ladder is previewed below.
 */
export function CadenceEditor({ protocol, rounds, customDurations, onChange }: CadenceEditorProps) {
  const isCustom = customDurations !== undefined
  const ladder = hasProgressiveHolds(protocol)
    ? getHoldLadder(protocol, rounds, customDurations)
    : []

  // A stepper that reaches its limit is disabled, and Reset unmounts: either
  // would drop the focus on the page body. Hand it to a control that stays.
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const handOff = useRef<string | null>(null)
  useEffect(() => {
    if (handOff.current === null) return
    buttons.current.get(handOff.current)?.focus()
    handOff.current = null
  }, [customDurations])
  const keep = (key: string) => (button: HTMLButtonElement | null) => {
    if (button) buttons.current.set(key, button)
    else buttons.current.delete(key)
  }
  const handOffFrom = (event: MouseEvent<HTMLButtonElement>, key: string) => {
    if (document.activeElement === event.currentTarget) handOff.current = key
  }

  function setPhaseSeconds(phase: (typeof protocol.phases)[number]['phase'], seconds: number) {
    const next: CustomPhaseDurations = {}
    for (const entry of protocol.phases) {
      next[entry.phase] = getPhaseBaseSeconds(protocol, entry.phase, customDurations)
    }
    next[phase] = clampPhaseSeconds(phase, seconds)
    onChange(sanitizeCustomDurations(protocol, next))
  }

  return (
    <div>
      <div>
        {protocol.phases.map(({ phase }, index) => {
          const seconds = getPhaseBaseSeconds(protocol, phase, customDurations)
          const { min, max } = PHASE_SECOND_LIMITS[phase]
          return (
            <div key={`${phase}-${index}`} {...sx(bf.cadenceRow)}>
              <span {...sx(bf.textSm, bf.textBw)}>{PHASE_LABELS[phase]}</span>
              <div {...sx(bf.flexItemsCenterGap1)}>
                <button
                  ref={keep(`${index}-dec`)}
                  type="button"
                  {...sx(btn.icon)}
                  aria-label={`Decrease ${PHASE_LABELS[phase]} by one second`}
                  disabled={seconds <= min}
                  onClick={(event) => {
                    if (seconds - 1 <= min) handOffFrom(event, `${index}-inc`)
                    setPhaseSeconds(phase, seconds - 1)
                  }}
                >
                  <Minus size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <span
                  role="status"
                  aria-live="polite"
                  aria-atomic="true"
                  {...sx(bf.w9, bf.textCenter, bf.textSm, bf.fontMedium, bf.tabularNums, bf.textBw)}
                >
                  <span {...sx(layout.srOnly)}>{PHASE_LABELS[phase]} </span>
                  {seconds}s
                </span>
                <button
                  ref={keep(`${index}-inc`)}
                  type="button"
                  {...sx(btn.icon)}
                  aria-label={`Increase ${PHASE_LABELS[phase]} by one second`}
                  disabled={seconds >= max}
                  onClick={(event) => {
                    if (seconds + 1 >= max) handOffFrom(event, `${index}-dec`)
                    setPhaseSeconds(phase, seconds + 1)
                  }}
                >
                  <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {ladder.length > 0 && (
        <div {...sx(bf.mt3, bf.rounded2xl, bf.bgAccentSubtle, bf.p3)}>
          <p {...sx(bf.textXs, bf.fontMedium, bf.textBw)}>
            Hold ladder: +{protocol.holdIncrementSeconds}s each round
          </p>
          <p
            aria-live="polite"
            aria-atomic="true"
            {...sx(bf.mt1, bf.breakWords, bf.textXs, bf.tabularNums, bf.textSecondary)}
          >
            <span {...sx(layout.srOnly)}>Hold ladder: </span>
            {ladder.map((seconds) => `${seconds}s`).join(', ')}
          </p>
        </div>
      )}

      {isCustom && (
        <button
          type="button"
          {...sx(btn.base, btn.ghost, btn.mt2, btn.px3)}
          onClick={(event) => {
            handOffFrom(event, '0-dec')
            onChange(undefined)
          }}
        >
          Reset to default cadence
        </button>
      )}
    </div>
  )
}
