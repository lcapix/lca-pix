/**
 * A product's saved result read under another impact method (R8). It is a view: the same quantities the engine worked
 * out, each times its dataset's result in that method; nothing saved, no version changed, and the usual figures (TRACI
 * 2.1 with carbon at IPCC AR6) are the engine's own, untouched.
 *
 * Only an input whose factor is a catalogue dataset can be read this way. Any other (a supplier's EPD, a fuel factor, a
 * typed figure, the share of the site's bills) has a result in its own method alone: it is named as left out, not guessed.
 */
import Decimal from 'decimal.js'
import { CATALOGUE_METHODS, type CatalogueMethod } from '@/lib/factors/impact-methods'
import { noFactor } from '@/lib/factors/method-gaps'
import { IMPACTS } from '@/lib/model/impacts'
import type { InputResult, ProductResult } from '@/lib/model/types'
import { madeCount } from './products'

/** What every company has had, and still opens on. */
export const USUAL = 'TRACI 2.1 with IPCC AR6'
export const VIEW_METHODS = [USUAL, 'TRACI 2.2', 'ReCiPe 2016 (H)', 'EF 3.1', 'EN 15804+A2'] as const
export type ViewMethod = (typeof VIEW_METHODS)[number]
export const isViewMethod = (s: string): s is ViewMethod => (VIEW_METHODS as readonly string[]).includes(s)

/** Results by dataset and category, as the catalogue holds them. */
export type MethodValues = Map<string, Record<string, string>>

export interface MethodView {
  method: ViewMethod
  version: string
  publisher: string
  acknowledgement: string | null
  note: string | null
  categories: Array<{ code: string; label: string; unit: string; warn: string | null; value: string | null; noFactor: number }>
  /** Emissions and resource uses in the datasets' supply chains, and those this method knows in no category. */
  emissions: number
  inNone: number
  /** Inputs counted, and those with carbon in the usual figures and no result in this method. */
  counted: number
  leftOut: string[]
}

const GRID_BASIS = 'Electricity at the site\'s grid is read from the US grid mixes, so its climate figure here includes the fuels\' supply chains and the usual one does not.'

/** The catalogue dataset an input's factor is: its own, or the eGRID subregion's mix for the site's grid. */
const datasetOf = (i: InputResult): string | null => {
  const f = i.factor
  if (!f) return null
  if (f.dataset) return f.dataset
  return f.region && f.perUnit === 'kWh' && /eGRID/i.test(f.source.label) ? `egrid2023:${f.region}` : null
}

interface Use { dataset: string | null; quantity: Decimal | null; label: string; carbon: boolean }

/**
 * Every bought input counted for one of the product, made parts opened, in its factor's own unit. A step that also makes
 * something else (R9e) leaves the product only its own part of everything up to it, as in the usual figures.
 */
export function usesOf(res: ProductResult): Use[] {
  const out: Use[] = []
  const walk = (r: ProductResult, times: Decimal, under: string) => {
    const from = out.length
    for (const o of r.operations) {
      for (const i of o.inputs) {
        if (i.coProduct) continue
        if (i.made) { walk(i.made, times.times(madeCount(i)), `${i.label}: `); continue }
        const share = o.operationId === 'site-share'
        if (!share && !i.factor) continue
        out.push({ dataset: share ? null : datasetOf(i), quantity: i.factorQuantity == null ? null : times.times(i.factorQuantity), label: `${under}${i.label}`, carbon: i.kg != null && !new Decimal(i.kg).isZero() })
      }
      if (o.coProducts) for (const u of out.slice(from)) if (u.quantity) u.quantity = u.quantity.times(o.coProducts.kept)
    }
  }
  walk(res, new Decimal(1), '')
  return out
}

export const datasetsOf = (res: ProductResult): string[] => [...new Set(usesOf(res).map((u) => u.dataset).filter((d): d is string => !!d))]

const sig = (d: Decimal) => d.toSignificantDigits(9).toFixed()

export function methodView(res: ProductResult, method: ViewMethod, values: MethodValues): MethodView {
  const uses = usesOf(res)
  if (method === USUAL) {
    // The engine's own figures: only what has no factor is added beside them.
    const ids = datasetsOf(res)
    const c = noFactor('IPCC AR6', ids), t = noFactor('TRACI 2.1', ids)
    const known = new Set(c.inNone)
    return {
      method, version: '2.1, climate at IPCC AR6 100-year', publisher: CATALOGUE_METHODS['TRACI 2.1'].publisher, acknowledgement: null, note: null,
      categories: [
        { code: 'gwp', label: 'Climate change', unit: 'kg CO2e', warn: null, value: res.kg, noFactor: c.byCategory.gwp.length },
        ...IMPACTS.map((i) => ({ code: i.code as string, label: i.label, unit: i.unit, warn: i.indicative ? 'Indicative.' : null, value: res.impacts?.[i.code] ?? null, noFactor: t.byCategory[i.code].length })),
      ],
      emissions: t.of, inNone: t.inNone.filter((x) => known.has(x)).length, counted: uses.filter((u) => u.carbon).length,
      leftOut: [...new Set(res.carbonOnly ?? [])],
    }
  }
  const about = CATALOGUE_METHODS[method as CatalogueMethod]
  const total: Record<string, Decimal> = {}
  const leftOut = new Set<string>(), ids = new Set<string>()
  let counted = 0
  for (const u of uses) {
    const v = u.dataset ? values.get(u.dataset) : undefined
    if (!v || !u.quantity) { if (u.carbon) leftOut.add(u.label); continue }
    counted++
    ids.add(u.dataset!)
    for (const c of about.categories) total[c.code] = (total[c.code] ?? new Decimal(0)).plus(u.quantity.times(v[c.code]))
  }
  const gaps = noFactor(method as CatalogueMethod, [...ids])
  const note = [about.note, [...ids].some((d) => d.startsWith('egrid2023:')) ? GRID_BASIS : null].filter(Boolean).join(' ')
  return {
    method, version: about.version, publisher: about.publisher, acknowledgement: about.acknowledgement, note: note || null,
    // A category in which not one of the emissions has a factor is not known: its 0 would only say nothing was looked up.
    categories: about.categories.map((c) => ({ code: c.code, label: c.label, unit: c.unit, warn: 'warn' in c ? String(c.warn) : null, value: total[c.code] && gaps.byCategory[c.code].length < gaps.of ? sig(total[c.code]) : null, noFactor: gaps.byCategory[c.code].length })),
    emissions: gaps.of, inNone: gaps.inNone.length, counted, leftOut: [...leftOut],
  }
}

/** Which emissions: those with no factor in one category, or in none of the method's. */
export function missingNames(res: ProductResult, method: ViewMethod, category: string | null): string[] | null {
  const ids = datasetsOf(res)
  if (method === USUAL) {
    const c = noFactor('IPCC AR6', ids), t = noFactor('TRACI 2.1', ids)
    if (category === 'gwp') return c.byCategory.gwp
    if (category) return t.byCategory[category] ?? null
    const known = new Set(c.inNone)
    return t.inNone.filter((x) => known.has(x))
  }
  const g = noFactor(method as CatalogueMethod, ids)
  return category ? g.byCategory[category] ?? null : g.inNone
}

/** Figures by two methods are never compared: their categories, units and factors differ even where their names agree. */
export function refuseMixed(methods: string[]): string | null {
  const m = [...new Set(methods)]
  return m.length > 1 ? `${m.join(' and ')} cannot be compared with each other: read both products by one method` : null
}
