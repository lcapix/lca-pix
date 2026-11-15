/**
 * NASA JPL's Open Source Rover (03b section C), built from the published parts
 * list and goBILDA's product pages as read on 2026-11-11 (the corpus copy).
 * Quantities count purchase units: a pack row is packs, so pieces = packs x
 * pack size (the 2026-11-13 correction). List prices hold until the pages were
 * read; the pages' prices from that day on. Material factors as cited in 03b;
 * parts whose page names no material carry no factor and are not counted.
 */
import { readFileSync } from 'node:fs'
import Decimal from 'decimal.js'
import path from 'node:path'
import type { FactorValue, Input, Item, Model, Recipe, Source } from '@/lib/model/types'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const LIST = path.join(ROOT, 'tests', 'fixtures', 'import', 'nasa-jpl-osr', 'parts_list.csv')
const PAGES = path.join(CORPUS, 'bom', 'nasa-jpl-osr-gobilda', 'gobilda-specs-2026-11-11.jsonl')
export const PAGES_READ = '2026-11-11'

/**
 * Six 25-pack links in the list are "page has moved" stubs; their weight,
 * material and 25-pack price were read from the parent product page on
 * 2026-11-11 (the corpus file keeps the stub).
 */
const MOVED: Record<string, { url: string; weight: string; material: string; price: string }> = {
  '2801-0004-0008': { url: 'https://www.gobilda.com/2801-series-zinc-plated-steel-washer-4mm-id-x-8mm-od/?sku=2801-0004-0008', weight: '0.01oz (0.29g) Each', material: 'Steel', price: '$1.99' },
  '2812-0004-0007': { url: 'https://www.gobilda.com/m4-x-0-7mm-nylock-nut/?sku=2812-0004-0007', weight: '0.03oz (0.78g) Each', material: 'Steel', price: '$2.99' },
  '2800-0004-0008': { url: 'https://www.gobilda.com/m4-x-0-7mm-zinc-plated-socket-head-screw-8mm-length/?sku=2800-0004-0008', weight: '1.7g Each', material: 'Steel', price: '$3.19' },
  '2800-0004-0010': { url: 'https://www.gobilda.com/m4-x-0-7mm-zinc-plated-socket-head-screw-10mm-length/?sku=2800-0004-0010', weight: '1.8g Each', material: 'Steel', price: '$3.39' },
  '2800-0004-0012': { url: 'https://www.gobilda.com/m4-x-0-7mm-zinc-plated-socket-head-screw-12mm-length/?sku=2800-0004-0012', weight: '2.0g Each', material: 'Steel', price: '$3.59' },
  '2800-0004-0016': { url: 'https://www.gobilda.com/m4-x-0-7mm-zinc-plated-socket-head-screw-16mm-length/?sku=2800-0004-0016', weight: '2.3g Each', material: 'Steel', price: '$3.79' },
}

const f = (value: string, rule: FactorValue['rule'], label: string, year?: number): FactorValue => ({
  value, perUnit: 'kg', rule, source: { label, kind: rule === 'proxy' ? 'proxy' : 'published', ...(year ? { year } : {}) },
})
/** Material as the page states it -> factor (03b's table). */
const MATERIAL: Record<string, FactorValue> = {
  Aluminum: f('8.6', 'industry', 'International Aluminium Institute 2019, recycled average', 2019),
  Steel: f('1.92', 'global', 'worldsteel Sustainability Indicators 2025, global average', 2024),
  'High-Carbon Steel': f('1.92', 'global', 'worldsteel Sustainability Indicators 2025, global average', 2024),
  'Stainless Steel': f('6.15', 'industry', 'ISSF stainless steel average'),
  'ABS Plastic': f('3.1', 'industry', 'PlasticsEurope ABS eco-profile'),
  'Plastic Core with Silicone Tread': f('2.5', 'proxy', 'proxy: average polymer (wheel: plastic core, silicone tread)'),
  'Aluminum Housing, High-Carbon Steel Bearing': f('8.6', 'proxy', 'proxy: aluminium (housing with steel bearing)'),
  'Aluminum Housing, High-Carbon Steel Bearings': f('8.6', 'proxy', 'proxy: aluminium (housing with steel bearings)'),
  'Fiber-Reinforced Plastic Hinge Blocks, Zinc-Plated Steel Hardware': f('2.5', 'proxy', 'proxy: average polymer (hinge)'),
  Plastic: f('2.5', 'proxy', 'proxy: average polymer'),
  Nylon: f('2.5', 'proxy', 'proxy: average polymer (nylon)'),
}

export function csvRows(text: string): Record<string, string>[] {
  const lines: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((c) => c !== '')) lines.push(row)
      row = []
    } else cell += ch
  }
  if (cell || row.length) { row.push(cell); lines.push(row) }
  const [head, ...rest] = lines
  return rest.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])))
}

function grams(w: string | undefined): string | null {
  if (!w) return null
  const m = /\(([\d.]+)g\)/.exec(w) ?? /([\d.]+)g\b/.exec(w)
  return m ? m[1] : null
}

const money = (s: string) => s.replace('$', '').replace(',', '').trim()

export function roverModel(): Model {
  const pages: Record<string, { title: string; price: string; specs: [string, string][]; url: string }> = {}
  for (const line of readFileSync(PAGES, 'utf8').split('\n')) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    try {
      const d = JSON.parse(parts[parts.length - 1])
      if (d.sku) pages[d.sku] = { title: d.title ?? '', price: d.price ?? '', specs: d.specs ?? [], url: d.canonical ?? parts[0] }
    } catch { /* a line that is not a page */ }
  }
  const rows = csvRows(readFileSync(LIST, 'utf8'))
  const items: Record<string, Item> = {}
  const groups = new Map<string, { mult: string; rows: Record<string, string>[] }>()
  for (const r of rows) {
    const g = r['assembly'].trim()
    if (!groups.has(g)) groups.set(g, { mult: r['assembly multiplier'].trim(), rows: [] })
    groups.get(g)!.rows.push(r)
  }
  const inputFor = (r: Record<string, string>, perAssembly: string, n: number): Input => {
    const sku = r['part #'].trim()
    const page = pages[sku]
    const moved = MOVED[sku]
    const spec = (k: string) => page?.specs.find(([a]) => a.toLowerCase() === k)?.[1]
    const weight = moved?.weight ?? spec('weight')
    const material = moved?.material ?? spec('material') ?? null
    const packMatch = /(\d+)\s*[- ]?\s*pack/i.exec(`${page?.title ?? ''} ${r['long name']} ${r['short name']}`)
    const pack = packMatch ? packMatch[1] : null
    const g = grams(weight)
    const pageSource: Source = { label: `goBILDA product page ${moved?.url ?? page?.url ?? r['link']}, read ${PAGES_READ}`, kind: 'published', year: 2026 }
    const factor = material ? MATERIAL[material] : undefined
    if (!items[sku]) {
      items[sku] = {
        id: sku, name: r['long name'].trim() || r['short name'].trim(), category: 'part',
        perPurchase: pack ?? '1',
        weightKg: g == null ? null : new Decimal(g).div(1000).toFixed(),
        weightSource: pageSource,
        material,
        prices: [
          { value: money(r['cost pp ']), perUnit: pack ? 'pack' : 'piece', validTo: '2026-11-10', source: { label: 'NASA JPL Open Source Rover parts_list.csv, cost pp (as published, Apache 2.0)', kind: 'published' } },
          ...((moved?.price ?? page?.price) ? [{ value: money((moved?.price ?? page!.price)!), perUnit: pack ? 'pack' : 'piece', validFrom: PAGES_READ, source: pageSource }] : []),
        ],
        factors: factor ? [factor] : [],
      }
    }
    return {
      id: `line-${n}`, itemId: sku, label: r['short name'].trim(), kind: 'component',
      quantity: perAssembly, unit: pack ? 'pack' : 'piece',
      source: { label: `parts_list.csv row ${n + 1}: # req in assy ${r['# req in assy'].trim()} x assembly multiplier ${r['assembly multiplier'].trim()}`, kind: 'published' },
    }
  }

  const recipes: Record<string, Recipe> = {}
  const roverInputs: Input[] = []
  const rowNo = new Map(rows.map((r, i) => [r, i + 1]))
  for (const [name, g] of groups) {
    if (name === 'general') {
      // Loose hardware: bought per rover, req x multiplier each.
      for (const r of g.rows) {
        const q = new Decimal(r['# req in assy'].trim()).times(r['assembly multiplier'].trim()).toFixed()
        roverInputs.push(inputFor(r, q, rowNo.get(r)!))
      }
      continue
    }
    const id = `asm-${name.replace(/\s+/g, '-')}`
    items[id] = { id, name: `${name} assembly`, category: 'made', recipeId: `${id}-v1`, perPurchase: '1', prices: [], factors: [] }
    recipes[`${id}-v1`] = {
      id: `${id}-v1`, itemId: id, version: '1', baseQuantity: '1', unallocated: [],
      operations: [{ id: `${id}-assemble`, seq: 10, name: `Assemble ${name}`, group: name, inputs: g.rows.map((r) => {
        // Per assembly: req x this row's multiplier / the assembly's multiplier (the same, in every row of this list).
        const per = new Decimal(r['# req in assy'].trim()).times(r['assembly multiplier'].trim()).div(g.mult).toFixed()
        return inputFor(r, per, rowNo.get(r)!)
      }) }],
    }
    roverInputs.push({ id: `use-${id}`, itemId: id, label: `${name} assembly`, kind: 'component', quantity: g.mult, unit: 'piece', source: { label: `parts_list.csv assembly multiplier for ${name}`, kind: 'published' } })
  }
  items.rover = { id: 'rover', name: 'Open Source Rover', category: 'made', recipeId: 'rover-v1', prices: [], factors: [] }
  recipes['rover-v1'] = {
    id: 'rover-v1', itemId: 'rover', version: 'master a78f9eb', baseQuantity: '1', unallocated: [],
    operations: [{ id: 'final', seq: 10, name: 'Final assembly (no published times)', group: 'rover', inputs: roverInputs }],
  }
  return { items, recipes }
}
