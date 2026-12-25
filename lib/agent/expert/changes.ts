/**
 * The engine's list of possible changes for one plant, each with $ and kg CO2e a year worked from the plant's own bills
 * and a cited share, or the reason it cannot be worked. No model is asked, and no figure here comes from one.
 *
 * Which changes, and in what order: how often past DOE plants (FY2010 to FY2021) of the same trade were told each one,
 * pulled toward all plants as if 40 more plants had said the overall share, so a small trade does not swing the list.
 * What needs natural gas is left out for a plant that buys none; what is on Plan or was turned down is left out.
 *
 * How much: the middle share of its own electricity, demand or gas that the change saved at past plants of about the same
 * size (a quarter of plants in each size), times this plant's own year. $ at its own bills, kg at its own factor.
 */
import { D, RESOURCES } from '@/lib/forecast/changes'
import { energyOf, isWhole, type Cite, type PlantFacts } from './facts'
import { PAST, tradeOf, type PastChange, type Resource } from './past'
import { ASK_AN_ENGINEER, reuseOf, type Reuse } from './reuse'

/** How many of the engine's list a model may choose from. */
export const LIST_LENGTH = 40
const PULL = 40

export interface ChangeLine { resource: string; quantity: string | null; unit: string; saves: string; kg: string | null; how: string }
export interface Change {
  /** Its label on the list (C1, C2, ...). */
  id: string
  /** ITAC's code, or "reuse:<waste>". */
  code: string
  kind: 'energy' | 'other' | 'reuse'
  words: string
  /** What it saves a year, by what it saves; empty when it cannot be worked. */
  lines: ChangeLine[]
  saves: string | null
  savesFrom: string | null
  savesTo: string | null
  kg: string | null
  /** Why a figure is not known; null when both are. */
  missing: string | null
  /** How many past plants were told this: of the same trade when that is known, else of all. */
  told: { plants: number; of: number; trade: boolean } | null
  /** Past plants of its size behind the share, and the years they took to pay back (lower quarter, middle, upper). */
  sizePeers: number | null
  payback: number[] | null
  howSure: string
  firmUp: string
  uses: Resource[]
  cites: Cite[]
  reuse?: Reuse
}

const pct = (x: number) => `${D(x).times(100).toSignificantDigits(3).toFixed()}%`
const usd = (x: string) => `$${Math.round(Number(x)).toLocaleString('en-US')}`

/** What a person could bring that would turn the past plants' share into this plant's own figure. */
const FIRM: Array<[RegExp, string]> = [
  [/^2\.71/, 'A count of your lamps with their watts and the hours they are on.'],
  [/^2\.42/, 'The compressor\'s nameplate power, its pressure and hours, and a leak survey.'],
  [/^2\.41/, 'A list of motors with their power, load and hours.'],
  [/^2\.(1|2)/, 'A test of the burner or boiler: fuel used, stack temperature and hours.'],
  [/^2\.3/, 'The electricity meter\'s 15 minute readings for a month.'],
  [/^2\.7[2-4]/, 'The heating and cooling settings and hours.'],
  [/^2\.6/, 'The hours each machine is on, and the hours it is needed.'],
  [/^2\.8/, 'The rate sheet of your electricity or gas supplier.'],
  [/^2\.9/, 'A supplier\'s quote for your site.'],
  [/^2\./, 'A supplier\'s quote for your site.'],
  [/^3\./, 'A count of that waste for a month, and what you pay to have it taken away.'],
  [/^4\./, 'Hours worked and pieces scrapped at that step for a month.'],
]
const firmUp = (code: string) => FIRM.find(([re]) => re.test(code))![1]

/** The share of past plants told a change, for this plant's trade. */
export function toldShare(c: PastChange, trade: string | null): number {
  const all = c.plants / PAST.plants
  const t = trade ? PAST.industries[trade] : null
  return t ? ((t.told[c.code] ?? 0) + PULL * all) / (t.plants + PULL) : all
}

/** The share a past plant of this size saved: lower quarter, middle, upper quarter, and how many plants say so. */
export function shareAt(c: PastChange, r: Resource, use: string): { share: number[]; plants: number; sized: boolean } | null {
  const s = c.shares[r]
  if (!s) return null
  const band = PAST.sizeCuts[r].filter((x) => D(use).gt(x)).length
  const b = s.bands[band]
  return b ? { share: b, plants: s.n, sized: true } : { share: s.all, plants: s.n, sized: false }
}

function worked(c: PastChange, f: PlantFacts): Pick<Change, 'lines' | 'saves' | 'savesFrom' | 'savesTo' | 'kg' | 'missing' | 'sizePeers' | 'uses' | 'cites'> {
  const none = (missing: string, uses: Resource[] = [], cites: Cite[] = []) => ({ lines: [], saves: null, savesFrom: null, savesTo: null, kg: null, missing, sizePeers: null, uses, cites })
  if (!c.main) return none(`${c.code.startsWith('2.') ? 'Past plants saved charges or other costs by it, not mainly kWh or gas' : 'It saves labour, material or waste, not mainly energy'}, and your records do not give what it would change. No figure is worked.`)
  const service = c.main === 'E2' ? 'naturalGas' as const : 'electricity' as const
  const e = energyOf(f, service)
  const what = service === 'electricity' ? 'electricity' : 'natural gas'
  if (!e) return none(`No ${what} bills are on record, so nothing can be worked.`, [c.main])
  if (!isWhole(e)) return none(`The ${what} bills cover ${e.days} days, not a whole year, so a figure a year is not worked.`, [c.main], e.cites)
  const lines: ChangeLine[] = []
  let from = D(0), to = D(0), peers: number | null = null
  const add = (r: Resource, quantity: string, unit: string, cost: string) => {
    const s = shareAt(c, r, quantity)
    if (!s) return
    const units = D(quantity).times(s.share[1]).toDecimalPlaces(4)
    const kg = r === 'ED' || 'reason' in e.factor ? null : units.times(e.factor.kgPerUnit).toDecimalPlaces(9)
    lines.push({
      resource: r, quantity: units.toFixed(), unit, saves: D(cost).times(s.share[1]).toDecimalPlaces(2).toFixed(2), kg: kg?.toFixed() ?? null,
      how: `${pct(s.share[1])} of the year's ${RESOURCES[r].words.replace(' used', '')}, the middle of past DOE plants${s.sized ? ' of this size' : ''} told the same (FY2010 to FY2021), at your own bills`,
    })
    from = from.plus(D(cost).times(s.share[0])); to = to.plus(D(cost).times(s.share[2]))
    peers = Math.max(peers ?? 0, s.plants)
  }
  if (c.main === 'ED') {
    if (!e.demand) return none('The electricity bills on record show no demand charge, so nothing can be worked.', ['ED'], e.cites)
    add('ED', e.demand.quantity, 'kW-month', e.demand.cost)
  } else {
    if (e.quantity == null) return none(`The ${what} bills do not say how much was used, so nothing can be worked.`, [c.main], e.cites)
    if (e.cost == null) return none(`The ${what} bills do not say what the ${what} cost, so no $ is worked.`, [c.main], e.cites)
    add(c.main, e.quantity, e.unit ?? RESOURCES[c.main].unit, e.cost)
    if (c.demandToo && e.demand) add('ED', e.demand.quantity, 'kW-month', e.demand.cost)
  }
  if (!lines.length) return none('Too few past plants say how much it saved, so no figure is worked.', [c.main], e.cites)
  const kgLines = lines.filter((l) => l.resource !== 'ED')
  const kg = kgLines.length && kgLines.every((l) => l.kg != null) ? kgLines.reduce((a, l) => a.plus(l.kg!), D(0)).toFixed() : null
  return {
    lines, saves: lines.reduce((a, l) => a.plus(l.saves), D(0)).toFixed(2), savesFrom: from.toDecimalPlaces(2).toFixed(2), savesTo: to.toDecimalPlaces(2).toFixed(2), kg,
    missing: kg != null ? null : c.main === 'ED' ? 'Carbon not known: lower demand (kW) is not less electricity, so no carbon is counted.' : `Carbon not known: ${'reason' in e.factor ? e.factor.reason : `no factor for ${what}`}.`,
    sizePeers: peers, uses: lines.map((l) => l.resource as Resource), cites: e.cites,
  }
}

function pastEntry(c: PastChange, f: PlantFacts): Omit<Change, 'id'> {
  const trade = tradeOf(f.naics), w = worked(c, f)
  const t = trade ? PAST.industries[trade] : null
  return {
    code: c.code, kind: c.main ? 'energy' : 'other', words: c.words, ...w,
    told: t ? { plants: t.told[c.code] ?? 0, of: t.plants, trade: true } : { plants: c.plants, of: PAST.plants, trade: false },
    payback: c.payback?.years ?? null,
    howSure: w.saves == null ? 'Not known.' : `Rough. Half of past plants fell between ${usd(w.savesFrom!)} and ${usd(w.savesTo!)}; a quarter saved less, a quarter more.`,
    firmUp: firmUp(c.code),
  }
}

function reuseEntry(r: Reuse): Omit<Change, 'id'> {
  return {
    code: r.key, kind: 'reuse', words: r.words, saves: r.saves, savesFrom: r.saves, savesTo: r.savesAtMost, kg: r.kg,
    lines: [
      ...(r.thrownAway.saves != null ? [{ resource: 'M3', quantity: r.thrownAway.weight ?? null, unit: 'kg', saves: r.thrownAway.saves, kg: r.thrownAway.kg, how: 'not sent away: the low end, 40%, of what the hauler charged for it (EPA AP-42 section 4.7)' }] : []),
      ...(r.bought.saves != null ? [{ resource: 'M2', quantity: r.bought.weight ?? null, unit: 'kg', saves: r.bought.saves, kg: r.bought.kg, how: 'not bought again: the weight that comes back at what you pay for it new' }] : []),
    ],
    missing: r.missing, told: null, sizePeers: null, payback: null,
    howSure: r.saves == null ? 'Not known.' : `The low end of a wide published range (40% to 99% comes back). The cost of a still, its power and what is left in it are not in these figures. ${ASK_AN_ENGINEER}`,
    firmUp: 'A test on one drum: how much comes back clean enough to use, and a quote for the still.',
    uses: [], cites: r.cites, reuse: r,
  }
}

/** The list: chemicals that could be used again first, then what past plants of the trade were told, most often first. */
export function possibleChanges(f: PlantFacts, length = LIST_LENGTH): Change[] {
  const skip = new Set([...f.inPlan, ...f.turnedDown])
  const trade = tradeOf(f.naics), gas = !!energyOf(f, 'naturalGas')
  const past = PAST.changes
    .filter((c) => !skip.has(c.code) && (gas || !c.needsGas))
    .map((c) => ({ c, s: toldShare(c, trade) }))
    .sort((a, b) => b.s - a.s || b.c.plants - a.c.plants || a.c.code.localeCompare(b.c.code))
    .slice(0, length).map(({ c }) => pastEntry(c, f))
  const reuse = reuseOf(f).filter((r) => !skip.has(r.key)).map(reuseEntry)
  return [...reuse, ...past].map((c, i) => ({ id: `C${i + 1}`, ...c }))
}

/** The engine's own ten, with no model: its reuse finds, then the changes past plants were told most often. */
export const TOP = 10
export const topTen = (list: Change[]) => [...list.filter((c) => c.kind === 'reuse'), ...list.filter((c) => c.kind !== 'reuse')].slice(0, TOP)
