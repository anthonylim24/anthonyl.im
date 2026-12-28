import { expect, it } from 'vitest'
import type { GL } from '../nib/gl'
import { Nib } from '../nib/nib'
import { Painter, type CreaturePrograms } from '../nib/painter'

const gl = new Proxy({}, { get: (_, name) => (typeof name === 'string' && /^[A-Z]/.test(name) ? 1 : () => ({})) }) as unknown as GL

it('puts the first coat on whole, and grows the ones after it', () => {
  const painter = new Painter(gl, {} as CreaturePrograms)
  const nib = new Nib(false)
  nib.coat.wear([], true)
  painter.dress(nib)
  expect(painter.dressing).toBe(false)
  nib.coat.wear([{ id: 'berry', fur: 'silk', coat: '#b3202c', kcal: 80 }], true)
  painter.dress(nib)
  expect(painter.dressing).toBe(true)
}, 20_000)
