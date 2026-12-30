/**
 * Records (stage E's drop zone; C1 and C2's intake): a file a company drops is read by intake, its bytes kept; a
 * question is answered and the file read again with the answer remembered for its layout; a held document is
 * confirmed (accepted as read, or corrected value by value) and only then stated. An ITAC workbook also gives the
 * site its record.
 */
import { createHash } from 'node:crypto'
import { answer, confirmReading, intake, type AnswerMemory, type IntakeContext, type IntakeResult } from '@/lib/intake'
import { brokenBook, workbookTabs } from '@/lib/intake/table'
import { zipSaid } from '@/lib/intake/zip'
import { acrossTabs } from '@/lib/intake/across'
import { readItacPeerRows, readItacRecord } from './itac'
import { peersFrom } from './site'
import type { WorkspaceStore } from './store'
import type { Workspace, WsFile } from './types'

/** A person's mistake or a step out of order: shown to them as it is (HTTP 400), never a crash. */
export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspaceError'
  }
}

const COMPANY = 'company'
const memoryOf = (ws: Workspace): AnswerMemory => ({
  get: (c, l, q) => ws.memory[`${c}|${l}|${q}`],
  set: (c, l, q, a) => { ws.memory[`${c}|${l}|${q}`] = a },
})
export const contextOf = (ws: Workspace, kept = new Set<string>()): IntakeContext => ({ company: COMPANY, memory: memoryOf(ws), kept, ...(ws.company.plantId ? { plantId: ws.company.plantId } : {}) })

/**
 * A file loaded without its lines (lib/workspace/sql.ts: a request loads a file's lines only when it uses them, since a
 * big company's records run to tens of megabytes): how many lines it has, kept beside the reading it came with. A
 * reading read again or replaced is not in the map, so its own lines count.
 */
const LINES_NOT_LOADED = new WeakMap<object, { count: number; name: string }>()

/** Load a file without its lines: the count is kept, and reading the lines throws (a request that needs them names them). */
export function withoutLines(f: WsFile, count: number): WsFile {
  const read = f.result.read as unknown as Record<string, unknown>
  LINES_NOT_LOADED.set(read, { count, name: f.name })
  Object.defineProperty(read, 'lines', {
    enumerable: false, configurable: true,
    get() { throw new Error(`internal: ${f.name}'s lines were not loaded for this request (name the request in linesFor, lib/workspace/sql.ts)`) },
    set(v) { LINES_NOT_LOADED.delete(read); Object.defineProperty(read, 'lines', { value: v, enumerable: true, writable: true, configurable: true }) },
  })
  return f
}

/** Whether a file came without its lines (see withoutLines). */
export const linesLoaded = (f: WsFile): boolean => !LINES_NOT_LOADED.has(f.result.read)

/**
 * A copy of the workspace that keeps which files came without their lines. structuredClone copies only a reading's
 * enumerable fields, so a file loaded without its lines would come back with none and no count (the copy's fileState
 * then failed on an asset list: R6.14 merge of odd files with machines, 2026-12-11).
 */
export function cloneWorkspace(ws: Workspace): Workspace {
  const copy = structuredClone(ws)
  ws.files.forEach((f, i) => {
    const not = LINES_NOT_LOADED.get(f.result.read)
    if (not && copy.files[i]) withoutLines(copy.files[i], not.count)
  })
  return copy
}

/** How many lines a file's reading has, loaded or not. */
export const lineCount = (f: WsFile): number => LINES_NOT_LOADED.get(f.result.read)?.count ?? f.result.read.lines.length

export const fileById = (ws: Workspace, id: string): WsFile => {
  const f = ws.files.find((x) => x.id === id)
  if (!f) throw new WorkspaceError(id && id !== 'undefined' ? `no file ${id} in this workspace` : 'no file was chosen')
  return f
}

/** Where a file stands: waiting on the person, stated, or nothing read from it. */
export function fileState(f: WsFile): 'needs you' | 'stated' | 'nothing read' {
  // A tab hidden in its workbook that no rule knew is kept, and waits on nobody; its one question stays open on its panel.
  if (f.result.asked.length && f.result.asked.every((q) => q.canWait)) return 'nothing read'
  if (f.result.asked.length) return 'needs you'
  if (f.result.status === 'held') return 'needs you'
  const r = f.result.read
  // A parts list with no line read (every amount blank) makes no product, whatever its totals of 0 say.
  if (f.result.kind.value === 'bom' && !lineCount(f)) return 'nothing read'
  return lineCount(f) || Object.keys(r.values).length || Object.keys(r.totals).length || f.result.kind.value === 'energy_assessment' ? 'stated' : 'nothing read'
}

/**
 * INT-1: where a file stands, in words, one of five (12, 4.1): received (kept, nothing read from it), needs you (one plain
 * question, a reading to confirm, a bill to approve), ready (read and checked, one step from the numbers: the step named),
 * in the numbers (posted to the books, or read by a product, Site or Ties), refused (the person rejected it on review). A
 * drop the app refuses (the same file twice, one it cannot read) is never kept, so Records shows it from the drop's own
 * answer. `said` is the plain sentence beside the state.
 */
export type FileStage = 'received' | 'needs you' | 'ready' | 'in the numbers' | 'refused'
const BUILT_FROM = ['bom', 'routing', 'work_centers', 'item_master', 'distributor_order']
const ATTACHED = ['epd', 'supplier_pcf', 'sds', 'spec_sheet']
const SPEND = ['spend_by_account', 'payroll_summary', 'asset_list']
export function fileStage(ws: Workspace, f: WsFile): { stage: FileStage; said: string } {
  const log = !!f.result.read.values.bill_log || (f.result.kind.value === 'utility_bill' && f.result.asked.some((q) => q.code === 'confirm_columns'))
  const state = fileState(f)
  if (state === 'needs you') {
    // A log's first step is its columns; a question after them (a month no bill covers) is counted like any other.
    if (log && (f.result.status === 'held' || f.result.asked.some((q) => q.code === 'confirm_columns'))) return { stage: 'needs you', said: '1 of 3: check how we read your file' }
    if (f.result.status === 'held') return { stage: 'needs you', said: 'check how we read it, then confirm' }
    const n = f.result.asked.length
    return { stage: 'needs you', said: `${n} question${n === 1 ? '' : 's'} to answer` }
  }
  // ACT-1: in a company that keeps its books elsewhere a bill is confirmed into the numbers, never posted to a ledger.
  const elsewhere = ws.books === 'elsewhere'
  if (f.books?.status === 'held') return { stage: 'needs you', said: elsewhere ? 'read as a bill: confirm it on the Review queue to put it in the numbers' : 'read as a bill: approve it to post it to the books' }
  if (f.books?.status === 'rejected') return { stage: 'refused', said: elsewhere ? 'rejected on review: not in the numbers' : 'rejected on review: not in the books' }
  if (f.books && (f.books.status === 'approved' || f.books.postedId != null)) {
    // R5: a list of cuts put in the plan is on Plan, never "purchases" or "the books".
    if (String(f.result.kind.value) === 'recommendations') return { stage: 'in the numbers', said: 'in the plan: its cuts are on Plan' }
    if (String(f.result.kind.value) === 'activity_log') return { stage: 'in the numbers', said: 'its rows count on Site, Carbon' }
    // S8, LNK-6: a purchase line no rule could match to an item waits for a person to say which item it is.
    const n = f.books.waiting ?? 0
    if (n) return { stage: 'needs you', said: `in the numbers by its spend; ${n} line${n === 1 ? '' : 's'} to match to an item: say which item ${n === 1 ? 'it is' : 'each is'}` }
    if (String(f.result.kind.value) === 'waste_manifest') return { stage: 'in the numbers', said: 'in the books: its waste counts on Home and the Plant map' }
    return { stage: 'in the numbers', said: log ? 'posted: the bills are on Site' : elsewhere ? 'in the numbers: its lines are purchases' : 'posted to the books' }
  }
  if (log) return { stage: 'ready', said: '2 of 3: say what the bills are for, then post them' }
  if (f.usedBy.length) return { stage: 'in the numbers', said: `in ${f.usedBy.length === 1 ? 'a product' : `${f.usedBy.length} products`}` }
  if (ws.site.itacFile === f.id) return { stage: 'in the numbers', said: 'on Site: the energy assessment' }
  // T8: a 3D file weighs an item once a person says which item it is and what it is made of.
  if (String(f.result.kind.value) === 'part_3d') {
    const items = f.weighs ?? []
    if (items.length) return { stage: 'in the numbers', said: `what ${items.length === 1 ? items[0] : `${items.length} items`} weigh${items.length === 1 ? 's' : ''} comes from it` }
    return state === 'nothing read' ? { stage: 'received', said: 'kept; no weight can come from it' } : { stage: 'ready', said: 'say which item it is and what it is made of' }
  }
  if (state === 'nothing read' && f.result.kind.value === 'bom') return { stage: 'received', said: 'kept; no row on it gives an amount, so no product can be made from it' }
  if (state === 'nothing read') return { stage: 'received', said: `kept; nothing read from it${f.result.kind.value === 'unknown' ? ' (no rule recognised it)' : ''}` }
  const kind = String(f.result.kind.value)
  if (kind === 'production_orders' || kind === 'work_center_time') return { stage: 'in the numbers', said: 'in Ties and the coverage by month' }
  // R5a: a spend file is read only (D-8): its lines are placed on the Plant map (a place's pool, the site's rest, ...).
  if (SPEND.includes(kind)) {
    const placed = ws.site.pooled?.[f.id] ?? 0, all = lineCount(f)
    if (all && placed >= all) return { stage: 'in the numbers', said: 'every line placed on the Plant map: pools, the site\'s rest, the bills, the parts or outside' }
    return { stage: 'ready', said: `${placed} of ${all} line${all === 1 ? '' : 's'} placed: place ${placed ? 'the rest' : 'them'} on the Plant map (Pools)` }
  }
  // LNK-2: a production log's rows are what the site made; products built from it get the site's energy by them.
  if (kind === 'production_log') return { stage: 'in the numbers', said: ws.products.some((p) => p.siteShare) ? "what the site made: its products carry their share of the site's energy" : "what the site made: build its products on Products to give them their share of the site's energy" }
  if (BUILT_FROM.includes(kind)) return { stage: 'ready', said: 'build products from it on Products' }
  if (ATTACHED.includes(kind)) return { stage: 'ready', said: "attach its figures to an item on the Library" }
  if (kind === 'workbook') return { stage: 'in the numbers', said: 'read as its tabs, each its own record' }
  // R5: Plan offers a confirmed list of cuts (plan.ts, waitingFiles); before, Records said nothing used it.
  if (kind === 'recommendations') return { stage: 'ready', said: 'its cuts wait on Plan: put them in the plan there' }
  // Doc 14 item 3: a purchases ledger is read only (D-8): the profit and loss counts the same dollars, so nothing posts.
  if (kind === 'purchases') return { stage: 'ready', said: "read only: the year's purchases by account and item; the profit and loss counts these dollars, so nothing is posted from it" }
  if (kind === 'activity_log') return { stage: 'ready', said: 'add its rows to the numbers (its button below): they then count on Site, Carbon' }
  if (kind === 'waste_manifest') return { stage: 'ready', said: 'record it in the books (its button below): its waste then counts on Home and the Plant map' }
  return { stage: 'ready', said: 'read; nothing uses it yet' }
}

/**
 * R5: who uses a file, by name, for Records' "used by": the products it built; for a production log, also the products
 * whose share of the site's energy its rows give the units for (by the product each row names); Plan, for a list of cuts
 * put in the plan; for a workbook, what uses its tabs; for bills posted, Site. Before, a log read "used by nothing yet"
 * while both products carried their share through it, a workbook whose tabs built them did too, and the cuts read "used
 * by Site".
 */
export function fileUsers(ws: Workspace, f: WsFile, names?: Map<string, string>): string[] {
  const built = f.usedBy.map((id) => names?.get(id) ?? id)
  const kind = String(f.result.kind.value)
  if (kind === 'part_3d') return f.weighs ?? []
  const posted = !!f.books && (f.books.status === 'approved' || f.books.postedId != null)
  if (kind === 'recommendations' && posted) return ['Plan']
  if (kind === 'activity_log' && posted) return ['Carbon']
  // A workbook is used by what uses its tabs (each tab is its own record, "Book.xlsx › Tab.csv").
  if (kind === 'workbook') return [...new Set(ws.files.filter((t) => t.name.startsWith(`${f.name} › `)).flatMap((t) => fileUsers(ws, t, names)))]
  // Bills posted are on Site (Records said so for the file itself; a workbook's tab now says it too).
  if (posted && !built.length && (kind === 'utility_bill' || f.result.read.values.bill_log)) return ['Site']
  // R5a: a spend file with lines placed is used by the Plant map (its pools and the site's rest).
  if (SPEND.includes(kind)) return ws.site.pooled?.[f.id] ? ['Plant map'] : built
  if (kind !== 'production_log' || fileState(f) !== 'stated') return built
  // The year's production as loaded (each job's product and the file row it came from): a list request loads no file's
  // lines, so the log's own rows are not read here.
  const fromHere = (row: string | null) => !!row && (row === f.name || row.startsWith(`${f.name},`) || row.startsWith(`${f.name} `))
  const made = new Set((ws.site.made ?? []).filter((m) => fromHere(m.row)).map((m) => m.name.trim().toLowerCase()))
  const shared = ws.products.filter((p) => p.siteShare && made.has(p.name.trim().toLowerCase())).map((p) => p.name)
  return [...new Set([...built, ...shared])]
}

function afterRead(ws: Workspace, f: WsFile, buf: Buffer) {
  if (f.result.kind.value === 'energy_assessment' && ws.company.plantId) {
    const record = readItacRecord(buf, ws.company.plantId, f.name)
    if (record) {
      ws.site.itac = record
      ws.site.itacFile = f.id
      ws.site.peers = peersFrom(readItacPeerRows(buf, record.plant.naics.value), record.plant.naics.value, f.name)
    }
  }
}

/**
 * A workbook with several tabs that hold tables (Excel fix 1): the workbook is kept whole as the original, and each tab
 * is read as its own record ("Book.xlsx › Routing.csv": the tab's values at its own row numbers). A tab whose values were
 * kept before (an unchanged tab in next month's workbook) is not read again, and the workbook says so.
 */
async function addWorkbook(ws: Workspace, store: WorkspaceStore, orgId: number, buf: Buffer, name: string, sha256: string, tabs: Array<{ sheet: string; csv: string; hidden: boolean }>): Promise<WsFile> {
  const kept = await store.putBytes(orgId, sha256, name, buf)
  const result: IntakeResult = {
    file: name, sha256, bytes: buf.length, duplicate: false, roles: {}, asked: [], remembered: [], layout: `workbook:${tabs.length}`, status: 'stated',
    kind: { value: 'workbook', reason: `a workbook of ${tabs.length} tabs that hold tables: each is read as its own record`, sure: true },
    read: { lines: [], totals: { tabs: tabs.length }, values: { tabs: tabs.map((t) => t.sheet).join(', ') }, questions: [],
      flags: tabs.filter((t) => t.hidden).map((t) => ({ code: 'hidden_tab', text: `the tab "${t.sheet}" is hidden in the file, and is read like the others: check that it belongs to what you want counted` })) },
    message: null,
  }
  const book: WsFile = { id: typeof kept === 'string' ? kept : `f${ws.files.length + 1}`, name, sha256, bytes: buf.length, addedAt: new Date().toISOString(), result, answers: {}, usedBy: [] }
  ws.files.push(book)
  const read: string[] = [], same: string[] = [], made: Array<{ f: WsFile; t: (typeof tabs)[number] }> = []
  for (const t of tabs) {
    const bytes = Buffer.from(t.csv, 'utf8')
    if (ws.files.some((f) => f.sha256 === createHash('sha256').update(bytes).digest('hex'))) { same.push(t.sheet); continue }
    made.push({ f: await addFile(ws, store, orgId, bytes, `${name} › ${t.sheet}.csv`), t })
    read.push(t.sheet)
  }
  // The author's own hidden lists (rates, look-ups) beside a tab that was known: nothing is read from them, and nobody is
  // made to say what each is. A tab in plain sight, or one a rule knew, is asked about as ever.
  const unknown = (x: { f: WsFile }) => x.f.result.kind.value === 'unknown'
  const aside = made.some((x) => !unknown(x)) ? made.filter((x) => x.t.hidden && unknown(x) && x.f.result.asked.every((q) => q.code === 'confirm_columns')) : []
  for (const x of aside) {
    for (const q of x.f.result.asked) q.canWait = true
    x.f.result.message = 'This tab is hidden in the workbook, and no rule knew what it is, so it is kept and nothing is read from it. If you want it counted, say what it is.'
  }
  if (aside.length) result.read.flags = [
    ...result.read.flags!.filter((x) => !aside.some((y) => x.text.includes(`"${y.t.sheet}"`))),
    { code: 'hidden_tab', text: `${aside.length} tab${aside.length === 1 ? ' is' : 's are'} hidden in the file and no rule knew ${aside.length === 1 ? 'it' : 'them'}, so nothing is read from ${aside.length === 1 ? 'it' : 'them'}: ${aside.map((x) => `"${x.t.sheet}"`).join(', ')}` },
  ]
  result.message = `Read as ${tabs.length} records, one a tab${read.length ? `: ${read.join(', ')}` : ''}.${same.length ? ` Unchanged since a file kept before, so not read again: ${same.join(', ')}.` : ''}`
  acrossBook(ws, name)
  return book
}

/**
 * R6.14 item 5: the checks no one tab can make (lib/intake/across.ts), run on a workbook's tabs when it is dropped and
 * each time one of its tabs is read again (its columns confirmed, a question answered). What it asks is asked on a tab.
 */
function acrossBook(ws: Workspace, book: string): void {
  const memory = memoryOf(ws)
  const tabs = ws.files.filter((f) => f.name.startsWith(`${book} › `)).map((t) => ({ name: t.name, result: t.result, loaded: linesLoaded(t) }))
  acrossTabs(tabs, (layout, code) => memory.get(COMPANY, layout, code))
}

/** Drop a file: read it, keep its bytes, and add it to the workspace (refused if the same bytes were kept before). */
export async function addFile(ws: Workspace, store: WorkspaceStore, orgId: number, buf: Buffer, name: string): Promise<WsFile> {
  const sha256 = createHash('sha256').update(buf).digest('hex')
  if (ws.files.some((f) => f.sha256 === sha256)) throw new WorkspaceError(`${name}: this exact file was kept before, and nothing is counted twice`)
  // R6.7: a file the company has no room for is refused before it is read.
  await store.checkRoom?.(orgId, name, buf.length)
  const zip = zipSaid(buf, name)
  if (zip) throw new WorkspaceError(zip)
  const tabs = workbookTabs(buf, name)
  if (tabs) return addWorkbook(ws, store, orgId, buf, name, sha256, tabs)
  const result = await intake(buf, name, contextOf(ws)).catch((e) => { const said = brokenBook(buf, name); throw said ? new WorkspaceError(said) : e })
  const kept = await store.putBytes(orgId, sha256, name, buf)
  const f: WsFile = { id: typeof kept === 'string' ? kept : `f${ws.files.length + 1}`, name, sha256, bytes: buf.length, addedAt: new Date().toISOString(), result, answers: {}, usedBy: [] }
  ws.files.push(f)
  afterRead(ws, f, buf)
  return f
}

/**
 * Answer a file's questions. A held document's confirmation states its reading (with the person's corrections); any
 * other answer is remembered for the file's layout and the file is read again, so the answer applies (a confirmed
 * table's columns, the ITAC plant, a pack question settled).
 */
export async function answerFile(ws: Workspace, store: WorkspaceStore, orgId: number, fileId: string, answers: Record<string, string>): Promise<WsFile> {
  const f = fileById(ws, fileId)
  const known = new Set(f.result.asked.map((q) => q.code))
  // In words: a question's code is the app's own name for it, never shown (an answer to one already answered lands here).
  for (const code of Object.keys(answers)) if (!known.has(code)) throw new WorkspaceError(`${f.name} is not waiting on that answer now: it may have been answered already. Open the file again to see where it is.`)
  Object.assign(f.answers, answers)
  const { confirm_reading: confirm, ...rest } = answers
  if (Object.keys(rest).length) {
    if (rest.plant) ws.company.plantId = rest.plant.trim()
    answer(contextOf(ws), f.result, rest)
    const buf = await store.getBytes(orgId, f.sha256)
    if (!buf) throw new WorkspaceError(`${f.name}: its bytes are missing, so it cannot be read again; drop it again`)
    f.result = await intake(buf, f.name, contextOf(ws))
    afterRead(ws, f, buf)
    // R6.14 item 5: a workbook's tab read again runs the checks across its tabs again.
    const at = f.name.lastIndexOf(' › ')
    if (at > 0 && ws.files.some((b) => b.name === f.name.slice(0, at) && b.result.kind.value === 'workbook')) acrossBook(ws, f.name.slice(0, at))
  }
  if (confirm !== undefined) {
    if (f.result.status !== 'held') throw new WorkspaceError(`${f.name} has no reading waiting for confirmation`)
    f.result = confirmReading(f.result, confirm, contextOf(ws))
  }
  return f
}

/** A file's reading must be stated before anything is built from it (a held reading never is). */
export function statedResult(ws: Workspace, fileId: string): IntakeResult {
  const f = fileById(ws, fileId)
  if (f.result.status === 'held') throw new WorkspaceError(`${f.name} is waiting for its confirmation; nothing from it is used until then`)
  return f.result
}
