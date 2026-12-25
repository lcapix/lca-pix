/**
 * V2 sprint, R9: the rows behind lib/workspace/modelling.ts. Parameters and after-use splits end and start again, so what
 * was said before stays. A product's scenario is a row of `scenarios` with no item (an item there means the product's one
 * open draft) and its changes in `scenario_changes`, each naming the product: in recipe_ref, or in item_ref on an added
 * step, which uses recipe_ref itself. Every write carries the product's revision, so a stale page is refused.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { addBudget, addInitiative, addSaving } from '@/lib/projects/initiatives'
import { EPA_WASTE, EPA_WASTE_SOURCE, EPA_WASTE_URL, perKg } from '@/lib/model/epa-waste-2025'
import { WorkspaceError } from './files'
import { productAnswer, productById } from './products'
import { recordedCosts } from './records'
import { CHANGE_COLUMNS, changeOf, changeRow, WorkspaceConflict } from './sql'
import {
  addToScenario, afterUse, checkedParameter, checkedSplit, compareScenarios, endParameter, linesFor, setCoProducts, setFormula, setParameter, stepsMaking, tryFormula, whereUsed, yearOf,
  type Parameter, type RouteRow, type StoredScenario,
} from './modelling'
import type { Change } from '@/lib/model/types'
import type { Product, Workspace } from './types'

type Conn = PoolConnection
const q = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }
const num = (v: unknown): string | null => (v == null ? null : new Decimal(String(v)).toFixed())
const MOST_SCENARIOS = 50

async function parametersOf(conn: Conn, orgId: number, itemId: number): Promise<Parameter[]> {
  const rows = await q(conn, `SELECT parameter_name, value::text AS value, unit, source FROM product_parameters WHERE org_id = ? AND item_id = ? AND ended_at IS NULL ORDER BY parameter_name`, [orgId, itemId])
  return rows.map((r) => ({ name: String(r.parameter_name), value: num(r.value)!, unit: r.unit ?? null, source: String(r.source) }))
}
async function routesOf(conn: Conn, orgId: number, itemId: number): Promise<RouteRow[]> {
  const rows = await q(conn, `SELECT * FROM end_of_life_routes WHERE org_id = ? AND item_id = ? AND ended_at IS NULL ORDER BY route_id`, [orgId, itemId])
  return rows.map((r) => ({ part: r.part_key ?? null, route: r.route, share: num(r.share_pct)!, factor: num(r.kg_co2e_per_kg), source: r.source ?? null, sourceUrl: r.source_url ?? null, credit: num(r.credit_kg_co2e_per_kg), creditSource: r.credit_source ?? null }))
}
const NAMES_PRODUCT = `(CASE WHEN c.kind = 'operation.add' THEN c.item_ref ELSE c.recipe_ref END)`
async function scenariosOf(conn: Conn, orgId: number, ws: Workspace, p: Product): Promise<StoredScenario[]> {
  const rows = await q(
    conn,
    `SELECT c.*, c.valid_from::text AS vf, c.valid_to::text AS vt, s.scenario_name, s.initiative_id
       FROM scenarios s JOIN scenario_changes c ON c.scenario_id = s.scenario_id AND c.org_id = s.org_id
      WHERE s.org_id = ? AND s.item_id IS NULL AND ${NAMES_PRODUCT} = ? ORDER BY s.scenario_id, c.seq`,
    [orgId, p.id],
  )
  const out: StoredScenario[] = []
  for (const r of rows) {
    let s = out.find((x) => x.id === Number(r.scenario_id))
    if (!s) out.push(s = { id: Number(r.scenario_id), name: String(r.scenario_name), initiativeId: r.initiative_id == null ? null : Number(r.initiative_id), changes: [] })
    s.changes.push(changeOf(r, ws.library))
  }
  return out
}
async function writeChanges(conn: Conn, orgId: number, userId: number, scenarioId: number, p: Product, changes: Change[]) {
  await conn.query(`DELETE FROM scenario_changes WHERE org_id = ? AND scenario_id = ?`, [orgId, scenarioId])
  let seq = 0
  for (const c of changes) {
    const row = { ...changeRow(c), [c.kind === 'operation.add' ? 'item_ref' : 'recipe_ref']: p.id }
    await conn.query(
      `INSERT INTO scenario_changes (org_id, scenario_id, seq, kind, note, created_by, ${CHANGE_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?, ?, ${CHANGE_COLUMNS.map(() => '?').join(', ')})`,
      [orgId, scenarioId, seq++, c.kind, (c.note || c.kind).slice(0, 255), userId, ...CHANGE_COLUMNS.map((k) => (row as Record<string, unknown>)[k] ?? null)],
    )
  }
}

export async function serveModelling(
  conn: Conn, orgId: number, userId: number, ws: Workspace, itemIdOf: (productId: string) => number | undefined,
  req: { productId: string; action: string | null; body: any; asOf: string },
) {
  const p = productById(ws, req.productId)
  const itemId = itemIdOf(p.id)
  if (itemId == null) throw new WorkspaceError(`${p.name} is not saved yet`)
  const said = req.action == null ? null : await act(conn, orgId, userId, ws, p, itemId, req)
  const parameters = await parametersOf(conn, orgId, itemId)
  const routes = await routesOf(conn, orgId, itemId)
  const scenarios = await scenariosOf(conn, orgId, ws, p)
  const saved = productAnswer({ ...p, draft: [] }, req.asOf).saved
  return {
    revision: p.revision ?? 0, said, unit: saved.unit, draftOpen: p.draft.length > 0,
    lines: linesFor(p),
    parameters: parameters.map((x) => ({ ...x, usedBy: whereUsed(p, x.name).map((l) => l.label) })),
    steps: stepsMaking(p),
    afterUse: afterUse(saved, routes), routes,
    materials: EPA_WASTE.map(([name, recycling, landfill, burning]) => ({ name, recycling: perKg(recycling), landfill: perKg(landfill), burning: perKg(burning) })), materialsSource: { label: EPA_WASTE_SOURCE, url: EPA_WASTE_URL },
    scenarios: compareScenarios(p, scenarios, req.asOf, recordedCosts(ws)), unitsPerYear: p.unitsPerYear ?? null,
  }
}

/** One change. What it did, in words. */
async function act(conn: Conn, orgId: number, userId: number, ws: Workspace, p: Product, itemId: number, req: { action: string | null; body: any; asOf: string }): Promise<string> {
  const { action, body } = req
  if (action === 'try-formula') {
    const out = tryFormula(String(body.formula ?? ''), await parametersOf(conn, orgId, itemId), linesFor(p).find((l) => l.id === String(body.inputId ?? ''))?.unit)
    return 'value' in out ? `It gives ${out.value}` : `It cannot be worked out: ${out.why}`
  }
  // Every change is made on the page as it stands: one made from an older page is refused.
  if (body.rev == null) throw new WorkspaceError('say which revision of the product this change was made on')
  if (Number(body.rev) !== (p.revision ?? 0)) throw new WorkspaceConflict(`${p.name} changed since you opened it (another person or tab saved first): reload it and make the change again`)
  p.revision = (p.revision ?? 0) + 1

  if (action === 'parameter') {
    const ps = await parametersOf(conn, orgId, itemId)
    const next = checkedParameter(body)
    const { moved } = setParameter(ws, p, ps, next)
    const [ended] = await conn.query(`UPDATE product_parameters SET ended_at = now(), ended_by = ? WHERE org_id = ? AND item_id = ? AND parameter_name = ? AND ended_at IS NULL`, [userId, orgId, itemId, next.name])
    await conn.query(`INSERT INTO product_parameters (org_id, item_id, parameter_name, value, unit, source, added_by) VALUES (?, ?, ?, ?, ?, ?, ?)`, [orgId, itemId, next.name, next.value, next.unit, next.source, userId])
    return moved.length ? `Saved ${next.name}. It moved ${moved.join(', ')}.` : `Saved ${next.name}.${(ended as { affectedRows: number }).affectedRows ? ' No amount moved.' : ''}`
  }
  if (action === 'parameter-end') {
    const hit = endParameter(p, await parametersOf(conn, orgId, itemId), String(body.name ?? ''))
    await conn.query(`UPDATE product_parameters SET ended_at = now(), ended_by = ? WHERE org_id = ? AND item_id = ? AND parameter_name = ? AND ended_at IS NULL`, [userId, orgId, itemId, hit.name])
    return `Removed ${hit.name}.`
  }
  if (action === 'formula') {
    setFormula(ws, p, String(body.inputId ?? ''), String(body.formula ?? ''), await parametersOf(conn, orgId, itemId))
    return `Saved as version ${p.versions.length}.`
  }
  if (action === 'co-products') {
    setCoProducts(ws, p, String(body.operationId ?? ''), body.outputs == null ? null : body)
    return `Saved as version ${p.versions.length}.`
  }
  if (action === 'after-use') {
    const part = body.part == null || body.part === '' ? null : String(body.part)
    const answer = afterUse(productAnswer({ ...p, draft: [] }, req.asOf).saved, [])
    if (part != null && !answer.parts.some((x) => x.part === part)) throw new WorkspaceError('that part is not in the product')
    const rows = body.clear === true && part != null ? [] : checkedSplit(part, body.rows)
    await conn.query(`UPDATE end_of_life_routes SET ended_at = now(), ended_by = ? WHERE org_id = ? AND item_id = ? AND part_key IS NOT DISTINCT FROM ? AND ended_at IS NULL`, [userId, orgId, itemId, part])
    for (const r of rows) {
      await conn.query(
        `INSERT INTO end_of_life_routes (org_id, item_id, part_key, route, share_pct, kg_co2e_per_kg, source, source_url, credit_kg_co2e_per_kg, credit_source, added_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, itemId, part, r.route, r.share, r.factor, r.source, r.sourceUrl, r.credit, r.creditSource, userId],
      )
    }
    return rows.length ? 'Saved.' : 'It now follows the split for every other part.'
  }

  // Scenarios.
  const all = await scenariosOf(conn, orgId, ws, p)
  if (action === 'scenario') {
    const name = String(body.name ?? '').trim().slice(0, 160)
    if (!name) throw new WorkspaceError('give the scenario a name')
    if (all.length >= MOST_SCENARIOS) throw new WorkspaceError(`a product has at most ${MOST_SCENARIOS} scenarios: remove one first`)
    const changes = body.fromDraft === true ? p.draft : addToScenario(ws, p, [], body.change ?? {})
    if (!changes.length) throw new WorkspaceError('there is no open draft to keep')
    if ((await q(conn, `SELECT 1 AS ok FROM scenarios WHERE org_id = ? AND scenario_name = ?`, [orgId, name])).length) throw new WorkspaceError(`there is already a scenario called ${name} in the company: pick another name`)
    const [r] = await conn.query(`INSERT INTO scenarios (org_id, scenario_name, description, created_by) VALUES (?, ?, ?, ?)`, [orgId, name, `A scenario of ${p.name}`.slice(0, 500), userId])
    await writeChanges(conn, orgId, userId, Number((r as any).insertId), p, changes)
    return `Saved ${name}.`
  }
  const s = all.find((x) => x.id === Number(body.scenarioId))
  if (!s) throw new WorkspaceError('that scenario is not one of this product\'s')
  if (action === 'scenario-change') {
    await writeChanges(conn, orgId, userId, s.id, p, addToScenario(ws, p, s.changes, body.change ?? {}))
    return `Saved ${s.name}.`
  }
  if (action === 'scenario-undo') {
    const n = Number(body.n)
    if (!Number.isInteger(n) || n < 0 || n >= s.changes.length) throw new WorkspaceError('that change is not in the scenario')
    if (s.changes.length === 1) throw new WorkspaceError('it is the scenario\'s only change: remove the scenario instead')
    const left = s.changes.filter((_, i) => i !== n)
    await writeChanges(conn, orgId, userId, s.id, p, left)
    return `Took one change out of ${s.name}.`
  }
  if (action === 'scenario-remove') {
    if (s.initiativeId != null) throw new WorkspaceError(`${s.name} is in the plan: it stays as the record of what was planned`)
    await conn.query(`DELETE FROM scenarios WHERE org_id = ? AND scenario_id = ? AND item_id IS NULL`, [orgId, s.id])
    return `Removed ${s.name}.`
  }
  if (action === 'scenario-draft') {
    if (p.draft.length) throw new WorkspaceError(`${p.name} has an open draft: save or discard it first`)
    p.draft = [...s.changes]
    return `${s.name} is now the product's draft. Nothing is saved until you press Save.`
  }
  if (action === 'scenario-plan') {
    if (s.initiativeId != null) throw new WorkspaceError(`${s.name} is in the plan already`)
    const [col] = compareScenarios(p, [s], req.asOf, recordedCosts(ws)).columns
    const { saved, carbon } = yearOf(col, String(body.units ?? ''))
    const cost = String(body.cost ?? '').trim()
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(cost)) throw new WorkspaceError('give what it costs to put in place, in dollars (0 when it costs nothing)')
    const units = new Decimal(String(body.units).replace(/,/g, '')).toFixed()
    const source = `Scenario "${s.name}" of ${p.name}`.slice(0, 255)
    const working = `${new Decimal(col.difference.cost!).negated().toFixed()} dollars each x ${units} a year`
    const description = `${carbon == null ? 'Its carbon is not known.' : `It saves ${carbon} kg CO2e a year (each ${new Decimal(col.difference.carbon!).negated().toFixed()} x ${units}). The plan's carbon total counts energy only, so this is not in it.`} ${s.changes.map((c) => c.note).join('; ')}`
    const id = await addInitiative(conn as any, orgId, userId, { initiative_name: s.name, kind: 'improvement', source, description: description.slice(0, 500) } as any)
    await addBudget(conn as any, orgId, userId, id, { capital: cost, other: '0', source } as any)
    await addSaving(conn as any, orgId, userId, id, { kind: 'planned', resource: 'M1', amount_per_year: saved, method: working.slice(0, 255) } as any)
    await conn.query(`UPDATE scenarios SET initiative_id = ? WHERE org_id = ? AND scenario_id = ?`, [id, orgId, s.id])
    const money = Number(saved).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    if (carbon == null) return `${s.name} is in the plan: $${money} a year, its carbon not known.`
    if (new Decimal(carbon).isZero()) return `${s.name} is in the plan: $${money} a year, with no change in carbon.`
    return `${s.name} is in the plan: $${money} a year and ${Number(carbon).toLocaleString('en-US', { maximumFractionDigits: 3 })} kg CO2e a year. The plan's carbon total counts energy only, so its carbon is written on it and is not in that total.`
  }
  throw new WorkspaceError('no such change')
}
