import { describe, expect, it, vi } from 'vitest'
import { foldShape, polygonArea } from '../../../foundation/foldGeometry'
import { DISC, MARK_BOX, PEEL_HOT, PEEL_REST, markFoldDepth, markSilhouette } from '../markGeometry'
import { pageAddress, sharePage } from '../share'

describe('markFoldDepth', () => {
  it('is flat at no peel', () => {
    expect(markFoldDepth(0)).toBe(0)
    expect(markFoldDepth(-1)).toBe(0)
    expect(markFoldDepth(Number.NaN)).toBe(0)
  })

  it('puts the fold line the asked fraction of the way across the disc', () => {
    for (const peel of [PEEL_REST, PEEL_HOT, 0.5, 1]) {
      const shape = foldShape(MARK_BOX, MARK_BOX, 'br', 45, markFoldDepth(peel))
      // Signed distance from the disc's centre to the fold line, along the normal.
      const toLine = (shape.p[0] - DISC.cx) * shape.n[0] + (shape.p[1] - DISC.cy) * shape.n[1]
      expect((DISC.r - toLine) / (2 * DISC.r)).toBeCloseTo(peel, 6)
    }
  })

  it('lifts a real piece of the disc at the resting pose, and more when hot', () => {
    const rest = markFoldDepth(PEEL_REST)
    const hot = markFoldDepth(PEEL_HOT)
    expect(rest).toBeGreaterThan(0.2)
    expect(hot).toBeGreaterThan(rest)
    expect(hot).toBeLessThan(0.5)
    const area = (depth: number) => polygonArea(foldShape(MARK_BOX, MARK_BOX, 'br', 45, depth).flap)
    expect(area(hot)).toBeGreaterThan(area(rest))
  })

  it('works at other fold angles', () => {
    const shape = foldShape(MARK_BOX, MARK_BOX, 'br', 30, markFoldDepth(0.3, 30))
    const toLine = (shape.p[0] - DISC.cx) * shape.n[0] + (shape.p[1] - DISC.cy) * shape.n[1]
    expect((DISC.r - toLine) / (2 * DISC.r)).toBeCloseTo(0.3, 6)
  })
})

describe('markSilhouette', () => {
  it('is a data URL of the padded box', () => {
    const url = markSilhouette()
    expect(url.startsWith('url("data:image/svg+xml,')).toBe(true)
    const svg = decodeURIComponent(url.slice('url("data:image/svg+xml,'.length, -2))
    expect(svg).toContain(`viewBox='0 0 ${MARK_BOX} ${MARK_BOX}'`)
    expect(svg.match(/<circle/g)).toHaveLength(4)
  })
})

describe('sharePage', () => {
  const data = { title: 'Little Bite', url: 'https://example.test/littlebite' }

  it('uses the share sheet where there is one, and copies nothing', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ share, writeText }, data)).toBe('shared')
    expect(share).toHaveBeenCalledWith(data)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('does nothing more when the visitor closes the sheet', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('closed'), { name: 'AbortError' }))
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ share, writeText }, data)).toBe('dismissed')
    expect(writeText).not.toHaveBeenCalled()
  })

  it('copies the address when the sheet refuses', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('no'), { name: 'NotAllowedError' }))
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ share, writeText }, data)).toBe('copied')
    expect(writeText).toHaveBeenCalledWith(data.url)
  })

  it('copies the address where there is no share sheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ writeText }, data)).toBe('copied')
  })

  it('falls back to the old copy, and says so when nothing worked', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('blocked'))
    expect(await sharePage({ writeText, legacyCopy: () => true }, data)).toBe('copied')
    expect(await sharePage({ writeText, legacyCopy: () => false }, data)).toBe('failed')
    expect(await sharePage({}, data)).toBe('failed')
  })
})

describe('pageAddress', () => {
  it('drops the hash and the query', () => {
    expect(pageAddress({ origin: 'https://example.test', pathname: '/preview/pr/7/littlebite' })).toBe(
      'https://example.test/preview/pr/7/littlebite',
    )
  })
})
