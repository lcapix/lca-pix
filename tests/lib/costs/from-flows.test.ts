import { describe, expect, it } from 'vitest';
import { costsFromFlows, differsFromStored, type FlowForCost } from '@/lib/costs/from-flows';

const f = (substance: string, quantity: number | null, unit: string, direction: 'input' | 'output' = 'input'): FlowForCost => ({ substance, quantity, unit, direction });

describe("a step's cost from its flows", () => {
  it('prices a metal with a published price in kg, energy in its own unit, names steel, and leaves out outputs', () => {
    const { material, energy } = costsFromFlows([
      f('Steel', 0.8, 'kg'),
      f('Aluminum', 500, 'g'),
      f('Electricity', 0.05, 'kWh'),
      f('Scrap steel', 0.12, 'kg', 'output'),
    ]);
    // USGS MCS 2026: aluminum 180 cents/lb. Steel has no published price.
    const alPerKg = 1.8 / 0.45359237;
    expect(material.lines.map((l) => [l.label, l.quantity])).toEqual([['Aluminum', 0.5]]);
    expect(material.lines[0].rate).toBeCloseTo(alPerKg, 9);
    expect(material.amount).toBeCloseTo(0.5 * alPerKg, 6);
    expect(material.lines[0]).toMatchObject({ unit: 'kg', rate_unit: '$/kg', source_kind: 'reference' });
    expect(material.lines[0].source_name).toContain('USGS Mineral Commodity Summaries 2026, Aluminum');
    expect(material.noPrice).toEqual(['Steel (no published price for this material: use your purchase price)']);
    expect(energy.lines).toHaveLength(1);
    // EIA industrial 2025, the same price the Cost view's lookup and the sample use.
    expect(energy.lines[0]).toMatchObject({ label: 'Electricity', quantity: 0.05, unit: 'kWh', rate: 0.0862, rate_unit: '$/kWh' });
    expect(energy.lines[0].source_name).toContain('EIA Electric Power Monthly, Table 5.3');
    expect(energy.amount).toBeCloseTo(0.05 * 0.0862, 6);
  });

  it('natural gas by volume exactly, and by energy through EIA heat content', () => {
    const byVolume = costsFromFlows([f('Natural Gas', 2, 'Mcf')]).energy;
    expect(byVolume.amount).toBeCloseTo(2 * 5.23, 6);
    const byEnergy = costsFromFlows([f('Natural Gas', 3845, 'MMBtu')]).energy;
    // WV0661's 3,845 MMBtu at $5.23/Mcf and 1.036 MMBtu/Mcf.
    expect(byEnergy.amount).toBeCloseTo((3845 / 1.036) * 5.23, 4);
    expect(byEnergy.lines[0].source_name).toContain('1036 Btu/ft3');
  });

  it('electricity in any unit kWh converts from gets the one reference price', () => {
    const { energy } = costsFromFlows([f('Electricity', 0.002, 'MWh')]);
    // The line is in the published rate's unit, so it shows the rate as published.
    expect(energy.lines[0]).toMatchObject({ quantity: 2, unit: 'kWh', rate: 0.0862, rate_unit: '$/kWh' });
    expect([energy.amount, energy.exact]).toEqual([0.1724, '0.17240000']);
  });

  it('never guesses a price: an unpriced material, a count or a compound is named, not costed', () => {
    const { material } = costsFromFlows([
      f('Argon', 0.02, 'kg'),
      f('Argon', 0.01, 'kg'),
      f('Aluminum', 3, 'ea'),
      f('Nickel chloride', 0.5, 'kg'),
    ]);
    expect(material.amount).toBeNull();
    expect(material.lines).toEqual([]);
    expect(material.noPrice).toEqual([
      'Argon (no published price for this material: use your purchase price)',
      'Aluminum (priced per kg, and ea is not a mass)',
      'Nickel chloride (no published price for this material: use your purchase price)',
    ]);
  });

  it('skips a flow with no amount yet (the step already says it needs one)', () => {
    expect(costsFromFlows([f('Steel', null, 'kg')]).material).toEqual({ kind: 'material', amount: null, exact: null, lines: [], noPrice: [] });
  });

  it('offers the number only when it differs from what is stored by a cent or more', () => {
    expect(differsFromStored(0.76, 0.76)).toBe(false);
    expect(differsFromStored(0.76, 0.7612)).toBe(false);
    expect(differsFromStored(0.76, 1.14)).toBe(true);
    expect(differsFromStored(null, 0.5)).toBe(true);
    // 0.05 kWh of electricity is under half a cent, and kept exactly now (migrate-201).
    expect(differsFromStored(null, 0.00431)).toBe(true);
    expect(differsFromStored(null, 0)).toBe(false);
    expect(differsFromStored(0.5, null)).toBe(false);
  });
});
