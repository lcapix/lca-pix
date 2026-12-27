/**
 * What the expert sends to the Anthropic API, and nothing else (V2 sprint T7; the rule: "may see the year's totals, shares
 * and step figures with customer, supplier and people's names removed").
 *
 * WHAT GOES: the trade (three digits of its industry code, with the Census Bureau's words); the year's electricity and
 * fuel, each as its total, its cost, its share of the energy cost and its carbon; each step as the KIND of work it is, in
 * our own words, with its hours and kWh; each chemical thrown away or bought, in our own words, with its weight, cost and
 * carbon; the engine's list of possible changes with the engine's figures; and the records the engine found missing.
 *
 * WHAT NEVER GOES: any word the company typed or a file printed. Not one: names of customers, suppliers, people, products,
 * steps, machines, wastes and files, addresses, notes, the company's and the site's names, account and meter numbers, the
 * state, the grid region, dates and the year. This does not rest on finding names and taking them out: every word that
 * goes is written in this repository (KNOWN below), and assertKnown() refuses to send anything else.
 */
import { D } from '@/lib/forecast/changes'
import { CHEMICALS, chemical } from './chemicals'
import type { Change } from './changes'
import { GROUP_WORDS, groupOf } from './groups'
import { STEP_KINDS, type PlantFacts, type Service } from './facts'
import { PAST, TRADES, tradeOf } from './past'
import { RECORD_CODES, recordSaid, type Ask } from './records'

const ENERGY_WORDS: Record<Service, string> = { electricity: 'electricity', naturalGas: 'natural gas', otherFuel: 'another fuel' }
const HAVE = { energy: 'energy bills', steps: 'steps and their times', machines: 'a list of machines', waste: 'waste manifests', purchases: 'purchases', made: 'a count of what was made' } as const
export type Have = (typeof HAVE)[keyof typeof HAVE]

export interface ExpertPayload {
  plant: { trade_code: string | null; trade: string | null; money_in: string }
  energy: Array<{ id: string; what: string; used: string | null; unit: string | null; cost: string | null; share_of_energy_cost: string | null; demand_cost: string | null; kg_co2e: string | null; bill_days: number }>
  steps: Array<{ id: string; kind: string; hours: string | null; kwh: string | null; share_of_electricity: string | null }>
  chemicals: Array<{ id: string; what: string; flow: 'thrown away' | 'bought'; kg: string | null; cost: string | null; kg_co2e: string | null }>
  changes: Array<{ id: string; what: string; about: string; saves: string | null; saves_from: string | null; saves_to: string | null; kg_co2e: string | null; not_known: boolean; past_plants_told: number | null; of_past_plants: number | null; same_trade: boolean; rests_on: string[] }>
  missing_records: Array<{ id: string; what: string; unlocks: string }>
  have: Have[]
}

const round = (x: string | null, dp: number) => (x == null ? null : D(x).toDecimalPlaces(dp).toFixed())
const share = (a: string | null, of: ReturnType<typeof D>) => (a == null || of.lte(0) ? null : `${D(a).div(of).times(100).toDecimalPlaces(1).toFixed()}%`)

export function buildPayload(f: PlantFacts, list: Change[], asks: Ask[]): ExpertPayload {
  const trade = tradeOf(f.naics)
  const spent = f.energy.reduce((a, e) => a.plus(e.cost ?? 0).plus(e.demand?.cost ?? 0), D(0))
  const energy = f.energy.map((e, i) => ({
    id: `E${i + 1}`, what: ENERGY_WORDS[e.service], used: round(e.quantity, 0), unit: e.unit === 'kWh' || e.unit === 'MMBtu' ? e.unit : null, cost: round(e.cost, 2),
    share_of_energy_cost: share(e.cost, spent), demand_cost: round(e.demand?.cost ?? null, 2),
    kg_co2e: e.quantity == null || 'reason' in e.factor ? null : D(e.quantity).times(e.factor.kgPerUnit).toDecimalPlaces(0).toFixed(), bill_days: e.days,
  }))
  const kwh = D(f.energy.find((e) => e.service === 'electricity')?.quantity ?? 0)
  const steps = f.steps.map((s, i) => ({ id: `P${i + 1}`, kind: s.kind, hours: round(s.hours, 0), kwh: round(s.kwh, 0), share_of_electricity: share(s.kwh, kwh) }))
  const flows = [...f.thrownAway.map((x) => ({ x, flow: 'thrown away' as const })), ...f.bought.map((x) => ({ x, flow: 'bought' as const }))]
  const chemicals = flows.map(({ x, flow }, i) => ({
    id: `K${i + 1}`, what: chemical(x.chemical).words, flow, kg: round(x.kg, 0), cost: round(x.paid, 2),
    kg_co2e: x.kg == null || x.kgPerKg == null ? null : D(x.kg).times(x.kgPerKg).toDecimalPlaces(0).toFixed(),
  }))
  const restsOn = (c: Change) => {
    const by = (service: Service) => energy.filter((e) => e.what === ENERGY_WORDS[service]).map((e) => e.id)
    const own = c.kind === 'reuse' ? chemicals.map((k) => k.id) : [...new Set(c.uses.flatMap((r) => by(r === 'E2' ? 'naturalGas' : 'electricity')))]
    return [...own, ...(c.kind === 'energy' ? steps.map((s) => s.id) : []), ...(c.told ? ['T'] : [])]
  }
  return {
    plant: { trade_code: trade, trade: trade ? TRADES[trade] : null, money_in: f.currency },
    energy, steps, chemicals,
    changes: list.map((c) => ({
      id: c.id, what: c.words, about: groupOf(c.code), saves: c.saves, saves_from: c.savesFrom, saves_to: c.savesTo, kg_co2e: round(c.kg, 0), not_known: c.missing != null,
      past_plants_told: c.told?.plants ?? null, of_past_plants: c.told?.of ?? null, same_trade: c.told?.trade ?? false, rests_on: restsOn(c),
    })),
    missing_records: asks.map((a) => ({ id: a.id, what: a.record, unlocks: a.unlocks })),
    have: [
      ...(f.energy.length ? [HAVE.energy] : []), ...(f.steps.length ? [HAVE.steps] : []), ...(f.machines.count ? [HAVE.machines] : []),
      ...(f.thrownAway.length ? [HAVE.waste] : []), ...(f.bought.length ? [HAVE.purchases] : []), ...(f.countsMade ? [HAVE.made] : []),
    ],
  }
}

/** Every word that may go: all of them written in this repository. */
const KNOWN = new Set<string>([
  ...Object.values(ENERGY_WORDS), ...Object.values(HAVE), ...Object.keys(TRADES), ...Object.values(TRADES), 'kWh', 'MMBtu', ...STEP_KINDS, 'thrown away', 'bought',
  ...CHEMICALS.map((c) => c.words), ...CHEMICALS.map((c) => `Use spent ${c.words} again instead of sending it away`), ...PAST.changes.map((c) => c.words), ...GROUP_WORDS,
  ...RECORD_CODES.flatMap((c) => [recordSaid(c).record, recordSaid(c).unlocks]),
])
const LABEL = /^(E|P|K|C|R)\d{1,3}$|^T$/, NUMBER = /^-?\d{1,15}(\.\d{1,2})?%?$/
const FIELDS = new Set(['plant', 'trade_code', 'trade', 'money_in', 'energy', 'id', 'what', 'used', 'unit', 'cost', 'share_of_energy_cost', 'demand_cost', 'kg_co2e', 'bill_days', 'steps', 'kind', 'hours', 'kwh', 'share_of_electricity', 'chemicals', 'flow', 'kg', 'changes', 'about', 'saves', 'saves_from', 'saves_to', 'not_known', 'past_plants_told', 'of_past_plants', 'same_trade', 'rests_on', 'missing_records', 'unlocks', 'have'])

/** Refuses to send anything that is not a label, a number or a word written here. The place is said, never the word. */
export function assertKnown(payload: unknown): void {
  const walk = (v: unknown, at: string): void => {
    if (v == null || typeof v === 'boolean') return
    if (typeof v === 'number') { if (Number.isFinite(v)) return }
    else if (typeof v === 'string') { if (LABEL.test(v) || NUMBER.test(v) || KNOWN.has(v) || (at.endsWith('.money_in') && /^[A-Z]{3}$/.test(v))) return }
    else if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${at}[${i}]`))
    else if (typeof v === 'object') return Object.entries(v).forEach(([k, x]) => { if (!FIELDS.has(k)) throw new Error(`Nothing was sent: ${at} holds a field that is not on the list of what may go`); walk(x, `${at}.${k}`) })
    throw new Error(`Nothing was sent: ${at} holds something that is not on the list of what may go`)
  }
  walk(payload, 'the request')
}

/** The expert's answer, as the API must return it. */
export const OUTPUT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['picks', 'records'],
  properties: {
    picks: {
      type: 'array', description: 'At most ten changes, the best for this plant first.',
      items: {
        type: 'object', additionalProperties: false, required: ['change', 'what', 'rests_on', 'why'],
        properties: {
          change: { type: 'string', description: 'The id of a change on the list (C1, C2, ...).' },
          what: { type: 'string', description: 'Its "what", exactly as given.' },
          rests_on: { type: 'array', items: { type: 'string' }, description: 'Ids from that change\'s own rests_on that your reason uses.' },
          why: { type: 'string', description: 'One or two short plain sentences: why it suits this plant. No number, no source, no other change.' },
        },
      },
    },
    records: {
      type: 'array', description: 'At most three missing records worth asking for, the most useful first.',
      items: {
        type: 'object', additionalProperties: false, required: ['record', 'why'],
        properties: { record: { type: 'string', description: 'The id of a missing record (R1, R2, ...).' }, why: { type: 'string', description: 'One short plain sentence. No number.' } },
      },
    },
  },
} as const

/** The fixed instructions, the same for every company. */
export const SYSTEM = `You help a manufacturing plant choose what to change to cut its cost and carbon. You receive the plant's year as totals and shares, and a list of possible changes. An engine worked every figure on the list. You choose; you never calculate.

Choose at most ten changes from the list, those that an experienced energy assessor walking through this plant would most likely recommend, the best first. Judge by what the trade does, how its energy splits between electricity and fuel, the work its steps do, the chemicals it throws away and buys, how often past plants of the trade were told each change, and what each would save. Choose changes that differ from each other. A change whose figures are not known may still be chosen when it clearly suits the plant.

Rules:
1. Choose only from the list, by id, and repeat its "what" exactly. Never add a change of your own, and never mention equipment, a chemical or a change that is not in that change's "what" or "about", or in the plant's figures: a reason for a change to motors may not speak of the pumps or fans they might drive.
2. In rests_on, give only ids from that change's own rests_on. T stands for what past plants were told.
3. Write no number anywhere in your sentences: no digits, no amounts, no percentages, no numbers in words. The engine's figures are shown beside your sentence.
4. Name no source, study, standard, agency, website or person. You have none to cite.
5. Speak only of records the plant has (listed in "have"). If a missing record would change your choice, ask for it by its id in records, and say in general words what it would show, with no kind of equipment named.
6. Use short plain sentences a plant manager would say.`
