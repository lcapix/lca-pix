/**
 * Spec-record rules (stage C2.3) on the weights and materials goBILDA's pages print. The material key over all 52
 * pages is scored in tests/answers/documents.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { materialClass, specRecords, weightOf } from '@/lib/intake/specs'

describe('weightOf: a piece weight as a spec page prints it', () => {
  it('reads grams, says when the weight is of one piece, and prefers the metric figure in brackets', () => {
    expect(weightOf('348g')).toEqual({ grams: expect.anything(), each: false })
    expect(weightOf('348g')!.grams.toNumber()).toBe(348)
    expect(weightOf('3g Each')!.each).toBe(true)
    expect(weightOf('6.6g per Hinge')!.each).toBe(true)
    expect(weightOf('6.6g per Hinge')!.grams.toNumber()).toBe(6.6)
    expect(weightOf('0.01oz (0.29g) Each')!.grams.toNumber()).toBe(0.29)
  })
  it('converts ounces and pounds exactly, and reads nothing from a page with no weight', () => {
    expect(weightOf('1 lb')!.grams.toString()).toBe('453.59237')
    expect(weightOf('Patent Pending')).toBeNull()
  })
})

describe('materialClass', () => {
  it('never gives a class to a page with no material', () => {
    expect(materialClass(null)).toMatchObject({ class: 'none_stated', basis: 'none' })
  })
  it('is unsure about a material no rule knows, instead of guessing', () => {
    expect(materialClass('Brass')).toMatchObject({ class: null, basis: 'none' })
  })
})

describe('specRecords', () => {
  it('recognises URL-then-JSON lines with a spec table, and nothing else', () => {
    const line = 'https://www.gobilda.com/x/\t200 https://www.gobilda.com/x/\t{"sku": "1", "title": "t", "price": "$1", "specs": [["Weight", "3g"]]}'
    expect(specRecords(line)).toHaveLength(1)
    expect(specRecords('part #,name\n1,wheel')).toBeNull()
  })
})
