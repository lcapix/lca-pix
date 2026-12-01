/**
 * Reports (stage H, M6 of the finish plan): "What can I hand to someone else?" Every report is built from the engine's
 * answer at the moment of export, never from stored numbers.
 *  - PACT v3.0.3 product footprint (JSON), checked against the published schema (wbcsd/data-exchange-protocol,
 *    spec/v3/openapi.yaml, kept in lib/workspace/pact). What the engine cannot state (the product's fossil carbon
 *    content, the IPCC report of the factors, the standards followed, the share of emissions left out when inputs are
 *    not counted) the person states on export; until then the export says what it needs and makes nothing.
 *  - Product report in the order of ISO 14044 section 5 (goal and scope, inventory, impact, interpretation), as JSON,
 *    HTML and CSV; not a critically reviewed study, and it says so.
 *  - The catalogue: every report the workspace can make now, and what each one still needs.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import yaml from 'js-yaml'
import type { ProductResult } from '@/lib/model/types'
import { WorkspaceError } from './files'
import { forecastAnswer } from './forecast'
import { planAnswer } from './plan'
import { latestModel, productAnswer, productById, savedOrWhy, today } from './products'
import { siteAnswer } from './site'
import type { Product, Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x'

// ── The PACT schema and a validator for the parts of JSON Schema it uses ────

export const PACT_SPEC = { version: '3.0.3', source: 'wbcsd/data-exchange-protocol, spec/v3/openapi.yaml at cf4ebedb18d42f3453bcc868e01159321297c09a' }
let schemas: Record<string, any> | null = null
function pactSchemas(): Record<string, any> {
  if (!schemas) {
    const doc = yaml.load(fs.readFileSync(path.join(process.cwd(), 'lib/workspace/pact/openapi.yaml'), 'utf8')) as any
    schemas = doc.components.schemas as Record<string, any>
  }
  return schemas
}

const FORMATS: Record<string, RegExp> = {
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  'date-time': /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
}
const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v)

/** Check a value against a schema of the PACT document: $ref, allOf/anyOf/oneOf/not, type, enum, pattern, format, lengths, items, required, properties. */
function check(schema: any, v: unknown, at: string, out: string[]) {
  if (!schema || typeof schema !== 'object') return
  if (schema.$ref) {
    const name = String(schema.$ref).split('/').pop()!
    check(pactSchemas()[name], v, at, out)
  }
  const sub = (s: any) => { const e: string[] = []; check(s, v, at, e); return e }
  if (schema.allOf) for (const s of schema.allOf) check(s, v, at, out)
  if (schema.anyOf && !schema.anyOf.some((s: any) => sub(s).length === 0)) out.push(`${at}: matches none of the allowed forms`)
  if (schema.oneOf) {
    const ok = schema.oneOf.filter((s: any) => sub(s).length === 0).length
    if (ok !== 1) out.push(`${at}: must match exactly one allowed form (matches ${ok})`)
  }
  if (schema.not && sub(schema.not).length === 0) out.push(`${at}: has a form that is not allowed`)
  if (schema.type) {
    const want: string[] = Array.isArray(schema.type) ? schema.type : [schema.type]
    const t = typeOf(v)
    if (!want.includes(t) && !(t === 'integer' && want.includes('number'))) { out.push(`${at}: is ${t}, expected ${want.join(' or ')}`); return }
  }
  if (schema.enum && !schema.enum.includes(v)) out.push(`${at}: ${JSON.stringify(v)} is not one of ${schema.enum.join(', ')}`)
  if (typeof v === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(v)) out.push(`${at}: ${JSON.stringify(v)} does not match ${schema.pattern}`)
    if (schema.minLength && v.length < schema.minLength) out.push(`${at}: is shorter than ${schema.minLength}`)
    if (schema.format && FORMATS[schema.format] && !FORMATS[schema.format].test(v)) out.push(`${at}: ${JSON.stringify(v)} is not a ${schema.format}`)
  }
  if (Array.isArray(v)) {
    if (schema.minItems && v.length < schema.minItems) out.push(`${at}: needs at least ${schema.minItems} item(s)`)
    if (schema.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) out.push(`${at}: has duplicates`)
    if (schema.items) v.forEach((x, i) => check(schema.items, x, `${at}[${i}]`, out))
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const r of schema.required ?? []) if (!(r in (v as object))) out.push(`${at}: ${r} is required`)
    for (const [k, s] of Object.entries(schema.properties ?? {})) if (k in (v as object)) check(s, (v as any)[k], `${at}.${k}`, out)
  }
}

/** Every way the document breaks the PACT v3.0.3 ProductFootprint schema (empty when it is valid). */
export function validatePact(doc: unknown): string[] {
  const out: string[] = []
  check({ $ref: '#/components/schemas/ProductFootprint' }, doc, 'ProductFootprint', out)
  return out
}

// ── The PACT footprint of a product ─────────────────────────────────────────

/** What only the person can state on export. */
export interface PactStated {
  /** kg of fossil carbon in one piece of the product. */
  fossilCarbonContent?: string
  /** The IPCC reports the factors use, e.g. ["AR6"]. */
  ipccCharacterizationFactors?: string[]
  /** The standards the person followed, e.g. ["ISO14067"]. */
  crossSectoralStandards?: string[]
  /** The share of emissions left out, when some inputs are not counted (never pre-filled: TR-1). */
  exemptedEmissionsPercent?: string
  /** Why they are left out, in the person's words; written into the footprint's comment. */
  exemptedWhy?: string
  /** The code the customer knows the product by, when the records give none (D-B): used for this export, not saved. */
  productCode?: string
}

/**
 * Every input whose carbon is not counted, made parts' included (TR-1): a footprint or report with any of these is not
 * ready until the person states the share they leave out and why.
 */
export function carbonLeftOut(res: ProductResult, under: string[] = []): Array<{ label: string; under: string | null; why: string }> {
  const out: Array<{ label: string; under: string | null; why: string }> = []
  const at = under.length ? under.join(' > ') : null
  for (const o of res.operations) for (const i of o.inputs) {
    if (i.made) out.push(...carbonLeftOut(i.made, [...under, i.label]))
    else if (i.kg == null) out.push({ label: i.label, under: at, why: i.notCounted.join('; ') || 'no carbon factor' })
  }
  for (const i of res.unallocated) if (i.kg == null) out.push({ label: i.label, under: at, why: i.notCounted.join('; ') || 'not allocated to an operation' })
  return out
}
const listed = (xs: Array<{ label: string; under: string | null }>) => `${xs.slice(0, 3).map((x) => (x.under ? `${x.label} in ${x.under}` : x.label)).join(', ')}${xs.length > 3 ? `, and ${xs.length - 3} more` : ''}`
/** A share as the person states it: a number from 0 to 100. */
const isShare = (v: unknown) => typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()) && Number(v) <= 100
export interface PactNeed { field: string; why: string }

/** A stable UUID for a product version (SHA-1 name-based, version 5 bits), so the same version exports the same id. */
function versionUuid(...parts: string[]) {
  const h = createHash('sha1').update(parts.join('|')).digest('hex')
  const v = (parseInt(h[16], 16) & 0x3) | 0x8
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${v.toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const isoDay = (d: string) => `${d}T00:00:00Z`
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)

/** The factors' IPCC reports, when every factor's source names one. */
function reportsOf(res: ProductResult): string[] | null {
  const labels = res.operations.flatMap((o) => o.inputs).concat(res.unallocated).filter((i) => i.factor).map((i) => i.factor!.source.label)
  if (!labels.length) return null
  const ars = labels.map((l) => /\bAR(\d)\b/.exec(l)?.[0] ?? null)
  return ars.every(Boolean) ? [...new Set(ars as string[])] : null
}

export function pactFootprint(ws: Workspace, productId: string, stated: PactStated = {}, opts: { asOf?: string; created?: string } = {}) {
  const p = productById(ws, productId)
  const asOf = opts.asOf ?? today()
  const res = productAnswer(p, asOf).saved
  const model = latestModel(p)
  const recipe = model.recipes[res.recipeId]
  const version = p.versions[p.versions.length - 1].version
  const needs: PactNeed[] = []
  const assumptions: string[] = []
  if (!D(res.massKg).gt(0)) needs.push({ field: 'productMassPerDeclaredUnit', why: `needs product mass: the engine knows no mass for ${p.name}${p.unitsPerYear ? ' (ITAC does not say what a unit is)' : ''}` })
  if (D(res.kg).lt(0)) needs.push({ field: 'fossilGhgEmissions', why: 'the footprint is below zero: removals are not modelled, so it cannot be exported as fossil emissions' })
  if (stated.fossilCarbonContent == null || !/^[+]?\d+(\.\d+)?$/.test(stated.fossilCarbonContent)) needs.push({ field: 'fossilCarbonContent', why: 'the fossil carbon in one piece (kg C): the engine does not know the materials\' carbon, so you state it' })
  const ipcc = stated.ipccCharacterizationFactors?.length ? stated.ipccCharacterizationFactors : reportsOf(res)
  if (!ipcc) needs.push({ field: 'ipccCharacterizationFactors', why: 'not every factor\'s source names its IPCC report: state which (AR6 is the current one)' })
  else if (!stated.ipccCharacterizationFactors?.length) assumptions.push(`IPCC report ${ipcc.join(', ')}: named by every factor's source`)
  if (!stated.crossSectoralStandards?.length) needs.push({ field: 'crossSectoralStandards', why: 'the standards you followed (ISO14067, GHGP-Product, PACT-3.0, ...): only you can say' })
  // TR-1: with inputs left out, the share and why are the person's to state; nothing is pre-filled. With none left out, 0%.
  const left = carbonLeftOut(res)
  let exempted = stated.exemptedEmissionsPercent?.trim()
  const exemptedWhy = stated.exemptedWhy?.trim()
  if (left.length) {
    if (!isShare(exempted)) needs.push({ field: 'exemptedEmissionsPercent', why: `${left.length} input${left.length === 1 ? ' is' : 's are'} not counted (${listed(left)}): state the share of the footprint ${left.length === 1 ? 'it leaves' : 'they leave'} out, or give ${left.length === 1 ? 'it a factor' : 'them factors'}` })
    if (!exemptedWhy) needs.push({ field: 'exemptedWhy', why: 'say why they are left out (no supplier figure yet, below your cut-off, ...): it is written into the footprint\'s comment' })
    else if (isShare(exempted)) assumptions.push(`left out, as ${ws.company.name} states: ${exempted}% of emissions, ${exemptedWhy}`)
    assumptions.push(`not in the footprint: ${left.map((i) => `${i.label}${i.under ? ` (in ${i.under})` : ''}: ${i.why}`).join('; ')}`)
  } else if (exempted == null || exempted === '') { exempted = '0'; assumptions.push('nothing in the recipe is left uncounted, so 0% exempted') }
  // TR-5: the product id is the company's own code (D-B: stated for this export when the records give none, not saved).
  const code = model.items[p.itemId]?.code ?? (stated.productCode?.trim() || null)
  if (!code) needs.push({ field: 'productCode', why: `the records give no code for ${p.name}: state the code your customer knows it by (used for this export only, not saved)` })
  else if (!model.items[p.itemId]?.code) assumptions.push(`product code ${code}: stated by ${ws.company.name} on export (the records give none)`)
  const said = (['fossilCarbonContent', 'ipccCharacterizationFactors', 'crossSectoralStandards', 'exemptedEmissionsPercent', 'exemptedWhy', 'productCode'] as const).filter((k) => stated[k] != null && stated[k] !== '')
  if (said.length) assumptions.push(`stated by ${ws.company.name} on export: ${said.join(', ')}`)
  assumptions.push('the factors give one cradle-to-gate figure per input, not split into fossil and biogenic: all of it is reported as fossil, and biogenic uptake is not modelled (including = excluding)')
  if (p.draft.length) assumptions.push(`the saved version ${version} is exported; the open draft is not`)
  const ops = res.operations.map((o) => `${o.seq} ${o.name}: ${o.inputs.map((i) => `${i.quantity ?? '?'} ${i.unit} ${i.label}`).join(', ')}`).join('\n')
  const state = ws.site.itac && p.unitsPerYear ? String(ws.site.itac.plant.state.value ?? '') : ''
  if (needs.length) return { doc: null, needs, assumptions, errors: [] as string[] }
  const kg = D(res.kg).toFixed()
  const doc = {
    id: '',
    specVersion: PACT_SPEC.version,
    created: opts.created ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    status: 'Active',
    companyName: ws.company.name,
    companyIds: [`urn:lcapix:company:${slug(ws.company.name)}`],
    productDescription: `${p.name}, version ${version} (${p.versions[p.versions.length - 1].note})`,
    // PACT's own URN form (urn:pact:<company>:product-id:<id>), with the company's code for the product.
    productIds: [`urn:pact:${slug(ws.company.name)}:product-id:${encodeURIComponent(code!)}`],
    productNameCompany: p.name,
    comment: assumptions.join('\n'),
    pcf: {
      declaredUnitOfMeasurement: 'piece',
      declaredUnitAmount: '1',
      productMassPerDeclaredUnit: D(res.massKg).toFixed(),
      referencePeriodStart: isoDay(recipe.validFrom ?? asOf),
      referencePeriodEnd: isoDay(nextDay(recipe.validTo ?? asOf)),
      ...(/^[A-Z]{2}$/.test(state) ? { geographyCountrySubdivision: `US-${state}` } : {}),
      boundaryProcessesDescription: `Cradle to gate: the materials, energy and consumables of each operation.\n${ops}`,
      pcfExcludingBiogenicUptake: kg,
      pcfIncludingBiogenicUptake: kg,
      fossilGhgEmissions: kg,
      fossilCarbonContent: stated.fossilCarbonContent!,
      ipccCharacterizationFactors: ipcc!,
      crossSectoralStandards: stated.crossSectoralStandards!,
      exemptedEmissionsPercent: exempted!,
    },
  }
  // TR-5: the id follows the footprint's content (product, figures, period, boundary, what was stated), so the same
  // footprint keeps its id and a changed one gets a new id, whatever the version number.
  doc.id = versionUuid(slug(ws.company.name), JSON.stringify({ productIds: doc.productIds, pcf: doc.pcf, comment: doc.comment }))
  return { doc, needs, assumptions, errors: validatePact(doc) }
}

// ── The product report (ISO 14044 section 5 order) ──────────────────────────

/** What the person states about inputs left out of a report (TR-1): the share and why. */
export interface ReportStated { leftOut?: string; why?: string }

/** Why a product report is not ready (TR-1): inputs left out with no share and why stated; null when it is ready. */
export function reportNeeds(ws: Workspace, productId: string, stated: ReportStated = {}, asOf = today()): string | null {
  const left = carbonLeftOut(productAnswer(productById(ws, productId), asOf).saved)
  if (!left.length || (isShare(stated.leftOut) && stated.why?.trim())) return null
  return `${left.length} input${left.length === 1 ? ' is' : 's are'} not counted (${listed(left)}): state the share of the footprint they leave out and why, or give them factors`
}

export function productReport(ws: Workspace, productId: string, asOf = today(), stated: ReportStated = {}) {
  const p = productById(ws, productId)
  const res = productAnswer(p, asOf).saved
  const left = carbonLeftOut(res)
  const model = latestModel(p)
  const v = p.versions[p.versions.length - 1]
  const inputs = res.operations.flatMap((o) => o.inputs.map((i) => ({ ...i, operation: `${o.seq} ${o.name}` }))).concat(res.unallocated.map((i) => ({ ...i, operation: 'not allocated to an operation' })))
  const factorRows = inputs.filter((i) => i.factor).map((i) => ({ item: model.items[i.itemId]?.name ?? i.itemId, value: i.factor!.value, perUnit: i.factor!.perUnit, rule: i.factor!.rule, source: i.factor!.source.label, year: i.factor!.source.year ?? null }))
  const uniq = <T,>(xs: T[]) => [...new Map(xs.map((x) => [JSON.stringify(x), x])).values()]
  const byOp = [...res.operations].sort((a, b) => D(b.kg).comparedTo(a.kg))
  const total = D(res.kg)
  return {
    title: `${p.name}: carbon and cost`,
    product: { id: p.id, name: p.name, version: v.version, savedAt: v.savedAt, note: v.note, asOf },
    review: 'Not critically reviewed (ISO 14044 section 6). Laid out in the order of ISO 14044 section 5; built by LCAPIX from the saved version.',
    goalAndScope: {
      goal: `The cradle-to-gate carbon (kg CO2e) and cost of one ${p.name}, to compare versions and choices.`,
      declaredUnit: '1 piece',
      boundary: 'Cradle to gate: the materials, energy, consumables and labour each operation uses. Use, end of life and transport to the customer are outside.',
      cutOff: left.length
        ? `${left.length} input${left.length === 1 ? ' is' : 's are'} not counted (listed under interpretation)${isShare(stated.leftOut) && stated.why?.trim() ? `; ${ws.company.name} states they leave out ${stated.leftOut!.trim()}% of the footprint, ${stated.why.trim()}` : ''}`
        : 'nothing in the recipe is left out',
      allocation: 'Per piece: each operation\'s inputs over the recipe\'s base quantity',
      impactCategory: 'Climate change, GWP100 (kg CO2e), as each factor\'s source states it',
    },
    inventory: inputs.map((i) => ({ operation: i.operation, input: i.label, quantity: i.quantity, unit: i.unit, cost: i.cost == null ? null : D(i.cost).toFixed(4), kg: i.kg == null ? null : D(i.kg).toFixed(4), priceSource: i.price?.source.label ?? null, factorSource: i.factor?.source.label ?? null, why: i.notCounted.join('; ') || null })),
    factors: uniq(factorRows),
    impact: { kg: res.kg, cost: res.cost, massKg: res.massKg, kgByRule: res.kgByRule, costByCategory: res.costByCategory },
    interpretation: {
      contributions: byOp.map((o) => ({ operation: `${o.seq} ${o.name}`, kg: D(o.kg).toFixed(4), share: total.gt(0) ? D(o.kg).div(total).times(100).toFixed(1) : null })),
      notCounted: left.map((i) => ({ input: i.under ? `${i.label} (in ${i.under})` : i.label, why: i.why })),
      dataQuality: `${Object.entries(res.kgByRule).filter(([, kg]) => D(kg).gt(0)).map(([rule, kg]) => `${rule} factors ${D(kg).toFixed(3)} kg`).join('; ') || 'no carbon counted'}`,
      limitations: ['One figure per input from each factor\'s source: fossil and biogenic are not split.', 'Prices and factors carry their sources and years; the oldest set the data\'s age.'],
    },
  }
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export function productReportHtml(r: ReturnType<typeof productReport>): string {
  const table = (head: string[], rows: unknown[][]) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  const gs = r.goalAndScope
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
body{font-family:Arial,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#1d2a22}h1{font-size:22px}h2{font-size:16px;border-bottom:1px solid #cfd8d2;padding-bottom:4px;margin-top:28px}
table{border-collapse:collapse;width:100%;font-size:12px}th,td{border-bottom:1px solid #e3e8e5;padding:4px 6px;text-align:left;vertical-align:top}.big{font-size:28px;font-weight:bold}.muted{color:#5b6b61;font-size:12px}
</style></head><body>
<h1>${esc(r.title)}</h1><p class="muted">Version ${esc(r.product.version)}, saved ${esc(r.product.savedAt.slice(0, 10))}; figures as of ${esc(r.product.asOf)}. ${esc(r.review)}</p>
<p><span class="big">${esc(D(r.impact.kg).toFixed(3))} kg CO2e</span> and <span class="big">$${esc(D(r.impact.cost).toFixed(4))}</span> per piece; mass ${esc(D(r.impact.massKg).toFixed(3))} kg</p>
<h2>1. Goal and scope</h2>${table(['', ''], [['Goal', gs.goal], ['Declared unit', gs.declaredUnit], ['System boundary', gs.boundary], ['Cut-off', gs.cutOff], ['Allocation', gs.allocation], ['Impact category', gs.impactCategory]])}
<h2>2. Inventory</h2>${table(['Operation', 'Input', 'Quantity', 'Unit', 'Cost $', 'kg CO2e', 'Price source', 'Factor source'], r.inventory.map((i) => [i.operation, i.input, i.quantity ?? 'not known', i.unit, i.cost ?? '', i.kg ?? '', i.priceSource ?? '', i.factorSource ?? '']))}
<h2>3. Impact assessment</h2>${table(['Factor for', 'Value', 'Per', 'Rule', 'Source', 'Year'], r.factors.map((f) => [f.item, f.value, f.perUnit, f.rule, f.source, f.year ?? '']))}
<h2>4. Interpretation</h2>${table(['Operation', 'kg CO2e', 'Share %'], r.interpretation.contributions.map((c) => [c.operation, c.kg, c.share ?? '']))}
<p>Not counted: ${r.interpretation.notCounted.length ? r.interpretation.notCounted.map((n) => `${esc(n.input)} (${esc(n.why)})`).join('; ') : 'nothing'}.</p>
<p>Data quality: ${esc(r.interpretation.dataQuality)}.</p><ul>${r.interpretation.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
</body></html>`
}

export function productReportCsv(r: ReturnType<typeof productReport>): string {
  const q = (s: unknown) => { const t = String(s ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
  const head = ['operation', 'input', 'quantity', 'unit', 'cost_usd', 'kg_co2e', 'price_source', 'factor_source']
  return [head.join(','), ...r.inventory.map((i) => [i.operation, i.input, i.quantity, i.unit, i.cost, i.kg, i.priceSource, i.factorSource].map(q).join(','))].join('\n') + '\n'
}

// ── The catalogue ────────────────────────────────────────────────────────────

/** stateable: not ready, but what it waits on is the person's to state at export (the share left out, a code). */
export interface CatalogueEntry { id: string; title: string; about: string; formats: string[]; ready: boolean; needs: string[]; productId?: string; warnings?: string[]; stateable?: boolean }

export function reportCatalogue(ws: Workspace): CatalogueEntry[] {
  const out: CatalogueEntry[] = []
  for (const p of ws.products) {
    // A product that cannot be computed is listed with why, not ready; the catalogue goes on.
    const why = savedOrWhy(p).why
    if (why) {
      out.push({ id: `product:${p.id}`, productId: p.id, title: `${p.name}: carbon and cost`, about: 'Goal and scope, inventory, impact and interpretation (ISO 14044 section 5 order)', formats: ['html', 'pdf', 'pptx', 'csv', 'json'], ready: false, needs: [`it cannot be computed: ${why}`] })
      continue
    }
    // TR-1: not ready while inputs are left out; the person can still state the share and why when downloading.
    const leftNeed = reportNeeds(ws, p.id)
    out.push({ id: `product:${p.id}`, productId: p.id, title: `${p.name}: carbon and cost`, about: 'Goal and scope, inventory, impact and interpretation (ISO 14044 section 5 order)', formats: ['html', 'pdf', 'pptx', 'csv', 'json'], ready: !leftNeed, needs: leftNeed ? [leftNeed] : [], stateable: !!leftNeed })
    // What only the person can state at export (fossil carbon, the standards, the IPCC report) is asked there; what the
    // records lack (mass) blocks; inputs left out and a missing code make it not ready, stated at export (TR-1, TR-5).
    const pact = safe(() => pactFootprint(ws, p.id, { fossilCarbonContent: '0', crossSectoralStandards: ['ISO14067'], ipccCharacterizationFactors: ['AR6'] }))
    const STATED_AT_EXPORT = ['exemptedEmissionsPercent', 'exemptedWhy', 'productCode']
    const needs = pact ? pact.needs.filter((n) => !['fossilCarbonContent', 'crossSectoralStandards', 'ipccCharacterizationFactors', 'exemptedWhy'].includes(n.field)) : []
    const blocking = pact ? needs.filter((n) => !STATED_AT_EXPORT.includes(n.field)).map((n) => n.why) : ['the product cannot be evaluated']
    out.push({ id: `pact:${p.id}`, productId: p.id, title: `${p.name}: PACT v${PACT_SPEC.version} footprint`, about: 'The product footprint a customer\'s system reads (PACT data exchange); asks what only you can state', formats: ['json'], ready: needs.length === 0 && !!pact, needs: pact ? needs.map((n) => n.why) : blocking, stateable: !!pact && blocking.length === 0 && needs.length > 0 })
  }
  const site = safe(() => siteAnswer(ws))
  // The grid region's one verdict (SITE-5), as Site and Readiness give it: none = scope 2 not counted, so not ready;
  // the US average = ready, with its warning.
  const gridNeeds = site && !site.grid.counted && site.emissions.status.scope2Location.counted === false && site.grid.warning ? [site.grid.warning] : []
  out.push({ id: 'site', title: 'Site: emissions, energy and cost', about: 'Scope 1 and 2 (location and market), energy by carrier, cost per unit, coverage', formats: ['json', 'csv'], ready: !!site && !gridNeeds.length, needs: site ? gridNeeds : ['the site\'s utility bills (drop them, or an energy assessment, on Records and post them)'], ...(site?.grid.counted && site.grid.warning ? { warnings: [site.grid.warning] } : {}) })
  const plan = safe(() => planAnswer(ws))
  out.push({ id: 'plan', title: 'Plan: changes, cost and savings', about: 'Every option with its status, payback, carbon and the budget choice', formats: ['json', 'csv'], ready: !!plan && plan.options.length > 0, needs: plan && plan.options.length ? [] : ['a change to plan (add one under Plan, Projects, or drop an energy assessment on Records for its recommendations)'] })
  const fc = safe(() => forecastAnswer(ws))
  out.push({ id: 'forecast', title: 'Forecast: the coming years', about: 'Cost and carbon by year, with and without the chosen plan', formats: ['json', 'csv'], ready: !!fc, needs: fc ? [] : ['the site\'s utility bills in the books'] })
  return out
}
function safe<T>(f: () => T): T | null { try { return f() } catch (e) { if (e instanceof WorkspaceError) return null; throw e } }

/** Rows for a CSV of the site, plan or forecast report. */
export function tableCsv(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return ''
  const head = Object.keys(rows[0])
  const q = (s: unknown) => { const t = typeof s === 'object' && s !== null ? JSON.stringify(s) : String(s ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
  return [head.join(','), ...rows.map((r) => head.map((h) => q(r[h])).join(','))].join('\n') + '\n'
}
export type { Product }
