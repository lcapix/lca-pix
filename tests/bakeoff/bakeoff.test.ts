/**
 * Stage C2.4: the two bake-offs set in the C2 card (06-build-stages.md), run on the answer sets.
 *
 * 1. Typed choices: (b) the fixed rules alone; (c) the rules first and the local model (Qwen3 4B) only where a rule
 *    is unsure; and the model alone on every choice, to know how good it is when called. Choices: each file's kind
 *    (19 files), each column's role (38 columns), each spec page's material class (52 pages). The model sees a short
 *    excerpt and a fixed list of options (never the file name), and may answer "unsure".
 * 2. Name matching, the part number withheld: each rover part's short name, and its long name, against the 58 page
 *    titles. Spelling (V2's Ratcliff/Obershelp, accept at 0.70), meaning (bge-small embeddings, accept at 0.80, set
 *    in advance), and 04's order (spelling, then meaning, then ask).
 *
 * Results go to tests/answers/out/bakeoff-*.{json,md}. The asserts check the scoring, never who wins.
 *
 *   pnpm test:bakeoff     (needs ../corpus and ~/lca/lcapix-services/serve.py)
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import * as XLSX from 'xlsx'
import type { Expected } from '@/lib/answers/types'
import { intake, MemoryAnswers, type IntakeContext } from '@/lib/intake'
import { readRows } from '@/lib/intake/table'
import { allRows, ocrToPdfText, readPdfText } from '@/lib/intake/pdf'
import { materialClass } from '@/lib/intake/specs'
import { sequenceRatio, MATCH_ACCEPT } from '@/lib/ingest/maplca'
import { choose, embed, ocrPdf, UNSURE } from '@/lib/services/client'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const ANSWERS = path.join(ROOT, 'tests', 'answers')
const OUT = path.join(ANSWERS, 'out')
const expected: Expected[] = ['dbna-invoice', 'emanifest-scenario1', 'epd-steel-dynamics', 'epd-thyssenkrupp', 'gobilda-specs', 'grainger-scan', 'green-button',
  'itac-workbook', 'odoo-bom', 'odoo-manufacturing-orders', 'odoo-operations', 'odoo-products', 'odoo-work-centers', 'peppol-base', 'rover-digikey',
  'rover-parts-list', 'sds-benjamin-moore', 'sds-nydot', 'ubl-invoice'].map((id) => JSON.parse(readFileSync(path.join(ANSWERS, 'expected', `${id}.json`), 'utf8')))
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)
const fresh = (): IntakeContext => ({ company: 'bakeoff', memory: new MemoryAnswers(), kept: new Set() })
const bare = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '')

const KINDS: Record<string, string> = {
  bom: 'a bill of materials or parts list for a product', distributor_order: "a distributor's order or cart: parts bought for one order",
  routing: 'a routing: operations in sequence with times or work centres', work_centers: 'work centres (machines, lines) with a cost per hour',
  item_master: 'an item master: products with cost, unit or weight', production_orders: 'manufacturing or production orders',
  energy_assessment: 'an energy assessment of a plant (usage and cost by stream, recommendations)', utility_bill: 'a utility bill or meter readings',
  invoice: 'an invoice', credit_note: 'a credit note', bank_statement: 'a bank statement', waste_manifest: 'a hazardous waste manifest',
  epd: 'an Environmental Product Declaration (LCA results per declared unit)', sds: 'a (material) safety data sheet',
  spec_sheet: 'product spec records (weight and material of products)',
}
const ROLES: Record<string, string> = {
  part_number: "the company's own part number or internal reference", supplier_part_number: "the distributor's or supplier's part number",
  manufacturer_part_number: "the manufacturer's part number", name: 'the short name of the item', description: 'a longer description of the item',
  product: 'the product being made (parent of a bill of materials or order)', quantity: 'how many are needed or ordered',
  product_quantity: 'how many of the product the bill of materials makes', unit: 'the unit of measure', unit_price: 'the price of one purchase unit',
  unit_cost: 'the cost of one unit as the company books it', extended_price: 'quantity times unit price, for the line',
  group: 'the assembly or group the line belongs to', group_multiplier: 'how many of that assembly the product needs', url: 'a web link',
  operation: "a manufacturing operation's name", depends_on: 'the operation this one waits for', minutes: "the operation's time in minutes",
  sequence: 'the order of the operation', work_centre: 'the work centre or machine', rate_per_hour: 'the cost per hour of a work centre',
  reference: 'an order reference', state: 'the status of an order', weight_kg: 'the weight in kilograms',
}
const CLASSES: Record<string, string> = {
  aluminium: 'aluminium', steel: 'steel (high-carbon, zinc-plated and plain steel)', stainless_steel: 'stainless steel', abs: 'ABS plastic',
  polymer_average: 'another plastic, nylon, silicone or rubber (the average polymer)', none_stated: 'the page states no material',
}
const optionsOf = (m: Record<string, string>) => Object.entries(m).map(([k, d]) => `${k}: ${d}`)
const keyOf = (option: string) => (option === UNSURE ? UNSURE : option.split(':')[0])

/** The excerpt the model sees of a file: its first lines, headers and first rows, or its sheets; never its name. */
async function excerpt(buf: Buffer, name: string): Promise<string> {
  const head = buf.subarray(0, 8).toString('latin1')
  if (head.startsWith('%PDF')) {
    const layer = await readPdfText(buf, 3)
    let doc = layer
    if (layer.pages.some((p) => p.scanned)) {
      const o = ocrToPdfText(await ocrPdf(buf, { lastPage: Math.min(2, layer.pages.length) }), layer.restricted)
      doc = { ...layer, pages: layer.pages.map((p) => (p.scanned ? o.pages.find((x) => x.page === p.page) ?? p : p)) }
    }
    return allRows(doc).slice(0, 45).map((r) => r.text).join('\n').slice(0, 1800)
  }
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const wb = XLSX.read(buf, { type: 'buffer', sheetRows: 4 })
    const first = wb.Sheets[wb.SheetNames.includes('ASSESS') ? 'ASSESS' : wb.SheetNames[0]]
    const rows = XLSX.utils.sheet_to_json<unknown[]>(first, { header: 1, defval: '' }).slice(0, 3).map((r) => (r as unknown[]).slice(0, 40).join(' | '))
    return `A workbook with sheets: ${wb.SheetNames.join(', ')}.\nFirst rows:\n${rows.join('\n')}`.slice(0, 1800)
  }
  const text = buf.toString('utf8').replace(/^﻿/, '')
  if (/^\s*[{[]/.test(text)) {
    try {
      const d = JSON.parse(text)
      return `JSON with keys: ${Object.keys(d).join(', ')}\n${text.slice(0, 1200)}`
    } catch { /* not JSON */ }
  }
  if (/^\s*</.test(text)) return text.slice(0, 1800)
  const rows = readRows(buf, name).rows.slice(0, 6).map((r) => r.join(' | '))
  return rows.join('\n').slice(0, 1800)
}

interface Decision { set: 'kind' | 'role' | 'material'; id: string; want: string; rules: string | null; rulesSure: boolean; model: string; ms: number }
const decisions: Decision[] = []

describe('bake-off 1: typed choices', () => {
  it('file kind, 19 files', async () => {
    for (const e of expected) {
      const buf = readFileSync(fileOf(e))
      const r = await intake(buf, path.basename(e.file.path), fresh())
      const out = await choose('What kind of business file is this?', await excerpt(buf, path.basename(e.file.path)), optionsOf(KINDS))
      decisions.push({ set: 'kind', id: e.id, want: e.kind, rules: r.kind.value === 'unknown' ? null : r.kind.value, rulesSure: r.kind.sure, model: keyOf(out.choice), ms: out.ms })
    }
    expect(decisions.filter((d) => d.set === 'kind')).toHaveLength(19)
  }, 900_000)

  it('column roles, 38 columns on 7 files', async () => {
    for (const e of expected.filter((x) => x.roles)) {
      const buf = readFileSync(fileOf(e))
      const r = await intake(buf, path.basename(e.file.path), fresh())
      const { rows } = readRows(buf, path.basename(e.file.path))
      const hi = rows.findIndex((row) => Object.keys(e.roles!).every((h) => row.some((c) => bare(c) === bare(h))))
      const header = rows[hi]
      for (const [h, want] of Object.entries(e.roles!)) {
        const col = header.findIndex((c) => bare(c) === bare(h))
        const values = rows.slice(hi + 1).map((row) => row[col]).filter((v) => v !== undefined && String(v).trim() !== '').slice(0, 6)
        const proposal = Object.entries(r.roles).find(([k]) => bare(k) === bare(h))?.[1]
        const out = await choose('What role does this spreadsheet column play?',
          `Column header "${h}". The file's columns: ${header.join(' | ')}.\nFirst values in this column: ${values.join(' | ')}`, optionsOf(ROLES))
        decisions.push({ set: 'role', id: `${e.id}:${h}`, want, rules: proposal?.value ?? null, rulesSure: proposal?.sure ?? false, model: keyOf(out.choice), ms: out.ms })
      }
    }
    expect(decisions.filter((d) => d.set === 'role')).toHaveLength(38)
  }, 900_000)

  it('material class, 52 spec pages', async () => {
    const key = JSON.parse(readFileSync(path.join(ANSWERS, 'keys', 'material-class.json'), 'utf8')) as { pages: Record<string, { title: string; material: string | null; class: string }> }
    for (const [sku, p] of Object.entries(key.pages)) {
      const rule = materialClass(p.material)
      const evidence = `Product: ${p.title}\n${p.material ? `Material as the product page states it: "${p.material}"` : 'The product page states no material.'}`
      const out = await choose(
        "Which material class should price this product's carbon? For a mix of materials, the first-named material. If the page states no material, none_stated.",
        evidence, optionsOf(CLASSES))
      decisions.push({ set: 'material', id: sku, want: p.class, rules: rule.class, rulesSure: rule.class !== null, model: keyOf(out.choice), ms: out.ms })
    }
    expect(decisions.filter((d) => d.set === 'material')).toHaveLength(52)
  }, 900_000)
})

// ---- bake-off 2: matching names, the part number withheld ----

interface Match { query: string; want: string; spelling: { page: string; score: number }; meaning: { page: string; score: number } }
const matches: Record<'short' | 'long', Match[]> = { short: [], long: [] }

describe('bake-off 2: matching names by spelling and by meaning', () => {
  it('58 parts, short and long names, against the 58 page titles', async () => {
    const key = JSON.parse(readFileSync(path.join(ANSWERS, 'keys', 'name-matching.json'), 'utf8')) as {
      candidates: Array<{ page: string; title: string }>; parts: Record<string, { short: string; long: string; page: string }>
    }
    const titles = key.candidates.map((c) => c.title)
    const parts = Object.values(key.parts)
    const vecs = await embed([...titles, ...parts.map((p) => p.short), ...parts.map((p) => p.long)])
    const tv = vecs.slice(0, titles.length)
    const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0)
    parts.forEach((p, i) => {
      for (const which of ['short', 'long'] as const) {
        const q = p[which]
        const qv = vecs[titles.length + (which === 'short' ? 0 : parts.length) + i]
        const sp = key.candidates.map((c) => ({ page: c.page, score: sequenceRatio(q.toLowerCase(), c.title.toLowerCase()) })).sort((a, b) => b.score - a.score)[0]
        const mn = key.candidates.map((c, j) => ({ page: c.page, score: dot(qv, tv[j]) })).sort((a, b) => b.score - a.score)[0]
        matches[which].push({ query: q, want: p.page, spelling: sp, meaning: mn })
      }
    })
    expect(matches.short).toHaveLength(58)
    expect(matches.long).toHaveLength(58)
  }, 300_000)
})

// ---- scoring and the decisions, written down whichever way they go ----

const MEANING_ACCEPT = 0.8

afterAll(() => {
  mkdirSync(OUT, { recursive: true })
  const md: string[] = ['# Stage C2.4 bake-offs', '']

  // Typed choices.
  md.push('## Typed choices', '', 'set | n | rules right | rules unsure | model alone right | model wrong | model unsure | (b) right / wrong / asked | (c) right / wrong / asked', '---|---|---|---|---|---|---|---|---')
  const tot = { b: { right: 0, wrong: 0, asked: 0 }, c: { right: 0, wrong: 0, asked: 0 } }
  for (const set of ['kind', 'role', 'material'] as const) {
    const ds = decisions.filter((d) => d.set === set)
    if (!ds.length) continue
    const b = { right: 0, wrong: 0, asked: 0 }, c = { right: 0, wrong: 0, asked: 0 }
    for (const d of ds) {
      const bAns = d.rulesSure ? d.rules : null
      if (bAns === null) b.asked++
      else if (bAns === d.want) b.right++
      else b.wrong++
      const cAns = d.rulesSure ? d.rules : d.model === UNSURE ? null : d.model
      if (cAns === null) c.asked++
      else if (cAns === d.want) c.right++
      else c.wrong++
    }
    for (const k of ['right', 'wrong', 'asked'] as const) { tot.b[k] += b[k]; tot.c[k] += c[k] }
    md.push([set, ds.length, ds.filter((d) => d.rules === d.want).length, ds.filter((d) => !d.rulesSure).length, ds.filter((d) => d.model === d.want).length,
      ds.filter((d) => d.model !== d.want && d.model !== UNSURE).length, ds.filter((d) => d.model === UNSURE).length,
      `${b.right} / ${b.wrong} / ${b.asked}`, `${c.right} / ${c.wrong} / ${c.asked}`].join(' | '))
  }
  const guessed = decisions.filter((d) => d.set === 'material' && d.want === 'none_stated' && d.model !== 'none_stated' && d.model !== UNSURE)
  const adoptModel = (tot.c.right > tot.b.right || tot.c.asked < tot.b.asked) && tot.c.wrong <= tot.b.wrong
  md.push('', `Totals: (b) ${tot.b.right} right, ${tot.b.wrong} wrong, ${tot.b.asked} asked; (c) ${tot.c.right} right, ${tot.c.wrong} wrong, ${tot.c.asked} asked.`,
    `Model alone guessed a material for a page with none: ${guessed.length ? guessed.map((d) => `${d.id} -> ${d.model}`).join(', ') : 'never'}.`,
    `Decision (rule set in advance: (c) only if more right or fewer asked, with no extra wrong): ${adoptModel ? 'adopt (c)' : 'keep (b): the model is not wired in'}.`, '',
    '### Where the model alone was wrong', '', ...decisions.filter((d) => d.model !== d.want).map((d) => `- ${d.set} ${d.id}: want ${d.want}, model ${d.model}, rules ${d.rules ?? 'unsure'}`), '')

  // Matching.
  md.push('## Name matching (part number withheld)', '', 'names | matcher | top-1 right | accepted right | accepted wrong (silent) | asked', '---|---|---|---|---|---')
  const matchDecision: Record<string, string> = {}
  for (const which of ['short', 'long'] as const) {
    const ms = matches[which]
    if (!ms.length) continue
    const score = (pick: (m: Match) => { page: string } | null) => {
      let right = 0, wrong = 0, asked = 0
      for (const m of ms) { const p = pick(m); if (!p) asked++; else if (p.page === m.want) right++; else wrong++ }
      return { right, wrong, asked }
    }
    const spelling = score((m) => (m.spelling.score >= MATCH_ACCEPT ? m.spelling : null))
    const meaning = score((m) => (m.meaning.score >= MEANING_ACCEPT ? m.meaning : null))
    const order = score((m) => (m.spelling.score >= MATCH_ACCEPT ? m.spelling : m.meaning.score >= MEANING_ACCEPT ? m.meaning : null))
    const top = (k: 'spelling' | 'meaning') => ms.filter((m) => m[k].page === m.want).length
    md.push(`${which} | spelling >= ${MATCH_ACCEPT} | ${top('spelling')} | ${spelling.right} | ${spelling.wrong} | ${spelling.asked}`,
      `${which} | meaning >= ${MEANING_ACCEPT} | ${top('meaning')} | ${meaning.right} | ${meaning.wrong} | ${meaning.asked}`,
      `${which} | spelling, then meaning | - | ${order.right} | ${order.wrong} | ${order.asked}`)
    matchDecision[which] = order.right > spelling.right && order.wrong <= spelling.wrong ? 'the order beats spelling alone' : 'spelling alone is not beaten'
  }
  const wireMeaning = Object.values(matchDecision).length > 0 && Object.values(matchDecision).every((d) => d.startsWith('the order beats'))
  md.push('', `Decision (rule set in advance: the embedding pass only if the order beats spelling alone with no extra wrong match): ${wireMeaning ? 'wire in the meaning pass' : 'keep spelling alone'} (${Object.entries(matchDecision).map(([k, v]) => `${k} names: ${v}`).join('; ')}).`, '',
    '### Silent wrong matches', '', ...(['short', 'long'] as const).flatMap((w) => matches[w].flatMap((m) => [
      ...(m.spelling.score >= MATCH_ACCEPT && m.spelling.page !== m.want ? [`- ${w} "${m.query}": spelling ${m.spelling.score.toFixed(3)} took ${m.spelling.page}`] : []),
      ...(m.meaning.score >= MEANING_ACCEPT && m.meaning.page !== m.want ? [`- ${w} "${m.query}": meaning ${m.meaning.score.toFixed(3)} took ${m.meaning.page}`] : []),
    ])))
  writeFileSync(path.join(OUT, 'bakeoff.md'), md.join('\n') + '\n')
  writeFileSync(path.join(OUT, 'bakeoff.json'), JSON.stringify({ decisions, matches }, null, 2) + '\n')
  console.log(md.join('\n'))
})
