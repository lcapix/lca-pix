/**
 * V2 sprint, R11c: the results EN 15804+A2 asks an environmental declaration to give, as far as this product's records
 * reach, by stage. A draft for the company's own use: every page says "Draft, not verified", and it names no programme,
 * number or verifier, because there is none.
 *
 * Each figure is the product page's own reading by EN 15804+A2 (lib/workspace/method-view.ts) over the inputs of one
 * stage, so the stages add up to the page's figure. What is not worked out reads "not declared", never 0: a stage with
 * nothing on record, an indicator no factor is loaded for, and one in which not one emission has a factor.
 *
 * The indicators and stages were read from published declarations (IBU's EPD for a hybrid powder coating, and EPD
 * International's EPD-IES-0012758), which are named with their addresses in docs/testing/v2-sprint/T5.md.
 */
import Decimal from 'decimal.js'
import type { ReportDocument } from '@/lib/reports/document'
import { num, sig } from '@/lib/reports/pdf'
import { sourceWords } from '@/lib/ui/format'
import { unitWords } from '@/lib/intake/rules'
import type { ProductResult } from '@/lib/model/types'
import { carbonWhy, leaves, named, withoutMoney } from './leaves'
import { methodView, type MethodValues, type MethodView, usesOf } from './method-view'
import { shareSaid, weightNotKnown } from './iso14067'
import { latestModel, productAnswer, productById } from './products'
import { productQuality } from './quality'
import { boundaryWords, carbonLeftOut, productReport, uncountedShare } from './reports'
import { stageOf, STAGES, type Stage } from './stages'
import type { Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)
export const EPD_MARK = 'Draft, not verified'
export const NOT_DECLARED = 'not declared'

/** Every indicator of EN 15804+A2. `from`: the category of our EN 15804+A2 reading; null: not worked out by the app. */
export interface Indicator { code: string; name: string; unit: string; group: string; from: string | null; why?: string }
const G = { core: 'Environmental impacts', more: 'Further environmental impacts', use: 'Use of resources', waste: 'Waste', out: 'What leaves for another use', carbon: 'Carbon from plants held at the gate' }
const NO_FLOWS = 'the app does not add this up yet'
export const EPD_INDICATORS: Indicator[] = ([
  ['GWP-total', 'Climate change, total', 'kg CO2e', G.core, 'gwp'], ['GWP-fossil', 'Climate change, fossil', 'kg CO2e', G.core, 'gwp_fossil'], ['GWP-biogenic', 'Climate change, from plants', 'kg CO2e', G.core, 'gwp_biogenic'],
  ['GWP-luluc', 'Climate change, use of land', 'kg CO2e', G.core, 'gwp_luluc'], ['ODP', 'Ozone depletion', 'kg CFC-11 eq', G.core, 'odp'], ['AP', 'Acidification', 'mol H+ eq', G.core, 'acid'],
  ['EP-freshwater', 'Eutrophication, freshwater', 'kg P eq', G.core, 'eutro_fresh'], ['EP-marine', 'Eutrophication, marine', 'kg N eq', G.core, 'eutro_marine'], ['EP-terrestrial', 'Eutrophication, land', 'mol N eq', G.core, 'eutro_land'],
  ['POCP', 'Photochemical ozone formation', 'kg NMVOC eq', G.core, 'smog'], ['ADP-minerals&metals', 'Resource use, minerals and metals', 'kg Sb eq', G.core, 'mineral'], ['ADP-fossil', 'Resource use, fossils', 'MJ', G.core, 'fossil'],
  ['WDP', 'Water use', 'm3 water eq', G.core, 'water'],
  ['PM', 'Particulate matter', 'disease inc.', G.more, 'pm'], ['IRP', 'Ionising radiation', 'kBq U-235 eq', G.more, 'ir'], ['ETP-fw', 'Ecotoxicity, freshwater', 'CTUe', G.more, 'ecotox'],
  ['HTP-c', 'Human toxicity, cancer', 'CTUh', G.more, null, 'its factors are not loaded'], ['HTP-nc', 'Human toxicity, non-cancer', 'CTUh', G.more, 'hh_noncancer'], ['SQP', 'Land use', 'points', G.more, 'land'],
  ['PERE', 'Renewable energy used as energy', 'MJ', G.use, null], ['PERM', 'Renewable energy held in the materials', 'MJ', G.use, null], ['PERT', 'Renewable energy, total', 'MJ', G.use, null],
  ['PENRE', 'Other energy used as energy', 'MJ', G.use, null], ['PENRM', 'Other energy held in the materials', 'MJ', G.use, null], ['PENRT', 'Other energy, total', 'MJ', G.use, null],
  ['SM', 'Recycled and reused material', 'kg', G.use, null], ['RSF', 'Renewable fuels made from waste', 'MJ', G.use, null], ['NRSF', 'Other fuels made from waste', 'MJ', G.use, null], ['FW', 'Fresh water used', 'm3', G.use, null],
  ['HWD', 'Hazardous waste', 'kg', G.waste, null], ['NHWD', 'Other waste', 'kg', G.waste, null], ['RWD', 'Radioactive waste', 'kg', G.waste, null],
  ['CRU', 'Parts for reuse', 'kg', G.out, null], ['MFR', 'Material for recycling', 'kg', G.out, null], ['MER', 'Material to burn for energy', 'kg', G.out, null], ['EEE', 'Electricity sent out', 'MJ', G.out, null], ['EET', 'Heat sent out', 'MJ', G.out, null],
  ['Product', 'Carbon from plants in the product', 'kg C', G.carbon, null], ['Packaging', 'Carbon from plants in its packaging', 'kg C', G.carbon, null],
] as Array<[string, string, string, string, string | null, string?]>).map(([code, name, unit, group, from, why]) => ({ code, name, unit, group, from, ...(from ? {} : { why: why ?? NO_FLOWS }) }))

/** The stages EN 15804+A2 names after the plant's gate: none is worked out. */
const LATER: Array<[string, string]> = [
  ['A4', 'Transport to where it is used'], ['A5', 'Fitting it'], ['B1', 'Use'], ['B2', 'Maintenance'], ['B3', 'Repair'], ['B4', 'Replacement'], ['B5', 'Refurbishment'], ['B6', 'Energy it uses'], ['B7', 'Water it uses'],
  ['C1', 'Taking it down'], ['C2', 'Transport of the waste'], ['C3', 'Treating the waste'], ['C4', 'Disposal'], ['D', 'What reuse and recycling could save later'],
]

export interface EpdStage { id: Stage; words: string; view: MethodView | null; why: string | null; counted: string[]; without: string[]; missing: string[]; /** Why each of `missing` is not counted, in the same order. */ whys: string[] }
export interface EpdRow extends Indicator { values: Record<Stage, string | null>; total: string | null; reason: string | null }

const noFactorFor = (why: string) => !why || /^no (carbon )?factor\b/.test(why)
/** "1 with no factor, 2 with no amount on record": why inputs are not counted, never one reason given for all (T6-closed-file-3.md). */
const whysSaid = (whys: string[]) => {
  const none = whys.filter((w) => /^quantity not known/.test(w)).length, factor = whys.filter(noFactorFor).length, load = whys.filter((w) => /^tonne-km not worked out/.test(w)).length, unit = whys.length - none - factor - load
  return [[factor, 'with no factor'], [none, 'with no amount on record'], [unit, `with an amount ${unit === 1 ? 'its factor' : 'their factors'} cannot use`], [load, 'carrying a load whose weight is not known']].filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(', ')
}

/** Each stage read alone, and the page's own reading of the whole. */
export function epdRows(res: ProductResult, model: Parameters<typeof stageOf>[0], values: MethodValues): { stages: EpdStage[]; rows: EpdRow[]; whole: MethodView } {
  const whole = methodView(res, 'EN 15804+A2', values), uses = usesOf(res), lines = leaves(res)
  const stages = STAGES.map((s): EpdStage => {
    const here = uses.filter((u) => stageOf(model, u) === s.id), has = here.filter((u) => u.dataset && u.quantity && values.has(u.dataset))
    // Inputs, not names: two parts that share a name are two.
    const without = here.filter((u) => u.carbon && !has.includes(u)).map((u) => (u.site ? "the share of the site's bills" : u.label))
    const lost = lines.filter(({ i }) => stageOf(model, i) === s.id && i.kg == null), missing = lost.map((l) => named(l.i.label, l.path)), whys = lost.map((l) => carbonWhy(l.i))
    const view = has.length ? methodView(res, 'EN 15804+A2', values, (u) => stageOf(model, u) === s.id) : null
    return { id: s.id, words: s.words, view, counted: has.map((u) => u.label), without, missing, whys, why: view ? null : without.length ? `${without.length === 1 ? `${without[0]} has` : `${without.length} inputs have`} a carbon figure only` : missing.length ? (whys.every(noFactorFor) ? 'nothing in it has a factor' : `none of its inputs is counted (${whysSaid(whys)})`) : 'nothing is on record' }
  })
  const at = (v: MethodView | null, c: string | null) => (v && c ? v.categories.find((x) => x.code === c)?.value ?? null : null)
  const rows = EPD_INDICATORS.map((x): EpdRow => {
    const total = at(whole, x.from)
    return { ...x, values: Object.fromEntries(stages.map((s) => [s.id, at(s.view, x.from)])) as Record<Stage, string | null>, total, reason: total != null ? null : x.why ?? 'none of the emissions in the source data has a factor for it' }
  })
  return { stages, rows, whole }
}

export function epdDraft(ws: Workspace, productId: string, o: { values: MethodValues; asOf: string }): { document: ReportDocument; stages: EpdStage[]; rows: EpdRow[]; whole: MethodView } {
  const p = productById(ws, productId), res = withoutMoney(productAnswer({ ...p, draft: [] }, o.asOf).saved), model = latestModel(p), v = p.versions[p.versions.length - 1]
  const { stages, rows, whole } = epdRows(res, model, o.values)
  const r = productReport(ws, productId, o.asOf), q = productQuality(ws, p, res, model, o.asOf), left = carbonLeftOut(res), share = left.length ? uncountedShare(res) : null
  const unit = unitWords(res.unit) ?? res.unit, code = model.items[p.itemId]?.code, declared = stages.filter((s) => s.view)
  const only = [...new Set(stages.flatMap((s) => s.without))]
  const shown = (x: string | null) => (x == null ? NOT_DECLARED : sig(x)), groups = [...new Set(EPD_INDICATORS.map((x) => x.group))]
  const names = (xs: string[], most = 4) => `${xs.slice(0, most).join(', ')}${xs.length > most ? ` and ${xs.length - most} more` : ''}`
  const reasons = new Map<string, string[]>()
  for (const x of rows) if (x.reason) reasons.set(x.reason, [...(reasons.get(x.reason) ?? []), x.code])
  const partly = rows.filter((x) => x.total != null && declared.some((s) => x.values[s.id] == null))
  const warned = whole.categories.filter((c) => c.warn && c.value != null)
  const factors = new Map<string, string>()
  for (const { i } of leaves(res)) if (i.factor && i.kg != null && !D(i.kg).isZero()) factors.set(i.factor.source.label, sourceWords(i.factor.source) ?? i.factor.source.label)
  const document: ReportDocument = {
    title: `${p.name}: EPD draft`, eyebrow: `${EPD_MARK}. Results by EN 15804+A2`, company: ws.company.name, mark: `${EPD_MARK}. This is not an environmental product declaration.`,
    footer: `${EPD_MARK}. ${ws.company.name}, ${o.asOf}. ${p.name}: EPD draft`,
    lede: `${ws.company.name}. Worked out by LCAPIX on ${o.asOf} from the company's own records and published averages, for the company's own use. No programme has registered it and nobody independent has checked it, so it must not be handed on as a declaration.`,
    blocks: [
      { kind: 'stats', items: [
        { value: whole.categories[0].value == null ? NOT_DECLARED : `${sig(whole.categories[0].value)} kg CO2e`, label: `climate change, total, for one ${unit}${whole.beside ? ` (${whole.beside})` : ''}` },
        { value: `${declared.length} of 17`, label: `stages declared${declared.length ? `: ${declared.map((s) => s.id).join(', ')}` : ''}` },
        { value: `${rows.filter((x) => x.total != null).length} of ${rows.length}`, label: 'indicators declared' },
      ] },
      ...(r.simulated ? [{ kind: 'p' as const, text: r.simulated, tone: 'warn' as const }] : []),
      { kind: 'h', text: 'The product' },
      { kind: 'kv', rows: [
        ['Company', ws.company.name], ['Product', `${p.name}${code ? `, code ${code}` : ''}`],
        ['Declared unit', `One ${unit}${r.impact.massKg && D(r.impact.massKg).gt(0) ? `, weighing ${num(r.impact.massKg, 3)} kg${r.impact.massFrom === 'parts' ? ', as its parts weigh' : ''}` : `. ${weightNotKnown(res, model)}`}`],
        ['Version', `Version ${v.version}, saved on ${v.savedAt.slice(0, 10)}`], ['What is counted', boundaryWords(p.name, model, res)],
        ['Product rules', 'None chosen. A declaration has to follow the rules written for its kind of product.'],
        ['Not counted', left.length ? `${left.length} input${left.every((i) => noFactorFor(i.why)) ? `${left.length === 1 ? ' has' : 's have'} no factor` : `${left.length === 1 ? ' is' : 's are'} not counted (${whysSaid(left.map((i) => i.why))})`}: ${names(left.map((i) => (i.under ? `${i.label} (in ${i.under})` : i.label)))}. ${shareSaid(share!)}` : 'Nothing: every input in the recipe has a carbon figure.'],
        ...(only.length ? [['Carbon figure only', `${names(only)}: ${sig(whole.outside!.kg)} kg CO2e, not in any figure below, because ${only.length === 1 ? 'its source gives' : 'their sources give'} no results by EN 15804+A2.`] as [string, string]] : []),
      ] },
      { kind: 'h', text: 'Stages' },
      { kind: 'table', head: ['Stage', '', 'State'], widths: [40, 170, 290], rows: [
        ...stages.map((s) => [s.id, s.words, s.view ? `Declared. ${s.counted.length} input${s.counted.length === 1 ? '' : 's'} counted${!s.missing.length ? '' : s.whys.every(noFactorFor) ? `, ${s.missing.length} with no factor` : `, ${s.missing.length} not counted (${whysSaid(s.whys)})`}${s.without.length ? `, ${s.without.length} with a carbon figure only` : ''}.` : `Not declared: ${s.why}.`]),
        ...LATER.map(([id, words]) => [id, words, 'Not declared: not worked out.']),
      ] },
      ...groups.flatMap((g) => [
        { kind: 'h' as const, text: `${g}, for one ${unit}` },
        { kind: 'table' as const, head: ['Indicator', '', 'Unit', 'A1', 'A2', 'A3', 'Total'], widths: [72, 128, 62, 58, 58, 58, 64], right: [3, 4, 5, 6], rows: rows.filter((x) => x.group === g).map((x) => [x.code, `${x.name}${whole.categories.find((c) => c.code === x.from)?.warn && x.total != null ? ' *' : ''}`, x.unit, shown(x.values.A1), shown(x.values.A2), shown(x.values.A3), shown(x.total)]) },
      ]),
      ...warned.map((c) => ({ kind: 'p' as const, text: `* ${c.label}: ${c.warn}`, tone: 'warn' as const })),
      { kind: 'h', text: 'Reading the results' },
      ...(declared.length ? [{ kind: 'p' as const, text: `The total is ${declared.map((s) => s.id).join(' + ')}, the ${declared.length === 1 ? 'one stage' : 'stages'} declared, by the indicators of this standard. The product's own page shows the same total when EN 15804+A2 is chosen under Results. The carbon figure at the top of that page is read by another method, so it can differ.` }] : []),
      { kind: 'p', text: '"Not declared" means the figure is not known. It is never zero.' },
      ...[...reasons].map(([why, codes]) => ({ kind: 'p' as const, text: `Not declared, as ${why}: ${codes.join(', ')}.` })),
      ...(partly.length ? [{ kind: 'p' as const, text: `Not declared in one stage because none of that stage's emissions has a factor for it, so it adds nothing to the total: ${partly.map((x) => `${x.code} (${declared.filter((s) => x.values[s.id] == null).map((s) => s.id).join(', ')})`).join(', ')}.` }] : []),
      { kind: 'p', text: 'Read the figures for resource use, water, toxicity and land with care: they are very uncertain, or there is little experience with them.' },
      { kind: 'p', text: `${whole.inNone.toLocaleString('en-US')} of the ${whole.emissions.toLocaleString('en-US')} emissions and resources in the source data have no factor in any of these indicators, and count for nothing.` },
      { kind: 'p', text: q.said },
      { kind: 'h', text: 'Where the figures come from' },
      { kind: 'p', text: `Factors: ${whole.version}. ${whole.publisher}. Climate at ${whole.climateAt}.${whole.note ? ` ${whole.note}` : ''}${whole.acknowledgement ? ` ${whole.acknowledgement}.` : ''}`, tone: 'muted' },
      ...(factors.size ? [{ kind: 'table' as const, head: ['Source of an input'], widths: [500], rows: [...factors.values()].map((x) => [x]) }] : []),
      { kind: 'h', text: 'Before it could be a declaration' },
      { kind: 'p', text: 'It would need: the rules for its kind of product; the stages and indicators above that are not declared, where those rules ask for them; figures for every input; a check by an independent verifier; and registration with a programme.' },
    ],
  }
  return { document, stages, rows, whole }
}
