/**
 * F1 (2026-12-10 walkthrough, fault 1): the plant's year from its own accounts. Home's "Spent" read only the utility
 * bills, so a plant whose profit and loss was read and placed on the Plant map still showed energy as its whole cost,
 * and Site listed sales, labour and materials as missing. Here the spend-by-account file (a profit and loss or a trial
 * balance) is grouped by where a person placed each line on the Plant map's Pools, never guessed from its name:
 *   - the bills: energy (the utility bills already hold it, so the two are checked against each other);
 *   - the payroll file: people (the payroll file splits it by department);
 *   - the parts: materials and bought-in work (the recipes carry it);
 *   - a place or the site's rest: machines, buildings and overhead;
 *   - outside: not a cost of making (selling, advertising);
 *   - not placed yet: counted whole, named apart.
 * Income lines (the file's type says income or revenue) are sales, never a cost. A line counts when it falls in the
 * year or gives no period (the rule the site's rest uses, lib/workspace/shares.ts restSpend). Exact to the cent.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import type { WsFile } from '@/lib/workspace/types'
import { fileState } from '@/lib/workspace/files'

type Conn = PoolConnection
const D = (x: Decimal.Value) => new Decimal(x)
async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}

export type BooksGroup = 'energy' | 'people' | 'materials' | 'overhead' | 'notPlaced'
export const BOOKS_GROUP_WORDS: Record<BooksGroup, string> = {
  energy: 'energy',
  people: 'people',
  materials: 'materials and bought-in work',
  overhead: 'machines, buildings and overhead',
  notPlaced: 'not placed yet',
}
const BY_PLACEMENT: Record<string, BooksGroup | 'outside'> = { bills: 'energy', file: 'people', parts: 'materials', place: 'overhead', rest: 'overhead', outside: 'outside' }

export interface BooksYear {
  /** The file (or files) read, and whether any is simulated (doc 14 D1). */
  files: string[]
  simulated: boolean
  year: number
  /** Income lines: what the plant sold. */
  sales: string | null
  /** Every cost line less those placed outside: what making cost the plant in the year. */
  making: string
  groups: Record<BooksGroup, string>
  /** Cost lines placed outside (selling, advertising), with their names. */
  outside: { amount: string; names: string[] }
  /**
   * The lines that make up each group, by name, for the trace. The Site ledger reads where each went: the line's
   * account (ref), the placement a person chose on Pools (none for sales and the part not placed) and its place.
   */
  lines: Array<{ name: string; amount: string; group: BooksGroup | 'outside' | 'sales'; ref?: string; placed?: string | null; placeId?: string | null; place?: string | null }>
}

export const income = (type: unknown, name: string) => (type != null && String(type).trim() !== '' ? /\b(income|revenue)\b/i.test(String(type)) : /\b(sales|revenue|turnover)\b/i.test(name))
const lineRef = (f: Record<string, unknown>) => String(f.account ?? f.department ?? f.description ?? '').trim()
const lineName = (f: Record<string, unknown>) => String(f.name ?? f.department ?? f.description ?? '').trim()

/** Whether a line's period touches the year (a line with no period counts). */
export function inYear(start: unknown, end: unknown, year: number): boolean {
  if (start == null || String(start) === '') return true
  const s = String(start).slice(0, 10), e = String(end ?? start).slice(0, 10)
  return s <= `${year}-12-31` && e >= `${year}-01-01`
}

export interface BooksLine { ref: string; name: string; type: unknown; amount: string; periodStart: unknown; periodEnd: unknown }
export interface BooksPlaced { documentId: number; ref: string; amount: string; placed: string; periodStart: string | null; periodEnd: string | null; placeId?: string | null; place?: string | null }

/** The year from the files' lines and what is placed of them (pure: the loader below reads both). */
export function booksYear(files: Array<{ documentId: number; name: string; simulated: boolean; lines: BooksLine[] }>, placed: BooksPlaced[], year: number): BooksYear | null {
  if (!files.length) return null
  const groups: Record<BooksGroup, Decimal> = { energy: D(0), people: D(0), materials: D(0), overhead: D(0), notPlaced: D(0) }
  let sales: Decimal | null = null
  const outside = { amount: D(0), names: [] as string[] }
  const lines: BooksYear['lines'] = []
  for (const f of files) {
    for (const l of f.lines) {
      if (!inYear(l.periodStart, l.periodEnd, year)) continue
      const amount = D(l.amount || 0)
      if (amount.isZero()) continue
      if (income(l.type, l.name)) { sales = (sales ?? D(0)).plus(amount); lines.push({ name: l.name, amount: amount.toFixed(2), group: 'sales', ref: l.ref, placed: null, placeId: null, place: null }); continue }
      const rows = placed.filter((p) => p.documentId === f.documentId && p.ref === l.ref && inYear(p.periodStart, p.periodEnd, year))
      let left = amount
      for (const r of rows) {
        const g = BY_PLACEMENT[r.placed] ?? 'notPlaced'
        const a = D(r.amount)
        left = left.minus(a)
        if (g === 'outside') { outside.amount = outside.amount.plus(a); if (!outside.names.includes(l.name)) outside.names.push(l.name) }
        else groups[g] = groups[g].plus(a)
        lines.push({ name: l.name, amount: a.toFixed(2), group: g, ref: l.ref, placed: r.placed, placeId: r.placeId ?? null, place: r.place ?? null })
      }
      if (!left.isZero()) { groups.notPlaced = groups.notPlaced.plus(left); lines.push({ name: l.name, amount: left.toFixed(2), group: 'notPlaced', ref: l.ref, placed: null, placeId: null, place: null }) }
    }
  }
  const making = Object.values(groups).reduce((a, x) => a.plus(x), D(0))
  return {
    files: files.map((f) => f.name), simulated: files.some((f) => f.simulated), year,
    sales: sales == null ? null : sales.toFixed(2),
    making: making.toFixed(2),
    groups: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.toFixed(2)])) as Record<BooksGroup, string>,
    outside: { amount: outside.amount.toFixed(2), names: outside.names },
    lines,
  }
}

/** A spend file as read (its lines), for the year's accounts and the Site ledger. */
export interface SpendRead { documentId: number; name: string; kind: string; simulated: boolean; lines: BooksLine[] }

/**
 * The stated spend files of the given kinds with their read lines (from each file's reading, whatever the request
 * loads). None when no such file has a reading; a file with none has no lines.
 */
export async function readSpendFiles(conn: Conn, orgId: number, files: WsFile[], draftOf: (id: string) => number | undefined, kinds: string[]): Promise<SpendRead[]> {
  const spend = files.filter((f) => kinds.includes(String(f.result.kind.value)) && fileState(f) === 'stated')
  const drafts = spend.map((f) => draftOf(f.id)).filter((x): x is number => x != null)
  if (!drafts.length) return []
  const read = new Map<number, any[]>()
  for (const r of await q(conn, `SELECT draft_id, COALESCE(reading #> '{result,read,lines}', '[]'::jsonb) AS lines FROM document_drafts WHERE org_id = ? AND draft_id IN (${drafts.map(() => '?').join(', ')})`, [orgId, ...drafts])) {
    read.set(Number(r.draft_id), typeof r.lines === 'string' ? JSON.parse(r.lines) : r.lines ?? [])
  }
  return spend.map((f) => ({
    documentId: Number(f.id.replace(/^d/, '')), name: f.name, kind: String(f.result.kind.value), simulated: f.result.read.values?.simulated === 'yes',
    lines: (read.get(draftOf(f.id) ?? -1) ?? []).map((l: any) => {
      const fl = l.fields ?? {}
      return { ref: lineRef(fl), name: lineName(fl), type: fl.type, amount: String(fl.amount ?? 0), periodStart: fl.period_start, periodEnd: fl.period_end }
    }),
  }))
}

/** Every spend line a person has placed, now in force, with the place's name. */
export async function placedLines(conn: Conn, orgId: number): Promise<BooksPlaced[]> {
  return (await q(
    conn,
    `SELECT l.document_id, l.line_ref, l.amount::text AS amount, l.placed, l.cost_center_id, c.center_name, to_char(l.period_start, 'YYYY-MM-DD') AS ps, to_char(l.period_end, 'YYYY-MM-DD') AS pe
       FROM pool_lines l LEFT JOIN cost_centers c ON c.cost_center_id = l.cost_center_id AND c.org_id = l.org_id
      WHERE l.org_id = ? AND l.ended_at IS NULL ORDER BY l.pool_line_id`,
    [orgId],
  )).map((r) => ({ documentId: Number(r.document_id), ref: String(r.line_ref), amount: String(r.amount), placed: String(r.placed), periodStart: r.ps ?? null, periodEnd: r.pe ?? null, placeId: r.cost_center_id == null ? null : String(r.cost_center_id), place: r.center_name ?? null }))
}

/**
 * The year's accounts for a company: its stated spend-by-account files (their lines read here, whatever the request
 * loads) and what a person placed of them. Null without such a file or a year.
 */
export async function loadBooksYear(conn: Conn, orgId: number, files: WsFile[], draftOf: (id: string) => number | undefined, year: number | null): Promise<BooksYear | null> {
  if (year == null) return null
  const spend = await readSpendFiles(conn, orgId, files, draftOf, ['spend_by_account'])
  if (!spend.length) return null
  return booksYear(spend, await placedLines(conn, orgId), year)
}
