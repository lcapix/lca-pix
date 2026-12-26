/**
 * V2 sprint, R11b: a product's carbon footprint laid out by the items ISO 14067 asks a report to state. The standard is
 * sold and its text was not used: the list below was put together from three open sources and is in our own words, each
 * item with the place it was read from. Every item is either answered from the records or reads "Not stated", with why.
 * It is not a certified or verified study, and it does not say the standard is met; the report says both.
 *
 * The total is the product page's own figure. Fossil, plant and land carbon come from another list of factors (EN
 * 15804+A2's, also at IPCC AR6), so they stand in a table of their own and are never added to the total.
 */
import Decimal from 'decimal.js'
import type { ReportDocument } from '@/lib/reports/document'
import { num, sig } from '@/lib/reports/pdf'
import { CARBON_METHOD } from '@/lib/model/impacts'
import { sourceWords, stepName } from '@/lib/ui/format'
import { unitWords } from '@/lib/intake/rules'
import { isPiece, itemOf } from '@/lib/model/engine'
import type { ProductResult } from '@/lib/model/types'
import { unitFamily } from '@/lib/units'
import { SHARE_OPERATION } from './canvas'
import { carrying, leaves, named, withoutMoney } from './leaves'
import type { MethodView } from './method-view'
import { latestModel, productAnswer, productById } from './products'
import { INDICATORS, pcfPeriod, productQuality, whereMade } from './quality'
import { boundaryWords, carbonLeftOut, notInRecipe, simulatedSaid, productPrimaryShare, productReport, reportsOf, secondarySources, siteBillsOutside, SITE_BILLS_OUTSIDE, uncountedShare } from './reports'
import { stageOf, STAGES } from './stages'
import type { Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)

/** Where the list was read. The standard's own text is not among them. */
export const ISO_SOURCES = {
  G: { name: 'GHG Protocol Product Standard (WRI and WBCSD, 2011)', short: 'GHG Protocol', url: 'https://ghgprotocol.org/product-standard' },
  P: { name: 'PACT Methodology 3.0 (WBCSD, 2025)', short: 'PACT 3.0', url: 'https://docs.carbon-transparency.org' },
  E: { name: "Annex E, the report template of the European Commission's Product Environmental Footprint method (JRC, 2019)", short: 'PEF Annex', url: 'https://eplca.jrc.ec.europa.eu/permalink/PEF_method.pdf' },
} as const

export interface IsoItem { id: string; group: string; item: string; sources: string }
/** The 43 items (docs/testing/v2-sprint/T6-iso14067-items.csv, written before this file). */
export const ISO_ITEMS: IsoItem[] = ([
  ['About the study', [
    ['company', 'The company that made the footprint', 'G13.2;E.2'], ['contact', 'Who to ask about it', 'G13.2'], ['product', 'The product: its name and what it is', 'G13.2;E.2'],
    ['purpose', 'Why it was made and who it is for', 'E.3'], ['date', 'The date and the version', 'G13.2;E.2'], ['earlier', 'Earlier versions and what changed in the method', 'G13.2'],
    ['standards', 'The methods and standards followed', 'P-T14;E.2'], ['rules', 'Rules written for this kind of product', 'G13.2;P-T14'],
  ]],
  ['What was measured', [
    ['unit', 'The unit the footprint is for', 'G13.2;E.4.1;P3.2.4'], ['flow', 'How much product makes up that unit', 'G13.2;E.4.1'], ['boundary', 'Where the count starts and stops', 'G13.2;E.4.2;P-T14'],
    ['stages', 'The life cycle stages and what is in each', 'G13.2;E.4.2'], ['excluded', 'What is left out and why', 'G13.2;E.4.2;P-T14'], ['cutoff', 'The cut-off rule and how much falls under it', 'E.5.4;P3.3.1.2'],
    ['period', 'The time the data stand for', 'G13.2;P3.2.3'], ['place', 'Where the product is made', 'E.2;P3.2.3'],
  ]],
  ['How it was worked out', [
    ['steps', 'The steps and inputs counted', 'G13.2;E.5.4'], ['data', 'Where the data come from', 'G13.2;E.5.4;P-T14'], ['primary', "How much rests on the company's or its suppliers' own data", 'P4.2.2;P-T14'],
    ['quality', 'How good the data are', 'G13.2;E.5.5;P4.2.3'], ['gases', 'Which greenhouse gases are counted', 'G13.2'], ['gwp', 'The warming factors used and their source', 'G13.2;P-T14'],
    ['allocation', 'How shared work and by-products are divided', 'G13.2;E.5.3'], ['recycling', 'How recycling is counted', 'G13.2;E.5.2'], ['electricity', 'How electricity is counted', 'E.5.2;P3.3.2.3'],
    ['timing', 'When the gases are released and any discount for later ones', 'G11.2'], ['use', 'What is assumed about use', 'G13.2;E.5.2'], ['end', 'What is assumed about the end of its life', 'G13.2;E.5.2'],
  ]],
  ['Results', [
    ['total', 'The footprint for one unit', 'G13.2'], ['bystage', "Each stage's kilograms and share of the total", 'G13.2'], ['fossil', 'Fossil carbon on its own', 'G13.2;E.6;P-schema'],
    ['biogenic', 'Carbon from plants on its own: given off and taken up', 'G13.2;E.6;P-schema'], ['landuse', 'Change in the use of land on its own', 'G13.2;E.6;P-schema'], ['aircraft', 'Air freight on its own', 'P3.3.2.1;P-schema'],
    ['content', 'Carbon from plants held in the product', 'G13.2;E.4.4;P-schema'], ['removals', 'Carbon captured and stored', 'G13.2;P-schema'], ['offsets', 'That offsets and avoided emissions are not in the figure', 'G11.2'],
  ]],
  ['Reading the results', [
    ['main', 'What matters most', 'E.7'], ['sensitivity', 'How far the figure could move', 'G13.2;E.5.4'], ['choices', 'The choices and assumptions made', 'G13.2;E.4.5'],
    ['limits', 'The limits: one impact only and what is not counted', 'G13.2;E.7'], ['compare', 'That it is not for comparing products', 'G13.2'],
  ]],
  ['Review', [['review', 'Whether anyone independent has checked it', 'G13.2;E.8;P4.3']]],
] as Array<[string, string[][]]>).flatMap(([group, items]) => items.map(([id, item, sources]) => ({ id, group, item, sources })))

/** "G13.2;P-T14" as a reader looks it up: "GHG Protocol 13.2; PACT 3.0 Table 14". */
export const isoSourceWords = (codes: string): string => codes.split(';').map((c) => {
  const s = ISO_SOURCES[c[0] as keyof typeof ISO_SOURCES], at = c.slice(1).replace(/^-/, '')
  return `${s.short} ${at === 'schema' ? 'data model' : at.startsWith('T') ? `Table ${at.slice(1)}` : c[0] === 'E' ? `E${at}` : at}`
}).join('; ')

/** What only a person knows, typed for this report alone and not saved. What is not typed is read from the product (R11b). */
export interface IsoStated { contact?: string; purpose?: string }
/** What the product's page works out beside its footprint (lib/workspace/modelling.ts), when it was asked for. */
export interface IsoBeside { afterUse?: { carbon: string | null; why?: string | null; kg: Record<string, string>; total: string; parts: Array<{ goes: unknown[] | null }> } | null; scenarios?: Array<{ name: string; carbon: string | null }> }
export interface IsoFix { label: string; href: string }
export interface IsoAnswer extends IsoItem { stated: boolean; said: string; fix?: IsoFix }

export const NOT_STATED = 'Not stated'
const listed = (xs: string[], most = 5) => `${xs.slice(0, most).join(', ')}${xs.length > most ? ` and ${xs.length - most} more` : ''}`
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
const end = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`)

export function isoAnswers(ws: Workspace, productId: string, o: { en: MethodView; stated?: IsoStated; beside?: IsoBeside; asOf: string }): { items: IsoAnswer[]; res: ProductResult } {
  const p = productById(ws, productId), res = withoutMoney(productAnswer({ ...p, draft: [] }, o.asOf).saved), model = latestModel(p), v = p.versions[p.versions.length - 1]
  const recipe = model.recipes[res.recipeId], product = { label: 'Open the product', href: `/w/products/${p.id}` }
  const r = productReport(ws, productId, o.asOf), gs = r.goalAndScope, unit = unitWords(res.unit) ?? res.unit, one = `one ${isPiece(res.unit) ? '' : `${unit} of `}${p.name}`
  const q = productQuality(ws, p, res, model, o.asOf), site = whereMade(ws, p), period = pcfPeriod(p, res, recipe, o.asOf)
  const counted = carrying(res), left = carbonLeftOut(res), share = left.length ? uncountedShare(res) : null
  const code = model.items[p.itemId]?.code
  const weight = r.impact.massKg && D(r.impact.massKg).gt(0) ? `${num(r.impact.massKg, 3)} kg${r.impact.massFrom === 'parts' ? ', as its parts weigh' : ''}` : null
  const en = (c: string) => o.en.categories.find((x) => x.code === c)?.value ?? null
  const splitNote = `From another list of factors than the total (EN 15804+A2's, IPCC AR6), so it is not a part of the total to add up.${o.en.outside ? ` Not in it: ${o.en.outside.what}, ${sig(o.en.outside.kg)} kg.` : ''}`
  const split = (c: string, none: string) => (en(c) == null ? null : { said: `${none}${sig(en(c))} kg CO2e. ${splitNote}` })
  const legs = leaves(res).filter(({ i }) => stageOf(model, i) === 'A2'), byAir = legs.filter(({ i }) => /aircraft|air ?freight|by air\b/i.test(`${i.label} ${i.factor?.source.label ?? ''}`))
  const coSteps = [...res.operations].filter((x) => x.coProducts)
  const absent = notInRecipe(model, res), outside = siteBillsOutside(model, res)
  const stages = STAGES.map((s) => { const of = leaves(res).filter(({ i }) => stageOf(model, i) === s.id); return { ...s, n: of.filter(({ i }) => i.kg != null && !D(i.kg).isZero()).length, not: of.filter(({ i }) => i.kg == null).length } })
  const standIns = counted.filter(({ i }) => i.factor?.rule === 'proxy').length
  const ipcc = reportsOf(res)
  const au = o.beside?.afterUse, treated = au && au.parts.some((x) => x.goes) ? au : null
  const moves = (o.beside?.scenarios ?? []).filter((s) => s.carbon != null)
  const region = site.state ? `${site.state.slice(3)}, United States` : site.country ? `${site.country === 'US' ? 'The United States' : site.country}${site.grid ? `, on the ${site.grid} electricity grid` : ''}. The state or province is not on record` : null

  // R11b: what was typed for this report alone, or else what is saved with the product. A blank typed for it says nothing.
  const person = (k: 'contact' | 'purpose'): { words: string; how: string } | null => {
    const typed = o.stated?.[k], words = (typed ?? p.reportWords?.[k] ?? '').trim()
    return words ? { words, how: typed != null ? 'as typed when this report was made' : 'as saved with the product' } : null
  }
  const contact = person('contact'), purpose = person('purpose')
  type Said = { said: string } | { missing: string; fix?: IsoFix }
  const answers: Record<string, () => Said> = {
    company: () => ({ said: ws.company.name }),
    contact: () => (contact ? { said: `${contact.words}, ${contact.how}.` } : { missing: 'No contact was given when this report was made.' }),
    product: () => ({ said: `${p.name}${code ? `, code ${code}` : ''}. Made of ${count(new Set([...leaves(res).map(({ i }) => i).filter((i) => i.kg == null || !D(i.kg).isZero()), ...res.unallocated].map((i) => i.itemId)).size, 'different input')}${weight ? `. It weighs ${weight}` : ''}.` }),
    purpose: () => (purpose ? { said: `${end(purpose.words)} A${purpose.how.slice(1)}.` } : { missing: 'Nobody said what it is for when this report was made.' }),
    date: () => ({ said: `Worked out on ${o.asOf} from version ${v.version} of the product, saved on ${v.savedAt.slice(0, 10)}.` }),
    earlier: () => ({ said: p.versions.length === 1 ? 'This is the first version, so nothing has changed.' : `${count(p.versions.length - 1, 'earlier version')}${p.versions.length > 5 ? ', of which the last four' : ''}: ${p.versions.slice(0, -1).slice(-4).map((x) => `version ${x.version}, ${x.savedAt.slice(0, 10)}${x.note ? ` (${x.note})` : ''}`).join('; ')}. The method is the one named in this report.` }),
    standards: () => ({ said: `Laid out by the items ISO 14067 asks for, as open sources describe them. Whether the standard is met was not checked. The climate factors are ${CARBON_METHOD}; the data quality scores follow the PACT Methodology 3.0.` }),
    rules: () => ({ missing: 'No product category rules were chosen or followed.' }),
    unit: () => ({ said: `One ${unit}. It is counted until it leaves the plant, so this is a declared unit and not what the product does in use.` }),
    flow: () => ({ said: `One ${unit}${weight ? `, weighing ${weight}` : `. ${weightNotKnown(res, model)}`}.` }),
    boundary: () => ({ said: boundaryWords(p.name, model, res) }),
    stages: () => ({ said: `${stages.map((s) => `${s.words} (${s.holds}): ${s.n || s.not ? `${count(s.n, 'input')} counted${s.not ? `, ${s.not} not` : ''}` : 'nothing on record'}`).join('. ')}. Delivery to the customer, use and the end of its life are not counted.` }),
    excluded: () => ({ said: [
      left.length ? `${count(left.length, 'input')} with no carbon counted, and why: ${left.slice(0, 5).map((i) => `${i.label} (${i.why})`).join('; ')}${left.length > 5 ? `; and ${left.length - 5} more, listed at the end` : ''}.` : null,
      absent.length ? `Not in the recipe: ${absent.join(', ')}.` : null, outside ? `Not in the figure: ${SITE_BILLS_OUTSIDE}.` : null,
      `Delivery, use and the end of its life are outside a footprint that stops at the plant.`,
    ].filter(Boolean).join(' ') }),
    cutoff: () => ({ said: left.length ? `No cut-off rule was used to leave anything out. ${count(left.length, 'input')} could not be counted. ${shareSaid(share!)}` : 'No cut-off rule was used. Every input in the recipe is counted.' }),
    period: () => ({ said: `${period.year ? `The footprint is for ${period.year}, the year of ${period.from === 'bills' ? "the site's bills" : 'the plant record it is built from'}.` : `The recipe took effect on ${recipe.validFrom ?? v.savedAt.slice(0, 10)}, and the footprint runs to ${period.end}.`} ${end(gs.dataPeriod)}` }),
    place: () => (region ? { said: `${region}.` } : { missing: 'Where it is made is not on record.', fix: { label: 'Say where the site is', href: '/w/site' } }),
    steps: () => ({ said: `${count(steps(res), 'step')} and ${count(counted.length, 'counted input')}, listed at the end with the carbon of each.` }),
    data: () => {
      const s = secondarySources(ws, res), own = counted.filter(({ i }) => i.factor?.rule === 'supplier').length
      return { said: `${s.length ? `Published averages: ${s.map((x) => `${x.name} (${x.version})`).join('; ')}.` : ''}${own ? ` Makers' own figures: ${count(own, 'input')}.` : ''} Each input's source is in the table at the end.`.trim() }
    },
    primary: () => ({ said: `${productPrimaryShare(ws, res, model).percent}% of the carbon, by PACT's count: an input is only counted as the company's own when both its amount and its carbon factor are.` }),
    quality: () => ({ said: `${q.said} The rules are ${q.source}.` }),
    gases: () => ({ said: `Carbon dioxide, methane, nitrous oxide and every other gas that the source data name and IPCC AR6 has a factor for. They are added up as kilograms of CO2e and not listed one by one.` }),
    gwp: () => ({ said: ipcc ? `IPCC ${ipcc.join(', ')}, over 100 years, as each source names it.` : `${CARBON_METHOD} for the catalogue's figures. Not every factor's source says which IPCC report it used, so the total may mix reports.` }),
    allocation: () => ({ said: `${end(carbonOnly(gs.allocation))}${coSteps.length ? ` ${coSteps.map((x) => `${stepName(x)} also makes something else: ${D(x.coProducts!.kept).times(100).toDecimalPlaces(1).toFixed()}% of the carbon up to there stays with this product`).join('. ')}.` : ' No step makes a second product.'} Inside a catalogue figure, its publisher's own way of sharing applies.` }),
    recycling: () => ({ said: 'No credit is taken for recycling. A recycled material counts at the factor of the figure used for it.' }),
    electricity: () => ({ said: `${end(gs.electricity)}${/^No electricity/.test(gs.electricity) ? '' : ' These are grid averages. No contract for green power is counted.'}` }),
    timing: () => ({ said: 'Every gas is counted as if released today, over 100 years. Later releases are not discounted.' }),
    use: () => ({ missing: 'Use is not worked out.' }),
    end: () => (treated ? { said: `Not in the total. Of the ${num(treated.total, 3)} kg on record for its parts, ${some(treated.kg.recycling)} is taken to be recycled, ${some(treated.kg.landfill)} to go to landfill and ${some(treated.kg.burning)} to be burned, as set on the product's page.${treated.carbon == null ? ` What treating it gives off is not known${treated.why ? `: ${treated.why}` : ''}.` : ` Treating it gives off ${sig(treated.carbon)} kg CO2e by the factors named there. EPA's are at IPCC AR4, so the two are never added.`}` } : { missing: 'What happens after use has not been set.', fix: { label: 'Say where it goes after use', href: product.href } }),
    total: () => ({ said: `${kilos(res.kg)} kg CO2e for ${one}.` }),
    bystage: () => ({ said: `${stageRows(res, model).map((s) => `${s.words}: ${s.kg == null ? (s.not ? `not known, as ${s.not === 1 ? 'its one input is' : `none of its ${s.not} inputs is`} not counted` : 'nothing on record') : `${kilos(s.kg)} kg, ${s.share}%`}`).join('. ')}.` }),
    fossil: () => split('gwp_fossil', '') ?? { missing: 'No input has a figure that splits it.' },
    biogenic: () => split('gwp_biogenic', 'What was given off less what was taken up: ') ?? { missing: 'No input has a figure that splits it.' },
    landuse: () => split('gwp_luluc', '') ?? { missing: 'None of the emissions in the source data is marked as coming from a change in the use of land.' },
    aircraft: () => (!legs.length ? { missing: 'No transport is on record.' } : byAir.length ? { said: `${kilos(byAir.reduce((a, l) => a.plus(D(l.i.kg ?? 0).times(l.scale)), D(0)).toFixed())} kg CO2e, in the total: ${listed(byAir.map((l) => l.i.label))}.` } : { said: legs.length === 1 ? 'The one transport leg on record is not by air.' : `None of the ${legs.length} transport legs on record is by air.` }),
    content: () => ({ missing: 'The records do not say how much of the product is carbon from plants.' }),
    removals: () => ({ said: 'None is counted. No capture or storage of carbon is worked out.' }),
    offsets: () => ({ said: 'No offsets and no avoided emissions are in the figure.' }),
    main: () => (q.rows.length ? { said: `${q.rows.slice(0, 3).map((x) => `${x.label}, ${x.share}%`).join('; ')} of the carbon counted.${left.length ? ' What is not counted could change this.' : ''}` } : { missing: 'No carbon is counted yet.' }),
    sensitivity: () => (moves.length ? { said: `Tried with ${count(moves.length, 'change')}: ${moves.slice(0, 5).map((s) => `${s.name}, ${num(s.carbon, 3)} kg`).join('; ')}, against ${num(res.kg, 3)} kg. How uncertain the source data are is not worked out.` } : { missing: 'No change has been tried, and how uncertain the source data are is not worked out.', fix: { label: 'Try a change under Scenarios', href: product.href } }),
    choices: () => ({ said: `Warming over 100 years. For each input the most specific figure on record is used: the maker's own, else an average, else a stand-in${standIns ? ` (${count(standIns, 'input')} here)` : ' (none here)'}. ${r.impact.massFrom === 'parts' ? "The product's weight is taken as its parts'. " : ''}${q.changed ? `A person changed ${count(q.changed, 'data quality score')}: ${q.rows.flatMap((x) => INDICATORS.filter((k) => x.ratings[k].said).map((k) => `${x.label}, ${k}, to ${x.ratings[k].score}`)).slice(0, 5).join('; ')}.` : 'No data quality score was changed by a person.'}` }),
    limits: () => ({ said: `Climate change only: a lower footprint can still be worse for water, air or soil. ${left.length ? `${count(left.length, 'input')} not counted, so the true figure is likely higher.` : 'Every input in the recipe is counted.'} It stops at the plant's gate.` }),
    compare: () => ({ said: "Not for comparing with another company's product: what is counted, the data and the unit may differ. Two versions of this product can be compared." }),
    review: () => ({ said: 'No. Nobody independent has reviewed, verified or certified it.' }),
  }
  const items = ISO_ITEMS.map((x): IsoAnswer => {
    const a = answers[x.id]?.() ?? { missing: 'This report has no answer for it.' }
    return 'said' in a ? { ...x, stated: true, said: a.said } : { ...x, stated: false, said: a.missing, fix: a.fix }
  })
  return { items, res }
}

/** Kilograms to three decimals. What is there but rounds to nothing says so: 0.000 would read as none. */
const kilos = (v: string) => (!D(v).isZero() && D(v).abs().lt('0.0005') ? (D(v).gt(0) ? 'under 0.001' : sig(v)) : num(v, 3))
const some = (v: string) => (D(v).isZero() ? 'none' : `${kilos(v)} kg`)
const shareOf = (x: Decimal) => (!x.isZero() && x.abs().lt('0.1') ? 'under 0.1' : x.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed())

/** Each stage's exact kilograms for one of the product and its share; together they are the total. Null: nothing on record, or none of it counted (`not`: how many of its inputs are not). */
export function stageRows(res: ProductResult, model: Parameters<typeof stageOf>[0]) {
  const total = D(res.kg)
  return STAGES.map((s) => {
    const of = carrying(res).filter(({ i }) => stageOf(model, i) === s.id)
    const kg = of.reduce((a, l) => a.plus(D(l.i.kg!).times(l.scale)), D(0))
    const not = leaves(res).filter(({ i }) => i.kg == null && stageOf(model, i) === s.id).length
    return { ...s, not, kg: of.length ? kg.toFixed() : null, share: of.length && !total.isZero() ? shareOf(kg.div(total).times(100)) : null }
  })
}

/** The inputs one by one, exact kilograms, largest first. */
/** Every step, with those of the parts made for it. The share of the site's bills is shown as one more, and is not a step. */
const steps = (r: ProductResult): number => r.operations.filter((o) => o.operationId !== SHARE_OPERATION).reduce((n, o) => n + 1 + o.inputs.reduce((m, i) => m + (i.made && i.madeQuantity != null ? steps(i.made) : 0), 0), 0)
/** Why there is no weight to say: how many of the parts have none on record, and how many have no amount to weigh. */
export const weightNotKnown = (res: ProductResult, model: Parameters<typeof itemOf>[0]) => {
  const unweighed = leaves(res).filter(({ i }) => i.kind === 'component' && unitFamily(i.unit) !== 'transport' && i.massKg == null)
  // A weight for one piece is on record, and the amount is a length: neither is missing, and one cannot weigh the other.
  const none = unweighed.filter(({ i }) => i.quantity == null).length, other = unweighed.filter(({ i }) => i.quantity != null && itemOf(model, i.itemId)?.weightKg != null).length
  const says = ([[unweighed.length - none - other, 'no weight on record'], [none, 'no amount on record'], [other, 'a weight for one and an amount in another unit']] as Array<[number, string]>).filter(([n]) => n).map(([n, what]) => `${count(n, 'part')} ${n === 1 ? 'has' : 'have'} ${what}`)
  return `What it weighs is not known${says.length ? `: ${says.length < 3 ? says.join(', and ') : `${says.slice(0, -1).join(', ')}, and ${says.at(-1)}`}` : ''}`
}
const sentence = (s: string) => s[0].toUpperCase() + s.slice(1)
/** The share left out, without what the inputs cost: the report may go outside the company. */
export const shareSaid = (s: ReturnType<typeof uncountedShare>) => `${sentence(s.percent == null ? s.why : s.said.replace(/(estimated by cost) \(.*$/, '$1; how much carbon that is, is not known'))}.`
/** How the carbon is shared, without how the cost is. */
const carbonOnly = (s: string) => s.replace(/ \(\$[\d,.]+, dollars only\)/g, '').replace(/cost by [^;]*; (?=carbon by )/g, '')

export function inputRows(res: ProductResult, model: Parameters<typeof stageOf>[0]) {
  return leaves(res).filter(({ i }) => i.kg != null && !D(i.kg).isZero()).map(({ i, scale, path }) => ({
    label: i.itemId === 'site-energy' ? "The share of the site's bills" : named(i.label, path), stage: STAGES.find((s) => s.id === stageOf(model, i))!.words,
    amount: i.quantity == null || i.itemId === 'site-energy' ? '' : ((n) => `${n} ${n !== '1' && /^(piece|pack)$/.test(i.unit) ? `${i.unit}s` : i.unit}`)(sig(D(i.quantity).times(scale).toFixed())), kg: D(i.kg!).times(scale).toFixed(), source: i.itemId === 'site-energy' ? "The site's bills, at published grid and fuel factors" : sourceWords(i.factor?.source) ?? '',
  })).sort((a, b) => D(b.kg).abs().comparedTo(D(a.kg).abs()))
}

export function isoReport(ws: Workspace, productId: string, o: { en: MethodView; stated?: IsoStated; beside?: IsoBeside; asOf: string }): { document: ReportDocument; items: IsoAnswer[]; stated: number } {
  const { items, res } = isoAnswers(ws, productId, o)
  const p = productById(ws, productId), model = latestModel(p), left = carbonLeftOut(res), share = left.length ? uncountedShare(res) : null
  const stated = items.filter((x) => x.stated).length, unit = unitWords(res.unit) ?? res.unit
  const simulated = simulatedSaid(res, ws), groups = [...new Set(ISO_ITEMS.map((x) => x.group))]
  const document: ReportDocument = {
    title: `${p.name}: product carbon footprint`, eyebrow: 'By the items ISO 14067 asks for. Not certified, not verified', company: ws.company.name, mark: null,
    footer: `Not certified, not verified. ${ws.company.name}, ${o.asOf}. ${p.name}: product carbon footprint`,
    lede: `${ws.company.name}. Worked out by LCAPIX on ${o.asOf} from the company's own records and published averages. The standard's text is sold, so this list of items was put together from three open sources and written in our own words; each item names where it was read. This is not a certified or verified study, and it does not say that the standard is met.`,
    blocks: [
      { kind: 'stats', items: [
        { value: `${kilos(res.kg)} kg CO2e`, label: `for one ${unit}, until it leaves the plant` },
        { value: `${stated} of ${items.length}`, label: 'items stated' },
        { value: !left.length ? 'All' : share!.percent == null ? 'Not known' : `${share!.percent}%`, label: !left.length ? 'its inputs have a carbon figure' : share!.percent == null ? `how much is not counted: ${count(left.length, 'input')} ${left.length === 1 ? 'has' : 'have'} no carbon figure` : `not counted: ${count(left.length, 'input')} with no carbon figure, ${/by mass/.test(share!.said) ? 'by weight' : 'by cost'}` },
      ] },
      ...(simulated ? [{ kind: 'p' as const, text: simulated, tone: 'warn' as const }] : []),
      ...(stated < items.length ? [{ kind: 'h' as const, text: 'What this report cannot state' }, { kind: 'table' as const, head: ['Item', 'Why not'], rows: items.filter((x) => !x.stated).map((x) => [x.item, x.said]), widths: [190, 310] }] : []),
      ...groups.flatMap((g) => [
        { kind: 'h' as const, text: g },
        { kind: 'table' as const, head: ['Item', 'What this report says', 'Where the item was read'], rows: items.filter((x) => x.group === g).map((x) => [x.item, x.stated ? x.said : `${NOT_STATED}. ${x.said}`, isoSourceWords(x.sources)]), widths: [115, 290, 95] },
      ]),
      { kind: 'h', text: 'Where the list of items was read' },
      ...Object.values(ISO_SOURCES).map((s) => ({ kind: 'p' as const, text: `${s.short}: ${s.name}. ${s.url}` })),
      { kind: 'h', text: 'By stage' },
      { kind: 'table', head: ['Stage', 'kg CO2e', '% of the total'], rows: [...stageRows(res, model).map((s) => [s.words, s.kg == null ? (s.not ? 'not known' : 'nothing on record') : kilos(s.kg), s.share ?? '']), ['Total', kilos(res.kg), D(res.kg).isZero() ? '' : '100']], widths: [260, 130, 110], right: [1, 2] },
      { kind: 'h', text: 'Fossil, plant and land carbon' },
      { kind: 'p', text: `By EN 15804+A2, whose list of factors is not the one behind the total: these do not add up to it.${o.en.outside ? ` They are without ${o.en.outside.what}, ${sig(o.en.outside.kg)} kg.` : ''}`, tone: 'muted' },
      { kind: 'table', head: ['Part', 'kg CO2e'], rows: (['gwp_fossil', 'gwp_biogenic', 'gwp_luluc'] as const).map((c, n) => [['Fossil', 'From plants, given off less taken up', 'Change in the use of land'][n], o.en.categories.find((x) => x.code === c)?.value == null ? NOT_STATED : sig(o.en.categories.find((x) => x.code === c)!.value)]), widths: [360, 140], right: [1] },
      { kind: 'h', text: 'Every input counted' },
      { kind: 'table', head: ['Input', 'Stage', 'Amount', 'kg CO2e', 'Source of the carbon figure'], rows: inputRows(res, model).map((x) => [x.label, x.stage, x.amount, sig(x.kg), x.source]), widths: [140, 70, 60, 55, 175], right: [2, 3] },
      ...(left.length ? [{ kind: 'h' as const, text: 'Every input not counted' }, { kind: 'table' as const, head: ['Input', 'Why'], rows: left.map((i) => [i.under ? `${i.label} (in ${i.under})` : i.label, i.why]), widths: [250, 250] }] : []),
    ],
  }
  return { document, items, stated }
}
