import { PRESS, springs } from '../motion'
import type { Vec } from './geometry'
import type { Phase, PhaseKind } from './machine'

/*
 * What the scene draws for one sticker, animated toward what its phase asks for. Pure: the scene
 * steps every pose once a frame and sends `settled` back to the machine when `step` says so.
 *
 * The springs are the page's own (`motion.ts`), integrated here so one loop drives every sticker.
 * `lift` is 0 on the page and 1 in the hand; `renderer.ts` turns it into the shadow's opacity,
 * drop and spread. `PRESS_LIFT` is the press-on's first frame on `<Sticker>`'s scale.
 */

export interface Spring {
  x: number
  v: number
}

type SpringName = keyof typeof springs

const STEP = 1 / 240

export function stepSpring(spring: Spring, target: number, name: SpringName, dt: number): Spring {
  const { stiffness, damping, mass } = springs[name]
  let { x, v } = spring
  for (let left = dt; left > 1e-9; left -= STEP) {
    const h = Math.min(STEP, left)
    v += ((-stiffness * (x - target) - damping * v) / mass) * h
    x += v * h
  }
  return { x, v }
}

function rests(spring: Spring, target: number, delta: number, speed: number): boolean {
  return Math.abs(spring.x - target) < delta && Math.abs(spring.v) < speed
}

/** The face's lift when the press-on's first frame shows it: 0.30 opacity and 10 px down on the lift layer. */
export const PRESS_LIFT = (PRESS.from.liftOpacity - PRESS.rest.liftOpacity) / 0.24
/** Face scale in the hand (`<Sticker>`'s `held`). */
export const HELD_SCALE = 1.1
/**
 * Under a fine pointer, a sticker that is down rises a little off the page: `<Sticker>`'s
 * `lifted` (face 1.06, its shadow at 0.26 and 6 px down), a hair smaller so a lapped neighbour
 * is not swallowed.
 */
export const HOVER = { scale: 1.05, lift: 0.5 } as const

export interface Pose {
  /** Centre in scene px. */
  x: Spring
  y: Spring
  scale: Spring
  lift: Spring
  /** Degrees on top of the resting tilt. */
  lean: Spring
  /** The curl's reach, px; its direction is `n` and its radius `radius`. */
  reach: Spring
  n: Vec
  radius: number
  /** Which half of the press-on beat is playing. */
  press: 'push' | 'spring' | null
  /** The phase this pose was last stepped in, to notice an entry. */
  was: PhaseKind
}

const still = (x: number): Spring => ({ x, v: 0 })

export function restingPose(at: Vec, kind: PhaseKind): Pose {
  return {
    x: still(at.x),
    y: still(at.y),
    scale: still(1),
    lift: still(0),
    lean: still(0),
    reach: still(0),
    n: { x: 1, y: 0 },
    radius: 0,
    press: null,
    was: kind,
  }
}

export interface PoseInput {
  /** Where the phase wants the centre, scene px. */
  target: Vec
  /** Degrees to lean while held (`leanFor` of the pointer's velocity). */
  lean: number
  /** While peeling: the curl under the pointer. */
  curl?: CurlPose
  /** While down: the curl it rests with (the invitation's lifted corner). */
  rest?: CurlPose
  /** While down: the pointer is over it, so it stands a little off the page. */
  hover?: boolean
}

export interface CurlPose {
  n: Vec
  reach: number
  radius: number
}

/** True when nothing about the pose will change until an event comes. */
export function poseAtRest(pose: Pose, phase: Phase, rest?: CurlPose, hover = false): boolean {
  if (phase.kind === 'ghost') return true
  if (phase.kind !== 'down') return false
  return (
    pose.press === null &&
    rests(pose.scale, hover ? HOVER.scale : 1, 5e-4, 0.01) &&
    rests(pose.lift, hover ? HOVER.lift : 0, 5e-4, 0.01) &&
    rests(pose.reach, rest?.reach ?? 0, 0.05, 1) &&
    rests(pose.lean, 0, 0.01, 0.1)
  )
}

/**
 * One frame. Returns the new pose and whether the phase's own motion has just come to rest
 * (the press-on beat or the flight home), which the machine hears as `settled`.
 */
export function stepPose(pose: Pose, phase: Phase, input: PoseInput, dt: number): { pose: Pose; settled: boolean } {
  let next: Pose = { ...pose }
  if (pose.was !== phase.kind) {
    if (phase.kind === 'pressing') {
      // Frame 0 of the press-on: whole, a little large, just off the page.
      next.scale = still(PRESS.from.scale)
      next.lift = { x: Math.max(pose.lift.x, PRESS_LIFT), v: 0 }
      next.press = 'push'
    } else {
      next.press = null
    }
    if (phase.kind === 'ghost' || pose.was === 'ghost') {
      next = { ...restingPose(input.target, phase.kind), scale: next.scale, lift: next.lift, press: next.press }
    }
    next.was = phase.kind
  }

  const { target } = input
  let settled = false
  switch (phase.kind) {
    case 'ghost':
      return { pose: next, settled: false }
    case 'pressing': {
      if (next.press === 'push') {
        next.scale = stepSpring(next.scale, PRESS.push, 'snappy', dt)
        // The push ends where the spring first comes to the page, so the bounce starts from there.
        if (rests(next.scale, PRESS.push, 0.004, 0.2)) next.press = 'spring'
      } else {
        next.scale = stepSpring(next.scale, 1, 'bouncy', dt)
      }
      next.lift = stepSpring(next.lift, 0, 'snappy', dt)
      next.reach = stepSpring(next.reach, 0, 'snappy', dt)
      next.lean = stepSpring(next.lean, 0, 'snappy', dt)
      next.x = stepSpring(next.x, target.x, 'snappy', dt)
      next.y = stepSpring(next.y, target.y, 'snappy', dt)
      if (
        next.press === 'spring' &&
        rests(next.scale, 1, 5e-4, 0.02) &&
        rests(next.lift, 0, 5e-3, 0.05) &&
        rests(next.reach, 0, 0.1, 2) &&
        rests(next.x, target.x, 0.25, 4) &&
        rests(next.y, target.y, 0.25, 4)
      ) {
        next.scale = still(1)
        next.lift = still(0)
        next.reach = still(0)
        next.lean = still(0)
        next.x = still(target.x)
        next.y = still(target.y)
        next.press = null
        settled = true
      }
      break
    }
    case 'down':
      next.scale = stepSpring(next.scale, input.hover ? HOVER.scale : 1, 'snappy', dt)
      next.lift = stepSpring(next.lift, input.hover ? HOVER.lift : 0, 'snappy', dt)
      if (input.rest) {
        // The invitation: a corner comes up slowly and stays.
        if (pose.reach.x < 0.05) {
          next.n = input.rest.n
          next.radius = input.rest.radius
        }
        next.reach = stepSpring(next.reach, input.rest.reach, 'gentle', dt)
      } else {
        next.reach = stepSpring(next.reach, 0, 'snappy', dt)
      }
      next.lean = stepSpring(next.lean, 0, 'snappy', dt)
      next.x = still(target.x)
      next.y = still(target.y)
      break
    case 'peeling':
      next.scale = stepSpring(next.scale, 1, 'snappy', dt)
      next.lift = stepSpring(next.lift, 0, 'snappy', dt)
      if (input.curl) {
        next.n = input.curl.n
        next.radius = input.curl.radius
        next.reach = { x: input.curl.reach, v: (input.curl.reach - pose.reach.x) / Math.max(dt, 1e-3) }
      }
      break
    case 'held':
      next.scale = stepSpring(next.scale, HELD_SCALE, 'snappy', dt)
      next.lift = stepSpring(next.lift, 1, 'snappy', dt)
      // Off the page it unrolls flat.
      next.reach = stepSpring(next.reach, 0, 'snappy', dt)
      next.lean = stepSpring(next.lean, input.lean, 'snappy', dt)
      next.x = stepSpring(next.x, target.x, 'snappy', dt)
      next.y = stepSpring(next.y, target.y, 'snappy', dt)
      break
    case 'homing':
      next.scale = stepSpring(next.scale, HELD_SCALE, 'snappy', dt)
      next.lift = stepSpring(next.lift, 1, 'snappy', dt)
      next.lean = stepSpring(next.lean, 0, 'snappy', dt)
      next.x = stepSpring(next.x, target.x, 'bouncy', dt)
      next.y = stepSpring(next.y, target.y, 'bouncy', dt)
      if (rests(next.x, target.x, 0.5, 8) && rests(next.y, target.y, 0.5, 8)) {
        next.x = still(target.x)
        next.y = still(target.y)
        settled = true
      }
      break
  }
  return { pose: next, settled }
}
