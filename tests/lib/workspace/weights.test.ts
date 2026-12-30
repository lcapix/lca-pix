/**
 * No carbon total until the product is ready (her yes, 2026-12-30): 95% of what one weighs counted, and what is left out
 * not likely to be over 3% of the carbon. Each number is worked out by hand beside it.
 */
import { describe, expect, it } from 'vitest'
import { productVerdict } from '@/lib/checks/verdict'
import { factorOfStudy } from '@/lib/factors/studies'
import { evaluate } from '@/lib/model/engine'
import type { FactorValue, Item, Model } from '@/lib/model/types'
import { carbonReady, estimatesIn, weightPicture } from '@/lib/workspace/weights'

const src = { label: 'the list', kind: 'record' as const }
interface P { name: string; kg?: string; n?: number; f?: string | FactorValue; material?: string; off?: boolean }
/** One machine of listed parts, each with what one piece weighs and a factor per kg, or neither. */
function machine(parts: P[], own?: string): Model {
  const items: Record<string, Item> = { m: { id: 'm', name: 'Machine', category: 'made', recipeId: 'r', prices: [], factors: [], ...(own ? { weightKg: own, weightSource: src } : {}) } as unknown as Item }
  parts.forEach((p, i) => {
    items[`i${i}`] = {
      id: `i${i}`, name: p.name, category: 'part', material: p.material ?? null, prices: [{ value: '1', perUnit: 'piece', source: src }],
      factors: !p.f ? [] : typeof p.f === 'string' ? [{ value: p.f, perUnit: 'kg', rule: 'industry', source: src }] : [p.f], ...(p.kg ? { weightKg: p.kg, weightSource: src } : {}),
    } as unknown as Item
  })
  const line = (p: P) => { const i = parts.indexOf(p); return { id: `l${i}`, itemId: `i${i}`, label: p.name, kind: 'component' as const, quantity: String(p.n ?? 1), unit: 'piece', source: src } }
  return { items, recipes: { r: { id: 'r', itemId: 'm', version: '1', baseQuantity: '1', unit: 'piece', operations: [{ id: 'o', seq: 10, name: 'Assemble', inputs: parts.filter((p) => !p.off).map(line) }], unallocated: parts.filter((p) => p.off).map(line) } } } as unknown as Model
}
const run = (parts: P[], own?: string) => { const m = machine(parts, own), res = evaluate(m, 'm', { asOf: '2026-12-30' }); return { m, res, ready: carbonReady(res, m), g: productVerdict(res, m, 'Machine', null), pic: weightPicture(res, m), est: estimatesIn(res, m) } }

describe('no carbon total under 95% of the weight', () => {
  it('a drone with six aluminium lines counted: 1.653 of 21.05 kg is 7.9% (floored to 7.8), so no number; the cost still shows', () => {
    const { ready, g } = run([{ name: 'Plates', kg: '1.653', f: '5.265' }, { name: 'Battery', kg: '11.4' }, { name: 'Arms' }], '21.05')
    expect([ready?.ready, ready?.why, ready?.share?.slice(0, 6)]).toEqual([false, 'weight', '0.0785'])
    expect(ready?.said).toBe('Not ready: 7.8% of the weight counted (1.65 kg of the 21.05 kg one weighs). 2 parts of 3 are not counted: Battery; Arms. A total shows at 95%.')
    expect([g.shows.carbon, g.shows.cost, g.figures.carbon.said]).toEqual([false, true, 'not ready: 7.8% of the weight counted'])
  })
  it('shows at 95% and not at 94.9%: 95 or 94.9 of 100 kg, the rest steel plate', () => {
    // At 95: 5 kg left at 1 kg CO2e a kg (no factor offered for a "Block": the average, 1) is 5 of 100, over 3%: held for that.
    expect(run([{ name: 'Frame', kg: '95', f: '1' }, { name: 'Block', kg: '5' }], '100').ready?.why).toBe('emissions')
    // The same 5 kg as steel plate is offered USLCI's 1.47; the frame at 5 a kilogram makes it 7.35 of 482, 1.5%: shown.
    const ok = run([{ name: 'Frame', kg: '95', f: '5' }, { name: 'Plate', kg: '5', material: 'steel plate' }], '100')
    expect([ok.ready?.ready, ok.g.shows.carbon, ok.g.covers.carbon]).toEqual([true, true, 'covers 95 kg of the 100 kg one weighs (95%)'])
    expect(run([{ name: 'Frame', kg: '94.9', f: '5' }, { name: 'Plate', kg: '5.1', material: 'steel plate' }], '100').ready?.why).toBe('weight')
  })
  it('weight is not carbon: 99% counted, and the board left out could be most of the carbon', () => {
    // 99 kg of steel at 0.5 is 49.5; 1 kg of board at JEMA's 185: 185 of 234.5 is 78.9%.
    const { ready } = run([{ name: 'Frame', kg: '99', f: '0.5' }, { name: 'Main PCB, assembled', kg: '1' }], '100')
    expect(ready?.said).toBe('Not ready: 99% of the weight is counted, but what is left out could be up to 78.9% of the carbon, and a footprint may leave out 3% (PACT v3). Weigh these first, or give them factors: Main PCB, assembled.')
  })
  it('a part on no step yet has a factor but is in no total, so it is left out: 10 of 100 kg', () => {
    const { ready, res } = run([{ name: 'Frame', kg: '90', f: '5' }, { name: 'Lid', kg: '10', f: '5', off: true }], '100')
    expect([res.kg, ready?.why, ready?.share]).toEqual(['450', 'weight', '0.9'])
  })
  it('a part of unknown weight is taken as all the weight not accounted for', () => {
    // 98 of 100 kg counted at 5 is 490; the other 2 kg at 185 is 370 of 860, 43.0%.
    expect(run([{ name: 'Frame', kg: '98', f: '5' }, { name: 'Main PCB, assembled' }], '100').ready).toMatchObject({ why: 'emissions', short: 'not ready: what is left could be 43% of the carbon' })
  })
})

describe('what the weight is measured against', () => {
  it('no weight of its own and a part with none: it cannot be said, so no total, and it asks for one', () => {
    expect(run([{ name: 'Frame', kg: '9', f: '5' }, { name: 'Box' }]).ready).toMatchObject({ ready: false, why: 'unmeasured', share: null, said: 'Not ready: 1 part of 2 is not counted, and how much of the weight that is cannot be said (1 part has no weight). Say what one weighs.' })
  })
  it('the parts weighed come to more than one weighs and others have no weight: the rest is not taken as nothing', () => {
    // 101 kg counted of a machine of 100, and screws nobody weighed: 100% would be false, for one of the weights is.
    const { ready, g } = run([{ name: 'Frame', kg: '101', f: '5' }, { name: 'M4 x 10 screw', n: 40 }], '100')
    expect([ready?.ready, ready?.why, ready?.share, g.shows.carbon, g.figures.carbon.said]).toEqual([false, 'over', null, false, 'not ready: the weights do not add up'])
    // Weighed, they are 0.2 of 101.2 kg: shown.
    expect(run([{ name: 'Frame', kg: '101', f: '5' }, { name: 'M4 x 10 screw', n: 40, kg: '0.005' }], '100').ready?.ready).toBe(true)
  })
  it('no weight of its own but every part weighed: against the parts added up', () => {
    expect(run([{ name: 'Frame', kg: '9', f: '5' }, { name: 'Box', kg: '1' }]).ready).toMatchObject({ why: 'weight', from: 'parts', wholeKg: '10', share: '0.9' })
  })
  it('every part listed is counted, but the list weighs half of what one does: parts are missing from it', () => {
    expect(run([{ name: 'Frame', kg: '60', f: '5' }], '100').ready).toMatchObject({ why: 'listed', short: 'not ready: 60% of the weight counted' })
  })
  it('every part counted, and none missing: nothing is held, with or without weights', () => {
    expect([run([{ name: 'Frame', kg: '96', f: '5' }], '100').ready, run([{ name: 'Frame', kg: '96', f: '5' }]).ready]).toEqual([null, null])
  })
})

describe('estimates and the picture', () => {
  it('the total carries the range of the estimates in it: 10 kg of battery at 10.38 (6.31 to 15.1) beside 20 of steel', () => {
    const { est } = run([{ name: 'Battery', kg: '10', f: factorOfStudy('battery_li') }, { name: 'Frame', kg: '4', f: '5' }], '14')
    // 103.8 + 20 = 123.8; low 63.1 + 20, high 151 + 20.
    expect([est?.parts, Number(est?.share).toFixed(3), Number(est?.low).toFixed(1), Number(est?.high).toFixed(1)]).toEqual([1, '0.838', '83.1', '171.0'])
    expect(run([{ name: 'Frame', kg: '4', f: '5' }]).est).toBeNull()
  })
  it('gaps first by weight, then what is counted; each gap with what could fill it, and the rest of the weight', () => {
    const { pic } = run([{ name: 'Frame', kg: '4', f: '5' }, { name: 'Battery', kg: '10' }, { name: 'Enclosure', material: 'PETG-CF', kg: '1' }, { name: 'Harness' }, { name: 'Motor', n: 4, kg: '0.5', f: factorOfStudy('motor') }], '20')
    expect(pic.parts.map((p) => [p.name, p.state, p.kg])).toEqual([['Battery', 'missing', '10'], ['Enclosure', 'missing', '1'], ['Harness', 'missing', null], ['Frame', 'counted', '4'], ['Motor', 'estimate', '2']])
    expect(pic.parts.slice(0, 3).map((p) => p.fills.map((f) => f.id))).toEqual([['battery_li'], ['cf_plastic'], ['cable']])
    expect([pic.ownKg, pic.knownKg, pic.countedKg, pic.restKg]).toEqual(['20', '17', '6', '3'])
  })
})
