/**
 * The expert's side of the exam (docs/testing/v2-sprint/T7.md): the plants as the engine and the expert may see them, and
 * the lists they make. It takes a plant only through the strict form below, so a recommendation, or how many there were,
 * cannot come in: a file with any other field is refused whole. It names no file of answers and has no way to one.
 */
import { z } from 'zod'
import { askExpert, type Ask } from '@/lib/agent/expert/ask'
import { possibleChanges, topTen } from '@/lib/agent/expert/changes'
import type { EnergyFact, PlantFacts } from '@/lib/agent/expert/facts'
import { PAST } from '@/lib/agent/expert/past'
import { buildPayload } from '@/lib/agent/expert/payload'
import { recordsToAsk } from '@/lib/agent/expert/records'

const text = z.string().max(40).nullable()
export const ExamPlant = z.object({
  ID: z.string().regex(/^[A-Z]{2}\d{4}$/), NAICS: text, EC_plant_usage: text, EC_plant_cost: text, ED_plant_usage: text, ED_plant_cost: text, E2_plant_usage: text, E2_plant_cost: text, other_fuel: z.boolean(),
}).strict()
export type ExamPlant = z.infer<typeof ExamPlant>
export const ExamFile = z.object({ seed: z.number(), drawn: z.array(ExamPlant), fy2026: z.array(ExamPlant) }).strict()

const positive = (v: string | null) => (v != null && Number.isFinite(Number(v)) && Number(v) > 0 ? v : null)
/** The plant as the app would hold it: one whole year of bills. Carbon is not marked, so no factor is given. */
export function factsOf(p: ExamPlant): PlantFacts {
  const factor = { reason: 'not part of the exam' }
  const row = (service: EnergyFact['service'], unit: string, use: string | null, cost: string | null, demand: EnergyFact['demand']): EnergyFact[] =>
    positive(use) || positive(cost) ? [{ service, quantity: positive(use), unit, cost: positive(cost), demand, days: 365, factor, cites: [] }] : []
  const kw = positive(p.ED_plant_usage), kwCost = positive(p.ED_plant_cost)
  return {
    year: null, currency: 'USD', naics: p.NAICS?.replace(/\D/g, '').slice(0, 6) || null, hasRegion: true,
    energy: [...row('electricity', 'kWh', p.EC_plant_usage, p.EC_plant_cost, kw && kwCost ? { quantity: kw, cost: kwCost } : null), ...row('naturalGas', 'MMBtu', p.E2_plant_usage, p.E2_plant_cost, null)],
    countsMade: false, steps: [], burnsFuel: false, machines: { count: 0, withPower: 0, withHours: 0 }, thrownAway: [], bought: [], haulerWithNoManifest: false, inPlan: [], turnedDown: [],
  }
}

export interface ExamList { id: string; top: string[]; figures: Record<string, string> }
const figures = (f: PlantFacts) => Object.fromEntries(possibleChanges(f, PAST.changes.length).flatMap((c) => (c.saves == null ? [] : [[c.code, c.saves]])))
/** The engine's own ten, no model asked. */
export const engineList = (p: ExamPlant): ExamList => { const f = factsOf(p); return { id: p.ID, top: topTen(possibleChanges(f)).map((c) => c.code), figures: figures(f) } }

/** What the expert would be sent for a plant. The plant's id is not in it. */
export const examPayload = (p: ExamPlant) => { const f = factsOf(p); return buildPayload(f, possibleChanges(f), recordsToAsk(f)) }

export interface Spent { tokensIn: number; tokensOut: number }
/**
 * The expert's ten for a plant. A reply refused twice scores as an empty list: it is never filled from the engine's own.
 * `most` is what Shreya allows, in tokens: the next plant is not asked once it could be passed.
 */
export async function expertLists(plants: ExamPlant[], ask: Ask, most: Spent, perPlant: Spent): Promise<{ lists: ExamList[]; spent: Spent; stopped: string | null; refused: string[] }> {
  const lists: ExamList[] = [], refused: string[] = [], spent = { tokensIn: 0, tokensOut: 0 }
  for (const p of plants) {
    if (spent.tokensIn + perPlant.tokensIn > most.tokensIn || spent.tokensOut + perPlant.tokensOut > most.tokensOut) return { lists, spent, refused, stopped: `stopped after ${lists.length} plants: the next could pass the amount allowed` }
    const f = factsOf(p), list = possibleChanges(f), code = new Map(list.map((c) => [c.id, c.code]))
    let top: string[] = []
    try {
      const a = await askExpert(examPayload(p), ask)
      top = a.output.picks.map((x) => code.get(x.change)!)
      spent.tokensIn += a.tokensIn; spent.tokensOut += a.tokensOut
    } catch (e: any) {
      if (e?.name !== 'AgentFailed') throw e
      refused.push(p.ID); spent.tokensIn += e.tokensIn; spent.tokensOut += e.tokensOut
    }
    lists.push({ id: p.ID, top, figures: figures(f) })
  }
  return { lists, spent, stopped: null, refused }
}
