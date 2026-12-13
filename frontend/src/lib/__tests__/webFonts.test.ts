// index.html's web-font loader (audit F21): each page asks Google Fonts for its
// own world's families only, from script, so the sheet never blocks first paint.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { loadErrorFont, loadWorldFonts } from '../webFonts'

const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
const loader = html.match(/<script data-web-fonts>([\s\S]*?)<\/script>/)?.[1]

function boot(path: string) {
  window.history.replaceState(null, '', path)
  document.head.innerHTML = ''
  new Function(loader!)()
}

const sheets = () =>
  [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((link) => ({
    sheet: link.dataset.fonts,
    families: new URL(link.href).searchParams.getAll('family').map((family) => family.split(':')[0]),
  }))

// Tests are offline: happy-dom refuses every external stylesheet, and by
// default reports each refusal as an error on the console (one stack trace
// per sheet). What is asked for is the point here, so treat a refused sheet
// as loaded for this file.
const settings = (window as unknown as { happyDOM: { settings: { handleDisabledFileLoadingAsSuccess: boolean } } }).happyDOM.settings
const wasSuccess = settings.handleDisabledFileLoadingAsSuccess
beforeAll(() => {
  settings.handleDisabledFileLoadingAsSuccess = true
})
afterAll(() => {
  settings.handleDisabledFileLoadingAsSuccess = wasSuccess
})

afterEach(() => {
  document.head.innerHTML = ''
  window.history.replaceState(null, '', '/')
})

describe('index.html web fonts', () => {
  it('has no stylesheet the parser would wait for', () => {
    expect(loader).toBeDefined()
    expect(html).not.toMatch(/<link[^>]+fonts\.googleapis\.com\/css/)
  })

  it("asks for each world's type pair (PRODUCT.md) and the body face, nothing else", () => {
    const cases: Array<[string, string, string[]]> = [
      ['/', 'lim', ['Fredoka', 'Inter']],
      ['/nowhere', 'lim', ['Fredoka', 'Inter']],
      ['/lab', 'lab', ['Archivo', 'Fragment Mono', 'Inter']],
      ['/LAB/', 'lab', ['Archivo', 'Fragment Mono', 'Inter']],
      ['/labs', 'lim', ['Fredoka', 'Inter']],
      ['/littlebite', 'littlebite', ['Bricolage Grotesque', 'DM Sans', 'Inter']],
      ['/LittleBite/', 'littlebite', ['Bricolage Grotesque', 'DM Sans', 'Inter']],
      ['/littlebite/extra', 'lim', ['Fredoka', 'Inter']],
      ['/breathwork/session', 'breathwork', ['Fraunces', 'Geist', 'Inter']],
      ['/trips/abc/day/2', 'trips', ['Cormorant Garamond', 'Fragment Mono', 'Instrument Serif', 'Inter']],
      ['/sign-in', 'trips', ['Cormorant Garamond', 'Fragment Mono', 'Instrument Serif', 'Inter']],
      ['/preview/pr/12/breathwork', 'breathwork', ['Fraunces', 'Geist', 'Inter']],
    ]
    for (const [path, sheet, families] of cases) {
      boot(path)
      expect(sheets(), path).toEqual([{ sheet, families }])
    }
  })

  it('keeps every family on the axes the shared sheet had, with swap', () => {
    boot('/breathwork')
    const href = document.head.querySelector<HTMLLinkElement>('link[data-fonts]')!.href
    expect(new URL(href).searchParams.getAll('family')).toContain(
      'Fraunces:ital,opsz,wght,SOFT,WONK@0,9..144,100..900,0..100,0..1;1,9..144,100..900,0..100,0..1',
    )
    expect(new URL(href).searchParams.get('display')).toBe('swap')
  })

  it("covers the faces each boot screen draws in with its world's sheet", () => {
    const worldOfBoot: Record<string, string> = { lab: '/lab', littlebite: '/littlebite', breathwork: '/breathwork', trips: '/trips', auth: '/sign-in' }
    for (const [, world, faces] of html.matchAll(/<template id="boot-(\w+)"[^>]*data-fonts="([^"]+)"/g)) {
      boot(worldOfBoot[world!]!)
      const families = sheets()[0]!.families
      for (const face of faces!.split('|')) expect(families, `${world}: ${face}`).toContain(face.split(':')[0])
    }
  })

  it('adds another world once when the app moves there, and the error serif on demand', () => {
    boot('/')
    loadWorldFonts('/trips/abc')
    loadWorldFonts('/trips')
    loadWorldFonts('/')
    loadErrorFont()
    loadErrorFont()
    expect(sheets().map(({ sheet }) => sheet)).toEqual(['lim', 'trips', 'serif'])
    expect(sheets()[2]!.families).toEqual(['Cormorant Garamond'])
  })
})
