/**
 * Records (stage E's drop zone; C1 and C2's intake): a file a company drops is read by intake, its bytes kept; a
 * question is answered and the file read again with the answer remembered for its layout; a held document is
 * confirmed (accepted as read, or corrected value by value) and only then stated. An ITAC workbook also gives the
 * site its record.
 */
import { createHash } from 'node:crypto'
import { answer, confirmReading, intake, type AnswerMemory, type IntakeContext, type IntakeResult } from '@/lib/intake'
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

/** How many lines a file's reading has, loaded or not. */
export const lineCount = (f: WsFile): number => LINES_NOT_LOADED.get(f.result.read)?.count ?? f.result.read.lines.length

export const fileById = (ws: Workspace, id: string): WsFile => {
  const f = ws.files.find((x) => x.id === id)
  if (!f) throw new WorkspaceError(`no file ${id} in this workspace`)
  return f
}

/** Where a file stands: waiting on the person, stated, or nothing read from it. */
export function fileState(f: WsFile): 'needs you' | 'stated' | 'nothing read' {
  if (f.result.asked.length) return 'needs you'
  if (f.result.status === 'held') return 'needs you'
  const r = f.result.read
  return lineCount(f) || Object.keys(r.values).length || Object.keys(r.totals).length || f.result.kind.value === 'energy_assessment' ? 'stated' : 'nothing read'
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

/** Drop a file: read it, keep its bytes, and add it to the workspace (refused if the same bytes were kept before). */
export async function addFile(ws: Workspace, store: WorkspaceStore, orgId: number, buf: Buffer, name: string): Promise<WsFile> {
  const sha256 = createHash('sha256').update(buf).digest('hex')
  if (ws.files.some((f) => f.sha256 === sha256)) throw new WorkspaceError(`${name}: this exact file was kept before, and nothing is counted twice`)
  const result = await intake(buf, name, contextOf(ws))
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
  for (const code of Object.keys(answers)) if (!known.has(code)) throw new WorkspaceError(`${f.name} does not ask "${code}" now`)
  Object.assign(f.answers, answers)
  const { confirm_reading: confirm, ...rest } = answers
  if (Object.keys(rest).length) {
    if (rest.plant) ws.company.plantId = rest.plant.trim()
    answer(contextOf(ws), f.result, rest)
    const buf = await store.getBytes(orgId, f.sha256)
    if (!buf) throw new WorkspaceError(`${f.name}: its bytes are missing, so it cannot be read again; drop it again`)
    f.result = await intake(buf, f.name, contextOf(ws))
    afterRead(ws, f, buf)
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
