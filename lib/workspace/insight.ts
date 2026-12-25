/**
 * Two product questions read off the engine's answer (02: P2 and P3), nothing new computed:
 *  - P2, hotspots: which steps, items and centres drive cost and carbon, ranked, cost and carbon side by side. Made
 *    parts are opened, each scaled by how many the product uses.
 *  - P3, how sure: the counted carbon by the kind of figure behind it (supplier, industry, global, proxy), what is not
 *    counted, and the one input to improve first: the largest uncounted input if any (its carbon is missing), else the
 *    largest carbon that rests on a figure less specific than the supplier's own.
 */
import { known } from './known'
import Decimal from 'decimal.js'
import type { FactorRule, FactorValue, InputResult, ProductResult } from '@/lib/model/types'
import { madeCount, notCountedAll } from './products'
import { stepName } from '@/lib/ui/format'

const D = (x: Decimal.Value) => new Decimal(x)
const RULES: FactorRule[] = ['supplier', 'industry', 'global', 'proxy']

interface Bought { input: InputResult; path: string[]; cost: Decimal; kg: Decimal; step: string; centre: string }

/** Every bought input, through made parts, with its cost and carbon for one of the product. */
function bought(res: ProductResult, scale = D(1), path: string[] = []): Bought[] {
  const out: Bought[] = []
  const walk = (inputs: InputResult[], step: string, centre: string) => {
    for (const i of inputs) {
      if (i.made) {
        out.push(...bought(i.made, scale.times(madeCount(i)), [...path, i.label]))
      } else out.push({ input: i, path, cost: D(i.cost ?? 0).times(scale), kg: D(i.kg ?? 0).times(scale), step, centre })
    }
  }
  for (const o of res.operations) walk(o.inputs, [...path, stepName(o)].join(' > '), o.group ?? 'no line given')
  walk(res.unallocated, [...path, 'not allocated to an operation'].join(' > '), 'no line given')
  return out
}

/** costKnown and kgKnown are false when no line of the row has the figure: the screen says "not known", never 0. */
export interface HotspotRow { name: string; cost: string; costShare: string | null; costKnown: boolean; kg: string; kgShare: string | null; kgKnown: boolean }

export function hotspots(res: ProductResult) {
  const all = bought(res)
  // One row per item: named by the first line that uses it.
  const names = new Map<string, string>()
  for (const b of all) if (!names.has(b.input.itemId)) names.set(b.input.itemId, b.input.label)
  const cost = D(res.cost), kg = D(res.kg)
  const group = (key: (b: Bought) => string): HotspotRow[] => {
    const m = new Map<string, { cost: Decimal; kg: Decimal; of: InputResult[] }>()
    for (const b of all) { const k = key(b); const v = m.get(k) ?? { cost: D(0), kg: D(0), of: [] }; m.set(k, { cost: v.cost.plus(b.cost), kg: v.kg.plus(b.kg), of: [...v.of, b.input] }) }
    return [...m.entries()]
      .map(([name, v]) => ({ name, cost: v.cost.toFixed(4), costShare: cost.gt(0) ? v.cost.div(cost).times(100).toFixed(1) : null, costKnown: known('cost', ...v.of), kg: v.kg.toFixed(4), kgShare: kg.gt(0) ? v.kg.div(kg).times(100).toFixed(1) : null, kgKnown: known('kg', ...v.of) }))
      .sort((a, b) => D(b.kg).comparedTo(a.kg) || D(b.cost).comparedTo(a.cost))
  }
  return {
    question: 'Which steps, items and centres drive it?',
    bySteps: group((b) => b.step),
    byItems: group((b) => names.get(b.input.itemId)!),
    byCentres: group((b) => b.centre),
    note: 'Ranked by carbon, cost beside it; made parts are opened and scaled by how many the product uses. A centre is the operation\'s line (its work centre group) as the recipe names it.',
  }
}

/** EXP-4: what kind of figure a factor is, in plain words: primary (the supplier rule) or secondary, with year and where. */
const SECONDARY: Record<FactorRule, string> = { supplier: '', industry: 'industry average', global: 'global average', proxy: 'stand-in' }
export function factorQuality(f: FactorValue) {
  const primary = f.rule === 'supplier'
  return {
    kind: primary ? 'primary' as const : 'secondary' as const,
    year: f.source.year ?? null,
    geography: f.region ?? null,
    said: `${primary ? 'primary' : `secondary (${SECONDARY[f.rule]})`}, ${f.source.year ?? 'year not stated'}, ${f.region ?? 'geography not stated'}`,
  }
}

/**
 * EXP-4: the share of a product's counted carbon on primary figures, one decimal; null when none is counted. Primary is
 * the company's own records (its share of the site's bills) and its suppliers' own figures (the supplier rule).
 */
export function primaryShare(res: ProductResult): string | null {
  const kg = D(res.kg)
  return kg.gt(0) ? D(res.kgByRule.supplier ?? 0).plus(res.kgFromSiteRecords ?? 0).div(kg).times(100).toFixed(1) : null
}

/** What a share of the site's bills rests on, in words. */
const SITE_RECORDS = "the site's own records (its share of the site's energy bills, counted at published grid and fuel factors)"

export function howSure(res: ProductResult) {
  const kg = D(res.kg)
  const shares = RULES.map((rule) => ({ rule, kg: D(res.kgByRule[rule] ?? 0).toFixed(4), share: kg.gt(0) ? D(res.kgByRule[rule] ?? 0).div(kg).times(100).toFixed(1) : null }))
  const primary = primaryShare(res)
  const secondary = shares.filter((x) => x.rule !== 'supplier' && Number(x.share) > 0)
  const site = D(res.kgFromSiteRecords ?? 0), supplier = D(res.kgByRule.supplier ?? 0)
  const rest = secondary.length ? `, ${secondary.map((x) => `${x.share}% on ${SECONDARY[x.rule]}s`).join(', ')}` : ''
  // A share of the site's bills is named as the site's own records, never as an average.
  const sharesSaid = primary == null ? 'no carbon counted yet'
    : site.gt(0) && supplier.isZero() ? `${primary}% of the counted carbon on primary figures: ${SITE_RECORDS}${rest}`
    : site.gt(0) ? `${primary}% of the counted carbon on primary figures: ${site.div(kg).times(100).toFixed(1)}% on ${SITE_RECORDS}, ${supplier.div(kg).times(100).toFixed(1)}% on its suppliers' EPDs or footprints${rest}`
    : `${primary}% of the counted carbon on primary figures (the company's own records, its suppliers' EPDs or footprints)${rest}`
  // R4: carbon's own gaps; an input with no price but a factor is counted here (its cost gap is the cost's, Results).
  const missing = notCountedAll(res, [], D(1), 'carbon')
  const missingMass = missing.reduce((a, m) => a.plus(m.massKg ?? 0), D(0))
  let improveFirst: { input: string; under: string | null; why: string } | null = null
  if (missing.length) {
    const top = [...missing].sort((a, b) => D(b.massKg ?? -1).comparedTo(D(a.massKg ?? -1)))[0]
    improveFirst = { input: top.label, under: top.under, why: `its carbon is not counted (${top.why})${top.massKg ? `: ${D(top.massKg).toFixed(3)} kg of it in each product, the largest unknown` : ''}` }
  } else {
    const weak = bought(res).filter((b) => b.input.factor && b.input.factor.rule !== 'supplier').sort((a, b) => b.kg.comparedTo(a.kg))[0]
    if (weak && weak.kg.gt(0)) {
      const f = weak.input.factor!
      improveFirst = { input: weak.input.label, under: weak.path.length ? weak.path.join(' > ') : null, why: `${kg.gt(0) ? weak.kg.div(kg).times(100).toFixed(1) : '?'}% of the footprint rests on ${f.rule === 'industry' ? 'an' : 'a'} ${f.rule} figure (${f.source.label}); the supplier's own figure (an EPD or its product footprint) would make it surer` }
    }
  }
  return {
    question: 'How sure is this number, and what would make it surer?',
    shares,
    primaryShare: primary,
    sharesSaid,
    notCounted: { count: missing.length, massKg: missingMass.toFixed(3) },
    improveFirst,
    note: 'Shares are of the counted carbon, by the kind of figure behind each input; inputs not counted are outside them.',
  }
}
