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
import { isPiece } from '@/lib/model/engine'
import { convertQuantity, normalizeUnit, unitFamily } from '@/lib/units'
import { WorkspaceError } from './files'
import { forecastAnswer } from './forecast'
import { planAnswer } from './plan'
import { latestModel, productAnswer, productById, savedOrWhy, today } from './products'
import { productCheck, withheld } from '@/lib/checks/verdict'
import { siteAnswer } from './site'
import { unitWords } from '@/lib/intake/rules'
import { EGRID_2023 } from '@/lib/carbon/factors'
import { stepName } from '@/lib/ui/format'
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
    if (i.made && i.madeQuantity == null) out.push({ label: i.label, under: at, why: i.notCounted.join('; ') || 'not in its own unit' })
    else if (i.made) out.push(...carbonLeftOut(i.made, [...under, i.label]))
    else if (i.kg == null) out.push({ label: i.label, under: at, why: i.notCounted.join('; ') || 'no carbon factor' })
  }
  for (const i of res.unallocated) if (i.kg == null) out.push({ label: i.label, under: at, why: i.notCounted.join('; ') || 'not allocated to an operation' })
  return out
}
const listed = (xs: Array<{ label: string; under: string | null }>) => `${xs.slice(0, 3).map((x) => (x.under ? `${x.label} in ${x.under}` : x.label)).join(', ')}${xs.length > 3 ? `, and ${xs.length - 3} more` : ''}`
/** A share as the person states it: a number from 0 to 100. */
const isShare = (v: unknown) => typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()) && Number(v) <= 100
export interface PactNeed { field: string; why: string }

/**
 * FB-3 (decided 2026-12-02): the share of a footprint its uncounted inputs leave out, worked out from the product itself
 * (the person adds only why). Their own emissions are not known, so it is an estimate, said as one: their share of the
 * product's parts by mass when every part's mass is known, else their share of its cost when each of them has a cost.
 * Null, with what is missing, when neither can be worked out.
 */
export function uncountedShare(res: ProductResult): { percent: string; said: string } | { percent: null; why: string } {
  type Leaf = { label: string; component: boolean; counted: boolean; kg: Decimal | null; cost: Decimal | null; noQuantity: boolean }
  const leaves: Leaf[] = []
  const walk = (r: ProductResult, scale: Decimal) => {
    for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) {
      const inTotal = !r.unallocated.includes(i)
      if (i.made && i.madeQuantity != null && inTotal) { walk(i.made, scale.times(i.madeQuantity)); continue }
      leaves.push({
        label: i.label, component: i.kind === 'component', counted: inTotal && i.kg != null,
        kg: i.massKg != null ? D(i.massKg).times(scale) : null, cost: inTotal && i.cost != null ? D(i.cost).times(scale) : null,
        noQuantity: i.quantity == null,
      })
    }
  }
  walk(res, D(1))
  const left = leaves.filter((l) => !l.counted)
  const pct = (a: Decimal, b: Decimal) => a.div(b).times(100).toDecimalPlaces(2)
  const parts = leaves.filter((l) => l.component)
  // By mass: every part weighs something known, and nothing uncounted is a driver (energy, time) with no mass.
  if (parts.length && parts.every((l) => l.kg != null) && left.every((l) => l.component)) {
    const total = parts.reduce((a, l) => a.plus(l.kg!), D(0)), out = left.reduce((a, l) => a.plus(l.kg!), D(0))
    if (total.gt(0)) return { percent: pct(out, total).toFixed(), said: `share left out: ${pct(out, total).toFixed()}%, estimated by mass (the uncounted inputs weigh ${out.toSignificantDigits(4).toFixed()} kg of the ${total.toSignificantDigits(4).toFixed()} kg of parts; their own emissions are not known)` }
  }
  // By cost: each uncounted input has a cost.
  const total = leaves.reduce((a, l) => a.plus(l.cost ?? 0), D(0))
  if (left.every((l) => l.cost != null) && total.gt(0)) {
    const out = left.reduce((a, l) => a.plus(l.cost!), D(0))
    return { percent: pct(out, total).toFixed(), said: `share left out: ${pct(out, total).toFixed()}%, estimated by cost (the uncounted inputs cost ${out.toDecimalPlaces(4).toFixed()} of ${total.toDecimalPlaces(4).toFixed()}; their own emissions are not known)` }
  }
  const names = (ls: Leaf[]) => `${ls.slice(0, 3).map((l) => l.label).join(', ')}${ls.length > 3 ? ', ...' : ''}`
  const noQty = left.filter((l) => l.noQuantity)
  if (noQty.length) return { percent: null, why: `the share left out cannot be worked out: ${names(noQty)} ha${noQty.length > 1 ? 've' : 's'} no quantity recorded, so neither ${noQty.length > 1 ? 'their' : 'its'} weight nor ${noQty.length > 1 ? 'their' : 'its'} cost is known; record how much goes in` }
  const unknown = left.filter((l) => l.kg == null && l.cost == null)
  return { percent: null, why: `the share left out cannot be worked out: ${unknown.length ? `${names(unknown)} ha${unknown.length > 1 ? 've' : 's'} neither a weight nor a price` : 'the parts\' masses and the inputs\' costs are not all known'}; give ${unknown.length > 1 ? 'them' : 'it'} a weight (or a density) or a price` }
}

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

/**
 * The product's declared unit in PACT's words (MOD-2): a volume as litres (cubic metres as such), a mass as kilograms, a
 * piece as a piece, with how many of them one of the product is (a recipe per mL is 0.001 liter). Null: PACT has no word.
 */
export function pactUnit(unit: string): { unit: 'liter' | 'kilogram' | 'cubic meter' | 'piece'; amount: string } | null {
  if (isPiece(unit)) return { unit: 'piece', amount: '1' }
  const fam = unitFamily(unit)
  if (fam === 'volume') {
    if (normalizeUnit(unit) === 'm3') return { unit: 'cubic meter', amount: '1' }
    const c = convertQuantity(1, unit, 'L')
    return c ? { unit: 'liter', amount: D(String(c.factor)).toFixed() } : null
  }
  if (fam === 'mass') {
    const c = convertQuantity(1, unit, 'kg')
    return c ? { unit: 'kilogram', amount: D(String(c.factor)).toFixed() } : null
  }
  return null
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
  // MOD-2: per the product's own declared unit; its mass by its own record (a density, a weight), else its parts' mass.
  const declared = pactUnit(res.unit)
  // MOD-7: a product whose mass check fails has no number to export; nor one with no carbon counted (G3-3).
  const gate = productCheck(ws, p, res)
  const held = withheld(gate, 'carbon')
  if (held) needs.push({ field: 'plausibility', why: held.said })
  if (!declared) needs.push({ field: 'declaredUnitOfMeasurement', why: `${p.name} is made per ${res.unit}, which PACT has no word for (it takes liters, kilograms, cubic meters or pieces)` })
  // The parts' mass (net: the mass check's, packaging left out) stands in only when every part's mass is known; a
  // partial sum would understate it.
  const partsKg = gate.mass.partsComplete && gate.mass.partsKg && D(gate.mass.partsKg).gt(0) ? gate.mass.partsKg : null
  const mass = res.ownMassKg ?? partsKg
  const own = unitFamily(res.unit) === 'volume' ? 'density' : 'weight'
  if (!mass) {
    const noMass = gate.mass.status === 'not checked' ? gate.mass.rows.filter((r) => r.kg == null).map((r) => r.label) : []
    needs.push({ field: 'productMassPerDeclaredUnit', why: `needs product mass: no record states what one ${res.unit === 'piece' ? p.name : `${res.unit} of ${p.name}`} weighs${p.unitsPerYear ? ' (ITAC does not say what a unit is)' : ''}${noMass.length ? `, and its parts' mass is not complete (${noMass.slice(0, 3).join(', ')}${noMass.length > 3 ? ', ...' : ''} ha${noMass.length > 1 ? 've' : 's'} no mass)` : ''}; state its ${own} on the Library` })
  } else if (!res.ownMassKg) assumptions.push(`mass per ${res.unit}: what its parts weigh (${D(mass).toFixed()} kg, packaging left out); no record states the product's own ${own}`)
  else if (unitFamily(res.unit) !== 'mass') assumptions.push(`mass per ${res.unit}: ${res.ownMassFrom}`)
  if (D(res.kg).lt(0)) needs.push({ field: 'fossilGhgEmissions', why: 'the footprint is below zero: removals are not modelled, so it cannot be exported as fossil emissions' })
  if (stated.fossilCarbonContent == null || !/^[+]?\d+(\.\d+)?$/.test(stated.fossilCarbonContent)) needs.push({ field: 'fossilCarbonContent', why: `the fossil carbon in one ${res.unit} (kg C): the engine does not know the materials' carbon, so you state it` })
  const ipcc = stated.ipccCharacterizationFactors?.length ? stated.ipccCharacterizationFactors : reportsOf(res)
  if (!ipcc) needs.push({ field: 'ipccCharacterizationFactors', why: 'not every factor\'s source names its IPCC report: state which (AR6 is the current one)' })
  else if (!stated.ipccCharacterizationFactors?.length) assumptions.push(`IPCC report ${ipcc.join(', ')}: named by every factor's source`)
  if (!stated.crossSectoralStandards?.length) needs.push({ field: 'crossSectoralStandards', why: 'the standards you followed (ISO14067, GHGP-Product, PACT-3.0, ...): only you can say' })
  // FB-3: with inputs left out, the share is worked out from the product (by mass, else by cost) and the person states
  // only why. PACT v3.0.3 puts no upper bound on the share; a footprint that counts nothing at all is refused.
  const left = carbonLeftOut(res)
  let exempted: string | undefined
  const exemptedWhy = stated.exemptedWhy?.trim()
  if (left.length) {
    const share = uncountedShare(res)
    if (D(res.kg).isZero()) needs.push({ field: 'exemptedEmissionsPercent', why: `nothing in ${p.name} is counted (${listed(left)} ${left.length === 1 ? 'has' : 'have'} no carbon): a footprint that leaves everything out cannot be exported; give ${left.length === 1 ? 'it a factor' : 'them factors'}` })
    else if (share.percent == null) needs.push({ field: 'exemptedEmissionsPercent', why: share.why })
    else { exempted = share.percent; assumptions.push(share.said) }
    if (!exemptedWhy) needs.push({ field: 'exemptedWhy', why: `say why ${left.length === 1 ? 'it is' : 'they are'} left out (no supplier figure yet, below your cut-off, ...): it is written into the footprint's comment` })
    else assumptions.push(`left out, as ${ws.company.name} states: ${exemptedWhy}`)
    assumptions.push(`not in the footprint: ${left.map((i) => `${i.label}${i.under ? ` (in ${i.under})` : ''}: ${i.why}`).join('; ')}`)
  } else { exempted = '0'; assumptions.push('nothing in the recipe is left uncounted, so 0% exempted') }
  // TR-5: the product id is the company's own code (D-B: stated for this export when the records give none, not saved).
  const code = model.items[p.itemId]?.code ?? (stated.productCode?.trim() || null)
  if (!code) needs.push({ field: 'productCode', why: `the records give no code for ${p.name}: state the code your customer knows it by (used for this export only, not saved)` })
  else if (!model.items[p.itemId]?.code) assumptions.push(`product code ${code}: stated by ${ws.company.name} on export (the records give none)`)
  const said = (['fossilCarbonContent', 'ipccCharacterizationFactors', 'crossSectoralStandards', 'exemptedWhy', 'productCode'] as const).filter((k) => stated[k] != null && stated[k] !== '')
  if (said.length) assumptions.push(`stated by ${ws.company.name} on export: ${said.join(', ')}`)
  assumptions.push('the factors give one cradle-to-gate figure per input, not split into fossil and biogenic: all of it is reported as fossil, and biogenic uptake is not modelled (including = excluding)')
  if (p.draft.length) assumptions.push(`the saved version ${version} is exported; the open draft is not`)
  const ops = res.operations.map((o) => `${stepName(o)}: ${o.inputs.map((i) => `${i.quantity ?? '?'} ${i.unit} ${i.label}`).join(', ')}`).join('\n')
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
      declaredUnitOfMeasurement: declared!.unit,
      declaredUnitAmount: declared!.amount,
      productMassPerDeclaredUnit: D(mass!).toFixed(),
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
  const p = productById(ws, productId), res = productAnswer(p, asOf).saved
  // A product made at the site with no unit in the records: its share of the site's bills is carried whole, so there is
  // no "per one" to report. Said first, with where the year's whole share is shown.
  if (p.siteShare?.why) return `No per-unit report: ${p.siteShare.why}. Its whole share for ${p.siteShare.year}, ${new Decimal(p.siteShare.kg).div(1000).toFixed(3).replace(/^\d+/, (n) => Number(n).toLocaleString('en-US'))} t CO2e, is on Home and in the retailer and CDP pack`
  // CHK-1: a product whose verdict holds a figure back (the mass check fails; nothing counted, G3-3) has no number to
  // report: the report states both.
  const gate = productCheck(ws, p, res)
  if (!gate.showNumber) return gate.said
  const left = carbonLeftOut(res)
  if (!left.length || (isShare(stated.leftOut) && stated.why?.trim())) return null
  return `${left.length} input${left.length === 1 ? ' is' : 's are'} not counted (${listed(left)}): state the share of the footprint they leave out and why, or give them factors`
}

/** The kinds of input a recipe can hold, in the order a boundary names them (TR-4). */
const HOLDS = [
  { id: 'site', words: "the site's energy bills, shared by units made", of: [] as string[] },
  { id: 'materials', words: 'materials and parts', of: ['material', 'part', 'made'] },
  { id: 'consumables', words: 'consumables', of: ['consumable'] },
  { id: 'packaging', words: 'packaging', of: ['packaging'] },
  { id: 'energy', words: 'energy', of: ['energy'] },
  { id: 'transport', words: 'transport', of: [] as string[] },
  { id: 'labour', words: 'labour', of: ['labour'] },
  { id: 'charges', words: 'other charges', of: ['charge'] },
] as const

/**
 * TR-4: what the saved recipe holds, kind by kind, made parts' recipes included: the names in each kind whose carbon is
 * counted and those whose carbon is not (yet). The report's boundary says only this, so a product built from records with
 * no energy at its operations never claims energy.
 */
export function recipeHolds(model: ReturnType<typeof latestModel>, res: ProductResult) {
  const kinds = new Map<string, { counted: Set<string>; uncounted: Set<string>; electricity: Set<string> }>()
  const walk = (r: ProductResult) => {
    for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) {
      if (i.made) walk(i.made)
      const item = model.items[i.itemId]
      const category = item?.category ?? (i.kind === 'driver' ? 'charge' : 'part')
      // Stage 4: a product made at the site carries its share of the site's bills as one input (scope 1 and 2 by units made).
      const kind = i.itemId === SITE_SHARE_ITEM ? 'site' : unitFamily(i.unit) === 'transport' ? 'transport' : HOLDS.find((h) => (h.of as readonly string[]).includes(category))?.id ?? 'materials'
      const k = kinds.get(kind) ?? { counted: new Set<string>(), uncounted: new Set<string>(), electricity: new Set<string>() }
      const name = item?.name ?? i.label
      // Counted inputs by their item (one name for the electricity of every operation); uncounted ones by their own label,
      // as the interpretation lists them (the bracket's tab is steel, like its counted sheet).
      if (i.kg != null && !r.unallocated.includes(i)) k.counted.add(name)
      else k.uncounted.add(i.label)
      if (kind === 'energy' && i.factor && (normalizeUnit(i.unit) === 'kWh' || /electric/i.test(name))) k.electricity.add(i.factor.source.label)
      kinds.set(kind, k)
    }
  }
  walk(res)
  return HOLDS.map((h) => {
    const k = kinds.get(h.id)
    const counted = [...(k?.counted ?? [])]
    return { id: h.id, words: h.words, counted, uncounted: [...(k?.uncounted ?? [])], electricity: [...(k?.electricity ?? [])] }
  })
}
const SITE_SHARE_ITEM = 'site-energy'
const some = (names: string[]) => `${names.slice(0, 3).join('; ')}${names.length > 3 ? `; and ${names.length - 3} more` : ''}`
const RULE_WORDS: Record<string, [string, string]> = {
  supplier: ["supplier's own figure (primary)", "suppliers' own figures (primary)"],
  industry: ['industry average (secondary)', 'industry averages (secondary)'],
  global: ['global average (secondary)', 'global averages (secondary)'],
  proxy: ['stand-in for a similar input (secondary)', 'stand-ins for similar inputs (secondary)'],
}
const RULE_ORDER = ['supplier', 'industry', 'global', 'proxy']

export function productReport(ws: Workspace, productId: string, asOf = today(), stated: ReportStated = {}) {
  const p = productById(ws, productId)
  const res = productAnswer(p, asOf).saved
  const left = carbonLeftOut(res)
  const model = latestModel(p)
  const v = p.versions[p.versions.length - 1]
  const inputs = res.operations.flatMap((o) => o.inputs.map((i) => ({ ...i, operation: stepName(o) }))).concat(res.unallocated.map((i) => ({ ...i, operation: 'not allocated to an operation' })))
  // Every factor the figure uses, made parts' included (a rover's carbon is all in its assemblies' recipes).
  const deep = (r: ProductResult): ProductResult['operations'][number]['inputs'] => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated].flatMap((i) => (i.made ? [i, ...deep(i.made)] : [i]))
  const factorRows = deep(res).filter((i) => i.factor).map((i) => ({ item: model.items[i.itemId]?.name ?? i.itemId, value: i.factor!.value, perUnit: i.factor!.perUnit, rule: i.factor!.rule, source: i.factor!.source.label, year: i.factor!.source.year ?? null }))
  const uniq = <T,>(xs: T[]) => [...new Map(xs.map((x) => [JSON.stringify(x), x])).values()]
  const byOp = [...res.operations].sort((a, b) => D(b.kg).comparedTo(a.kg))
  const total = D(res.kg)
  // TR-4: the boundary, the method and the cut-off say only what the saved recipe holds.
  const holds = recipeHolds(model, res)
  const byNature = ['labour', 'charges']
  const names = (h: (typeof holds)[number]) => [...h.counted, ...h.uncounted]
  const withCarbon = holds.filter((h) => !byNature.includes(h.id) && h.counted.length)
  const uncountedKinds = holds.filter((h) => !byNature.includes(h.id) && h.uncounted.length)
  const costOnly = holds.filter((h) => byNature.includes(h.id) && names(h).length)
  const siteShare = deep(res).find((i) => i.itemId === SITE_SHARE_ITEM) ?? null
  const region = ws.site.region ?? ws.facility?.region ?? null
  const gridName = region ? (EGRID_2023.find((r) => r.region === region)?.name ?? region) : null
  // The site's bills are its energy: with a share of them, energy is in the figure.
  const absent = holds.filter((h) => !names(h).length && ['energy', 'consumables', 'packaging'].includes(h.id) && !(h.id === 'energy' && siteShare))
  const energyAbsent = absent.some((h) => h.id === 'energy')
  const boundary = [
    `Cradle to gate, and partial: from making the inputs to one ${isPiece(res.unit) ? '' : `${res.unit} of `}${p.name} leaving the plant, counting only what the saved recipe holds.`,
    withCarbon.length ? `In the recipe, with their carbon: ${withCarbon.map((h) => `${h.words} (${some(h.counted)})`).join(', ')}.` : 'Nothing in the recipe carries carbon yet.',
    uncountedKinds.length ? `In the recipe, with no carbon counted yet (see the cut-off): ${uncountedKinds.map((h) => `${h.words} (${some(h.uncounted)})`).join(', ')}.` : null,
    costOnly.length ? `In the recipe for their cost only, as they carry no carbon of their own: ${costOnly.map((h) => `${h.words} (${some(names(h))})`).join(', ')}.` : null,
    absent.length ? `Not in the recipe, so not in this figure: ${absent.map((h) => h.words).join(', ')}${energyAbsent ? " (no operation records the electricity or fuel it uses, so the plant's energy bills are not in this figure)" : ''}.` : null,
    `Not modelled by LCAPIX yet: ${names(holds.find((h) => h.id === 'transport')!).length ? '' : 'transport of the inputs to the plant, and '}waste from the operations.`,
    'Use, end of life and transport to the customer are outside.',
  ].filter(Boolean).join(' ')
  const facts = uniq(factorRows)
  const rules = Object.entries(facts.reduce<Record<string, number>>((a, f) => ({ ...a, [f.rule]: (a[f.rule] ?? 0) + 1 }), {})).sort(([a], [b]) => RULE_ORDER.indexOf(a) - RULE_ORDER.indexOf(b))
  const years = facts.map((f) => f.year).filter((y): y is number => y != null).sort((a, b) => a - b)
  const noYear = facts.length - years.length
  const electricity = holds.find((h) => h.id === 'energy')?.electricity ?? []
  return {
    title: `${p.name}: carbon and cost`,
    product: { id: p.id, name: p.name, version: v.version, savedAt: v.savedAt, note: v.note, asOf },
    review: 'Not critically reviewed (ISO 14044 section 6). Laid out in the order of ISO 14044 section 5; built by LCAPIX from the saved version.',
    goalAndScope: {
      standard: 'Follows ISO 14067 for a partial carbon footprint (cradle to gate). Not critically reviewed or verified by a third party.',
      goal: `The cradle-to-gate carbon (kg CO2e) and cost of one ${isPiece(res.unit) ? '' : `${res.unit} of `}${p.name}, to compare versions and choices.`,
      declaredUnit: `1 ${unitWords(res.unit) ?? res.unit}`,
      boundary,
      method: [
        `Each input's quantity per ${res.unit} times its emission factor (kg CO2e per unit of the input), added up over the operations; a part made in-house counts by its own recipe.`,
        facts.length ? `Of the ${facts.length} factor${facts.length === 1 ? '' : 's'}: ${rules.map(([r, n]) => `${n} ${RULE_WORDS[r]?.[n === 1 ? 0 : 1] ?? r}`).join(', ')}; each is listed with its source and year under impact assessment.` : siteShare ? "The recipe's own inputs carry no factors of their own." : 'No input has a factor yet.',
        siteShare ? `The share of the site's bills is the site's scope 1 and location-based scope 2 for the year, each bill line at its own factor (listed on the retailer and CDP pack), split by units made: ${siteShare.traceExact ?? siteShare.trace ?? siteShare.label}.` : null,
      ].filter(Boolean).join(' '),
      cutOff: left.length
        ? `${left.length} input${left.length === 1 ? ' is' : 's are'} not counted (listed under interpretation)${isShare(stated.leftOut) && stated.why?.trim() ? `; ${ws.company.name} states they leave out ${stated.leftOut!.trim()}% of the footprint, ${stated.why.trim()}` : ''}`
        : 'No cut-off rule is used: every input in the saved recipe is counted.',
      allocation: `Per ${res.unit}: each operation's inputs over the recipe's base quantity${siteShare ? "; the site's bills over the units made at the site, by the shares run's key (units made)" : ''}`,
      impactCategory: 'Climate change, GWP100 (kg CO2e), as each factor\'s source states it',
      electricity: [
        electricity.length ? `At ${electricity.join('; ')}.` : null,
        siteShare ? `In the share of the site's bills: the site's electricity at the grid's average${gridName ? ` for ${gridName}` : ''} (location-based).` : null,
      ].filter(Boolean).join(' ') || 'No electricity in the recipe.',
      dataPeriod: `The recipe as saved on ${v.savedAt.slice(0, 10)} (version ${v.version}), figures as of ${asOf}; ${years.length ? `factors from ${years[0] === years[years.length - 1] ? years[0] : `${years[0]} to ${years[years.length - 1]}`}${noYear ? `, ${noYear} with no year given` : ''}` : facts.length ? 'no factor gives its year' : siteShare ? 'no recipe factors' : 'no factors'}${siteShare && ws.site.year != null ? `; the site's bills for ${ws.site.year}` : ''}.`,
    },
    inventory: inputs.map((i) => ({ operation: i.operation, input: i.label, quantity: i.quantity, unit: i.unit, cost: i.cost == null ? null : D(i.cost).toFixed(4), kg: i.kg == null ? null : D(i.kg).toFixed(4), priceSource: i.price?.source.label ?? null, factorSource: i.factor?.source.label ?? null, why: i.notCounted.join('; ') || null })),
    factors: uniq(factorRows),
    impact: { kg: res.kg, cost: res.cost, unit: res.unit, massKg: res.ownMassKg ?? res.massKg, kgByRule: res.kgByRule, costByCategory: res.costByCategory },
    interpretation: {
      contributions: byOp.map((o) => ({ operation: stepName(o), kg: D(o.kg).toFixed(4), share: total.gt(0) ? D(o.kg).div(total).times(100).toFixed(1) : null })),
      notCounted: left.map((i) => ({ input: i.under ? `${i.label} (in ${i.under})` : i.label, why: i.why })),
      dataQuality: `${[...(D(res.kgFromSiteRecords ?? 0).gt(0) ? [`the site's own records (its energy bills) ${D(res.kgFromSiteRecords!).toFixed(3)} kg`] : []), ...Object.entries(res.kgByRule).filter(([, kg]) => D(kg).gt(0)).map(([rule, kg]) => `${rule} factors ${D(kg).toFixed(3)} kg`)].join('; ') || 'no carbon counted'}`,
      limitations: ['One figure per input from each factor\'s source: fossil and biogenic are not split.', 'Prices and factors carry their sources and years; the oldest set the data\'s age.'],
    },
  }
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Goal and scope as the report's rows, in the order ISO 14067 asks a partial footprint to state them (TR-4). */
export function scopeRows(gs: ReturnType<typeof productReport>['goalAndScope']): string[][] {
  return [['Standard', gs.standard], ['Goal', gs.goal], ['Declared unit', gs.declaredUnit], ['System boundary', gs.boundary], ['Method', gs.method], ['Cut-off', gs.cutOff], ['Allocation', gs.allocation], ['Impact category', gs.impactCategory], ['Electricity', gs.electricity], ['Data period', gs.dataPeriod]]
}

export function productReportHtml(r: ReturnType<typeof productReport>): string {
  const table = (head: string[], rows: unknown[][]) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  const gs = r.goalAndScope
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
body{font-family:Arial,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#1d2a22}h1{font-size:22px}h2{font-size:16px;border-bottom:1px solid #cfd8d2;padding-bottom:4px;margin-top:28px}
table{border-collapse:collapse;width:100%;font-size:12px}th,td{border-bottom:1px solid #e3e8e5;padding:4px 6px;text-align:left;vertical-align:top}.big{font-size:28px;font-weight:bold}.muted{color:#5b6b61;font-size:12px}
</style></head><body>
<h1>${esc(r.title)}</h1><p class="muted">Version ${esc(r.product.version)}, saved ${esc(r.product.savedAt.slice(0, 10))}; figures as of ${esc(r.product.asOf)}. ${esc(r.review)}</p>
<p><span class="big">${esc(D(r.impact.kg).toFixed(3))} kg CO2e</span> and <span class="big">$${esc(D(r.impact.cost).toFixed(4))}</span> per ${esc(r.impact.unit)}; ${D(r.impact.massKg).gt(0) ? `mass ${esc(D(r.impact.massKg).toFixed(3))} kg` : 'mass not known'}</p>
<h2>1. Goal and scope</h2>${table(['', ''], scopeRows(gs))}
<h2>2. Inventory</h2>${table(['Operation', 'Input', 'Quantity', 'Unit', 'Cost $', 'kg CO2e', 'Price source', 'Factor source'], r.inventory.map((i) => [i.operation, i.input, i.quantity ?? 'not known', i.unit, i.cost ?? '', i.kg ?? '', i.priceSource ?? '', i.factorSource ?? '']))}
<h2>3. Impact assessment</h2>${table(['Factor for', 'Value', 'Per', 'Rule', 'Source', 'Year'], r.factors.map((f) => [f.item, f.value, f.perUnit, f.rule, f.source, f.year ?? '']))}
<h2>4. Interpretation</h2>${table(['Operation', 'kg CO2e', 'Share %'], r.interpretation.contributions.map((c) => [c.operation, c.kg, c.share ?? '']))}
<p>Not counted: ${r.interpretation.notCounted.length ? r.interpretation.notCounted.map((n) => `${esc(n.input)} (${esc(n.why)})`).join('; ') : 'none; every input in the recipe is counted'}.</p>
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
export interface CatalogueEntry { id: string; title: string; about: string; formats: string[]; ready: boolean; needs: string[]; productId?: string; warnings?: string[]; stateable?: boolean; verdict?: 'passes' | 'warns' | 'fails' }

export function reportCatalogue(ws: Workspace): CatalogueEntry[] {
  const out: CatalogueEntry[] = []
  for (const p of ws.products) {
    // A product that cannot be computed is listed with why, not ready; the catalogue goes on.
    const why = savedOrWhy(p).why
    if (why) {
      out.push({ id: `product:${p.id}`, productId: p.id, title: `${p.name}: carbon and cost`, about: 'Goal and scope, inventory, impact and interpretation (ISO 14044 section 5 order)', formats: ['html', 'pdf', 'pptx', 'csv', 'json'], ready: false, needs: [`it cannot be computed: ${why}`] })
      continue
    }
    // CHK-1: the product's verdict. One that fails is not ready and nothing can be stated past it; TR-1: one with inputs
    // left out is not ready until the person states the share and why when downloading. Its warnings show beside it.
    const verdict = productCheck(ws, p)
    const leftNeed = reportNeeds(ws, p.id)
    const warns = verdict.findings.filter((f) => f.verdict === 'warns').map((f) => f.short)
    out.push({ id: `product:${p.id}`, productId: p.id, title: `${p.name}: carbon and cost`, about: 'Goal and scope, inventory, impact and interpretation (ISO 14044 section 5 order)', formats: ['html', 'pdf', 'pptx', 'csv', 'json'], ready: !leftNeed, needs: leftNeed ? [leftNeed] : [], stateable: !!leftNeed && verdict.showNumber, verdict: verdict.verdict, ...(warns.length ? { warnings: warns } : {}) })
    // What only the person can state at export (fossil carbon, the standards, the IPCC report) is asked there; what the
    // records lack (mass) blocks; inputs left out and a missing code make it not ready, stated at export (TR-1, TR-5).
    const pact = safe(() => pactFootprint(ws, p.id, { fossilCarbonContent: '0', crossSectoralStandards: ['ISO14067'], ipccCharacterizationFactors: ['AR6'] }))
    const STATED_AT_EXPORT = ['exemptedWhy', 'productCode']
    const needs = pact ? pact.needs.filter((n) => !['fossilCarbonContent', 'crossSectoralStandards', 'ipccCharacterizationFactors', 'exemptedWhy'].includes(n.field)) : []
    const blocking = pact ? needs.filter((n) => !STATED_AT_EXPORT.includes(n.field)).map((n) => n.why) : ['the product cannot be evaluated']
    out.push({ id: `pact:${p.id}`, productId: p.id, title: `${p.name}: PACT v${PACT_SPEC.version} footprint`, about: 'The product footprint a customer\'s system reads (PACT data exchange); asks what only you can state', formats: ['json'], ready: needs.length === 0 && !!pact, needs: pact ? needs.map((n) => n.why) : blocking, stateable: !!pact && blocking.length === 0 && needs.length > 0 })
  }
  const site = safe(() => siteAnswer(ws))
  // CHK-1: the site's verdict, as Site and Readiness give it. A failing finding makes it not ready (no grid region while
  // its electricity is not counted; the same bill twice); a warning (the US average, days no bill covers, periods that
  // overlap) leaves it ready, with the warning.
  const sv = site ? site.check : null
  const fails = sv ? sv.findings.filter((f) => f.verdict === 'fails' && !(f.check === 'region' && site!.emissions.status.scope2Location.counted !== false)) : []
  const siteWarns = sv ? sv.findings.filter((f) => f.verdict === 'warns').map((f) => f.said) : []
  out.push({ id: 'site', title: 'Site: emissions, energy and cost', about: 'Scope 1 and 2 (location and market), energy by carrier, cost per unit, coverage', formats: ['json', 'csv'], ready: !!site && !fails.length, needs: site ? fails.map((f) => f.said) : ['the site\'s utility bills (drop them, or an energy assessment, on Records and post them)'], ...(sv ? { verdict: fails.length ? 'fails' : sv.verdict === 'fails' ? 'warns' : sv.verdict } : {}), ...(siteWarns.length ? { warnings: siteWarns } : {}) })
  const plan = safe(() => planAnswer(ws))
  out.push({ id: 'plan', title: 'Plan: changes, cost and savings', about: 'Every option with its status, payback, carbon and the budget choice', formats: ['json', 'csv'], ready: !!plan && plan.options.length > 0, needs: plan && plan.options.length ? [] : ['a change to plan (add one under Plan, Projects, or drop an energy assessment on Records for its recommendations)'] })
  const fc = safe(() => forecastAnswer(ws))
  // R3: a forecast from production with no units in any year (no bills, nothing planned) has nothing to report yet.
  const fcReady = !!fc && (fc.mode !== 'production' || fc.production.anyUnits)
  out.push({ id: 'forecast', title: 'Forecast: the coming years', about: 'Cost and carbon by year, with and without the chosen plan', formats: ['json', 'csv'], ready: fcReady, needs: fcReady ? [] : fc ? ['the units each product is planned to make (on Forecast)'] : ['the site\'s utility bills in the books'] })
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
