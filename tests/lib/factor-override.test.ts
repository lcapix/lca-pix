/**
 * A person's own factor for one flow (migrate-034, E03 "Use my own number").
 */
import { describe, expect, it, vi } from 'vitest'
import {
  FactorOverrideInput,
  mergeFactorOverrides,
  methodCategoryUnit,
  overrideImpactUnit,
  type OverrideRow,
} from '@/lib/factor-override'

const libraryRow = (over: Record<string, unknown> = {}) => ({
  flow_id: 1,
  substance_id: 1,
  substance_name: 'Steel',
  cas_number: null,
  flow_type: 'input',
  quantity: 0.8,
  flow_unit: 'kg',
  substance_default_unit: 'kg',
  category_id: 1,
  category_name: 'Global Warming',
  category_unit: 'kg CO2 eq',
  factor_unit: 'kg CO2 eq / kg',
  characterization_factor: 1.9,
  factor_basis: 'embodied',
  geographic_scope: 'Global',
  factor_source: 'worldsteel 2022 global average crude steel',
  ...over,
})

const own = (over: Partial<OverrideRow> = {}): OverrideRow => ({
  flow_id: 1,
  category_id: 1,
  category_name: 'Global Warming',
  category_unit: 'kg CO2 eq',
  factor_value: 2,
  impact_unit: 'kg CO2 eq',
  per_unit: 'kg',
  source: 'Supplier EPD 2024',
  note: null,
  method_unit: 'kg CO2 eq',
  substance_id: 1,
  substance_name: 'Steel',
  cas_number: null,
  substance_default_unit: 'kg',
  flow_type: 'input',
  quantity: 0.8,
  flow_unit: 'kg',
  ...over,
})

describe('FactorOverrideInput', () => {
  const ok = { category_id: 1, factor_value: 2.1, source: 'Supplier EPD 2024' }
  it('accepts a number with a source; per_unit and note are optional; a credit may be negative', () => {
    expect(FactorOverrideInput.safeParse(ok).success).toBe(true)
    expect(FactorOverrideInput.safeParse({ ...ok, factor_value: -0.4, per_unit: 'g', note: 'by mass' }).success).toBe(true)
  })
  it.each([
    ['no source', { category_id: 1, factor_value: 2 }],
    ['a blank source', { ...ok, source: '   ' }],
    ['a source past 255', { ...ok, source: 'x'.repeat(256) }],
    ['a note past 1000', { ...ok, note: 'x'.repeat(1001) }],
    ['a string number', { ...ok, factor_value: '2.1' }],
    ['Infinity', { ...ok, factor_value: Infinity }],
    ['an absurd value', { ...ok, factor_value: 1e13 }],
    ['category 0', { ...ok, category_id: 0 }],
    ['an unknown key', { ...ok, impact_unit: 'kg N eq' }],
  ])('refuses %s', (_label, body) => {
    expect(FactorOverrideInput.safeParse(body).success).toBe(false)
  })
})

describe('the result unit', () => {
  it("is the method's numerator when its factors agree, else null", () => {
    expect(methodCategoryUnit(['kg N eq / kg', 'kg N eq / kWh', 'kg N eq'])).toBe('kg N eq')
    expect(methodCategoryUnit(['kg Sb eq ', 'kg Sb eq / kg'])).toBe('kg Sb eq')
    expect(methodCategoryUnit(['kg N eq / kg', 'kg PO4 eq / kg'])).toBeNull()
    expect(methodCategoryUnit([])).toBeNull()
  })
  it("falls back to the category's unit when the method has no factor in it", () => {
    expect(overrideImpactUnit(null, 'kg CO2 eq')).toBe('kg CO2 eq')
    expect(overrideImpactUnit('kg N eq', 'kg PO4 eq')).toBe('kg N eq')
  })
})

describe('mergeFactorOverrides', () => {
  it('replaces the library factor for that flow and category only, tagged Entered by hand', () => {
    const acid = libraryRow({ category_id: 3, category_name: 'Acidification', factor_unit: 'kg SO2 eq / kg' })
    const { rows, warnings } = mergeFactorOverrides([libraryRow(), acid], [own()])
    expect(warnings).toEqual([])
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.category_id === 3)).toBe(acid)
    const hand = rows.find((r) => r.category_id === 1)!
    expect(hand).toMatchObject({
      characterization_factor: 2,
      factor_unit: 'kg CO2 eq / kg',
      geographic_scope: 'Entered by hand',
      factor_source: 'Entered by hand: Supplier EPD 2024',
      factor_origin: 'hand',
      factor_basis: 'embodied',
    })
  })
  it('adds a factor where the library has none (Argon), with the note after the source', () => {
    const { rows } = mergeFactorOverrides([], [own({ substance_name: 'Argon', note: 'from the gas supplier' })])
    expect(rows).toHaveLength(1)
    expect(rows[0].factor_source).toBe('Entered by hand: Supplier EPD 2024 (from the gas supplier)')
  })
  it("an output's own factor is elementary, so the direction rule keeps it", () => {
    const { rows } = mergeFactorOverrides([], [own({ flow_type: 'output' })])
    expect(rows[0].factor_basis).toBe('elementary')
  })
  it("leaves out a number in another result unit than the method's, keeping the library row", () => {
    const lib = libraryRow({ category_id: 4, category_name: 'Eutrophication', factor_unit: 'kg N eq / kg' })
    const { rows, warnings, refused } = mergeFactorOverrides(
      [lib],
      [own({ category_id: 4, category_name: 'Eutrophication', impact_unit: 'kg PO4 eq', method_unit: 'kg N eq' })],
    )
    expect(refused).toBe(1)
    expect(rows).toEqual([lib])
    expect(warnings[0]).toMatch(/in kg PO4 eq, but this method reports Eutrophication in kg N eq\. It is LEFT OUT/)
  })
})

// 'the engine uses an own factor' left with V1's engine (lib/lca-engine.ts, doc 18, 2026-12-14).
