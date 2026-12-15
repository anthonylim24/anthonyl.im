import { acceptFix, MAX_ACCURACY, type Fix } from "./track"

// The caller owns exactly one watch. A callback already queued when
// clearWatch runs must never pass through to storage.
export function watchTrail(
  save: (sample: Fix) => void,
  pause: (message: string) => void,
  message: (text: string) => void,
) {
  const geo = navigator.geolocation
  if (document.visibilityState !== "visible" || !geo) throw new Error("Location unavailable")
  let live = true
  let previous: Fix | undefined
  const started = Date.now()
  const id = geo.watchPosition(({ coords, timestamp }) => {
    if (!live || document.visibilityState !== "visible" || timestamp < started) return
    if (coords.accuracy > MAX_ACCURACY) {
      message("Waiting for a more precise location.")
      return
    }
    const point = acceptFix(previous, {
      at: timestamp, lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, start: !previous,
    }, Date.now())
    if (!point) return
    previous = point
    save(point)
  }, error => {
    if (!live) return
    pause(error.code === 1 ? "Allow location in your browser settings to record." : "No location signal. Resume when you’re ready.")
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 45_000 })
  const hide = () => {
    if (live && document.visibilityState !== "visible") pause("Paused while away. Resume when you’re ready.")
  }
  const leave = () => { if (live) pause("Paused while away.") }
  document.addEventListener("visibilitychange", hide)
  window.addEventListener("pagehide", leave)
  return () => {
    live = false
    geo.clearWatch(id)
    document.removeEventListener("visibilitychange", hide)
    window.removeEventListener("pagehide", leave)
  }
}
