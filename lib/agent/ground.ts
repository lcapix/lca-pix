/**
 * The grounding check: what the agent answered is kept only where it rests on what it was given.
 *
 * - An item whose name is not the name given for its id, or whose id was never given, is dropped (an invented name).
 * - An item that cites a row it was not given for that name (the name is not printed at that row) is dropped.
 * - An item whose parent or product is not a given name is dropped (an invented place or product).
 * - An item whose parent is not kept as a place above it becomes a plain question (its place is not settled).
 * - A given name the agent did not answer becomes a plain question.
 * The answer is validated against OUTPUT_SCHEMA before any of this (lib/agent/call.ts).
 *
 * When the first answer leaves names out, the agent is asked once more about only those (lib/agent/answer.ts). The
 * second answer is checked by the same rules against what that second request gave it, and the two are kept as one
 * map: the structure is checked across both, and a name neither answered is the plain question.
 */
import { z } from 'zod'
import { sameName, type PlantName, type Sighting } from './names'
import { PLACE_TIERS, TIERS, type AgentPayload, type PayloadKey, type PayloadName, type Tier } from './payload'

export const AgentOutput = z.object({
  placed: z.array(z.object({
    id: z.string(), name: z.string(), tier: z.enum(TIERS), parent: z.string(), parent_name: z.string(),
    serves: z.array(z.string()), rows: z.array(z.string()), why: z.string(),
  }).strict()),
  questions: z.array(z.object({ id: z.string(), name: z.string(), question: z.string(), rows: z.array(z.string()) }).strict()),
}).strict()
export type AgentOutput = z.infer<typeof AgentOutput>

export interface KeptPlacement {
  /** The payload id (N3). */
  id: string
  name: PlantName
  tier: Tier
  /** The parent's payload id, or null for the site. */
  parent: string | null
  serves: string[]
  rows: Sighting[]
  why: string
}
export interface KeptQuestion { id: string; name: PlantName; question: string; rows: Sighting[] }
export interface Dropped { id: string; name: string; why: string; invented: boolean }
export interface Grounded {
  placed: KeptPlacement[]
  questions: KeptQuestion[]
  dropped: Dropped[]
  /** The ids of the given names no answer settled (each is asked as "It was not placed."). */
  leftOut: string[]
}
/** The second answer, about the names the first left out, and what that request gave the agent. */
export interface Retry { output: AgentOutput; sent: AgentPayload }

const RANK: Partial<Record<Tier, number>> = { line: 1, stage: 2, operation: 3, task: 4 }
const isPlace = (t: Tier) => PLACE_TIERS.includes(t)

export function ground(out: AgentOutput, payload: AgentPayload, key: PayloadKey, retry?: Retry): Grounded {
  const given = new Map(payload.names.map((n) => [n.id, n]))
  const dropped: Dropped[] = []
  const answered = new Set<string>()
  const drop = (id: string, name: string, why: string, invented: boolean) => dropped.push({ id, name, why, invented })
  // A name and the rows it cites, checked against what that request gave for that id.
  const check = (gave: Map<string, PayloadName>, id: string, name: string, rows: string[]): { ok: true; sightings: Sighting[] } | { ok: false } => {
    const g = gave.get(id)
    if (!g) { drop(id, name, `"${name}" is not a name it was given`, true); return { ok: false } }
    if (sameName(name) !== sameName(g.name)) { drop(id, name, `"${name}" is not the name given (${g.name})`, true); return { ok: false } }
    if (answered.has(id)) { drop(id, name, `${g.name} was answered twice; the first answer is kept`, false); return { ok: false } }
    if (!rows.length) { drop(id, g.name, `${g.name} cites no row`, false); return { ok: false } }
    const foreign = rows.filter((r) => !g.rows.includes(r))
    if (foreign.length) { drop(id, g.name, `${g.name} is not printed at ${foreign.join(', ')}`, false); return { ok: false } }
    answered.add(id)
    return { ok: true, sightings: rows.map((r) => key.rows.get(id)!.get(r)!) }
  }

  // Each answer against what its own request gave: the second request gave only the names the first left out.
  const answers = [{ out, gave: given }]
  if (retry) answers.push({ out: retry.output, gave: new Map(retry.sent.names.filter((n) => given.has(n.id)).map((n) => [n.id, given.get(n.id)!])) })
  const questions: KeptQuestion[] = []
  let placed: KeptPlacement[] = []
  for (const { out: a, gave } of answers) {
    for (const q of a.questions) {
      const c = check(gave, q.id, q.name, q.rows)
      if (c.ok) questions.push({ id: q.id, name: key.names.get(q.id)!, question: q.question.trim(), rows: c.sightings })
    }
    for (const p of a.placed) {
      const c = check(gave, p.id, p.name, p.rows)
      if (!c.ok) continue
      const g = gave.get(p.id)!
      if (p.parent !== 'SITE') {
        const parent = gave.get(p.parent)
        if (!parent || sameName(parent.name) !== sameName(p.parent_name)) { answered.delete(p.id); drop(p.id, g.name, `its parent "${p.parent_name}" is not a name it was given`, true); continue }
        if (p.parent === p.id) { answered.delete(p.id); drop(p.id, g.name, `${g.name} cannot sit under itself`, false); continue }
      }
      const strange = p.serves.filter((s) => !gave.has(s))
      if (strange.length) { answered.delete(p.id); drop(p.id, g.name, `it names products it was not given (${strange.join(', ')})`, true); continue }
      placed.push({ id: p.id, name: key.names.get(p.id)!, tier: p.tier, parent: p.parent === 'SITE' ? null : p.parent, serves: isPlace(p.tier) ? [...new Set(p.serves)] : [], rows: c.sightings, why: p.why.trim() })
    }
  }

  // The structure must hold: a parent is kept as a place at a higher tier, a product served is kept as a product.
  // What fails becomes a question, and so does whatever sat under it, until nothing changes.
  for (;;) {
    const at = new Map(placed.map((p) => [p.id, p]))
    const unsettled = placed.filter((p) => {
      if (p.parent === null) return false
      const parent = at.get(p.parent)
      if (!parent || !isPlace(parent.tier)) return true
      return isPlace(p.tier) && (RANK[parent.tier] ?? 0) >= (RANK[p.tier] ?? 0)
    })
    for (const p of placed) p.serves = p.serves.filter((s) => at.get(s)?.tier === 'product')
    if (!unsettled.length) break
    const gone = new Set(unsettled.map((p) => p.id))
    placed = placed.filter((p) => !gone.has(p.id))
    for (const p of unsettled) {
      const parent = p.parent ? payload.names.find((n) => n.id === p.parent)?.name : null
      questions.push({ id: p.id, name: p.name, rows: p.rows, question: `Where does ${p.name.name} sit? The files link it to ${parent ?? 'another name'}, which is not a place above it on the map.` })
    }
  }

  // Every given name is answered: one the agent left out is a question.
  const seen = new Set([...placed.map((p) => p.id), ...questions.map((q) => q.id)])
  const leftOut: string[] = []
  for (const n of payload.names) {
    if (seen.has(n.id)) continue
    leftOut.push(n.id)
    questions.push({ id: n.id, name: key.names.get(n.id)!, rows: n.rows.map((r) => key.rows.get(n.id)!.get(r)!), question: `Where does ${n.name} go on the plant map? It was not placed.` })
  }
  return { placed, questions, dropped, leftOut }
}
