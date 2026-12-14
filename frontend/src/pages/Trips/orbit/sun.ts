// Approximate subsolar point from mean solar time and seasonal declination.
// Minute precision is enough for the globe and the rehearsal lighting.
const rad = Math.PI / 180
export function sun(epoch: number) {
  const d = new Date(epoch)
  const day = (epoch - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000
  const b = 2 * Math.PI * (day - 80) / 365.25
  const eq = 9.87 * Math.sin(2*b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b)
  const lat = 23.44 * Math.sin(b) * rad
  const lng = (180 - (d.getUTCHours()*60 + d.getUTCMinutes() + eq) / 4) * rad
  return [Math.sin(lng)*Math.cos(lat), Math.sin(lat), Math.cos(lng)*Math.cos(lat)] as const
}

export function solarAltitude(epoch: number, lat: number, lng: number) {
  const [x,y,z] = sun(epoch)
  const dot = Math.cos(lat*rad)*(x*Math.sin(lng*rad)+z*Math.cos(lng*rad)) + y*Math.sin(lat*rad)
  return Math.asin(Math.max(-1, Math.min(1,dot))) / rad
}
