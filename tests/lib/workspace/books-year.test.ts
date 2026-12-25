/**
 * T9: what making cost in the year, from a whole ledger. A ledger adds up to zero, so what is left of it beside its sales
 * is the sales again: nothing in it is a cost because it is left over. The hand answers are docs/testing/v2-sprint/T9.md
 * ("Sales read as a cost"), written before the change by a script that shares no code with the app. The two trial
 * balances are made up for the test and say so; Odoo's journal, CC0015's profit and loss (SIMULATED) and the State of
 * Oklahoma's ledger are read from their files where this machine has them.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { booksSpend } from '@/lib/home/workspace-home'
import { answer, intake, MemoryAnswers } from '@/lib/intake'
import { PLACEMENT_WORDS, placeLine, spendFiles, type SpendFile } from '@/lib/plant/pools'
import { accountKind, heldName, kindOfType, notACost, notOffered, wholeLedger } from '@/lib/workspace/account-kind'
import { booksYear, costOpen, type BooksPlaced, type BooksYear } from '@/lib/workspace/books-year'

const places = [{ id: '1', name: 'Plant', kind: 'site', machine: false }, { id: '7', name: 'Machining', kind: 'operation', machine: true }]

/** A file read as Records reads it, its columns confirmed as proposed, as the year's accounts and the Plant map take it. */
async function read(buf: Buffer, name: string) {
  const memory = new MemoryAnswers()
  const ctx = () => ({ company: 'c', memory, kept: new Set<string>() })
  let r = await intake(buf, name, ctx())
  const q = r.asked.find((x) => x.code === 'confirm_columns')
  if (q) { answer(ctx(), r, { confirm_columns: q.proposed }); r = await intake(buf, name, ctx()) }
  expect([r.status, r.kind.value]).toEqual(['stated', 'spend_by_account'])
  const lines = r.read.lines.map((l) => ({ ref: String(l.fields.account ?? ''), name: String(l.fields.name ?? ''), type: l.fields.type, amount: String(l.fields.amount ?? 0), periodStart: l.fields.period_start, periodEnd: l.fields.period_end }))
  const file = { documentId: 1, name, simulated: r.read.values.simulated === 'yes', ledger: !!r.read.ledger, lines }
  const pools = spendFiles({ files: [{ id: 'd1', name, result: r, answers: {}, usedBy: [] }] } as never, [], places)[0]
  return { file, pools, year: (y: number, placed: BooksPlaced[] = []) => booksYear([file], placed, y)! }
}
const place = (ref: string, amount: string, placed: string): BooksPlaced => ({ documentId: 1, ref, amount, placed, periodStart: null, periodEnd: null })
/** Every line placed where the Plant map proposes it, as its one button does. */
const asProposed = (f: SpendFile) => f.lines.filter((l) => Number(l.amount) !== 0).flatMap((l) => (l.proposal.parts ?? [{ amount: l.amount, placed: l.proposal.placed }]).map((p) => place(l.ref, p.amount, p.placed)))
const offered = (f: SpendFile) => Object.fromEntries(f.lines.map((l) => [l.name, l.proposal.placed]))

const ACCOUNTS: Array<[string, string, string]> = [
  ['Cash', 'Asset', '12000.00'], ['Accounts receivable', 'Asset', '8000.00'], ['Inventory', 'Asset', '5000.00'], ['Machinery', 'Fixed Asset', '40000.00'],
  ['Accumulated depreciation', 'Fixed Asset', '-10000.00'], ['Accounts payable', 'Liability', '-6500.00'], ['Loan from the bank', 'Long Term Liability', '-15000.00'],
  ["Owner's equity", 'Equity', '-20000.00'], ['Sales', 'Income', '-90000.00'], ['Materials', 'Cost of Goods Sold', '36000.25'], ['Wages', 'Expense', '28000.50'], ['Rent', 'Expense', '9000.00'], ['Electricity', 'Expense', '3499.25'],
]
const trialBalance = (typed: boolean, amounts: 'two columns' | 'one column' = 'two columns') => Buffer.from([
  'SIMULATED: a made-up trial balance for a test, fiscal year 2025',
  `Account,Account name,${typed ? 'Type,' : ''}${amounts === 'two columns' ? 'Debit,Credit' : 'Amount'}`,
  ...ACCOUNTS.map(([n, t, a], i) => [1000 + 10 * i, n, ...(typed ? [t] : []), ...(amounts === 'one column' ? [a] : a.startsWith('-') ? ['', a.slice(1)] : [a, ''])].join(',')),
].join('\n'))
const COSTS = ['Materials', 'Wages', 'Rent', 'Electricity']

describe('a trial balance that says what each account is', () => {
  it('counts its costs and nothing else: not the bank, not what is owed, not the sales', async () => {
    const f = await read(trialBalance(true), 'typed.csv')
    const b = f.year(2025)
    expect([b.making, b.sales, b.waiting ?? null, b.ledger]).toEqual(['76500.00', '-90000.00', null, true])
    expect(b.lines.filter((l) => l.group === 'notPlaced').map((l) => l.name)).toEqual(COSTS)
    expect(b.lines.filter((l) => l.group === 'held').map((l) => l.name)).toEqual(ACCOUNTS.slice(0, 8).map(([n]) => n))
    expect(costOpen(b)).toBeNull()
    expect(offered(f.pools)).toEqual({ ...Object.fromEntries(ACCOUNTS.slice(0, 9).map(([n]) => [n, 'outside'])), Materials: 'parts', Wages: 'rest', Rent: 'rest', Electricity: 'bills' })
    expect(f.year(2025, asProposed(f.pools)).making).toBe('76500.00')
  })

  it('the same in one column of amounts, not read as a ledger: its types say it is one', async () => {
    const b = (await read(trialBalance(true, 'one column'), 'one.csv')).year(2025)
    expect([b.making, b.sales, b.ledger]).toEqual(['76500.00', '-90000.00', true])
  })

  it('an account that is not a cost by its type cannot be placed as one, and one placed before counts as nothing', async () => {
    const f = await read(trialBalance(true), 'typed.csv')
    const cash = f.pools.lines.find((l) => l.name === 'Cash')!
    expect(cash.notCost).toBe(true)
    expect(f.pools.lines.find((l) => l.name === 'Rent')!.notCost).toBeUndefined()
    // No connection: it is refused before anything is asked of the database.
    for (const to of ['rest', 'bills', 'parts', 'file', 'place']) {
      await expect(placeLine(null as never, 1, 1, f.pools, cash.ref, [{ amount: cash.amount, placed: to, placeId: 7 }]), to).rejects.toThrow(`typed.csv says Cash is Asset: that is not a cost, so it can only go ${PLACEMENT_WORDS.outside}`)
    }
    const b = f.year(2025, [place(cash.ref, cash.amount, 'rest')])
    expect([b.making, b.misplaced]).toEqual(['76500.00', [{ ref: cash.ref, name: 'Cash', amount: '12000.00', placed: 'rest', placeId: null }]])
  })
})

describe('a trial balance that does not say what its accounts are', () => {
  it('counts none until a person places it, and says how many wait and where', async () => {
    const f = await read(trialBalance(false), 'untyped.csv')
    let b = f.year(2025)
    expect([b.making, b.sales, b.waiting, b.outside.amount]).toEqual([null, '-90000.00', { accounts: 12, files: ['untyped.csv'] }, '0.00'])
    expect(b.lines.filter((l) => !['waiting', 'sales'].includes(l.group))).toEqual([])
    expect(costOpen(b)).toEqual({
      headline: 'What it cost to make things in 2025 is not known yet', what: '12 accounts to place', accounts: 12, where: 'map',
      said: 'untyped.csv does not say which accounts are costs, so 12 accounts wait and are not counted. Say where each goes on the Plant map, under Pools.',
    })
    // One placed: it is the cost, and the others still wait.
    const ref = (n: string) => f.file.lines.find((l) => l.name === n)!.ref
    b = f.year(2025, [place(ref('Rent'), '9000.00', 'rest')])
    expect([b.making, b.groups.overhead, b.waiting?.accounts, costOpen(b)!.headline]).toEqual(['9000.00', '9000.00', 11, null])
    // All placed as the Plant map proposes: the four costs, and nothing the company has or owes.
    expect(offered(f.pools)).toMatchObject({ Inventory: 'outside', Machinery: 'outside', 'Accumulated depreciation': 'outside', Sales: 'outside', Wages: 'rest', Rent: 'rest' })
    b = f.year(2025, asProposed(f.pools))
    expect([b.making, b.waiting ?? null, costOpen(b)]).toEqual(['76500.00', null, null])
  })

  it('one account that waits is said as one', () => {
    const b = booksYear([{ documentId: 1, name: 'l.csv', simulated: false, ledger: true, lines: [{ ref: '1', name: 'Sundry', type: undefined, amount: '5.00', periodStart: null, periodEnd: null }] }], [], 2025)
    expect(costOpen(b)!.said).toBe('l.csv does not say which accounts are costs, so 1 account waits and is not counted. Say where it goes on the Plant map, under Pools.')
  })

  it('a ledger closed for the year has no cost left in it: not known, never $0', () => {
    const lines = [['Cash', 'Asset', '10.00'], ['Wages', 'Expense', '0.00'], ['Equity', 'Equity', '-10.00']].map(([name, type, amount]) => ({ ref: name, name, type, amount, periodStart: null, periodEnd: null }))
    const b = booksYear([{ documentId: 1, name: 'closed.csv', simulated: false, ledger: true, lines }], [], 2025)!
    expect(b.making).toBeNull()
    expect(costOpen(b)).toMatchObject({ where: 'records', accounts: 0, said: "No account in closed.csv is a cost of making in 2025. Drop the year's profit and loss on Records." })
  })
})

describe("Home's spend from the accounts", () => {
  const ws = (booksYear: BooksYear) => ({ site: { booksYear }, products: [] }) as never
  it('is nothing when no cost is known, so the bills are shown; sales have no sign', async () => {
    const f = await read(trialBalance(false), 'untyped.csv')
    expect(booksSpend(ws(f.year(2025)), 2025, null)).toBeNull()
    const s = booksSpend(ws(f.year(2025, asProposed(f.pools))), 2025, null)!
    expect([s.making, s.sales, s.waiting]).toEqual(['76500.00', '90000.00', 0])
    expect(s.said).toMatch(/; sales \$90,000\.00$/)
  })
})

describe('what an account is', () => {
  it('by the words accounting systems use for its type', () => {
    const kinds = (xs: string[]) => xs.map((x) => kindOfType(x))
    for (const x of ['Asset', 'Other Current Asset', 'Fixed Asset', 'Bank', 'Accounts receivable', 'Accounts payable', 'Credit Card', 'Other Current Liability', 'Long Term Liability', 'Equity', 'asset_receivable', 'Current Assets', 'Bank and Cash', 'Prepayments', 'Sundry Debtors', 'Cash-in-Hand', 'Capital Account', 'Accrued expenses', 'Accumulated depreciation', 'Net position', 'Balance sheet']) expect(kindOfType(x), x).toBe('balance')
    for (const x of ['Expense', 'Expenses', 'Cost of goods sold', 'Cost of Revenue', 'Cost of Sales', 'Other Expense', 'Direct Costs', 'Overhead', 'Depreciation', 'Expenditure']) expect(kindOfType(x), x).toBe('cost')
    for (const x of ['Income', 'Other Income', 'Revenue', 'Sales']) expect(kindOfType(x), x).toBe('income')
    expect(kinds(['', 'P&L', 'Income statement', 'Profit and loss', 'E', 'Duties & Taxes'])).toEqual([null, null, null, null, null, null])
  })
  it('by a plain name only: a charge, a fee or a cost that names the bank or the sales is neither', () => {
    for (const x of ['Bank', 'Bank Suspense Account', 'Account Receivable', 'Accounts payable', 'Petty cash', 'Prepaid expenses', 'Accrued liabilities', 'Accumulated depreciation', 'Retained earnings', 'Clearing Account TBD', 'Tax Received']) expect(heldName(x), x).toBe(true)
    for (const x of ['Bank charges', 'Bank Service Charges', 'Cash discounts', 'Depreciation', 'Interest on loans', 'Wages', 'Rent, buildings and equipment', 'Inventory adjustments', 'Expenses']) expect(heldName(x), x).toBe(false)
    const kind = (name: string, amount: string) => accountKind({ name, amount }, { whole: true, signed: true })
    expect([kind('Product Sales', '-10'), kind('Sales tax payable', '-10'), kind('Cost of sales', '10'), kind('Sales salaries', '10'), kind('Deferred revenue', '-10'), kind('Revenue and Tax Stamps', '10')]).toEqual(['income', null, null, null, null, null])
    expect([notACost('Expense', 'Depreciation'), notACost(undefined, 'Accumulated depreciation'), notACost('Fixed Asset', 'Depreciation'), notACost('Expense', 'Accumulated depreciation of the year')]).toEqual([false, true, true, false])
  })
  it("an unnamed account of a ledger is offered as a cost only on a cost's side, the debit", () => {
    const offer = (amount: string, whole = true) => notOffered({ name: 'Tag agent remittance', amount }, { whole, signed: true })
    expect([offer('-153351.41'), offer('153351.41'), offer('-153351.41', false)]).toEqual(['its balance is a credit, as income and debts have, and a cost is a debit', null, null])
  })
  it('a profit and loss stays one: stock in its cost of goods sold, or one line that names the bank, does not make it a ledger', () => {
    const l = (name: string, type?: string) => ({ name, type, amount: '1.00' })
    expect(wholeLedger([l('Sales'), l('Opening inventory'), l('Closing inventory'), l('Bank charges'), l('Rent')], false)).toBe(false)
    expect(wholeLedger([l('Sales', 'Income'), l('Stock used', 'Inventory'), l('Rent', 'Expense')], false)).toBe(false)
    expect(wholeLedger([l('Sales'), l('Cash'), l('Rent')], false)).toBe(false)
    expect(wholeLedger([l('Sales'), l('Cash'), l('Accounts payable'), l('Rent')], false)).toBe(true)
    expect(wholeLedger([l('Rent')], true)).toBe(true)
  })
})

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const ODOO = path.join(CORPUS, 'erp-odoo/journal_items.csv')
describe.skipIf(!existsSync(ODOO))("Odoo's journal (a demonstration company's)", () => {
  it('its sales of $50,074.00 are never its cost: 6 accounts wait, and placed as proposed it is Expenses, $622.27', async () => {
    const f = await read(readFileSync(ODOO), 'journal_items.csv')
    let b = f.year(2026)
    expect([b.making, b.sales, b.waiting]).toEqual([null, '-50074.00', { accounts: 6, files: ['journal_items.csv'] }])
    expect(f.pools.lines.filter((l) => l.proposal.placed !== 'outside').map((l) => [l.name, l.amount])).toEqual([['Expenses', '622.27']])
    // It adds up to zero, so the Plant map counts its accounts placed, not its dollars.
    expect([f.pools.whole, f.pools.total]).toEqual([true, '0.00'])
    b = f.year(2026, asProposed(f.pools))
    expect([b.making, b.outside.amount, b.waiting ?? null]).toEqual(['622.27', '49451.73', null])
  })
})

const PL = path.join(CORPUS, 'base-plant-cc0015/CC0015-profit-and-loss-simulated.xlsx')
describe.skipIf(!existsSync(PL))("CC0015's profit and loss (simulated, D1)", () => {
  it('reads as it did, to the cent: an unplaced line is a cost, and nothing waits', async () => {
    const f = await read(readFileSync(PL), 'pl.xlsx')
    const b = f.year(2023)
    expect([b.making, b.sales, b.groups.notPlaced, b.waiting, b.ledger, costOpen(b)]).toEqual(['26199312.63', '38000000.00', '26199312.63', undefined, undefined, null])
    expect([b.lines.length, new Set(b.lines.map((l) => l.group))]).toEqual([21, new Set(['sales', 'notPlaced'])])
    expect(f.pools.whole).toBeUndefined()
    const p = f.year(2023, asProposed(f.pools))
    expect([p.making, p.outside]).toEqual(['26135881.93', { amount: '63430.70', names: ['Advertising'] }])
    expect(p.groups).toEqual({ energy: '245070.17', people: '0.00', materials: '12701878.79', overhead: '13188932.97', notPlaced: '0.00' })
  })
})

const OKLAHOMA = process.env.LEDGER_DATA ? path.join(process.env.LEDGER_DATA, 'open/ledger_fy22_qtr4.csv') : ''
describe.skipIf(!OKLAHOMA || !existsSync(OKLAHOMA))("the State of Oklahoma's general ledger", () => {
  it('has no known cost: 511 accounts wait, and 4 of its 210 revenue accounts are still offered as one', { timeout: 120_000 }, async () => {
    const f = await read(readFileSync(OKLAHOMA), 'ledger_fy22_qtr4.csv')
    const b = f.year(2022)
    expect([b.making, b.sales, b.waiting]).toEqual([null, '-15078741.15', { accounts: 511, files: ['ledger_fy22_qtr4.csv'] }])
    // The state's own numbering: 4 is revenue, 63 transfers in. The hand answer is none; the four are debits with no plain name.
    const revenue = f.pools.lines.filter((l) => /^(4|63)/.test(l.ref) && Number(l.amount) !== 0)
    expect([revenue.length, revenue.filter((l) => l.proposal.placed !== 'outside').map((l) => l.ref).sort()]).toEqual([210, ['425426', '473375', '473376', '484273']])
  })
})
