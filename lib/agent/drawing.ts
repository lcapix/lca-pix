/**
 * The plant as its files name it, laid out to draw (pure: tested without a screen or a database).
 *
 * Left to right: the energy streams on the site's bills, flowing into the site; the site's lines as lanes, each with
 * its stages, operations and tasks in the order the files print them; the products made, on the right, each joined to
 * the places that serve it. A draft is drawn dashed until a person accepts it; a rejected proposal is not drawn.
 *
 * Every number here comes from the engine: each stream's charges as Site's answer gives them (the year's bills), and
 * each product's share of the site's energy from Stage 4's share run (S13 rows) when it has run. Until then a product's
 * share is "not worked out yet". The agent supplies structure only.
 */
import Decimal from 'decimal.js'
import { serviceOf } from '@/lib/intake/rules'
import { sameName } from './names'
import { PLACE_TIERS, type Tier } from './payload'
import type { ProposalRow } from './store'

export type Look = 'draft' | 'accepted'

export interface DrawnPlace { id: number; name: string; tier: Tier; look: Look; depth: number; serves: number[]; cites: ProposalRow['cites'] }
export interface DrawnLane { line: DrawnPlace; inside: DrawnPlace[] }
export interface DrawnProduct { id: number; name: string; look: Look; through: number[]; share: ProductShare; cites: ProposalRow['cites'] }
export interface DrawnStream {
  /** The service in plain words ("Electricity"), or the printed name when no rule knows its service. */
  name: string
  /** The first proposal that names it, when the agent placed one; a stream known only from the bills has none. */
  id: number | null
  /** Every proposal that names it: a year's statement prints electricity used, demand and fees as rows of their own. */
  ids: number[]
  /** Those names as the files print them. */
  printed: string[]
  look: Look
  /** The engine's charges for it this year: what the bills say, each with its source. */
  charges: Array<{ label: string; cost: string; quantity: string | null; unit: string | null; cell: string }>
  /** The charges' cost added up (to the cent), or null when no bill of it is in the year. */
  cost: string | null
  /** Its kg CO2e in the year as the emission run counted it (Site's "what builds this number"), or null when not known. */
  kg: string | null
}
/** A product's share of the site's energy, from the engine's share run; null figures until that run exists. */
export interface ProductShare { cost: string | null; kg: string | null; said: string; /** F5: of the cost, the overhead spend placed at the site's rest (not energy). */ overhead?: string | null }
/** What the share run could not give to a product (S13's named remainder), with its reasons; null with no run. */
export interface Remainder { cost: string; kg: string; reasons: string[]; overhead?: string }
export interface Drawing {
  site: { name: string; cost: string | null; scope1Kg: string | null; scope2Kg: string | null; totalKg: string | null }
  streams: DrawnStream[]
  lanes: DrawnLane[]
  products: DrawnProduct[]
  remainder: Remainder | null
  /** Not on the map: left off (not drawn), rejected, or a question still open. */
  leftOff: Array<{ id: number; name: string; why: string }>
}

/** A charge as Site's answer gives it (lib/workspace/site-books.ts SiteCharge). */
export interface EngineCharge { service: string; label: string; cost: string; quantity: string | null; unit: string | null; cell: string }
export interface EngineSite {
  name: string; energyCost: string | null; scope1Kg: string | null; scope2LocationKg: string | null; charges: EngineCharge[]
  /** Site's scope 1 and 2 (location) total and each stream's kg in it, by the stream's word ("Electricity"), when known. */
  totalKg?: string | null
  streamKg?: Record<string, string | null>
}
/** A product's share as Stage 4's run gives it (S13 rows), by the product's name; a null product is the remainder. */
export interface EngineShare { product: string | null; cost: string; kg: string; year: number; reason: string | null; overhead?: string }

/** The bills' service a stream's printed name stands for. */
const SERVICE_OF: Array<[RegExp, string[]]> = [
  [/^(electricity|electric|electrical|power|grid electricity|purchased electricity)$/, ['electricity']],
  [/^(natural gas|gas|nat gas|natural gas \(ng\))$/, ['naturalGas']],
  [/^(propane|lpg|liquefied petroleum gas|lp gas)$/, ['propane', 'lpg']],
  [/^(fuel oil|fuel oil no\.? 2|no\.? 2 fuel oil|distillate fuel oil|diesel|heating oil)$/, ['fuelOil2']],
  [/^(steam)$/, ['steam']],
  [/^(water)$/, ['water']],
]
export const WORD_OF: Record<string, string> = { electricity: 'Electricity', naturalGas: 'Natural gas', propane: 'Propane', lpg: 'LPG', fuelOil2: 'Fuel oil No. 2', steam: 'Steam', water: 'Water', heat: 'Heat', air: 'Compressed air' }
export function servicesOf(name: string): string[] {
  const n = sameName(name)
  const exact = SERVICE_OF.find(([re]) => re.test(n))?.[1]
  if (exact) return exact
  // A row's own words ("Total yearly electricity demand (kW-month-year)"), by the rule the bill reader uses.
  const said = serviceOf(name)
  return said ? [said.service_kind] : []
}

const tierOf = (p: ProposalRow): Tier | null => p.answeredTier ?? p.tier
const parentOf = (p: ProposalRow): number | null => (p.answeredTier ? p.answeredParentId : p.parentId)
const rowNo = (p: ProposalRow) => Math.min(...p.cites.map((c) => Number(/row\s+(\d+)/i.exec(c.row)?.[1] ?? 1e9)), 1e9)

export function drawPlant(proposals: ProposalRow[], engine: EngineSite, shares: EngineShare[] | null): Drawing {
  const shown = proposals.filter((p) => p.status !== 'rejected' && tierOf(p) != null && !(p.question && p.status === 'draft'))
  const look = (p: ProposalRow): Look => (p.status === 'accepted' ? 'accepted' : 'draft')
  const byId = new Map(shown.map((p) => [p.id, p]))
  // A place is drawn only when the chain above it is drawn too.
  const reaches = (p: ProposalRow, seen = new Set<number>()): boolean => {
    const parent = parentOf(p)
    if (parent == null) return true
    if (seen.has(p.id)) return false
    seen.add(p.id)
    const up = byId.get(parent)
    return !!up && PLACE_TIERS.includes(tierOf(up)!) && reaches(up, seen)
  }
  const places = shown.filter((p) => PLACE_TIERS.includes(tierOf(p)!) && reaches(p))
  const placed = new Set(places.map((p) => p.id))
  const children = (id: number | null) => places.filter((p) => parentOf(p) === id).sort((a, b) => rowNo(a) - rowNo(b) || a.name.localeCompare(b.name))
  const drawn = (p: ProposalRow, depth: number): DrawnPlace => ({ id: p.id, name: p.name, tier: tierOf(p)!, look: look(p), depth, serves: p.serves.filter((s) => byId.has(s)), cites: p.cites })
  const lanes: DrawnLane[] = children(null).map((top) => {
    const inside: DrawnPlace[] = []
    const walk = (id: number, depth: number) => { for (const c of children(id)) { inside.push(drawn(c, depth)); walk(c.id, depth + 1) } }
    walk(top.id, 1)
    return { line: drawn(top, 0), inside }
  })

  // A product's lines at every place it was made, added up exactly (each line is already to the cent and the gram).
  const shareOf = (name: string): ProductShare => {
    if (!shares) return { cost: null, kg: null, said: "its share of the site's energy is not worked out yet" }
    const mine = shares.filter((x) => x.product != null && sameName(x.product) === sameName(name))
    if (!mine.length) return { cost: null, kg: null, said: 'no share: nothing made of it is recorded for the year' }
    const cost = mine.reduce((a, x) => a.plus(x.cost), new Decimal(0)).toFixed(2)
    const kg = mine.reduce((a, x) => a.plus(x.kg), new Decimal(0)).toFixed(3)
    const overhead = mine.reduce((a, x) => a.plus(x.overhead ?? 0), new Decimal(0))
    return { cost, kg, ...(overhead.gt(0) ? { overhead: overhead.toFixed(2) } : {}), said: overhead.gt(0) ? `its share of the site's energy and overhead in ${mine[0].year}` : `its share of the site's energy in ${mine[0].year}, by units made` }
  }
  const rest = shares?.filter((x) => x.product == null) ?? null
  const remainder: Remainder | null = rest && rest.length
    ? { cost: rest.reduce((a, x) => a.plus(x.cost), new Decimal(0)).toFixed(2), kg: rest.reduce((a, x) => a.plus(x.kg), new Decimal(0)).toFixed(3), overhead: rest.reduce((a, x) => a.plus(x.overhead ?? 0), new Decimal(0)).toFixed(2), reasons: [...new Set(rest.map((x) => x.reason).filter((r): r is string => !!r))] }
    : null
  const products: DrawnProduct[] = shown.filter((p) => tierOf(p) === 'product').map((p) => ({
    id: p.id, name: p.name, look: look(p), cites: p.cites, share: shareOf(p.name),
    through: places.filter((x) => x.serves.includes(p.id)).map((x) => x.id),
  }))

  // Streams: every service the year's bills carry (the engine's), and every stream the files name.
  const charges = (services: string[]) => engine.charges.filter((c) => services.includes(c.service))
  const sum = (cs: EngineCharge[]) => (cs.length ? cs.reduce((a, c) => a.plus(c.cost), new Decimal(0)).toFixed(2) : null)
  const streams: DrawnStream[] = []
  const covered = new Set<string>()
  // One stream per service: electricity used, its demand and its fees are three rows of one stream (their charges).
  const byService = new Map<string, DrawnStream>()
  for (const p of shown.filter((x) => tierOf(x) === 'energy').sort((a, b) => rowNo(a) - rowNo(b))) {
    const services = servicesOf(p.name)
    const key = services.length ? services.join('|') : `printed:${sameName(p.name)}`
    const at = byService.get(key)
    if (at) {
      at.ids.push(p.id)
      at.printed.push(p.name)
      if (look(p) === 'draft') at.look = 'draft'
      continue
    }
    services.forEach((s) => covered.add(s))
    const cs = charges(services)
    const word = services.length ? WORD_OF[services[services.length - 1]] ?? p.name : p.name
    const stream: DrawnStream = { name: word, id: p.id, ids: [p.id], printed: [p.name], look: look(p), charges: cs, cost: sum(cs), kg: engine.streamKg?.[word] ?? null }
    byService.set(key, stream)
    streams.push(stream)
  }
  for (const service of [...new Set(engine.charges.map((c) => c.service))]) {
    if (covered.has(service)) continue
    const cs = charges([service])
    const word = WORD_OF[service] ?? cs[0]?.label ?? service
    streams.push({ name: word, id: null, ids: [], printed: [], look: 'accepted', charges: cs, cost: sum(cs), kg: engine.streamKg?.[word] ?? null })
  }

  const leftOff = proposals.filter((p) => !placed.has(p.id) && !products.some((x) => x.id === p.id) && !streams.some((s) => s.ids.includes(p.id))).map((p) => ({
    id: p.id, name: p.name,
    why: p.status === 'rejected' ? 'rejected' : p.question && p.status === 'draft' ? 'a question is open' : tierOf(p) === 'not_drawn' ? 'not a place, a product made here or an energy stream' : 'the place above it is not on the map',
  }))
  return {
    site: { name: engine.name, cost: engine.energyCost, scope1Kg: engine.scope1Kg, scope2Kg: engine.scope2LocationKg, totalKg: engine.totalKg ?? null },
    streams, lanes, products, remainder, leftOff,
  }
}
