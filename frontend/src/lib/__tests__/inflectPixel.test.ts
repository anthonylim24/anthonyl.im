// index.html's Inflect pixel (audit F23) obeys what the tracking script obeys:
// the privacy opt-out and the untracked pages of `shouldLoadInflect`.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { shouldLoadInflect } from '../analytics'

const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
const script = html.match(/<script data-inflect-pixel>([\s\S]*?)<\/script>/)?.[1]
const PIXEL = 'https://www.useinflect.ai/api/bot-traffic/pixel'

interface Privacy {
  doNotTrack?: string | null
  globalPrivacyControl?: boolean
}

function fire(path: string, privacy: Privacy): HTMLImageElement | null {
  window.history.replaceState(null, '', path)
  document.body.innerHTML = '<script id="marker"></script>'
  Object.defineProperty(document, 'currentScript', { configurable: true, value: document.getElementById('marker') })
  for (const [key, value] of Object.entries({ doNotTrack: null, globalPrivacyControl: undefined, ...privacy })) {
    Object.defineProperty(navigator, key, { configurable: true, value })
  }
  new Function(script!)()
  return document.querySelector<HTMLImageElement>(`img[src^="${PIXEL}"]`)
}

afterEach(() => {
  document.body.innerHTML = ''
  window.history.replaceState(null, '', '/')
})

describe('the Inflect pixel', () => {
  it('fires from script only, with a <noscript> copy for visitors without JavaScript', () => {
    expect(script).toBeDefined()
    expect(html).not.toMatch(new RegExp(`\\n\\s*<img[^>]+${PIXEL}`))
    expect(html).toMatch(new RegExp(`<noscript><img[^>]+${PIXEL}[^>]+referrerpolicy="origin"`))
  })

  it('fires exactly where the tracking script loads', () => {
    const paths = ['/', '/lab', '/littlebite', '/breathwork/settings', '/nowhere', '/trips', '/trips/abc/day/2', '/korea/x', '/sign-in', '/sign-up', '/preview/pr/3/trips', '/preview/pr/3/lab', '/tripsfoo']
    const privacies: Privacy[] = [{}, { doNotTrack: '1' }, { globalPrivacyControl: true }, { doNotTrack: '0', globalPrivacyControl: false }]
    for (const path of paths) {
      for (const privacy of privacies) {
        const expected = shouldLoadInflect(path, privacy)
        expect(fire(path, privacy) !== null, `${path} ${JSON.stringify(privacy)}`).toBe(expected)
      }
    }
    // The cases that matter, spelled out.
    expect(fire('/', {})).not.toBeNull()
    expect(fire('/', { doNotTrack: '1' })).toBeNull()
    expect(fire('/lab', { globalPrivacyControl: true })).toBeNull()
    expect(fire('/trips/abc', {})).toBeNull()
  })

  it('sends the origin only, and stays out of sight', () => {
    const pixel = fire('/lab', {})!
    expect(pixel.referrerPolicy).toBe('origin')
    expect(pixel.style.display).toBe('none')
    expect(pixel.alt).toBe('')
  })
})
