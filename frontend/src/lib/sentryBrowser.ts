// The browser and system an event came from, as a family and a major
// version. Sentry would read them from the User-Agent header, which is not
// sent (docs/observability.md#sentry); this is the part of it worth having.

export interface BrowserContext {
  browser: { name: string; version?: string }
  os: { name: string }
}

// The first match wins: Edge, Opera and Samsung Internet also say Chrome, and Chrome also says Safari.
const BROWSERS: [name: string, pattern: RegExp][] = [
  ["Edge", /Edg(?:e|A|iOS)?\/(\d+)/],
  ["Opera", /OPR\/(\d+)/],
  ["Samsung Internet", /SamsungBrowser\/(\d+)/],
  ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
  ["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
  ["Safari", /Version\/(\d+)[\d.]* .*Safari\//],
]

// iOS says "like Mac OS X" and Android says Linux, so they come first.
const SYSTEMS: [name: string, pattern: RegExp][] = [
  ["iOS", /iPhone|iPad|iPod/],
  ["Android", /Android/],
  ["ChromeOS", /CrOS/],
  ["Windows", /Windows/],
  ["macOS", /Mac OS X|Macintosh/],
  ["Linux", /Linux/],
]

export function browserContext(userAgent: string = navigator.userAgent): BrowserContext {
  const os = { name: SYSTEMS.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? "Other" }
  for (const [name, pattern] of BROWSERS) {
    const version = pattern.exec(userAgent)?.[1]
    if (version) return { browser: { name, version }, os }
  }
  return { browser: { name: "Other" }, os }
}
