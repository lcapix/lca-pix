// The two published comparisons beside the coverage panel (Phase 10b step 5).
// Both numbers in each sentence are computed: the plant's from its own books,
// the peers' from lib/checks/itac-peers.json, and the industry's from
// lib/checks/census-aies-2024.json. Nothing here is typed from memory.

import { money, type Money } from '@/lib/exact-money'
import peers from '@/lib/checks/itac-peers.json'
import census from '@/lib/checks/census-aies-2024.json'
import type { Coverage } from './coverage'

type PeerGroup = { plants?: number; energy_cost_per_sales?: { n?: number; median?: number } }

const peerFile = peers as unknown as {
  from_fiscal_year: number
  groups: Record<string, PeerGroup>
}

type Industry = {
  label: string
  operating_expenses: number | null
  payroll: number | null
  materials: number | null
  electricity: number | null
  fuels: number | null
  operating_expenses_cv: number | null
  electricity_cv: number | null
  fuels_cv: number | null
}

const censusFile = census as unknown as {
  table: string
  year: number
  accessed: string
  industries: Record<string, Industry>
}

const oneDecimal = (part: Money, whole: Money) => part.div(whole).times(100).toDecimalPlaces(1).toFixed(1)
const wholePercent = (part: number, whole: number) => money(String(part))!.div(money(String(whole))!).times(100).toDecimalPlaces(0).toFixed(0)

export interface PublishedContext {
  itac: string | null
  census: string | null
  citation: string | null
  caveat: string
}

/** Sentences for one currency's coverage and the facility's NAICS code. */
export function publishedContext(row: Coverage, naics: string | null): PublishedContext {
  const caveat =
    'A national average for employer firms, not a peer of this plant\'s size. Sampling error is the figure Census published. The 2022 Economic Census is a different programme and is not read as a trend.'
  if (!naics) return { itac: null, census: null, citation: null, caveat }
  const energy = ['electricity', 'fuels'].reduce((t, id) => t.plus(money(row.categories.find((c) => c.category === id)?.amount ?? '0')!), money(0)!)
  const sales = money(row.sales)!
  const costs = money(row.total)!
  const group = peerFile.groups[`naics6:${naics}`]
  const median = group?.energy_cost_per_sales?.median
  const who = naics === '332813' ? 'Plating plants' : `Plants in NAICS ${naics}`
  const itac =
    group && median !== undefined && group.plants && !sales.isZero() && !energy.isZero()
      ? `${who} in DOE's ITAC records (${group.plants} plants, fiscal ${peerFile.from_fiscal_year} on) spend a median ${oneDecimal(money(String(median))!, money(1)!)}% of sales on energy; these books show ${oneDecimal(energy, sales)}%.`
      : null

  const ind = censusFile.industries[naics]
  let censusLine: string | null = null
  if (ind?.operating_expenses && ind.payroll !== null && ind.materials !== null && ind.electricity !== null && ind.fuels !== null) {
    const opex = ind.operating_expenses
    const materialsOther = ind.materials - ind.electricity - ind.fuels
    const payroll = wholePercent(ind.payroll, opex)
    const materials = wholePercent(materialsOther, opex)
    const energyShare = wholePercent(ind.electricity + ind.fuels, opex)
    const plant =
      costs.isZero() ? 'These books show no costs in the period.'
      : energy.div(costs).greaterThanOrEqualTo(0.9) ? 'These books show energy as nearly all of their costs.'
      : `These books show energy as ${oneDecimal(energy, costs)}% of their costs.`
    const kind = naics === '332813' ? 'plating and finishing firms' : `firms in NAICS ${naics}`
    censusLine = `In Census's ${censusFile.year} survey, U.S. ${kind} spent ${payroll}% of operating costs on payroll, ${materials}% on materials and ${energyShare}% on energy. ${plant}`
  }
  const citation = censusLine ? `U.S. Census Bureau, ${censusFile.year} AIES, table ${censusFile.table}, accessed ${censusFile.accessed}.` : null
  return { itac, census: censusLine, citation, caveat }
}
