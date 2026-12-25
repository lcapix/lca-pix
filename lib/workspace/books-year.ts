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
 *
 * T9: a whole ledger (a journal, a trial balance) also holds what the company has and owes, and adds up to zero, so what
 * is left of it beside the sales is the sales again. There an account counts as a cost only when the file's own type says
 * it is one or a person placed it; one whose type says it is held or owed never does, and one nothing is known of waits,
 * counted by how many and never by how much (lib/workspace/account-kind.ts).
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import type { WsFile } from '@/lib/workspace/types'
import { fileState } from '@/lib/workspace/files'
import { accountKind, signedAmounts, wholeLedger } from './account-kind'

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
  /** Every cost line less those placed outside: what making cost the plant in the year. Null: no line is known to be a cost. */
  making: string | null
  groups: Record<BooksGroup, string>
  /** Cost lines placed outside (selling, advertising), with their names. */
  outside: { amount: string; names: string[] }
  /**
   * The lines that make up each group, by name, for the trace. The Site ledger reads where each went: the line's
   * account (ref), the placement a person chose on Pools (none for sales and the part not placed) and its place.
   */
  lines: Array<{ name: string; amount: string; group: BooksGroup | BooksAside; ref?: string; placed?: string | null; placeId?: string | null; place?: string | null }>
  /** A whole ledger is among the files, not only a profit and loss. */
  ledger?: boolean
  /** Accounts of a whole ledger that nothing says are costs or not: they wait to be placed, and count as nothing. */
  waiting?: { accounts: number; files: string[] }
  /** Accounts the file's type says are not costs, placed as one on Pools before that was refused: what the pools hold of them. */
  misplaced?: Array<{ ref: string; name: string; amount: string; placed: string; placeId: string | null }>
}
/** Lines that are no cost of making: placed outside, sales, what the company has or owes, and what waits (not known). */
export type BooksAside = 'outside' | 'sales' | 'held' | 'waiting'
export const inMaking = (group: string) => !['outside', 'sales', 'held', 'waiting'].includes(group)

const andWords = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
/**
 * What the year's accounts leave open: accounts that wait to be placed, or no known cost at all. Null when neither.
 * headline: given only when no cost is known, so no screen shows a figure for it.
 */
export function costOpen(b: BooksYear | null | undefined): { headline: string | null; what: string; said: string; accounts: number; where: 'map' | 'records' } | null {
  if (!b) return null
  const n = b.waiting?.accounts ?? 0
  if (!n && b.making != null) return null
  const headline = b.making == null ? `What it cost to make things in ${b.year} is not known yet` : null
  if (!n) return { headline, what: 'What making cost', accounts: 0, where: 'records', said: `No account in ${andWords(b.files)} is a cost of making in ${b.year}. Drop the year's profit and loss on Records.` }
  const from = b.waiting!.files
  return {
    headline, what: `${n.toLocaleString('en-US')} account${n === 1 ? '' : 's'} to place`, accounts: n, where: 'map',
    said: `${andWords(from)} ${from.length === 1 ? 'does' : 'do'} not say which accounts are costs, so ${n.toLocaleString('en-US')} ${n === 1 ? 'account waits and is' : 'accounts wait and are'} not counted. Say where ${n === 1 ? 'it goes' : 'each goes'} on the Plant map, under Pools.`,
  }
}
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
export function booksYear(files: Array<{ documentId: number; name: string; simulated: boolean; lines: BooksLine[]; ledger?: boolean }>, placed: BooksPlaced[], year: number): BooksYear | null {
  if (!files.length) return null
  const groups: Record<BooksGroup, Decimal> = { energy: D(0), people: D(0), materials: D(0), overhead: D(0), notPlaced: D(0) }
  let sales: Decimal | null = null
  const outside = { amount: D(0), names: [] as string[] }
  const lines: BooksYear['lines'] = []
  const waiting = { accounts: 0, files: [] as string[] }
  const misplaced: NonNullable<BooksYear['misplaced']> = []
  let ledger = false
  for (const f of files) {
    const file = { whole: wholeLedger(f.lines, !!f.ledger), signed: signedAmounts(f.lines) }
    ledger ||= file.whole
    for (const l of f.lines) {
      if (!inYear(l.periodStart, l.periodEnd, year)) continue
      const amount = D(l.amount || 0)
      if (amount.isZero()) continue
      const kind = accountKind(l, file)
      const aside = (group: BooksAside, a = amount) => lines.push({ name: l.name, amount: a.toFixed(2), group, ref: l.ref, placed: null, placeId: null, place: null })
      if (kind === 'income') { sales = (sales ?? D(0)).plus(amount); aside('sales'); continue }
      const rows = placed.filter((p) => p.documentId === f.documentId && p.ref === l.ref && inYear(p.periodStart, p.periodEnd, year))
      if (kind === 'balance') {
        aside('held')
        for (const r of rows) if (r.placed === 'rest' || r.placed === 'place') misplaced.push({ ref: l.ref, name: l.name, amount: D(r.amount).toFixed(2), placed: r.placed, placeId: r.placeId ?? null })
        continue
      }
      let left = amount
      for (const r of rows) {
        const g = BY_PLACEMENT[r.placed] ?? 'notPlaced'
        const a = D(r.amount)
        left = left.minus(a)
        if (g === 'outside') { outside.amount = outside.amount.plus(a); if (!outside.names.includes(l.name)) outside.names.push(l.name) }
        else groups[g] = groups[g].plus(a)
        lines.push({ name: l.name, amount: a.toFixed(2), group: g, ref: l.ref, placed: r.placed, placeId: r.placeId ?? null, place: r.place ?? null })
      }
      if (left.isZero()) continue
      if (kind == null) { aside('waiting', left); waiting.accounts++; if (!waiting.files.includes(f.name)) waiting.files.push(f.name) }
      else { groups.notPlaced = groups.notPlaced.plus(left); lines.push({ name: l.name, amount: left.toFixed(2), group: 'notPlaced', ref: l.ref, placed: null, placeId: null, place: null }) }
    }
  }
  const making = lines.some((l) => inMaking(l.group)) ? Object.values(groups).reduce((a, x) => a.plus(x), D(0)) : null
  return {
    files: files.map((f) => f.name), simulated: files.some((f) => f.simulated), year,
    sales: sales == null ? null : sales.toFixed(2),
    making: making?.toFixed(2) ?? null,
    groups: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.toFixed(2)])) as Record<BooksGroup, string>,
    outside: { amount: outside.amount.toFixed(2), names: outside.names },
    lines, ...(ledger ? { ledger } : {}), ...(waiting.accounts ? { waiting } : {}), ...(misplaced.length ? { misplaced } : {}),
  }
}

/** A spend file as read (its lines), for the year's accounts and the Site ledger. */
export interface SpendRead { documentId: number; name: string; kind: string; simulated: boolean; lines: BooksLine[]; ledger?: boolean }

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
    documentId: Number(f.id.replace(/^d/, '')), name: f.name, kind: String(f.result.kind.value), simulated: f.result.read.values?.simulated === 'yes', ledger: !!f.result.read.ledger,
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
