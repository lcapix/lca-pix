/**
 * The carbon minimum (pilot step 4; Phase 12.0, 12.1, 12.3), against
 * Postgres, on WV0661's real record (DOE ITAC, FY2024): 466,871 kWh in RFC
 * West and 3,845 MMBtu of gas, as in tests/db/carbon.test.ts.
 *
 *   location-based  466,871 kWh at eGRID2023 RFCW                 = 193,969.293 kg
 *   market-based    466,871 kWh at the Green-e 2025 RFCW residual
 *                   mix, 917.7836884 lb CO2/MWh x 0.45359237 kg/lb = see below, by decimal
 *
 * Rule checks that need a certificate, a refuse ton or a gallon use probes
 * named as such, never a plant record: a certificate claimed twice, one
 * generated outside the reporting year; one short ton of mixed municipal
 * solid waste at the EPA Hub 2025 Table 9 landfill factor (0.58 t CO2e per
 * short ton, AR4); one gallon of fuel oil No. 2 against the Hub's own
 * per-gallon figure (Table 1: 0.138 MMBtu, 10.21 kg CO2).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { money, toDb } from '@/lib/exact-money'
import { openFiscalYear, seedChart } from '@/lib/ledger/books'
import { seedSite } from '@/lib/ledger/sites'
import { addParty, enterBill, ensureControlAccounts } from '@/lib/ledger/payables'
import { enterUtilityBill } from '@/lib/ledger/utility-bills'
import { addFactor, addInstrument, endFactor, facilityInventory, factors, pick, runEmissions } from '@/lib/carbon/emissions'
import { setSpendMap, spendMap } from '@/lib/carbon/spend'
import { ghgInventory } from '@/lib/exports/ghg-inventory'
import { keepAndHold, approveDraft, editDraft, getDraft } from '@/lib/books/drafts'
import { streamCents, WV0661 } from '../fixtures/wv0661'

type Conn = Awaited<ReturnType<typeof connect>>
let conn: Conn
let userId: number
let orgId: number
let facility: number
const acct: Record<string, number> = {}

async function inBooks<T>(fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction()
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(orgId), String(userId)])
    const out = await fn()
    await conn.commit()
    return out
  } catch (e) {
    await conn.rollback().catch(() => {})
    throw e
  }
}
const c = () => conn as any
const dollars = (v: number | null) => (Number(v) / 100).toFixed(2)
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!
const YEAR = { from: '2024-01-01', to: '2024-12-31' }
const RESIDUAL = money('466871')!.times(money('917.7836884')!).times(money('0.45359237')!).div(1000)

beforeAll(async () => {
  conn = await connect()
  userId = await createAccount(conn, 'carbon-minimum')
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id
  await inBooks(async () => {
    await seedChart(c(), orgId)
    await seedSite(c(), orgId)
    await ensureControlAccounts(c(), orgId)
    await openFiscalYear(c(), orgId, 2017)
    await openFiscalYear(c(), orgId, 2024)
  })
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id
  facility = (await rows(conn, `SELECT facility_id FROM cost_centers WHERE org_id = ? AND code = 'GEN'`, [orgId]))[0].facility_id
  await conn.query(`UPDATE facilities SET region_code = 'RFCW' WHERE facility_id = ? AND org_id = ?`, [facility, orgId])
  await inBooks(async () => {
    const utility = (await addParty(c(), orgId, 'vendor', { name: 'Electric and gas utility (ITAC does not name it)' })).id
    const meter = async (kind: string, unit: string) =>
      Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [orgId, facility, kind, unit]))[0] as any).insertId)
    await enterUtilityBill(c(), orgId, userId, {
      vendor_id: utility, meter_id: await meter('electricity', 'kWh'), bill_number: 'WV0661 electricity', bill_date: '2024-12-31',
      lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' }],
    })
    await enterUtilityBill(c(), orgId, userId, {
      vendor_id: utility, meter_id: await meter('naturalGas', 'MMBtu'), bill_number: 'WV0661 gas', bill_date: '2024-12-31',
      lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' }],
    })
    await runEmissions(c(), orgId, userId, { period_from: YEAR.from, period_to: YEAR.to })
  })
})

afterAll(async () => {
  await conn?.end()
})

describe('scope 2, both ways (12.1)', () => {
  it("WV0661's 466,871 kWh: location-based at eGRID's RFCW, market-based at Green-e's RFCW residual mix, both in the export", async () => {
    const inv = await inBooks(() => facilityInventory(c(), orgId, YEAR))
    expect(inv.scope_2_location_based.kg_co2e).toBe('193969.293')
    expect(inv.scope_2_market_based.kg_co2e).toBe(toDb(RESIDUAL.toDecimalPlaces(3), 3))
    expect(inv.scope_2_market_based.by_facility[0]).toMatchObject({ region: 'RFCW', kwh: '466871.000', instruments: [], flags: [], rest: { basis: 'residual mix' } })
    expect(inv.scope_2_market_based.by_facility[0].rest!.source).toMatch(/^Green-e 2025 .*RFCW 917\.7836884 lb CO2\/MWh/)
    const out = await inBooks(() => ghgInventory(c(), orgId, { ...YEAR, consolidation: 'operational control' }))
    expect(out.scope_2.market_based.t_co2e).toBe(toDb(RESIDUAL.toDecimalPlaces(3).div(1000), 6))
  })

  it('a certificate is claimed once; one generated outside the year is listed with why, and counts nothing (rule probes)', async () => {
    const probe = { facility_id: facility, kind: 'certificate' as const, registry: 'PJM-GATS', mwh: '100', co2e_kg_per_mwh: '0', generation_country: 'US', retired_on: '2024-12-31', retired_for_plant: true, period_from: YEAR.from, period_to: YEAR.to, source: 'rule probe, not a record' }
    await inBooks(() => addInstrument(c(), orgId, userId, { ...probe, certificate_id: 'probe-1', generation_year: 2024 }))
    await expect(inBooks(() => addInstrument(c(), orgId, userId, { ...probe, certificate_id: 'probe-1', generation_year: 2024 }))).rejects.toThrow()
    await inBooks(() => addInstrument(c(), orgId, userId, { ...probe, certificate_id: 'probe-2', generation_year: 2021 }))
    const f = (await inBooks(() => facilityInventory(c(), orgId, YEAR))).scope_2_market_based.by_facility[0]
    expect(f.instruments.map((i) => [i.certificate_id, i.kwh_used, i.problems])).toEqual([
      ['probe-1', '100000.000', []],
      ['probe-2', '0.000', ['generated in 2021, outside the reporting year 2024']],
    ])
    // 100 MWh at 0 kg; the rest of WV0661's kWh at the residual mix.
    const rest = money('366871')!.times(money('917.7836884')!).times(money('0.45359237')!).div(1000)
    expect(f.kg_co2e).toBe(toDb(rest.toDecimalPlaces(3), 3))
    await conn.query(`DELETE FROM scope2_instruments WHERE org_id = ?`, [orgId])
  })
})

describe('what was wrong (12.0)', () => {
  it("eGRID's RFCW factor ends on a day and a newer one takes over the next; the history keeps why", async () => {
    const all = await inBooks(() => factors(c(), orgId))
    const rfcw = all.find((f) => f.basis === 'location' && f.activity === 'electricity' && f.region_code === 'RFCW')!
    await expect(
      inBooks(() => addFactor(c(), orgId, { activity: 'electricity', scope: 2, region_code: 'RFCW', unit: 'kWh', co2_kg: '0.41', valid_from: '2025-01-01', source: 'overlap probe' })),
    ).rejects.toThrow(/already in force/)
    await inBooks(() => endFactor(c(), orgId, userId, rfcw.factor_id, { valid_to: '2024-12-31', reason: 'a newer eGRID edition takes over' }))
    // The same published RFCW rate again, from 2025: the window now lets it in.
    const g = (rfcw as any).gases
    await inBooks(() =>
      addFactor(c(), orgId, { activity: 'electricity', scope: 2, region_code: 'RFCW', unit: 'kWh', co2_kg: g.co2_kg, ch4_kg: g.ch4_kg, n2o_kg: g.n2o_kg, valid_from: '2025-01-01', source: rfcw.source }),
    )
    const [ev] = await rows(conn, `SELECT reason, details FROM books_events WHERE org_id = ? AND action = 'factor.ended'`, [orgId])
    expect(ev.reason).toBe('a newer eGRID edition takes over')
  })

  it("a fuel oil No. 2 meter is scope 1, and a gallon is the Hub's 10.21 kg CO2", async () => {
    await inBooks(() => conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, 'fuelOil2', 'gal')`, [orgId, facility]))
    const all = await inBooks(() => factors(c(), orgId))
    const got = pick(all, { activity: 'fuelOil2', region: 'RFCW', unit: 'gal', day: '2024-06-30' })
    if ('reason' in got) throw new Error(got.reason)
    expect(got.factor.scope).toBe(1)
    const co2PerGal = got.qtyFactor(money(1)!).times(money((got.factor as any).gases.co2_kg)!)
    expect(toDb(co2PerGal, 2)).toBe('10.21')
  })

  it("a refuse bill's carbon is scope 3 category 5 in the inventory and the export (probe: one short ton of mixed MSW, landfilled)", async () => {
    await inBooks(async () => {
      await addFactor(c(), orgId, {
        activity: 'refuse', scope: 3, scope3_category: 5, unit: 'short ton', co2e_kg: '580', valid_from: '2024-01-01', gwp_set: 'AR4',
        source: 'EPA GHG Emission Factors Hub 2025, Table 9: Mixed MSW, landfilled (0.58 t CO2e per short ton)',
      })
      const hauler = (await addParty(c(), orgId, 'vendor', { name: 'Refuse probe' })).id
      const m = Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, 'refuse', 'short ton')`, [orgId, facility]))[0] as any).insertId)
      await enterUtilityBill(c(), orgId, userId, {
        vendor_id: hauler, meter_id: m, bill_number: 'refuse probe', bill_date: '2024-12-31', estimated_read: false,
        lines: [{ charge_type: 'energy', amount: '1.00', quantity: 1, unit: 'short ton', description: 'rule probe, not a record' }],
      })
      await runEmissions(c(), orgId, userId, { period_from: YEAR.from, period_to: YEAR.to })
    })
    const inv = await inBooks(() => facilityInventory(c(), orgId, YEAR))
    expect(inv.scope_3.category_5_waste.kg_co2e).toBe('580.000')
    const out = await inBooks(() => ghgInventory(c(), orgId, { ...YEAR, consolidation: 'operational control' }))
    expect(out.scope_3.category_5_waste_t_co2e).toBe('0.580000')
  })
})

describe('category 1 from spend (12.3)', () => {
  it('an account is mapped to a NAICS code; a bill in euros is listed as uncounted, never converted without a rate', async () => {
    await inBooks(() => setSpendMap(c(), orgId, userId, { account_id: acct['5000'], naics_code: '325180' }))
    const map = await inBooks(() => spendMap(c(), orgId, { q: 'inorganic chemical' }))
    expect(map.accounts.find((a) => a.account_number === '5000')).toMatchObject({ naics_code: '325180' })
    expect(map.matches.some((m) => m.naics_code === '325180')).toBe(true)
    await expect(inBooks(() => setSpendMap(c(), orgId, userId, { account_id: acct['1000'], naics_code: '325180' }))).rejects.toThrow(/expense account/)
    // Peppol BIS Billing 3.0's base-example, approved onto 5000.
    await inBooks(async () => {
      const vendor = (await addParty(c(), orgId, 'vendor', { name: 'SupplierTradingName Ltd.', tax_id: 'GB1232434' })).id
      const kept = await keepAndHold(c(), orgId, userId, { name: 'base-example.xml', bytes: readFileSync(path.join(process.cwd(), 'tests/fixtures/standards/peppol/base-example.xml')) })
      const d = (await getDraft(c(), orgId, kept.draft!.draft_id))!
      await editDraft(c(), orgId, userId, d.draft_id, { vendor_id: vendor, lines: d.lines.map((l) => ({ line_id: l.line_id, description: l.description, amount: l.amount!, account_id: acct['5000'] })) })
      await approveDraft(c(), orgId, userId, d.draft_id)
    })
    const run = await inBooks(() => runEmissions(c(), orgId, userId, { period_from: '2017-01-01', period_to: '2017-12-31' }))
    expect(run.posted).toEqual([])
    expect(run.uncounted.length).toBe(4)
    expect(run.uncounted.every((u) => u.reason === 'in EUR: the spend factors are per US dollar, and these books keep no exchange rates')).toBe(true)
  })
  it("G3-2: maintenance and repairs starts at its default industry, so a confirmed purchase counts at once; a person's choice wins, and taking it off goes back", async () => {
    const map = await inBooks(() => spendMap(c(), orgId))
    expect(map.accounts.find((a) => a.account_number === '5700')).toMatchObject({
      naics_code: '811310', is_default: true, default_naics: '811310', kg_co2e_per_usd_2022: '0.136000',
      naics_title: 'Commercial and Industrial Machinery and Equipment (except Automotive and Electronic) Repair and Maintenance',
    })
    // An account whose name is several industries has none: listed, never guessed.
    expect(map.accounts.find((a) => a.account_number === '6400')).toMatchObject({ naics_code: null, default_naics: null, is_default: false })
    // The Grainger invoice of the Stage 3 gate (its amount and date only), on 5700, with no meter and no item factor.
    const grainger = await inBooks(async () => (await addParty(c(), orgId, 'vendor', { name: 'Grainger' })).id)
    const bill = await inBooks(() => enterBill(c(), orgId, userId, { vendor_id: grainger, bill_number: 'Grainger invoice', bill_date: '2025-04-24', lines: [{ account_id: acct['5700'], amount: '439.55', description: 'maintenance supplies' }] }, undefined, undefined, { ledger: false }))
    const [line] = await rows(conn, `SELECT bill_line_id FROM bill_lines WHERE bill_id = ?`, [bill])
    const cpi = Object.fromEntries((await rows(conn, `SELECT year, value::text AS value FROM price_indexes WHERE series_id = 'CUUR0000SA0' AND year IN (2022, 2025)`)).map((r) => [Number(r.year), money(r.value)!]))
    const usd2022 = money('439.55')!.times(cpi[2022]).div(cpi[2025])
    const run = await inBooks(() => runEmissions(c(), orgId, userId, { period_from: '2025-01-01', period_to: '2025-12-31' }))
    const mine = run.posted.filter((p: any) => p.bill_line_id === Number(line.bill_line_id))
    expect(mine.map((p: any) => [p.activity, p.scope, p.kg_co2e])).toEqual([['spend:811310', 3, toDb(usd2022.toDecimalPlaces(6).times('0.136').toDecimalPlaces(3), 3)]])
    const [posting] = await rows(conn, `SELECT scope3_category FROM emission_postings WHERE org_id = ? AND bill_line_id = ? AND reversed_by_run_id IS NULL`, [orgId, line.bill_line_id])
    expect(Number(posting.scope3_category)).toBe(1)
    // A person's choice wins: Grainger is an industrial supplies wholesaler.
    await inBooks(() => setSpendMap(c(), orgId, userId, { account_id: acct['5700'], naics_code: '423840' }))
    expect((await inBooks(() => spendMap(c(), orgId))).accounts.find((a) => a.account_number === '5700')).toMatchObject({ naics_code: '423840', is_default: false, default_naics: '811310' })
    const again = await inBooks(() => runEmissions(c(), orgId, userId, { period_from: '2025-01-01', period_to: '2025-12-31' }))
    expect(again.posted.filter((p: any) => p.bill_line_id === Number(line.bill_line_id)).map((p: any) => p.activity)).toEqual(['spend:423840'])
    // Taken off, the default again.
    await inBooks(() => setSpendMap(c(), orgId, userId, { account_id: acct['5700'], naics_code: null }))
    expect((await inBooks(() => spendMap(c(), orgId))).accounts.find((a) => a.account_number === '5700')).toMatchObject({ naics_code: '811310', is_default: true })
    // Renamed, an account may buy something else: no default.
    await conn.query(`UPDATE gl_accounts SET account_name = 'Tooling' WHERE org_id = ? AND account_id = ?`, [orgId, acct['5700']])
    expect((await inBooks(() => spendMap(c(), orgId))).accounts.find((a) => a.account_number === '5700')).toMatchObject({ naics_code: null, default_naics: null })
    await conn.query(`UPDATE gl_accounts SET account_name = 'Production maintenance and repairs' WHERE org_id = ? AND account_id = ?`, [orgId, acct['5700']])
  })
})
