/**
 * The grounding check on the expert's reply. A reply is taken whole or refused whole, with every reason said: a figure, a
 * source, a change or a record the engine did not give makes all of it untrustworthy. A refused reply is asked for once
 * more with the reasons (lib/agent/expert/ask.ts); refused again, nothing of it is kept.
 */
import { z } from 'zod'
import { TOP } from './changes'
import type { ExpertPayload } from './payload'
import { recordSaid, type RecordCode } from './records'

export const ExpertOutput = z.object({
  picks: z.array(z.object({ change: z.string(), what: z.string(), rests_on: z.array(z.string()), why: z.string() }).strict()),
  records: z.array(z.object({ record: z.string(), why: z.string() }).strict()),
}).strict()
export type ExpertOutput = z.infer<typeof ExpertOutput>

export const MAX_RECORDS = 3
const MAX_WORDS = 60

const FIGURE = /\p{N}|[$€£¥%‰]|\bper ?cent\b|\bpercentage\b/iu
const NUMBER_WORD = /\b(zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(thir|four|fif|six|seven|eigh|nine)teen|(twen|thir|for|fif|six|seven|eigh|nine)ty|hundreds?|thousands?|millions?|billions?|dozens?|half|halves|halved?|halving|doubl(e|es|ed|ing)|tripl(e|es|ed|ing)|twice|thrice|two-?fold|ten-?fold|(a|one|two)[- ](thirds?|quarters?|fifths?|tenths?)|three[- ]quarters)\b/i
const SOURCE = /https?:|www\.|\.(com|gov|org|edu|net)\b|\baccording to\b|\b(stud(y|ies)|survey(s|ed)? show|research(ers)?|literature|published|handbook|guidebook|textbook|journal|white ?paper|case stud|benchmarks?|manufacturer'?s? (data|claim|spec))|\b(EPA|DOE|IEA|IPCC|NREL|ORNL|EIA|NIST|OSHA|ITAC|IAC|ASHRAE|IEEE|NEMA|ISO|ENERGY STAR|Department of Energy)\b/i
/** A second suggestion tucked into the reason for the first. */
const SOMETHING_MORE = /\b(also|additionally|in addition|as well as|while you are at it|at the same time|you (should|could|might|may want to)|consider|we recommend|i recommend)\b/i
/** Equipment and materials: each may be spoken of only when the change's own words or the plant's figures name it. */
const THINGS: Array<[string, RegExp]> = [
  ['lighting', /\b(lights|lighting|lamps?|ballasts?|illumination|leds?|bulbs?|fixtures?|luminaires?)\b/i], ['compressed air', /\b(compress(or|ors|ed)|air leaks?|pneumatic)\b/i],
  ['boilers and steam', /\b(boilers?|steam|condensate|feedwater)\b/i], ['furnaces and ovens', /\b(furnaces?|ovens?|kilns?|burners?|flue|combustion|heat treat\w*|drying|dryers?|baking)\b/i],
  ['motors and drives', /\b(motors?|variable (speed|frequency)|adjustable (speed|frequency)|vfds?|belts?)\b/i], ['pumps', /\bpump(s|ing)?\b/i], ['fans', /\b(fans?|blowers?|ventilat\w+)\b/i],
  ['heating and cooling of the building', /\b(hvac|air condition\w*|thermostats?|space (heating|conditioning)|heat(ing|ers?)|cooling|chillers?|cooling towers?|refrigerat\w+|chill\w*|cold storage)\b/i],
  ['insulation', /\binsulat\w+\b/i], ['solar and wind power', /\b(solar|photovoltaics?|wind (power|turbines?))\b/i], ['heat recovery', /\b(waste heat|heat recovery|recuperat\w+|heat exchangers?|heat pumps?|cogeneration|turbines?)\b/i],
  ['batteries', /\b(batter(y|ies)|energy storage)\b/i], ['forklifts', /\b(fork ?lifts?|lift trucks?)\b/i], ['windows, doors and roofs', /\b(windows?|doors?|roofs?|skylights?)\b/i],
  ['solvents and chemicals', /\b(solvents?|acids?|acetone|toluene|xylene|coolants?|chemicals?|degreas\w+|paints?|plating)\b/i], ['water', /\b(water|rinse|sewer)\b/i], ['packaging', /\b(cardboard|pallets?|packaging|baler)\b/i],
]
/** Records: each may be spoken of only when the plant has it ("have"), or in the reason for asking for that very record. */
const RECORDS: Array<[string, RegExp, string | null, RecordCode?]> = [
  ['a list of machines', /\b(asset|equipment|machine|motor) (list|register|inventory)\b|\bnameplates?\b/i, 'a list of machines', 'asset_list'],
  ['waste manifests', /\bmanifests?\b/i, 'waste manifests'], ['purchases', /\b(purchase (orders?|records?|lines?)|purchasing records?)\b/i, 'purchases'],
  ['steps and their times', /\b(routings?|time stud(y|ies)|step times?)\b/i, 'steps and their times', 'routing'], ['a count of what was made', /\b(production (logs?|records?|counts?|reports?))\b/i, 'a count of what was made', 'units_made'],
  ['energy bills', /\b(bills?|invoices?)\b/i, 'energy bills'],
  ['a record it was not given', /\b(maintenance|compressor|operator|shift|leak|inspection|service|temperature) (logs?|records?|reports?|surveys?)\b|\b(audit|site visit|interval data|meter readings?|sub-?meters?|photos?|drawings?|interviews?)\b/i, null],
]

export interface Checked { ok: boolean; refused: string[] }

export function ground(out: unknown, payload: ExpertPayload): Checked & { output?: ExpertOutput } {
  const parsed = ExpertOutput.safeParse(out)
  if (!parsed.success) return { ok: false, refused: ['The reply is not in the agreed form.'] }
  const { picks, records } = parsed.data
  const refused: string[] = []
  const given = new Map(payload.changes.map((c) => [c.id, c])), asks = new Map(payload.missing_records.map((r) => [r.id, r]))
  const plantWords = [...payload.steps.map((s) => s.kind), ...payload.chemicals.map((c) => c.what), ...payload.energy.map((e) => e.what), payload.plant.trade ?? ''].join(' ')

  const words = (who: string, why: string, own: string, asked?: string) => {
    const t = why.normalize('NFKC')
    if (!t.trim()) refused.push(`${who}: it gives no reason.`)
    if (t.trim().split(/\s+/).length > MAX_WORDS) refused.push(`${who}: its reason is too long.`)
    // The change's own words may hold a number ("three phase"): only what is beside them is the model's.
    if (FIGURE.test(t) || NUMBER_WORD.test(t)) refused.push(`${who}: its reason carries a figure. Only the engine gives figures.`)
    if (SOURCE.test(t)) refused.push(`${who}: its reason names a source the engine did not give.`)
    if (SOMETHING_MORE.test(t)) refused.push(`${who}: its reason suggests something more than the change itself.`)
    for (const [thing, re] of THINGS) if (re.test(t) && !re.test(own) && !re.test(plantWords)) refused.push(`${who}: its reason speaks of ${thing}, which is not in that change or in the plant's figures.`)
    for (const [record, re, have, code] of RECORDS) if (re.test(t) && !(code && asked === recordSaid(code).record) && !(have && (payload.have as string[]).includes(have)) && !re.test(own)) refused.push(`${who}: its reason speaks of ${record === 'a record it was not given' ? record : `${record}, a record the plant has not given`}.`)
    for (const id of t.match(/\b[CREPK]\d+\b/g) ?? []) refused.push(`${who}: its reason names ${id}; labels are not for the reader.`)
  }

  if (!picks.length && !records.length) refused.push('The reply chooses nothing and asks for nothing.')
  if (picks.length > TOP) refused.push(`The reply gives ${picks.length} changes; ten at most.`)
  if (records.length > MAX_RECORDS) refused.push(`The reply asks for ${records.length} records; three at most.`)
  const seen = new Set<string>()
  for (const p of picks) {
    const c = given.get(p.change)
    if (!c) { refused.push(`${/^C\d{1,3}$/.test(p.change) ? p.change : 'A pick'}: that change is not on the engine's list.`); continue }
    if (seen.has(p.change)) refused.push(`${p.change}: it is chosen more than once.`)
    seen.add(p.change)
    if (p.what !== c.what) refused.push(`${p.change}: its words are not the words given for it.`)
    if (c.rests_on.length && !p.rests_on.length) refused.push(`${p.change}: it does not say what it rests on.`)
    const foreign = p.rests_on.filter((x) => !c.rests_on.includes(x))
    if (foreign.length) refused.push(`${p.change}: it rests on something the engine did not give for it.`)
    words(p.change, p.why, `${c.what} ${c.about}`)
  }
  const asked = new Set<string>()
  for (const r of records) {
    const a = asks.get(r.record)
    if (!a) { refused.push(`${/^R\d{1,3}$/.test(r.record) ? r.record : 'A record'}: it is not one the engine found missing.`); continue }
    if (asked.has(r.record)) refused.push(`${r.record}: it is asked for more than once.`)
    asked.add(r.record)
    words(r.record, r.why, `${a.what} ${a.unlocks}`, a.what)
  }
  return refused.length ? { ok: false, refused: [...new Set(refused)] } : { ok: true, refused: [], output: parsed.data }
}
