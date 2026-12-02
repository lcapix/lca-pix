/**
 * ITAC as one importer (plan 08, P2 step 2): a confirmed DOE ITAC record goes into Books the way V2's own tests enter
 * WV0661 (tests/db/carbon-minimum.test.ts, tests/db/initiatives.test.ts):
 *   - the record's fiscal year opened;
 *   - the company's first facility takes the plant's NAICS code and grid region;
 *   - the utility as a vendor, a meter per service, and one year's utility bill per meter through enterUtilityBill
 *     (electricity: energy, demand and fee lines; natural gas: energy), dated the year's last day and linked to the file;
 *   - the recommendations through loadItac (budgets and planned savings), the implemented ones with their cost posted as
 *     actuals on the year's last day (capital to 1500, the rest to 5700, paid from 1000), so they are completed.
 * Nothing else reads ITAC for energy, cost or carbon: Site, Plan and Forecast read Books. Sales and production level
 * stay with the record (the reading kept as evidence) for the ratios that need them.
 * The grid region is the person's to say (eGRID subregions follow the utility, not the state): until they do, Site
 * names the kWh as not counted, and POST /api/w/site/facility sets it and runs the year's emissions again.
 */
import type { PoolConnection } from '@/lib/db'
import { openFiscalYear } from '@/lib/ledger/books'
import { addParty } from '@/lib/ledger/payables'
import { enterUtilityBill } from '@/lib/ledger/utility-bills'
import { loadItac } from '@/lib/projects/initiatives'
import { runEmissions } from '@/lib/carbon/emissions'
import { keepsLedger } from '@/lib/ledger/settings'
import type { ItacRecord } from './itac'

type Conn = PoolConnection

async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}
const dollars = (cents: number | null) => (Number(cents ?? 0) / 100).toFixed(2)

/** The ITAC id of a recommendation: the assessment and its two-digit number (ITAC's SUPERID, as V2's fixture has it). */
export const superIdOf = (plant: string, n: number) => `${plant}${String(n).padStart(2, '0')}`

export interface ItacImport { facilityId: number; bills: number[]; initiatives: number; skipped: string[] }

export async function importItac(conn: Conn, orgId: number, userId: number, rec: ItacRecord, documentId: number): Promise<ItacImport> {
  const plant = rec.plant.id
  const year = Number(rec.plant.fiscalYear.value)
  if (!Number.isInteger(year) || year < 1980) throw new Error(`${plant}: the record states no fiscal year`)
  const c = conn as any
  await openFiscalYear(c, orgId, year)

  const [site] = await q(conn, `SELECT facility_id, facility_name FROM facilities WHERE org_id = ? ORDER BY facility_id LIMIT 1`, [orgId])
  const facilityId = Number(site.facility_id)
  const naics = String(rec.plant.naics.value ?? '').trim()
  await conn.query(
    `UPDATE facilities SET facility_name = CASE WHEN facility_name = 'Main site' THEN ? ELSE facility_name END,
            naics_code = coalesce(naics_code, ?) WHERE org_id = ? AND facility_id = ?`,
    [`${plant} (DOE ITAC)`.slice(0, 160), /^\d{6}$/.test(naics) ? naics : null, orgId, facilityId],
  )

  const vendorName = 'Electric and gas utility (ITAC does not name it)'
  const [known] = await q(conn, `SELECT vendor_id FROM vendors WHERE org_id = ? AND vendor_name = ?`, [orgId, vendorName])
  const vendor = known ? Number(known.vendor_id) : Number((await addParty(c, orgId, 'vendor', { name: vendorName })).id)
  const meter = async (kind: string, unit: string) => {
    const [m] = await q(conn, `SELECT meter_id FROM meters WHERE org_id = ? AND facility_id = ? AND service_kind = ? AND unit = ?`, [orgId, facilityId, kind, unit])
    if (m) return Number(m.meter_id)
    return Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [orgId, facilityId, kind, unit]))[0] as any).insertId)
  }
  const stream = (code: string) => rec.streams.find((s) => s.code === code)
  // ACT-1: kept elsewhere, the year's bills are activity with no journal entry (the recommendations' actuals stay V2's).
  const ledger = await keepsLedger(c, orgId)
  const bill = (service: string, lines: any[], meterId: number) => enterUtilityBill(c, orgId, userId, {
    vendor_id: vendor, meter_id: meterId, bill_number: `${plant} FY${year} ${service}`.slice(0, 60), bill_date: `${year}-12-31`,
    service_start: `${year}-01-01`, service_end: `${year}-12-31`, document_id: documentId,
    memo: `DOE ITAC ${plant} FY${year}: the year's ${service} as the record states it (it holds no monthly bills)`.slice(0, 500),
    lines,
  }, { ledger })

  const bills: number[] = []
  const used = new Set<string>()
  const ec = stream('EC'), ed = stream('ED'), ef = stream('EF'), e2 = stream('E2')
  const power: any[] = []
  if (ec?.costCents != null) { power.push({ charge_type: 'energy', amount: dollars(ec.costCents), quantity: ec.usage, unit: 'kWh', description: `electricity used (${ec.usageCell}; cost ${ec.costCell})` }); used.add('EC') }
  if (ed?.costCents != null) { power.push({ charge_type: 'demand', amount: dollars(ed.costCents), quantity: ed.usage, unit: 'kW-month', description: `demand billed (${ed.usageCell}; cost ${ed.costCell})` }); used.add('ED') }
  if (ef?.costCents != null) { power.push({ charge_type: 'fee', amount: dollars(ef.costCents), description: `electricity fees (${ef.costCell})` }); used.add('EF') }
  if (power.length) bills.push(await bill('electricity', power, await meter('electricity', 'kWh')))
  if (e2?.costCents != null) {
    bills.push(await bill('natural gas', [{ charge_type: 'energy', amount: dollars(e2.costCents), quantity: e2.usage, unit: 'MMBtu', description: `natural gas used (${e2.usageCell}; cost ${e2.costCell})` }], await meter('naturalGas', 'MMBtu')))
    used.add('E2')
  }
  // V2's carbon engine posts the year's emissions now (incremental: a later run only adds new lines).
  await runEmissions(c, orgId, userId, { period_from: `${year}-01-01`, period_to: `${year}-12-31` })
  const skipped = rec.streams.filter((s) => !used.has(s.code) && (s.costCents || s.usage)).map((s) => `${s.code} ${s.label ?? ''}`.trim())

  const acct: Record<string, number> = {}
  for (const r of await q(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ? AND account_number IN ('1000', '1500', '5700')`, [orgId])) acct[r.account_number] = Number(r.account_id)
  const recommendations = rec.recommendations
    .filter((r) => r.arc != null)
    .map((r) => ({ superId: superIdOf(plant, r.number), arc: r.arc!, implemented: r.implemented, costCents: r.costCents, capitalCents: r.capitalCents, otherCents: r.otherCents, resources: r.resources }))
  for (const r of rec.recommendations) if (r.arc == null) skipped.push(`recommendation ${r.number} (no ARC code)`)
  let initiatives = 0
  if (recommendations.length) {
    initiatives = (await loadItac(c, orgId, userId, {
      // The rows are the record's (as V2's own WV0661 test passes its fixture's): resources carry extra fields loadItac keeps.
      assessment: plant, recommendations: recommendations as any,
      actuals: acct['1000'] && acct['1500'] && acct['5700']
        ? { posted_on: `${year}-12-31`, capital_account_id: acct['1500'], other_account_id: acct['5700'], paid_from_account_id: acct['1000'], memo: `DOE ITAC ${plant}: implemented (ITAC records no dates)` }
        : null,
    })).length
  }
  return { facilityId, bills, initiatives, skipped }
}
