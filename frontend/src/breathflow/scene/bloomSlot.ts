import type { BloomScene } from './catScene'

// The one live BreathFlow scene, shared by every BloomCanvas. It lives here,
// not in BloomCanvas.tsx, so that file exports components only (Fast Refresh).

/** A GPU lost this many times in one visit is not trusted again: painted wash until reload. */
const MAX_LOSSES = 2

/**
 * One live scene for all of BreathFlow. Building it (WebGPU device, shader
 * compile) is the slow part, so pages hand it their host and anchor instead
 * of rebuilding it on every route change.
 *
 * - `idle` / `disposed`: nothing built; the next page builds.
 * - `loading` → `live` once a frame is painted.
 * - `lost`: the GPU went away mid-visit; released, and the painted wash
 *   shows. The next page tries again.
 * - `failed`: no WebGPU / WebGL2, or the build threw, or the GPU was lost
 *   too often. Sticky for the visit, so every route change does not retry.
 */
export type BloomStatus = 'idle' | 'loading' | 'live' | 'failed' | 'lost' | 'disposed'

type Slot =
  | { status: 'idle' | 'failed' | 'lost' | 'disposed' }
  | { status: 'loading' | 'live'; canvas: HTMLCanvasElement; reducedMotion: boolean; scene: Promise<BloomScene> }

export interface BloomOwner {
  onLost: () => void
}

/** Module state, mutated in place by BloomCanvas and the functions below. */
export const shared: {
  slot: Slot
  losses: number
  /** The mounted BloomCanvas, and what to tell it if the GPU goes away. */
  owner: BloomOwner | null
} = { slot: { status: 'idle' }, losses: 0, owner: null }

export function bloomStatus(): BloomStatus {
  return shared.slot.status
}

/** Drop the shared scene (leaving BreathFlow, reduced motion flipped, or the GPU lost). */
export function releaseBloomScene() {
  const s = shared.slot
  shared.owner = null
  if (s.status !== 'loading' && s.status !== 'live') return
  shared.slot = { status: 'disposed' }
  s.canvas.remove()
  void s.scene.then((scene) => scene.dispose(), () => {})
}

export function sceneLost(scene: Promise<BloomScene>) {
  if ((shared.slot.status !== 'loading' && shared.slot.status !== 'live') || shared.slot.scene !== scene) return
  console.warn('[breathflow] GPU lost; showing the painted wash.')
  const lostOwner = shared.owner
  releaseBloomScene()
  shared.losses += 1
  shared.slot = { status: shared.losses >= MAX_LOSSES ? 'failed' : 'lost' }
  lostOwner?.onLost()
}

export function sceneFailed(scene: Promise<BloomScene>, error: unknown) {
  if ((shared.slot.status !== 'loading' && shared.slot.status !== 'live') || shared.slot.scene !== scene) return
  console.warn('[breathflow] live bloom unavailable; keeping the painted wash.', error)
  shared.slot.canvas.remove()
  shared.slot = { status: 'failed' }
}

/** Test seam: forget everything, including a sticky failure. */
export function resetBloomSceneForTests() {
  releaseBloomScene()
  shared.slot = { status: 'idle' }
  shared.losses = 0
}
