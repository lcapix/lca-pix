// One pricing engine for a step's flows (2026-10-22). Every place that turns
// flows into money uses it: the Inventory tab's cost column, the Cost view's
// "from the flows" offer, the automatic fill after a flow changes, and the
// case editor's suggestion. So one flow gets one price, with its source, and
// a flow nothing published can price is named with the reason, never guessed.
//
//   energy input     the carrier's published price in the flow's own unit
//                    (electricity, natural gas); other carriers are named
//   material input   a published price for that material, in kg; others named
//   transport (tkm)  named: no published freight price per tonne-km
//   output           not a cost here (emissions, scrap, product)
// A flow with no amount yet is left out silently: the Inventory says
// "needs an amount" already.

import { convertQuantity } from '@/lib/units'
import { classifyEnergyCarrier, REFERENCE_VINTAGE } from '@/lib/integrations/reference-rates'
import { energyCarrier, energyPrice, materialRate } from './rate-book'
import { sum, toDb, type MoneyText } from '@/lib/exact-money'
import { costAmount, type CostLine } from './cost-basis'

export type FlowCostKind = 'energy' | 'material' | 'transportation'

export interface FlowToPrice {
  flowId?: number | null
  substance: string
  direction: 'input' | 'output'
  quantity: number | null
  unit: string
}

export interface PricedFlow {
  flowId: number | null
  kind: 'energy' | 'material'
  /** Exact, to eight places: the line's quantity x rate. */
  amount: MoneyText
  line: CostLine
  /** Where the rate is published, for a link next to the number. */
  url: string
  /** "EIA, 2025", "USGS, 2025 estimate": the source in a few words. */
  short: string
}

export interface UnpricedFlow {
  flowId: number | null
  kind: FlowCostKind
  substance: string
  /** Why it has no price, in words a person can act on. */
  reason: string
}

export type FlowPrice = PricedFlow | UnpricedFlow

export const isPriced = (p: FlowPrice): p is PricedFlow => 'line' in p

/** One flow's cost, the reason it has none, or null when it is not a cost (an output, or no amount yet). */
export function priceFlow(f: FlowToPrice): FlowPrice | null {
  const flowId = f.flowId ?? null
  if (f.direction !== 'input') return null
  if (f.quantity === null || !Number.isFinite(f.quantity)) return null
  const unit = String(f.unit ?? '').trim()

  if (unit.toLowerCase().replace(/[\s-]/g, '') === 'tkm') {
    return { flowId, kind: 'transportation', substance: f.substance, reason: 'no published freight price per tonne-km: enter it from the freight invoice' }
  }

  const carrier = classifyEnergyCarrier(f.substance)
  if (carrier) {
    const priced = energyCarrier(f.substance)
    if (!priced) {
      return { flowId, kind: 'energy', substance: f.substance, reason: `no published price for ${carrier.replace('_', ' ')} yet: enter it from the bill` }
    }
    const p = energyPrice(priced, f.quantity, unit)
    if ('reason' in p) return { flowId, kind: 'energy', substance: f.substance, reason: p.reason }
    return {
      flowId,
      kind: 'energy',
      amount: p.amount,
      url: p.cited.url,
      short: `${p.cited.source.split(' ')[0]}, ${p.cited.period}`,
      // In the published rate's unit (kWh, Mcf, MMBtu), so the line shows the
      // rate as published and quantity x rate is the amount.
      line: {
        label: f.substance,
        quantity: p.quantity,
        unit: p.unit,
        rate: p.rate,
        rate_unit: p.rate_unit,
        source_kind: 'reference',
        source_name: `${p.cited.label} (${p.cited.source}, ${p.cited.period})${p.note ? `, ${p.note}` : ''}`,
        vintage: REFERENCE_VINTAGE,
      },
    }
  }

  const rate = materialRate(f.substance)
  if (!rate) {
    return { flowId, kind: 'material', substance: f.substance, reason: 'no published price for this material: use your purchase price' }
  }
  const kg = convertQuantity(f.quantity, unit, 'kg')
  if (!kg) {
    return { flowId, kind: 'material', substance: f.substance, reason: `priced per kg, and ${unit} is not a mass` }
  }
  return {
    flowId,
    kind: 'material',
    amount: costAmount(kg.quantity, rate.rate),
    url: rate.url,
    short: `${rate.source.split(' ')[0]}, ${rate.period}`,
    line: {
      label: f.substance,
      quantity: kg.quantity,
      unit: 'kg',
      rate: rate.rate,
      rate_unit: '$/kg',
      source_kind: 'reference',
      source_name: `${rate.label} (${rate.source}, ${rate.period})`,
      vintage: REFERENCE_VINTAGE,
    },
  }
}

export interface StepPricing {
  priced: PricedFlow[]
  unpriced: UnpricedFlow[]
  /** Dollars by kind from the priced flows, exact; null when no flow of that kind is priced. */
  totals: Record<'energy' | 'material', MoneyText | null>
}

/** Every flow on a step, priced or named. */
export function priceFlows(flows: FlowToPrice[]): StepPricing {
  const priced: PricedFlow[] = []
  const unpriced: UnpricedFlow[] = []
  for (const f of flows) {
    const p = priceFlow(f)
    if (!p) continue
    if (isPriced(p)) priced.push(p)
    else unpriced.push(p)
  }
  const total = (kind: 'energy' | 'material') => {
    const lines = priced.filter((p) => p.kind === kind)
    return lines.length ? toDb(sum(lines.map((p) => p.amount))) : null
  }
  return { priced, unpriced, totals: { energy: total('energy'), material: total('material') } }
}
