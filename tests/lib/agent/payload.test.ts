/**
 * The boundary (Shreya, 2026-12-02): the agent receives names and kinds with their file and row reference, and never
 * amounts, prices, quantities, units, dates, account numbers, addresses or people. Built here from the real Odoo files
 * read by the real local intake, the request carries only those fields.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { plantNames, type PlantName } from '@/lib/agent/names'
import { agentRequest } from '@/lib/agent/call'
import { buildPayload, SYSTEM, type AgentPayload } from '@/lib/agent/payload'
import type { WsFile } from '@/lib/workspace/types'
import { itacFiles, odooFiles, ODOO_BOOK } from './real-files'

let files: WsFile[]
let names: PlantName[]
let payload: AgentPayload
beforeAll(async () => {
  files = await odooFiles()
  names = plantNames(files)
  payload = buildPayload(names).payload
})

/** Every value in a JSON value, with the path to it. */
function leaves(v: unknown, at = '$'): Array<{ at: string; v: unknown }> {
  if (Array.isArray(v)) return v.flatMap((x, i) => leaves(x, `${at}[${i}]`))
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => leaves(x, `${at}.${k}`))
  return [{ at, v }]
}

describe('what goes to the API', () => {
  it('carries only files (label, kind) and names (id, kind, name, rows)', () => {
    expect(Object.keys(payload).sort()).toEqual(['files', 'names'])
    for (const f of payload.files) expect(Object.keys(f).sort()).toEqual(['file', 'kind'])
    for (const n of payload.names) expect(Object.keys(n).sort()).toEqual(['id', 'kind', 'name', 'rows'])
    expect(payload.files.every((f) => /^F\d+$/.test(f.file))).toBe(true)
    expect(payload.names.every((n) => /^N\d+$/.test(n.id))).toBe(true)
    expect(payload.names.flatMap((n) => n.rows).every((r) => /^F\d+ row \d+$/.test(r))).toBe(true)
  })

  it('carries no number at all', () => {
    expect(leaves(payload).filter((l) => typeof l.v !== 'string')).toEqual([])
  })

  it('carries each name exactly as a file prints it at the rows it cites', () => {
    const { key } = buildPayload(names)
    for (const n of payload.names) for (const r of n.rows) expect(key.rows.get(n.id)!.get(r)!.printed.toLowerCase()).toBe(n.name.toLowerCase())
  })

  it("carries no other cell of any row: no quantity, amount, rate, unit, date, order number or weight", () => {
    const nameFields = new Set(['work_centre', 'operation', 'product', 'name'])
    const others = new Set<string>()
    for (const f of files) for (const l of f.result.read.lines) for (const [k, v] of Object.entries(l.fields)) {
      if (nameFields.has(k) || k === 'bom' || v === '' || v == null) continue
      others.add(String(v))
    }
    expect(others.size).toBeGreaterThan(50)
    const sent = new Set(leaves(payload).map((l) => String(l.v)))
    // A value that is also a name printed elsewhere (none in these files) would be allowed only as a name.
    const leaked = [...others].filter((v) => sent.has(v) && !payload.names.some((n) => n.name === v))
    expect(leaked).toEqual([])
    const text = JSON.stringify(payload)
    for (const v of ['WH/MO/00005', '33.56', '31.34', '2026-11-06', 'Units', 'Done', 'Fully Productive Time']) expect(text).not.toContain(v)
  })

  it("carries no file name, and the instructions are fixed text with nothing of the company's in them", () => {
    expect(JSON.stringify(payload)).not.toContain(ODOO_BOOK)
    const req = agentRequest(payload)
    expect(req.system).toBe(SYSTEM)
    expect(req.messages).toEqual([{ role: 'user', content: JSON.stringify(payload) }])
    expect(Object.keys(req).sort()).toEqual(['betas', 'fallbacks', 'max_tokens', 'messages', 'model', 'output_config', 'system', 'thinking'])
    expect(req.model).toBe('claude-opus-5-5')
  })
})

describe('the names read from the real files', () => {
  it('the work centres, the routing operations and the products made, each once', () => {
    const of = (k: string) => names.filter((n) => n.kind === k).map((n) => n.name).sort()
    expect(of('work_centre')).toEqual(['Assembly 1', 'Assembly 2', 'Drill 1'])
    expect(of('operation')).toEqual(['Assembly', 'Long time assembly', 'Manual Assembly', 'Packing', 'Testing'])
    // Made: named by an order, a routing or a recipe's first row (Odoo's recipes tab, with its questions answered).
    expect(of('product')).toEqual(['Desk Combination', 'Drawer', 'Plastic Laminate', 'Table', 'Table Top', 'Wood Panel'])
  })

  it('sends no component, no item-list name and no kit: they are materials or sold as parts, never places', () => {
    const sent = new Set(payload.names.map((n) => n.name))
    for (const n of ['Office Chair Black', 'Bolt', 'Ply Layer', 'Table Leg', 'Drawer Black', 'Acoustic Bloc Screens', 'Table Kit']) expect(sent.has(n)).toBe(false)
    expect(new Set(payload.names.map((n) => n.kind))).toEqual(new Set(['work_centre', 'operation', 'product']))
    expect(payload.files.map((f) => f.kind)).not.toContain('item_master')
  })

  it('a file with a question still open gives no names', async () => {
    const open = plantNames(await odooFiles({ answerQuestions: false }))
    expect(open.filter((n) => n.kind === 'product').map((n) => n.name).sort()).toEqual(['Desk Combination', 'Drawer', 'Table', 'Table Top'])
  })

  it('an operation is cited at its routing row, with the work centre and product printed on the same row', () => {
    const { payload: p } = buildPayload(names)
    const testing = p.names.find((n) => n.name === 'Testing')!
    const sameRow = p.names.filter((n) => n.rows.some((r) => testing.rows.includes(r))).map((n) => `${n.kind}:${n.name}`).sort()
    expect(sameRow).toEqual(['operation:Testing', 'product:Drawer', 'work_centre:Assembly 1'])
  })
})

describe("what goes to the API for an ITAC plant's year (TT0355, GT1003)", () => {
  it('carries each stream and the product as the file prints them, and no usage, cost, unit column, year or code', async () => {
    for (const plant of ['TT0355', 'GT1003'] as const) {
      const f = await itacFiles(plant)
      const p = buildPayload(plantNames(f)).payload
      expect(p.files.map((x) => x.kind)).toEqual(['utility_bill', 'production_log'])
      expect(new Set(p.names.map((n) => n.kind))).toEqual(new Set(['energy', 'product']))
      expect(leaves(p).filter((l) => typeof l.v !== 'string')).toEqual([])
      // Every cell read that is not a name (usage, cost, unit, year, the period, ITAC's code and cells, hours, level).
      const others = new Set<string>()
      for (const x of f) for (const l of x.result.read.lines) for (const [k, v] of Object.entries(l.fields)) {
        if (['service_said', 'product'].includes(k) || v === '' || v == null) continue
        others.add(String(v))
      }
      expect(others.size).toBeGreaterThan(8)
      const sentValues = leaves(p).filter((l) => !l.at.endsWith('.kind')).map((l) => String(l.v))
      expect(sentValues.filter((v) => others.has(v) && !p.names.some((n) => n.name === v))).toEqual([])
      const text = JSON.stringify(p)
      expect(text).not.toMatch(/\b(19|20)\d{2}\b/)
      expect(text).not.toContain(plant)
      expect(text).not.toContain('annual-records')
    }
  })
})
