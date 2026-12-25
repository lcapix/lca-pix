// The QuickBooks reader against files laid out as QuickBooks writes them, the
// figures those of the hand answer in docs/testing/v2-sprint/T9.md (made up,
// "Practice Stamping Co. (made up)"). These are level 1 only.
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { OPENING_ROWS, tooManyRows } from '@/lib/ledger/opening-limits'
import { amountOf, dateOf, readQuickBooks } from '@/lib/ledger/quickbooks'

const read = (lines: string[]) => readQuickBooks(Buffer.from(lines.join('\n')), 'export.csv')
const TRIAL_BALANCE = [
  'Practice Stamping Co. (made up),,', 'Trial Balance,,', '"As of December 31, 2024",,', '', ',Debit,Credit',
  '1000 Checking,"50,000.00",', '1100 Accounts receivable,"12,400.00",', '1200 Inventory,"9,000.00",', '1500 Machinery,"60,000.00",',
  '1510 Accumulated depreciation,,"15,000.00"', '2000 Accounts payable,,"7,300.00"', '2500 Loan,,"20,000.00"', "3000 Owner's equity,,\"50,000.00\"", '3100 Retained earnings,,"39,100.00"',
  'TOTAL,"$131,400.00","$131,400.00"', '', '"Monday, January 6, 2025 09:12 AM GMT-5 - Accrual Basis",,',
]

describe('QuickBooks: the trial balance', () => {
  it('reads every account and ties the file own total', () => {
    const r = read(TRIAL_BALANCE)
    expect(r).toMatchObject({ kind: 'trial_balance', as_of: '2024-12-31', totals: { debit: '131400.00', credit: '131400.00' }, problems: [] })
    expect(r.accounts).toHaveLength(9)
    expect(r.accounts[0]).toMatchObject({ row: 6, code: '1000', name: 'Checking', debit: '50000.00', credit: '0.00' })
    expect(r.checks).toEqual([
      { row: 15, what: 'TOTAL, debits', said: '131400.00', adds_to: '131400.00', ties: true },
      { row: 15, what: 'TOTAL, credits', said: '131400.00', adds_to: '131400.00', ties: true },
    ])
  })

  it('names the line that does not tie, one cent out', () => {
    const r = read(TRIAL_BALANCE.map((l) => l.replace('"12,400.00"', '"12,400.01"')))
    expect(r.checks.filter((c) => !c.ties)).toEqual([
      { row: 15, what: 'TOTAL, debits', said: '131400.00', adds_to: '131400.01', ties: false },
      { row: 5, what: 'Debits and credits', said: '131400.01', adds_to: '131400.00', ties: false },
    ])
  })

  it('says which row is not an amount, and never reads it as zero in silence', () => {
    const r = read(TRIAL_BALANCE.map((l) => l.replace('"9,000.00"', '"9.000,00 EUR"')))
    expect(r.problems).toEqual([{ row: 8, problem: 'Inventory: "9.000,00 EUR" is not an amount in dollars and cents.' }])
  })
})

describe('QuickBooks: open bills and invoices', () => {
  it('reads the A/P aging detail with its groups, a credit and its subtotals', () => {
    const r = read([
      'Practice Stamping Co. (made up)', 'A/P Aging Detail', '"As of December 31, 2024"', '',
      'Date,Transaction Type,Num,Vendor,Due Date,Past Due,Amount,Open Balance', 'Current,,,,,,,',
      '12/05/2024,Bill,M-778,Mason Metals,01/04/2025,-4,"5,300.00","5,300.00"', '12/09/2024,Vendor Credit,C-1,Mason Metals,,0,-100.00,-100.00',
      '12/18/2024,Bill,E-1210,Valley Power,01/17/2025,-17,"2,100.00","2,100.00"', 'Total for Current,,,,,,"$7,300.00","$7,300.00"', 'TOTAL,,,,,,"$7,300.00","$7,300.00"',
    ])
    expect(r).toMatchObject({ kind: 'payables', as_of: '2024-12-31', totals: { open: '7300.00' }, problems: [] })
    expect(r.items.map((i) => [i.party, i.number, i.date, i.due_date, i.open_amount, i.credit])).toEqual([
      ['Mason Metals', 'M-778', '2024-12-05', '2025-01-04', '5300.00', false],
      ['Mason Metals', 'C-1', '2024-12-09', null, '100.00', true],
      ['Valley Power', 'E-1210', '2024-12-18', '2025-01-17', '2100.00', false],
    ])
    expect(r.checks.every((c) => c.ties)).toBe(true)
    expect(r.checks).toHaveLength(2)
  })

  it('reads open invoices from a workbook, whose dates and amounts are numbers', () => {
    const ws = XLSX.utils.aoa_to_sheet([['Open invoices'], ['As of December 31, 2024'], ['Date', 'Transaction Type', 'Num', 'Customer', 'Due Date', 'Open Balance'], [45611, 'Invoice', 'INV-1041', 'Alder Fab', 45641, 8150], [45646, 'Invoice', 'INV-1047', 'Birch Tools', 45676, 4250.000000000001], ['TOTAL', '', '', '', '', 12400]])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
    const r = readQuickBooks(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), 'open.xlsx')
    expect(r).toMatchObject({ kind: 'receivables', totals: { open: '12400.00' }, problems: [] })
    expect(r.items.map((i) => [i.number, i.date, i.due_date, i.open_amount])).toEqual([['INV-1041', '2024-11-15', '2024-12-15', '8150.00'], ['INV-1047', '2024-12-20', '2025-01-19', '4250.00']])
  })
})

describe('QuickBooks: a general ledger with debits and credits', () => {
  const GL = [
    'General Ledger', '"January 1 - December 31, 2024"', '', ',Date,Transaction Type,Num,Name,Debit,Credit,Balance',
    'Checking,,,,,,,', ',01/02/2024,Deposit,,Owner,"1,000.00",,"1,000.00"', ',01/05/2024,Check,1,Oak Property,,400.10,599.90', 'Total for Checking,,,,,"$1,000.00",$400.10,',
    'Rent,,,,,,,', ',01/05/2024,Check,1,Oak Property,400.10,,400.10', 'Total for Rent,,,,,$400.10,,', 'Equity,,,,,,,', ',01/02/2024,Deposit,,Owner,,"1,000.00","1,000.00"', 'Total for Equity,,,,,,"$1,000.00",',
  ]
  it('adds each account to its balance and ties each account total', () => {
    const r = read(GL)
    expect(r).toMatchObject({ kind: 'general_ledger', as_of: '2024-12-31', totals: { debit: '1400.10', credit: '1400.10' }, problems: [] })
    expect(r.accounts.map((a) => [a.name, a.debit, a.credit])).toEqual([['Checking', '599.90', '0.00'], ['Rent', '400.10', '0.00'], ['Equity', '0.00', '1000.00']])
    expect(r.checks.filter((c) => !c.ties)).toEqual([])
  })
  it('refuses to pass over a balance brought forward', () => {
    const r = read([...GL.slice(0, 5), 'Beginning Balance,,,,,,,250.00', ...GL.slice(5)])
    expect(r.problems).toEqual([{ row: 6, problem: 'Checking starts with a balance the file gives no debit or credit for. Export the trial balance instead.' }])
  })
})

describe('QuickBooks: amounts and dates', () => {
  it.each([['$1,234.50', '1234.5'], ['(12.00)', '-12'], ['-$12.00', '-12'], ['$-12.00', '-12'], ['12.00-', '-12'], ['.50', '0.5'], [1234.5600000000001, '1234.56']])('%s', (v, want) => expect(amountOf(v)?.toString()).toBe(want))
  it.each(['1.234,50', '12.345', '1,23', 'n/a', 0.005])('%s is not an amount', (v) => expect(amountOf(v)).toBeUndefined())
  it('reads a date only when it is one', () => {
    expect(dateOf('12/05/2024')).toBe('2024-12-05')
    expect(dateOf('31/12/2024')).toBeNull()
    expect(dateOf('31/12/2024', true)).toBe('2024-12-31')
    expect(dateOf('02/30/2024')).toBeNull()
  })
  it('refuses a file that is no report', () => expect(() => read(['a,b', '1,2'])).toThrow(/Trial balance/))
})

// T9, second round: a ledger from another system, one row an account or many. Made-up rows.
describe('another system: a ledger summed by account', () => {
  const GL = [
    'FUND_CODE,FUNDDESCR,ACCOUNT,ACCTDESCR,ACCOUNTING_PERIOD,POSTED_TOTAL_AMT',
    '10,General,1000,Cash,10.000,500.100000', '10,General,4000,Fees,10.000,-500.100000', '20,Roads,1000,Cash,10.000,-75.000000', '20,Roads,5000,Gravel,10.000,80.250000',
  ]
  it('takes signed amounts, one line an account, and says what does not balance', () => {
    const r = read(GL)
    expect(r.accounts.map((a) => [a.code, a.name, a.debit, a.credit])).toEqual([['1000', 'Cash', '425.10', '0.00'], ['4000', 'Fees', '0.00', '500.10'], ['5000', 'Gravel', '80.25', '0.00']])
    expect(r).toMatchObject({ kind: 'general_ledger', totals: { debit: '580.35', credit: '575.10' }, problems: [] })
    expect(r.checks).toEqual([{ row: 1, what: 'Debits and credits', said: '580.35', adds_to: '575.10', ties: false }])
    expect(r.ledger!.by).toMatchObject([{ what: 'fund', count: 2, out: 1, list: [{ code: '20', difference: '5.25' }] }])
  })
  it('never takes a first column that is not an account for one', () => {
    const r = read(['Year,Local account,Debit,Credit', '2024,Cash,90.00,', '2024,Rent,10.00,', '2024,Sales,,100.00', '2024,Total,100.00,100.00'])
    expect(r.accounts.map((a) => [a.name, a.debit, a.credit])).toEqual([['Cash', '90.00', '0.00'], ['Rent', '10.00', '0.00'], ['Sales', '0.00', '100.00']])
    expect(r.kind).toBe('trial_balance')
    expect(r.checks).toEqual([
      { row: 5, what: 'Total, debits', said: '100.00', adds_to: '100.00', ties: true },
      { row: 5, what: 'Total, credits', said: '100.00', adds_to: '100.00', ties: true },
    ])
  })
  it('still refuses a file that is no ledger', () => {
    expect(() => read(['Vendor,Item,Amount', 'Acme,Bolts,12.00'])).toThrow('This is not a report the opening can read')
  })
})

describe('a part of the opening with more rows than it takes', () => {
  it('says how many it has and what to export', () => {
    expect(tooManyRows('ledger.csv', 39981, OPENING_ROWS.accounts)).toBe('ledger.csv has 39,981 rows, and this part takes at most 2,000. Nothing was read. Export a report with one row for each account, bill, invoice or asset, as of the last day of the old books.')
  })
})
