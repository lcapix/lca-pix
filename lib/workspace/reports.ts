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
import Decimal from 'decimal.js'
import Ajv2020, { type ErrorObject, type ValidateFunction } from 'ajv/dist/2020'
import pactSchemas from './pact/schemas.json'
import type { FactorValue, Model, ProductResult } from '@/lib/model/types'
import { isPiece, isStepTimeBasis, isWasteItem, itemOf } from '@/lib/model/engine'
import { convertQuantity, normalizeUnit, unitFamily } from '@/lib/units'
import { WorkspaceError } from './files'
import { forecastAnswer } from './forecast'
import { planAnswer } from './plan'
import { latestModel, productAnswer, productById, savedOrWhy, shareKey, today } from './products'
import { productCheck, withheld } from '@/lib/checks/verdict'
import { siteAnswer } from './site'
import { unitWords } from '@/lib/intake/rules'
import { EGRID_2023 } from '@/lib/carbon/factors'
import { CARBON_METHOD, IMPACTS, IMPACT_METHOD } from '@/lib/model/impacts'
import { datasetsOf, type MethodView } from './method-view'
import { grouped, sourceWords, stepName } from '@/lib/ui/format'
import { carbonWhy, carrying, leaves, named } from './leaves'
import { INDICATORS, pcfPeriod, productQuality, QUALITY_SOURCE, sameFigure } from './quality'
import type { Product, SiteShare, Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x'

// ── The PACT schema, validated by ajv, and its x-rules ──────────────────────

export const PACT_SPEC = { version: '3.0.3', source: 'wbcsd/data-exchange-protocol, spec/v3/openapi.yaml at cf4ebedb18d42f3453bcc868e01159321297c09a' }
/** PACT Methodology Version 3 (WBCSD, April 2025): the rules a footprint's figures follow, beyond the schema. */
export const PACT_METHODOLOGY = 'PACT Methodology Version 3.0 (WBCSD, 2025), corpus/pact-methodology-v3'
/** Its name as a reader cites it (the corpus path left off). */
export const PACT_METHODOLOGY_NAME = PACT_METHODOLOGY.split(', corpus/')[0]

const FORMATS: Record<string, RegExp> = {
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  'date-time': /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
  uri: /^[a-z][a-z0-9+.-]*:\S+$/i,
  urn: /^urn:/i,
}
let footprintSchema: ValidateFunction | null = null
/**
 * R4: the ProductFootprint schema of PACT Technical Specifications 3.0.3, run by ajv (JSON Schema 2020-12) from the
 * published OpenAPI's own components.schemas (lib/workspace/pact/schemas.json, generated from openapi.yaml by
 * scripts/pact-schemas.mjs). OpenAPI's own words (example, x-rule, x-term) are not JSON Schema keywords and are not checked
 * here; the x-rules are pactRules below.
 */
function pactSchema(): ValidateFunction {
  if (!footprintSchema) {
    const ajv = new Ajv2020({ strict: false, allErrors: true, verbose: true })
    for (const [name, re] of Object.entries(FORMATS)) ajv.addFormat(name, re)
    ajv.addFormat('decimal', true)
    ajv.addSchema({ $id: 'pact', components: { schemas: pactSchemas.schemas } })
    footprintSchema = ajv.getSchema('pact#/components/schemas/ProductFootprint')!
  }
  return footprintSchema
}
const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v)
const said = (e: ErrorObject) => {
  const at = `ProductFootprint${e.instancePath.replace(/\//g, '.')}`
  const p = e.params as Record<string, any>
  switch (e.keyword) {
    case 'required': return `${at}: ${p.missingProperty} is required`
    case 'type': return `${at}: is ${typeOf(e.data)}, expected ${p.type}`
    case 'enum': return `${at}: ${JSON.stringify(e.data)} is not one of ${p.allowedValues.join(', ')}`
    case 'pattern': return `${at}: ${JSON.stringify(e.data)} does not match ${p.pattern}`
    case 'format': return `${at}: ${JSON.stringify(e.data)} is not a ${p.format}`
    case 'minLength': return `${at}: is shorter than ${p.limit}`
    case 'minItems': return `${at}: needs at least ${p.limit} item(s)`
    case 'uniqueItems': return `${at}: has duplicates`
    case 'oneOf': return `${at}: must match exactly one allowed form (matches ${p.passingSchemas == null ? 0 : Array.isArray(p.passingSchemas) ? p.passingSchemas.length : 1})`
    case 'anyOf': return `${at}: matches none of the allowed forms`
    case 'not': return `${at}: has a form that is not allowed`
    default: return `${at}: ${e.message}`
  }
}

/** Every way the document breaks the PACT v3.0.3 ProductFootprint schema (empty when it is valid). */
export function validatePact(doc: unknown): string[] {
  const v = pactSchema()
  if (v(doc)) return []
  return [...new Set((v.errors ?? []).map(said))]
}

const CF = (pactSchemas.schemas as any).CarbonFootprint.properties as Record<string, any>
const PF = (pactSchemas.schemas as any).ProductFootprint.properties as Record<string, any>
const has = (o: any, k: string) => o != null && o[k] !== undefined
const sumOf = (pcf: any, parts: string[]) => parts.reduce((a, k) => (has(pcf, k) && /^[+-]?\d+(\.\d+)?$/.test(String(pcf[k])) ? a.plus(pcf[k]) : a), D(0))
/** The terms of a PCF's own formula, from the schema's x-comment (e.g. "fossilGhgEmissions + ..."). */
const termsOf = (k: string) => String(CF[k]?.['x-comment'] ?? '').split('=').slice(1).join('=').split(/[\s+]+/).map((t) => t.trim()).filter((t) => /^[a-z][A-Za-z0-9]+$/.test(t))
export interface PactCheck { name: string; pass: boolean; said: string }

/**
 * R4: the rules the schema marks with x-rule (SHALL, SHALL-2027, CCS, the formulas in x-comment) and the PACT Methodology
 * V3 rules a footprint's figures follow, each named. secondaryUsed: whether the footprint used secondary data, when the
 * exporter knows it (a file read from a supplier does not say).
 */
export function pactRules(doc: any, ctx: { secondaryUsed?: boolean } = {}): PactCheck[] {
  const pcf = doc?.pcf ?? {}
  const out: PactCheck[] = []
  const rule = (name: string, pass: boolean, ok: string, bad: string) => out.push({ name, pass, said: pass ? ok : bad })
  // SHALL: required to report on (the schema's x-rule key). SHALL-2027: from 31 December 2027.
  const created = typeof doc?.created === 'string' ? doc.created.slice(0, 10) : ''
  for (const [where, props, obj] of [['ProductFootprint', PF, doc], ['pcf', CF, pcf]] as const) {
    for (const [k, s] of Object.entries(props)) {
      const r = String(s?.['x-rule'] ?? '')
      if (r === 'SHALL') rule(`SHALL ${k}`, has(obj, k), `${where}.${k} is reported`, `${where}.${k} is SHALL (required to report on) and is missing`)
      if (r === 'SHALL-2027' && created > '2027-12-31') rule(`SHALL-2027 ${k}`, has(obj, k), `${where}.${k} is reported`, `${where}.${k} is required from 31 December 2027 and is missing`)
    }
  }
  // The two PCFs are their parts' sums (x-comment); a part left out is unknown, never a guess.
  for (const k of ['pcfExcludingBiogenicUptake', 'pcfIncludingBiogenicUptake']) {
    if (!has(pcf, k)) continue
    const sum = sumOf(pcf, termsOf(k))
    rule(`sum ${k}`, sum.eq(pcf[k]), `${k} ${pcf[k]} is the sum of its stated parts`, `${k} is ${pcf[k]}, but its stated parts (${termsOf(k).filter((t) => has(pcf, t)).join(', ')}) add to ${sum.toFixed()}`)
  }
  // Packaging (3.3.1.1): false means no packaging figure; true means one should be given.
  if (pcf.packagingEmissionsIncluded === false) rule('packaging', !has(pcf, 'packagingGhgEmissions'), 'packaging not included, and no packaging figure given', 'packagingGhgEmissions MUST be undefined when packagingEmissionsIncluded is false')
  if (pcf.packagingEmissionsIncluded === true) rule('packaging', has(pcf, 'packagingGhgEmissions'), `packaging included: ${pcf.packagingGhgEmissions} kg CO2e of it`, 'packagingGhgEmissions SHOULD be given when packaging is included')
  // CCS (3.3.2.5): when none takes place, none of its figures are given.
  if (pcf.ccsTechnologicalCO2CaptureIncluded === false) {
    const set = ['ccsTechnologicalCO2Capture', 'technologicalCO2Removals', 'technologicalCO2CaptureOrigin'].filter((k) => has(pcf, k))
    rule('ccs', !set.length, 'no carbon capture and storage, and none of its figures given', `${set.join(', ')} shall be undefined when ccsTechnologicalCO2CaptureIncluded is false`)
  }
  // Secondary sources (3.2.3): present when secondary data was used, and undefined when none was.
  if (ctx.secondaryUsed != null) rule('secondary sources', ctx.secondaryUsed === has(pcf, 'secondaryEmissionFactorSources'), ctx.secondaryUsed ? 'secondary emission factors used, and their sources listed' : 'no secondary data, and no secondary sources listed', ctx.secondaryUsed ? 'secondary data was used, so secondaryEmissionFactorSources MUST list it' : 'no secondary data was used, so secondaryEmissionFactorSources MUST be undefined')
  // The IPCC report (3.2.2): the latest, AR6.
  if (Array.isArray(pcf.ipccCharacterizationFactors)) rule('ipcc', pcf.ipccCharacterizationFactors.includes('AR6'), 'IPCC AR6, the latest, is used', 'the Methodology asks for the latest IPCC factors (AR6); where that is not possible, every report used is listed')
  // Exemption (3.3.1.2): exclusions are justified, and in aggregate below 3% of the cradle-to-gate PCF.
  if (has(pcf, 'exemptedEmissionsPercent')) {
    const pct = D(String(pcf.exemptedEmissionsPercent))
    rule('exemption under 3%', pct.lt(3), `${pct.toFixed()}% exempted, under the Methodology's 3%`, `${pct.toFixed()}% exempted: the Methodology (3.3.1.2) keeps exclusions under 3% of the cradle-to-gate footprint`)
    if (pct.gt(0)) rule('exemption justified', typeof pcf.exemptedEmissionsDescription === 'string' && pcf.exemptedEmissionsDescription.trim().length > 0, 'what is exempted, and why, is described', 'an exemption is justified by a description of what is left out (exemptedEmissionsDescription)')
  }
  // Primary data share (4.2.2): a percentage.
  if (has(pcf, 'primaryDataShare')) rule('primary data share', D(String(pcf.primaryDataShare)).gte(0) && D(String(pcf.primaryDataShare)).lte(100), `primary data share ${pcf.primaryDataShare}%`, 'primaryDataShare is a percentage, 0 to 100')
  // Data quality ratings (4.2.3): three figures, each from 1 to 5.
  if (has(pcf, 'dqi')) {
    const all = ['technologicalDQR', 'geographicalDQR', 'temporalDQR'].map((k) => pcf.dqi[k])
    rule('data quality ratings', all.every((x) => typeof x === 'string' && /^\d+(\.\d+)?$/.test(x) && D(x).gte(1) && D(x).lte(5)), `data quality ratings ${all.join(', ')}, each from 1 to 5`, 'each data quality rating is a figure from 1 to 5')
  }
  // Periods: each ends after it starts.
  if (has(pcf, 'referencePeriodStart') && has(pcf, 'referencePeriodEnd')) rule('reference period', String(pcf.referencePeriodStart) < String(pcf.referencePeriodEnd), 'the reference period ends after it starts', 'referencePeriodEnd is not after referencePeriodStart')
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
    // R4: a step's time is the basis its place's drivers act on (an hour of the machine's kWh), not an input: it carries
    // nothing itself, so it is never left out.
    if (i.kind === 'time' || i.coProduct) continue
    if (i.made && i.madeQuantity == null) out.push({ label: i.label, under: at, why: carbonWhy(i) || 'not in its own unit' })
    else if (i.made) out.push(...carbonLeftOut(i.made, [...under, i.label]))
    else if (i.kg == null) out.push({ label: i.label, under: at, why: carbonWhy(i) || 'no carbon factor' })
  }
  for (const i of res.unallocated) if (i.kg == null) out.push({ label: i.label, under: at, why: carbonWhy(i) || 'not allocated to an operation' })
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
  // T6: what a by-product takes away is no part of this product, so each input counts at the share that stays (./leaves).
  const said = (i: ProductResult['unallocated'][number], scale: Decimal, inTotal: boolean): Leaf => ({
    label: i.label, component: i.kind === 'component' && unitFamily(i.unit) !== 'transport', counted: inTotal && i.kg != null,
    kg: i.massKg != null ? D(i.massKg).times(scale) : null, cost: inTotal && i.cost != null ? D(i.cost).times(scale) : null,
    noQuantity: i.quantity == null,
  })
  const loose = (r: ProductResult, scale: Decimal): Leaf[] => [
    ...r.unallocated.filter((i) => i.kind !== 'time').map((i) => said(i, scale, false)),
    ...r.operations.flatMap((o) => o.inputs).flatMap((i) => (i.made && i.madeQuantity != null ? loose(i.made, scale.times(i.madeQuantity)) : [])),
  ]
  const all = [...leaves(res).map(({ i, scale }) => said(i, scale, true)), ...loose(res, D(1))]
  const left = all.filter((l) => !l.counted)
  const pct = (a: Decimal, b: Decimal) => a.div(b).times(100).toDecimalPlaces(2)
  const parts = all.filter((l) => l.component)
  // By mass: every part weighs something known, and nothing uncounted is a driver (energy, time) with no mass.
  if (parts.length && parts.every((l) => l.kg != null) && left.every((l) => l.component)) {
    const total = parts.reduce((a, l) => a.plus(l.kg!), D(0)), out = left.reduce((a, l) => a.plus(l.kg!), D(0))
    if (total.gt(0)) return { percent: pct(out, total).toFixed(), said: `share left out: ${pct(out, total).toFixed()}%, estimated by mass (the uncounted inputs weigh ${out.toSignificantDigits(4).toFixed()} kg of the ${total.toSignificantDigits(4).toFixed()} kg of parts; their own emissions are not known)` }
  }
  // By cost: each uncounted input has a cost.
  const total = all.reduce((a, l) => a.plus(l.cost ?? 0), D(0))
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

type Line = ProductResult['operations'][number]['inputs'][number]
/** Every line of a result, made parts' own included, with the step it is at and the made parts each sits in. */
function everyLine(res: ProductResult, path: string[] = []): Array<{ i: Line; path: string[]; step: string | null }> {
  const at = [...res.operations.flatMap((o) => o.inputs.map((i) => ({ i, step: o.name as string | null }))), ...res.unallocated.map((i) => ({ i, step: null }))]
  return at.flatMap(({ i, step }) => [{ i, path, step }, ...(i.made ? everyLine(i.made, [...path, i.label]) : [])])
}

type From = { kind?: string; label?: string } | null | undefined
const SAYS_SIMULATED = /(^|[^a-z])simulated([^a-z]|$)/i
/**
 * The file a source was read from, when that file says it is simulated: in its name, or in its own first words, which its
 * reading keeps. A file no longer kept is told by its name alone. A person's answer is the person's, not a file's.
 */
function simulatedFile(x: From, files: Workspace['files']): string | null {
  const label = x?.kind === 'simulated' || x?.kind === 'answer' ? '' : x?.label ?? ''
  const at = (name: string) => { const n = label.indexOf(name); return n >= 0 && !/[\w-]/.test(label[n - 1] ?? '') && !/[\w-]/.test(label[n + name.length] ?? '') }
  const kept = files.filter((f) => at(f.name)).sort((a, b) => b.name.length - a.name.length)[0]
  const name = kept?.name ?? /^[^(),:;]*?\.(xlsx?|csv|tsv|ods|pdf|docx?|json|txt)(?=[ ,)]|$)/i.exec(label)?.[0]
  return name && (SAYS_SIMULATED.test(name) || kept?.result?.read?.values?.simulated === 'yes') ? name.split(' › ')[0] : null
}
/** The files behind the share of the site's bills that say they are simulated: the bills, the units made, the overhead placed there. */
function simulatedShare(res: ProductResult, ws: Workspace): string[] {
  const bills = new Set((ws.site.periodBills ?? []).map((b) => `d${b.documentId}`)), spend = ws.products.find((p) => p.itemId === res.itemId)?.siteShare?.spendCost
  const labels = [...ws.files.filter((f) => bills.has(f.id)).map((f) => f.name), ...(ws.site.made ?? []).map((m) => m.row ?? ''), ...(spend && D(spend).gt(0) ? ws.site.booksYear?.files ?? [] : [])]
  return [...new Set(labels.map((label) => simulatedFile({ label }, ws.files)).filter((x): x is string => x != null))]
}

/** Each thing in the figure that is simulated: by its own source (files: none), or read from a file that says it is. */
function simulatedThings(res: ProductResult, ws?: Workspace): Array<{ what: string; files: string[] }> {
  const out = new Map<string, { what: string; also: string[]; files: string[] }>()
  // A weight, a price and a factor belong to the part: one part on two lines under two names has one of each, said once with
  // both names. A quantity and a time belong to the line, so they go by what the line is called.
  const add = (what: string, x: From, part?: { id: string; name: string }) => {
    const file = simulatedFile(x, ws?.files ?? [])
    if (x?.kind !== 'simulated' && !file) return
    const key = part?.id ? `${what.slice(0, what.length - part.name.length)}|${part.id}|${x?.label ?? ''}` : what, had = out.get(key)
    if (!had) out.set(key, { what, also: [], files: file ? [file] : [] })
    else if (part && had.what !== what && !had.also.includes(part.name)) had.also.push(part.name)
  }
  for (const { i, path, step } of everyLine(res)) {
    const name = named(i.label, path)
    if (i.kind === 'time') { add(`the time at ${named(step ?? i.label, path)}`, i.quantitySource); continue }
    if (i.itemId === SITE_SHARE_ITEM) { const files = ws ? simulatedShare(res, ws) : [], what = "the share of the site's bills"; if (files.length) out.set(what, { what, also: [], files }); continue }
    add(`the weight of ${name}`, i.weight?.source, { id: i.itemId, name })
    add(`the quantity of ${name}`, i.quantitySource)
    add(`the price of ${name}`, i.price?.source, { id: i.itemId, name })
    add(`the factor of ${name}`, i.factor?.source, { id: i.itemId, name })
  }
  return [...out.values()].map(({ what, also, files }) => ({ what: also.length ? `${what} (also listed as ${also.join('; ')})` : what, files }))
}

/**
 * R4 (doc 14, D1): what in the figure is simulated, not a record: a weight, a quantity, a step's time, a price or a factor
 * whose source says it is simulated, or that was read from a file that says so. Every file that carries the figure says so
 * first.
 */
export const simulatedIn = (res: ProductResult, ws?: Workspace): string[] => simulatedThings(res, ws).map((x) => x.what)

/** The sentence that says so, or null. */
export const simulatedSaid = (res: ProductResult, ws: Workspace): string | null => {
  const things = simulatedThings(res, ws)
  if (!things.length) return null
  const own = things.filter((x) => !x.files.length).map((x) => x.what), read = new Map<string, string[]>()
  for (const x of things) if (x.files.length) { const from = `${x.files.length > 1 ? `${x.files.slice(0, -1).join(', ')} and ` : ''}${x.files[x.files.length - 1]}, which ${x.files.length > 1 ? 'say they are' : 'says it is'} simulated`; read.set(from, [...(read.get(from) ?? []), x.what]) }
  const said = [...(own.length ? [`${own.join(', ')} (each source says how it was made)`] : []), ...[...read].map(([from, what]) => `${what.join(', ')} (read from ${from})`)]
  // R4: how much of the figure the simulated lines carry, and the share of the site's bills, which is what the bills
  // leave after the steps' quantities (so it moves with them, while the two add to the same total).
  const isSim = (x: From) => x?.kind === 'simulated' || simulatedFile(x, ws.files) != null
  const all = everyLine(res), shareRests = simulatedShare(res, ws).length > 0
  // A transport leg rests on the weight of what it carries, what a place draws by the hour on the step's time, and what is
  // in a made part on how many of that part there are.
  const carried = new Set(all.filter(({ i }) => isSim(i.weight?.source) || isSim(i.quantitySource)).map(({ i }) => i.itemId))
  const timed = new Set(all.filter(({ i }) => i.kind === 'time' && isSim(i.quantitySource)).map(({ i }) => i.operationId))
  const rests = (i: Line): boolean => (i.itemId === SITE_SHARE_ITEM ? shareRests : [i.weight?.source, i.quantitySource, i.price?.source, i.factor?.source].some(isSim)
    || (i.carries != null && carried.has(i.carries)) || (i.fromPlace?.basis === 'hour' && timed.has(i.operationId)))
  const kg = carrying(res).filter(({ i, through }) => [i, ...through].some(rests)).reduce((a, { i, scale }) => a.plus(D(i.kg!).times(scale)), D(0))
  const total = D(res.kg)
  const moves = !shareRests && carrying(res).some(({ i }) => i.itemId === SITE_SHARE_ITEM)
  const part = total.gt(0) ? `; the lines resting on them carry ${kg.toDecimalPlaces(3).toFixed(3)} of the ${total.toDecimalPlaces(3).toFixed(3)} kg CO2e (${kg.div(total).times(100).toDecimalPlaces(1).toFixed(1)}%)${moves ? ", and the share of the site's bills is what the bills leave after the steps' quantities, so it moves with them (the two add to the same total)" : ''}` : ''
  return `SIMULATED, not from the company's records: ${said.join('; ')}${part}. A figure resting on them is a demonstration, not a declaration.`
}

const BASIS: Record<string, string> = { hour: 'per hour', piece: 'per one made', year: 'per year' }
/**
 * R4: the weights and place rates the quantities rest on, each with its source: a line counted in pieces whose kg came
 * from the item's weight, and a line a place gave (its driver per hour or per one made).
 */
export function restsOn(res: ProductResult, ws?: Workspace): Array<{ input: string; rests: string; source: string; simulated: boolean }> {
  const sim = (x: From) => x?.kind === 'simulated' || simulatedFile(x, ws?.files ?? []) != null
  return everyLine(res).flatMap(({ i, path }) => [
    i.weight ? { input: named(i.label, path), rests: `${i.weight.kgEach} kg each`, source: i.weight.source.label, simulated: sim(i.weight.source) } : null,
    i.fromPlace && i.kind !== 'rate' ? { input: named(i.label, path), rests: `${i.fromPlace.per} ${i.fromPlace.unit} ${BASIS[i.fromPlace.basis] ?? i.fromPlace.basis} at ${i.fromPlace.place}`, source: i.quantitySource?.label ?? 'not stated', simulated: sim(i.quantitySource) } : null,
  ]).filter((x): x is { input: string; rests: string; source: string; simulated: boolean } => x != null)
}

/** R4: each part made in-house, per one of it: its own recipe's lines and totals (a reader can rebuild its line). */
export function madeParts(res: ProductResult): Array<{ part: string; per: string; inputs: string; cost: string | null; kg: string | null }> {
  return everyLine(res).filter(({ i }) => i.made).map(({ i, path }) => ({
    part: named(i.label, path),
    per: `per ${i.made!.unit}`,
    inputs: [...i.made!.operations.flatMap((o) => o.inputs), ...i.made!.unallocated].filter((x) => x.quantity != null || x.kind === 'time' || x.kind === 'component')
      .map((x) => x.quantity == null && x.kind === 'component' ? `${x.label} (amount not on record)` : `${x.quantity ?? '?'} ${x.unit} ${x.label}${x.cost != null || x.kg != null ? ` (${[x.cost != null ? `$${D(x.cost).toFixed(4)}` : null, x.inWhole ? 'its carbon in the figure for the whole' : x.kg != null ? `${D(x.kg).toFixed(4)} kg CO2e` : null].filter(Boolean).join(', ')})` : ''}`).join(', '),
    cost: i.made!.cost == null ? null : D(i.made!.cost).toFixed(4),
    kg: i.made!.kg == null ? null : D(i.made!.kg).toFixed(4),
  }))
}

/**
 * The IPCC reports the footprint's carbon is characterised with (Methodology 3.2.2): a factor whose source names its
 * report; a USLCI catalogue dataset, at AR6 by construction (lib/factors/materials.ts); the site's bills, at AR6
 * (GWP_AR6). Null when a factor says none (a supplier's figure), so the person states it.
 */
export function reportsOf(res: ProductResult): string[] | null {
  const ins = carrying(res)
  if (!ins.length) return null
  const ars = ins.map(({ i }) => (i.itemId === SITE_SHARE_ITEM ? 'AR6' : !i.factor ? null : /\bAR(\d)\b/.exec(i.factor.source.label)?.[0] ?? (i.factor.dataset ? 'AR6' : null)))
  return ars.every(Boolean) ? [...new Set(ars as string[])].sort() : null
}

/** A secondary source as PACT names one (EmissionFactorSource: name and version), from a factor's own source. */
export function factorDatabase(f: FactorValue): { name: string; version: string } {
  const l = f.source.label
  if (/^(stand-in: )?USLCI:/.test(l)) return { name: 'USLCI, US Federal LCA Commons (FLCAC Commons Merged)', version: /FLCAC (\S+)\s*$/.exec(l)?.[1] ?? String(f.source.year ?? 'as cited') }
  if (/eGRID2023/.test(l)) return { name: 'EPA eGRID2023 subregion emission rates (EPA GHG Emission Factors Hub, Table 6)', version: 'eGRID2023, January 2025' }
  if (/Emission Factors Hub/.test(l)) return { name: 'EPA GHG Emission Factors Hub', version: '2025 (last modified January 15, 2025)' }
  return { name: l.split(',')[0].trim() || l, version: f.source.year != null ? String(f.source.year) : 'as cited' }
}

/**
 * The secondary emission factor sources a footprint used (Methodology 4.1.3.2, "the main sources ... including the
 * specific version"): every counted input's published factor, and the site's bills' grid and fuel factors when it
 * carries their share.
 */
export function secondarySources(ws: Workspace, res: ProductResult): Array<{ name: string; version: string }> {
  const out = new Map<string, { name: string; version: string }>()
  const add = (s: { name: string; version: string }) => out.set(`${s.name}|${s.version}`, s)
  for (const { i } of carrying(res)) {
    if (i.itemId === SITE_SHARE_ITEM) {
      add({ name: 'EPA eGRID2023 subregion emission rates (EPA GHG Emission Factors Hub, Table 6)', version: 'eGRID2023, January 2025' })
      const site = safe(() => siteAnswer(ws)) as any
      if (site && D(site.emissions?.scope1Kg ?? 0).gt(0)) add({ name: 'EPA GHG Emission Factors Hub', version: '2025 (last modified January 15, 2025)' })
    } else if (i.factor && i.factor.rule !== 'supplier') add(factorDatabase(i.factor))
  }
  return [...out.values()]
}

/**
 * The primary data share (PACT Methodology V3, 4.2.2): sum of |PCF_i| x PDS_i over the sum of |PCF_i|, over the
 * footprint's components. An input is primary only when both its quantity and its emission factor are primary (Table 9):
 * a published average factor (USLCI, eGRID, the EPA hub) is secondary however its quantity is known, and a supplier's
 * footprint whose own share is not known counts 0% (4.2.2). R10: a supplier's accepted answer that states its own share
 * counts at that share, only while the factor in the figure is that answer's. Each component says why it is what it is.
 */
export function primaryDataShare(res: ProductResult, shares: Workspace['supplierShares'] = {}, quantityOf: (inputId: string) => string | undefined = () => undefined): { percent: string; components: Array<{ label: string; kg: string; pds: string; why: string }> } {
  const suppliers = (i: ProductResult['unallocated'][number]) => {
    const s = i.factor?.rule === 'supplier' ? shares[i.itemId] : undefined
    return s && sameFigure(i, s) ? D(s.share) : null
  }
  const estimated = (i: ProductResult['unallocated'][number]) => ['proxy', 'published', 'simulated'].includes(quantityOf(i.inputId) ?? '')
  const components = carrying(res).map(({ i, scale, path }) => ({
    label: i.itemId === SITE_SHARE_ITEM ? "share of the site's bills" : named(i.label, path),
    kg: D(i.kg!).times(scale).abs(),
    pds: (!estimated(i) && suppliers(i)) || D(0),
    why: suppliers(i) ? (estimated(i) ? "the supplier's own figure, but the quantity is an estimate, so 0% (Table 9)" : `the supplier's own figure, ${suppliers(i)!.toFixed()}% of it from primary data, as the supplier states`)
      : i.itemId === SITE_SHARE_ITEM ? "the site's own bills (primary quantities) at published grid and fuel factors (eGRID2023, the EPA hub: secondary)"
      : i.factor?.rule === 'supplier' ? "the supplier's own figure, whose own primary data share is not known here, so 0% (4.2.2)"
      : `a published average factor (${i.factor ? factorDatabase(i.factor).name : 'no source'}: secondary), so 0% however the quantity is known`,
  }))
  const total = components.reduce((a, c) => a.plus(c.kg), D(0))
  const percent = total.gt(0) ? components.reduce((a, c) => a.plus(c.kg.times(c.pds)), D(0)).div(total).toDecimalPlaces(1).toFixed() : '0'
  return { percent, components: components.map((c) => ({ label: c.label, kg: c.kg.toFixed(), pds: c.pds.toFixed(), why: c.why })) }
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
  else if (!stated.ipccCharacterizationFactors?.length) assumptions.push(`IPCC report ${ipcc.join(', ')}: each factor's carbon is at ${ipcc.join(', ')}, as its source names it (the USLCI catalogue${carrying(res).some(({ i }) => i.itemId === SITE_SHARE_ITEM) ? " and the site's bills are" : ' is'} characterised at AR6 by LCAPIX)`)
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
  } else { exempted = '0'; assumptions.push('nothing in the saved recipe is left uncounted, so 0% exempted; what the recipe does not hold and what LCAPIX does not model (named in the exemption description) is not estimated, so it is outside that 0%') }
  // TR-5: the product id is the company's own code (D-B: stated for this export when the records give none, not saved).
  const code = model.items[p.itemId]?.code ?? (stated.productCode?.trim() || null)
  if (!code) needs.push({ field: 'productCode', why: `the records give no code for ${p.name}: state the code your customer knows it by (used for this export only, not saved)` })
  else if (!model.items[p.itemId]?.code) assumptions.push(`product code ${code}: stated by ${ws.company.name} on export (the records give none)`)
  const said = (['fossilCarbonContent', 'ipccCharacterizationFactors', 'crossSectoralStandards', 'exemptedWhy', 'productCode'] as const).filter((k) => stated[k] != null && stated[k] !== '')
  if (said.length) assumptions.push(`stated by ${ws.company.name} on export: ${said.join(', ')}`)
  assumptions.push('the factors give one cradle-to-gate figure per input, not split into fossil and biogenic: all of it is reported as fossil; the biogenic and land figures are left blank, unknown, as PACT\'s BIO rule asks (including = excluding)')
  if (p.draft.length) assumptions.push(`the saved version ${version} is exported; the open draft is not`)
  // R4: the boundary names what carries carbon (a step's time and a place's rate carry none).
  // R4: what the recipe does not hold is never "nothing exempted": it is named, and its share is not estimated.
  const absent = notInRecipe(model, res), absentSaid = absent.length ? `Not in the recipe, so neither in the figure nor estimated: ${absent.join(', ')}. ` : ''
  const ops = res.operations.map((o) => [stepName(o), o.inputs.filter((i) => i.kind !== 'time' && i.kind !== 'rate')] as const).filter(([, ins]) => ins.length)
    .map(([name, ins]) => (ins.every((i) => i.itemId === SITE_SHARE_ITEM) ? "the share of the site's bills, as above" : `${name}: ${ins.map((i) => (i.quantity == null ? `${i.label} (amount not on record)` : `${i.quantity} ${i.unit} ${i.label}`)).join(', ')}`)).join('\n')
  const state = ws.site.itac && p.unitsPerYear ? String(ws.site.itac.plant.state.value ?? '') : ''
  // R4: where, when the ITAC record names no state: the site's grid region. Every eGRID subregion is in the United
  // States; a region stored as a country code is that country. The site form does not keep the state (doc 14, R4 notes).
  const region = ws.site.region ?? ws.facility?.region ?? null
  const country = /^[A-Z]{2}$/.test(state) ? null : region && EGRID_2023.some((r) => r.region === region) ? 'US' : region && /^[A-Z]{2}$/.test(region) ? region : null
  if (country) assumptions.push(region === 'US' ? "where: the United States, as the site's grid region is eGRID's US average (the subregion not yet known); the state is not given, as the site does not keep it" : country === 'US' ? `where: the United States, from the site's grid region (${region}, an eGRID subregion); the state is not given, as the site does not keep it` : `where: ${country}, the site's grid region`)
  // R4, Methodology 3.3.1.1: packaging, by the recipe's packaging items that carry carbon.
  const packaging = carrying(res).filter(({ i }) => itemOf(model, i.itemId)?.category === 'packaging')
  // Methodology 4.2.2 and 4.1.3.2: the primary data share, and the secondary sources with their versions.
  const pds = productPrimaryShare(ws, res, model)
  const sources = secondarySources(ws, res)
  assumptions.push(`primary data share ${pds.percent}%: PACT counts an input as primary only when both its quantity and its emission factor are the company's or its supplier's own (Methodology Table 9, 4.2.2); ${pds.components.every((c) => D(c.pds).isZero()) ? 'every factor here is a published average, or a supplier figure whose own share is not known' : 'see each component'}`)
  // The reference period starts at the earliest activity data (the schema's referencePeriodStart): the site's bills'
  // year for a product carrying their share; else the recipe's validity.
  const period = pcfPeriod(p, res, recipe, asOf), share = period.from === 'bills' ? period.year : null
  if (period.from === 'record') assumptions.push(`reference period ${period.year}: the year of the energy assessment its amounts come from`)
  else if (share != null) assumptions.push(`reference period ${share}: the year of the site's bills its share comes from (the earliest activity data)`)
  else assumptions.push(`reference period: from the day the saved recipe took effect${recipe.validTo ? ' to the day it ended' : ' to the export day'}, as no year of the site's bills is in the figure (the recipe holds no period of its own)`)
  // R11a: the data quality ratings (Methodology 4.2.3), which PACT asks for from 31 December 2027.
  const quality = productQuality(ws, p, res, model, asOf)
  if (quality.figures) {
    const changed = quality.rows.flatMap((r) => INDICATORS.filter((k) => r.ratings[k].said).map((k) => `${r.label}, ${k} ${r.ratings[k].said!.score}: ${r.ratings[k].said!.reason}`))
    assumptions.push(`data quality ratings (${QUALITY_SOURCE}): read by fixed rules from each source's kind, place and year, weighted by each input's carbon. ${quality.said}${changed.length ? ` Scores ${ws.company.name} gave in place of the rule's: ${changed.join('; ')}` : ''}`)
  }
  const simulated = simulatedSaid(res, ws)
  if (simulated) assumptions.unshift(simulated)
  if (needs.length) return { doc: null, needs, assumptions, errors: [] as string[], checks: [] as PactCheck[], primary: pds, quality }
  const kg = D(res.kg).toFixed()
  const doc = {
    id: '',
    specVersion: PACT_SPEC.version,
    created: opts.created ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    status: 'Active',
    companyName: ws.company.name,
    companyIds: [`urn:lcapix:company:${slug(ws.company.name)}`],
    productDescription: `${p.name}, per ${res.unit}, from version ${version} of its saved recipe in LCAPIX`,
    // PACT's own URN form (urn:pact:<company>:product-id:<id>), with the company's code for the product.
    productIds: [`urn:pact:${slug(ws.company.name)}:product-id:${encodeURIComponent(code!)}`],
    productNameCompany: p.name,
    comment: assumptions.join('\n'),
    pcf: {
      declaredUnitOfMeasurement: declared!.unit,
      declaredUnitAmount: declared!.amount,
      productMassPerDeclaredUnit: D(mass!).toFixed(),
      referencePeriodStart: period.year != null ? isoDay(`${period.year}-01-01`) : isoDay(recipe.validFrom ?? asOf),
      referencePeriodEnd: isoDay(nextDay(period.end)),
      ...(/^[A-Z]{2}$/.test(state) ? { geographyCountrySubdivision: `US-${state}` } : country ? { geographyCountry: country } : {}),
      // R4: the report's own boundary (one text for both), then what carries carbon in each operation.
      boundaryProcessesDescription: `${boundaryWords(p.name, model, res)}\n${ops}`,
      pcfExcludingBiogenicUptake: kg,
      pcfIncludingBiogenicUptake: kg,
      fossilGhgEmissions: kg,
      fossilCarbonContent: stated.fossilCarbonContent!,
      packagingEmissionsIncluded: packaging.length > 0,
      ...(packaging.length ? { packagingGhgEmissions: packaging.reduce((a, { i, scale }) => a.plus(D(i.kg!).times(scale)), D(0)).toFixed() } : {}),
      ccsTechnologicalCO2CaptureIncluded: false,
      ipccCharacterizationFactors: ipcc!,
      crossSectoralStandards: stated.crossSectoralStandards!,
      exemptedEmissionsPercent: exempted!,
      exemptedEmissionsDescription: !left.length ? `Every input in the saved recipe is counted. ${absentSaid}${siteBillsOutside(model, res) ? `Not in this figure: ${SITE_BILLS_OUTSIDE}. ` : ''}`.trim() : `${exemptedWhy}. Not counted: ${left.map((i) => `${i.label}${i.under ? ` (in ${i.under})` : ''}`).join('; ')}; the share is estimated, ${uncountedShare(res).percent != null ? (uncountedShare(res) as { said: string }).said.replace(/^share left out: [\d.]+%, /, '') : ''}` + `. ${absentSaid}`.trimEnd(),
      allocationRulesDescription: `Per ${res.unit}: each step's inputs over the recipe's base quantity, and each place's drivers along the step's time${share != null ? `; the share of the site's ${share} bills that no step carries, ${shareKey(p.siteShare?.keys?.carbon, 'split', p.siteShare?.place)}, then over this product's units made` : ''}.`,
      ...(sources.length ? { secondaryEmissionFactorSources: sources } : {}),
      primaryDataShare: pds.percent,
      ...(quality.figures ? { dqi: { technologicalDQR: quality.figures.technology.score, geographicalDQR: quality.figures.place.score, temporalDQR: quality.figures.time.score } } : {}),
    },
  }
  // TR-5: the id follows the footprint's content (product, figures, period, boundary, what was stated), so the same
  // footprint keeps its id and a changed one gets a new id, whatever the version number.
  doc.id = versionUuid(slug(ws.company.name), JSON.stringify({ productIds: doc.productIds, pcf: doc.pcf, comment: doc.comment }))
  const checks = pactRules(doc, { secondaryUsed: sources.length > 0 })
  return { doc, needs, assumptions, errors: [...validatePact(doc), ...checks.filter((c) => !c.pass).map((c) => c.said)], checks, primary: pds, simulated, quality }
}

// ── The product report (ISO 14044 section 5 order) ──────────────────────────

/** A saved product's primary data share, each quantity's source read from its recipe. */
export function productPrimaryShare(ws: Workspace, res: ProductResult, model: Model) {
  const quantities = new Map(Object.values(model.recipes).flatMap((r) => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]).map((i) => [i.id, i.source?.kind as string | undefined]))
  return primaryDataShare(res, ws.supplierShares, (id) => quantities.get(id))
}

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
  { id: 'waste', words: 'waste from the operations', of: [] as string[] },
  { id: 'labour', words: 'labour', of: ['labour'] },
  { id: 'charges', words: 'other charges', of: ['charge'] },
  { id: 'rates', words: "the places' rates along each step's time (labour, machine time)", of: [] as string[] },
] as const

/**
 * TR-4: what the saved recipe holds, kind by kind, made parts' recipes included: the names in each kind whose carbon is
 * counted and those whose carbon is not (yet). The report's boundary says only this, so a product built from records with
 * no energy at its operations never claims energy.
 */
export function recipeHolds(model: ReturnType<typeof latestModel>, res: ProductResult) {
  const kinds = new Map<string, { counted: Map<string, string>; uncounted: string[]; electricity: Set<string> }>()
  const walk = (r: ProductResult) => {
    for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) {
      // What a by-product carries away is the sharing of the step, not something the recipe holds.
      if (i.kind === 'time' || i.coProduct) continue
      // T6: a part made here is said by what goes into it, not a second time by its own name.
      if (i.made) { walk(i.made); continue }
      const item = itemOf(model, i.itemId)
      const category = item?.category ?? (i.kind === 'driver' ? 'charge' : 'part')
      // Stage 4: a product made at the site carries its share of the site's bills as one input (scope 1 and 2 by units made).
      const kind = i.kind === 'rate' ? 'rates' : i.itemId === SITE_SHARE_ITEM ? 'site' : unitFamily(i.unit) === 'transport' ? 'transport' : isWasteItem(item) ? 'waste' : HOLDS.find((h) => (h.of as readonly string[]).includes(category))?.id ?? 'materials'
      const k = kinds.get(kind) ?? { counted: new Map<string, string>(), uncounted: [] as string[], electricity: new Set<string>() }
      // A bought part is called as the product's own list calls it, as in every other place of the reports: the Library may hold its longer description.
      const name = (item?.category === 'part' && i.label) || (item?.name ?? i.label)
      // Counted parts one by one (two lines of the list that are one part are two inputs, as the inventory lists them), the
      // rest by their item (one name for the electricity of every operation); uncounted ones by their own label, as the
      // interpretation lists them (the bracket's tab is steel, like its counted sheet).
      if (i.kg != null && !r.unallocated.includes(i)) k.counted.set(kind === 'materials' ? `${r.itemId}/${i.inputId}` : i.itemId, name)
      else k.uncounted.push(i.label)
      if (kind === 'energy' && i.factor && (normalizeUnit(i.unit) === 'kWh' || /electric/i.test(name))) k.electricity.add(i.factor.source.label)
      kinds.set(kind, k)
    }
  }
  walk(res)
  return HOLDS.map((h) => {
    const k = kinds.get(h.id)
    const counted = [...(k?.counted.values() ?? [])]
    return { id: h.id, words: h.words, counted, uncounted: [...(k?.uncounted ?? [])], electricity: [...(k?.electricity ?? [])] }
  })
}
const SITE_SHARE_ITEM = 'site-energy'

/**
 * R5a: how the site's rest reached this product, for its report: what the rest holds (the bills no step carries, and any
 * overhead spend placed there), the key each of cost and carbon was split by, then the product's own units made.
 */
function restAllocation(sh: SiteShare | undefined): string {
  const spend = sh?.spendCost != null && D(sh.spendCost).gt(0) ? ` and the overhead spend placed there on the Plant map ($${grouped(D(sh.spendCost).toFixed(2))}, dollars only)` : ''
  const cost = shareKey(sh?.keys?.cost, 'cost', sh?.place), carbon = shareKey(sh?.keys?.carbon, 'carbon', sh?.place)
  const same = cost.endsWith('by units made') && carbon.endsWith('by units made')
  return `the site's rest that year (the bills no step carries${spend}) is shared among the products made there, ${cost}; ${carbon}${same ? ', so each unit of every product takes the same share (the key set on the Plant map; machine hours or kWh would split it differently)' : ''}; each product's share is then over its own units made`
}

/**
 * R4 (TR-10): a product's scope 1 and 2 per unit, as the site reports them: what its steps carry of the site's energy
 * (the drivers on the map, an energy input in its recipe) plus its share of the bills no step carries. The rest of its
 * footprint is bought in (the site's scope 3). Null when the product cannot be computed.
 */
export function siteEnergyPerUnit(ws: Workspace, name: string): { kg: string; steps: string; share: string; simulated: boolean } | null {
  const p = ws.products.find((x) => x.name === name)
  if (!p) return null
  let res: ProductResult
  try { res = productAnswer(p).saved } catch { return null }
  const model = latestModel(p)
  let steps = D(0), share = D(0), simulated = false
  for (const { i, scale } of leaves(res)) {
    if (i.kg == null) continue
    const kg = D(i.kg).times(scale)
    if (i.itemId === SITE_SHARE_ITEM) share = share.plus(kg)
    else if (itemOf(model, i.itemId)?.category === 'energy') {
      steps = steps.plus(kg)
      if (i.quantitySource?.kind === 'simulated' || i.weight?.source.kind === 'simulated') simulated = true
    }
  }
  return { kg: steps.plus(share).toFixed(), steps: steps.toFixed(), share: share.toFixed(), simulated }
}
/** Three of the names, and how many inputs are left: two inputs that share a name are two, never one. */
const some = (names: string[]) => {
  const times = new Map<string, number>()
  for (const n of names) times.set(n, (times.get(n) ?? 0) + 1)
  const first = [...times].slice(0, 3), left = names.length - first.reduce((a, [, n]) => a + n, 0)
  return `${first.map(([name, n]) => (n > 1 ? `${name}, ${n} inputs` : name)).join('; ')}${left ? `; and ${left} more` : ''}`
}

/**
 * R4: the kinds the saved recipe does not hold (transport to the plant, a step's waste, consumables, packaging, energy when
 * no step and no bills give it). Each can be put on record, so none is ever said to be what LCAPIX cannot count
 * (T6-closed-file-3.md). Energy is last, as the boundary says more of it.
 */
const ABSENT: Array<[string, string]> = [['transport', 'transport of the inputs to the plant'], ['waste', 'waste from the operations'], ['consumables', 'consumables'], ['packaging', 'packaging'], ['energy', 'energy']]
export function notInRecipe(model: ReturnType<typeof latestModel>, res: ProductResult): string[] {
  const holds = recipeHolds(model, res)
  const names = (h: (typeof holds)[number]) => [...h.counted, ...h.uncounted]
  const deep = (r: ProductResult): ProductResult['operations'][number]['inputs'] => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated].flatMap((i) => (i.made ? [i, ...deep(i.made)] : [i]))
  const siteShare = deep(res).some((i) => i.itemId === SITE_SHARE_ITEM)
  return ABSENT.filter(([id]) => !names(holds.find((h) => h.id === id)!).length && !(id === 'energy' && siteShare)).map(([, words]) => words)
}
/** R4: the site's own energy bills are outside the figure: a step records energy, and the product carries no share of the bills. */
export function siteBillsOutside(model: ReturnType<typeof latestModel>, res: ProductResult): boolean {
  const deep = (r: ProductResult): ProductResult['operations'][number]['inputs'] => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated].flatMap((i) => (i.made ? [i, ...deep(i.made)] : [i]))
  return !deep(res).some((i) => i.itemId === SITE_SHARE_ITEM) && !notInRecipe(model, res).some((w) => recipeHolds(model, res).find((h) => h.id === 'energy')?.words === w)
}
export const SITE_BILLS_OUTSIDE = "the site's own energy bills (the energy no step records), as this product carries no share of them"

/**
 * TR-4, R4: the system boundary in words, said only from what the saved recipe holds: what carries carbon, what is
 * there for its cost only, and what is not in the recipe. The report and the PACT
 * footprint both say this one text, so a buyer reading both reads one boundary.
 */

export function boundaryWords(name: string, model: ReturnType<typeof latestModel>, res: ProductResult): string {
  const holds = recipeHolds(model, res)
  const byNature = ['labour', 'charges', 'rates']
  const names = (h: (typeof holds)[number]) => [...h.counted, ...h.uncounted]
  const withCarbon = holds.filter((h) => !byNature.includes(h.id) && h.counted.length)
  const uncountedKinds = holds.filter((h) => !byNature.includes(h.id) && h.uncounted.length)
  const costOnly = holds.filter((h) => byNature.includes(h.id) && names(h).length)
  // The site's bills are its energy: with a share of them, energy is in the figure.
  const absent = notInRecipe(model, res), energyAbsent = absent.includes('energy')
  return [
    `Cradle to gate, and partial: from making the inputs to one ${isPiece(res.unit) ? '' : `${res.unit} of `}${name} leaving the plant, counting only what the saved recipe holds.`,
    withCarbon.length ? `In the recipe, with their carbon: ${withCarbon.map((h) => `${h.words} (${some(h.counted)})`).join(', ')}.` : 'Nothing in the recipe carries carbon yet.',
    uncountedKinds.length ? `In the recipe, with no carbon counted yet (see the cut-off): ${uncountedKinds.map((h) => `${h.words} (${some(h.uncounted)})`).join(', ')}.` : null,
    costOnly.length ? `In the recipe for their cost only, as they carry no carbon of their own: ${costOnly.map((h) => `${h.words} (${some([...new Set(names(h))])})`).join(', ')}.` : null,
    absent.length ? `Not in the recipe, so not in this figure: ${absent.join(', ')}${energyAbsent ? " (no operation records the electricity or fuel it uses, so the plant's energy bills are not in this figure)" : ''}.` : null,
    // R4: with no share of the site's bills, the plant's own energy (what no step records) is not in the figure.
    siteBillsOutside(model, res) ? `Not in this figure: ${SITE_BILLS_OUTSIDE}.` : null,
    'Use, end of life and transport to the customer are outside.',
  ].filter(Boolean).join(' ')
}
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
  const mass = productCheck(ws, p, res).mass
  const inputs = res.operations.flatMap((o) => o.inputs.map((i) => ({ ...i, operation: stepName(o) }))).concat(res.unallocated.map((i) => ({ ...i, operation: 'not allocated to an operation' })))
  // Every factor the figure uses, made parts' included (a rover's carbon is all in its assemblies' recipes).
  const deep = (r: ProductResult): ProductResult['operations'][number]['inputs'] => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated].flatMap((i) => (i.made ? [i, ...deep(i.made)] : [i]))
  const factorRows = deep(res).filter((i) => i.factor).map((i) => ({ item: itemOf(model, i.itemId)?.name ?? i.itemId, value: i.factor!.value, perUnit: i.factor!.perUnit, rule: i.factor!.rule, source: i.factor!.source.label, year: i.factor!.source.year ?? null }))
  const uniq = <T,>(xs: T[]) => [...new Map(xs.map((x) => [JSON.stringify(x), x])).values()]
  const byOp = [...res.operations].sort((a, b) => D(b.kg).comparedTo(a.kg))
  const total = D(res.kg)
  // TR-4: the boundary, the method and the cut-off say only what the saved recipe holds.
  const holds = recipeHolds(model, res)
  const byNature = ['labour', 'charges', 'rates']
  const names = (h: (typeof holds)[number]) => [...h.counted, ...h.uncounted]
  const withCarbon = holds.filter((h) => !byNature.includes(h.id) && h.counted.length)
  const uncountedKinds = holds.filter((h) => !byNature.includes(h.id) && h.uncounted.length)
  const costOnly = holds.filter((h) => byNature.includes(h.id) && names(h).length)
  const siteShare = deep(res).find((i) => i.itemId === SITE_SHARE_ITEM) ?? null
  const region = ws.site.region ?? ws.facility?.region ?? null
  const gridName = region ? (EGRID_2023.find((r) => r.region === region)?.name ?? region) : null
  // The site's bills are its energy: with a share of them, energy is in the figure.
  const boundary = boundaryWords(p.name, model, res)
  const facts = uniq(factorRows)
  const rules = Object.entries(facts.reduce<Record<string, number>>((a, f) => ({ ...a, [f.rule]: (a[f.rule] ?? 0) + 1 }), {})).sort(([a], [b]) => RULE_ORDER.indexOf(a) - RULE_ORDER.indexOf(b))
  const years = facts.map((f) => f.year).filter((y): y is number => y != null).sort((a, b) => a - b)
  const noYear = facts.length - years.length
  const electricity = holds.find((h) => h.id === 'energy')?.electricity ?? []
  return {
    title: `${p.name}: screening life cycle assessment and cost`,
    product: { id: p.id, name: p.name, version: v.version, savedAt: v.savedAt, note: v.note, asOf },
    review: 'A screening LCA: not critically reviewed (ISO 14044 section 6) and not verified by a third party, so sound for comparing versions and finding hot spots, not for an EPD or a public comparative claim. Laid out in the order of ISO 14044 section 5; built by LCAPIX from the saved version.',
    goalAndScope: {
      // R4: no claim it cannot back: ISO 14067 asks for fossil and biogenic carbon apart and a critical review.
      standard: 'Laid out in the order of ISO 14040 and 14044 (cradle to gate, partial). A screening LCA, not critically reviewed or verified by a third party; its carbon figure is a screening product carbon footprint, not one that meets ISO 14067 in full (fossil and biogenic carbon are not split).',
      goal: `The cradle-to-gate impacts (carbon and the TRACI 2.1 categories) and cost of one ${isPiece(res.unit) ? '' : `${res.unit} of `}${p.name}, to compare versions and choices.`,
      declaredUnit: `1 ${unitWords(res.unit) ?? res.unit}`,
      boundary,
      method: [
        `Each input's quantity per ${res.unit} times its emission factor (kg CO2e per unit of the input), added up over the operations; a part made in-house counts by its own recipe.`,
        facts.length ? `Of the ${facts.length} factor${facts.length === 1 ? '' : 's'}: ${rules.map(([r, n]) => `${n} ${RULE_WORDS[r]?.[n === 1 ? 0 : 1] ?? r}`).join(', ')}; each is listed with its source and year under impact assessment.` : siteShare ? "The recipe's own inputs carry no factors of their own." : 'No input has a factor yet.',
        siteShare ? `The share of the site's bills is the site's scope 1 and location-based scope 2 for the year, each bill line at its own factor (listed on the retailer and CDP pack), ${shareKey(p.siteShare?.keys?.carbon, 'split', p.siteShare?.place)}, then over this product's units made: ${siteShare.traceExact ?? siteShare.trace ?? siteShare.label}.` : null,
      ].filter(Boolean).join(' '),
      cutOff: left.length
        ? `${left.length} input${left.length === 1 ? ' is' : 's are'} not counted (listed under interpretation)${isShare(stated.leftOut) && stated.why?.trim() ? `; ${ws.company.name} states they leave out ${stated.leftOut!.trim()}% of the footprint, ${stated.why.trim()}` : ''}`
        : 'No cut-off rule is used: every input in the saved recipe is counted (what the recipe does not hold and what LCAPIX does not model are named under the system boundary, and not estimated).',
      allocation: `Per ${res.unit}: each operation's inputs over the recipe's base quantity${siteShare ? `; ${restAllocation(p.siteShare)}` : ''}`,
      impactCategory: `Climate change at ${CARBON_METHOD} (kg CO2e); ${IMPACTS.map((i) => i.label.toLowerCase()).join(', ')} by ${IMPACT_METHOD} (FLCAC TRACI 1.2026-10.0), the three toxicity categories indicative. Fossil fuel depletion is not given: the FLCAC TRACI 2.1 package has no such category.`,
      electricity: [
        electricity.length ? `At ${electricity.join('; ')}.` : null,
        siteShare ? `In the share of the site's bills: the site's electricity at the grid's average${gridName ? ` for ${gridName}` : ''} (location-based).` : null,
      ].filter(Boolean).join(' ') || 'No electricity in the recipe.',
      dataPeriod: `The recipe as saved on ${v.savedAt.slice(0, 10)} (version ${v.version}), figures as of ${asOf}; ${years.length ? `factors from ${years[0] === years[years.length - 1] ? years[0] : `${years[0]} to ${years[years.length - 1]}`}${noYear ? `, ${noYear} with no year given` : ''}` : facts.length ? 'no factor gives its year' : siteShare ? 'no recipe factors' : 'no factors'}${siteShare && ws.site.year != null ? `; the site's bills for ${ws.site.year}` : ''}.`,
    },
    inventory: inputs.map((i) => ({ operation: i.operation, input: i.label, kind: i.kind, quantity: i.quantity, unit: i.unit, cost: i.cost == null ? null : D(i.cost).toFixed(4), kg: i.kg == null ? null : D(i.kg).toFixed(4), priceSource: sourceWords(i.price?.source), factorSource: sourceWords(i.factor?.source) ?? (i.made ? `made here by its own recipe (under Made parts): ${D(i.made.cost).toFixed(4)} $ and ${D(i.made.kg).toFixed(4)} kg CO2e per ${i.made.unit}` : null), why: i.notCounted.join('; ') || null })),
    factors: uniq(factorRows),
    // R4: what rests on a simulated source (said first), the weights and place rates the quantities rest on, and each
    // part made in-house by its own recipe, so a reader can rebuild every line.
    simulated: simulatedSaid(res, ws),
    restsOn: restsOn(res, ws),
    madeParts: madeParts(res),
    // R4: the product's own mass, or its parts' with the packaging left out (as PACT and the mass check read it).
    impact: { kg: res.kg, cost: res.cost, unit: res.unit, massKg: res.ownMassKg ?? (mass.partsComplete && mass.partsKg ? mass.partsKg : null), massFrom: res.ownMassKg ? 'stated' as const : mass.partsComplete && mass.partsKg ? 'parts' as const : null, packagingKg: res.ownMassKg || !mass.partsComplete || res.massKg == null || !mass.partsKg ? null : D(res.massKg).minus(mass.partsKg).toFixed(), kgByRule: res.kgByRule, costByCategory: res.costByCategory },
    // R4: every category the product page shows, per one; the inputs counted for carbon alone left out of the others.
    categories: [
      { code: 'gwp', label: 'Climate change', value: D(res.kg).toFixed(), unit: 'kg CO2e', indicative: false, method: CARBON_METHOD },
      ...IMPACTS.map((i) => ({ code: i.code as string, label: i.label, value: D(res.impacts?.[i.code] ?? 0).toFixed(), unit: i.unit, indicative: i.indicative, method: IMPACT_METHOD })),
    ],
    carbonOnly: [...(res.carbonOnly ?? []), ...(res.kgFromSiteRecords && D(res.kgFromSiteRecords).gt(0) ? [`the share of the site's bills (${D(res.kgFromSiteRecords).toFixed(3)} kg CO2e, at the grid and fuel factors)`] : [])],
    notPriced: leaves(res).filter(({ i }) => i.cost == null && i.kind !== 'rate').map(({ i }) => ({ input: i.label, why: i.notCounted.find((w) => /price|cost|rate/i.test(w)) ?? 'no price' })),
    interpretation: {
      contributions: byOp.map((o) => ({ operation: stepName(o), kg: D(o.kg).toFixed(4), share: total.gt(0) ? D(o.kg).div(total).times(100).toFixed(1) : null,
        // R4: a step at zero because its inputs carry no carbon (labour, a place's rates) says so, not "nothing counted".
        note: D(o.kg).isZero() && o.inputs.every((i) => i.kg != null || isStepTimeBasis(i)) ? 'its inputs carry no carbon of their own (labour, rates)' : null })),
      notCounted: left.map((i) => ({ input: i.under ? `${i.label} (in ${i.under})` : i.label, why: i.why })),
      // R4: the activity behind each part, and how PACT reads it (primary only when the factor is the company's own too).
      dataQuality: `${[...(D(res.kgFromSiteRecords ?? 0).gt(0) ? [`the site's own records (its energy bills, at published grid and fuel factors) ${D(res.kgFromSiteRecords!).toFixed(3)} kg`] : []), ...Object.entries(res.kgByRule).filter(([, kg]) => D(kg).gt(0)).map(([rule, kg]) => `${rule} factors ${D(kg).toFixed(3)} kg`)].join('; ') || 'no carbon counted'}${D(res.kg).gt(0) ? `. PACT's primary data share for it is ${primaryDataShare(res).percent}%: PACT counts an input as primary only when its emission factor is also the company's or its supplier's own (Methodology Table 9)${Number(primaryDataShare(res).percent) === 0 ? ', and every factor here is a published average' : ''}` : ''}${simulatedSaid(res, ws) ? `. ${simulatedSaid(res, ws)}` : ''}`,
      limitations: ['One figure per input from each factor\'s source: fossil and biogenic are not split.', 'Prices and factors carry their sources and years; the oldest set the data\'s age.'],
    },
  }
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Goal and scope as the report's rows, in the order ISO 14067 asks a partial footprint to state them (TR-4). */
export function scopeRows(gs: ReturnType<typeof productReport>['goalAndScope']): string[][] {
  return [['Standard', gs.standard], ['Goal', gs.goal], ['Declared unit', gs.declaredUnit], ['System boundary', gs.boundary], ['Method', gs.method], ['Cut-off', gs.cutOff], ['Allocation', gs.allocation], ['Impact category', gs.impactCategory], ['Electricity', gs.electricity], ['Data period', gs.dataPeriod]]
}

/** R8: a report with one more method beside its usual figures, in its own section. */
export type ProductReport = ReturnType<typeof productReport> & { alsoBy?: MethodView | null }
/** What the added section says under its table: the method, what is left out of it, and what it has no factor for. */
export const methodSays = (v: MethodView): string[] => [
  `${v.method}: version ${v.version}. ${v.publisher}.${v.climateAt ? ` Climate at ${v.climateAt}.` : ''} Its categories, units and factors are its own: never added to or compared with the figures above.`,
  v.leftOut.length ? `Not in these figures, because the factor in use has no result by this method: ${v.leftOut.join('; ')}.` : 'Every input with carbon is in these figures.',
  `${v.inNone} of the ${v.emissions} emissions and resources behind the product have no factor in any of its categories and count for nothing.`,
  ...v.categories.filter((c) => c.warn).map((c) => `${c.label}: ${c.warn}`),
  ...[v.note, v.acknowledgement].filter((x): x is string => !!x),
]
export const methodRows = (v: MethodView): string[][] => v.categories.map((c) => [c.code === 'gwp' && v.beside ? `${c.label}, ${v.beside}` : c.label, c.value ?? 'not known', c.unit, String(c.noFactor)])

export function productReportHtml(r: ProductReport): string {
  const table = (head: string[], rows: unknown[][]) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  const gs = r.goalAndScope
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
body{font-family:Arial,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#1d2a22}h1{font-size:22px}h2{font-size:16px;border-bottom:1px solid #cfd8d2;padding-bottom:4px;margin-top:28px}
table{border-collapse:collapse;width:100%;font-size:12px}th,td{border-bottom:1px solid #e3e8e5;padding:4px 6px;text-align:left;vertical-align:top}.big{font-size:28px;font-weight:bold}.muted{color:#5b6b61;font-size:12px}
</style></head><body>
<h1>${esc(r.title)}</h1><p class="muted">Version ${esc(r.product.version)}, saved ${esc(r.product.savedAt.slice(0, 10))}; figures as of ${esc(r.product.asOf)}. ${esc(r.review)}</p>
<p><span class="big">${esc(D(r.impact.kg).toFixed(3))} kg CO₂e</span> and <span class="big">$${esc(D(r.impact.cost).toFixed(4))}</span> per ${esc(r.impact.unit)}; ${r.impact.massKg && D(r.impact.massKg).gt(0) ? `mass ${esc(D(r.impact.massKg).toFixed(3))} kg${r.impact.massFrom === 'parts' ? `, what its parts weigh${r.impact.packagingKg && D(r.impact.packagingKg).gt(0) ? ` (packaging, ${esc(D(r.impact.packagingKg).toFixed(3))} kg, left out)` : ''}` : ''}` : 'mass not known'}</p>
<h2>1. Goal and scope</h2>${table(['', ''], scopeRows(gs))}
<h2>2. Inventory</h2>${table(['Operation', 'Input', 'Quantity', 'Unit', 'Cost $', 'kg CO2e', 'Price source', 'Factor source'], r.inventory.map((i) => [i.operation, i.input, i.quantity ?? 'not known', i.unit, i.cost ?? '', i.kg ?? '', i.priceSource ?? '', i.factorSource ?? '']))}
${r.restsOn.length ? `<p>What the quantities rest on: a weight that turns pieces into kg, a place's rate per hour or per one made.</p>${table(['Input', 'Rests on', 'Source'], r.restsOn.map((w) => [w.input, w.rests, w.simulated && !/^simulated\b/i.test(w.source) ? `SIMULATED: ${w.source}` : w.source]))}` : ''}
<h2>3. Impact assessment</h2>${table(['Category', 'Per one', 'Unit', 'Method'], r.categories.map((c) => [`${c.label}${c.indicative ? ' (indicative)' : ''}`, c.value, c.unit, c.method]))}
${r.carbonOnly.length ? `<p>Counted for climate change only, left out of the other categories: ${esc(r.carbonOnly.join('; '))}.</p>` : ''}
${table(['Factor for', 'Value', 'Per', 'Rule', 'Source', 'Year'], r.factors.map((f) => [f.item, f.value, f.perUnit, f.rule, f.source, f.year ?? '']))}
${r.alsoBy ? `<h2>Also by ${esc(r.alsoBy.method)}</h2>${table(['Category', 'Per one', 'Unit', 'Emissions with no factor'], methodRows(r.alsoBy))}${methodSays(r.alsoBy).map((t) => `<p>${esc(t)}</p>`).join('')}
` : ''}<h2>4. Interpretation</h2>${table(['Operation', 'kg CO2e', 'Share %'], r.interpretation.contributions.map((c) => [c.operation, c.kg, c.share ?? '']))}
<p>Not counted: ${r.interpretation.notCounted.length ? r.interpretation.notCounted.map((n) => `${esc(n.input)} (${esc(n.why)})`).join('; ') : 'none; every input in the recipe is counted'}.</p>
<p>Not priced: ${r.notPriced.length ? r.notPriced.map((n) => `${esc(n.input)} (${esc(n.why)})`).join('; ') : 'none; every input has a price or a rate'}.</p>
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
export interface CatalogueEntry { id: string; title: string; about: string; formats: string[]; ready: boolean; needs: string[]; productId?: string; warnings?: string[]; stateable?: boolean; verdict?: 'passes' | 'warns' | 'fails'; /** Where what it needs is put right. */ fix?: { label: string; href: string } }

/**
 * V2 sprint, R11: the ratings, the ISO 14067 report and the EPD draft of a product. Each previews on the page and then
 * exports; it needs a product that can be computed with some carbon in it, and the EPD at least one catalogue factor.
 */
function draftEntries(p: Product, computed: { res: ProductResult; held: string | null } | string): CatalogueEntry[] {
  // Nothing counted is put right in Library, where a factor is found for each bought item; anything else on the product.
  const none = typeof computed !== 'string' && !carrying(computed.res).length
  const fix = none ? { label: 'Find factors in Library', href: '/w/library' } : typeof computed !== 'string' && computed.held?.startsWith('Not ready') ? gapsOf(p.id) : { label: 'Open the product', href: `/w/products/${p.id}` }
  const need = typeof computed === 'string' ? `it cannot be computed: ${computed}` : computed.held ?? (carrying(computed.res).length ? null : 'a carbon factor for at least one of its inputs')
  const epd = need ?? (typeof computed !== 'string' && datasetsOf(computed.res).length ? null : 'an input with a catalogue factor: a carbon figure alone gives no other result')
  const entry = (id: string, title: string, about: string, n: string | null): CatalogueEntry => ({ id: `${id}:${p.id}`, productId: p.id, title: `${p.name}: ${title}`, about, formats: ['html', 'pdf'], ready: !n, needs: n ? [n] : [], ...(n ? { fix } : {}) })
  return [
    entry('quality', 'data quality ratings', 'How well the data behind each input fit the product: technology, place and time, by the PACT methodology', need),
    entry('iso14067', 'ISO carbon footprint report', 'The carbon footprint by the items ISO 14067 asks for, each stated or marked not stated; not certified or verified', need),
    entry('epd', 'EPD draft', 'The results EN 15804+A2 asks for, by stage; a draft, not verified, for your own use', epd),
  ]
}

/** Where a product's uncounted parts are filled. */
const gapsOf = (id: string) => ({ label: 'Fill the gaps', href: `/w/products/${id}?tab=weight` })

export function reportCatalogue(ws: Workspace): CatalogueEntry[] {
  const out: CatalogueEntry[] = []
  for (const p of ws.products) {
    // A product that cannot be computed is listed with why, not ready; the catalogue goes on.
    const why = savedOrWhy(p).why
    if (why) {
      out.push({ id: `product:${p.id}`, productId: p.id, title: `${p.name}: screening LCA and cost`, about: 'Goal and scope, inventory, every impact category and interpretation (ISO 14044 section 5 order); a screening LCA, not verified', formats: ['html', 'pdf', 'pptx', 'csv', 'json'], ready: false, needs: [`it cannot be computed: ${why}`] }, ...draftEntries(p, why))
      continue
    }
    // CHK-1: the product's verdict. One that fails is not ready and nothing can be stated past it; TR-1: one with inputs
    // left out is not ready until the person states the share and why when downloading. Its warnings show beside it.
    const verdict = productCheck(ws, p)
    const leftNeed = reportNeeds(ws, p.id)
    const warns = verdict.findings.filter((f) => f.verdict === 'warns').map((f) => f.short)
    out.push({ id: `product:${p.id}`, productId: p.id, title: `${p.name}: screening LCA and cost`, about: 'Goal and scope, inventory, every impact category and interpretation (ISO 14044 section 5 order); a screening LCA, not verified', formats: ['html', 'pdf', 'pptx', 'csv', 'json'], ready: !leftNeed, needs: leftNeed ? [leftNeed] : [], stateable: !!leftNeed && verdict.showNumber, verdict: verdict.verdict, ...(leftNeed?.startsWith('Not ready') ? { fix: gapsOf(p.id) } : {}), ...(warns.length ? { warnings: warns } : {}) })
    // What only the person can state at export (fossil carbon, the standards, the IPCC report) is asked there; what the
    // records lack (mass) blocks; inputs left out and a missing code make it not ready, stated at export (TR-1, TR-5).
    const pact = safe(() => pactFootprint(ws, p.id, { fossilCarbonContent: '0', crossSectoralStandards: ['ISO14067'], ipccCharacterizationFactors: ['AR6'] }))
    const STATED_AT_EXPORT = ['exemptedWhy', 'productCode']
    const needs = pact ? pact.needs.filter((n) => !['fossilCarbonContent', 'crossSectoralStandards', 'ipccCharacterizationFactors', 'exemptedWhy'].includes(n.field)) : []
    const blocking = pact ? needs.filter((n) => !STATED_AT_EXPORT.includes(n.field)).map((n) => n.why) : ['the product cannot be evaluated']
    out.push({ id: `pact:${p.id}`, productId: p.id, title: `${p.name}: PACT v${PACT_SPEC.version} footprint`, about: 'The product footprint a customer\'s system reads (PACT data exchange), and the same as a PDF for the person who receives it; asks what only you can state', formats: ['json', 'pdf'], ready: needs.length === 0 && !!pact, needs: pact ? needs.map((n) => n.why) : blocking, stateable: !!pact && blocking.length === 0 && needs.length > 0, ...(needs.some((n) => n.why.startsWith('Not ready')) ? { fix: gapsOf(p.id) } : {}) })
    out.push(...draftEntries(p, { res: productAnswer({ ...p, draft: [] }).saved, held: withheld(verdict, 'carbon')?.said ?? null }))
  }
  // R4: cost per product (Excel), every product that can be computed, for the plant's own accountant.
  const computable = ws.products.filter((p) => !savedOrWhy(p).why)
  out.push({ id: 'cost', title: 'Cost per product (Excel)', about: "Each product's cost and carbon a piece, by step and input, with every rate, price and factor and its source; for the plant's accountant", formats: ['xlsx'], ready: computable.length > 0, needs: computable.length ? [] : ['a product with its steps and parts'] })
  const site = safe(() => siteAnswer(ws))
  // CHK-1: the site's verdict, as Site and Readiness give it. A failing finding makes it not ready (no grid region while
  // its electricity is not counted; the same bill twice); a warning (the US average, days no bill covers, periods that
  // overlap) leaves it ready, with the warning.
  const sv = site ? site.check : null
  const fails = sv ? sv.findings.filter((f) => f.verdict === 'fails' && !(f.check === 'region' && site!.emissions.status.scope2Location.counted !== false)) : []
  const siteWarns = sv ? sv.findings.filter((f) => f.verdict === 'warns').map((f) => f.said) : []
  out.push({ id: 'site', title: 'Site: emissions, energy and cost', about: 'Scope 1 and 2 (location and market), energy by carrier, cost per unit, coverage', formats: ['json', 'csv'], ready: !!site && !fails.length, needs: site ? fails.map((f) => f.said) : ['the site\'s utility bills (drop them, or an energy assessment, on Records and post them)'], ...(sv ? { verdict: fails.length ? 'fails' : sv.verdict === 'fails' ? 'warns' : sv.verdict } : {}), ...(siteWarns.length ? { warnings: siteWarns } : {}) })
  const plan = safe(() => planAnswer(ws))
  out.push({ id: 'plan', title: 'Plan: changes, cost and savings', about: 'Every option with its status, payback, carbon and the budget choice', formats: ['json', 'csv'], ready: !!plan && plan.options.length > 0, needs: plan && plan.options.length ? [] : ['a change on Plan (add one there, or drop an energy assessment on Records)'] })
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
