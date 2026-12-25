/**
 * V2 sprint, R9: scenarios, parameters, after use and co-products kept in the company's own rows, read back from the
 * database, and never another company's. The painted bracket and its figures: docs/testing/v2-sprint/T3-hand.md. Its
 * prices and factors are made up for the arithmetic.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'

const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown): Promise<any> => request(ctx, { method, path: p.split('/').filter(Boolean), body, query: {} } as any)
const ok = (res: any) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const src = 'made up for a test'

let co: Company, other: Company, id: string, ops: Record<string, string>, lines: Record<string, string>, items: Record<string, string>
const read = () => call(co, 'GET', `/products/${id}/modelling`).then(ok)
const doIt = async (action: string, body: Record<string, unknown> = {}) => call(co, 'POST', `/products/${id}/modelling`, { action, rev: (await read()).revision, ...body })
const cost = async () => { const d = ok(await call(co, 'GET', `/products/${id}`)); return [d.answer.saved.cost, d.answer.saved.kg] }

describe('modelling a product on the database (R9)', () => {
  beforeAll(async () => {
    co = await company('Modelling'); other = await company('Modelling other')
    items = {}
    for (const [name, category, unit, price, factor] of [['Steel sheet', 'material', 'kg', '2.40', '2.1'], ['Shop power', 'energy', 'kWh', '0.12', '0.35'], ['Paint', 'material', 'kg', '9.00', '3.2'], ['Carton', 'material', 'kg', '3.25', '0.9']]) {
      const itemId = ok(await call(co, 'POST', '/library/items', { name, category })).item.id
      items[name] = itemId
      ok(await call(co, 'POST', '/library/price', { itemId, value: price, perUnit: unit, source: src }))
      ok(await call(co, 'POST', '/library/cited-factor', { itemId, value: factor, perUnit: unit, source: src, year: '2025', geography: 'US', kind: 'secondary' }))
    }
    id = ok(await call(co, 'POST', '/products', { from: 'blank', name: 'Painted bracket' })).products[0].id
    ops = {}; lines = {}
    for (const [seq, name] of [[10, 'Cut'], [20, 'Paint'], [30, 'Pack']] as const) {
      const d = ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'addOperation', args: { name, seq } }))
      ops[name] = d.model.recipes[d.recipeId].operations.find((o: any) => o.seq === seq).id
    }
    for (const [step, item, quantity, unit] of [['Cut', 'Steel sheet', '1.5', 'kg'], ['Cut', 'Shop power', '0.8', 'kWh'], ['Paint', 'Paint', '0.05', 'kg'], ['Pack', 'Carton', '0.2', 'kg']]) ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'addFromLibrary', args: { itemId: items[item], operationId: ops[step], quantity, unit } }))
    ok(await call(co, 'POST', `/products/${id}/save`, { note: 'the bracket' }))
    for (const l of (await read()).lines) lines[l.label] = l.id
    expect(await cost()).toEqual(['4.796', '3.77'])
  })

  it('three scenarios stand beside the product, kept as rows, and change nothing in it', async () => {
    ok(await doIt('scenario', { name: 'Lighter sheet', change: { what: 'amount', inputId: lines['Steel sheet'], value: '1.2' } }))
    ok(await doIt('scenario', { name: 'Recycled sheet', change: { what: 'price', inputId: lines['Steel sheet'], value: '2.70', source: src } }))
    const recycled = (await read()).scenarios.columns.find((c: any) => c.name === 'Recycled sheet').id
    ok(await doIt('scenario-change', { scenarioId: recycled, change: { what: 'factor', inputId: lines['Steel sheet'], value: '0.7', source: src, own: true } }))
    ok(await doIt('scenario', { name: 'No paint', change: { what: 'remove', inputId: lines.Paint } }))
    const noPaint = (await read()).scenarios.columns.find((c: any) => c.name === 'No paint').id
    ok(await doIt('scenario-change', { scenarioId: noPaint, change: { what: 'amount', inputId: lines['Shop power'], value: '1.0' } }))
    const { scenarios } = await read()
    expect(scenarios.columns.map((c: any) => [c.name, c.cost, c.carbon])).toEqual([['Lighter sheet', '4.076', '3.14'], ['Recycled sheet', '5.246', '1.67'], ['No paint', '4.37', '3.68']])
    expect(scenarios.columns.every((c: any) => c.fair.length === 4 && c.fair.every((f: any) => f.ok))).toBe(true)
    expect(await cost()).toEqual(['4.796', '3.77'])
    expect(ok(await call(co, 'GET', `/products/${id}`)).product.draft).toEqual([])
    const again = await doIt('scenario', { name: 'No paint', change: { what: 'remove', inputId: lines.Paint } })
    expect([again.status, again.json.error]).toEqual([400, 'there is already a scenario called No paint in the company: pick another name'])
  })

  it('a change from a stale page is refused, and nothing is kept', async () => {
    const rev = (await read()).revision
    ok(await doIt('parameter', { name: 'holes', value: '12', source: src }))
    const late = await call(co, 'POST', `/products/${id}/modelling`, { action: 'parameter', rev, name: 'holes', value: '99', source: src })
    expect(late.status).toBe(409)
    expect((await read()).parameters.find((p: any) => p.name === 'holes').value).toBe('12')
  })

  it('one goes in the plan, with its dollars a year and its carbon said beside it', async () => {
    const s = (await read()).scenarios.columns.find((c: any) => c.name === 'Lighter sheet')
    expect(ok(await doIt('scenario-plan', { scenarioId: s.id, units: '1,000', cost: '0' })).said).toMatch(/\$720\.00 a year and 630 kg CO2e a year/)
    const [row] = await query(co, `SELECT i.initiative_name, v.amount_per_year::text AS a, v.resource FROM scenarios s JOIN initiatives i ON i.initiative_id = s.initiative_id JOIN initiative_savings v ON v.initiative_id = i.initiative_id WHERE s.org_id = ?`, [co.orgId])
    expect([row.initiative_name, Number(row.a), row.resource]).toEqual(['Lighter sheet', 720, 'M1'])
    expect((await doIt('scenario-plan', { scenarioId: s.id, units: '1000', cost: '0' })).json.error).toMatch(/in the plan already/)
    expect((await doIt('scenario-remove', { scenarioId: s.id })).json.error).toMatch(/in the plan/)
    expect(ok(await call(co, 'GET', '/plan'))).toBeTruthy()
  })

  it('a parameter moves only what uses it; a broken formula keeps the last saved amount', async () => {
    for (const [name, value] of [['length', '2.4'], ['width', '0.6'], ['thick', '1.5'], ['density', '7.85'], ['scrap', '0.08']]) ok(await doIt('parameter', { name, value, source: src }))
    ok(await doIt('formula', { inputId: lines['Steel sheet'], formula: 'length*width*thick*density*(1+scrap)' }))
    const amounts = async () => Object.fromEntries((await read()).lines.map((l: any) => [l.label, l.perOne]))
    expect(await amounts()).toEqual({ 'Steel sheet': '18.31248', 'Shop power': '0.8', Paint: '0.05', Carton: '0.2' })
    expect(ok(await doIt('parameter', { name: 'scrap', value: '0.10', source: src })).said).toBe('Saved scrap. It moved Steel sheet.')
    expect(await amounts()).toEqual({ 'Steel sheet': '18.6516', 'Shop power': '0.8', Paint: '0.05', Carton: '0.2' })
    const bad = await doIt('formula', { inputId: lines['Steel sheet'], formula: 'length*wdth' })
    expect([bad.status, bad.json.error]).toEqual([400, 'Steel sheet: there is no parameter called wdth. The last saved amount stays.'])
    expect((await amounts())['Steel sheet']).toBe('18.6516')
    // What was said before stays on file, ended.
    const kept = await query(co, `SELECT value::text AS v, ended_at IS NULL AS now FROM product_parameters WHERE org_id = ? AND parameter_name = 'scrap' ORDER BY parameter_id`, [co.orgId])
    expect(kept.map((k: any) => [Number(k.v), !!k.now])).toEqual([[0.08, false], [0.1, true]])
    // The same value said again moves nothing, and that is said.
    expect(ok(await doIt('parameter', { name: 'scrap', value: '0.10', source: src })).said).toBe('Saved scrap. No amount moved.')
    // A typed amount takes the formula's place.
    ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'setQuantity', args: { inputId: lines['Steel sheet'], quantity: '1.5', perOne: true } }))
    ok(await call(co, 'POST', `/products/${id}/save`, {}))
    const now = await read()
    expect(now.lines.find((l: any) => l.label === 'Steel sheet').formula).toBeNull()
    expect(await cost()).toEqual(['4.796', '3.77'])
  })

  it('after use balances to the gram, the credit apart', async () => {
    const f = { recycling: '0.04', landfill: '0.02', burning: '0.5' } as const
    const row = (route: keyof typeof f, share: string, credit?: string) => ({ route, share, factor: f[route], source: src, ...(credit ? { credit, creditSource: src } : {}) })
    ok(await doIt('after-use', { part: null, rows: [row('landfill', '70'), row('burning', '30')] }))
    const a = ok(await doIt('after-use', { part: items['Steel sheet'], rows: [row('recycling', '80', '1.2'), row('landfill', '20')] })).afterUse
    expect([a.kg, a.total, a.balances, a.carbon, a.credit]).toEqual([{ recycling: '1.2', landfill: '0.475', burning: '0.075' }, '1.75', true, '0.095', '1.44'])
    expect([a.whole.cost, a.whole.carbon]).toEqual(['4.796', '3.865'])
    expect((await doIt('after-use', { part: null, rows: [row('landfill', '70')] })).json.error).toBe('the shares add up to 70%: they must add up to 100%')
    // The product's own figure is untouched by either.
    expect(await cost()).toEqual(['4.796', '3.77'])
  })

  it('a step that also makes something else gives it its share, and the split is read back', async () => {
    const outputs = [{ label: 'Painted bracket', massKg: '1.2' }, { label: 'Offcuts', massKg: '0.3' }]
    ok(await doIt('co-products', { operationId: ops.Cut, basis: 'mass', reason: 'the offcuts are the same steel', outputs }))
    expect(await cost()).toEqual(['4.0568', '3.084'])
    const step = (await read()).steps.find((s: any) => s.name === 'Cut')
    expect([step.coProducts.reason, step.shares]).toEqual(['the offcuts are the same steel', ['80.0000', '20.0000']])
    ok(await doIt('co-products', { operationId: ops.Cut, outputs: null }))
    expect(await cost()).toEqual(['4.796', '3.77'])
  })

  it('another company sees none of it', async () => {
    expect((await call(other, 'GET', `/products/${id}/modelling`)).status).toBeGreaterThanOrEqual(400)
    const c = (await read()).scenarios.columns[1]
    const theirs = ok(await call(other, 'POST', '/products', { from: 'blank', name: 'Theirs' })).products[0].id
    const rev = ok(await call(other, 'GET', `/products/${theirs}/modelling`)).revision
    const res = await call(other, 'POST', `/products/${theirs}/modelling`, { action: 'scenario-remove', rev, scenarioId: c.id })
    expect([res.status, res.json]).toMatchObject([400, { error: 'that scenario is not one of this product\'s' }])
    expect((await read()).scenarios.columns).toHaveLength(3)
  })
})
