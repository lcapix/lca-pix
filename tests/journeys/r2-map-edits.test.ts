/**
 * R2 (doc 14): the plant map edited by a person. Each edit the map refuses says why in a sentence and keeps nothing (the
 * edit and the shares run after it are one transaction, as the plant map's route makes them); a driver set twice adds
 * nothing, a changed one ends the old and keeps it in the history; where a product is made is saved at once; and the
 * tables migrate-284 and migrate-285 change hold their rules.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import type { ApiResponse } from '@/lib/workspace/api'
import { withBooks } from '@/lib/ledger/books'
import { afterPlantEdit, mapState } from '@/lib/agent/plant-map'
import { addPlace, endDriver, placeHistory, restorePlace, retirePlace, setDriver, updatePlace } from '@/lib/plant/edit'
import { loadWorkspace } from '@/lib/workspace/sql'

const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown) => request(ctx, { method, path: p.split('/').filter(Boolean), body })
const onMap = <T,>(ctx: Company, fn: (conn: any, library: any) => Promise<T>) => withBooks(ctx.userId, ctx.orgId, async (conn) => {
  const out = await fn(conn, (await loadWorkspace(conn, ctx.orgId)).ws.library)
  await afterPlantEdit(conn, ctx.orgId, ctx.userId)
  return out
})
/** The edit is refused with these words, and nothing of it (nor of the edit before it in the same request) is kept. */
const refused = async (ctx: Company, words: RegExp, fn: (conn: any, library: any) => Promise<unknown>) => {
  const before = await query(ctx, `SELECT count(*)::int AS n FROM cost_centers WHERE org_id = ?`, [ctx.orgId])
  const drivers = await query(ctx, `SELECT count(*)::int AS n FROM place_drivers WHERE org_id = ?`, [ctx.orgId])
  await expect(onMap(ctx, async (conn, library) => {
    await addPlace(conn, ctx.orgId, ctx.userId, { name: `Kept only if the edit is kept ${Math.round(Number(before[0].n))}`, kind: 'line' })
    return fn(conn, library)
  })).rejects.toThrow(words)
  expect(await query(ctx, `SELECT count(*)::int AS n FROM cost_centers WHERE org_id = ?`, [ctx.orgId])).toEqual(before)
  expect(await query(ctx, `SELECT count(*)::int AS n FROM place_drivers WHERE org_id = ?`, [ctx.orgId])).toEqual(drivers)
}
const SRC = { source: 'a test of the map', sourceKind: 'typed' }

describe('R2: the plant map edited by a person', () => {
  it('refuses what does not fit and keeps nothing; keeps a driver history; saves where a product is made', { timeout: 300_000 }, async () => {
    const ctx = await company('R2 map edits')
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))
    const [site] = await query(ctx, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND place_kind = 'site'`, [ctx.orgId])
    expect(site, 'the site has its place on the map').toBeTruthy()

    const ids = await onMap(ctx, async (conn) => {
      const line = await addPlace(conn, ctx.orgId, ctx.userId, { name: 'Press line', kind: 'line' })
      const press = await addPlace(conn, ctx.orgId, ctx.userId, { name: 'Press', kind: 'operation', parentId: line })
      const spare = await addPlace(conn, ctx.orgId, ctx.userId, { name: 'Spare bench', kind: 'operation', parentId: line })
      return { line, press, spare }
    })

    // Places: a name, a kind, a parent of a higher kind, one name per place in use, never under itself.
    await refused(ctx, /needs a name/, (conn) => addPlace(conn, ctx.orgId, ctx.userId, { name: '  ', kind: 'line' }))
    await refused(ctx, /a line, an area, a work centre or a station/, (conn) => addPlace(conn, ctx.orgId, ctx.userId, { name: 'Robot', kind: 'machine' }))
    await refused(ctx, /a line cannot sit under Press, which is a work centre/, (conn) => addPlace(conn, ctx.orgId, ctx.userId, { name: 'Line B', kind: 'line', parentId: ids.press }))
    await refused(ctx, /Press is already on the map/, (conn) => addPlace(conn, ctx.orgId, ctx.userId, { name: 'press', kind: 'operation', parentId: ids.line }))
    await refused(ctx, /Press line cannot sit under Press, which is inside it/, (conn) => updatePlace(conn, ctx.orgId, ctx.userId, ids.line, { kind: 'line', parentId: ids.press }))
    await refused(ctx, /Press line holds Press \(a work centre\), so it cannot become a station/, (conn) => updatePlace(conn, ctx.orgId, ctx.userId, ids.line, { kind: 'task' }))
    await refused(ctx, /still holds Press, Spare bench/, (conn) => retirePlace(conn, ctx.orgId, ctx.userId, ids.line))

    // Drivers: one value, a unit the item is priced in, a source, a rate rides on a step, a retired place carries nothing.
    await refused(ctx, /is one value, and 10-12 is a range/, (conn, lib) => setDriver(conn, ctx.orgId, ctx.userId, ids.press, { basis: 'hour', label: 'Press power', itemId: 'electricity', quantity: '10-12', unit: 'kWh', ...SRC }, lib))
    await refused(ctx, /kg does not turn into kWh/, (conn, lib) => setDriver(conn, ctx.orgId, ctx.userId, ids.press, { basis: 'hour', label: 'Press power', itemId: 'electricity', quantity: '10', unit: 'kg', ...SRC }, lib))
    await refused(ctx, /needs where it comes from/, (conn, lib) => setDriver(conn, ctx.orgId, ctx.userId, ids.press, { basis: 'hour', label: 'Press power', itemId: 'electricity', quantity: '10', unit: 'kWh', source: ' ' }, lib))
    await refused(ctx, /A rate per year rides on no step/, (conn, lib) => setDriver(conn, ctx.orgId, ctx.userId, ids.press, { basis: 'year', label: 'Rent', amount: '1000', currency: 'USD', ...SRC }, lib))
    await onMap(ctx, (conn) => retirePlace(conn, ctx.orgId, ctx.userId, ids.spare, 'not used'))
    await refused(ctx, /Spare bench is retired: restore it before setting what it carries/, (conn, lib) => setDriver(conn, ctx.orgId, ctx.userId, ids.spare, { basis: 'hour', label: 'Bench power', itemId: 'electricity', quantity: '1', unit: 'kWh', ...SRC }, lib))
    await onMap(ctx, (conn) => restorePlace(conn, ctx.orgId, ctx.userId, ids.spare))

    // The same driver twice adds nothing; a changed one ends the old and is kept beside it; ending one keeps it too.
    const set = (q: string) => onMap(ctx, (conn, lib) => setDriver(conn, ctx.orgId, ctx.userId, ids.press, { basis: 'hour', label: 'Press power', itemId: 'electricity', quantity: q, unit: 'kWh', ...SRC }, lib))
    const first = await set('10')
    expect(first).toBeGreaterThan(0)
    expect(await set('10')).toBeNull()
    const second = await set('12')
    await onMap(ctx, (conn) => endDriver(conn, ctx.orgId, ctx.userId, Number(second), 'meter fitted'))
    const h = await withBooks(ctx.userId, ctx.orgId, (conn) => placeHistory(conn, ctx.orgId, ids.press))
    expect(h.drivers.map((d: any) => [d.quantity, d.endedAt != null])).toEqual([['12', true], ['10', true]])
    expect(h.events.map((e: any) => e.action)).toEqual(['made'])
    const spareEvents = await withBooks(ctx.userId, ctx.orgId, (conn) => placeHistory(conn, ctx.orgId, ids.spare))
    expect(spareEvents.events.map((e: any) => e.action)).toEqual(['restored', 'retired', 'made'])

    // A place a product's step uses is not retired out from under it; where a product is made is saved at once.
    const pid = ok(await call(ctx, 'POST', '/products', { from: 'blank', name: 'Bracket' })).products[0].id
    ok(await call(ctx, 'POST', `/products/${pid}/edit`, { action: 'addOperation', args: { name: 'Press', seq: 10, workCentre: 'Press' } }))
    ok(await call(ctx, 'POST', `/products/${pid}/save`, { note: 'one step at the press' }))
    await refused(ctx, /Press is still in use: Bracket step 10 Press/, (conn) => retirePlace(conn, ctx.orgId, ctx.userId, ids.press))
    ok(await call(ctx, 'POST', `/products/${pid}/made-at`, { placeId: String(ids.line) }))
    const detail = ok(await call(ctx, 'GET', `/products/${pid}`))
    expect(detail.madeAt).toMatchObject({ id: String(ids.line), name: 'Press line' })
    const plant = (await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId)) as any).plant
    expect(plant.places.find((p: any) => p.id === String(ids.line)).made.map((m: any) => m.product)).toEqual(['Bracket'])
    expect(plant.products).toEqual([expect.objectContaining({ product: 'Bracket', places: [String(ids.press)], madeAt: String(ids.line) })])
    expect(plant.unplaced).toEqual([])
  })

  it('migrate-284: a driver is a resource or a rate, one current per name; a time names no item; a draft holds a time', async () => {
    const ctx = await company('R2 map constraints')
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))
    const [s] = await query(ctx, `SELECT cost_center_id, facility_id FROM cost_centers WHERE org_id = ? AND place_kind = 'site'`, [ctx.orgId])
    const insert = (cols: string, vals: unknown[]) => withBooks(ctx.userId, ctx.orgId, (conn: any) => conn.query(
      `INSERT INTO place_drivers (org_id, facility_id, cost_center_id, basis, label, source, source_kind, added_by, ${cols}) VALUES (?, ?, ?, 'hour', 'X', 'test', 'typed', ?, ${vals.map(() => '?').join(', ')})`,
      [ctx.orgId, s.facility_id, s.cost_center_id, ctx.userId, ...vals]))
    await expect(insert('amount, currency, quantity, unit', ['5', 'USD', '1', 'kWh'])).rejects.toThrow(/place_drivers_resource_or_rate/)
    await expect(insert('amount, currency', ['-1', 'USD'])).rejects.toThrow(/check/i)
    await insert('amount, currency', ['5', 'USD'])
    await expect(insert('amount, currency', ['6', 'USD'])).rejects.toThrow(/place_drivers__one_current/)
    const [c] = await query(ctx, `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'scenario_changes_input_kind_check'`)
    expect(c.def).toMatch(/'time'/)
    const [t] = await query(ctx, `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'recipe_inputs_time_names_no_item'`)
    expect(t.def).toMatch(/kind.*time.*item_id IS NULL/)
  })

  it('migrate-285: a seeded EPA fuel factor from 2024 moves to 2023, unless the company has its own for 2023', async () => {
    const sql = readFileSync(path.resolve(process.cwd(), 'db/pg/migrations/migrate-285-hub-fuels-from-2023.sql'), 'utf8')
    const ctx = await company('R2 hub fuels')
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))
    const fuel = (activity: string) => query(ctx, `SELECT valid_from::text AS vf FROM ghg_factors WHERE org_id = ? AND activity = ? AND unit = 'MMBtu' AND region_code IS NULL AND factor_set = 'EPA GHG Emission Factors Hub 2025' ORDER BY valid_from`, [ctx.orgId, activity])
    // A new company is seeded from 2023 already (lib/carbon/emissions.ts).
    expect((await fuel('naturalGas')).map((r) => r.vf)).toEqual(['2023-01-01'])
    // As a company seeded before the fix: both back at 2024, and one with its own propane factor for 2023.
    await withBooks(ctx.userId, ctx.orgId, async (conn: any) => {
      await conn.query(`UPDATE ghg_factors SET valid_from = DATE '2024-01-01' WHERE org_id = ? AND factor_set = 'EPA GHG Emission Factors Hub 2025' AND activity IN ('naturalGas', 'propane') AND unit = 'MMBtu' AND region_code IS NULL`, [ctx.orgId])
      await conn.query(`INSERT INTO ghg_factors (org_id, activity, scope, unit, region_code, factor_set, valid_from, valid_to, co2_kg, ch4_kg, n2o_kg, co2e_kg, source)
                        SELECT org_id, activity, scope, unit, region_code, 'Own propane meter', DATE '2023-01-01', DATE '2023-12-31', co2_kg, ch4_kg, n2o_kg, co2e_kg, 'the company''s own figure'
                          FROM ghg_factors WHERE org_id = ? AND activity = 'propane' AND unit = 'MMBtu' AND region_code IS NULL AND factor_set = 'EPA GHG Emission Factors Hub 2025'`, [ctx.orgId])
      await conn.query(sql)
    })
    expect((await fuel('naturalGas')).map((r) => r.vf)).toEqual(['2023-01-01'])
    expect((await fuel('propane')).map((r) => r.vf)).toEqual(['2024-01-01'])
  })

  it("the books' own centre (\"General\", from sign-up) stays off the map and a step's place list while nothing sits at it", { timeout: 120_000 }, async () => {
    // Found at the R2 gate: a company signed up by clicks had a "General" line on its map that no person made.
    const ctx = await company('R2 books centre')
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))
    // As sign-up makes it (lib/ledger/sites.ts seedSite): the default centre for lines that name none.
    const [gen] = await query(ctx, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND code = 'GEN' AND center_kind = 'administration'`, [ctx.orgId])
    expect(gen, 'a new company has the books centre').toBeTruthy()
    const general = Number(gen.cost_center_id)
    const names = async () => ((await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))) as any).plant.places.map((x: any) => x.name)
    expect(await names()).not.toContain('General')
    const pid = ok(await call(ctx, 'POST', '/products', { from: 'blank', name: 'Bracket' })).products[0].id
    const stepPlaces = async () => ok(await call(ctx, 'GET', `/products/${pid}`)).places.map((x: any) => x.name)
    expect(await stepPlaces()).not.toContain('General')
    // Its name is refused in its own words, not as a place on the map.
    await refused(ctx, /General is the books' own cost centre/, (conn) => addPlace(conn, ctx.orgId, ctx.userId, { name: 'general', kind: 'line' }))
    // Once something sits at it, it shows.
    await onMap(ctx, (conn, library) => setDriver(conn, ctx.orgId, ctx.userId, general, { basis: 'year', label: 'Office lights', itemId: 'electricity', quantity: '1000', unit: 'kWh', ...SRC }, library))
    expect(await names()).toContain('General')
    expect(await stepPlaces()).toContain('General')
  })
})
