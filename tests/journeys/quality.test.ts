/**
 * V2 sprint, R11a: the data quality ratings on the database. A lever of 2 kg steel and 3 kWh; its factors are made up for
 * the arithmetic. A person's score is kept with its reason and date, an older one stays, another company never sees it,
 * and the PACT file carries the product's three figures.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'

const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown, q: Record<string, string> = {}): Promise<any> => request(ctx, { method, path: p.split('/').filter(Boolean), body, query: q } as any)
const ok = (res: any) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }

let co: Company, other: Company, id: string, steel: string
/** The day the test runs: the product is made on it, and has no recipe before it. */
const today = new Date().toISOString().slice(0, 10)
const read = (asOf = today) => call(co, 'GET', `/products/${id}`, undefined, { asOf }).then(ok)
const rate = async (body: Record<string, unknown>, rev?: number) => call(co, 'POST', `/products/${id}/ratings`, { input: steel, rev: rev ?? (await read()).product.revision, ...body })
const scores = (d: any) => { const r = d.quality.rows.find((x: any) => x.key === steel); return ['technology', 'place', 'time'].map((k) => r.ratings[k].score) }

describe('data quality ratings on the database (R11a)', () => {
  beforeAll(async () => {
    co = await company('Ratings'); other = await company('Ratings other')
    const make = async (name: string, category: string, unit: string, factor: string, year: string, geography: string) => {
      const itemId = ok(await call(co, 'POST', '/library/items', { name, category })).item.id
      ok(await call(co, 'POST', '/library/cited-factor', { itemId, value: factor, perUnit: unit, source: 'made up for a test', year, geography, kind: 'secondary' }))
      return itemId
    }
    steel = await make('Lever steel', 'material', 'kg', '2', '2019', 'global')
    const power = await make('Lever power', 'energy', 'kWh', '0.5', '2025', 'global')
    id = ok(await call(co, 'POST', '/products', { from: 'blank', name: 'Lever' })).products[0].id
    const d = ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'addOperation', args: { name: 'Forge', seq: 10 } }))
    const op = d.model.recipes[d.recipeId].operations[0].id
    for (const [itemId, quantity, unit] of [[steel, '2', 'kg'], [power, '3', 'kWh']]) ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'addFromLibrary', args: { operationId: op, itemId, quantity, unit } }))
    ok(await call(co, 'POST', `/products/${id}/save`, { note: 'the lever' }))
  })

  // 4 kg and 1.5 kg of 5.5. Technology 3 and 3. Place 4 and 4, both world averages. Time: published in 2019, more than
  // 1,461 days before, so 5; published in 2025 says nothing of its data's year, so not rated and counted as 5.
  it('the rules score what the records say, and say what they cannot', async () => {
    const d = await read()
    expect(scores(d)).toEqual([3, 4, 5])
    expect(d.quality.figures).toEqual({ technology: { score: '3.00', notRated: '0' }, place: { score: '4.00', notRated: '0' }, time: { score: '5.00', notRated: '27.3' } })
  })

  // Steel's place at 2: (4 x 2 + 1.5 x 4) / 5.5 = 2.545, so 2.55 (2.5454... rounds to 2.55).
  it("a person's score moves the figure, and what was there before stays", async () => {
    const d = ok(await rate({ indicator: 'place', score: '2', reason: 'The mill is in the US.' }))
    expect([d.said, d.quality.figures.place.score, d.quality.changed]).toEqual(['Saved. Place for Lever steel is 2.', '2.55', 1])
    ok(await rate({ indicator: 'place', score: '3', reason: 'Only the melt shop is.' }))
    const rows = await query(co, `SELECT score, rule_score, reason, ended_at IS NULL AS now FROM input_quality_ratings WHERE org_id = ? ORDER BY rating_id`, [co.orgId])
    expect(rows.map((r: any) => [Number(r.score), Number(r.rule_score), r.reason, Boolean(r.now)])).toEqual([[2, 4, 'The mill is in the US.', false], [3, 4, 'Only the melt shop is.', true]])
    const back = ok(await rate({ indicator: 'place', clear: true }))
    expect([back.said, back.quality.figures.place.score]).toEqual(['Place is by the rule again.', '4.00'])
    expect((await query(co, `SELECT count(*)::int AS n FROM input_quality_ratings WHERE org_id = ?`, [co.orgId]))[0].n).toBe(2)
  })

  it('a stale page, no reason, and a score the methodology does not allow are refused, and nothing is kept', async () => {
    const rev = (await read()).product.revision
    expect((await rate({ indicator: 'time', score: '2', reason: 'x' }, rev - 1)).status).toBe(409)
    expect((await rate({ indicator: 'time', score: '2', reason: '' })).json.error).toMatch(/Say why/)
    expect((await rate({ indicator: 'technology', score: '1', reason: 'x' })).json.error).toMatch(/only for a maker's own data/)
    expect((await query(co, `SELECT count(*)::int AS n FROM input_quality_ratings WHERE org_id = ? AND ended_at IS NULL`, [co.orgId]))[0].n).toBe(0)
  })

  it('a score given for one factor does not carry over to the next', async () => {
    ok(await rate({ indicator: 'time', score: '1', reason: 'The mill sent its 2026 figures.' }))
    ok(await call(co, 'POST', '/library/cited-factor', { itemId: steel, value: '2.2', perUnit: 'kg', source: 'another made up source', year: '2025', geography: 'global', kind: 'secondary' }))
    const r = (await read()).quality.rows.find((x: any) => x.key === steel).ratings.time
    expect([r.score, r.earlier]).toEqual([null, 'A person gave 1 for an earlier factor. It no longer holds.'])
  })

  it('the PACT file carries the three figures, and says them', async () => {
    const out = ok(await call(co, 'POST', `/reports/pact/${id}`, { stated: { fossilCarbonContent: '0', crossSectoralStandards: ['PACT-3.0'], ipccCharacterizationFactors: ['AR6'], productCode: 'L-1' } }, { asOf: today }))
    expect(out.needs, JSON.stringify(out.needs)).toEqual([])
    const f = (await read()).quality.figures
    expect(out.doc.pcf.dqi).toEqual({ technologicalDQR: f.technology.score, geographicalDQR: f.place.score, temporalDQR: f.time.score })
    expect(out.errors).toEqual([])
    expect(out.checks.find((c: any) => c.name === 'data quality ratings').pass).toBe(true)
    expect(out.doc.comment).toContain(`time ${f.time.score}`)
  })

  it("another company sees none of it, by the database's own rule", async () => {
    expect((await call(other, 'POST', `/products/${id}/ratings`, { input: steel, indicator: 'place', score: '2', reason: 'x', rev: 0 })).status).toBeGreaterThanOrEqual(400)
    const [t] = await query(co, `SELECT relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'input_quality_ratings'`)
    expect([Boolean(t.on), Boolean(t.forced)]).toEqual([true, true])
  })
})
