/**
 * R5a (doc 14): activity-based costing from the plant's own spend files, read only (D-8; migrate-287).
 *
 * A person says where each spend line goes: a place's pool, the site's rest, in the bills (utilities, already on Site),
 * in the parts (materials, carried by the recipes), outside the plant's cost (sales, balance-sheet accounts, selling),
 * or split in another file (wages a payroll file splits by department). Rules propose; nothing is placed until a person
 * says so. A file's placed lines and the lines not placed yet add up to the file, to the cent.
 *
 * A place's capacity rate is its pool over its practical capacity (center_capacity, hours a year), the working shown.
 * It is kept as the place's hourly rate (place_drivers, label POOL_RATE), so every product, the map, PACT and the
 * forecast take it as any rate; a typed hourly rate ends it, and it ends typed ones (lib/plant/edit.ts setDriver).
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import type { Workspace, WsFile } from '@/lib/workspace/types'
import { fileState } from '@/lib/workspace/files'
import { notOffered, signedAmounts, typedNotCost, wholeLedger } from '@/lib/workspace/account-kind'
import { POOL_RATE, PlaceError, setDriver } from './edit'
import { isMachineRepairs, locationPlace, machinesOf, repairsSplit } from './machines'
import { listTag, type ListRow } from './asset-rows'

type Conn = PoolConnection
const D = (x: Decimal.Value) => new Decimal(x)
async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}

export const SPEND_KINDS = ['spend_by_account', 'payroll_summary', 'asset_list'] as const
export const PLACEMENTS = ['place', 'rest', 'bills', 'parts', 'outside', 'file'] as const
export type Placement = (typeof PLACEMENTS)[number]
export const PLACEMENT_WORDS: Record<Placement, string> = {
  place: "a place's pool", rest: "the site's rest", bills: 'in the bills (on Site)', parts: 'in the parts (the recipes)',
  outside: "outside the plant's cost", file: 'split in another file',
}
/** Kaplan and Anderson (2004, "Time-Driven Activity-Based Costing", HBR): practical capacity is about 80% of the time paid. */
export const PRACTICAL_SHARE = '0.8'
export const PRACTICAL_SOURCE = 'Kaplan and Anderson, Time-Driven Activity-Based Costing, Harvard Business Review, November 2004: practical capacity about 80% of the time paid'

export interface PoolRow { id: number; amount: string; placed: Placement; placeId: string | null; place: string | null; note: string | null; at: string }
/**
 * Where a line most likely goes. `parts`: the line split between places (the accounts' machinery repairs by the machines'
 * maintenance plans), adding up to the line; `placed` and `placeId` then name the largest part.
 */
export interface Proposal { placed: Placement; placeId: string | null; reason: string; parts?: Array<{ amount: string; placed: Placement; placeId: string | null }> }
export interface SpendLine {
  /** The line as the file gives it: the account (number) or department or asset, and its name. */
  ref: string
  name: string
  type: string | null
  amount: string
  hours: string | null
  periodStart: string | null
  periodEnd: string | null
  rows: PoolRow[]
  proposal: Proposal
  /** T9: the file's own type says it is not a cost (income, or what the company has or owes): it can only go outside. */
  notCost?: boolean
}
export interface SpendFile {
  fileId: string
  documentId: number
  name: string
  kind: string
  simulated: boolean
  total: string
  placed: string
  notPlaced: string
  lines: SpendLine[]
  /** T9: a whole ledger adds up to zero, so how many of its accounts are placed says more than their dollars. */
  whole?: boolean
}
export interface PlaceForPool { id: string; name: string; kind: string; machine: boolean }

const lineRef = (f: Record<string, string | number>) => String(f.account ?? f.department ?? f.description ?? '').trim()
const lineName = (f: Record<string, string | number>) => String(f.name ?? f.department ?? f.description ?? '').trim()
const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `

/**
 * Where a line most likely goes, from its own words, as a proposal a person confirms (never placed by itself). Wages
 * a payroll file splits go to that file; a payroll department named like a place goes to it; machinery's depreciation
 * and repairs go to the one place that runs machines (draws energy by the hour), when there is exactly one.
 * T9: an account that is income or a balance, by its type, a plain name or its side in a whole ledger (`file`), is
 * proposed outside the plant's cost, before anything else its name says ("Accumulated depreciation").
 */
export function propose(kind: string, f: Record<string, string | number>, places: PlaceForPool[], payrollFile: string | null, assetFile: string | null = null, file: { whole: boolean; signed: boolean } = { whole: false, signed: false }): Proposal {
  const name = lineName(f), type = String(f.type ?? ''), w = words(`${name} ${type}`)
  const named = places.find((p) => p.kind !== 'site' && p.name.trim().toLowerCase() === name.toLowerCase())
  const machines = places.filter((p) => p.machine)
  // Plan item 2: an asset list's Location says where the machine sits.
  if (kind === 'asset_list') {
    const loc = f.place == null ? null : String(f.place).trim() || null
    const at = locationPlace(loc, places)
    if (at?.placed === 'place') return { placed: 'place', placeId: at.placeId, reason: `the asset list's Location puts it at ${places.find((p) => p.id === at.placeId)!.name}` }
    if (at?.placed === 'rest') return { placed: 'rest', placeId: null, reason: `the asset list's Location is ${loc}, the site as a whole: the site's rest` }
  }
  if (kind === 'payroll_summary') {
    if (named) return { placed: 'place', placeId: named.id, reason: `the department is named as the place ${named.name}` }
    return { placed: 'rest', placeId: null, reason: 'a department no place on the map is named for: shared as the site\'s rest' }
  }
  const not = kind === 'spend_by_account' ? notOffered({ name, type: f.type, amount: f.amount ?? 0 }, file) : null
  if (not) return { placed: 'outside', placeId: null, reason: not }
  if (/ (income|revenue|sales|receivable|payable|bank|cash|suspense|equity|retained|loan|tax received|tax paid|vat|gst) /.test(w)) {
    return { placed: 'outside', placeId: null, reason: 'income or a balance-sheet account: not a cost of making' }
  }
  if (/ (electricity|electric|natural gas|gas|fuel|propane|water|sewer|utilities|power) /.test(w)) return { placed: 'bills', placeId: null, reason: 'a utility: its bills are on Site, so it is counted there' }
  if (/ (materials?|parts|containers|supplies|resale|raw|purchases|contract work|cost of goods) /.test(w)) return { placed: 'parts', placeId: null, reason: 'bought for the products: carried by the recipes\' parts' }
  if (payrollFile && / (wages|salaries|salary|payroll|benefits|fringe) /.test(w)) return { placed: 'file', placeId: null, reason: `split by department in ${payrollFile}` }
  if (assetFile && / (depreciation|amortization) /.test(w)) return { placed: 'file', placeId: null, reason: `split by asset in ${assetFile}` }
  if (/ (advertising|marketing|selling|commissions|freight out|interest|bad debt|donations|entertainment) /.test(w)) return { placed: 'outside', placeId: null, reason: 'selling or financing: not a cost of making (ISO 14044 and absorption costing leave it out)' }
  if (/ (depreciation|machinery|tooling|equipment repair|repairs machinery) /.test(w) && machines.length === 1) {
    return { placed: 'place', placeId: machines[0].id, reason: `machinery: ${machines[0].name} is the one place that runs machines` }
  }
  if (named) return { placed: 'place', placeId: named.id, reason: `named as the place ${named.name}` }
  return { placed: 'rest', placeId: null, reason: "the plant's overhead: shared as the site's rest" }
}

/**
 * Plan item 2: the accounts' machinery repairs, split between the places the machines sit at by their maintenance plans
 * (the year's actual, never the plan, is what is split). Null when no machine has a planned cost a year.
 */
function repairsProposal(amount: Decimal, machines: ReturnType<typeof machinesOf>, places: PlaceForPool[], assetFile: string | null): Proposal | null {
  const split = repairsSplit(amount, machines)
  if (!split || !assetFile) return null
  const big = split.reduce((a, p) => (D(p.amount).gt(a.amount) ? p : a), split[0])
  const name = (p: { placed: Placement; placeId: string | null }) => (p.placed === 'place' ? places.find((x) => x.id === p.placeId)?.name ?? 'a place' : "the site's rest")
  const said = split.map((p) => `${name(p)} $${D(p.amount).toFixed(2)} (plans $${D(p.plan).toFixed(2)} a year)`).join(', ')
  return {
    placed: big.placed, placeId: big.placeId,
    reason: `split by the machines' maintenance plans in ${assetFile}: ${said}`,
    parts: split.map(({ amount: a, placed, placeId }) => ({ amount: a, placed, placeId })),
  }
}

/** Every pool row now in force, with its file and line. */
export async function poolRows(conn: Conn, orgId: number) {
  return (await q(
    conn,
    `SELECT l.pool_line_id, l.document_id, l.line_ref, l.line_name, l.amount::text AS amount, l.placed, l.cost_center_id, c.center_name, l.note, l.source_kind,
            to_char(l.added_at, 'YYYY-MM-DD') AS at
       FROM pool_lines l LEFT JOIN cost_centers c ON c.cost_center_id = l.cost_center_id AND c.org_id = l.org_id
      WHERE l.org_id = ? AND l.ended_at IS NULL ORDER BY l.pool_line_id`,
    [orgId],
  )).map((r) => ({
    id: Number(r.pool_line_id), documentId: Number(r.document_id), ref: String(r.line_ref), name: String(r.line_name), amount: String(r.amount),
    placed: r.placed as Placement, placeId: r.cost_center_id == null ? null : String(r.cost_center_id), place: r.center_name ?? null, note: r.note ?? null,
    simulated: r.source_kind === 'simulated', at: String(r.at),
  }))
}

/**
 * The spend files read into the workspace (their lines loaded), each line with what is placed and what is proposed. With
 * `stored` (the asset lists' rows of `assets`), a machine's line is proposed at the place its row says.
 */
export function spendFiles(ws: Workspace, rows: Awaited<ReturnType<typeof poolRows>>, places: PlaceForPool[], stored?: Map<string, ListRow>): SpendFile[] {
  const files = ws.files.filter((f) => (SPEND_KINDS as readonly string[]).includes(String(f.result.kind.value)) && fileState(f) === 'stated')
  const payroll = files.find((f) => f.result.kind.value === 'payroll_summary')?.name ?? null
  const assets = files.find((f) => f.result.kind.value === 'asset_list')?.name ?? null
  // Plan item 2: the machines on the asset lists, where they sit (placed, or as their Location names), and their plans.
  const assetFiles = files.filter((f) => f.result.kind.value === 'asset_list').map((f) => ({ documentId: Number(f.id.replace(/^d/, '')), name: f.name, simulated: f.result.read.values.simulated === 'yes', lines: f.result.read.lines as Array<{ ref: string; fields: Record<string, any> }> }))
  const machines = assetFiles.length ? machinesOf(assetFiles, rows, places, null, stored) : []
  // Plan item 2: a machine's line goes where its row of `assets` says it sits.
  const rowProposal = (documentId: number, ref: string): Proposal | null => {
    const r = stored?.get(listTag(documentId, ref) ?? '')
    if (!r) return null
    const at = r.placeId ? places.find((p) => p.id === r.placeId)?.name : null
    return r.placeId ? { placed: 'place', placeId: r.placeId, reason: `its row in the asset register puts it at ${at ?? 'its place'}` }
      : { placed: 'rest', placeId: null, reason: "its row in the asset register puts it at the site as a whole: the site's rest" }
  }
  return files.map((f) => {
    const documentId = Number(f.id.replace(/^d/, ''))
    const kind = String(f.result.kind.value)
    const mine = rows.filter((r) => r.documentId === documentId)
    const accounts = kind === 'spend_by_account' ? f.result.read.lines.map((l) => ({ name: lineName(l.fields), type: l.fields.type, amount: l.fields.amount ?? 0 })) : []
    const file = { whole: wholeLedger(accounts, !!f.result.read.ledger), signed: signedAmounts(accounts) }
    const lines: SpendLine[] = f.result.read.lines.map((l) => {
      const fl = l.fields
      const ref = lineRef(fl)
      const notCost = kind === 'spend_by_account' && typedNotCost(fl.type)
      return {
        ref, name: lineName(fl), type: fl.type == null ? null : String(fl.type), amount: D(fl.amount ?? 0).toFixed(2),
        hours: fl.hours == null ? null : String(fl.hours), periodStart: fl.period_start == null ? null : String(fl.period_start), periodEnd: fl.period_end == null ? null : String(fl.period_end),
        rows: mine.filter((r) => r.ref === ref).map(({ id, amount, placed, placeId, place, note, at }) => ({ id, amount, placed, placeId, place, note, at })),
        ...(notCost ? { notCost } : {}),
        proposal: (kind === 'spend_by_account' && !notCost && isMachineRepairs(lineName(fl)) && repairsProposal(D(fl.amount ?? 0), machines, places, assets))
          || (kind === 'asset_list' && rowProposal(documentId, l.ref))
          || propose(kind, fl, places, kind === 'payroll_summary' ? null : payroll, kind === 'spend_by_account' ? assets : null, file),
      }
    })
    const total = lines.reduce((a, l) => a.plus(l.amount), D(0))
    const placed = lines.reduce((a, l) => a.plus(l.rows.reduce((b, r) => b.plus(r.amount), D(0))), D(0))
    return {
      fileId: f.id, documentId, name: f.name, kind, simulated: f.result.read.values.simulated === 'yes',
      total: total.toFixed(2), placed: placed.toFixed(2), notPlaced: total.minus(placed).toFixed(2), lines, ...(file.whole ? { whole: true } : {}),
    }
  })
}

export interface PlaceInput { amount: unknown; placed: unknown; placeId?: unknown; note?: unknown }

/**
 * Place one spend line: its current rows end and these are added (the history). The parts add up to the line, to the
 * cent: a line is placed whole, split between places if need be. Returns the places whose pools changed.
 */
export async function placeLine(conn: Conn, orgId: number, userId: number, file: SpendFile, ref: string, parts: PlaceInput[]): Promise<number[]> {
  const line = file.lines.find((l) => l.ref === ref)
  if (!line) throw new PlaceError(`${file.name} has no line ${ref}`)
  if (!parts.length) throw new PlaceError('Say where the line goes')
  const clean = parts.map((p) => {
    const placed = String(p.placed ?? '').trim() as Placement
    if (!(PLACEMENTS as readonly string[]).includes(placed)) throw new PlaceError(`A line goes to ${PLACEMENTS.map((x) => PLACEMENT_WORDS[x]).join(', ')}`)
    let amount: Decimal
    try { amount = D(String(p.amount ?? '').replace(/[$,\s]/g, '')) } catch { throw new PlaceError('An amount is a number, such as 1250.00') }
    if (!amount.isFinite() || amount.decimalPlaces() > 2) throw new PlaceError('An amount is in dollars and cents')
    const placeId = placed === 'place' ? Number(p.placeId) : null
    if (placed === 'place' && !Number.isInteger(placeId)) throw new PlaceError('Say which place on the map it goes to')
    if (line.notCost && placed !== 'outside') throw new PlaceError(`${file.name} says ${line.name} is ${line.type}: that is not a cost, so it can only go ${PLACEMENT_WORDS.outside}`)
    return { amount, placed, placeId, note: p.note == null ? null : String(p.note).trim().slice(0, 500) || null }
  })
  const sum = clean.reduce((a, p) => a.plus(p.amount), D(0))
  if (!sum.eq(line.amount)) throw new PlaceError(`The parts come to ${sum.toFixed(2)}, and ${line.name} is ${line.amount}: a line is placed whole`)
  for (const p of clean) {
    if (p.placeId == null) continue
    const [c] = await q(conn, `SELECT center_name, place_kind, is_active FROM cost_centers WHERE org_id = ? AND cost_center_id = ?`, [orgId, p.placeId])
    if (!c) throw new PlaceError('That place is not on the map')
    if (!c.is_active) throw new PlaceError(`${c.center_name} is retired: restore it on the map first, or place the line elsewhere`)
    if (c.place_kind === 'site') throw new PlaceError("The site's own overhead is its rest: place it there")
  }
  const before = await q(conn, `SELECT DISTINCT cost_center_id FROM pool_lines WHERE org_id = ? AND document_id = ? AND line_ref = ? AND ended_at IS NULL AND cost_center_id IS NOT NULL`, [orgId, file.documentId, ref])
  await conn.query(`UPDATE pool_lines SET ended_at = now(), ended_by = ? WHERE org_id = ? AND document_id = ? AND line_ref = ? AND ended_at IS NULL`, [userId, orgId, file.documentId, ref])
  for (const p of clean) {
    await conn.query(
      `INSERT INTO pool_lines (org_id, document_id, line_ref, line_name, amount, placed, cost_center_id, note, source_kind, period_start, period_end, added_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, file.documentId, ref.slice(0, 200), line.name.slice(0, 200), p.amount.toFixed(2), p.placed, p.placeId, p.note, file.simulated ? 'simulated' : 'record', line.periodStart, line.periodEnd, userId],
    )
  }
  return [...new Set([...before.map((r) => Number(r.cost_center_id)), ...clean.flatMap((p) => (p.placeId == null ? [] : [p.placeId]))])]
}

/** Every place's practical capacity now in force (hours a year), with where it comes from. */
export async function capacities(conn: Conn, orgId: number): Promise<Map<string, { hours: string; source: string; from: string }>> {
  const rows = await q(
    conn,
    `SELECT cost_center_id, (practical_capacity * 12 / per_months)::text AS hours, source, to_char(valid_from, 'YYYY-MM-DD') AS valid_from FROM center_capacity
      WHERE org_id = ? AND driver = 'hours' AND valid_to IS NULL`,
    [orgId],
  )
  return new Map(rows.map((r) => [String(r.cost_center_id), { hours: D(r.hours).toFixed(), source: String(r.source), from: String(r.valid_from) }]))
}

/**
 * A place's practical capacity, hours a year. The window now in force ends and this one starts today (an edit the same
 * day replaces it), so the capacity a rate was worked from stays in the history.
 */
export async function setCapacity(conn: Conn, orgId: number, placeId: number, hours: unknown, source: unknown): Promise<void> {
  let h: Decimal
  try { h = D(String(hours ?? '').replace(/[,\s]/g, '')) } catch { throw new PlaceError('Practical capacity is a number of hours a year, such as 45700') }
  if (!h.isFinite() || h.lte(0)) throw new PlaceError('Practical capacity is more than zero hours a year')
  const said = String(source ?? '').trim()
  if (!said) throw new PlaceError('Say where the capacity comes from: hours paid less breaks and training, a time study')
  const [c] = await q(conn, `SELECT place_kind FROM cost_centers WHERE org_id = ? AND cost_center_id = ?`, [orgId, placeId])
  if (!c) throw new PlaceError('That place is not on the map')
  const [now] = await q(conn, `SELECT capacity_id, valid_from = current_date AS today FROM center_capacity WHERE org_id = ? AND cost_center_id = ? AND driver = 'hours' AND valid_to IS NULL`, [orgId, placeId])
  if (now?.today) {
    await conn.query(`UPDATE center_capacity SET practical_capacity = ?, per_months = 12, source = ? WHERE org_id = ? AND capacity_id = ?`, [h.toFixed(4), said.slice(0, 255), orgId, now.capacity_id])
    return
  }
  if (now) await conn.query(`UPDATE center_capacity SET valid_to = current_date - 1 WHERE org_id = ? AND capacity_id = ?`, [orgId, now.capacity_id])
  await conn.query(
    `INSERT INTO center_capacity (org_id, cost_center_id, driver, valid_from, practical_capacity, per_months, source) VALUES (?, ?, 'hours', current_date, ?, 12, ?)`,
    [orgId, placeId, h.toFixed(4), said.slice(0, 255)],
  )
}

/** A place's pool now: the lines placed at it. */
export async function poolOf(conn: Conn, orgId: number, placeId: number) {
  const rows = await q(
    conn,
    `SELECT l.amount::text AS amount, l.line_name, l.source_kind, d.file_name FROM pool_lines l JOIN documents d ON d.document_id = l.document_id AND d.org_id = l.org_id
      WHERE l.org_id = ? AND l.cost_center_id = ? AND l.placed = 'place' AND l.ended_at IS NULL ORDER BY l.pool_line_id`,
    [orgId, placeId],
  )
  return { amount: rows.reduce((a, r) => a.plus(r.amount), D(0)), lines: rows.length, files: [...new Set(rows.map((r) => String(r.file_name)))], simulated: rows.some((r) => r.source_kind === 'simulated') }
}

/** Every place's pool now (the lines placed at it), by place id. */
export async function poolsByPlace(conn: Conn, orgId: number): Promise<Map<string, Awaited<ReturnType<typeof poolOf>>>> {
  const rows = await q(
    conn,
    `SELECT l.cost_center_id, l.amount::text AS amount, l.source_kind, d.file_name FROM pool_lines l JOIN documents d ON d.document_id = l.document_id AND d.org_id = l.org_id
      WHERE l.org_id = ? AND l.placed = 'place' AND l.ended_at IS NULL ORDER BY l.pool_line_id`,
    [orgId],
  )
  const out = new Map<string, Awaited<ReturnType<typeof poolOf>>>()
  for (const r of rows) {
    const k = String(r.cost_center_id)
    const was = out.get(k) ?? { amount: D(0), lines: 0, files: [] as string[], simulated: false }
    out.set(k, { amount: was.amount.plus(r.amount), lines: was.lines + 1, files: was.files.includes(String(r.file_name)) ? was.files : [...was.files, String(r.file_name)], simulated: was.simulated || r.source_kind === 'simulated' })
  }
  return out
}

/**
 * Work a place's capacity rate again: its pool over its practical capacity, kept as its hourly rate POOL_RATE (to 8
 * places, as a rate is stored). No pool or no capacity: the rate ends. The working is its source, in words.
 */
export async function refreshPoolRate(conn: Conn, orgId: number, userId: number, placeId: number): Promise<void> {
  const pool = await poolOf(conn, orgId, placeId)
  const cap = (await capacities(conn, orgId)).get(String(placeId))
  const [current] = await q(conn, `SELECT driver_id FROM place_drivers WHERE org_id = ? AND cost_center_id = ? AND basis = 'hour' AND lower(label) = lower(?) AND ended_at IS NULL`, [orgId, placeId, POOL_RATE])
  if (!pool.lines || !cap || pool.amount.lte(0)) {
    if (current) await conn.query(`UPDATE place_drivers SET ended_at = now(), ended_by = ?, note = ? WHERE org_id = ? AND driver_id = ?`, [userId, !pool.lines || pool.amount.lte(0) ? 'its pool is empty' : 'it has no practical capacity', orgId, current.driver_id])
    return
  }
  const rate = pool.amount.div(cap.hours).toDecimalPlaces(8, Decimal.ROUND_HALF_UP)
  const source = `Pool $${pool.amount.toFixed(2)} (${pool.lines} line${pool.lines === 1 ? '' : 's'} of ${pool.files.join(', ')}) over ${D(cap.hours).toFixed()} h practical capacity a year`
  await setDriver(conn, orgId, userId, placeId, { basis: 'hour', label: POOL_RATE, amount: rate.toFixed(), currency: 'USD', source, sourceKind: pool.simulated ? 'simulated' : 'record' }, {}, { fromPool: true })
}

/** A place's capacity as the map shows it: pool, practical hours, rate, hours used by its steps (and setups), and what is unused. */
export interface CapacityFigure {
  pool: string
  lines: number
  files: string[]
  simulated: boolean
  hours: string | null
  hoursSource: string | null
  rate: string | null
  usedHours: string | null
  usedCost: string | null
  unusedHours: string | null
  unusedCost: string | null
  /** The rate now in force is a typed one, not the pool's: the pool is shown, its rate is not used. */
  typed: boolean
}
export function capacityFigure(pool: Awaited<ReturnType<typeof poolOf>>, cap: { hours: string; source: string } | undefined, usedHours: Decimal | null, rate: string | null, typed: boolean): CapacityFigure {
  const hours = cap ? D(cap.hours) : null
  const used = usedHours ?? D(0)
  const usedCost = rate && !typed ? used.times(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP) : null
  return {
    pool: pool.amount.toFixed(2), lines: pool.lines, files: pool.files, simulated: pool.simulated,
    hours: hours?.toFixed() ?? null, hoursSource: cap?.source ?? null, rate: typed ? null : rate,
    usedHours: usedHours == null ? null : used.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toFixed(), usedCost: usedCost?.toFixed(2) ?? null,
    unusedHours: hours ? hours.minus(used).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toFixed() : null,
    unusedCost: usedCost ? pool.amount.minus(usedCost).toFixed(2) : null,
    typed,
  }
}

export type { WsFile }
