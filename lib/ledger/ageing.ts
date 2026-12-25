// Who owes the company, and what it owes, by age (T9): each open invoice and
// bill as it stood at the end of a day, placed by how long past its due date
// it was (its own date when it gives no due date). What was paid, credited or
// voided after that day is still open on it, so a past month end reads as it
// did then. The total is set beside the ledger's receivable or payable
// account on the same day; a posting on that account with no invoice or bill
// behind it is named as the difference, never spread over the ages.

import { money, toDb, type Money } from '@/lib/exact-money'
import type { Conn } from './books'
import { ensureControlAccounts } from './payables'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const zero = () => money(0)!
const text = (m: Money) => toDb(m, 2)!

export const AGES = ['not_due', 'd1_30', 'd31_60', 'd61_90', 'over_90'] as const
export type Age = (typeof AGES)[number]
export type Side = 'receivable' | 'payable'

/** Days late -> its age. Zero or fewer days: not yet due (due that day is not late). */
export function ageOf(daysLate: number): Age {
  if (daysLate <= 0) return 'not_due'
  if (daysLate <= 30) return 'd1_30'
  if (daysLate <= 60) return 'd31_60'
  if (daysLate <= 90) return 'd61_90'
  return 'over_90'
}

export interface AgedItem {
  id: number | null
  kind: 'invoice' | 'credit_note' | 'bill' | 'credit_memo' | 'payment'
  number: string
  date: string
  due_date: string | null
  days_late: number
  age: Age
  /** What was still open on it that day; a credit, or a payment not yet matched, is negative. */
  open: string
}
export interface AgedParty {
  party_id: number
  name: string
  ages: Record<Age, string>
  total: string
  items: AgedItem[]
}
export interface Ageing {
  side: Side
  currency: string
  as_of: string
  parties: AgedParty[]
  ages: Record<Age, string>
  total: string
  /** The ledger's own balance on the receivable or payable account that day. */
  ledger: string
  /** Ledger less the items: postings on the account that no invoice or bill stands behind. */
  difference: string
  /** Items with no due date, aged from their own date. */
  no_due_date: number
}

const SIDES = {
  receivable: { t: 'invoices', id: 'invoice_id', no: 'invoice_number', on: 'invoice_date', party: 'customer', credit: 'credit_note', applies: 'applies_to_invoice_id', account: 'receivable_account_id', pays: 'in' },
  payable: { t: 'bills', id: 'bill_id', no: 'bill_number', on: 'bill_date', party: 'vendor', credit: 'credit_memo', applies: 'applies_to_bill_id', account: 'payable_account_id', pays: 'out' },
} as const

const blank = (): Record<Age, Money> => ({ not_due: zero(), d1_30: zero(), d31_60: zero(), d61_90: zero(), over_90: zero() })
const said = (a: Record<Age, Money>) => Object.fromEntries(AGES.map((k) => [k, text(a[k])])) as Record<Age, string>

/** One side's open items at the end of `asOf`, one answer per currency. */
export async function ageing(conn: Conn, orgId: number, side: Side, asOf: string): Promise<Ageing[]> {
  const s = SIDES[side]
  await ensureControlAccounts(conn, orgId)
  // A document counts from its own date until its void's date. Payments and credits count from theirs.
  const live = (d: string) => `${d}.${s.on} <= $day::date AND ${d}.entry_id IS NOT NULL
        AND (NOT ${d}.is_void OR EXISTS (SELECT 1 FROM journal_entries v WHERE v.entry_id = ${d}.void_entry_id AND v.org_id = ${d}.org_id AND v.posting_date > $day::date))`
  const day = (sql: string) => sql.replaceAll('$day', '?')
  const n = (sql: string) => (sql.match(/\?/g) ?? []).length
  const docSql = day(`SELECT d.${s.id} AS id, d.kind, d.${s.no} AS number, d.${s.on}::text AS date, d.due_date::text AS due_date, trim(d.currency) AS currency,
            d.${s.party}_id AS party_id, p.${s.party}_name AS name, ($day::date - coalesce(d.due_date, d.${s.on}))::int AS days_late,
            (d.total
              - coalesce((SELECT SUM(a.amount) FROM payment_allocations a JOIN payments q ON q.payment_id = a.payment_id AND q.org_id = a.org_id
                           WHERE a.org_id = d.org_id AND a.${s.id} = d.${s.id} AND q.payment_date <= $day::date), 0)
              - coalesce((SELECT SUM(c.total) FROM ${s.t} c WHERE c.org_id = d.org_id AND c.${s.applies} = d.${s.id} AND ${live('c')}), 0))::text AS open
       FROM ${s.t} d JOIN ${s.party}s p ON p.${s.party}_id = d.${s.party}_id AND p.org_id = d.org_id
      WHERE ${live('d')}
        AND NOT (d.${s.applies} IS NOT NULL AND EXISTS (SELECT 1 FROM ${s.t} x WHERE x.org_id = d.org_id AND x.${s.id} = d.${s.applies} AND ${live('x')}))
        AND d.org_id = $org
      ORDER BY p.${s.party}_name, d.${s.on}, d.${s.id}`).replace('$org', '?')
  const docs = await rowsOf(conn, docSql, [...Array(n(docSql) - 1).fill(asOf), orgId])
  const paySql = day(`SELECT q.payment_id AS id, q.reference, q.payment_date::text AS date, trim(q.currency) AS currency, q.direction, q.${s.party}_id AS party_id, p.${s.party}_name AS name,
            (q.amount - coalesce((SELECT SUM(a.amount) FROM payment_allocations a JOIN ${s.t} d ON d.${s.id} = a.${s.id} AND d.org_id = a.org_id
                                   WHERE a.org_id = q.org_id AND a.payment_id = q.payment_id AND ${live('d')}), 0))::text AS open
       FROM payments q JOIN ${s.party}s p ON p.${s.party}_id = q.${s.party}_id AND p.org_id = q.org_id
      WHERE q.payment_date <= $day::date AND q.org_id = $org
      ORDER BY q.payment_date, q.payment_id`).replace('$org', '?')
  const paid = await rowsOf(conn, paySql, [...Array(n(paySql) - 1).fill(asOf), orgId])
  const ledger = await rowsOf(
    conn,
    `SELECT trim(l.currency) AS currency, (SUM(l.debit) - SUM(l.credit))::text AS balance
       FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN org_settings s ON s.org_id = l.org_id AND s.${s.account} = l.account_id
      WHERE l.org_id = ? AND e.posting_date <= ?::date GROUP BY 1`,
    [orgId, asOf],
  )

  const out = new Map<string, { parties: Map<number, { name: string; ages: Record<Age, Money>; items: AgedItem[] }>; noDue: number }>()
  const place = (currency: string, partyId: number, name: string, item: AgedItem) => {
    const c = out.get(currency) ?? { parties: new Map(), noDue: 0 }
    const p = c.parties.get(partyId) ?? { name, ages: blank(), items: [] }
    p.ages[item.age] = p.ages[item.age].plus(money(item.open)!)
    p.items.push(item)
    if (item.kind !== 'payment' && !item.due_date) c.noDue++
    c.parties.set(partyId, p)
    out.set(currency, c)
  }
  for (const d of docs) {
    const open = money(String(d.open))!
    if (open.isZero()) continue
    const credit = String(d.kind) === s.credit
    // A credit is not late: it sits with what is not yet due until it is used.
    const age = credit ? 'not_due' : ageOf(Number(d.days_late))
    place(String(d.currency), Number(d.party_id), String(d.name), {
      id: Number(d.id), kind: d.kind, number: String(d.number), date: String(d.date), due_date: d.due_date ?? null,
      days_late: credit ? 0 : Math.max(0, Number(d.days_late)), age, open: text(credit ? open.negated() : open),
    })
  }
  for (const q of paid) {
    const open = money(String(q.open))!
    if (open.isZero()) continue
    place(String(q.currency), Number(q.party_id), String(q.name), {
      id: null, kind: 'payment', number: q.reference ?? '', date: String(q.date), due_date: null, days_late: 0, age: 'not_due',
      open: text(String(q.direction) === s.pays ? open.negated() : open),
    })
  }
  const balance = new Map(ledger.map((r) => [String(r.currency), money(String(r.balance))!]))
  return [...new Set([...out.keys(), ...[...balance].filter(([, b]) => !b.isZero()).map(([c]) => c)])].sort().map((currency) => {
    const c = out.get(currency) ?? { parties: new Map(), noDue: 0 }
    const ages = blank()
    const parties: AgedParty[] = [...c.parties].map(([party_id, p]) => {
      let total = zero()
      for (const k of AGES) {
        ages[k] = ages[k].plus(p.ages[k])
        total = total.plus(p.ages[k])
      }
      return { party_id, name: p.name, ages: said(p.ages), total: text(total), items: p.items }
    })
    const total = AGES.reduce((t, k) => t.plus(ages[k]), zero())
    const b = balance.get(currency) ?? zero()
    const held = side === 'payable' ? b.negated() : b
    return { side, currency, as_of: asOf, parties, ages: said(ages), total: text(total), ledger: text(held), difference: text(held.minus(total)), no_due_date: c.noDue }
  })
}
