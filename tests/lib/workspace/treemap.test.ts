import { describe, expect, it } from 'vitest'
import { squarify, type Box } from '@/lib/workspace/treemap'

const area = (b: Box) => b.w * b.h
describe('boxes by weight', () => {
  it('the paper\'s own example: 6, 6, 4, 3, 2, 2, 1 in a 6 by 4 room', () => {
    const at = squarify([6, 6, 4, 3, 2, 2, 1], { x: 0, y: 0, w: 6, h: 4 })
    // The first two share the left half, three wide and two high each.
    expect(at.slice(0, 2)).toEqual([{ x: 0, y: 0, w: 3, h: 2 }, { x: 0, y: 2, w: 3, h: 2 }])
    expect(at.map((b) => Number(area(b).toFixed(9)))).toEqual([6, 6, 4, 3, 2, 2, 1])
  })
  it('every area is its share of the room, none overlaps another or leaves the room, also for 300 parts and a zero', () => {
    const v = [...Array.from({ length: 299 }, (_, i) => 1 + ((i * 7919) % 97)), 0], room = { x: 5, y: 9, w: 800, h: 420 }
    const at = squarify(v, room), total = v.reduce((a, b) => a + b, 0)
    at.forEach((b, i) => expect(area(b)).toBeCloseTo((v[i] / total) * 800 * 420, 4))
    for (const b of at) expect(b.x >= 5 - 1e-6 && b.y >= 9 - 1e-6 && b.x + b.w <= 805 + 1e-6 && b.y + b.h <= 429 + 1e-6).toBe(true)
    const e = 1e-6
    for (let i = 0; i < 299; i++) for (let j = i + 1; j < 299; j++) expect(at[i].x + at[i].w <= at[j].x + e || at[j].x + at[j].w <= at[i].x + e || at[i].y + at[i].h <= at[j].y + e || at[j].y + at[j].h <= at[i].y + e).toBe(true)
  })
  it('nothing to draw: no box', () => { expect(squarify([0, 0], { x: 0, y: 0, w: 10, h: 10 })).toEqual([{ x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0, w: 0, h: 0 }]) })
})
