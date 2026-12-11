import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PAPER_LIGHT, PAPER_REGION, PAPER_TILE, PAPER_TURBULENCE } from '../paper'

describe('the scene paper', () => {
  it('is built from the same SVG as the page paper, so pigment settles in the valleys the page shades', () => {
    const css = readFileSync(path.resolve(__dirname, '../../styles/watercolor.css'), 'utf8')
    const rule = css.slice(css.indexOf('.bf-paper {'), css.indexOf('}', css.indexOf('.bf-paper {')))
    const svg = decodeURIComponent(rule.slice(rule.indexOf('data:image/svg+xml,') + 'data:image/svg+xml,'.length))
    expect(rule).toContain(`background-size: ${PAPER_TILE}px ${PAPER_TILE}px`)
    expect(svg).toContain(`width='${PAPER_TILE}' height='${PAPER_TILE}'`)
    expect(svg).toContain(`<filter id='p' ${PAPER_REGION}>`)
    expect(svg).toContain(`<feTurbulence ${PAPER_TURBULENCE}/>`)
    expect(svg).toContain(PAPER_LIGHT)
  })
})
