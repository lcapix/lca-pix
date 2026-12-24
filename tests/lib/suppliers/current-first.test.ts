/** T5: once a supplier's figure is used, lists show it, not the figure it replaced (which is kept with its last day). */
import { describe, expect, it } from 'vitest'
import { currentFirst, factorOf } from '@/lib/model/engine'
import type { FactorValue, Item } from '@/lib/model/types'

const factor = (value: string, rule: FactorValue['rule'], validFrom: string | null, validTo: string | null = null): FactorValue => ({ value, perUnit: 'kg', rule, validFrom, validTo, source: { label: value, kind: 'typed' } })
const item = (factors: FactorValue[]): Item => ({ id: 'powder', name: 'Powder', category: 'material', prices: [], factors })

describe('an item as a list shows it', () => {
  it('has the figure in force first, the one the engine counts', () => {
    const i = item([factor('4.9', 'supplier', null, '2026-12-23'), factor('3', 'industry', null), factor('14.1', 'supplier', '2026-12-24')])
    for (const [day, first] of [['2026-12-24', '14.1'], ['2026-12-23', '4.9']]) {
      const shown = currentFirst(i, day)
      expect(shown.factors[0].value).toBe(first)
      expect(shown.factors[0]).toBe(factorOf(i, day))
      expect(shown.factors).toHaveLength(3)
    }
    expect(i.factors[0].value).toBe('4.9')
  })
})
