// Grounded cost suggestion: labor, energy and material cost from a node's
// REAL flows and hours, not from per-unit assumptions. Flows are priced by the
// one engine (lib/costs/price-flows: published rates only, so energy carriers
// and the metals USGS prices); anything it cannot price is named in `notes`,
// never guessed (no generic material price, no freight rate without a source).
// Labor is costed only from real hours.

import { getLaborRate } from '@/lib/integrations/reference-rates'
import { money, toNumber } from '@/lib/exact-money'
import { priceFlows } from './price-flows'

export interface SuggestFlow {
  substance: string
  dir: 'IN' | 'OUT'
  amount: number
  unit: string
}

export interface CostSuggestion {
  labor?: number
  energy?: number
  material?: number
  transportation?: number
  /** One human-readable line per costed flow (rate × real quantity = $). */
  lines: string[]
  /** Flows we could not price — surfaced so nothing is silently lost. */
  notes: string[]
  /** True when at least one figure came from a real flow. */
  grounded: boolean
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Suggest costs from a node's flows. `laborHours` is the ONLY way labor is
 * costed — we never assume an hours figure.
 */
export function suggestCostsFromFlows(
  flows: SuggestFlow[],
  opts: { nodeName?: string; nodeType?: string; laborHours?: number } = {},
): CostSuggestion {
  const lines: string[] = []
  const notes: string[] = []
  // The one pricing engine (lib/costs/price-flows): published rates only;
  // whatever it cannot price is named in notes.
  const pricing = priceFlows(
    (flows || [])
      .filter((f) => (Number(f?.amount) || 0) > 0)
      .map((f) => ({ substance: f.substance || '', direction: f.dir === 'OUT' ? 'output' : 'input', quantity: Number(f.amount), unit: f.unit || '' })),
  )
  for (const p of pricing.priced) {
    const what = p.kind === 'energy' ? 'Energy' : 'Material'
    lines.push(`${what}: ${round2(p.line.quantity).toLocaleString()} ${p.line.unit} · ${p.line.source_name} $${p.line.rate}/${p.line.unit} = $${money(p.amount)!.toFixed(2)}`)
  }
  for (const u of pricing.unpriced) notes.push(`${u.substance}: ${u.reason}.`)

  const out: CostSuggestion = {
    lines,
    notes,
    grounded: pricing.priced.length > 0,
  }
  // Suggestions are shown in cents; the exact totals are what a fill stores.
  if (pricing.totals.energy !== null) out.energy = toNumber(money(pricing.totals.energy)!.toDecimalPlaces(2))!
  if (pricing.totals.material !== null) out.material = toNumber(money(pricing.totals.material)!.toDecimalPlaces(2))!

  // Labor: only from REAL hours. Never assumed.
  if (opts.laborHours && opts.laborHours > 0) {
    // The occupation is matched by the step's name (welding → welders), else
    // the production occupations mean; both BLS OEWS May 2025, and the line says which.
    const lr = getLaborRate(opts.nodeName || opts.nodeType)
    const cost = round2(lr.rate * opts.laborHours)
    out.labor = cost
    lines.push(
      `Labor: ${opts.laborHours} h · ${lr.label}, BLS OEWS May 2025 national mean, matched by step name $${lr.rate}/h = $${cost.toFixed(2)}`,
    )
  } else {
    notes.push('Labor: set labor hours on the operation to cost it (not assumed).')
  }

  return out
}
