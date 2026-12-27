/**
 * The expert's side of the exam (docs/testing/v2-sprint/T7.md): the plants as the engine and the expert may see them, and
 * the lists they make. It takes a plant only through the strict form below, so a recommendation, or how many there were,
 * cannot come in: a file with any other field is refused whole. It names no file of answers and has no way to one.
 */
import { z } from 'zod'
import { AgentFailed, costUsd } from '@/lib/agent/call'
import { askExpert, type Ask } from '@/lib/agent/expert/ask'
import { possibleChanges, topTen } from '@/lib/agent/expert/changes'
import type { EnergyFact, PlantFacts } from '@/lib/agent/expert/facts'
import { PAST } from '@/lib/agent/expert/past'
import { buildPayload } from '@/lib/agent/expert/payload'
import { recordsToAsk } from '@/lib/agent/expert/records'

const text = z.string().max(40).nullable()
export const ExamPlant = z.object({
  ID: z.string().regex(/^[A-Z0-9]{6}$/), NAICS: text, EC_plant_usage: text, EC_plant_cost: text, ED_plant_usage: text, ED_plant_cost: text, E2_plant_usage: text, E2_plant_cost: text, other_fuel: z.boolean(),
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
 * What a trial gave: each plant's ten, what each plant's calls used, the plants being asked right now, and why it stopped
 * before the last plant, if it did.
 */
export interface Asked { lists: ExamList[]; spent: Spent; stopped: string | null; refused: string[]; asking: string[]; calls: Array<{ id: string; tokensIn: number; tokensOut: number; servedBy: string | null; askedAgain: boolean | null; said: string | null }> }
/**
 * The expert's ten for each plant, `atOnce` plants at a time. A reply refused twice scores as an empty list: it is never
 * filled from the engine's own. `most` is what Shreya allows, in dollars at the list price: a plant is asked only when it and every plant
 * being asked could each take the most (`perPlant`) and still fit. A call that failed without saying what it used may still
 * be billed, so it counts as the most, and no other plant is asked. `before` is a trial that was cut short: its lists stand,
 * the plants it was asking count as the most, and only plants without a list are asked. Once `rest` says so no other plant is
 * asked, and those being asked are waited for.
 */
export async function expertLists(plants: ExamPlant[], ask: Ask, most: number, perPlant: Spent, keep: (sofar: Asked) => void = () => {}, { atOnce = 1, before, rest = () => false }: { atOnce?: number; before?: Asked; rest?: () => boolean } = {}): Promise<Asked> {
  const done = new Set(before?.lists.map((l) => l.id))
  const got: Asked = { lists: [...(before?.lists ?? [])], spent: { ...(before?.spent ?? { tokensIn: 0, tokensOut: 0 }) }, stopped: null, refused: (before?.refused ?? []).filter((id) => done.has(id)), asking: [], calls: [...(before?.calls ?? [])] }
  const spend = (s: Spent) => { got.spent.tokensIn += s.tokensIn; got.spent.tokensOut += s.tokensOut }
  for (const id of before?.asking ?? []) { spend(perPlant); got.calls.push({ id, ...perPlant, servedBy: null, askedAgain: null, said: 'cut short while it was being asked: counted as the most it could take' }) }

  const one = async (p: ExamPlant) => {
    const f = factsOf(p), code = new Map(possibleChanges(f).map((c) => [c.id, c.code]))
    let top: string[] = [], uncounted = false
    const counted: Ask = async (q) => { try { return await ask(q) } catch (e) { if (e instanceof AgentFailed && !e.tokensIn && !e.tokensOut) uncounted = true; throw e } }
    try {
      const a = await askExpert(examPayload(p), counted)
      top = a.output.picks.map((x) => code.get(x.change)!)
      spend(a)
      got.calls.push({ id: p.ID, tokensIn: a.tokensIn, tokensOut: a.tokensOut, servedBy: a.servedBy, askedAgain: a.askedAgain, said: a.refusedFirst.join(' ') || null })
    } catch (e: any) {
      if (e?.name !== 'AgentFailed') throw e
      const used = uncounted ? { tokensIn: e.tokensIn + perPlant.tokensIn, tokensOut: e.tokensOut + perPlant.tokensOut } : { tokensIn: e.tokensIn, tokensOut: e.tokensOut }
      got.refused.push(p.ID); spend(used)
      got.calls.push({ id: p.ID, ...used, servedBy: e.servedBy ?? null, askedAgain: null, said: e.message })
      if (uncounted) { got.stopped ??= `stopped at plant ${got.lists.length + 1}, a call that did not say what it used, so it is counted as the most it could: ${e.message}` }
    }
    got.asking = got.asking.filter((id) => id !== p.ID)
    if (!uncounted) got.lists.push({ id: p.ID, top, figures: figures(f) })
    keep(got)
  }
  const fits = (n: number) => costUsd(got.spent.tokensIn + n * perPlant.tokensIn, got.spent.tokensOut + n * perPlant.tokensOut) <= most
  const running = new Set<Promise<void>>()
  for (const p of plants.filter((x) => !done.has(x.ID))) {
    while (running.size && (running.size >= atOnce || !fits(running.size + 1))) await Promise.race(running)
    if (!got.stopped && !fits(1)) got.stopped = `stopped after ${got.lists.length} plants: the next could pass the amount allowed`
    if (!got.stopped && rest()) got.stopped = `resting after ${got.lists.length} plants: the same command goes on`
    if (got.stopped) break
    got.asking.push(p.ID); keep(got)
    const r: Promise<void> = one(p).finally(() => running.delete(r)); running.add(r)
  }
  await Promise.all(running)
  return got
}
