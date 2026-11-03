/**
 * Cash-flow statement (Phase 9c). Two published examples, entered as entries.
 * Dells Company is CC BY 4.0 (Edwards and Hermanson, via Lumen). Chase General's
 * figures are its FY2014 Form 10-K on EDGAR (the statement and the reconciliation).
 * A disposal through the asset register (pilot fix, 2026-11-03) uses IRS
 * Publication 946's $5,100 asset, sold in its first month for $6,000.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect } from './support/db'
import { createAccount } from './support/world'
import { money, toDb } from '@/lib/exact-money'
import { cashFlow } from '@/lib/ledger/cash-flow'
import { openFiscalYear, postEntry, seedChart, type LineInput } from '@/lib/ledger/books'
import { addBankAccount, addParty, ensureControlAccounts, enterBill, recordPayment } from '@/lib/ledger/payables'
import { seedSite } from '@/lib/ledger/sites'
import { addAsset, disposeAsset } from '@/lib/costing/assets'
import { figures, streamCents, WV0661 } from '../fixtures/wv0661'

type Conn = Awaited<ReturnType<typeof connect>>
let conn: Conn

async function world(label: string) {
  const userId = await createAccount(conn, label)
  const orgId = (await conn.query(`SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0][0].current_org_id as number
  await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(orgId), String(userId)])
  await seedChart(conn as any, orgId)
  await seedSite(conn as any, orgId)
  return { userId, orgId }
}

async function idOf(orgId: number, number: string) {
  const row = (await conn.query(`SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = ?`, [orgId, number]))[0][0]
  return Number(row.account_id)
}

async function add(orgId: number, number: string, name: string, type: string, normal: string, cls: string) {
  await conn.query(
    `INSERT INTO gl_accounts (org_id, account_number, account_name, account_type, normal_balance, cash_flow_class) VALUES (?, ?, ?, ?, ?, ?)`,
    [orgId, number, name, type, normal, cls],
  )
  return idOf(orgId, number)
}

async function post(orgId: number, date: string, memo: string, lines: Array<[number, string, string]>, opening = false) {
  await postEntry(conn as any, orgId, {
    postingDate: date,
    memo,
    isOpening: opening,
    lines: lines.map(([accountId, debit, credit]) => ({ accountId, debit, credit }) as LineInput),
  })
}

async function tx(fn: () => Promise<void>) {
  await conn.beginTransaction()
  try {
    await fn()
    await conn.commit()
  } catch (e) {
    await conn.rollback().catch(() => {})
    throw e
  }
}

beforeAll(async () => {
  conn = await connect()
})
afterAll(async () => {
  await conn?.end()
})

describe('cash flow', () => {
  it('Dells Company, year ended 30 June 2015: operating 7000, investing -217000, financing 160000', async () => {
    await tx(async () => {
    const { orgId } = await world('dells')
    await openFiscalYear(conn as any, orgId, 2014)
    await openFiscalYear(conn as any, orgId, 2015)
    const cash = await idOf(orgId, '1000')
    const ar = await idOf(orgId, '1100')
    const inv = await idOf(orgId, '1200')
    const prepaid = await idOf(orgId, '1300')
    const equip = await idOf(orgId, '1500')
    const accum = await idOf(orgId, '1510')
    const ap = await idOf(orgId, '2000')
    const wagesPay = await idOf(orgId, '2200')
    const note = await idOf(orgId, '2500')
    const stock = await idOf(orgId, '3000')
    const re = await idOf(orgId, '3100')
    const sales = await idOf(orgId, '4000')
    const cogs = await idOf(orgId, '5000')
    const dep = await idOf(orgId, '5800')
    const salaries = await idOf(orgId, '6000')
    const rent = await idOf(orgId, '6100')
    const interest = await idOf(orgId, '7000')
    const tax = await idOf(orgId, '8000')
    const apic = await add(orgId, '3010', 'Paid-in capital', 'equity', 'credit', 'financing')
    const taxPay = await add(orgId, '2310', 'Income tax payable', 'liability', 'credit', 'operating_working_capital')
    const loss = await add(orgId, '7101', 'Loss on sale of equipment', 'expense', 'debit', 'gain_or_loss')
    const z = '0.00'
    await post(orgId, '2014-06-30', 'Dells opening balances, 30 June 2014', [
      [cash, '80000.00', z], [ar, '100000.00', z], [inv, '70000.00', z], [prepaid, '10000.00', z], [equip, '200000.00', z],
      [accum, z, '50000.00'], [ap, z, '40000.00'], [note, z, '50000.00'], [wagesPay, z, '20000.00'], [taxPay, z, '20000.00'],
      [stock, z, '100000.00'], [re, z, '180000.00'],
    ], true)
    await post(orgId, '2015-06-30', 'Collections', [[cash, '940000.00', z], [ar, z, '940000.00']])
    await post(orgId, '2015-06-30', 'Sales on account', [[ar, '1000000.00', z], [sales, z, '1000000.00']])
    await post(orgId, '2015-06-30', 'Purchases', [[inv, '630000.00', z], [ap, z, '630000.00']])
    await post(orgId, '2015-06-30', 'Cost of goods sold', [[cogs, '600000.00', z], [inv, z, '600000.00']])
    await post(orgId, '2015-06-30', 'Paid suppliers', [[ap, '620000.00', z], [cash, z, '620000.00']])
    await post(orgId, '2015-06-30', 'Salaries', [[salaries, '200000.00', z], [wagesPay, z, '200000.00']])
    await post(orgId, '2015-06-30', 'Paid salaries', [[wagesPay, '210000.00', z], [cash, z, '210000.00']])
    await post(orgId, '2015-06-30', 'Rent and prepaid', [[rent, '40000.00', z], [prepaid, '10000.00', z], [cash, z, '50000.00']])
    await post(orgId, '2015-06-30', 'Depreciation', [[dep, '20000.00', z], [accum, z, '20000.00']])
    await post(orgId, '2015-06-30', 'Interest', [[interest, '3000.00', z], [cash, z, '3000.00']])
    await post(orgId, '2015-06-30', 'Sold equipment', [[cash, '3000.00', z], [accum, '10000.00', z], [loss, '7000.00', z], [equip, z, '20000.00']])
    await post(orgId, '2015-06-30', 'Bought equipment', [[equip, '220000.00', z], [cash, z, '220000.00']])
    await post(orgId, '2015-06-30', 'Income tax', [[tax, '60000.00', z], [taxPay, z, '60000.00']])
    await post(orgId, '2015-06-30', 'Paid income tax', [[taxPay, '50000.00', z], [cash, z, '50000.00']])
    await post(orgId, '2015-06-30', 'Dividends', [[re, '40000.00', z], [cash, z, '40000.00']])
    await post(orgId, '2015-06-30', 'Stock issued', [[cash, '250000.00', z], [stock, z, '200000.00'], [apic, z, '50000.00']])
    await post(orgId, '2015-06-30', 'Repaid the bank note', [[note, '50000.00', z], [cash, z, '50000.00']])
    const [s] = await cashFlow(conn as any, orgId, '2014-07-01', '2015-06-30')
    expect(s).toMatchObject({
      net_income: '70000.00',
      operating: '7000.00',
      investing: '-217000.00',
      financing: '160000.00',
      net_increase: '-50000.00',
      beginning_cash: '80000.00',
      ending_cash: '30000.00',
      change_in_cash: '-50000.00',
      difference: '0.00',
      methods_differ_by: '0.00',
    })
    })
  })

  it('Chase General FY2014 10-K: operating 230410, investing -28767, financing -67772, cash 28564 to 162435', async () => {
    await tx(async () => {
    const { orgId } = await world('chase')
    await openFiscalYear(conn as any, orgId, 2013)
    await openFiscalYear(conn as any, orgId, 2014)
    const cash = await idOf(orgId, '1000')
    const ar = await idOf(orgId, '1100')
    const inv = await idOf(orgId, '1200')
    const prepaid = await idOf(orgId, '1300')
    const equip = await idOf(orgId, '1500')
    const accum = await idOf(orgId, '1510')
    const ap = await idOf(orgId, '2000')
    const accrued = await idOf(orgId, '2100')
    const note = await idOf(orgId, '2500')
    const equity = await idOf(orgId, '3000')
    const sales = await idOf(orgId, '4000')
    const dep = await idOf(orgId, '5800')
    const other = await idOf(orgId, '6400')
    const bad = await idOf(orgId, '6700')
    await conn.query(`UPDATE gl_accounts SET cash_flow_class = 'non_cash_expense' WHERE org_id = ? AND account_id = ?`, [orgId, bad])
    const allowance = await add(orgId, '1110', 'Allowance for bad debts', 'asset', 'credit', 'non_cash_expense')
    const deferredInc = await add(orgId, '2150', 'Deferred income', 'liability', 'credit', 'operating_working_capital')
    const deferredTax = await add(orgId, '1400', 'Deferred income taxes', 'asset', 'debit', 'operating_working_capital')
    const taxPay = await add(orgId, '2310', 'Income taxes payable', 'liability', 'credit', 'operating_working_capital')
    const loss = await add(orgId, '7101', 'Loss on sale of equipment', 'expense', 'debit', 'gain_or_loss')
    const loc = await add(orgId, '2410', 'Line of credit', 'liability', 'credit', 'financing')
    const z = '0.00'
    await post(orgId, '2013-06-30', 'Chase opening cash, 30 June 2013', [[cash, '28564.00', z], [equity, z, '28564.00']], true)
    await post(orgId, '2014-06-30', 'Collections and other operating cash', [[cash, '230410.00', z], [sales, z, '230410.00']])
    await post(orgId, '2014-06-30', 'Depreciation and amortization', [[dep, '87454.00', z], [accum, z, '87454.00']])
    await post(orgId, '2014-06-30', 'Allowance for bad debts', [[bad, '1713.00', z], [allowance, z, '1713.00']])
    await post(orgId, '2014-06-30', 'Loss on equipment, no proceeds', [[loss, '93.00', z], [equip, z, '93.00']])
    await post(orgId, '2014-06-30', 'Working capital, from the reconciliation', [
      [other, '90882.00', z], [ar, '13814.00', z], [prepaid, '6819.00', z], [ap, '14651.00', z], [deferredInc, '1299.00', z], [deferredTax, '14981.00', z],
      [inv, z, '13322.00'], [accrued, z, '111632.00'], [taxPay, z, '17492.00'],
    ])
    await post(orgId, '2014-06-30', 'Purchases of property and equipment', [[equip, '28767.00', z], [cash, z, '28767.00']])
    await post(orgId, '2014-06-30', 'Line of credit drawn', [[cash, '290000.00', z], [loc, z, '290000.00']])
    await post(orgId, '2014-06-30', 'Line of credit repaid', [[loc, '290000.00', z], [cash, z, '290000.00']])
    await post(orgId, '2014-06-30', 'Principal payments on notes payable', [[note, '67772.00', z], [cash, z, '67772.00']])
    const [s] = await cashFlow(conn as any, orgId, '2013-07-01', '2014-06-30')
    expect(s).toMatchObject({
      net_income: '50268.00',
      operating: '230410.00',
      investing: '-28767.00',
      financing: '-67772.00',
      net_increase: '133871.00',
      beginning_cash: '28564.00',
      ending_cash: '162435.00',
      difference: '0.00',
      methods_differ_by: '0.00',
    })
    })
  })

  it("WV0661's unpaid utility bills and unpaid sale move working capital, and cash does not move", async () => {
    await tx(async () => {
      const { userId, orgId } = await world('wv0661')
      await openFiscalYear(conn as any, orgId, 2024)
      await ensureControlAccounts(conn as any, orgId)
      const vendor = (await addParty(conn as any, orgId, 'vendor', { name: 'Imaginary Power & Light' })).id
      const dollars = (cents: number) => (cents / 100).toFixed(2)
      const sales = WV0661.plant.salesCents.value!
      const electricity = figures(WV0661).electricityCents
      const gas = figures(WV0661).gasCents
      await enterBill(conn as any, orgId, userId, {
        vendor_id: vendor, bill_number: 'WV0661 FY2024 electricity', bill_date: '2024-12-31', memo: 'Annual totals from DOE ITAC WV0661',
        lines: [
          { account_id: await idOf(orgId, '5200'), amount: dollars(streamCents(WV0661, 'EC')!) },
          { account_id: await idOf(orgId, '5210'), amount: dollars(streamCents(WV0661, 'ED')!) },
          { account_id: await idOf(orgId, '5220'), amount: dollars(streamCents(WV0661, 'EF')!) },
        ],
      })
      await enterBill(conn as any, orgId, userId, {
        vendor_id: vendor, bill_number: 'WV0661 FY2024 gas', bill_date: '2024-12-31',
        lines: [{ account_id: await idOf(orgId, '5300'), amount: dollars(gas) }],
      })
      await post(orgId, '2024-12-31', 'WV0661 annual sales (DOE ITAC, FY2024)', [
        [await idOf(orgId, '1100'), dollars(sales), '0.00'],
        [await idOf(orgId, '4000'), '0.00', dollars(sales)],
      ])
      const [s] = await cashFlow(conn as any, orgId, '2024-01-01', '2024-12-31')
      const netIncome = toDb(money(dollars(sales))!.minus(money(dollars(electricity))!).minus(money(dollars(gas))!), 2)!
      expect(s).toMatchObject({
        net_income: netIncome,
        operating: '0.00',
        investing: '0.00',
        financing: '0.00',
        direct_operating: '0.00',
        direct_investing: '0.00',
        direct_financing: '0.00',
        change_in_cash: '0.00',
        difference: '0.00',
        methods_differ_by: '0.00',
        working_capital: toDb(money(netIncome)!.neg(), 2),
        unclassified: [],
      })
    })
  })

  it('an expense paid in cash but classed as investing makes the direct and indirect methods disagree', async () => {
    await tx(async () => {
      const { orgId } = await world('wrong-class')
      await openFiscalYear(conn as any, orgId, 2024)
      const rent = await idOf(orgId, '6100')
      await conn.query(`UPDATE gl_accounts SET cash_flow_class = 'investing' WHERE org_id = ? AND account_id = ?`, [orgId, rent])
      await post(orgId, '2024-06-30', 'Rent paid, classed as investing', [
        [rent, '100.00', '0.00'],
        [await idOf(orgId, '1000'), '0.00', '100.00'],
      ])
      const [s] = await cashFlow(conn as any, orgId, '2024-01-01', '2024-12-31')
      expect(s).toMatchObject({
        net_income: '-100.00',
        operating: '-100.00',
        investing: '-100.00',
        direct_operating: '0.00',
        change_in_cash: '-100.00',
        methods_differ_by: '-100.00',
        difference: '-100.00',
      })
    })
  })

  it('a payment allocated to the expense bill, while the equipment bill stays unpaid, makes the methods disagree', async () => {
    await tx(async () => {
      const { userId, orgId } = await world('wrong-bill')
      await openFiscalYear(conn as any, orgId, 2024)
      await ensureControlAccounts(conn as any, orgId)
      const vendor = (await addParty(conn as any, orgId, 'vendor', { name: 'Plant supplier' })).id
      const bank = (await addBankAccount(conn as any, orgId, { account_name: 'Checking', gl_account_id: await idOf(orgId, '1000') })).bank_account_id
      await enterBill(conn as any, orgId, userId, {
        vendor_id: vendor, bill_number: 'EQ-1', bill_date: '2024-06-01',
        lines: [{ account_id: await idOf(orgId, '1500'), amount: '80.00', description: 'Equipment' }],
      })
      const rent = await enterBill(conn as any, orgId, userId, {
        vendor_id: vendor, bill_number: 'RENT-1', bill_date: '2024-06-01',
        lines: [{ account_id: await idOf(orgId, '6100'), amount: '80.00', description: 'Rent' }],
      })
      await recordPayment(conn as any, orgId, userId, {
        direction: 'out', vendor_id: vendor, bank_account_id: bank, payment_date: '2024-06-30', amount: '80.00',
        allocations: [{ bill_id: rent, amount: '80.00' }],
      })
      const [s] = await cashFlow(conn as any, orgId, '2024-01-01', '2024-12-31')
      expect(s).toMatchObject({
        operating: '0.00',
        direct_operating: '-80.00',
        investing: '0.00',
        change_in_cash: '-80.00',
        methods_differ_by: '80.00',
        difference: '80.00',
      })
    })
  })

  it('the same payment allocated to the equipment bill is an investing outflow, and the methods agree', async () => {
    await tx(async () => {
      const { userId, orgId } = await world('right-bill')
      await openFiscalYear(conn as any, orgId, 2024)
      await ensureControlAccounts(conn as any, orgId)
      const vendor = (await addParty(conn as any, orgId, 'vendor', { name: 'Plant supplier' })).id
      const bank = (await addBankAccount(conn as any, orgId, { account_name: 'Checking', gl_account_id: await idOf(orgId, '1000') })).bank_account_id
      const equipment = await enterBill(conn as any, orgId, userId, {
        vendor_id: vendor, bill_number: 'EQ-1', bill_date: '2024-06-01',
        lines: [{ account_id: await idOf(orgId, '1500'), amount: '80.00', description: 'Equipment' }],
      })
      await enterBill(conn as any, orgId, userId, {
        vendor_id: vendor, bill_number: 'RENT-1', bill_date: '2024-06-01',
        lines: [{ account_id: await idOf(orgId, '6100'), amount: '80.00', description: 'Rent' }],
      })
      await recordPayment(conn as any, orgId, userId, {
        direction: 'out', vendor_id: vendor, bank_account_id: bank, payment_date: '2024-06-30', amount: '80.00',
        allocations: [{ bill_id: equipment, amount: '80.00' }],
      })
      const [s] = await cashFlow(conn as any, orgId, '2024-01-01', '2024-12-31')
      expect(s).toMatchObject({
        operating: '0.00',
        direct_operating: '0.00',
        investing: '-80.00',
        direct_investing: '-80.00',
        change_in_cash: '-80.00',
        methods_differ_by: '0.00',
        difference: '0.00',
      })
    })
  })

  it("an asset sold at a gain through the register: the gain leaves operating cash, the proceeds are investing, and the methods agree", async () => {
    await tx(async () => {
      const { orgId, userId } = await world('disposal-gain')
      await openFiscalYear(conn as any, orgId, 2024)
      const cash = await idOf(orgId, '1000')
      const equipment = await idOf(orgId, '1500')
      await post(orgId, '2024-01-01', 'Bought the asset (IRS Publication 946, $5,100)', [[equipment, '5100.00', '0.00'], [cash, '0.00', '5100.00']])
      const assetId = await addAsset(conn as any, orgId, userId, {
        asset_name: 'IRS Publication 946 asset', acquired_on: '2024-01-01', cost: '5100.00', method: 'straight_line', life_months: 204,
      })
      const out = await disposeAsset(conn as any, orgId, assetId, { disposed_on: '2024-01-15', proceeds: '6000.00', proceeds_account_id: cash })
      expect(out).toHaveProperty('gain')
      const [s] = await cashFlow(conn as any, orgId, '2024-01-01', '2024-12-31')
      expect(s).toMatchObject({ operating: '0.00', investing: '900.00', financing: '0.00', change_in_cash: '900.00', methods_differ_by: '0.00', difference: '0.00' })
    })
  })
})

