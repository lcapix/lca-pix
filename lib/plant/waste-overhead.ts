/**
 * R6.14 item 3 (Shreya, 2026-12-10: "Steps carry waste carbon only"): a waste's step carries its kg and carbon at $0, and
 * its hauler's dollars stay where the books hold them: the P&L line for waste removal (CC0015: 6130 Refuse removal), which
 * Pools places like any other overhead line. This finds that line, so the step and the check can say where the dollars sit.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'

type Conn = PoolConnection

/** A P&L line that holds a hauler's dollars, by its account or name. */
export const WASTE_LINE = /\b(refuse|waste|rubbish|garbage|trash|disposal|hauling)\b/i

export interface WasteOverhead {
  ref: string
  name: string
  amount: string
  /** Where Pools placed it: at a place, the site's rest, outside the products, and so on. */
  placed: string[]
  places: string[]
  /** Its dollars reach the products' cost (placed at a place or in the site's rest). */
  carried: boolean
}

/** The P&L lines in force whose account or name is waste removal, for the year when given. */
export async function wasteOverhead(conn: Conn, orgId: number, year?: number | null): Promise<WasteOverhead[]> {
  const [rows] = await conn.query(
    `SELECT l.line_ref, l.line_name, l.amount::text AS amount, l.placed, c.center_name
       FROM pool_lines l LEFT JOIN cost_centers c ON c.cost_center_id = l.cost_center_id AND c.org_id = l.org_id
      WHERE l.org_id = ? AND l.ended_at IS NULL
        AND (?::int IS NULL OR ((l.period_start IS NULL OR l.period_start <= make_date(?::int, 12, 31)) AND (l.period_end IS NULL OR l.period_end >= make_date(?::int, 1, 1))))
      ORDER BY l.pool_line_id`,
    [orgId, year ?? null, year ?? null, year ?? null],
  )
  const out = new Map<string, WasteOverhead>()
  for (const r of rows as any[]) {
    const ref = String(r.line_ref).trim(), name = String(r.line_name).trim()
    if (!WASTE_LINE.test(`${ref} ${name}`)) continue
    const k = `${ref}|${name}`.toLowerCase()
    const o = out.get(k) ?? out.set(k, { ref, name, amount: '0.00', placed: [], places: [], carried: false }).get(k)!
    o.amount = new Decimal(o.amount).plus(r.amount).toFixed(2)
    if (!o.placed.includes(r.placed)) o.placed.push(r.placed)
    if (r.center_name && !o.places.includes(r.center_name)) o.places.push(r.center_name)
    if (r.placed === 'place' || r.placed === 'rest') o.carried = true
  }
  return [...out.values()]
}

const usd = (x: string) => `$${Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const lineSaid = (o: WasteOverhead) => `${o.ref === o.name || o.name.startsWith(o.ref) ? o.name : `${o.ref} ${o.name}`} (${usd(o.amount)})`

/** Where the hauler's dollars sit, in words: the step's cost line and the check say it. */
export function wasteCostSaid(lines: WasteOverhead[]): string {
  const carried = lines.filter((o) => o.carried)
  if (carried.length) return `the hauler's dollars sit in the site's overhead, P&L ${carried.map(lineSaid).join(' and ')}, which Pools spreads over the products`
  if (lines.length) return `the hauler's dollars sit in P&L ${lines.map(lineSaid).join(' and ')}, which Pools keeps out of the products' cost`
  return "a step carries a waste's carbon only, and no P&L line in the books holds the hauler's dollars"
}
