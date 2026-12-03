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
import { sameName } from './names'
import { PLACE_TIERS, type Tier } from './payload'
import type { ProposalRow } from './store'

export type Look = 'draft' | 'accepted'

export interface DrawnPlace { id: number; name: string; tier: Tier; look: Look; depth: number; serves: number[]; cites: ProposalRow['cites'] }
export interface DrawnLane { line: DrawnPlace; inside: DrawnPlace[] }
export interface DrawnProduct { id: number; name: string; look: Look; through: number[]; share: ProductShare; cites: ProposalRow['cites'] }
export interface DrawnStream {
  name: string
  /** The proposal that names it, when the agent placed it; a stream known only from the bills has none. */
  id: number | null
  look: Look
  /** The engine's charges for it this year: what the bills say, each with its source. */
  charges: Array<{ label: string; cost: string; quantity: string | null; unit: string | null; cell: string }>
  /** The charges' cost added up (to the cent), or null when no bill of it is in the year. */
  cost: string | null
}
/** A product's share of the site's energy, from the engine's share run; null figures until that run exists. */
export interface ProductShare { cost: string | null; kg: string | null; said: string }
export interface Drawing {
  site: { name: string; cost: string | null; scope1Kg: string | null; scope2Kg: string | null }
  streams: DrawnStream[]
  lanes: DrawnLane[]
  products: DrawnProduct[]
  /** Not on the map: left off (not drawn), rejected, or a question still open. */
  leftOff: Array<{ id: number; name: string; why: string }>
}

/** A charge as Site's answer gives it (lib/workspace/site-books.ts SiteCharge). */
export interface EngineCharge { service: string; label: string; cost: string; quantity: string | null; unit: string | null; cell: string }
export interface EngineSite { name: string; energyCost: string | null; scope1Kg: string | null; scope2LocationKg: string | null; charges: EngineCharge[] }
/** A product's share as Stage 4's run gives it (S13), by the product's name. */
export interface EngineShare { product: string; cost: string; kg: string }

/** The bills' service a stream's printed name stands for. */
const SERVICE_OF: Array<[RegExp, string[]]> = [
  [/^(electricity|electric|electrical|power|grid electricity|purchased electricity)$/, ['electricity']],
  [/^(natural gas|gas|nat gas|natural gas \(ng\))$/, ['naturalGas']],
  [/^(propane|lpg|liquefied petroleum gas|lp gas)$/, ['propane', 'lpg']],
  [/^(fuel oil|fuel oil no\.? 2|no\.? 2 fuel oil|distillate fuel oil|diesel|heating oil)$/, ['fuelOil2']],
  [/^(steam)$/, ['steam']],
  [/^(water)$/, ['water']],
]
const WORD_OF: Record<string, string> = { electricity: 'Electricity', naturalGas: 'Natural gas', propane: 'Propane', lpg: 'LPG', fuelOil2: 'Fuel oil No. 2', steam: 'Steam', water: 'Water', heat: 'Heat', air: 'Compressed air' }
export function servicesOf(name: string): string[] {
  const n = sameName(name)
  return SERVICE_OF.find(([re]) => re.test(n))?.[1] ?? []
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

  const shareOf = (name: string): ProductShare => {
    if (!shares) return { cost: null, kg: null, said: "its share of the site's energy is not worked out yet" }
    const s = shares.find((x) => sameName(x.product) === sameName(name))
    return s ? { cost: s.cost, kg: s.kg, said: "its share of the site's energy, by what it made" } : { cost: null, kg: null, said: 'no share: nothing made of it is recorded for the year' }
  }
  const products: DrawnProduct[] = shown.filter((p) => tierOf(p) === 'product').map((p) => ({
    id: p.id, name: p.name, look: look(p), cites: p.cites, share: shareOf(p.name),
    through: places.filter((x) => x.serves.includes(p.id)).map((x) => x.id),
  }))

  // Streams: every service the year's bills carry (the engine's), and every stream the files name.
  const charges = (services: string[]) => engine.charges.filter((c) => services.includes(c.service))
  const sum = (cs: EngineCharge[]) => (cs.length ? cs.reduce((a, c) => a.plus(c.cost), new Decimal(0)).toFixed(2) : null)
  const streams: DrawnStream[] = []
  const covered = new Set<string>()
  for (const p of shown.filter((x) => tierOf(x) === 'energy')) {
    const services = servicesOf(p.name)
    services.forEach((s) => covered.add(s))
    const cs = charges(services)
    streams.push({ name: p.name, id: p.id, look: look(p), charges: cs, cost: sum(cs) })
  }
  for (const service of [...new Set(engine.charges.map((c) => c.service))]) {
    if (covered.has(service)) continue
    const cs = charges([service])
    streams.push({ name: WORD_OF[service] ?? cs[0]?.label ?? service, id: null, look: 'accepted', charges: cs, cost: sum(cs) })
  }

  const leftOff = proposals.filter((p) => !placed.has(p.id) && !products.some((x) => x.id === p.id) && !streams.some((s) => s.id === p.id)).map((p) => ({
    id: p.id, name: p.name,
    why: p.status === 'rejected' ? 'rejected' : p.question && p.status === 'draft' ? 'a question is open' : tierOf(p) === 'not_drawn' ? 'not a place, a product made here or an energy stream' : 'the place above it is not on the map',
  }))
  return {
    site: { name: engine.name, cost: engine.energyCost, scope1Kg: engine.scope1Kg, scope2Kg: engine.scope2LocationKg },
    streams, lanes, products, leftOff,
  }
}
