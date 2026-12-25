// A facility inventory as the GHG Protocol Corporate Standard asks it to be
// reported (revised edition, chapter 9, "Reporting GHG emissions": the
// required information), for one organisation and period (V2 Phase 7):
// scopes 1 and 2 apart, each in tonnes CO2e and gas by gas (CO2, CH4, N2O;
// HFCs, PFCs, SF6 and NF3 where the activities emit them, none here), the
// consolidation approach, the period, the methods and factor sources, what
// is left out and why, the base year if one is chosen. Scope 2 is location-
// based; the market-based figure the Scope 2 Guidance also asks for needs the
// utility's own rate or the plant's contracts and is said not computed.
//
// The GHG Protocol publishes no machine-readable schema; the shape here is
// checked against its required-information list as written down in
// tests/fixtures/standards/ghg-protocol-ch9.schema.json (ours, citing it).

import { money, toDb, type Money } from '@/lib/exact-money'
import { type Conn } from '@/lib/ledger/books'
import { GWP_AR6 } from '@/lib/carbon/factors'
import { facilityInventory } from '@/lib/carbon/emissions'
import { scope3Rows, scope3Summary } from '@/lib/reports/scope3'
import { activityWords } from '@/lib/reports/words'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const zero = () => money(0)!
const t = (kg: Money) => toDb(kg.div(1000), 6)!

export async function ghgInventory(conn: Conn, orgId: number, q: { from: string; to: string; consolidation: 'operational control' | 'financial control' | 'equity share'; base_year?: number | null }) {
  const [org] = await rowsOf(conn, `SELECT org_name FROM organizations WHERE org_id = ?`, [orgId])
  const facilities = await rowsOf(conn, `SELECT facility_id, facility_name, naics_code, region_code FROM facilities WHERE org_id = ? ORDER BY facility_id`, [orgId])
  // Each posting's gases: its quantity in the factor's unit times the factor's kg of each gas.
  const postings = await rowsOf(
    conn,
    `SELECT p.scope, p.activity, p.quantity, p.unit, p.kg_co2e, f.co2_kg, f.ch4_kg, f.n2o_kg, f.co2e_kg, f.source
       FROM emission_postings p JOIN ghg_factors f ON f.factor_id = p.factor_id AND f.org_id = p.org_id
      WHERE p.org_id = ? AND p.reversed_by_run_id IS NULL AND p.period_month BETWEEN date_trunc('month', ?::date)::date AND ?::date`,
    [orgId, q.from, q.to],
  )
  const scope = (n: number) => {
    const mine = postings.filter((p) => Number(p.scope) === n)
    const gas = (k: 'co2_kg' | 'ch4_kg' | 'n2o_kg') => mine.reduce((s, p) => (p[k] === null ? s : s.plus(money(String(p.quantity))!.times(money(String(p[k]))!))), zero())
    const unsplit = mine.filter((p) => p.co2e_kg !== null).reduce((s, p) => s.plus(money(String(p.kg_co2e))!), zero())
    const total = mine.reduce((s, p) => s.plus(money(String(p.kg_co2e))!), zero())
    const byActivity = [...new Set(mine.map((p) => String(p.activity)))].map((a) => ({
      activity: a,
      t_co2e: t(mine.filter((p) => String(p.activity) === a).reduce((s, p) => s.plus(money(String(p.kg_co2e))!), zero())),
    }))
    return {
      t_co2e: t(total),
      by_gas_t: { CO2: t(gas('co2_kg')), CH4: t(gas('ch4_kg')), N2O: t(gas('n2o_kg')), HFCs: null, PFCs: null, SF6: null, NF3: null },
      not_split_by_gas_t: unsplit.isZero() ? null : t(unsplit),
      by_activity: byActivity,
    }
  }
  const inv = await facilityInventory(conn, orgId, { from: q.from, to: q.to })
  // T4, C1: refrigerant topped up is scope 1 beside the fuels, each gas family in its own column.
  const gas = inv.scope_1.refrigerants
  const burned = scope(1)
  const gasT = (f: 'HFCs' | 'PFCs' | 'SF6' | 'NF3') => (gas.by_gas[f] ? t(money(gas.by_gas[f])!) : null)
  const withGas = !gas.services ? burned : {
    ...burned,
    t_co2e: t(postings.filter((p) => Number(p.scope) === 1).reduce((s, p) => s.plus(money(String(p.kg_co2e))!), zero()).plus(money(gas.exact_kg)!)),
    by_gas_t: { ...burned.by_gas_t, ...(gas.by_gas.CO2 ? { CO2: t(postings.filter((p) => Number(p.scope) === 1 && p.co2_kg !== null).reduce((s, p) => s.plus(money(String(p.quantity))!.times(money(String(p.co2_kg))!)), zero()).plus(money(gas.by_gas.CO2)!)) } : {}), HFCs: gasT('HFCs') as any, PFCs: gasT('PFCs') as any, SF6: gasT('SF6') as any, NF3: gasT('NF3') as any },
    by_activity: [...burned.by_activity, { activity: 'refrigerants', t_co2e: t(money(gas.exact_kg)!) }],
  }
  const sources = [...new Set([...postings.map((p) => String(p.source)), ...(gas.services ? gas.sources.map((s) => s.name) : []), ...inv.scope_3.activity.map((a) => a.source.name)])].sort()
  let marketCo2 = zero()
  let marketUnsplit = zero()
  for (const f of inv.scope_2_market_based.by_facility) {
    for (const i of f.instruments) marketUnsplit = marketUnsplit.plus(money(i.kg_co2e)!)
    if (f.rest?.basis === 'residual mix') marketCo2 = marketCo2.plus(money(f.rest.kg_co2e)!)
    else if (f.rest) marketUnsplit = marketUnsplit.plus(money(f.rest.kg_co2e)!)
  }
  // TR-9: every scope 3 category, counted or left out with its reason (never "left out: nothing").
  const [counts] = await rowsOf(
    conn,
    `SELECT (SELECT count(*)::int FROM bills WHERE org_id = ? AND meter_id IS NULL AND kind = 'bill' AND NOT is_void
                AND (CASE WHEN service_start IS NOT NULL AND service_end IS NOT NULL THEN service_start <= ?::date AND service_end >= ?::date
                          ELSE bill_date BETWEEN ?::date AND ?::date END)) AS purchases,
            (SELECT count(*)::int FROM waste_manifests WHERE org_id = ? AND shipped_on BETWEEN ?::date AND ?::date) AS waste`,
    [orgId, q.to, q.from, q.from, q.to, orgId, q.from, q.to],
  )
  const energyBy = new Map<string, { quantity: Money; unit: string }>()
  for (const p of postings.filter((p) => Number(p.scope) <= 2)) {
    const k = `${p.activity}|${p.unit}`
    const e = energyBy.get(k) ?? { quantity: zero(), unit: String(p.unit) }
    e.quantity = e.quantity.plus(money(String(p.quantity))!)
    energyBy.set(k, e)
  }
  const sameYear = q.from.slice(0, 4) === q.to.slice(0, 4) && q.from.slice(5) === '01-01' && q.to.slice(5) === '12-31'
  const categories = scope3Rows({
    period: sameYear ? q.from.slice(0, 4) : `${q.from} to ${q.to}`,
    category1: {
      kg: String(inv.scope_3.category_1_purchased_goods.kg_co2e), fromItemsKg: String(inv.scope_3.category_1_purchased_goods.from_items),
      spendKg: String(inv.scope_3.category_1_purchased_goods.spend_based), receivedKg: String(inv.scope_3.category_1_purchased_goods.received),
    },
    category5Kg: String(inv.scope_3.category_5_waste.kg_co2e),
    activity: inv.scope_3.activity.map((a) => ({ category: a.category, kg: a.exact_kg, rows: a.rows, source: a.source.name })),
    purchaseBills: Number(counts?.purchases ?? 0), wasteManifests: Number(counts?.waste ?? 0),
    energy: [...energyBy].map(([k, e]) => ({ what: activityWords(k.split('|')[0]).toLowerCase(), quantity: toDb(e.quantity, 6)!, unit: e.unit })),
    uncounted: inv.uncounted.map((u) => ({ what: u.what, reason: u.reason })),
  })
  return {
    standard: 'GHG Protocol Corporate Accounting and Reporting Standard (revised edition), chapter 9',
    organization: org?.org_name ?? null,
    consolidation_approach: q.consolidation,
    facilities: facilities.map((f) => ({ facility_id: Number(f.facility_id), name: String(f.facility_name), naics: f.naics_code ?? null, grid_region: f.region_code ?? null })),
    reporting_period: { from: q.from, to: q.to },
    scope_1: withGas,
    // HCFCs such as R-22, reported apart from the scopes.
    outside_the_scopes: { hcfc_t_co2e: money(inv.outside_the_scopes.hcfc_kg_co2e)!.isZero() ? null : t(money(inv.outside_the_scopes.hcfc_kg_co2e)!) },
    scope_2: {
      location_based: scope(2),
      market_based: {
        t_co2e: t(money(inv.scope_2_market_based.kg_co2e)!),
        // The residual mix is CO2 only; certificates, contracts, a utility's rate and the eGRID fallback come as CO2e.
        by_gas_t: { CO2: t(marketCo2), CH4: null, N2O: null, HFCs: null, PFCs: null, SF6: null, NF3: null },
        not_split_by_gas_t: marketUnsplit.isZero() ? null : t(marketUnsplit),
        by_facility: inv.scope_2_market_based.by_facility,
        note: 'GHG Protocol Scope 2 Guidance, Table 6.3: certificates and contracts that pass the quality criteria the records show, then the utility\'s own rate, then the Green-e 2025 residual mix (2023 data, CO2 only), else eGRID (flagged).',
      },
    },
    scope_3: {
      category_1_purchased_goods_t_co2e: t(money(inv.scope_3.category_1_purchased_goods.kg_co2e)!),
      category_1_share_from_supplier_data: inv.scope_3.category_1_purchased_goods.share_from_supplier_data,
      category_5_waste_t_co2e: t(money(inv.scope_3.category_5_waste.kg_co2e)!),
      note: 'Optional under the Standard. Category 1: stock received with its carbon, purchased water, and spend by NAICS code at EPA Supply Chain GHG Emission Factors v1.3 (AR5, per 2022 USD by the CPI-U). Category 5: sewer and refuse bills at a factor in these books.',
      // TR-9: the 15 categories of the Scope 3 Standard, each counted (its tonnes) or left out with its reason.
      categories: categories.map((c) => ({ category: c.n, name: c.name, counted: c.counted, t_co2e: c.t, said: c.said })),
      summary: scope3Summary(categories).said,
    },
    biogenic_co2_t: null,
    biogenic_note: 'No biologically sequestered carbon among the activities counted.',
    base_year: q.base_year ? { year: q.base_year } : null,
    base_year_note: q.base_year ? null : 'No base year chosen yet.',
    methodologies: {
      gwp: GWP_AR6.source,
      calculation: 'Activity data from the plant\'s bills times published emission factors, gas by gas, combined at the GWPs above.',
      emission_factor_sources: sources,
    },
    exclusions: inv.uncounted.map((u) => ({ what: u.what, reason: u.reason })),
  }
}
