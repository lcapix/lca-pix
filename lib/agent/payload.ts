/**
 * What the base agent sends to the Anthropic API, and nothing else (Shreya's boundary, 2026-12-02: "the bills and our
 * ingestion pipeline is still local right? its just the drawing where the model is doing the mapping for the tiers").
 *
 * WHAT GOES TO THE API, IN FULL:
 *   files   for each file that prints a name: an opaque label ("F1", "F2", ...) and what the intake read it as
 *           ("routing", "work_centers", "production_orders", "bom", "utility_bill", ...). Not its name.
 *   names   for each name: an opaque id ("N1", ...), what the file row says it is (work centre, line, step, operation,
 *           product made here, energy), the name exactly as the file prints it, and the rows it is printed at, each as
 *           "F2 row 3" (the file's label and the row, or the cell for a workbook record read by cell).
 *   the fixed instructions below (SYSTEM), the same for every company.
 * When an answer leaves names out, one second request goes (resend below): the same instructions, and only those names
 * as the first request sent them (id, kind, name, rows), with the labels and kinds of the files their rows cite. It is
 * a part of the first payload and carries nothing the first did not.
 *
 * WHAT NEVER GOES: quantities, amounts, prices, rates, units, dates and years, meter numbers, account numbers, vendors,
 * file names, the company's or site's name, addresses, people, components and the item list's names (materials, never
 * places), codes and cell references, and any other cell of any row. One thing to know: a name goes exactly as printed,
 * so a name that prints its unit goes with it (an ITAC year's stream is printed "Total yearly electricity consumption
 * (kWh)"); the unit column, the usage and the cost of that row do not go. Bills and the reading of every file stay on
 * this machine; the agent sees names only, and the engine computes every number (AG-1).
 *
 * tests/lib/agent/payload.test.ts asserts that a payload built from real readings carries only these fields.
 */
import type { NameKind, PlantName, Sighting } from './names'

export const AGENT_MODEL = 'claude-opus-5-5'

export interface PayloadFile { file: string; kind: string }
export interface PayloadName { id: string; kind: NameKind; name: string; rows: string[] }
export interface AgentPayload { files: PayloadFile[]; names: PayloadName[] }

/** How a payload's labels map back to the kept files and rows (kept locally, never sent). */
export interface PayloadKey {
  /** "F2" -> the file. */
  files: Map<string, { fileId: string; documentId: number | null; fileName: string }>
  /** "N3" -> the name. */
  names: Map<string, PlantName>
  /** For each name ("N3"), its rows as sent ("F2 row 3") and the sighting each stands for. */
  rows: Map<string, Map<string, Sighting>>
}

/** The row within its file: "row 3" from "Book.xlsx › operations.csv row 3", or the cell ("ASSESS!P22871"). */
export function rowWithin(s: Sighting): string {
  if (s.ref.startsWith(s.fileName)) {
    const rest = s.ref.slice(s.fileName.length).trim()
    if (rest) return rest
  }
  const m = /\brow\s+\d+\s*$/i.exec(s.ref)
  return m ? m[0].trim() : s.ref.split(/\s+/).pop() ?? s.ref
}

/** The payload for a set of names, and the local key that turns its labels back into files and rows. */
export function buildPayload(names: PlantName[]): { payload: AgentPayload; key: PayloadKey } {
  const key: PayloadKey = { files: new Map(), names: new Map(), rows: new Map() }
  const fileLabel = new Map<string, string>()
  const files: PayloadFile[] = []
  const label = (s: Sighting) => {
    let f = fileLabel.get(s.fileId)
    if (!f) {
      f = `F${fileLabel.size + 1}`
      fileLabel.set(s.fileId, f)
      key.files.set(f, { fileId: s.fileId, documentId: s.documentId, fileName: s.fileName })
      files.push({ file: f, kind: s.fileKind })
    }
    return f
  }
  const out: PayloadName[] = names.map((n, i) => {
    const id = `N${i + 1}`
    key.names.set(id, n)
    const rows: string[] = []
    const at = new Map<string, Sighting>()
    for (const s of n.seen) {
      const r = `${label(s)} ${rowWithin(s)}`
      if (!at.has(r)) at.set(r, s)
      if (!rows.includes(r)) rows.push(r)
    }
    key.rows.set(id, at)
    return { id, kind: n.kind, name: n.name, rows }
  })
  return { payload: { files, names: out }, key }
}

/**
 * The second request's payload: the names an answer left out, exactly as the first payload sent them (their ids, kinds,
 * names and rows), and the files their rows cite, with the same labels. Nothing that is not in the first payload.
 */
export function resend(payload: AgentPayload, ids: string[]): AgentPayload {
  const names = payload.names.filter((n) => ids.includes(n.id))
  const cited = new Set(names.flatMap((n) => n.rows.map((r) => r.split(' ')[0])))
  return { files: payload.files.filter((f) => cited.has(f.file)), names }
}

/** The tiers a name can be given. Places: line, stage, operation, task. Not places: product, energy, not_drawn. */
export const TIERS = ['line', 'stage', 'operation', 'task', 'product', 'energy', 'not_drawn'] as const
export type Tier = (typeof TIERS)[number]
export const PLACE_TIERS: Tier[] = ['line', 'stage', 'operation', 'task']

/** The agent's answer, as the API must return it (structured output). */
export const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['placed', 'questions'],
  properties: {
    placed: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'tier', 'parent', 'parent_name', 'serves', 'rows', 'why'],
        properties: {
          id: { type: 'string', description: 'The id of the name placed, as given (N1, N2, ...).' },
          name: { type: 'string', description: 'The name exactly as given for that id.' },
          tier: { type: 'string', enum: [...TIERS] },
          parent: { type: 'string', description: 'SITE, or the id of the given name it sits under.' },
          parent_name: { type: 'string', description: '"the site" for SITE, else the parent\'s name exactly as given.' },
          serves: { type: 'array', items: { type: 'string' }, description: 'Ids of the products this place serves; empty for anything else.' },
          rows: { type: 'array', items: { type: 'string' }, description: 'The rows this placement rests on, chosen from this name\'s own rows, as given ("F2 row 3").' },
          why: { type: 'string', description: 'One short plain sentence: what in the rows places it here.' },
        },
      },
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'question', 'rows'],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          question: { type: 'string', description: 'One plain question a plant manager can answer, saying what is missing.' },
          rows: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
} as const

/** The fixed instructions, the same for every company. */
export const SYSTEM = `You map a manufacturing plant's own names to its plant map, so the plant can be drawn. You receive only names: for each, what the file row says it is, and the rows (file label and row) it is printed at. You never see quantities, prices or dates, and you never give any number.

The plant map is a tree under the site. Its places carry one of four tiers:
- line: a production line, cell or area that products move through. A work centre that no line in the files sits above is a line of its own, directly under the site.
- stage: a part of a line where one kind of work is done (a work centre or machine group the files place on a line).
- operation: one step of a product's routing, done at a line or stage. Its parent is the work centre or line printed on the same routing row.
- task: a step inside an operation.
The tiers are names a place can carry, never a required depth: use only the tiers the files show, and skip the rest.
Three other outcomes:
- product: something this plant makes (a production order, a routing or a recipe's first row names it). Its parent is SITE.
- energy: an energy stream on the bills (electricity, natural gas, a fuel). It flows into the place its meter serves; nothing you are given says a meter serves a line, so its parent is SITE.
- not_drawn: a name that is none of these (a part bought in, an item only sold). Its parent is SITE.

Rules:
1. Use only the names you are given, by their ids. Never invent a name, a place or a product. Repeat each name exactly as given.
2. Cite, for each name, only rows from that name's own list. Names printed on the same row are linked by it: an operation and a work centre on one routing row means the operation is done there; a product on that row means the operation serves that product.
3. For each place, list in serves the products it serves (their ids), from the rows that link them; a work centre serves the products of the operations done at it. Anything that is not a place serves nothing.
4. A parent is SITE or the id of another given name you placed as a line, stage or operation, and sits at a higher tier than its child.
5. When the rows do not say where a name goes, do not guess: put it in questions with one plain question a plant manager can answer.
6. Every given name appears exactly once, in placed or in questions.`
