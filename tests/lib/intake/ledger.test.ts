/**
 * T9: a ledger dropped on Records (lib/intake/ledger.ts). The small tables here are made up for these checks; the real
 * one is the State of Oklahoma's (docs/testing/v2-sprint/T9.md), read when LEDGER_DATA names the folder
 * scripts/ledger/fetch.sh fills, against the hand answer committed before the reader was written.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { answer, intake, MemoryAnswers } from '@/lib/intake'
import { ledgerAmount, ledgerRoles } from '@/lib/intake/ledger'
import { readSpend } from '@/lib/intake/read'
import { proposeKind, proposeRoles } from '@/lib/intake/rules'
import { profile, toTable } from '@/lib/intake/table'

const table = (csv: string) => toTable(Buffer.from(csv, 'utf8'), 'made-up.csv')
/** A file dropped, and its columns confirmed as proposed. */
async function read(buf: Buffer, name = 'made-up.csv') {
  const memory = new MemoryAnswers()
  const ctx = () => ({ company: 'c', memory, kept: new Set<string>() })
  const first = await intake(buf, name, ctx())
  const q = first.asked.find((x) => x.code === 'confirm_columns')
  if (q) answer(ctx(), first, { confirm_columns: q.proposed })
  return { first, r: q ? await intake(buf, name, ctx()) : first }
}
const csv = (s: string) => read(Buffer.from(s, 'utf8'))
const roles = (t: ReturnType<typeof table>) => Object.fromEntries(Object.entries(ledgerRoles(t) ?? {}).map(([h, p]) => [h, p.value]))

describe('an amount as a ledger writes it', () => {
  it('is exact, whatever sign it carries', () => {
    const said = ['1,234.50', '(12.00)', '12.00-', '-$3.20', '$-3.20', '12.00 CR', '12.00 DR', '.5', '-57125368.62000000000000000000000000000000000000000000', '1234.5600000000001']
    expect(said.map((s) => ledgerAmount(s)!.toFixed())).toEqual(['1234.5', '-12', '-12', '-3.2', '-3.2', '-12', '12', '0.5', '-57125368.62', '1234.56'])
    expect([ledgerAmount(''), ledgerAmount(' '), ledgerAmount('-')]).toEqual([null, null, null])
    expect(['n/a', '1.234,56', '1.2E+05', '12,34'].map(ledgerAmount)).toEqual([undefined, undefined, undefined, undefined])
  })
})

const SIGNED = [
  'BUSINESS_UNIT,LEDGER,FISCAL_YEAR,FUND_CODE,FUNDDESCR,ACCOUNT,ACCTDESCR,POSTED_TOTAL_AMT',
  '100,ACTUALS,2024.000,10,General,1000,Cash,500.10000',
  '100,ACTUALS,2024.000,10,General,4000,Fees,-500.10000',
  '100,ACTUALS,2024.000,20,Roads,1000,Cash,-75.00000',
  '100,ACTUALS,2024.000,20,Roads,5000,Gravel,80.25000',
  '200,ACTUALS,2024.000,30,Water,5000,Gravel,40.00000',
  '200,ACTUALS,2024.000,30,Water,1000,Cash,-40.00000',
].join('\n')

describe('a ledger of signed amounts', () => {
  it('is a ledger by its headers and its two sides: account, fund, business unit and year, each with its role', async () => {
    const { first } = await csv(SIGNED)
    expect(first.kind.value).toBe('spend_by_account')
    expect(first.status).toBe('held')
    expect(Object.fromEntries(Object.entries(first.roles).map(([h, p]) => [h, p.value]))).toEqual({
      BUSINESS_UNIT: 'entity', FISCAL_YEAR: 'year', FUND_CODE: 'fund', FUNDDESCR: 'fund_name', ACCOUNT: 'account', ACCTDESCR: 'account_name', POSTED_TOTAL_AMT: 'amount',
    })
  })
  it('gives each account once, debit less credit, and names the fund that does not balance and by how much', async () => {
    const { r } = await csv(SIGNED)
    expect(r.read.lines.map((l) => [l.fields.account, l.fields.name, l.fields.amount, l.fields.rows])).toEqual([['1000', 'Cash', 385.1, 3], ['4000', 'Fees', -500.1, 1], ['5000', 'Gravel', 120.25, 2]])
    expect(r.read.lines[0].fields).toMatchObject({ period_start: '2024-01-01', period_end: '2024-12-31' })
    expect(r.read.ledger).toMatchObject({ rows: 6, debits: '620.35', credits: '615.10', difference: '5.25', signed: true })
    expect(r.read.ledger!.by).toEqual([
      { what: 'fund', count: 3, out: 1, list: [{ code: '20', name: 'Roads', rows: 2, debits: '80.25', credits: '75.00', difference: '5.25', row: 4 }] },
      { what: 'business unit', count: 2, out: 1, list: [{ code: '100', name: '', rows: 4, debits: '580.35', credits: '575.10', difference: '5.25', row: 2 }] },
    ])
    expect(r.read.flags).toEqual([{ code: 'does_not_balance', text: 'Debits are $620.35 and credits $615.10: $5.25 more debits.' }])
    expect(r.read.notes).toEqual(['6 ledger rows summed by account into 3 accounts', 'The file gives a fiscal year, 2024, and no dates, so its rows are put in 2024'])
  })
  it('says so when the whole balances and a fund does not', async () => {
    const { r } = await csv(SIGNED.replace('80.25000', '75.00000').replace('30,Water,5000,Gravel,40.0', '31,Sewer,5000,Gravel,40.0'))
    expect(r.read.ledger).toMatchObject({ difference: '0.00' })
    expect(r.read.flags).toEqual([])
    expect(r.read.ledger!.by[0]).toMatchObject({ what: 'fund', count: 4, out: 2 })
  })
  it('is not a ledger when it has one side: a list of spending with a refund does not have to balance', () => {
    const spend = SIGNED.split('\n').map((l) => l.replace(/,-(\d)/, ',$1')).join('\n').replace(',40.00000\n', ',-40.00000\n')
    expect(ledgerRoles(table(spend))).toBeNull()
  })
  it('adds 0.10 thirty thousand times to 3,000.00 exactly', async () => {
    const rows = Array.from({ length: 30000 }, (_, i) => `ACTUALS,${i % 2 ? '5000,-0.10' : '1000,0.10'}`)
    const { r } = await csv(['LEDGER,ACCOUNT,AMOUNT', ...rows, 'ACTUALS,1000,0.01'].join('\n'))
    expect(r.read.ledger).toMatchObject({ rows: 30001, debits: '1500.01', credits: '1500.00', difference: '0.01' })
  })
})

describe('a trial balance and a journal with debit and credit columns', () => {
  const TB = ['Acct No,Acct Name,Debit Amount,Credit Amount', '1000,Cash,"1,500.00",', '2000,Payables,,(20.00)', '3000,Equity,,"1,000.00"', '4000,Sales,,520.00'].join('\n')
  it('balances to the cent, a credit in brackets taking away', async () => {
    const { r } = await csv(TB)
    expect(r.read.ledger).toMatchObject({ rows: 4, debits: '1500.00', credits: '1500.00', difference: '0.00', signed: false, by: [] })
    expect(r.read.flags).toEqual([])
    expect(r.read.lines.map((l) => l.fields.amount)).toEqual([1500, 20, -1000, -520])
  })
  it('names a line that is the whole difference, or half of it', async () => {
    const lost = await csv(TB.replace('\n4000,Sales,,520.00', '\n4000,Sales,520.00,'))
    expect(lost.r.read.ledger).toMatchObject({ difference: '1040.00', hints: [{ row: 5, account: '4000 Sales', amount: '520.00', half: true }] })
    const one = await csv(`${TB}\n5000,Rent,35.00,`)
    expect(one.r.read.ledger!.hints).toEqual([{ row: 6, account: '5000 Rent', amount: '35.00', half: false }])
  })
  it("checks the file's own total row, and never counts it", async () => {
    expect((await csv(`${TB}\n,TOTAL,"1,500.00","1,500.00"`)).r.read).toMatchObject({ flags: [], ledger: { debits: '1500.00' } })
    const off = await csv(`${TB}\n,Total,"1,500.00","1,499.99"`)
    expect(off.r.read.flags).toEqual([{ code: 'total_off', text: 'The total on row 6 gives debits $1,500.00 and credits $1,499.99; the rows come to $1,500.00 and $1,500.00.' }])
  })
  it('names a row whose amount does not read, and a row with no account', async () => {
    const { r } = await csv(`${TB}\n6000,Freight,12 or so,\n,,7.00,7.00`)
    expect(r.read.ledger).toMatchObject({ unread: [{ row: 6, said: '12 or so' }], noAccount: [7], difference: '0.00' })
    expect(r.read.flags.map((f) => f.code)).toEqual(['amount_not_read', 'no_account'])
  })
  it('names a row whose one signed amount does not read', async () => {
    const { r } = await csv(`${SIGNED}\n100,ACTUALS,2024.000,10,General,4000,Fees,about 9`)
    expect(r.read.ledger!.unread).toEqual([{ row: SIGNED.split('\n').length + 1, said: 'about 9' }])
    expect(r.read.flags.map((f) => f.code)).toContain('amount_not_read')
  })
  it('reads credits written with a minus sign as credits, when every one of them is, and says so', async () => {
    const { r } = await csv('Account,Debit,Credit\nRent,90.00,\nRefunds,-5.00,\nCash,,-60.00\nFees,,-20.00')
    expect(r.read.ledger).toMatchObject({ debits: '85.00', credits: '80.00', difference: '5.00' })
    expect(r.read.lines.map((l) => [l.fields.account, l.fields.amount])).toEqual([['Rent', 90], ['Refunds', -5], ['Cash', -60], ['Fees', -20]])
    expect(r.read.notes).toContain('Every credit in the file has a minus sign: read as credits')
  })
  it('takes one minus sign among the credits as it stands: a credit taken back', async () => {
    const { r } = await csv('Account,Debit,Credit\nRent,90.00,\nCash,,-10.00\nFees,,100.00')
    expect(r.read.ledger).toMatchObject({ debits: '90.00', credits: '90.00', difference: '0.00' })
    expect(r.read.notes ?? []).not.toContain('Every credit in the file has a minus sign: read as credits')
  })
  it('takes the fund from the column that has one, not from an empty one', async () => {
    const { r } = await csv('Fund,Account,Group fund,Debit,Credit\n,Rent,Roads,90.00,\n,Cash,Roads,,90.00\n,Rent,Water,7.00,\n,Cash,Water,,6.00')
    expect(r.read.ledger!.by).toMatchObject([{ what: 'fund', count: 2, out: 1, list: [{ code: 'Water', difference: '1.00' }] }])
  })
  it('names the journal entry that does not balance, its rows under it with the entry said once', async () => {
    const { r } = await csv(['Date,Journal ID,Account,Debit,Credit', '2024-03-01,JE-1,Rent,90.00,', ',,Cash,,90.00', '2024-03-02,JE-2,Wages,50.00,', ',,Cash,,49.00'].join('\n'))
    expect(r.read.ledger!.by).toEqual([{ what: 'journal entry', count: 2, out: 1, list: [{ code: 'JE-2', name: '', rows: 2, debits: '50.00', credits: '49.00', difference: '1.00', row: 4 }] }])
  })
  it("takes the account and the fund from headers with more words than the usual ones, when nothing else is named so", () => {
    expect(roles(table('Posting account,Refund code,Fund group code,Debit,Credit\n10,x,1,5.00,\n20,x,1,,5.00'))).toEqual({ 'Posting account': 'account', 'Fund group code': 'fund', Debit: 'debit', Credit: 'credit' })
  })
})

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '../corpus')
const ODOO = path.join(CORPUS, 'erp-odoo/journal_items.csv')
describe.skipIf(!existsSync(ODOO))("Odoo's journal, read before this reader", () => {
  it('reads as it did in every field, and its debits equal its credits', async () => {
    const buf = readFileSync(ODOO), t = toTable(buf, 'journal_items.csv')
    const kind = proposeKind(t, profile(t))
    const { ledger, ...now } = (await intake(buf, 'journal_items.csv', { company: 'c', memory: new MemoryAnswers(), kept: new Set() })).read
    expect(now).toEqual(readSpend(t, proposeRoles(t, profile(t), kind.value), 'journal_items.csv'))
    expect(ledger).toMatchObject({ rows: 67, debits: '233541.74', credits: '233541.74', difference: '0.00' })
    expect(ledger!.by).toEqual([{ what: 'journal entry', count: ledger!.by[0].count, out: 0, list: [] }])
  })
})

const OKLAHOMA = process.env.LEDGER_DATA ? path.join(process.env.LEDGER_DATA, 'open/ledger_fy22_qtr4.csv') : ''
describe.skipIf(!OKLAHOMA || !existsSync(OKLAHOMA))("the State of Oklahoma's general ledger, against the hand answer", () => {
  it('gives every account, debits, credits and the difference to the cent', { timeout: 120_000 }, async () => {
    const { r } = await read(readFileSync(OKLAHOMA), 'ledger_fy22_qtr4.csv')
    expect(r.read.ledger).toMatchObject({ rows: 39981, debits: '3086559864.49', credits: '3080682784.36', difference: '5877080.13', unread: [], noAccount: [] })
    expect(r.read.ledger!.by.map((b) => [b.what, b.count, b.out])).toEqual([['fund', 28, 19], ['agency', 164, 143]])
    const hand = toTable(readFileSync(path.resolve(process.cwd(), 'docs/testing/v2-sprint/T9-oklahoma-by-account.csv')), 'hand.csv').rows.map((x) => x.cells)
    const by = new Map(r.read.lines.map((l) => [String(l.fields.account), l.fields]))
    expect(by.size).toBe(582)
    expect(hand.filter((h) => by.get(h.ACCOUNT)?.amount !== Number(h.difference) || by.get(h.ACCOUNT)?.rows !== Number(h.rows)).map((h) => h.ACCOUNT)).toEqual([])
  })
})
