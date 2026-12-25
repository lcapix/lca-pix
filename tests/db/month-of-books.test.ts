/**
 * T9: a month of books and its three statements, the balances by age and a
 * cost set aside for a late bill, against the hand answer in
 * docs/testing/v2-sprint/T9.md, worked before any run. The company is made up
 * ("Practice Stamping Co. (made up)"): level 1 only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { openFiscalYear, postEntry, reverseEntry, seedChart, trialBalance } from '@/lib/ledger/books'
import { seedSite } from '@/lib/ledger/sites'
import { addBankAccount, enterBill, enterInvoice, listDocuments, listParties, recordPayment, voidDocument, addParty } from '@/lib/ledger/payables'
import { runDepreciation } from '@/lib/costing/assets'
import { importOpening } from '@/lib/ledger/opening'
import { balanceSheet, profitAndLoss } from '@/lib/ledger/reports'
import { coverage } from '@/lib/books/coverage'
import { cashFlow } from '@/lib/ledger/cash-flow'
import { ageing } from '@/lib/ledger/ageing'
import { listSetAside, maybeLate, setAside, takeBack } from '@/lib/ledger/accruals'
import { closeYear, previewYearClose, reopenYear } from '@/lib/ledger/year-close'

type Conn = Awaited<ReturnType<typeof connect>>
let conn: Conn
let userId: number
let orgId: number
let other: number
const acct: Record<string, number> = {}
const party: Record<string, number> = {}
let bank: number
let set: { entry_id: number; reversal_id: number }

async function inBooks<T>(fn: (c: any) => Promise<T>, org = orgId): Promise<T> {
  await conn.beginTransaction()
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org), String(userId)])
    const out = await fn(conn)
    await conn.commit()
    return out
  } catch (e) {
    await conn.rollback().catch(() => {})
    throw e
  }
}
const newOrg = async (label: string) => {
  const user = await createAccount(conn, label)
  return { user, org: Number((await rows(conn, `SELECT current_org_id AS id FROM account WHERE id = ?`, [user]))[0].id) }
}
const post = (date: string, memo: string, lines: Array<[string, string, string]>) =>
  inBooks((c) => postEntry(c, orgId, { postingDate: date, memo, lines: lines.map(([a, debit, credit]) => ({ accountId: acct[a], debit, credit })) }))
const bill = (vendor: string, n: string, date: string, due: string, account: string, amount: string) =>
  inBooks((c) => enterBill(c, orgId, userId, { vendor_id: party[vendor], bill_number: n, bill_date: date, due_date: due, lines: [{ account_id: acct[account], amount }] }))
const invoice = (customer: string, n: string, date: string, due: string, amount: string) =>
  inBooks((c) => enterInvoice(c, orgId, userId, { customer_id: party[customer], invoice_number: n, invoice_date: date, due_date: due, lines: [{ account_id: acct['4000'], amount }] }))
const settle = async (kind: 'bill' | 'invoice', n: string, date: string, amount: string) => {
  const d: any = (await inBooks((c) => listDocuments(c, orgId, kind))).find((x: any) => x.number === n)
  await inBooks((c) =>
    recordPayment(c, orgId, userId, {
      direction: kind === 'bill' ? 'out' : 'in', ...(kind === 'bill' ? { vendor_id: d.vendor_id } : { customer_id: d.customer_id }),
      bank_account_id: bank, payment_date: date, amount, allocations: [{ ...(kind === 'bill' ? { bill_id: d.bill_id } : { invoice_id: d.invoice_id }), amount }],
    } as any),
  )
}
const aged = async (side: 'receivable' | 'payable', day: string) => {
  const [a] = await inBooks((c) => ageing(c, orgId, side, day))
  return [a.ages.not_due, a.ages.d1_30, a.ages.d31_60, a.ages.d61_90, a.ages.over_90, a.total, a.difference]
}
const balance = async (n: string, day: string) => (await inBooks((c) => trialBalance(c, orgId, day))).rows.find((r) => r.account_number === n)?.balance ?? '0.00'

beforeAll(async () => {
  conn = await connect()
  const a = await newOrg('t9-month')
  userId = a.user
  orgId = a.org
  other = (await newOrg('t9-other')).org
  await inBooks(async (c) => {
    await seedChart(c, orgId)
    await seedSite(c, orgId)
    await openFiscalYear(c, orgId, 2025)
    for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = Number(r.account_id)
    const tb: Array<[string, string, string]> = [
      ['1000', '50000', '0'], ['1100', '12400', '0'], ['1200', '9000', '0'], ['1500', '60000', '0'], ['1510', '0', '15000'], ['2000', '0', '7300'], ['2500', '0', '20000'], ['3000', '0', '50000'], ['3100', '0', '39100'],
    ]
    await importOpening(c, orgId, userId, {
      as_of: '2024-12-31', source_system: 'quickbooks',
      trial_balance: tb.map(([n, debit, credit]) => ({ name: n, debit, credit, account_id: acct[n] })),
      open_invoices: [
        { customer_name: 'Alder Fab', number: 'INV-1041', date: '2024-11-15', due_date: '2024-12-15', open_amount: '8150' },
        { customer_name: 'Birch Tools', number: 'INV-1047', date: '2024-12-20', due_date: '2025-01-19', open_amount: '4250' },
      ],
      open_bills: [
        { vendor_name: 'Mason Metals', number: 'M-778', date: '2024-12-05', due_date: '2025-01-04', open_amount: '5200' },
        { vendor_name: 'Valley Power', number: 'E-1210', date: '2024-12-18', due_date: '2025-01-17', open_amount: '2100' },
      ],
      assets: [{ asset_name: 'Press', acquired_on: '2023-07-01', cost: '60000', method: 'straight_line', life_months: 72, accumulated_depreciation: '15000', months_depreciated: 18 }],
    } as any)
    await addParty(c, orgId, 'vendor', { name: 'Oak Property' })
    for (const k of ['vendor', 'customer'] as const) for (const p of (await listParties(c, orgId, k)) as any[]) party[p.name] = Number(p.id)
    bank = Number(((await addBankAccount(c, orgId, { account_name: 'Checking', gl_account_id: acct['1000'] })) as any).bank_account_id)
  })
  await bill('Oak Property', 'R-2501', '2025-01-02', '2025-01-05', '6100', '1800.00')
  await settle('bill', 'M-778', '2025-01-03', '5200.00')
  await settle('bill', 'R-2501', '2025-01-05', '1800.00')
  await bill('Mason Metals', 'M-801', '2025-01-08', '2025-02-07', '5000', '3150.40')
  await settle('invoice', 'INV-1041', '2025-01-10', '8150.00')
  await invoice('Alder Fab', 'INV-1052', '2025-01-15', '2025-02-14', '18600.00')
  await settle('bill', 'E-1210', '2025-01-16', '2100.00')
  await invoice('Birch Tools', 'INV-1053', '2025-01-27', '2025-02-26', '7425.50')
  await post('2025-01-31', 'Payroll', [['5100', '6889.60', '0'], ['6000', '2691.25', '0'], ['1000', '0', '6725.15'], ['2200', '0', '2855.70']])
  await post('2025-01-31', 'Bank', [['6600', '25.00', '0'], ['7000', '100.00', '0'], ['2500', '500.00', '0'], ['1000', '0', '625.00']])
  await inBooks((c) => runDepreciation(c, orgId, { through: '2025-01-31' }))
})
afterAll(async () => {
  await conn?.end()
})

it('an opening from an earlier year leaves no year unopened between it and today (found by clicks)', async () => {
  const late = await newOrg('t9-gap')
  await inBooks(async (c) => {
    await seedChart(c, late.org)
    await seedSite(c, late.org)
    await openFiscalYear(c, late.org, 2027)
    const [cash, equity] = await Promise.all(['1000', '3000'].map(async (n) => Number((await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = ?`, [late.org, n]))[0].account_id)))
    await importOpening(c, late.org, late.user, { as_of: '2024-12-31', source_system: 'other', trial_balance: [{ name: 'Cash', debit: '10', account_id: cash }, { name: 'Equity', credit: '10', account_id: equity }] } as any)
    const years = await rows(conn, `SELECT extract(year FROM starts_on)::int AS y, count(*)::int AS n FROM fiscal_periods WHERE org_id = ? GROUP BY 1 ORDER BY 1`, [late.org])
    expect(years.map((r: any) => [r.y, r.n])).toEqual([[2024, 12], [2025, 12], [2026, 12], [2027, 12]])
  }, late.org)
})

describe('a cost set aside for a late bill', () => {
  it('asks about the vendor who billed in December and not in January', async () => {
    expect((await inBooks((c) => maybeLate(c, orgId, '2025-01-31'))).map((x) => [x.vendor_name, x.last_date, x.last_total])).toEqual([['Valley Power', '2024-12-18', '2100.00']])
  })
  it('refuses a day that is no month end, and a vendor of another company', async () => {
    const b = { month_end: '2025-01-31', vendor_id: party['Valley Power'], account_id: acct['5200'], amount: '2240.00', basis: 'x' }
    await expect(inBooks((c) => setAside(c, orgId, { ...b, month_end: '2025-01-30' }))).rejects.toThrow(/last day of a month/)
    await expect(inBooks((c) => setAside(c, orgId, { ...b, amount: '0' }))).rejects.toThrow(/more than zero/)
    await inBooks((c) => seedChart(c, other), other)
    await expect(inBooks((c) => setAside(c, other, b), other)).rejects.toThrow(/not in these books/)
  })
  it('posts the cost and its reversal together, and says a second one is there already', async () => {
    const b = { month_end: '2025-01-31', vendor_id: party['Valley Power'], account_id: acct['5200'], amount: '2240.00', basis: 'January meter reading at the last bill rate' }
    const first = await inBooks((c) => setAside(c, orgId, b))
    expect(await balance('2100', '2025-01-31')).toBe('-2240.00')
    expect(await balance('2100', '2025-02-01')).toBe('0.00')
    await expect(inBooks((c) => setAside(c, orgId, b))).rejects.toThrow(/already has 2240.00 set aside/)
    // Taken back, it is as if it never was, in both months; then it can be set aside again.
    await inBooks((c) => takeBack(c, orgId, first.entry_id))
    expect([await balance('5200', '2025-01-31'), await balance('5200', '2025-02-01'), await balance('2100', '2025-01-31')]).toEqual(['0.00', '0.00', '0.00'])
    expect(await inBooks((c) => listSetAside(c, orgId, '2025-01-31'))).toEqual([])
    expect(await inBooks((c) => takeBack(c, orgId, first.entry_id))).toBeNull()
    set = await inBooks((c) => setAside(c, orgId, b))
    expect(await inBooks((c) => listSetAside(c, orgId, '2025-01-31'))).toMatchObject([{ entry_id: set.entry_id, vendor_name: 'Valley Power', amount: '2240.00', turned_back_on: '2025-02-01' }])
    expect(await inBooks((c) => takeBack(c, other, set.entry_id), other)).toBeNull()
  })
  it('carries no quantity and no carbon', async () => {
    const lines = await inBooks(() => rows(conn, `SELECT quantity, unit, kg_co2e FROM journal_lines WHERE org_id = ? AND entry_id IN (?, ?)`, [orgId, set.entry_id, set.reversal_id]))
    expect(lines).toHaveLength(4)
    expect(lines.every((l: any) => l.quantity === null && l.unit === null && l.kg_co2e === null)).toBe(true)
  })
})

describe('January and its three statements equal the hand answer', () => {
  it('income statement', async () => {
    const [p] = await inBooks((c) => profitAndLoss(c, orgId, '2025-01-01', '2025-01-31'))
    expect([p.total_income, p.total_expense, p.net_income]).toEqual(['26025.50', '17729.58', '8295.92'])
  })
  it('the cost table under it holds the same costs, the electricity set aside among them (found by clicks)', async () => {
    const [c] = await inBooks((x) => coverage(x, orgId, '2025-01-01', '2025-01-31'))
    expect([c.total, c.sales, c.categories.find((k) => k.category === 'electricity')]).toMatchObject(['17729.58', '26025.50', { amount: '2240.00', present: true }])
  })
  it('balance sheet', async () => {
    const [b] = await inBooks((c) => balanceSheet(c, orgId, '2025-01-31'))
    expect([b.total_assets, b.total_liabilities_and_equity, b.retained_earnings, b.current_year_earnings, b.difference]).toEqual(['125142.02', '125142.02', '39100.00', '8295.92', '0.00'])
    expect((await inBooks((c) => trialBalance(c, orgId, '2025-01-31'))).nets).toEqual({ USD: '0.00' })
  })
  it('cash flow, with the cost set aside in the month it was set aside', async () => {
    const [f] = await inBooks((c) => cashFlow(c, orgId, '2025-01-01', '2025-01-31'))
    expect([f.operating, f.investing, f.financing, f.change_in_cash, f.beginning_cash, f.ending_cash, f.difference, f.methods_differ_by]).toEqual(['-7800.15', '0.00', '-500.00', '-8300.15', '50000.00', '41699.85', '0.00', '0.00'])
    expect(f.net_income).toBe('8295.92')
  })
})

describe('balances by age equal the hand answer', () => {
  it.each([
    ['receivable', '2024-12-31', ['4250.00', '8150.00', '0.00', '0.00', '0.00', '12400.00', '0.00']],
    ['payable', '2024-12-31', ['7300.00', '0.00', '0.00', '0.00', '0.00', '7300.00', '0.00']],
    ['receivable', '2025-01-31', ['26025.50', '4250.00', '0.00', '0.00', '0.00', '30275.50', '0.00']],
    ['payable', '2025-01-31', ['3150.40', '0.00', '0.00', '0.00', '0.00', '3150.40', '0.00']],
    ['receivable', '2025-03-31', ['0.00', '0.00', '26025.50', '4250.00', '0.00', '30275.50', '0.00']],
    ['receivable', '2025-05-31', ['0.00', '0.00', '0.00', '0.00', '30275.50', '30275.50', '0.00']],
  ] as const)('%s at %s', async (side, day, want) => expect(await aged(side, day)).toEqual(want))

  it('shows a payment matched to nothing and a posting no invoice stands behind, by name', async () => {
    await inBooks((c) => recordPayment(c, orgId, userId, { direction: 'in', customer_id: party['Alder Fab'], bank_account_id: bank, payment_date: '2025-06-02', amount: '600.00', reference: 'dep 7' }))
    const odd = await post('2025-06-02', 'By hand', [['1100', '12.34', '0'], ['4000', '0', '12.34']])
    const [a] = await inBooks((c) => ageing(c, orgId, 'receivable', '2025-06-02'))
    expect([a.ages.not_due, a.ages.over_90, a.total, a.ledger, a.difference]).toEqual(['-600.00', '30275.50', '29675.50', '29687.84', '12.34'])
    expect(a.parties.find((p) => p.name === 'Alder Fab')!.items.at(-1)).toMatchObject({ kind: 'payment', number: 'dep 7', open: '-600.00' })
    // Taken back: the year's hand answer has no such sale. The payment moves cash and receivables only.
    await inBooks((c) => reverseEntry(c, orgId, odd, '2025-06-02', 'By hand, taken back'))
  })

  it('a voided bill is still owed on the days before its void', async () => {
    const id = await bill('Oak Property', 'R-X', '2025-06-10', '2025-06-20', '6100', '70.00')
    await inBooks((c) => voidDocument(c, orgId, 'bill', id, '2025-07-05'))
    const owed = async (d: string) => (await inBooks((c) => ageing(c, orgId, 'payable', d)))[0].parties.find((p) => p.name === 'Oak Property')?.total ?? null
    expect([await owed('2025-06-30'), await owed('2025-07-05')]).toEqual(['70.00', null])
    expect((await aged('payable', '2025-06-30')).at(-1)).toBe('0.00')
    expect((await aged('payable', '2025-07-05')).at(-1)).toBe('0.00')
  })

  it('another company sees none of it', async () => expect(await inBooks((c) => ageing(c, other, 'receivable', '2025-05-31'), other)).toEqual([]))
})

describe('February and the year', () => {
  it('the late bill leaves only the difference', async () => {
    await bill('Valley Power', 'E-0125', '2025-02-06', '2025-03-08', '5200', '2317.45')
    const [p] = await inBooks((c) => profitAndLoss(c, orgId, '2025-02-01', '2025-02-28'))
    expect([p.total_expense, p.net_income]).toEqual(['77.45', '-77.45'])
  })
  it.each([1, 7])('a year asks for the years before it first, never for itself (years starting in month %i)', async (month) => {
    const { org } = await newOrg(`t9-year-${month}`)
    await inBooks(async (c) => {
      await c.query(`UPDATE org_settings SET fiscal_year_start_month = ? WHERE org_id = ?`, [month, org])
      await seedChart(c, org)
      await seedSite(c, org)
      for (const y of [2024, 2025]) await openFiscalYear(c, org, y)
      const [cash] = await rows(c, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '1000'`, [org])
      const [sales] = await rows(c, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '4000'`, [org])
      const last = month === 1 ? '2024-12-31' : '2025-06-30', next = month === 1 ? '2025-01-01' : '2025-07-01'
      for (const d of [last, next]) await postEntry(c, org, { postingDate: d, memo: 'Sale', lines: [{ accountId: Number(cash.account_id), debit: '5.00', credit: '0' }, { accountId: Number(sales.account_id), debit: '0', credit: '5.00' }] })
    }, org)
    const first = async (y: number) => (await inBooks((c) => previewYearClose(c, org, y), org)).blockers.filter((b) => / first\.$/.test(b))
    expect([await first(2024), await first(2025)]).toEqual([[], ['Close 2024 first.']])
  })
  it('closed, reopened and closed again: the same balances', async () => {
    const closeAll = () => inBooks((c) => c.query(`UPDATE fiscal_periods SET is_closed = true WHERE org_id = ? AND ends_on <= '2025-12-31' AND NOT is_closed`, [orgId]))
    const year = async () => {
      await inBooks((c) => closeYear(c, orgId, 2025))
      await closeAll()
      return (await inBooks((c) => trialBalance(c, orgId, '2025-12-31'))).rows.filter((r) => !/^-?0\.00$/.test(r.balance)).map((r) => [r.account_number, r.balance])
    }
    await closeAll()
    await inBooks((c) => closeYear(c, orgId, 2024))
    const first = await year()
    expect(first.find(([n]) => n === '3100')).toEqual(['3100', '-47318.47'])
    expect(first.filter(([n]) => Number(n) >= 4000)).toEqual([])
    await inBooks((c) => reopenYear(c, orgId, 2025, 'the auditor asked'))
    expect(await balance('3100', '2025-12-31')).toBe('-39100.00')
    expect(await year()).toEqual(first)
  })
})
