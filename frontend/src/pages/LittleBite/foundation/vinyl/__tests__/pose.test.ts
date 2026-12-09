import { describe, expect, it } from 'vitest'
import { PRESS } from '../../motion'
import type { Phase } from '../machine'
import { HELD_SCALE, HOVER, PRESS_LIFT, poseAtRest, restingPose, stepPose, type Pose } from '../pose'

const DT = 1 / 60
const at = { x: 100, y: 50 }

/** Steps a pose in one phase until it settles (or `frames` pass), recording what it showed. */
function play(pose: Pose, phase: Phase, frames = 240, target = at) {
  const scales: number[] = []
  let settles = 0
  let current = pose
  for (let i = 0; i < frames; i++) {
    const step = stepPose(current, phase, { target, lean: 0 }, DT)
    current = step.pose
    scales.push(current.scale.x)
    if (step.settled) {
      settles += 1
      break
    }
  }
  return { pose: current, scales, settles }
}

describe('the press-on beat', () => {
  it('shows the sticker whole at 1.08, pushes it to about 0.94, and springs back to 1', () => {
    const { pose, scales, settles } = play(restingPose(at, 'ghost'), { kind: 'pressing' })
    expect(scales[0]).toBeLessThanOrEqual(PRESS.from.scale)
    expect(scales[0]).toBeGreaterThan(1)
    expect(Math.min(...scales)).toBeGreaterThan(PRESS.push - 0.03)
    expect(Math.min(...scales)).toBeLessThan(PRESS.push + 0.01)
    expect(settles).toBe(1)
    expect(pose.scale.x).toBe(1)
    expect(pose.lift.x).toBe(0)
    expect(scales.length * DT).toBeLessThan(1.2)
  })

  it('starts just off the page, as the lift layer does', () => {
    const first = stepPose(restingPose(at, 'ghost'), { kind: 'pressing' }, { target: at, lean: 0 }, 0)
    expect(first.pose.lift.x).toBeCloseTo(PRESS_LIFT, 9)
    expect(first.pose.scale.x).toBe(PRESS.from.scale)
  })

  it('then rests, so the loop can stop', () => {
    const { pose } = play(restingPose(at, 'ghost'), { kind: 'pressing' })
    expect(poseAtRest({ ...pose, was: 'down' }, { kind: 'down' })).toBe(true)
  })
})

describe('in the hand', () => {
  it('lifts to the held scale and height and unrolls flat', () => {
    const peeled = { ...restingPose(at, 'peeling'), reach: { x: 80, v: 0 } }
    const { pose } = play(peeled, { kind: 'held', grab: { x: 0, y: 0 } }, 60, { x: 140, y: 60 })
    expect(pose.scale.x).toBeCloseTo(HELD_SCALE, 3)
    expect(pose.lift.x).toBeCloseTo(1, 3)
    expect(pose.reach.x).toBeCloseTo(0, 2)
    expect(pose.x.x).toBeCloseTo(140, 1)
  })

  it('is never at rest, so the loop keeps drawing it', () => {
    expect(poseAtRest(restingPose(at, 'held'), { kind: 'held', grab: { x: 0, y: 0 } })).toBe(false)
  })
})

describe('under the pointer', () => {
  const down = { kind: 'down' } as const

  function settle(pose: Pose, hover: boolean, frames = 600) {
    let current = pose
    for (let i = 0; i < frames && !poseAtRest(current, down, undefined, hover); i++) {
      current = stepPose(current, down, { target: at, lean: 0, hover }, DT).pose
    }
    return current
  }

  it('stands a little off the page, where it stays at rest, and goes back down when the pointer leaves', () => {
    const lifted = settle(restingPose(at, 'down'), true)
    expect(lifted.scale.x).toBeCloseTo(HOVER.scale, 3)
    expect(lifted.lift.x).toBeCloseTo(HOVER.lift, 3)
    expect(lifted.scale.x).toBeLessThan(HELD_SCALE)
    expect(poseAtRest(lifted, down, undefined, true)).toBe(true)
    expect(poseAtRest(lifted, down)).toBe(false)
    const back = settle(lifted, false)
    expect(back.scale.x).toBeCloseTo(1, 3)
    expect(back.lift.x).toBeCloseTo(0, 3)
  })
})

describe('going home', () => {
  it('flies to its place and says so once it is there', () => {
    const away = restingPose({ x: 400, y: 300 }, 'down')
    const { pose, settles } = play(away, { kind: 'homing' })
    expect(settles).toBe(1)
    expect(pose.x.x).toBe(at.x)
    expect(pose.y.x).toBe(at.y)
  })
})

describe('the invitation', () => {
  const rest = { n: { x: -0.7, y: 0.7 }, reach: 30, radius: 6 }
  const down = { kind: 'down' } as const

  function settle(pose: Pose, withRest: typeof rest | undefined, frames = 600) {
    let current = pose
    for (let i = 0; i < frames && !poseAtRest(current, down, withRest); i++) {
      current = stepPose(current, down, { target: at, lean: 0, rest: withRest }, DT).pose
    }
    return current
  }

  it('lifts the corner slowly to its reach, at its own fold and roll, and stays there at rest', () => {
    const start = restingPose(at, 'down')
    const early = stepPose(start, down, { target: at, lean: 0, rest }, DT).pose
    expect(early.reach.x).toBeGreaterThan(0)
    expect(early.reach.x).toBeLessThan(1)
    expect(early.n).toEqual(rest.n)
    expect(early.radius).toBe(rest.radius)
    const lifted = settle(start, rest)
    expect(lifted.reach.x).toBeCloseTo(rest.reach, 0)
    expect(poseAtRest(lifted, down, rest)).toBe(true)
    // Without the invitation that pose is not at rest: the loop runs on to lay the corner down.
    expect(poseAtRest(lifted, down)).toBe(false)
  })

  it('lays the corner flat once it is answered', () => {
    const lifted = settle(restingPose(at, 'down'), rest)
    const flat = settle(lifted, undefined)
    expect(flat.reach.x).toBeCloseTo(0, 1)
    expect(poseAtRest(flat, down)).toBe(true)
  })
})
