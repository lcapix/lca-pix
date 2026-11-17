/**
 * Supplier spec records (stage C2.3): each product page's SKU, title, price and spec table, one record per line
 * (the goBILDA pages as read on 2026-11-11: "URL<TAB>status URL<TAB>{json}"). Read by fixed rules: the weight of
 * one piece, the material as the page states it, a question for pages that have moved, a flag for pages that state
 * no material. And the material-class rule that turns a stated material into a factor class, as 03b did by hand.
 */
import Decimal from 'decimal.js'
import type { Line, Question, Read } from './read'

export interface SpecRecord {
  /** The line in the file, from 1. */
  n: number
  url: string
  sku: string | null
  title: string
  price: string | null
  specs: Array<[string, string]>
}

/** Lines of "URL<TAB>...<TAB>{json with a specs list}": supplier spec records. Null when the text is not that. */
export function specRecords(text: string): SpecRecord[] | null {
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return null
  const out: SpecRecord[] = []
  for (const [i, l] of lines.entries()) {
    const parts = l.split('\t')
    if (parts.length < 2 || !/^https?:\/\//.test(parts[0])) return null
    let d: { sku?: unknown; title?: unknown; price?: unknown; specs?: unknown }
    try {
      d = JSON.parse(parts[parts.length - 1])
    } catch {
      return null
    }
    if (!d || typeof d !== 'object' || !Array.isArray(d.specs)) return null
    out.push({
      n: i + 1, url: parts[0], sku: typeof d.sku === 'string' ? d.sku : null, title: typeof d.title === 'string' ? d.title : '',
      price: typeof d.price === 'string' ? d.price : null,
      specs: (d.specs as unknown[]).filter((p): p is [string, string] => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'string')),
    })
  }
  return out
}

const GRAMS: Record<string, Decimal> = {
  g: new Decimal(1), kg: new Decimal(1000), oz: new Decimal('28.349523125'), lb: new Decimal('453.59237'), lbs: new Decimal('453.59237'),
}

/**
 * A weight as a spec page prints it: "348g", "3g Each", "6.6g per Hinge", "0.01oz (0.29g) Each". A metric figure
 * in brackets wins over the imperial one beside it (it is the one the page measured to more digits). `each`: the
 * text says the weight is of one piece ("Each", "per <thing>").
 */
export function weightOf(text: string): { grams: Decimal; each: boolean } | null {
  const t = text.trim()
  const each = /\beach\b|\bper\s+[a-z]+/i.test(t)
  const metric = /\(\s*([\d.]+)\s*(g|kg)\s*\)/i.exec(t)
  const m = metric ?? /([\d.]+)\s*(g|kg|oz|lbs?)\b/i.exec(t)
  if (!m) return null
  return { grams: new Decimal(m[1]).times(GRAMS[m[2].toLowerCase()]), each }
}

const packOf = (title: string) => /(\d+)\s*[- ]?\s*pack/i.exec(title)?.[1] ?? null

export function readSpecRecords(records: SpecRecord[], file: string): Read {
  const out: Read = { lines: [], totals: {}, values: {}, questions: [], flags: [], refs: {}, notes: [] }
  const moved: SpecRecord[] = []
  const perPack: SpecRecord[] = []
  for (const r of records) {
    const where = `${file} line ${r.n} (${r.url})`
    if (!r.sku || !r.specs.length) {
      moved.push(r)
      out.lines.push({ ref: where, fields: { url: r.url, title: r.title, moved: 'yes' } })
      continue
    }
    const spec = (k: string) => r.specs.find(([a]) => a.toLowerCase() === k)?.[1]
    const fields: Line['fields'] = { sku: r.sku, url: r.url, title: r.title }
    const pack = packOf(r.title)
    if (pack) fields.pack_size = pack
    const wText = spec('weight')
    const w = wText ? weightOf(wText) : null
    if (wText && !w) out.flags.push({ code: 'unreadable_value', text: `${where}: the weight "${wText}" could not be read` })
    if (w) {
      if (pack && !w.each) perPack.push(r)
      else {
        const g = w.grams.toNumber()
        fields.weight_g = g
        out.values[`weight_g:${r.sku}`] = g
        out.refs![`weight_g:${r.sku}`] = `${where}: Weight "${wText}"${pack ? ` (a ${pack}-pack page; the weight is per piece)` : ''}`
      }
    }
    const material = spec('material')
    if (material) {
      fields.material = material
      out.values[`material:${r.sku}`] = material
      out.refs![`material:${r.sku}`] = `${where}: Material "${material}"`
    } else {
      out.flags.push({ code: 'no_material', text: `${where}: ${r.title.slice(0, 80)} states no material, so it carries no factor and is not counted in carbon (never guessed)` })
    }
    out.lines.push({ ref: where, fields })
  }
  if (moved.length) {
    out.questions.push({
      code: 'moved_page',
      text: `${moved.length} page${moved.length > 1 ? 's have' : ' has'} moved and show${moved.length > 1 ? '' : 's'} no specs: what is the weight of one piece and the material of each (from the product's new page)?`,
      covers: moved.map((r) => r.url), proposed: '', reason: 'the page at the link is a "page has moved" notice',
    } satisfies Question)
  }
  if (perPack.length) {
    out.questions.push({
      code: 'pack_weight',
      text: `${perPack.length} pack page${perPack.length > 1 ? 's give' : ' gives'} a weight without saying "each": is it the weight of one piece or of the pack?`,
      covers: perPack.map((r) => r.url), proposed: '', reason: 'a pack page can weigh the piece or the pack',
    })
  }
  return out
}

// ── Material class: the typed choice that picks a factor ─────────────────────

export type MaterialClass = 'aluminium' | 'steel' | 'stainless_steel' | 'abs' | 'polymer_average' | 'none_stated'
export interface ClassChoice {
  class: MaterialClass | null
  /** direct: one stated material with its own factor; proxy: mixed or unspecified, priced at its main material. */
  basis: 'direct' | 'proxy' | 'none'
  reason: string
}

/** Classes with a factor of their own in the library; any other polymer is priced as the average polymer, a proxy. */
const DIRECT: MaterialClass[] = ['aluminium', 'steel', 'stainless_steel', 'abs']

function classOfOne(part: string): MaterialClass | null {
  const p = part.toLowerCase()
  if (/stainless/.test(p)) return 'stainless_steel'
  if (/steel|\biron\b/.test(p)) return 'steel'
  if (/alumin/.test(p)) return 'aluminium'
  if (/\babs\b/.test(p)) return 'abs'
  if (/plastic|nylon|polymer|polyester|polyamide|silicone|rubber|polyethylene|polypropylene|acetal|pom\b/.test(p)) return 'polymer_average'
  return null
}

/**
 * Rules (reader b) for the class of a stated material. A material named alone takes its class; a mix ("Aluminum
 * Housing, High-Carbon Steel Bearing", "Plastic Core with Silicone Tread") takes the class of the first-named, as a
 * proxy; a polymer with no factor of its own is the average polymer, a proxy. No stated material: none, never a
 * guess. A material no rule knows: unsure (a person, or in the bake-off the model, is asked).
 */
export function materialClass(stated: string | null | undefined): ClassChoice {
  if (!stated || !stated.trim()) return { class: 'none_stated', basis: 'none', reason: 'the page states no material' }
  const parts = stated.split(/,|\bwith\b|\band\b|\//i).map((s) => s.trim()).filter(Boolean)
  const classes = parts.map(classOfOne)
  const first = classes[0]
  if (!first) return { class: null, basis: 'none', reason: `no rule knows "${parts[0]}"` }
  if (parts.length > 1) {
    return { class: first, basis: 'proxy', reason: `a mix (${parts.join('; ')}): priced at the first-named material, a proxy` }
  }
  if (!DIRECT.includes(first)) return { class: first, basis: 'proxy', reason: `"${stated}" has no factor of its own: the average polymer, a proxy` }
  return { class: first, basis: 'direct', reason: `"${stated}" is ${first.replace('_', ' ')}` }
}
