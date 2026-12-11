type Pose = { position: { x: number; y: number; z: number }; quaternion: { x: number; y: number; z: number; w: number } }

/**
 * Whether the camera moved since the last call. Under 1e-4 of a unit (about 0.02 px at the desktop stage's
 * scale) or of a quaternion component counts as still: the slow light reused across frames (`paint` in
 * `limScene.ts`) is only right while the view holds still, and parallax eases back for seconds after the
 * pointer stops.
 */
export function cameraWatch(eps = 1e-4) {
  const last = [NaN, NaN, NaN, NaN, NaN, NaN, NaN]
  return (camera: Pose) => {
    const { position: p, quaternion: q } = camera
    const now = [p.x, p.y, p.z, q.x, q.y, q.z, q.w]
    let moved = false
    for (let i = 0; i < 7; i++) {
      if (!(Math.abs(now[i] - last[i]) <= eps)) moved = true
      last[i] = now[i]
    }
    return moved
  }
}
