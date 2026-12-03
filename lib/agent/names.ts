/**
 * The names a plant's own files print, read locally from the readings the intake already kept (no model, no network).
 * This is the base agent's whole input: each name with what the file row says it is, and every row it is printed at.
 *
 * Only fields that are names are taken, and only where the row prints them: a work centre, a line or step, an operation,
 * a product made here, an energy stream (the service on a bill row). Components and the item list's names are not taken:
 * they are materials of a product, never places on the map (answer set agent-tiers.md). Quantities, amounts, prices,
 * units, dates, meter and account numbers, vendors and addresses are never read here, so they can never reach the agent.
 */
import type { WsFile } from '@/lib/workspace/types'

/** What the file row says a name is. The agent proposes the tier; the kind only says where the name was printed. */
export type NameKind = 'work_centre' | 'line' | 'operation' | 'step' | 'product' | 'energy'

/** One place a name is printed: the file (a workbook's tab is its own file) and the row as the reading names it. */
export interface Sighting {
  fileId: string
  /** The kept document (documents.document_id), when the file is kept in the tables. */
  documentId: number | null
  fileName: string
  /** What the intake read the file as (routing, work_centers, production_orders, utility_bill, ...). */
  fileKind: string
  /** The reading's own reference: "Book.xlsx › operations.csv row 3". */
  ref: string
  /** The name exactly as printed at this row. */
  printed: string
}

export interface PlantName {
  kind: NameKind
  /** The name as first printed (later sightings may differ only in case and spacing). */
  name: string
  seen: Sighting[]
}

/** Two printings of one name: the same once case and runs of spaces are set aside (as item_identities' rule does). */
export const sameName = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

/** The fields of a reading's line that are names, by the kind of file, and what each says the name is. */
const NAME_FIELDS: Record<string, Partial<Record<string, NameKind>>> = {
  work_centers: { work_centre: 'work_centre' },
  routing: { operation: 'operation', work_centre: 'work_centre', product: 'product' },
  work_center_time: { work_centre: 'work_centre' },
  production_orders: { product: 'product' },
  // A production log (Stage 4, readProduction): the product made, and the line when the log names where it was made.
  production_log: { product: 'product', place: 'line' },
  // A bill log: what each row is for, as the file prints it (readBillLog keeps the printed words as service_said:
  // "Total yearly electricity consumption (kWh)"). Demand and fees rows print their own words and go as their own names.
  utility_bill: { service_said: 'energy' },
}

/** A recipe for a product not made here: Odoo's kit (sold as a set of parts) or a subcontracted recipe (made elsewhere). */
const NOT_MADE_HERE = /\b(kit|phantom|subcontract)/i

/** A file whose reading is settled: read, confirmed when it had to be, and no question waiting. */
function stated(f: WsFile): boolean {
  const r = f.result
  return r.status === 'stated' && r.asked.length === 0 && !r.duplicate
}

const documentIdOf = (fileId: string): number | null => (/^d(\d+)$/.test(fileId) ? Number(fileId.slice(1)) : null)

/**
 * Every name the company's settled files print, each once (by kind), with every row it is printed at.
 */
export function plantNames(files: WsFile[]): PlantName[] {
  const byKey = new Map<string, PlantName>()
  const see = (kind: NameKind, raw: unknown, f: WsFile, ref: string) => {
    if (typeof raw !== 'string') return
    const printed = raw.trim()
    if (!printed) return
    const key = `${kind}|${sameName(printed)}`
    const s: Sighting = { fileId: f.id, documentId: documentIdOf(f.id), fileName: f.name, fileKind: String(f.result.kind.value), ref, printed }
    const at = byKey.get(key)
    if (!at) byKey.set(key, { kind, name: printed, seen: [s] })
    else if (!at.seen.some((x) => x.fileId === s.fileId && x.ref === s.ref)) at.seen.push(s)
  }
  for (const f of files) {
    if (!stated(f)) continue
    const kind = String(f.result.kind.value)
    if (kind === 'bom') {
      // A recipe's product is printed on its first row only (Odoo leaves it empty below); its operations on any row. A
      // kit's or a subcontracted recipe's product is not made here, and its rows give no name.
      for (const l of f.result.read.lines) {
        if (typeof l.fields.bom_type === 'string' && NOT_MADE_HERE.test(l.fields.bom_type)) continue
        if (l.fields.bom === l.ref) see('product', l.fields.product, f, l.ref)
        see('operation', l.fields.operation, f, l.ref)
      }
      continue
    }
    const fields = NAME_FIELDS[kind]
    if (!fields) continue
    for (const l of f.result.read.lines) for (const [field, nameKind] of Object.entries(fields)) see(nameKind!, l.fields[field], f, l.ref)
  }
  const out = [...byKey.values()]
  const order: NameKind[] = ['energy', 'line', 'work_centre', 'step', 'operation', 'product']
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name))
}
