// What a vendor's last bill says about the next one (V2 Phase 11.6). The
// account and cost centre a person chose on the vendor's most recent bill
// are offered for a held draft's lines that have none: a line with the same
// description takes that line's, any other line the account that carried
// most of that bill. A utility bill's meter is offered the same way. Nothing
// is posted by this; a person still approves the draft.

import type { Conn } from '@/lib/ledger/books'
import { money } from '@/lib/exact-money'

export interface RememberedLine {
  description: string | null
  amount: string
  account_id: number
  cost_center_id: number | null
}

export interface VendorMemory {
  bill_id: number
  bill_number: string
  meter_id: number | null
  lines: RememberedLine[]
}

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

/** The vendor's most recent bill that is not void, with its lines; null when the vendor has none. */
export async function vendorMemory(conn: Conn, orgId: number, vendorId: number, opts: { utility?: boolean } = {}): Promise<VendorMemory | null> {
  const [bill] = await rowsOf(
    conn,
    `SELECT bill_id, bill_number, meter_id FROM bills
      WHERE org_id = ? AND vendor_id = ? AND NOT is_void AND (?::boolean IS NULL OR (meter_id IS NOT NULL) = ?::boolean)
      ORDER BY bill_date DESC, bill_id DESC LIMIT 1`,
    [orgId, vendorId, opts.utility ?? null, opts.utility ?? null],
  )
  if (!bill) return null
  const lines = await rowsOf(
    conn,
    `SELECT description, amount::text AS amount, account_id, cost_center_id FROM bill_lines WHERE org_id = ? AND bill_id = ? ORDER BY line_no`,
    [orgId, bill.bill_id],
  )
  return {
    bill_id: Number(bill.bill_id),
    bill_number: String(bill.bill_number),
    meter_id: bill.meter_id === null ? null : Number(bill.meter_id),
    lines: lines.map((l) => ({
      description: l.description ?? null,
      amount: String(l.amount),
      account_id: Number(l.account_id),
      cost_center_id: l.cost_center_id === null ? null : Number(l.cost_center_id),
    })),
  }
}

const key = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

/** The account and cost centre that carried the most of the remembered bill. */
function mainLine(memory: VendorMemory): RememberedLine | null {
  let best: RememberedLine | null = null
  let bestAbs = money(-1)!
  for (const l of memory.lines) {
    const abs = (money(l.amount) ?? money(0)!).abs()
    if (abs.greaterThan(bestAbs)) {
      best = l
      bestAbs = abs
    }
  }
  return best
}

/**
 * Lines with no account take one from the vendor's last bill. A line that
 * already has an account keeps it. Each filled line names the bill it came
 * from, so the screen can say so.
 */
export function suggestLines<L extends { description?: string | null; account_id?: number | null; cost_center_id?: number | null; suggested_from?: number | null }>(
  lines: L[],
  memory: VendorMemory | null,
): L[] {
  if (!memory || !memory.lines.length) return lines
  const main = mainLine(memory)
  return lines.map((line) => {
    if (line.account_id != null) return line
    const same = memory.lines.find((m) => key(m.description) !== '' && key(m.description) === key(line.description))
    const from = same ?? main
    if (!from) return line
    return { ...line, account_id: from.account_id, cost_center_id: line.cost_center_id ?? from.cost_center_id, suggested_from: memory.bill_id }
  })
}
