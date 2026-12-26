/**
 * V2 sprint, R11a: how well the data behind each input fit the product: technology, place and time, 1 (best) to 5, as the
 * PACT Methodology 3.0 defines them (section 4.2.3, Table 12), and the product's weighted figures (Table 13's working).
 *
 * The scores are read by fixed rules from what a record says already. What a record does not say is "not rated", with the
 * reason, never a guess; in the product's figure it counts as 5, because the methodology asks for the worst score where
 * one is unknown, and the share of the carbon that is so is said beside it. A person may give another score with a reason
 * (input_quality_ratings, migrate-302); it holds while the input keeps the factor it was given for.
 *
 *   technology  a maker's own figure scores 2 when it says part of it is the maker's own data, else 3: scores 1 and 2 are
 *               for primary data only. An average is 3, a stand-in 4.
 *   place       an average is set against the site; a maker's own figure is read for how closely it names its own place.
 *   time        the last day the data stand for, against the last day the footprint covers. A record that keeps only the
 *               day it was published says no more than that its data are no newer.
 */
import Decimal from 'decimal.js'
import { convertQuantity } from '@/lib/units'
import { EGRID_2023 } from '@/lib/carbon/factors'
import type { InputResult, Model, ProductResult, Recipe } from '@/lib/model/types'
import { carbonWhy, carrying, leaves, named } from './leaves'
import type { Product, Workspace } from './types'
import { WorkspaceError } from './files'

export const INDICATORS = ['technology', 'place', 'time'] as const
export type Indicator = (typeof INDICATORS)[number]
export const INDICATOR_WORDS: Record<Indicator, string> = { technology: 'Technology', place: 'Place', time: 'Time' }
export const QUALITY_SOURCE = 'PACT Methodology 3.0, section 4.2.3, Tables 12 and 13'

export interface Score { score: number | null; why: string }
export interface Rating extends Score { rule: Score; said?: { score: number; reason: string; by: string | null; at: string }; /** A score given for a factor the input no longer has. */ earlier?: string }
export interface QualityRow { key: string; label: string; from: string | null; /** The factor in its source's words, kept with a score given for it. */ factorSaid: string; kg: string; share: string; best: Record<Indicator, number>; ratings: Record<Indicator, Rating> }
export interface Figure { score: string; notRated: string }
export interface Quality {
  /** Null when nothing in the product carries carbon, so there is nothing to weigh by. */
  figures: Record<Indicator, Figure> | null
  rows: QualityRow[]
  /** Inputs with no carbon counted (a fee, labour, a part with no factor): named, not rated. */
  without: Array<{ label: string; why: string }>
  changed: number
  to: string
  said: string
  source: string
}

/** What a company's own records add to the rules, loaded with the product (quality-sql.ts). */
export interface QualityRecords {
  answers: Record<string, { perOne: string; unit: string; share: string | null; periodEnd: string | null; issuedOn: string | null }>
  /** `item|dataset` where a used suggestion said its dataset is only the nearest the catalogue has, not the thing itself. */
  nearest: string[]
  ratings: Record<string, Array<{ key: string; indicator: Indicator; score: number; reason: string; factorSaid: string; by: string | null; at: string }>>
}
const NO_RECORDS: QualityRecords = { answers: {}, nearest: [], ratings: {} }

const SITE_SHARE = 'site-energy'
const D = (x: Decimal.Value) => new Decimal(x)
const DAY = 86400000
const dayOf = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)
const inWords = (iso: string) => new Date(dayOf(iso)).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

// ── Where ────────────────────────────────────────────────────────────────────

export interface Site { country: string | null; state: string | null; grid: string | null }
/** Where the product is made, as the records give it: the energy assessment's state, else the site's grid region. */
export function whereMade(ws: Workspace, p: Product): Site {
  const state = ws.site.itac && p.unitsPerYear ? String(ws.site.itac.plant.state.value ?? '') : ''
  const region = ws.site.region ?? ws.facility?.region ?? null
  const grid = region && EGRID_2023.some((r) => r.region === region) ? region : null
  const us = /^[A-Z]{2}$/.test(state)
  return { country: us || grid ? 'US' : region && /^[A-Z]{2}$/.test(region) ? region : null, state: us ? `US-${state}` : null, grid }
}

/** The countries the methodology names parts of (states, provinces): there, the country as a whole is one step coarser. */
const HAS_PARTS = new Set(['US', 'CA', 'BR', 'AR', 'MX', 'RU', 'IN', 'CN', 'AU'])
const NORTH_AMERICA = new Set(['US', 'CA', 'MX'])
const EUROPE = new Set('AD AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS SE SI SK SM UA VA XK'.split(' '))
const STATES = new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' '))

type Where =
  | { kind: 'none' } | { kind: 'world' } | { kind: 'unknown'; said: string } | { kind: 'region'; said: string; holds: Set<string> }
  | { kind: 'country'; code: string } | { kind: 'state'; code: string } | { kind: 'grid'; code: string } | { kind: 'part'; said: string }

let names: Map<string, string> | null = null
const countryName = (code: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code } catch { return code } }
/** A country by its two-letter code or its English name. */
function countryOf(text: string): string | null {
  if (!names) {
    names = new Map()
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    for (const a of A) for (const b of A) { const c = a + b, n = countryName(c); if (n !== c && !['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ'].includes(c)) { names.set(n.toLowerCase(), c); names.set(c.toLowerCase(), c) } }
    for (const [k, v] of [['usa', 'US'], ['u.s.', 'US'], ['u.s.a.', 'US'], ['united states of america', 'US'], ['uk', 'GB'], ['turkey', 'TR'], ['czech republic', 'CZ']]) names.set(k, v)
  }
  return names.get(text.toLowerCase()) ?? null
}

/**
 * A factor's place, from the words its source gives. USLCI has codes of its own for parts of the US, and some read like a
 * country's: its SE is the Southeast, not Sweden, and its SC a South Carolina utility, not the Seychelles. So in a USLCI
 * dataset only the codes it uses for whole countries are countries; every other one it has is a part of the US.
 */
const USLCI_COUNTRIES = new Set(['US', 'CA', 'CN', 'CD', 'MY'])
export function placeOf(region: string | null | undefined, dataset: boolean): Where {
  const t = (region ?? '').trim()
  if (!t) return { kind: 'none' }
  if (/^(global|glo|world|row|rest of world)$/i.test(t)) return { kind: 'world' }
  if (/^(rna|north(ern)? america)$/i.test(t)) return { kind: 'region', said: 'North America', holds: NORTH_AMERICA }
  if (/^(rer|europe|eu)$/i.test(t)) return { kind: 'region', said: 'Europe', holds: EUROPE }
  const state = /^US-([A-Z]{2})$/.exec(t)
  if (state && STATES.has(state[1])) return { kind: 'state', code: t }
  if (t !== 'US' && EGRID_2023.some((r) => r.region === t)) return { kind: 'grid', code: t }
  if (dataset) return USLCI_COUNTRIES.has(t) ? { kind: 'country', code: t } : { kind: 'part', said: t.replace(/^US-/, '') }
  const c = countryOf(t)
  return c ? { kind: 'country', code: c } : { kind: 'unknown', said: t }
}

const place = (code: string) => countryName(code).replace(/^United States$/, 'the United States')
/** An average, set against the site. */
function placeAgainst(w: Where, site: Site): Score {
  if (w.kind === 'none') return { score: null, why: 'Its source states no place.' }
  if (w.kind === 'world') return { score: 4, why: 'A world average.' }
  if (!site.country) return { score: null, why: 'Where the product is made is not on record.' }
  if (w.kind === 'unknown') return { score: null, why: `Its place is given as ${w.said}, which is not a place the app knows.` }
  if (w.kind === 'region') return w.holds.has(site.country) ? { score: 3, why: `An average for ${w.said}, which holds the site.` } : { score: 5, why: `For ${w.said}. The site is in ${place(site.country)}.` }
  if (w.kind === 'country') {
    if (w.code !== site.country) return { score: 5, why: `For ${place(w.code)}. The site is in ${place(site.country)}.` }
    return HAS_PARTS.has(w.code) ? { score: 2, why: `An average for ${place(w.code)}, where the site is.` } : { score: 1, why: `For ${place(w.code)}, where the site is.` }
  }
  if (site.country !== 'US') return { score: 5, why: `For a part of the United States. The site is in ${place(site.country)}.` }
  if (w.kind === 'state') {
    if (!site.state) return { score: null, why: `For one state, ${w.code.slice(3)}. Which state the site is in is not on record.` }
    return w.code === site.state ? { score: 1, why: `For ${w.code.slice(3)}, the site's own state.` } : { score: 5, why: `For ${w.code.slice(3)}. The site is in ${site.state.slice(3)}.` }
  }
  if (w.kind === 'grid') {
    if (!site.grid || site.grid === 'US') return { score: null, why: `For the ${w.code} grid region. Which grid region the site is in is not on record.` }
    return w.code === site.grid ? { score: 2, why: `For ${w.code}, the site's own grid region: closer than the country, but not its state.` } : { score: 5, why: `For the ${w.code} grid region. The site is on ${site.grid}.` }
  }
  return { score: null, why: `For a part of the United States (${w.said}). Whether the site is in it is not on record.` }
}
/** A maker's own figure: made where the maker says, so what is scored is how closely it says it. */
function placeNamed(w: Where): Score {
  if (w.kind === 'none') return { score: null, why: 'The maker states no place.' }
  if (w.kind === 'unknown') return { score: null, why: `The maker's place is given as ${w.said}, which is not a place the app knows.` }
  if (w.kind === 'world') return { score: 4, why: "The maker's figure is a world average." }
  if (w.kind === 'region') return { score: 3, why: `The maker's figure is for ${w.said}, not one country.` }
  if (w.kind === 'state') return { score: 1, why: `The maker's figure is for the state it is made in, ${w.code.slice(3)}.` }
  if (w.kind === 'country' && !HAS_PARTS.has(w.code)) return { score: 1, why: `The maker's figure is for the country it is made in, ${place(w.code)}.` }
  return { score: 2, why: `The maker's figure is for ${place(w.kind === 'country' ? w.code : 'US')}. The state or province is not named.` }
}

// ── When ─────────────────────────────────────────────────────────────────────

/** The time a footprint covers: the year of the bills or of the plant record behind it, else the recipe's own days. */
export function pcfPeriod(p: Product, res: ProductResult, recipe: Recipe | undefined, asOf: string): { year: number | null; end: string; from: 'bills' | 'record' | 'recipe' } {
  const share = p.siteShare && carrying(res).some(({ i }) => i.itemId === SITE_SHARE) ? p.siteShare.year : null
  if (share != null) return { year: share, end: `${share}-12-31`, from: 'bills' }
  // A recipe built from a plant's energy assessment holds that one year's quantities and is named for it.
  const fy = /^FY(\d{4})$/.exec(recipe?.version ?? '')
  if (fy) return { year: Number(fy[1]), end: `${fy[1]}-12-31`, from: 'record' }
  return { year: null, end: recipe?.validTo ?? asOf, from: 'recipe' }
}

export function timeScore(dataEnd: string, pcfEnd: string): number {
  const days = Math.abs(dayOf(pcfEnd) - dayOf(dataEnd)) / DAY
  return days <= 366 ? 1 : days <= 731 ? 2 : days <= 1096 ? 3 : days <= 1461 ? 4 : 5
}
const known = (dataEnd: string, said: string, end: string): Score => {
  const days = Math.abs(dayOf(end) - dayOf(dataEnd)) / DAY
  const gap = days === 0 ? 'as the footprint is' : `${days.toLocaleString('en-US')} day${days === 1 ? '' : 's'} ${dataEnd > end ? 'after' : 'before'} the footprint's last day, ${inWords(end)}`
  return { score: timeScore(dataEnd, end), why: `${said}, ${gap}.` }
}
/** Only when it was published is kept: its data are no newer than that, which is enough for a 5 and for nothing else. */
const published = (latest: string, said: string, end: string): Score =>
  (dayOf(end) - dayOf(latest)) / DAY > 1461
    ? { score: 5, why: `Published ${said}, so its data are more than four years older than the footprint.` }
    : { score: null, why: `The record keeps when it was published, ${said}, not the year its data are for.` }

// ── The rules ────────────────────────────────────────────────────────────────

interface Ctx { site: Site; end: string; records: QualityRecords; shareYear: number | null; fuels: boolean }
type Answer = QualityRecords['answers'][string]

/** Whether the factor in the figure is still the one an accepted answer gave (kept to nine decimals; the answer's own division may run longer). */
export function sameFigure(i: InputResult, s: { perOne: string; unit: string } | undefined): boolean {
  const c = s && i.factor ? convertQuantity(1, i.factor.perUnit, s.unit) : null
  if (!s || !c) return false
  const own = D(s.perOne).times(String(c.factor)), used = D(i.factor!.value)
  return own.minus(used).abs().lte(Decimal.max('0.000000001', used.times('0.000001')))
}
const answerOf = (i: InputResult, ctx: Ctx): Answer | null => {
  const a = i.factor?.rule === 'supplier' ? ctx.records.answers[i.itemId] : undefined
  return a && sameFigure(i, a) ? a : null
}

/** One input's three scores, by the rules alone. */
export function ruleScores(i: InputResult, ctx: Ctx): Record<Indicator, Score> {
  const all = (why: string) => ({ technology: { score: null, why }, place: { score: null, why }, time: { score: null, why } })
  if (i.itemId === SITE_SHARE) {
    return {
      technology: { score: 3, why: "The site's own bills, at published average factors." },
      place: ctx.site.country === 'US' ? { score: 2, why: `The site's own grid region${ctx.fuels ? ' and the US average for its fuels' : ''}: not its state.` } : { score: null, why: 'Where the product is made is not on record.' },
      time: ctx.fuels ? { score: null, why: "The fuels' factors keep the year they were published, not the year their data are for." } : known('2023-12-31', 'The grid factors are for 2023', ctx.end),
    }
  }
  const f = i.factor
  if (!f || i.kg == null || D(i.kg).isZero()) return all('No carbon is counted for it.')
  if (f.source.kind === 'simulated') return all('Its factor is simulated, not from a record.')
  const own = f.rule === 'supplier', a = answerOf(i, ctx)
  const technology: Score = own
    ? a?.share && D(a.share).gt(0) ? { score: 2, why: `The maker's own figure, ${D(a.share).toFixed()}% of it from its own data, as it states.` } : { score: 3, why: "The maker's own figure. How much of it is the maker's own data is not stated, and 1 and 2 need that." }
    : f.rule === 'proxy' ? { score: 4, why: 'A stand-in: the factor is for something similar.' }
    : f.dataset && ctx.records.nearest.includes(`${i.itemId}|${f.dataset}`) ? { score: 4, why: 'The nearest thing USLCI has, not the thing itself.' }
    : { score: 3, why: 'An average for the same kind of thing.' }
  const fromCatalogue = !own && !!f.dataset
  const where = placeOf(f.region, fromCatalogue)
  const grid = /eGRID ?(\d{4})/i.exec(f.source.label)
  const time: Score = a?.periodEnd ? known(a.periodEnd, `The supplier's data run to ${inWords(a.periodEnd)}`, ctx.end)
    : a?.issuedOn ? published(a.issuedOn, inWords(a.issuedOn), ctx.end)
    : !own && grid ? known(`${grid[1]}-12-31`, `Its data are for ${grid[1]}`, ctx.end)
    : f.source.year == null ? { score: null, why: 'Its source states no year.' }
    : fromCatalogue ? known(`${f.source.year}-12-31`, `Its data are for ${f.source.year}`, ctx.end)
    : published(`${f.source.year}-12-31`, `in ${f.source.year}`, ctx.end)
  return { technology, place: own ? placeNamed(where) : placeAgainst(where, ctx.site), time }
}

// ── The product ──────────────────────────────────────────────────────────────

/** The factor a person's score is given for, in its source's words. */
export const factorSaid = (i: InputResult, shareYear: number | null): string => (i.itemId === SITE_SHARE ? `the site's bills for ${shareYear}` : i.factor?.source.label ?? 'no factor').slice(0, 500)
/** The best score a person may give: 1 and 2 on technology are for primary data only (Table 12's own note). */
const bestFor = (i: InputResult): Record<Indicator, number> => ({ technology: i.factor?.rule === 'supplier' ? 1 : 3, place: 1, time: 1 })
const two = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
const percent = (d: Decimal) => { const x = d.times(100); return x.isZero() ? '0' : x.lt('0.1') ? 'under 0.1' : x.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed() }

export interface QualityGiven { p: Product; res: ProductResult; recipe?: Recipe; asOf: string; fuels: boolean }
export function qualityOf(ws: Workspace, o: QualityGiven): Quality {
  const records = ws.quality ?? NO_RECORDS
  const period = pcfPeriod(o.p, o.res, o.recipe, o.asOf)
  const ctx: Ctx = { site: whereMade(ws, o.p), end: period.end, records, shareYear: o.p.siteShare?.year ?? null, fuels: o.fuels }
  const given = records.ratings[o.p.id] ?? []
  // One row an item: its factor is one wherever it is used, so its scores are too; its carbon is added up.
  const byItem = new Map<string, { i: InputResult; label: string; kg: Decimal }>()
  const without = new Map<string, { label: string; why: string }>()
  for (const { i, scale, path } of leaves(o.res)) {
    const label = i.itemId === SITE_SHARE ? "The share of the site's bills" : i.label
    if (i.kg == null || D(i.kg).isZero()) {
      // One part on two lines under two names is called by the first, here as among the rated.
      const key = i.itemId || `${label}|${path.join('|')}`
      if (!without.has(key)) without.set(key, { label: named(label, path), why: i.kg == null ? carbonWhy(i) || 'no carbon factor' : 'it carries no carbon' })
      continue
    }
    const had = byItem.get(i.itemId), kg = D(i.kg).times(scale).abs()
    if (had) had.kg = had.kg.plus(kg)
    else byItem.set(i.itemId, { i, label, kg })
  }
  const total = [...byItem.values()].reduce((a, x) => a.plus(x.kg), D(0))
  const rows = [...byItem.entries()].map(([key, { i, label, kg }]): QualityRow => {
    const rules = ruleScores(i, ctx), from = factorSaid(i, ctx.shareYear)
    const rating = (k: Indicator): Rating => {
      const s = given.find((g) => g.key === key && g.indicator === k)
      if (!s) return { ...rules[k], rule: rules[k] }
      if (s.factorSaid !== from) return { ...rules[k], rule: rules[k], earlier: `A person gave ${s.score} for an earlier factor. It no longer holds.` }
      return { score: s.score, why: s.reason, rule: rules[k], said: { score: s.score, reason: s.reason, by: s.by, at: s.at } }
    }
    return { key, label, from: i.itemId === SITE_SHARE ? from : i.factor?.source.label ?? null, factorSaid: from, kg: kg.toFixed(), share: percent(kg.div(total)), best: bestFor(i), ratings: { technology: rating('technology'), place: rating('place'), time: rating('time') } }
  }).sort((a, b) => D(b.kg).comparedTo(a.kg))
  const figure = (k: Indicator): Figure => ({
    score: two(rows.reduce((a, r) => a.plus(D(r.kg).times(r.ratings[k].score ?? 5)), D(0)).div(total)),
    notRated: percent(rows.filter((r) => r.ratings[k].score == null).reduce((a, r) => a.plus(r.kg), D(0)).div(total)),
  })
  const figures = total.gt(0) ? { technology: figure('technology'), place: figure('place'), time: figure('time') } : null
  return { figures, rows, without: [...without.values()], changed: rows.reduce((a, r) => a + INDICATORS.filter((k) => r.ratings[k].said).length, 0), to: period.end, said: qualitySaid(figures), source: QUALITY_SOURCE }
}

/** One score with its reason, and whose it is when a person gave it. */
export const scoreSaid = (r: Rating): string => `${r.score ?? 'Not rated'}. ${r.said ? `Given by ${r.said.by ?? 'a person'} on ${inWords(r.said.at)}: ${r.said.reason}` : r.why}${r.earlier ? ` ${r.earlier}` : ''}`

/** A saved product's ratings, as the product page, the PACT export and the reports all read them. */
export function productQuality(ws: Workspace, p: Product, res: ProductResult, model: Model, asOf: string): Quality {
  // The site's bills hold fuels as well as power when the year's scope 1 has any; when that is not known, it may.
  const known = ws.site.emissions && ws.site.year === p.siteShare?.year
  const fuels = !known || !D(ws.site.emissions!.scope1Kg).isZero()
  return qualityOf(ws, { p, res, recipe: model.recipes[res.recipeId], asOf, fuels })
}

/** The one plain line: how well the data fit, and how much of the carbon has no score. */
export function qualitySaid(f: Quality['figures']): string {
  if (!f) return 'No carbon is counted yet, so there are no data to rate.'
  const none = INDICATORS.filter((k) => f[k].notRated !== '0')
  return `How well the data fit, from 1 (best) to 5: ${INDICATORS.map((k) => `${k} ${f[k].score}`).join(', ')}.${none.length ? ` Not rated, and counted as 5: ${none.map((k) => `${f[k].notRated}% of the carbon for ${k}`).join(', ')}.` : ''}`
}

/** A person's own score, checked: an input that carries carbon, a whole score the methodology allows for it, and why. */
export function checkedRating(q: Quality, body: { input?: unknown; indicator?: unknown; score?: unknown; reason?: unknown }): { row: QualityRow; indicator: Indicator; score: number; reason: string } {
  const row = q.rows.find((r) => r.key === String(body.input ?? ''))
  if (!row) throw new WorkspaceError('No carbon is counted for that input, so there is nothing to rate')
  const indicator = INDICATORS.find((k) => k === body.indicator)
  if (!indicator) throw new WorkspaceError('Say which score: technology, place or time')
  const raw = String(body.score ?? '').trim()
  if (!/^[1-5]$/.test(raw)) throw new WorkspaceError('A score is a whole number from 1, the best, to 5')
  const score = Number(raw), reason = String(body.reason ?? '').trim().slice(0, 500)
  if (score < row.best[indicator]) throw new WorkspaceError(`For technology, 1 and 2 are only for a maker's own data. The factor of ${row.label} is an average`)
  if (!reason) throw new WorkspaceError('Say why the score should be different')
  return { row, indicator, score, reason }
}
