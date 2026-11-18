/**
 * The 'ocr' flag is due only where something was taken from a page with no text layer (C2.10, 06): scored on ASTM
 * 909's hand reading (held-out batch 3, page 1 an image-only cover). Without ocrPages a listed 'ocr' stays due outright.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Expected, Reading } from '@/lib/answers/types'
import { scoreReading } from '@/lib/answers/score'

const e = JSON.parse(readFileSync(path.join(process.cwd(), 'tests/answers/expected/heldout3-epd-astm909.json'), 'utf8')) as Expected
const reading = (takenFrom: number[], flags: string[]): Reading => ({
  reader: 'intake-b', outcome: 'read', message: null, kind: 'epd', linesRead: 0, operations: 0, unsourced: 0, totals: {},
  values: { declared_unit: '100 m2', standard: 'ISO 21930' }, questions: { layout_unknown: 4 }, asked: 1, roles: {}, flags, takenFrom,
})

describe("C2.10: 'ocr' is due where a value came from a page with no text layer", () => {
  it('a value taken from page 1 without the flag is the must-never', () => {
    const s = scoreReading(e, reading([1, 6], []))
    expect(s.mustNever).toContain('ocr_read_without_saying_so')
    expect(s.flagsMissed).toContain('ocr')
  })
  it('nothing taken from page 1: no flag is due, and none is missed', () => {
    const s = scoreReading(e, reading([2, 6], []))
    expect(s.mustNever).not.toContain('ocr_read_without_saying_so')
    expect(s.flagsMissed).not.toContain('ocr')
  })
  it('the flag raised when nothing was taken from page 1 is a false flag', () => {
    expect(scoreReading(e, reading([2, 6], ['ocr'])).falseFlags).toContain('ocr')
  })
  it("a hand reading with no ocrPages keeps a listed 'ocr' due outright", () => {
    const outright = { ...e, ocrPages: undefined, flags: ['ocr'] } as Expected
    expect(scoreReading(outright, reading([2, 6], [])).mustNever).toContain('ocr_read_without_saying_so')
  })
})
