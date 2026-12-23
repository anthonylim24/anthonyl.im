import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AT, FLOATS } from '../render/frame'

const wgsl = readFileSync(join(process.cwd(), 'src/chat/render/frame.wgsl'), 'utf8')

/** Where the shader's struct has each field, in floats. Every field lies packed: none needs padding. */
function declared() {
  const body = /struct Uniforms \{([\s\S]*?)\n\}/.exec(wgsl)![1].replace(/\/\/.*$/gm, '')
  const sizes: Record<string, number> = { f32: 1, vec2f: 2, vec4f: 4, mat4x4f: 16 }
  const at: Record<string, number> = {}
  let floats = 0
  for (const [, name, type, n] of body.matchAll(/(\w+)\s*:\s*(array<vec4f,\s*(\d+)>|\w+)/g)) {
    at[name] = floats
    floats += n ? Number(n) * 4 : sizes[type]
  }
  return { at, floats }
}

describe('the frame uniforms', () => {
  it('are written where the shader reads them', () => {
    const { at, floats } = declared()
    expect(at).toMatchObject(AT)
    expect(floats).toBe(FLOATS)
  })
})
