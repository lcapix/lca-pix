/**
 * Stage 5: the cuts a company weighs, kept in V2's typed rows (no new storage): `initiatives` (the cut and where it is
 * from), `initiative_budgets` (its implementation cost, capital and other), `initiative_savings` kind planned (one row a
 * thing it saves: the resource, units a year, $ a year, how that $ was found). A planned row's `period_from` is the
 * cut's in-service date. Three ways in:
 *   - an assessment's recommendations file (DOE ITAC's RECC rows), through V2's loadItac;
 *   - a cut a person types in plain units (kWh, kW-months, MMBtu, an in-service date), its $ as its source states it or
 *     priced at the site's own paid rate over the reporting year (the energy charge only), the method kept with the row;
 *   - an ITAC workbook's import (lib/workspace/itac-import.ts), as before.
 */
import type { PoolConnection } from '@/lib/db'
import { addBudget, addInitiative, addSaving, loadItac } from '@/lib/projects/initiatives'
import { WorkspaceError } from '@/lib/workspace/files'
import type { Workspace, WsFile } from '@/lib/workspace/types'
import { D, RESOURCES, TYPED, resourceWords, type ChangeLine, type Cut } from './changes'

type Conn = PoolConnection
async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}
const ISO = /^\d{4}-\d{2}-\d{2}$/

/** The company's cuts as the change engine reads them: each initiative's planned savings, its in-service date and status. */
export function cutsOf(ws: Workspace): Array<Cut & { i: any }> {
  return (ws.plan.initiatives ?? []).map((i: any) => {
    const planned = (i.savings?.lines ?? []).filter((l: any) => l.kind === 'planned')
    const dates = planned.map((l: any) => l.period_from).filter(Boolean).sort()
    const lines: ChangeLine[] = planned.map((l: any) => ({
      code: String(l.resource), words: resourceWords(String(l.resource)),
      quantity: l.quantity == null ? null : D(l.quantity).toString(), unit: l.unit ?? null,
      saved: D(l.amount_per_year).toString(), method: String(l.method),
    }))
    return { initiativeId: Number(i.initiative_id), inService: dates[0] ?? null, status: String(i.status), lines, i }
  })
}

// ── a recommendations file into the plan ───────────────────────────────────

/**
 * Put a confirmed recommendations file's cuts in the plan: one initiative a row, through V2's loadItac (the cost's
 * capital and other parts must add to it, as ITAC's do). A cut already in the plan (the same ITAC id, from the
 * workbook's import or this file before) is left as it is and named. Implemented ones ("I") are completed.
 */
export async function postRecommendations(conn: Conn, orgId: number, userId: number, file: WsFile, documentId: number) {
  const lines = file.result.read.lines
  if (!lines.length) throw new WorkspaceError(`${file.name} has no cuts read`)
  if (file.result.read.values.report) return postAudit(conn, orgId, userId, file, documentId)
  const known = new Set((await q(conn, `SELECT itac_ref FROM initiatives WHERE org_id = ? AND itac_ref IS NOT NULL`, [orgId])).map((r) => String(r.itac_ref)))
  const already: string[] = [], refused: string[] = []
  const recs: any[] = []
  for (const l of lines) {
    const f = l.fields as Record<string, any>
    const ref = String(f.ref).slice(0, 20)
    if (known.has(ref)) { already.push(`${ref} (${l.ref})`); continue }
    if (typeof f.arc !== 'number') { refused.push(`${l.ref}: no ITAC code (ARC) read`); continue }
    // Fault 5 (doc 14, R0): a cut whose row gives no implementation cost is still a cut. It goes in with its cost "not
    // given": left out of the budget choice and NPV, its carbon counted. Refusing it hid it with no notice.
    const cents = (x: unknown) => (typeof x === 'number' ? D(x).times(100).toDecimalPlaces(0).toNumber() : null)
    const capital = cents(f.capital), other = cents(f.other)
    const resources = [1, 2, 3, 4].filter((g) => f[`resource_${g}`]).map((g) => ({
      code: String(f[`resource_${g}`]), conserved: typeof f[`conserved_${g}`] === 'number' ? f[`conserved_${g}`] : null, savedCents: cents(f[`saved_${g}`]),
    }))
    recs.push({
      superId: ref, arc: f.arc, implemented: String(f.status ?? '').toUpperCase() === 'I', costCents: typeof f.cost === 'number' ? cents(f.cost) : null,
      // A cost with neither part given is all capital (as ITAC's own rows give it when IC_OTHER is empty).
      capitalCents: capital ?? (other == null ? cents(f.cost) : null), otherCents: other, resources, row: l.ref,
    })
  }
  if (!recs.length) {
    if (already.length) throw new WorkspaceError(`every cut in ${file.name} is in the plan already`)
    throw new WorkspaceError(`no cut in ${file.name} could be put in the plan: ${refused.slice(0, 3).join('; ')}`)
  }
  const assessment = String(lines[0].fields.assessment ?? recs[0].superId.slice(0, 6)).slice(0, 20)
  const made = await loadItac(conn as any, orgId, userId, { assessment, recommendations: recs, actuals: null })
  for (const [k, m] of made.entries()) {
    // Where each cut was read: the file and its row, so Plan traces every figure to it.
    await conn.query(`UPDATE initiatives SET description = ?, source = ?${recs[k].implemented ? ", status = 'completed'" : ''} WHERE org_id = ? AND initiative_id = ?`,
      [`${recs[k].row}`.slice(0, 500), `${file.name}, DOE ITAC recommendation ${m.itac_ref}`.slice(0, 255), orgId, m.initiative_id])
  }
  return { postedId: made[0].initiative_id, becomes: 'plan', posted: made.length, already, refused, documentId }
}

/**
 * An energy audit report's measures (V2 sprint T7, lib/intake/audit.ts): each a cut named as the report names it, with the
 * report's cost and $ a year. The kWh or gas goes with it when the report prints them; its $ is put on that energy only
 * when the measure saves one energy and nothing else, for the report gives one $ and does not split it.
 */
async function postAudit(conn: Conn, orgId: number, userId: number, file: WsFile, documentId: number) {
  const known = new Set((await q(conn, `SELECT source FROM initiatives WHERE org_id = ?`, [orgId])).map((r) => String(r.source)))
  const already: string[] = [], refused: string[] = [], made: number[] = []
  for (const l of file.result.read.lines) {
    const f = l.fields as Record<string, any>, source = `${file.name}, ${f.ref}`.slice(0, 255)
    if (known.has(source)) { already.push(`${f.ref} (${l.ref})`); continue }
    if (!f.name || typeof f.saved !== 'number') { refused.push(`${l.ref}: no ${f.name ? '$ a year' : 'name'}`); continue }
    const id = await addInitiative(conn as any, orgId, userId, { initiative_name: String(f.name).slice(0, 200), kind: 'improvement', source, description: l.ref.slice(0, 500) })
    if (typeof f.cost === 'number') await addBudget(conn as any, orgId, userId, id, { capital: D(f.cost).toFixed(2), other: '0', source: `${l.ref}: the report's first cost`.slice(0, 255) })
    const energy = ([['EC', f.kwh, 'kWh'], ['E2', f.mmbtu, 'MMBtu']] as const).filter(([, v]) => typeof v === 'number' && v > 0)
    const one = energy.length === 1 && !f.also, saved = D(f.saved).toFixed(2), method = `${l.ref}: the report's own estimate, at its prices`.slice(0, 255)
    if (!one) await addSaving(conn as any, orgId, userId, id, { kind: 'planned', resource: 'U1', quantity: null, unit: null, amount_per_year: saved, method })
    for (const [resource, quantity, unit] of energy) {
      await addSaving(conn as any, orgId, userId, id, { kind: 'planned', resource, quantity: Number(quantity), unit, amount_per_year: one ? saved : '0', method: one ? method : `${l.ref}: the units only. Its $ is in the line for all the bills, which the report does not split`.slice(0, 255) })
    }
    made.push(id)
  }
  if (!made.length) throw new WorkspaceError(already.length ? `every measure in ${file.name} is in the plan already` : `no measure in ${file.name} could be put in the plan: ${refused.slice(0, 3).join('; ')}`)
  return { postedId: made[0], becomes: 'plan', posted: made.length, already, refused, documentId }
}

// ── a cut typed in plain units ─────────────────────────────────────────────

/** The site's own paid rate for a charge over the reporting year (Q-PL1's default: the energy charge only). */
function paidRate(ws: Workspace, code: string): { rate: string; said: string } | null {
  const service = code === 'EC' || code === 'ED' ? 'electricity' : RESOURCES[code]?.activity
  const charge = code === 'ED' ? 'demand' : 'energy'
  const c = (ws.site.charges ?? []).find((x) => x.service === service && x.charge === charge && x.quantity != null && D(x.quantity).gt(0))
  if (!c) return null
  return { rate: D(c.cost).div(c.quantity!).toString(), said: `the site's own ${ws.site.year ?? ''} rate for ${RESOURCES[code].words}: $${c.cost} for ${c.quantity} ${c.unit ?? ''}`.replace(/\s+/g, ' ').trim() }
}

/** Units a person may type for each resource, to the code's own unit: kWh as is, MWh x 1000, therms x 0.1 MMBtu (by definition). */
const TYPED_UNITS: Record<string, Record<string, string>> = {
  EC: { kWh: '1', MWh: '1000' }, ED: { 'kW-month': '1' }, E2: { MMBtu: '1', therm: '0.1' }, E3: { MMBtu: '1' }, E5: { MMBtu: '1' },
}

export async function addTypedCut(conn: Conn, orgId: number, userId: number, ws: Workspace, body: any): Promise<number> {
  const name = String(body?.name ?? '').trim(), source = String(body?.source ?? '').trim()
  if (!name) throw new WorkspaceError('name the cut (what it changes)')
  if (!source) throw new WorkspaceError('say where its figures come from (a quote, an audit, a vendor sheet): nothing is counted without a source')
  const cost = String(body?.cost ?? '').trim()
  if (!/^\d+(\.\d{1,2})?$/.test(cost)) throw new WorkspaceError('give its implementation cost in dollars (0 when it costs nothing)')
  const inService = body?.inService ? String(body.inService) : null
  if (inService && !ISO.test(inService)) throw new WorkspaceError('the in-service date is a date (YYYY-MM-DD)')
  const saves = Array.isArray(body?.saves) ? body.saves : []
  if (!saves.length) throw new WorkspaceError('say what it saves a year: electricity in kWh, demand in kW-months, natural gas or LPG in MMBtu')
  const rows = saves.map((s: any) => {
    const code = TYPED[String(s?.resource ?? '')]
    if (!code) throw new WorkspaceError(`what it saves is one of: ${Object.keys(TYPED).join(', ')}`)
    const unit = String(s?.unit ?? RESOURCES[code].unit)
    const by = TYPED_UNITS[code]?.[unit]
    if (!by) throw new WorkspaceError(`${RESOURCES[code].words} is saved in ${Object.keys(TYPED_UNITS[code]).join(' or ')}`)
    const typed = String(s?.quantity ?? '').trim()
    if (!/^-?\d+(\.\d+)?$/.test(typed)) throw new WorkspaceError(`how much ${RESOURCES[code].words} it saves a year, in ${unit}`)
    const quantity = D(typed).times(by)
    const stated = s?.saved != null && String(s.saved).trim() !== '' ? String(s.saved).trim() : null
    if (stated != null && !/^-?\d+(\.\d{1,2})?$/.test(stated)) throw new WorkspaceError('the $ it saves a year is an amount in dollars and cents')
    let amount: string, method: string
    if (stated != null) { amount = stated; method = `as its source states: ${source}` }
    else {
      const r = paidRate(ws, code)
      if (!r) throw new WorkspaceError(`the bills for ${ws.site.year ?? 'the year'} give no paid rate for ${RESOURCES[code].words}: give the $ it saves a year`)
      amount = quantity.times(r.rate).toDecimalPlaces(2).toFixed(2)
      method = `priced at ${r.said}`
    }
    return { code, quantity: quantity.toDecimalPlaces(4).toNumber(), unit: RESOURCES[code].unit, amount, method: method.slice(0, 255) }
  })
  const id = await addInitiative(conn as any, orgId, userId, { initiative_name: name.slice(0, 200), kind: 'improvement', source: source.slice(0, 255) })
  await addBudget(conn as any, orgId, userId, id, { capital: cost, other: '0', source: source.slice(0, 255) } as any)
  for (const r of rows) await addSaving(conn as any, orgId, userId, id, { kind: 'planned', resource: r.code, quantity: r.quantity, unit: r.unit, amount_per_year: r.amount, period_from: inService, method: r.method } as any)
  return id
}

/** A cut's in-service date: every planned saving of it starts that day (null: not given). */
export async function setInService(conn: Conn, orgId: number, initiativeId: number, date: string | null) {
  if (date && !ISO.test(date)) throw new WorkspaceError('the in-service date is a date (YYYY-MM-DD)')
  const [r] = await conn.query(`UPDATE initiative_savings SET period_from = ? WHERE org_id = ? AND initiative_id = ? AND kind = 'planned'`, [date, orgId, initiativeId])
  if (!(r as any).affectedRows && !(r as any).rowCount) throw new WorkspaceError('that cut has no planned savings to date')
}
