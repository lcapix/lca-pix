/**
 * The base plant CC0015 built from an empty company as a person would (doc 14, R2), shared by the R2 and R3 gates: the
 * plant's energy record and the simulated two-product production log (D1, tagged) dropped and posted, the grid region,
 * two Library prices from the record, natural gas with EPA's factor and three materials from the USLCI catalogue, the
 * line and its two operations on the map with their drivers, and the two products with their routing.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect } from 'vitest'
import { request, type Company } from './support'
import type { ApiResponse } from '@/lib/workspace/api'
import { withBooks } from '@/lib/ledger/books'
import { afterPlantEdit } from '@/lib/agent/plant-map'
import { addPlace, setDriver } from '@/lib/plant/edit'
import { loadWorkspace } from '@/lib/workspace/sql'

export const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const DIR = path.join(CORPUS, 'base-plant-cc0015')
export const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
export const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown, query?: Record<string, string>) => request(ctx, { method, path: p.split('/').filter(Boolean), body, ...(query ? { query } : {}) })
const drop = async (ctx: Company, name: string) => ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))

/** One map edit and the shares run after it, in one transaction, as the plant map's route makes it. */
export const onMap = <T,>(ctx: Company, fn: (conn: any, library: any) => Promise<T>) => withBooks(ctx.userId, ctx.orgId, async (conn) => {
  const out = await fn(conn, (await loadWorkspace(conn, ctx.orgId)).ws.library)
  await afterPlantEdit(conn, ctx.orgId, ctx.userId)
  return out
})

export const P1 = 'Aerospace filtration, product 1'
export const P2 = 'Aerospace filtration, product 2'
const SIM = 'SIMULATED (doc 14 D1): no public record gives the routing; set for the R2 base plant, answer set r2-plant'

/**
 * Build CC0015; afterMap runs once the map's places and drivers are set and before any product is built. bills: the
 * energy file posted as 2023's bills, the ITAC record (a year) unless the R3 months check gives the simulated monthly log.
 */
export async function buildCC0015(ctx: Company, afterMap?: (ids: { line: number; mach: number; asm: number; site: number }) => Promise<void>, bills = 'CC0015-energy-records.xlsx') {
  // 1. The record: energy (posted as the year's bills) and the simulated production log.
  for (const f of [bills, 'CC0015-production-simulated.xlsx']) await drop(ctx, f)
  let files = ok(await call(ctx, 'GET', '/files')).files as any[]
  for (const f of files) {
    const one = ok(await call(ctx, 'GET', `/files/${f.id}`))
    if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
  }
  files = ok(await call(ctx, 'GET', '/files')).files as any[]
  const energy = files.find((f) => f.name.startsWith(bills))
  expect(energy, JSON.stringify(files.map((f) => f.name))).toBeTruthy()
  ok(await call(ctx, 'POST', `/files/${energy.id}/post`, { vendor: 'Utility (the ITAC record does not name it)' }))
  // NC (ITAC ASSESS row 2561, STATE): SERC Virginia/Carolina covers most of the state (inferred: the record gives no ZIP).
  ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))

  // 2. The Library: prices from the record, natural gas with EPA's factor, three materials from the catalogue.
  ok(await call(ctx, 'POST', '/library/price', { itemId: 'electricity', value: '0.0727', perUnit: 'kWh', source: 'CC0015 FY2023 record: $140,048.17 / 1,925,687 kWh' }))
  const gasItem = ok(await call(ctx, 'POST', '/library/items', { name: 'Natural gas', category: 'energy' })).item
  ok(await call(ctx, 'POST', '/library/price', { itemId: gasItem.id, value: '12.26', perUnit: 'MMBtu', source: 'CC0015 FY2023 record: $102,130 / 8,327 MMBtu' }))
  ok(await call(ctx, 'POST', '/library/cited-factor', { itemId: gasItem.id, value: '53.1143', perUnit: 'MMBtu', source: 'EPA GHG Emission Factors Hub, Jan 2025, Table 1 natural gas, AR6', year: '2025', geography: 'US', kind: 'secondary' }))
  const material = async (name: string, category: string, words: string, dataset: string) => {
    const item = ok(await call(ctx, 'POST', '/library/items', { name, category })).item
    const found = ok(await request(ctx, { method: 'GET', path: ['library', 'catalogue'], query: { q: words } })).datasets as any[]
    const d = found.find((x) => x.name === dataset)
    expect(d, `${dataset} in ${JSON.stringify(found.map((x) => x.name))}`).toBeTruthy()
    ok(await call(ctx, 'POST', '/library/dataset', { itemId: item.id, datasetId: d.id }))
    return item.id as string
  }
  const al = await material('Aluminium frame stock', 'material', 'aluminum ingot', 'Aluminum ingot; production mix; at plant')
  const ss = await material('Stainless 304 mesh stock', 'material', 'stainless 304', 'Steel; stainless 304; flat rolled coil')
  const box = await material('Corrugated box', 'packaging', 'corrugated product', 'Corrugated product; average production; at mill')

  // 3. The map: the line, its two operations, their drivers; the site's standing load.
  const ids = await onMap(ctx, async (conn) => {
    const line = await addPlace(conn, ctx.orgId, ctx.userId, { name: 'Filter line', kind: 'line', note: SIM })
    const mach = await addPlace(conn, ctx.orgId, ctx.userId, { name: 'Machining', kind: 'operation', parentId: line, note: SIM })
    const asm = await addPlace(conn, ctx.orgId, ctx.userId, { name: 'Assembly and test', kind: 'operation', parentId: line, note: SIM })
    const [[site]] = await conn.query(`SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND place_kind = 'site'`, [ctx.orgId])
    return { line, mach, asm, site: Number(site.cost_center_id) }
  })
  await onMap(ctx, async (conn, library) => {
    const d = (place: number, o: any) => setDriver(conn, ctx.orgId, ctx.userId, place, o, library)
    await d(ids.mach, { basis: 'hour', label: 'Machine power', itemId: 'electricity', quantity: '43.4', unit: 'kWh', source: 'SIMULATED: CC0015 FY2023 kWh x MECS 2018 NAICS 332 machine drive 51/124, over 18,240 machining hours', sourceKind: 'simulated' })
    await d(ids.mach, { basis: 'hour', label: 'Machinist', amount: '26.38', currency: 'USD', source: 'BLS OEWS May 2025, North Carolina, machinists (51-4041), mean hourly', sourceKind: 'published', sourceYear: 2025 })
    await d(ids.asm, { basis: 'hour', label: 'Assembler', amount: '20.71', currency: 'USD', source: 'BLS OEWS May 2025, North Carolina, assemblers and fabricators (51-2090), mean hourly', sourceKind: 'published', sourceYear: 2025 })
    await d(ids.site, { basis: 'year', label: 'Lighting', itemId: 'electricity', quantity: '201887', unit: 'kWh', source: 'SIMULATED: CC0015 FY2023 kWh x MECS 2018 NAICS 332 lighting 13/124', sourceKind: 'simulated' })
    await d(ids.site, { basis: 'year', label: 'Space heating', itemId: gasItem.id, quantity: '2081.75', unit: 'MMBtu', source: 'SIMULATED: CC0015 FY2023 MMBtu x MECS 2018 NAICS 332 HVAC 31/124', sourceKind: 'simulated' })
  })
  if (afterMap) await afterMap(ids)

  // 4. Two products, each routed through the line's two operations, its parts at the first.
  const build = async (name: string, mins: [string, string], parts: Array<[string, string]>) => {
    const pid = ok(await call(ctx, 'POST', '/products', { from: 'blank', name })).products[0].id
    const edit = (action: string, args: any) => call(ctx, 'POST', `/products/${pid}/edit`, { action, args })
    ok(await edit('addOperation', { name: 'Machining', seq: 10, workCentre: 'Machining' }))
    let d = ok(await edit('addOperation', { name: 'Assembly and test', seq: 20, workCentre: 'Assembly and test' }))
    const ops = Object.values(d.model.recipes as Record<string, any>).flatMap((r: any) => r.operations)
    const op = (n: string) => ops.find((o: any) => o.name === n).id
    ok(await edit('setStepTime', { operationId: op('Machining'), quantity: mins[0], unit: 'min', perOne: true, source: SIM }))
    ok(await edit('setStepTime', { operationId: op('Assembly and test'), quantity: mins[1], unit: 'min', perOne: true, source: SIM }))
    for (const [itemId, kg] of parts) ok(await edit('addFromLibrary', { itemId, operationId: op('Machining'), quantity: kg, unit: 'kg' }))
    ok(await call(ctx, 'POST', `/products/${pid}/save`, { note: 'the R2 base plant (simulated routing and parts, D1)' }))
    return pid as string
  }
  const p1 = await build(P1, ['12', '20'], [[al, '0.30'], [box, '0.12']])
  const p2 = await build(P2, ['18', '30'], [[ss, '0.40'], [box, '0.15']])

  return { ids, p1, p2, gasItem }
}
