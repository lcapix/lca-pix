/**
 * V2 sprint, R9: what a person can do with a product's model beside its draft. Scenarios (the product as it is beside up to
 * three named lists of changes), parameters with formulas, where its kilograms go after use, and a step that makes more than
 * one thing. Pure: the rows are read and written in modelling-sql.ts. Every scenario is worked by the same engine and the
 * same changes as the draft.
 */
import Decimal from 'decimal.js'
import { applyChanges, checkModel, evaluate, isPack, isPiece, ModelError, recipeFor } from '@/lib/model/engine'
import { apportionExact, D as X } from '@/lib/forecast/changes'
import { amountOf, FormulaError, nameProblem } from '@/lib/model/formula'
import { sharesShown, splitProblem } from '@/lib/model/coproducts'
import { CARBON_METHOD, IMPACTS } from '@/lib/model/impacts'
import { productVerdict } from '@/lib/checks/verdict'
import { known } from './known'
import { unitFamily } from '@/lib/units'
import type { Change, CoProducts, Input, Model, ProductResult, Recipe } from '@/lib/model/types'
import { editor, latestModel, productAnswer, saveProductDraft, sharedPartChanges, withSiteShare } from './products'
import { WorkspaceError } from './files'
import { recordedFor } from './records'
import type { Product, Workspace } from './types'

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP })
type Dec = Decimal
const ZERO = new D(0)
const PLAIN = /^\d+(\.\d+)?$/
const short = (x: Decimal.Value) => new D(x).toDecimalPlaces(9).toFixed()

// ── What a line is called ────────────────────────────────────────────────────

/** The product's own recipe in force today, as the engine picks it. */
function ownRecipe(p: Product, model: Model): Recipe {
  try { return recipeFor(model, p.itemId, day()) } catch (e) {
    const r = Object.values(model.recipes).find((x) => x.itemId === p.itemId)
    if (r) return r
    if (e instanceof ModelError) throw new WorkspaceError(`${p.name} has no steps yet: add one on As made`)
    throw e
  }
}

interface Line { id: string; itemId: string; label: string; unit: string; kind: Input['kind']; step: string; formula: string | null; perOne: string | null; part: string | null; base: string; leg: boolean }

const linesIn = (r: Recipe, part: string | null): Line[] =>
  r.operations.flatMap((op) => op.inputs.map((i) => ({
    id: i.id, itemId: i.itemId, label: i.label, unit: i.unit, kind: i.kind, step: op.name, formula: i.formula ?? null, perOne: i.quantity == null ? null : short(new D(i.quantity).div(r.baseQuantity)), part, base: r.baseQuantity, leg: !!i.leg,
  })))

// ── Parameters and formulas (R9c) ────────────────────────────────────────────

export interface Parameter { name: string; value: string; unit: string | null; source: string }
const named = (ps: Parameter[]) => Object.fromEntries(ps.map((x) => [x.name, { value: x.value, unit: x.unit }]))
const inWords: (e: unknown, what: string) => void = (e, what) => { if (e instanceof FormulaError) throw new WorkspaceError(`${what}: ${e.message}. The last saved amount stays.`); throw e }
const noDraft = (p: Product) => { if (p.draft.length) throw new WorkspaceError(`${p.name} has an open draft: save or discard it first`) }
/** Saved at once as a version. A formula follows one product's parameters, so it stays off a part made for others too. */
function saveNow(ws: Workspace, p: Product, changes: Change[], formula = false) {
  const before = p.draft
  p.draft = changes
  try {
    const shared = sharedPartChanges(ws, p)
    if (formula && shared.products.length) throw new WorkspaceError(`${shared.parts.map((x) => x.name).join(', ')} is made for ${shared.products.map((x) => x.name).join(', ')} too, so its amounts cannot follow the parameters of ${p.name} alone. The last saved amount stays.`)
    saveProductDraft(ws, p)
  } catch (e) { p.draft = before; throw e }
}

/** Every line of the product: its own steps' first, then those of the parts made for it, each naming its part. */
export function linesFor(p: Product): Line[] {
  const model = latestModel(p), own = ownRecipe(p, model)
  return [...linesIn(own, null), ...Object.values(model.recipes).filter((r) => r.id !== own.id).flatMap((r) => linesIn(r, model.items[r.itemId]?.name ?? null))]
}

/** The lines whose formula uses a name. */
export function whereUsed(p: Product, name: string): Line[] {
  return linesFor(p).filter((l) => l.formula && usesName(l.formula, name))
}
const usesName = (formula: string, name: string) => { const words: string[] = formula.toLowerCase().match(/[a-z][a-z0-9_]*/g) ?? []; return words.includes(name.toLowerCase()) }

/** Give a line of the product's own recipe a formula, per one made. A formula that cannot be worked out changes nothing. */
export function setFormula(ws: Workspace, p: Product, inputId: string, formula: string, ps: Parameter[]): void {
  noDraft(p)
  const line = linesFor(p).find((l) => l.id === inputId)
  if (!line) throw new WorkspaceError('that line is not in the product')
  if (line.leg) throw new WorkspaceError('a transport line is worked out from its part\'s weight and distance')
  const text = formula.trim()
  let quantity = ''
  try { quantity = amountOf(text, named(ps), line.unit).quantity } catch (e) { inWords(e, line.label) }
  if (line.formula === text && line.perOne != null && new D(line.perOne).eq(quantity)) throw new WorkspaceError(`${line.label} already uses this formula`)
  saveNow(ws, p, [formulaChange(line, text, quantity)], true)
}
function formulaChange(line: Line, formula: string, perOne: string): Change {
  return { kind: 'input.formula', inputId: line.id, formula, quantity: short(new D(perOne).times(line.base)), note: `${line.label}: ${formula} = ${perOne} ${line.unit}`.slice(0, 255) }
}

/** What a typed parameter must be; the checked one. */
export function checkedParameter(x: { name?: unknown; value?: unknown; unit?: unknown; source?: unknown }): Parameter {
  const name = String(x.name ?? '').trim(), value = String(x.value ?? '').trim(), unit = String(x.unit ?? '').trim(), source = String(x.source ?? '').trim()
  const bad = nameProblem(name)
  if (bad) throw new WorkspaceError(bad)
  if (!/^-?\d{1,15}(\.\d{1,12})?$/.test(value)) throw new WorkspaceError(`${name} is a number, such as 2.4 (at most 12 decimals)`)
  if (!source) throw new WorkspaceError(`say where ${name} comes from (a drawing, a measurement)`)
  if (unit.length > 20) throw new WorkspaceError('a unit has at most 20 characters')
  return { name, value: new D(value).toFixed(), unit: unit || null, source: source.slice(0, 255) }
}

/** A parameter set or changed: the lines whose formulas use it are worked out again and saved as one version; no other moves. */
export function setParameter(ws: Workspace, p: Product, ps: Parameter[], next: Parameter): { moved: string[] } {
  const all = [...ps.filter((x) => x.name.toLowerCase() !== next.name.toLowerCase()), next]
  const was = ps.find((x) => x.name.toLowerCase() === next.name.toLowerCase())
  const lines = was && new D(was.value).eq(next.value) && was.unit === next.unit ? [] : whereUsed(p, next.name)
  if (!lines.length) return { moved: [] }
  noDraft(p)
  const changes: Change[] = []
  for (const l of lines) {
    let quantity = ''
    try { quantity = amountOf(l.formula!, named(all), l.unit).quantity } catch (e) { inWords(e, `${next.name} cannot be ${next.value}, because of ${l.label}`) }
    if (l.perOne == null || !new D(l.perOne).eq(quantity)) changes.push({ ...formulaChange(l, l.formula!, quantity), note: `${next.name} ${was ? `${short(was.value)} to ` : ''}${short(next.value)}: ${l.label} ${quantity} ${l.unit}`.slice(0, 255) })
  }
  if (changes.length) saveNow(ws, p, changes, true)
  return { moved: changes.map((c) => (c.kind === 'input.formula' ? lines.find((l) => l.id === c.inputId)!.label : '')) }
}
export function endParameter(p: Product, ps: Parameter[], name: string): Parameter {
  const hit = ps.find((x) => x.name.toLowerCase() === name.toLowerCase())
  if (!hit) throw new WorkspaceError(`there is no parameter called ${name}`)
  const used = whereUsed(p, name)
  if (used.length) throw new WorkspaceError(`${hit.name} is used by ${used.map((l) => l.label).join(', ')}: change ${used.length === 1 ? 'that formula' : 'those formulas'} first`)
  return hit
}
/** A formula's answer before it is saved, for the screen. */
export function tryFormula(formula: string, ps: Parameter[], unit?: string): { value: string } | { why: string } {
  try { return { value: amountOf(formula, named(ps), unit).quantity } } catch (e) { if (e instanceof FormulaError) return { why: e.message }; throw e }
}

// ── Co-products (R9e) ────────────────────────────────────────────────────────

const figure = (v: unknown, what: string, places = 9): string | null => {
  const s = String(v ?? '').trim()
  if (!s) return null
  if (!/^\d{1,9}(\.\d+)?$/.test(s)) throw new WorkspaceError(`${what} is a number of zero or more`)
  if ((s.split('.')[1] ?? '').length > places) throw new WorkspaceError(`${what} has at most ${places} decimals`)
  return new D(s).toFixed()
}
export function setCoProducts(ws: Workspace, p: Product, operationId: string, body: any): void {
  noDraft(p)
  const model = latestModel(p)
  const op = Object.values(model.recipes).flatMap((r) => r.operations).find((o) => o.id === operationId)
  if (!op) throw new WorkspaceError('that step is not in the product')
  if (body == null) {
    if (!op.coProducts) throw new WorkspaceError(`${op.name} makes nothing else`)
    return saveNow(ws, p, [{ kind: 'operation.coProducts', operationId, coProducts: null, note: `${op.name} makes only ${p.name}` }])
  }
  if (!['mass', 'energy', 'value'].includes(body.basis)) throw new WorkspaceError('split it by mass, energy or value')
  const list = Array.isArray(body.outputs) ? body.outputs : []
  if (list.length > 20) throw new WorkspaceError('at most 20 things made at one step')
  const c: CoProducts = {
    basis: body.basis, reason: String(body.reason ?? '').trim().slice(0, 500),
    outputs: list.map((o: any) => {
      const label = String(o?.label ?? '').trim().slice(0, 200)
      return { label, massKg: figure(o?.massKg, `the mass of ${label}`), energyMj: figure(o?.energyMj, `the energy of ${label}`), valueUsd: figure(o?.valueUsd, `the value of ${label}`, 8) }
    }),
  }
  const bad = splitProblem(c)
  if (bad) throw new WorkspaceError(bad)
  const shares = sharesShown(c)
  saveNow(ws, p, [{ kind: 'operation.coProducts', operationId, coProducts: c, note: `${op.name} also makes ${c.outputs.slice(1).map((o, n) => `${o.label} (${new D(shares[n + 1]).toFixed()}% by ${c.basis})`).join(', ')}`.slice(0, 255) }])
}

// ── After use (R9b) ──────────────────────────────────────────────────────────

export type Route = 'recycling' | 'landfill' | 'burning'
export const ROUTES: Route[] = ['recycling', 'landfill', 'burning']
export interface RouteRow { part: string | null; route: Route; share: string; factor: string | null; source: string | null; sourceUrl: string | null; credit: string | null; creditSource: string | null }

/** A part's split as typed: the shares add up to exactly 100. */
export function checkedSplit(part: string | null, rows: any): RouteRow[] {
  const out: RouteRow[] = []
  let sum = ZERO
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!ROUTES.includes(r?.route)) throw new WorkspaceError('a part is recycled, put in landfill or burned')
    if (out.some((x) => x.route === r.route)) throw new WorkspaceError(`${r.route} is given twice`)
    const share = String(r.share ?? '').trim()
    if (!share || (PLAIN.test(share) && new D(share).isZero())) continue
    if (!/^\d{1,3}(\.\d{1,6})?$/.test(share)) throw new WorkspaceError(`the share for ${r.route} is a percentage, such as 80`)
    const factor = figure(r.factor, `the carbon of ${r.route}`), credit = figure(r.credit, `the credit for ${r.route}`)
    const source = String(r.source ?? '').trim(), creditSource = String(r.creditSource ?? '').trim()
    if (factor != null && !source) throw new WorkspaceError(`say where the carbon of ${r.route} comes from`)
    if (credit != null && !creditSource) throw new WorkspaceError(`say where the credit for ${r.route} comes from`)
    if (credit != null && r.route === 'landfill') throw new WorkspaceError('a credit is for recycling or burning with energy recovery, not landfill')
    sum = sum.plus(share)
    out.push({ part, route: r.route, share: new D(share).toFixed(), factor, source: factor == null ? null : source.slice(0, 255), sourceUrl: factor != null && /^https:\/\//.test(String(r.sourceUrl ?? '')) ? String(r.sourceUrl).slice(0, 500) : null, credit, creditSource: credit == null ? null : creditSource.slice(0, 255) })
  }
  if (!sum.eq(100)) throw new WorkspaceError(`the shares add up to ${sum.toFixed()}%: they must add up to 100%`)
  return out
}

interface PartKg { part: string; label: string; kg: Dec; cost: Dec | null; carbon: Dec | null }

/** Every bought part's kilograms in one product, made parts opened up; and what has no weight. */
function partsOf(res: ProductResult): { parts: PartKg[]; unknown: string[] } {
  const parts = new Map<string, PartKg>()
  const unknown = new Set<string>()
  const walk = (r: ProductResult, times: Dec): PartKg[] => {
    let out: PartKg[] = []
    for (const op of [...r.operations].sort((a, b) => a.seq - b.seq)) {
      for (const i of op.inputs) {
        if (i.made) {
          if (i.madeQuantity == null) unknown.add(i.label)
          else out.push(...walk(i.made, new D(i.madeQuantity)))
        } else if (i.kind === 'component' && i.unit !== 'tkm') {
          // A weight is kept for one piece, so a part used by the metre has none to give (said, never guessed).
          if (i.massKg == null) unknown.add(isPiece(i.unit) || isPack(i.unit) || unitFamily(i.unit) ? i.label : `${i.label} (used by the ${i.unit === 'm' ? 'metre' : i.unit}: a weight is for one piece)`)
          else out.push({ part: i.itemId, label: i.label, kg: new D(i.massKg), cost: i.cost == null ? null : new D(i.cost), carbon: i.kg == null ? null : new D(i.kg) })
        }
      }
      // A step that also makes something else: the kilograms so far are split as its masses are.
      if (op.coProducts) {
        if (op.coProducts.massKept == null) unknown.add(`what leaves with the other output of ${op.name} (give the mass of each output)`)
        else out = out.map((x) => ({ ...x, kg: x.kg.times(op.coProducts!.massKept!) }))
      }
    }
    return out.map((x) => ({ ...x, kg: x.kg.times(times), cost: x.cost?.times(times) ?? null, carbon: x.carbon?.times(times) ?? null }))
  }
  for (const x of walk(res, new D(1))) {
    const had = parts.get(x.part)
    if (!had) parts.set(x.part, x)
    else parts.set(x.part, { ...had, kg: had.kg.plus(x.kg), cost: had.cost && x.cost ? had.cost.plus(x.cost) : null, carbon: had.carbon && x.carbon ? had.carbon.plus(x.carbon) : null })
  }
  for (const i of res.unallocated) unknown.add(i.label)
  return { parts: [...parts.values()].map((x) => ({ ...x, kg: x.kg.toDecimalPlaces(9) })), unknown: [...unknown] }
}

const G = 9
/** Where the kilograms go, exactly; the carbon of treating them; the credits, apart; and replacing a part against the whole. */
export function afterUse(res: ProductResult, rows: RouteRow[]) {
  const { parts, unknown } = partsOf(res)
  const kg: Record<Route, Dec> = { recycling: ZERO, landfill: ZERO, burning: ZERO }
  let carbon = ZERO, credit = ZERO, hasCredit = false
  const missing: string[] = [], noSplit: string[] = []
  const list = parts.map((x) => {
    const own = rows.filter((r) => r.part === x.part)
    const split = own.length ? own : rows.filter((r) => r.part == null)
    if (!split.length) { noSplit.push(x.label); return { part: x.part, label: x.label, kg: x.kg.toFixed(), own: false, goes: null, carbon: null, cost: x.cost?.toFixed() ?? null, made: x.carbon?.toFixed() ?? null } }
    const shared = apportionExact(X(x.kg.toFixed()), split.map((r) => X(r.share)), G)
    let c: Dec | null = ZERO
    const goes = split.map((r, n) => {
      const part = new D(shared[n].toFixed())
      kg[r.route] = kg[r.route].plus(part)
      if (r.factor == null) { if (part.gt(0)) { c = null; missing.push(`${x.label}, ${r.route}`) } } else c = c == null ? null : c.plus(part.times(r.factor))
      if (r.credit != null) { credit = credit.plus(part.times(r.credit)); hasCredit = true }
      return { route: r.route, share: r.share, kg: part.toFixed(), factor: r.factor, source: r.source, sourceUrl: r.sourceUrl, credit: r.credit, creditSource: r.creditSource }
    })
    if (c != null) carbon = carbon.plus(c)
    return { part: x.part, label: x.label, kg: x.kg.toFixed(), own: own.length > 0, goes, carbon: c == null ? null : (c as Dec).toFixed(), cost: x.cost?.toFixed() ?? null, made: x.carbon?.toFixed() ?? null }
  })
  const total = parts.reduce((a, x) => a.plus(x.kg), ZERO)
  const routed = kg.recycling.plus(kg.landfill).plus(kg.burning)
  // A total stands only when every kilogram is known, has a split and has a factor.
  const why = unknown.length ? `no weight for ${unknown.join(', ')}` : noSplit.length ? `no split for ${noSplit.join(', ')}` : missing.length ? `no carbon figure for ${missing.join('; ')}` : !parts.length ? 'the product has no parts yet' : null
  const wholeCarbon = why ? null : carbon
  return {
    total: total.toFixed(), routed: routed.toFixed(), balances: total.eq(routed), unknown, parts: list,
    kg: { recycling: kg.recycling.toFixed(), landfill: kg.landfill.toFixed(), burning: kg.burning.toFixed() },
    carbon: wholeCarbon?.toFixed() ?? null, why, credit: hasCredit ? credit.toFixed() : null,
    /** Throw the whole away and make another: its cost and carbon again, and the old one after use. */
    whole: { leftOut: [...new Set(list.filter((x) => x.made == null).map((x) => x.label))], cost: known('cost', res) ? short(res.cost) : null, carbon: wholeCarbon ? new D(res.kg).plus(wholeCarbon).toFixed() : null },
    /** Replace one part: the new part, and the old part after use. Fitting it is not counted. */
    replace: list.map((x) => {
      const carbonOne = x.made != null && x.carbon != null ? new D(x.made).plus(x.carbon) : null
      return {
        part: x.part, label: x.label, cost: x.cost, carbon: carbonOne?.toFixed() ?? null,
        savesCost: x.cost == null ? null : short(new D(res.cost).minus(x.cost)),
        savesCarbon: carbonOne && wholeCarbon ? new D(res.kg).plus(wholeCarbon).minus(carbonOne).toFixed() : null,
        why: x.cost == null ? 'no price for the part' : x.made == null ? 'no carbon for the part' : x.carbon == null ? 'no split or carbon figure after use' : null,
      }
    }),
  }
}

// ── Scenarios (R9a) ──────────────────────────────────────────────────────────

export interface StoredScenario { id: number; name: string; initiativeId: number | null; changes: Change[] }

/** The product with a scenario's changes in place of its draft, so the editor's own rules apply. Never saved itself. */
export const asDraft = (p: Product, changes: Change[]): Product => ({ ...p, draft: [...changes] })

/** One change typed on a scenario, by the editor's own rules; the scenario's changes after it. */
export function addToScenario(ws: Workspace, p: Product, changes: Change[], body: any): Change[] {
  const t = asDraft(p, changes)
  const model = applyChanges(latestModel(p), changes)
  const inputId = String(body.inputId ?? '')
  const input = Object.values(model.recipes).flatMap((r) => r.operations.flatMap((o) => o.inputs)).find((i) => i.id === inputId)
  const what = String(body.what ?? '')
  if (what === 'add') {
    const item = ws.library[String(body.itemId ?? '')]
    if (!String(body.quantity ?? '').trim()) throw new WorkspaceError('say how much of it one product uses')
    editor.addFromLibrary(ws, t, { itemId: String(body.itemId ?? ''), operationId: String(body.operationId ?? ''), quantity: String(body.quantity).trim(), unit: String(body.unit ?? '') || (item?.prices[0]?.perUnit ?? item?.factors[0]?.perUnit ?? '') })
    return t.draft
  }
  if (!input) throw new WorkspaceError('pick the line the change is on')
  if (what === 'remove') {
    editor.removeInput(t, inputId)
    return [...t.draft.slice(0, -1), { ...t.draft[t.draft.length - 1], note: `${input.label}: left out` }]
  }
  const value = String(body.value ?? '').trim()
  if (what === 'amount') { if (!value) throw new WorkspaceError('give the new amount'); editor.setQuantity(t, inputId, value, true); return t.draft }
  if (what !== 'price' && what !== 'factor') throw new WorkspaceError('change an amount, a price or a carbon figure, leave a line out, or add one')
  if (!/^\d{1,12}(\.\d{1,12})?$/.test(value)) throw new WorkspaceError(what === 'price' ? 'the price is a number of dollars' : 'the carbon figure is a number of kg CO2e')
  const sourceText = String(body.source ?? '').trim()
  if (!sourceText) throw new WorkspaceError('say where the figure comes from')
  const source = { label: sourceText.slice(0, 255), kind: 'typed' as const }
  if (input.kind === 'time' || !model.items[input.itemId]) throw new WorkspaceError('a time has no price or carbon of its own')
  const item = model.items[input.itemId]
  if (item.category === 'made') throw new WorkspaceError(`${item.name} is made here: change what it is made of`)
  const now = evaluate(model, p.itemId, { asOf: day() })
  const line = linesOf(now).find((x) => x.inputId === inputId)
  const perUnit = (what === 'price' ? line?.price?.perUnit : line?.factor?.perUnit) ?? input.unit
  const had = line?.factor
  const change: Change = what === 'price'
    ? { kind: 'item.price', itemId: item.id, price: { value: new D(value).toFixed(), perUnit, source }, note: `${item.name}: $${value} a ${perUnit}` }
    : { kind: 'item.factor', itemId: item.id, factor: { value: new D(value).toFixed(), perUnit, source, rule: body.own === true ? 'supplier' : (had?.rule ?? 'industry') }, note: `${item.name}: ${value} kg CO2e a ${perUnit}` }
  const next = [...changes, change]
  const after = linesOf(evaluate(latestModel(p), p.itemId, { asOf: day(), changes: next })).find((x) => x.inputId === inputId)
  const took = what === 'price' ? after?.price : after?.factor
  if (!took || !new D(took.value).eq(value)) throw new WorkspaceError(what === 'price' ? 'another price is in force for it on this day' : `${item.name} takes the site's own grid figure: tick that this is the supplier's own figure to use it instead`)
  return next
}
const day = () => new Date().toISOString().slice(0, 10)
const linesOf = (r: ProductResult): ProductResult['operations'][number]['inputs'] => r.operations.flatMap((o) => o.inputs.flatMap((i) => [i, ...(i.made ? linesOf(i.made) : [])]))

export interface Column {
  id: number | null; name: string; changes: string[]; initiativeId: number | null
  /** Null with why: no number is shown. */
  cost: string | null; carbon: string | null; why: string | null
  impacts: Record<string, string> | null
  /** Why the other impacts' difference is not known: what changed is counted for carbon only. */
  impactsWhy: string | null
  difference: { cost: string | null; carbon: string | null; impacts: Record<string, string> | null }
  /** The four checks that it can be compared fairly with the product as it is. */
  fair: Array<{ check: 'unit' | 'method' | 'boundary' | 'period'; ok: boolean; said: string }>
}

/** The product as it is, and each scenario beside it. */
export function compareScenarios(p: Product, scenarios: StoredScenario[], asOf: string, recorded: Map<string, { cost: number; ref: string }> | null = null): { base: Column; columns: Column[]; impacts: Array<{ code: string; name: string; unit: string }> } {
  const model = latestModel(p)
  const base = productAnswer({ ...p, draft: [] }, asOf).saved
  const shows = (r: ProductResult, m: Model) => productVerdict(r, m, p.name, recorded ? recordedFor(recorded, p) : null, p.id)
  const v0 = shows(base, model)
  const counted = (r: ProductResult) => !r.notCounted.length || !new D(r.kg).isZero()
  const held = (v: ReturnType<typeof shows>, k: 'cost' | 'carbon') => (v.shows[k] ? null : v.findings.find((f) => f.verdict === 'fails')?.said ?? v.said)
  const cost0 = v0.shows.cost ? short(base.cost) : null, kg0 = v0.shows.carbon && counted(base) ? short(base.kg) : null
  const first: Column = {
    id: null, name: 'As it is', changes: [], initiativeId: null, cost: cost0, carbon: kg0, why: held(v0, 'cost') ?? held(v0, 'carbon'), impacts: base.impacts, impactsWhy: null,
    difference: { cost: null, carbon: null, impacts: null }, fair: [],
  }
  const left = (r: ProductResult) => [...new Set(r.notCounted.map((i) => i.label))].sort()
  const only = (r: ProductResult) => [...new Set(r.carbonOnly)].sort()
  const columns = scenarios.map((s): Column => {
    const said = { id: s.id, name: s.name, changes: s.changes.map((c) => c.note), initiativeId: s.initiativeId }
    let r: ProductResult, m: Model
    try {
      m = applyChanges(model, s.changes); checkModel(m)
      r = withSiteShare(evaluate(model, p.itemId, { asOf, changes: s.changes }), p.siteShare)
    } catch (e) {
      if (!(e instanceof ModelError)) throw e
      return { ...said, cost: null, carbon: null, why: 'The product has changed since: a line this scenario changes is no longer in it. Take that change out, or make the scenario again.', impacts: null, impactsWhy: null, difference: { cost: null, carbon: null, impacts: null }, fair: [] }
    }
    const v = shows(r, m)
    const cost = v.shows.cost ? short(r.cost) : null, carbon = v.shows.carbon && counted(r) ? short(r.kg) : null
    const newlyOut = left(r).filter((x) => !left(base).includes(x)), nowIn = left(base).filter((x) => !left(r).includes(x) && linesOf(r).some((i) => i.label === x))
    const differ = [...only(r).filter((x) => !only(base).includes(x)), ...only(base).filter((x) => !only(r).includes(x))]
    const list = (xs: string[]) => xs.join(', ')
    // The other impacts of what changed: known only where it carries them on both sides.
    const now = new Map(linesOf(r).map((i) => [i.inputId, i])), then = new Map(linesOf(base).map((i) => [i.inputId, i]))
    const moved = [...new Set([...now.keys(), ...then.keys()])].filter((k) => now.get(k)?.kg !== then.get(k)?.kg).map((k) => now.get(k) ?? then.get(k)!).filter((i) => !i.made && !i.coProduct)
    const carbonOnly = [...new Set(moved.filter((i) => [now.get(i.inputId), then.get(i.inputId)].some((x) => x && (!x.factor || !Object.keys(x.factor.impacts ?? {}).length))).map((i) => i.label))]
    // One line with every impact on one side and carbon only on the other.
    const mixed = differ.filter((x) => linesOf(r).some((i) => i.label === x) && linesOf(base).some((i) => i.label === x))
    const fair: Column['fair'] = [
      { check: 'unit', ok: r.unit === base.unit, said: r.unit === base.unit ? `Both are per ${base.unit}` : `One is per ${base.unit}, the other per ${r.unit}` },
      { check: 'method', ok: !mixed.length, said: mixed.length ? `Carbon is counted the same way (${CARBON_METHOD}). The other impacts are not: ${list(mixed)} has carbon only on one side` : `Carbon at ${CARBON_METHOD} on both, the other impacts at TRACI 2.1` },
      { check: 'boundary', ok: !newlyOut.length && !nowIn.length, said: newlyOut.length ? `${list(newlyOut)} is not counted here and is in the product as it is` : nowIn.length ? `${list(nowIn)} is counted here and is not in the product as it is` : 'Both count the same things, from materials to the factory gate' },
      { check: 'period', ok: r.asOf === base.asOf, said: `Prices and carbon figures in force on ${asOf}${p.siteShare ? `, the site's bills of ${p.siteShare.year}` : ''}, for both` },
    ]
    return {
      ...said, cost, carbon, why: held(v, 'cost') ?? held(v, 'carbon'), impacts: r.impacts, impactsWhy: carbonOnly.length ? `${list(carbonOnly)} is counted for carbon only` : null, fair,
      difference: {
        cost: cost != null && cost0 != null ? new D(cost).minus(cost0).toFixed() : null, carbon: carbon != null && kg0 != null ? new D(carbon).minus(kg0).toFixed() : null,
        impacts: carbonOnly.length ? null : Object.fromEntries(Object.entries(r.impacts).map(([k, x]) => [k, new D(x).minus(base.impacts[k as keyof typeof base.impacts]).toSignificantDigits(12).toFixed()])),
      },
    }
  })
  return { base: first, columns, impacts: IMPACTS.map((i) => ({ code: i.code, name: `${i.label}${i.indicative ? ' (indicative)' : ''}`, unit: i.unit })) }
}

/** What a scenario saves in a year: its difference times the units made. Refused when there is no number to multiply. */
export function yearOf(col: Column, units: string): { saved: string; carbon: string | null } {
  const u = units.replace(/,/g, '').trim()
  if (!/^\d{1,12}(\.\d{1,4})?$/.test(u) || new D(u).isZero()) throw new WorkspaceError('say how many are made a year')
  if (col.difference.cost == null) throw new WorkspaceError(`${col.name} has no cost to compare${col.why ? `: ${col.why}` : ''}`)
  return { saved: new D(col.difference.cost).times(u).negated().toDecimalPlaces(2).toFixed(2), carbon: col.difference.carbon == null ? null : new D(col.difference.carbon).times(u).negated().toDecimalPlaces(3).toFixed() }
}

export function stepsMaking(p: Product) {
  const model = latestModel(p)
  const own = ownRecipe(p, model)
  return [own, ...Object.values(model.recipes).filter((r) => r.id !== own.id)].flatMap((r) => r.operations).map((o) => ({ id: o.id, name: o.name, coProducts: o.coProducts ?? null, shares: o.coProducts ? sharesShown(o.coProducts) : null }))
}
