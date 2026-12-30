/**
 * The workspace API (finish plan M1 to M6), one dispatcher for /api/w/...: the HTTP route (app/api/w) loads the
 * company's workspace, calls this, and saves it when it changed. The journeys call it directly on a memory store,
 * so what they check is what the screens get.
 */
import { UploadRefused } from '@/lib/uploads/room'
import { createHash } from 'node:crypto'
import { applyChanges, currentFirst, evaluate, ModelError } from '@/lib/model/engine'
import { placesUsed } from '@/lib/plant/places'
import { HeldReadingError } from '@/lib/intake/map'
import { productTree } from './canvas'
import { hotspots, howSure, primaryShare } from './insight'
import { NO_KIND, readingInWords, roleWords, stillNeeds, TABLE_KINDS, type ReadingWords } from '@/lib/intake/words'
import { isLedger, LEDGER_ROLES } from '@/lib/intake/ledger'
import { proposeRoles, type Kind } from '@/lib/intake/rules'
import { profile, toTable } from '@/lib/intake/table'
import { addFile, answerFile, fileById, fileStage, fileState, fileUsers, lineCount, WorkspaceError } from './files'
import { forecastAnswer, productionMode } from './forecast'
import type { SiteBooks } from './site-books'
import type { TargetState } from '@/lib/site/targets'
import { initiativeOf, planAnswer, setStatus } from './plan'
import { regionWords } from '@/lib/carbon/grid-regions'
import { attachDocumentFactor, setDensity, setMadeAt, setWeight, setWeights, notPart, setCitedFactor, countWhole, madeItems, discardDraft, editor, joinAsked, joinOffers, joinPreview, joinToProduct, latestModel, listAsked, listPreviews, listToProduct, newProduct, notCountedAll, productAnswer, productById, productExplosion, productFromPartsList, productFromSite, productsFromOdoo, saveProductDraft, sharedPartChanges, today, productsFromSap, setLibraryPrice, addLibraryItem, putFactor, putFactors, boughtItems } from './products'
import { datasetsOf, isViewMethod, methodView, missingNames, refuseMixed, USUAL, VIEW_METHODS, type MethodValues, type ViewMethod } from './method-view'
import { allStudies, offerRecords, recordOf, suggestionItems, suggestionRows, weightCovered } from './suggestions'
import { allDatasets, pickOf, estimatesIn, weightPicture } from './weights'
import { factorOfStudy, isStudy, STUDIES, type StudyKey } from '@/lib/factors/studies'
import { partsListed } from '@/lib/intake/map'
import { factorOfDataset, factorOfMatch, factorUnit, type CatalogueDataset } from '@/lib/factors/materials'
import { PICKED } from '@/lib/factors/uslci-picked'
import type { CatalogueRow, SuggestionRecord, SuggestionStatus } from '@/lib/factors/catalogue'
import { isPiece } from '@/lib/model/engine'
import { unitFamily as unitFamilyOf } from '@/lib/units'
import { productQuality } from './quality'
import { qualityReport } from './quality-report'
import { isoReport } from './iso14067'
import { epdDraft } from './epd-draft'
import { documentHtml, documentPdf } from '@/lib/reports/document'
import { pactFootprint, productReport, productReportCsv, productReportHtml, reportCatalogue, tableCsv, type PactStated, reportNeeds } from './reports'
import { pactPdf } from '@/lib/reports/pact-pdf'
import { packPdf } from '@/lib/reports/pack-pdf'
import { costReady, costWorkbook } from '@/lib/reports/cost-xlsx'
import { productReportPdf, productReportPptx } from './report-files'
import { siteAnswer, siteWhatIf } from './site'
import { siteLedger, type LedgerFlows } from './ledger'
import { costOpen } from './books-year'
import { coverageGrid, recordedCosts, recordedFor, ties } from './records'
import { productCheck, productVerdict, itemVerdicts, type ProductVerdict } from '@/lib/checks/verdict'
import type { WorkspaceStore } from './store'
import type { PlanStatus, Product, Workspace, WsFile } from './types'
import type { Item, Model } from '@/lib/model/types'
import { BooksError } from '@/lib/ledger/books'
import type { YearTrace } from '@/lib/reports/trace'
import { packAnswer, type PackReady } from '@/lib/reports/pack'
import { packCsv, packHtml } from '@/lib/reports/pack-files'
import { homeAnswer } from '@/lib/home/workspace-home'
import { billsNow } from '@/lib/forecast/view'

/** What a request may do in the books themselves (given by serveWorkspace, on the caller's own transaction). */
export interface BooksHooks {
  post(fileId: string, body: any): Promise<{ postedId: number; becomes?: string; posted?: number; refused?: string[]; effect?: { said: string; [k: string]: unknown }; waiting?: number }>
  /** A facility's grid region, NAICS code or name, through V2's own facility patch; the year's emissions run again. */
  facility(body: any): Promise<{ facilityId: number; region: string | null }>
  /** R1: the USLCI catalogue searched by name; one dataset with every category; the record of material suggestions. */
  catalogue(words: string): Promise<CatalogueRow[]>
  dataset(id: string): Promise<(CatalogueDataset & { note: string | null; type: string }) | null>
  /** R8: datasets' results in one impact method, by dataset and category. */
  methodValues(method: string, ids: string[]): Promise<MethodValues>
  suggestionStates(): Promise<Map<string, Map<string, SuggestionStatus>>>
  holdSuggestions(list: SuggestionRecord[]): Promise<void>
  decideSuggestions(list: Array<{ s: SuggestionRecord; status: 'used' | 'declined' }>): Promise<number>
  /** S7, LNK-6: the names no rule could match to an item, each with its candidates. */
  names(): Promise<unknown[]>
  /** A person says which item a waiting name is (an item's key, or a new Library item); its lines' carbon runs again. */
  confirmName(id: number, body: any): Promise<{ itemId: number; bills: number }>
  /** Stage 6: the calendar year's carbon by scope and activity, each part with the bills and file rows behind it. */
  trace(year: number): Promise<YearTrace>
  /** V2 sprint, R9: a product's scenarios, parameters, after use and co-products: read (no action), or one change. */
  modelling?(productId: string, action: string | null, body: any, asOf: string): Promise<unknown>
  /** V2 sprint, R11a: a person's data quality score for one input, or back to the rule's (lib/workspace/quality-sql.ts). */
  rate?(productId: string, body: any, asOf: string): Promise<string>
  /** V2 sprint, T8: a 3D file and what it can weigh; its weight saved on an item; an item weighed another way (lib/workspace/shapes-sql.ts). */
  shapes?: { read(fileId: string): Promise<unknown>; save(body: any): Promise<unknown>; saveMany(body: any): Promise<unknown>; end(itemId: string): Promise<void> }
  /** T4, C3: one site's own year (books null: no bills of its own); null when the company has no such site. */
  siteOf?(id: number): Promise<{ site: { id: number; name: string; region: string | null }; books: SiteBooks | null } | null>
  /** T4, C3: every current carbon target, with its years, its path and its gap; and saving one. */
  targets?(): Promise<TargetState[]>
  saveTarget?(body: any): Promise<void>
  /** Stage 5: a cut typed in plain units (kWh, kW-months, MMBtu, an in-service date), kept as V2's initiative rows. */
  cut(body: any): Promise<number>
  /** Stage 5: the day a cut starts saving (every planned saving of it), or none. */
  inService(initiativeId: number, date: string | null): Promise<void>
  /** R3: the units planned of each product by year (production_plans), one explicit save; how many rows changed. */
  plans(body: any): Promise<number>
  /** T1: what a person says changed on a bill that differs from its forecast (bill_checks), one explicit save. */
  billAnswer?(body: any): Promise<void>
  /** R5a: each place's pool, practical capacity, rate, and the capacity used and unused in the year (the map's figures). */
  capacity(): Promise<CapacityRow[]>
  /** The Site ledger's figures for the year: places, pools and capacity, hours and carried bills by product, payroll lines. */
  ledgerFlows?(): Promise<LedgerFlows>
}

/** R5a: one place's capacity as Reports print it: unused capacity is shown apart and never charged to a product. */
export interface CapacityRow { place: string; year: number | null; pool: string; lines: number; files: string[]; simulated: boolean; hours: string | null; hoursSource: string | null; rate: string | null; usedHours: string | null; usedCost: string | null; unusedHours: string | null; unusedCost: string | null; typed: boolean }
export interface ApiCtx { ws: Workspace; store: WorkspaceStore; orgId: number; books?: BooksHooks }
/** file.skipIfKept: a pulled document whose exact bytes the company already keeps is answered as unchanged, not refused (ID-6). */
export interface ApiRequest { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: string[]; body?: any; query?: Record<string, string>; file?: { buf: Buffer; name: string; skipIfKept?: boolean } }
export interface ApiResponse { status: number; json?: unknown; body?: Buffer | string; type?: string; filename?: string; changed: boolean }

const ok = (json: unknown, changed = false): ApiResponse => ({ status: 200, json, changed })
const fail = (status: number, error: string): ApiResponse => ({ status, json: { error }, changed: false })
const download = (body: Buffer | string, type: string, filename: string): ApiResponse => ({ status: 200, body, type, filename, changed: false })
const STATUSES: PlanStatus[] = ['candidate', 'approved', 'in_progress', 'completed', 'cancelled']

const productNames = (ws: Workspace) => new Map(ws.products.map((p) => [p.id, p.name]))
/** A file as the Records list shows it. */
export const fileRow = (f: WsFile, names?: Map<string, string>, ws?: Workspace) => ({
  id: f.id, name: f.name, bytes: f.bytes, addedAt: f.addedAt, state: fileState(f), status: f.result.status,
  // INT-1: the file's one state in words, and the sentence beside it.
  ...(ws ? (({ stage, said }) => ({ stage, stageSaid: said }))(fileStage(ws, f)) : {}),
  kind: f.result.kind.value, kindReason: f.result.kind.reason ?? null, layout: f.result.layout, message: f.result.message,
  asked: f.result.asked, lines: lineCount(f), values: Object.keys(f.result.read.values).length,
  // What uses it, by name (UI-3: no ids on screen): its products, a log's products by their share, Plan (R5).
  usedBy: ws ? fileUsers(ws, f, names) : f.usedBy.map((id) => names?.get(id) ?? id),
  books: f.books ?? null,
})

/**
 * A version's figures as History shows them: the engine's cost and kg CO2e of one as of a day, and (CHK-1, G3-3) a figure
 * the product's own check holds back as no number with the reason, never 0. A save keeps these too (migrate-281).
 */
export function versionFigures(p: Product, model: Model, at: string, recorded: ReturnType<typeof recordedFor>): { cost: string | null; kg: string | null; said?: string } {
  const res = (() => { try { return evaluate(model, p.itemId, { asOf: at }) } catch { try { const r = model.recipes[model.items[p.itemId].recipeId!]; return evaluate(model, p.itemId, { asOf: r.validFrom ?? at }) } catch { return null } } })()
  if (!res) return { cost: null, kg: null }
  const g = productVerdict(res, model, p.name, recorded, p.id)
  const held = (['cost', 'carbon'] as const).filter((k) => !g.shows[k]).map((k) => g.findings.find((f) => f.verdict === 'fails' && f.withholds?.includes(k))?.said ?? g.figures[k].said)
  return { cost: g.shows.cost ? res.cost : null, kg: g.shows.carbon ? res.kg : null, ...(held.length ? { said: [...new Set(held)].join(' ') } : {}) }
}

/** Everything the product page shows: header answer, canvas, the model being edited, versions, explosion. */
export function productDetail(ws: Workspace, id: string, asOf = today()) {
  const p = productById(ws, id)
  const answer = productAnswer(p, asOf)
  const shown = answer.draft ?? answer.saved
  const model = applyChanges(latestModel(p), p.draft)
  const recorded = recordedFor(recordedCosts(ws), p)
  const versions = p.versions.map((v, n) => {
    // S9: every save is kept, but the recipes, prices and factors are dated by the day, so of several saves on one day
    // only the last can be worked out again. An earlier one shows the figures kept when it was saved (migrate-281); one
    // saved before those were kept shows no figures, with the reason.
    const later = p.versions.slice(n + 1).find((x) => x.savedAt.slice(0, 10) === v.savedAt.slice(0, 10))
    if (later && v.figures) return { version: v.version, savedAt: v.savedAt, note: v.note, cost: v.figures.cost, kg: v.figures.kg, said: `As worked out when it was saved (v${later.version} was saved later the same day).${v.figures.said ? ` ${v.figures.said}` : ''}` }
    if (later) return { version: v.version, savedAt: v.savedAt, note: v.note, cost: null, kg: null, said: `No figures: v${later.version} was saved later the same day, and the recipe, prices and factors are kept one a day, so only that day's last save can be worked out.` }
    return { version: v.version, savedAt: v.savedAt, note: v.note, ...versionFigures(p, v.model, v.asOf ?? asOf, recorded) }
  })
  return {
    // What the SAP build said about this product's records (MOD-1: copies counted once, BOMs flagged), for the Recipe tab.
    product: { id: p.id, name: p.name, code: model.items[p.itemId]?.code ?? null, notes: Array.isArray(p.answers?.sap_notes) ? (p.answers.sap_notes as string[]) : [], itemId: p.itemId, files: p.files.map((f) => ({ id: f, name: fileById(ws, f).name })), unitsPerYear: p.unitsPerYear ?? null, positions: p.positions, draft: p.draft.map((c) => c.note), revision: p.revision ?? 0 },
    question: `What does one ${p.name} cost and emit?`,
    // MOD-7: the gate on the saved version (the header's numbers), and on the draft while there is one, so an edit
    // that fixes a unit is seen to pass before it is saved.
    check: productCheck(ws, p, answer.saved),
    // How much of the saved carbon rests on published studies' figures, and the range they give it.
    estimates: estimatesIn(answer.saved, latestModel(p)),
    draftCheck: answer.draft ? productVerdict(answer.draft, model, p.name, recordedFor(recordedCosts(ws), p), p.id) : null,
    // S6: a draft that changes a part made for other products too names them before it saves (and which one waits on its own draft).
    alsoChanges: (() => { const c = sharedPartChanges(ws, p); return c.products.length ? { parts: c.parts.map((x) => x.name), products: c.products.map((q) => q.name), open: c.products.find((q) => q.draft.length)?.name ?? null } : null })(),
    answer, notCounted: notCountedAll(shown), hotspots: hotspots(shown), howSure: howSure(answer.saved), quality: ws.quality ? productQuality(ws, p, answer.saved, latestModel(p), asOf) : null, canvas: productTree(p.name, shown), model: placesUsed(model), recipeId: model.items[p.itemId].recipeId, versions,
    explosion: (() => { try { return productExplosion(p, asOf, ws.library as any) } catch { return null } })(),
    library: Object.values(ws.library).map((i) => ({ id: i.id, name: i.name, category: i.category, unit: i.prices[0]?.perUnit ?? i.factors[0]?.perUnit ?? null })),
    // R2: the map's places in use, for a step's place and where the product is made (the model carries only those used).
    places: Object.values(model.places ?? {}).filter((x) => !x.retired && x.kind !== 'site' && !(x.books && !x.drivers.length)).map((x) => ({ id: x.id, name: x.name, kind: x.kind, path: x.path }))
      .sort((a, b) => [...a.path].reverse().concat(a.name).join('/').localeCompare([...b.path].reverse().concat(b.name).join('/'))),
    madeAt: (() => { const r = model.recipes[model.items[p.itemId].recipeId ?? '']; const at = r?.madeAt ? model.places?.[r.madeAt] : undefined; return at ? { id: at.id, name: at.name, path: at.path } : null })(),
  }
}

function productRow(ws: Workspace, id: string, recorded = recordedCosts(ws)) {
  const p = productById(ws, id)
  // The company's own code for the product (ID-4): its sheet's reference or SAP's material number; null when none is given.
  const code = p.versions[p.versions.length - 1]?.model.items[p.itemId]?.code ?? null
  try {
    const a = productAnswer(p)
    // CHK-1: the product's one verdict. A figure its verdict holds back (the mass check fails: both; nothing counted: that
    // one, G3-3) shows no number in the list; the verdict says why in plain words, and what share each figure covers.
    const g = productCheck(ws, p, a.saved, recorded)
    return { id: p.id, name: p.name, code, unit: a.saved.unit, version: p.versions.length, cost: g.shows.cost ? a.saved.cost : null, kg: g.shows.carbon ? a.saved.kg : null, primaryShare: g.shows.carbon ? g.primaryShare : null, massKg: a.saved.massKg, check: rowCheck(g), notCounted: notCountedAll(a.saved).length, draft: p.draft.length > 0 }
  } catch (e) {
    return { id: p.id, name: p.name, code, unit: null, version: p.versions.length, cost: null, kg: null, primaryShare: null, massKg: null, check: null, notCounted: 0, draft: p.draft.length > 0, error: (e as Error).message }
  }
}
/** A product's verdict as a list row needs it: the verdict, its reason, the mass check, each finding in a few words. */
export function rowCheck(g: ProductVerdict) {
  return {
    verdict: g.verdict, said: g.said, mass: { status: g.mass.status, said: g.mass.said }, covers: g.covers,
    // Beside the list's figures, in a few words: "18.5% of its mass", or "2 of 16 inputs" where a part's mass is unknown (G3-5).
    coversShort: g.coversShort,
    // G3-3: each figure's own verdict, for the badge ("cost warns, carbon fails"), and whether it is shown.
    figures: g.figures, shows: g.shows,
    costSharePct: g.coversShort.cost?.includes('of its mass') ? g.coverage.costShare : null, carbonSharePct: g.ready?.from === 'stated' && g.ready.share ? (Number(g.ready.share) * 100).toFixed(1) : g.coversShort.carbon?.includes('of its mass') ? g.coverage.carbonShare : null,
    findings: g.findings.filter((f) => f.verdict !== 'passes').map((f) => ({ check: f.check, verdict: f.verdict, short: f.short, said: f.said })),
    // G3-4: what passed too, so a person sees what was checked.
    passed: g.findings.filter((f) => f.verdict === 'passes').map((f) => ({ check: f.check, short: f.short, said: f.said })),
  }
}
const productRows = (ws: Workspace, ps = ws.products) => { const rec = recordedCosts(ws); return ps.map((p) => productRow(ws, p.id, rec)) }

/**
 * INT-1: what Site says while it has no bills: where a bill file already dropped stands (its state in words), so the
 * person is sent to the step that waits, not told to drop the file again.
 */
function siteEmpty(ws: Workspace): string {
  const waiting = ws.files.filter((f) => !!f.result.read.values.bill_log || f.result.kind.value === 'utility_bill').map((f) => ({ f, s: fileStage(ws, f) })).filter(({ s }) => s.stage === 'needs you' || s.stage === 'ready')
  if (!waiting.length) return 'Drop the site\'s utility bills (or a DOE ITAC workbook) on Records and post them.'
  return `${waiting.map(({ f, s }) => `${f.name} is on Records, waiting on you: ${s.said}`).join('. ')}. The bills show here once they are posted.`
}

/** ACT-1: what Forecast says to a company that keeps its books outside LCAPIX (a forecast from activity comes later). */
/** Stage 5: what the forecast waits for, said plainly, on the screen and on its export (never an empty forecast). */
export const NO_FORECAST = "The forecast is made from the site's utility bills, month by month: drop them (or an energy assessment) on Records and put them in the numbers."
export const PLAN_EMPTY = "The plan is the cuts the company is weighing: drop an energy assessment's recommendations on Records, or add a cut here in plain units (kWh, kW-months, MMBtu) with where its figures come from."

export function summary(ws: Workspace) {
  return {
    company: ws.company, files: ws.files.map((f) => fileRow(f, productNames(ws), ws)), products: productRows(ws),
    // LNK-2: what the site's records say it made, so Products offers to build those (each gets its share of the energy).
    site: ws.site.record ? { plant: ws.site.record.plant.id, year: ws.site.year ?? null, file: ws.site.itacFile ?? null, made: [...new Set((ws.site.made ?? []).map((m) => m.name))] } : null,
    // INT-1: every file that waits on the person, a bill held for approval included.
    needsYou: ws.files.filter((f) => fileStage(ws, f).stage === 'needs you').length,
    period: ws.period ?? null,
    // UI-8: the site and its grid region in words; the shell asks for them before any screen while the region is unset.
    facility: ws.facility ? { ...ws.facility, regionWords: regionWords(ws.facility.region) } : null,
    // T4, C3: the sites, for the shell's switcher (shown with two or more).
    sites: ws.sites ?? [],
    // ACT-1: where the books are kept; kept elsewhere, the shell hides the ledger's places.
    books: ws.books ?? 'lcapix',
  }
}

/** R11b: what is saved with a product for its footprint report, and the revision a change to it is made on. */
const wordsOf = (p: Product) => ({ contact: p.reportWords?.contact ?? '', purpose: p.reportWords?.purpose ?? '', rev: p.revision ?? 0 })

/** R8: a product's saved result read by one method, with the catalogue's results for the datasets it uses. */
async function viewOf(ctx: ApiCtx, p: Product, m: ViewMethod, asOf: string) {
  const res = productAnswer(p, asOf).saved
  const view = methodView(res, m, m === USUAL || !ctx.books ? new Map() : await ctx.books.methodValues(m, datasetsOf(res)))
  // Held back as the header holds its carbon: the page shows the reason in place of every category's total.
  const why = productCheck(ctx.ws, p, res).findings.find((f) => f.verdict === 'fails' && f.withholds?.includes('carbon'))
  return why ? { ...view, held: why.said } : view
}

async function route(ctx: ApiCtx, req: ApiRequest): Promise<ApiResponse> {
  const { ws, store, orgId } = ctx
  const [a, b, c] = req.path
  const body = req.body ?? {}
  const q = req.query ?? {}
  const asOf = q.asOf || today()
  const GET = req.method === 'GET', POST = req.method === 'POST' || req.method === 'PUT'

  if (!a && GET) return ok(summary(ws))
  // PER-1: the reporting year, chosen in one place (the bar every screen shows); null goes back to the year the bills cover.
  if (a === 'period' && POST) {
    const p = ws.period ?? { chosen: null, year: null, years: [] }
    const y = body.year == null || body.year === '' ? null : Number(body.year)
    if (y != null && !p.years.includes(y)) return fail(400, `${body.year} is not a year the records cover (they cover ${p.years.join(', ') || 'no year yet'})`)
    ws.period = { ...p, chosen: y }
    return ok({ period: ws.period }, true)
  }
  if (a === 'company' && POST) {
    if (!String(body.name ?? '').trim()) return fail(400, 'a company has a name')
    ws.company.name = String(body.name).trim().slice(0, 120)
    return ok(summary(ws), true)
  }

  // ── Records: files ──
  if (a === 'files') {
    // R6.7: the limits and what the company keeps, so the browser checks a drop before it sends it.
    if (!b && GET) return ok({ question: 'What do the records need from you?', files: ws.files.map((f) => fileRow(f, productNames(ws), ws)), room: (await store.room?.(orgId)) ?? null })
    if (!b && POST) {
      if (!req.file) return fail(400, 'drop a file')
      if (req.file.skipIfKept) {
        // A pull that got exactly what it got before: the kept file stands, nothing is read or counted twice.
        const sha256 = createHash('sha256').update(req.file.buf).digest('hex')
        const kept = ws.files.find((x) => x.sha256 === sha256)
        if (kept) return ok({ file: fileRow(kept, productNames(ws), ws), unchanged: true })
      }
      const f = await addFile(ws, store, orgId, req.file.buf, req.file.name)
      return ok({ file: fileRow(f, productNames(ws), ws), result: f.result }, true)
    }
    if (b && !c && GET) {
      const f = fileById(ws, b)
      // UI-6: a table whose layout is new shows its reading in words, from the kept file (nothing stored).
      const q1 = f.result.asked.find((x) => x.code === 'confirm_columns')
      type AsKind = ReadingWords & { ledger?: boolean; kind: string | null; roles: Record<string, string>; choices: Array<{ role: string; words: string }> }
      // T3: `kinds`, beside the reading and no part of it, is how the file would read as each kind of table a person can
      // say it is, so picking another shows its columns at once; `cells` is the first row, so a column not used can
      // still be told by what it holds.
      let reading: (AsKind & { cells: Record<string, string> }) | null = null, kinds: Array<AsKind & { words: string }> = []
      if (q1) {
        const buf = await store.getBytes(orgId, f.sha256).catch(() => null)
        if (buf) {
          const proposal = JSON.parse(q1.proposed) as { kind: string | null; roles: Record<string, string> }
          const t = toTable(buf, f.name), profiles = profile(t)
          const says = (kind: string | null) => TABLE_KINDS.find((k) => k.kind === kind)?.says ?? (kind === 'recommendations' ? 'recommended cuts' : kind === 'activity_log' ? 'a refrigerant, freight or travel log' : String(kind ?? 'a table').replace(/_/g, ' '))
          const asKind = (kind: string | null, roles: Record<string, string>, reason: string): AsKind => {
            // T9: a ledger offers every column a ledger can have, so a fund or an account read wrongly can be named.
            const ledger = kind === 'spend_by_account' && isLedger(t, Object.fromEntries(Object.entries(roles).map(([h, value]) => [h, { value }])))
            const can = ledger ? LEDGER_ROLES : TABLE_KINDS.find((k) => k.kind === kind)?.roles ?? []
            return {
              ...readingInWords(t, roles, ledger ? 'a general ledger' : says(kind), reason, kind), ...(ledger ? { ledger } : {}), kind, roles,
              choices: [...new Set([...can, ...Object.values(roles).filter(Boolean)])].map((role) => ({ role, words: roleWords(role, kind) })),
            }
          }
          const own = asKind(proposal.kind, proposal.kind ? proposal.roles : {}, q1.reason)
          const others = TABLE_KINDS.filter((k) => k.kind !== proposal.kind).map((k) => {
            const roles = Object.fromEntries(Object.entries(proposeRoles(t, profiles, k.kind as Kind)).filter(([, p]) => k.roles.includes(p.value) || (k.kind === 'spend_by_account' && LEDGER_ROLES.includes(p.value))).map(([h, p]) => [h, p.value]))
            return { ...asKind(k.kind, roles, 'you said so'), words: k.pick ?? k.says }
          })
          const named = TABLE_KINDS.find((k) => k.kind === proposal.kind)
          kinds = [...(proposal.kind ? [{ ...own, words: named?.pick ?? says(proposal.kind) }] : []), ...others, { ...asKind(NO_KIND.kind, {}, ''), words: NO_KIND.pick }]
          reading = { ...own, cells: t.rows[0]?.cells ?? {} }
        }
      }
      return ok({ file: fileRow(f, productNames(ws), ws), result: f.result, answers: f.answers, reading, kinds })
    }
    // A bill, credit memo or utility bill the books hold: approved, it is posted by V2's own code (approveDraft).
    if (b && c === 'post' && POST) {
      if (!ctx.books) return fail(400, 'posting to the books needs the database (the HTTP route or a journey on it)')
      const f = fileById(ws, b)
      if (!f.books && f.result.kind.value !== 'waste_manifest' && f.result.kind.value !== 'recommendations' && f.result.kind.value !== 'activity_log' && !f.result.read.values.bill_log) return fail(400, `${f.name} is not a bill, manifest or list of cuts the books take`)
      const out = await ctx.books.post(b, body)
      f.books = { becomes: f.books?.becomes ?? out.becomes ?? 'manifest', status: 'approved', postedId: out.postedId, ...(out.waiting ? { waiting: out.waiting } : {}) }
      return ok({ file: fileRow(f, productNames(ws), ws), posted: out }, true)
    }
    if (b && c === 'answers' && POST) {
      const answers = body.answers
      if (!answers || typeof answers !== 'object') return fail(400, 'answers is an object of question code to answer')
      // T3: a reading a person changed must still say what its kind cannot be read without, and hold each thing once.
      const asked = fileById(ws, b).result.asked.find((q) => q.code === 'confirm_columns')
      const given = answers.confirm_columns === undefined ? undefined : typeof answers.confirm_columns === 'string' ? JSON.parse(answers.confirm_columns) : answers.confirm_columns
      if (asked && given?.kind && JSON.stringify(given) !== JSON.stringify(JSON.parse(asked.proposed))) {
        const needs = stillNeeds(String(given.kind), given.roles ?? {})
        if (needs) return fail(400, needs)
      }
      const f = await answerFile(ws, store, orgId, b, Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])))
      return ok({ file: fileRow(f, productNames(ws), ws), result: f.result }, true)
    }
  }

  // ── The names items go by (S7, LNK-6) ──
  if (a === 'names') {
    if (!ctx.books) return fail(400, 'the names items go by are kept in the database')
    if (!b && GET) return ok({ waiting: await ctx.books.names() })
    if (b && !c && POST) {
      const id = Number(b)
      if (!Number.isInteger(id) || id <= 0) return fail(404, 'Name not found')
      if (!body?.item && !body?.newItem) return fail(400, 'say which item it is (one of the candidates), or make a new item')
      const out = await ctx.books.confirmName(id, body)
      // Written to the item tables directly (a new Library item included), not through the workspace's save.
      return ok({ confirmed: out, waiting: await ctx.books.names() })
    }
  }

  // ── Library ──
  if (a === 'library') {
    if (!b && GET) {
      // CHK-1: each item's verdict across the products that use it (a price, a factor, a unit that converts).
      const checks = Object.fromEntries([...itemVerdicts(ws)].map(([id, v]) => [id, { verdict: v.verdict, said: v.said, findings: v.findings.filter((f) => f.verdict !== 'passes').map((f) => ({ short: f.short, said: f.said })) }]))
      // R1: a suggestion is kept as held the first time it is shown (a record of what was proposed, and from what).
      const states = ctx.books ? await ctx.books.suggestionStates() : new Map<string, Map<string, SuggestionStatus>>()
      const suggestions = suggestionRows(ws, states)
      if (ctx.books) await ctx.books.holdSuggestions(suggestionItems(ws).flatMap(({ item }) => offerRecords(ws, item)))
      return ok({ items: Object.values(ws.library).map((i) => currentFirst(i, asOf)), bought: boughtItems(ws), made: madeItems(ws), checks, suggestions, studies: allStudies(), weightCovered: weightCovered(ws) })
    }
    // R1: a suggestion used (its dataset becomes the item's factor in every product using it, a stand-in when read from a
    // mix) or declined ("not this": it is not offered again; a dataset can still be chosen from the catalogue).
    if (b === 'suggestion' && POST) {
      // One item (itemId) or several at once (itemIds: "use every suggestion shown"), each product taking them in one version.
      const ids = Array.isArray(body.itemIds) ? body.itemIds.map(String) : [String(body.itemId ?? '')]
      if (!ids.length || ids.some((x: string) => !x)) return fail(400, 'name the item (itemId) or items (itemIds)')
      if (body.use !== true && body.use !== false) return fail(400, 'say use: true (use it) or use: false (not this)')
      // S5: one of the datasets offered can be named (datasetId, one item); without it, the one read from a stated material.
      const wanted = body.datasetId == null ? null : String(body.datasetId)
      if (wanted && ids.length > 1) return fail(400, 'name one item with a dataset')
      const open = suggestionItems(ws)
      const picked: Array<{ item: Item; rec: NonNullable<ReturnType<typeof recordOf>> }> = []
      for (const itemId of ids) {
        const found = open.find((x) => x.item.id === itemId)
        if (!found) return fail(400, `no bought item ${itemId} waits for a factor`)
        const offered = offerRecords(ws, found.item)
        const rec = wanted ? offered.find((r) => r.datasetId === wanted) : body.use ? recordOf(ws, found.item) : offered[0]
        if (!rec) return fail(400, wanted ? `that dataset is not one offered for ${found.item.name}: choose it from the catalogue` : `${found.item.name} has no dataset suggested: choose one from the catalogue`)
        picked.push({ item: found.item, rec })
      }
      if (body.use) {
        const out = putFactors(ws, picked.map(({ item, rec }) => ({
          itemId: item.id, factor: factorOfMatch(rec.match),
          note: `${item.name}: ${rec.standIn ? 'stand-in ' : ''}dataset used, read from its ${rec.on === 'name' ? 'name' : 'spec sheet'} ("${rec.text}")${rec.basis === 'kind' ? ': a guess from the sort of part, no material is stated' : ''}`,
        })))
        // The one used, and the others offered beside it turned down with it.
        if (ctx.books) await ctx.books.decideSuggestions(picked.flatMap(({ item, rec }) => offerRecords(ws, item).map((s) => ({ s, status: s.datasetId === rec.datasetId ? 'used' as const : 'declined' as const }))))
        return ok({ ...out, items: ids, status: 'used' }, true)
      }
      // "None of these": every dataset offered for the item.
      if (ctx.books) await ctx.books.decideSuggestions(picked.flatMap(({ item }) => offerRecords(ws, item).map((s) => ({ s, status: 'declined' as const }))))
      return ok({ items: ids, status: 'declined' })
    }
    // Gaps filled, one or many at once: each item with a dataset offered for it, or a published study's estimate (any of them,
    // a person's own choice). Each product takes them all in one version.
    if (b === 'fill' && POST) {
      const asked: Array<{ itemId: string; study?: string; datasetId?: string }> = Array.isArray(body.items) ? body.items : []
      if (!asked.length) return fail(400, 'say which parts (items), each with a study or a dataset')
      if (new Set(asked.map((x) => String(x?.itemId))).size !== asked.length) return fail(400, 'a part is named twice')
      const picked: Array<{ item: Item; used: string | null; put: Parameters<typeof putFactors>[1][number] }> = []
      for (const x of asked) {
        const itemId = String(x?.itemId ?? '')
        const holders = ws.products.map((p) => latestModel(p)).filter((m) => m.items[itemId])
        const item = ws.library[itemId] ?? holders[0]?.items[itemId]
        if (!item) return fail(400, `no Library item or bought item ${itemId || '(none named)'}`)
        if (holders.some((m) => partsListed(m, m.items[itemId]))) return fail(400, `${item.name} has its own parts listed in the same product, so their factors cover it: one here would count them twice`)
        if (x.study != null) {
          const key = String(x.study)
          if (!isStudy(key)) return fail(400, `no study ${key}`)
          picked.push({ item, used: null, put: { itemId, factor: factorOfStudy(key), note: `${item.name}: a published study's estimate used (${STUDIES[key].name}), until its supplier's own figure replaces it` } })
          continue
        }
        const rec = offerRecords(ws, item).find((r) => r.datasetId === String(x.datasetId ?? ''))
        // Not one its name or material points to: a person chose what it is most like, from the list the Weight tab shows. A
        // stand-in, and said so, so that any figure for the part itself comes before it.
        const like = rec ? null : pickOf(String(x.datasetId ?? ''))
        if (like) { picked.push({ item, used: null, put: { itemId, factor: factorOfMatch({ pick: like, why: '', standIn: true }), note: `${item.name}: counted as what it is most like, as a person chose (stand-in: ${PICKED[like].name})` } }); continue }
        if (!rec) return fail(400, `that dataset is not one to choose for ${item.name}: pick one from its list`)
        picked.push({ item, used: rec.datasetId, put: { itemId, factor: factorOfMatch(rec.match), note: `${item.name}: ${rec.standIn ? 'stand-in ' : ''}dataset used, read from its ${rec.on === 'name' ? 'name' : 'spec sheet'} ("${rec.text}")${rec.basis === 'kind' ? ': a guess from the sort of part, no material is stated' : ''}` } })
      }
      const offered = picked.map((x) => ({ used: x.used, recs: offerRecords(ws, x.item) }))
      const out = putFactors(ws, picked.map((x) => x.put))
      if (ctx.books) await ctx.books.decideSuggestions(offered.flatMap(({ used, recs }) => recs.map((s) => ({ s, status: s.datasetId === used ? 'used' as const : 'declined' as const }))))
      return ok({ ...out, items: asked.map((x) => String(x.itemId)) }, true)
    }
    // R1: the catalogue, searched by the words of a dataset's name (steel, "cold rolled", corrugated).
    if (b === 'catalogue' && GET) {
      if (!ctx.books) return fail(400, 'the catalogue is in the database')
      return ok({ datasets: await ctx.books.catalogue(String(q.q ?? '')) })
    }
    // R1: any catalogue dataset as an item's factor (carbon and every TRACI 2.1 category), per a unit the item is bought in.
    if (b === 'dataset' && POST) {
      if (!ctx.books) return fail(400, 'the catalogue is in the database')
      const itemId = String(body.itemId ?? '')
      const item = ws.library[itemId] ?? ws.products.map((p) => latestModel(p).items[itemId]).find(Boolean)
      if (!item) return fail(400, `no Library item or bought item ${itemId || '(none named)'}`)
      const d = await ctx.books.dataset(String(body.datasetId ?? ''))
      if (!d) return fail(400, `no catalogue dataset ${body.datasetId ?? '(none named)'} with carbon and every category`)
      const unit = factorUnit(d.unit)
      if (!unit) return fail(400, `${d.name} is per ${d.unit}, a distance people travel: not something an item is bought in or a part is carried by`)
      if (!isPiece(unit) && !unitFamilyOf(unit)) return fail(400, `${d.name} is per ${d.unit}, a unit the model cannot convert`)
      // R5a: a freight dataset (t*km) is for an item that carries a part as a transport leg. On an item a product buys and
      // uses as itself (bolts by the piece) it could only end as "not counted", so it is refused there, naming where.
      if (unit === 't*km') {
        const usedBy = ws.products.filter((p) => Object.values(latestModel(p).recipes).some((r) => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated].some((x) => x.itemId === itemId && !x.leg))).map((p) => p.name)
        if (usedBy.length) return fail(400, `${d.name} is per t*km, a distance a part is carried: ${item.name} is bought and used as itself in ${usedBy.join(', ')}, so it cannot take it. Add an item for the transport and put it on a step as a transport leg.`)
      }
      const factor = factorOfDataset({ ...d, unit })
      const out = putFactor(ws, itemId, factor, `${item.name}: dataset chosen from the catalogue (${d.name})`)
      // A choice made where a suggestion was offered is that suggestion used, or the offer declined.
      await ctx.books.decideSuggestions(offerRecords(ws, item).map((s) => ({ s, status: s.datasetId === d.id ? 'used' as const : 'declined' as const })))
      return ok(out, true)
    }
    if (b === 'items' && POST) return ok({ item: addLibraryItem(ws, { name: String(body.name ?? ''), category: body.category ? String(body.category) : undefined }) }, true)
    if (b === 'price' && POST) {
      const r = setLibraryPrice(ws, { itemId: String(body.itemId), value: String(body.value ?? ''), perUnit: String(body.perUnit ?? ''), source: String(body.source ?? ''), validFrom: body.validFrom ? String(body.validFrom) : undefined, published: body.sourceKind === 'published' && Number.isInteger(Number(body.year)) ? { year: Number(body.year), url: body.url ? String(body.url) : undefined } : undefined })
      return ok(r, true)
    }
    if (b === 'density' && POST) {
      return ok(setDensity(ws, { itemId: String(body.itemId ?? ''), value: String(body.value ?? ''), unit: body.unit ? String(body.unit) : undefined, source: String(body.source ?? ''), year: body.year ? String(body.year) : undefined, url: body.url ? String(body.url) : undefined }), true)
    }
    if (b === 'cited-factor' && POST) {
      return ok(setCitedFactor(ws, { itemId: String(body.itemId ?? ''), value: String(body.value ?? ''), perUnit: String(body.perUnit ?? ''), source: String(body.source ?? ''), year: String(body.year ?? ''), geography: String(body.geography ?? ''), kind: String(body.kind ?? ''), url: body.url ? String(body.url) : undefined }), true)
    }
    // T8: what an item weighs, from a 3D file of it.
    if (b === 'shape') {
      if (!ctx.books?.shapes) return fail(400, 'a weight from a 3D file is kept in the database')
      if (c && GET) return ok(await ctx.books.shapes.read(c))
      if (!c && POST) return ok(await ctx.books.shapes.save(body ?? {}), true)
    }
    // Many parts weighed at once from a 3D file the browser read (lib/shapes/read-worker.ts): their names and volumes, no file.
    if (b === 'shapes' && POST) {
      if (!ctx.books?.shapes) return fail(400, 'a weight from a 3D file is kept in the database')
      return ok(await ctx.books.shapes.saveMany(body ?? {}), true)
    }
    // Weights typed for many parts, or for the product itself, one Save.
    if (b === 'weights' && POST) {
      const rows: any[] = Array.isArray(body.rows) ? body.rows : []
      if (!rows.length) return fail(400, 'say what each part weighs (rows)')
      const out = setWeights(ws, rows.map((r) => ({ itemId: String(r?.itemId ?? ''), value: String(r?.value ?? ''), unit: r?.unit ? String(r.unit) : undefined, source: String(r?.source ?? body.source ?? ''), sourceKind: body.sourceKind ? String(body.sourceKind) : undefined, year: body.year ? String(body.year) : undefined })))
      for (const r of rows) await ctx.books?.shapes?.end(String(r.itemId))
      return ok({ ...out, items: rows.map((r) => String(r.itemId)) }, true)
    }
    if (b === 'weight' && POST) {
      await ctx.books?.shapes?.end(String(body.itemId ?? ''))
      return ok(setWeight(ws, { itemId: String(body.itemId ?? ''), value: String(body.value ?? ''), unit: body.unit ? String(body.unit) : undefined, source: String(body.source ?? ''), sourceKind: body.sourceKind ? String(body.sourceKind) : undefined, year: body.year ? String(body.year) : undefined, url: body.url ? String(body.url) : undefined }), true)
    }
    if (b === 'factor' && POST) {
      const r = attachDocumentFactor(ws, { fileId: String(body.fileId), figure: String(body.figure), itemId: String(body.itemId), geography: body.geography ? String(body.geography) : undefined })
      return ok(r, true)
    }
  }

  // ── A part's own list: what may be joined to a product, or to the one a list would make; with `item`, what one match would do;
  // with `lists`, what each list that stands beside the product's own would add ──
  if (a === 'joins' && !b && GET) {
    const to = { productId: q.product || undefined, listFileId: q.list || undefined, name: q.name }
    if (q.lists) {
      const read = (x: string | undefined): any[] => { try { const v = JSON.parse(x || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
      return ok({ lists: listPreviews(ws, to, read(q.joins).map(joinAsked), read(q.lists).map(listAsked)) })
    }
    return ok(q.item ? joinPreview(ws, to, joinAsked({ itemId: q.item, fileId: q.file, part: q.part, keep: q.keep })) : joinOffers(ws, to))
  }

  // ── Products ──
  if (a === 'products') {
    if (!b && GET) return ok({ question: 'What do our products cost and emit?', products: productRows(ws) })
    if (!b && POST) {
      const from = String(body.from ?? '')
      if (from === 'parts-list') { const p = productFromPartsList(ws, { listFileId: body.listFileId ? String(body.listFileId) : '', specsFileId: body.specsFileId ? String(body.specsFileId) : undefined, name: String(body.name || 'New product'), joins: Array.isArray(body.joins) ? body.joins.map(joinAsked) : [], lists: Array.isArray(body.lists) ? body.lists.map(listAsked) : [] }); return ok({ products: [productRow(ws, p.id)] }, true) }
      if (from === 'odoo') { const ps = productsFromOdoo(ws, body); return ok({ products: productRows(ws, ps) }, true) }
      if (from === 'blank') { const p = newProduct(ws, { name: String(body.name || 'New product') }); return ok({ products: [productRow(ws, p.id)] }, true) }
      if (from === 'site') { const ps = productFromSite(ws); return ok({ products: productRows(ws, ps) }, true) }
      if (from === 'sap') { const ps = productsFromSap(ws, { files: (body.files ?? []).map(String) }); return ok({ products: productRows(ws, ps) }, true) }
      return fail(400, 'from is parts-list, odoo, sap, blank or site')
    }
    if (b && !c && GET) return ok(productDetail(ws, b, asOf))
    // Every part by weight, what is counted and what could fill each gap (lib/workspace/weights.ts), of the saved product.
    if (b && c === 'gaps' && GET) {
      const p = productById(ws, b)
      return ok({ itemId: p.itemId, rev: p.revision ?? 0, draft: p.draft.length > 0, ...weightPicture(productAnswer(p, asOf).saved, latestModel(p)), studies: allStudies(), datasets: allDatasets() })
    }
    // R8: the saved product read by one impact method (a view: nothing is saved), or, beside another product, both by the
    // same one; two methods in one comparison are refused. missing=<category> (or missing=all) names what has no factor.
    if (b && c === 'method' && GET) {
      const m = q.m || USUAL
      if (!isViewMethod(m) || (q.withMethod && !isViewMethod(q.withMethod))) return fail(400, `the method is one of ${VIEW_METHODS.join(', ')}`)
      const mixed = refuseMixed([m, ...(q.withMethod ? [q.withMethod] : [])])
      if (mixed) return fail(400, mixed)
      const p = productById(ws, b)
      if (q.missing) {
        const names = missingNames(productAnswer(p, asOf).saved, m, q.missing === 'all' ? null : q.missing)
        return names ? ok({ method: m, names }) : fail(400, `${m} has no category ${q.missing}`)
      }
      const other = q.with ? productById(ws, q.with) : null
      return ok({ methods: VIEW_METHODS, view: await viewOf(ctx, p, m, asOf), ...(other ? { with: { id: other.id, name: other.name, view: await viewOf(ctx, other, m, asOf) } } : {}) })
    }
    if (b && (c === 'edit' || c === 'save' || c === 'discard' || c === 'join' || c === 'list' || c === 'not-part' || c === 'whole') && POST) {
      const p = productById(ws, b)
      if (body.rev != null && Number(body.rev) !== (p.revision ?? 0)) return fail(409, `${p.name} changed since you opened it (another person or tab saved first): reload it and make the change again`)
      p.revision = (p.revision ?? 0) + 1
    }
    if (b && c === 'edit' && POST) {
      const p = productById(ws, b)
      const x = body.args ?? {}
      switch (body.action) {
        case 'addOperation': editor.addOperation(p, { name: String(x.name ?? '').trim() || 'Operation', seq: Number(x.seq) || 10, group: x.group || undefined, workCentre: x.workCentre || undefined }); break
        case 'updateOperation': editor.updateOperation(p, String(x.operationId), x.patch ?? {}); break
        case 'removeOperation': editor.removeOperation(p, String(x.operationId)); break
        case 'addFromLibrary': editor.addFromLibrary(ws, p, { itemId: String(x.itemId), operationId: String(x.operationId), quantity: x.quantity === '' || x.quantity == null ? null : String(x.quantity), unit: String(x.unit ?? ''), label: x.label || undefined }); break
        case 'addLeg': editor.addLeg(ws, p, { itemId: String(x.itemId), operationId: String(x.operationId), carries: String(x.carries ?? ''), distanceKm: String(x.distanceKm ?? ''), label: x.label || undefined }); break
        case 'setQuantity': editor.setQuantity(p, String(x.inputId), x.quantity === '' || x.quantity == null ? null : String(x.quantity), x.perOne === true); break
        case 'moveInput': editor.moveInput(p, String(x.inputId), String(x.operationId)); break
        case 'removeInput': editor.removeInput(p, String(x.inputId)); break
        case 'setStepTime': editor.setStepTime(p, String(x.operationId), { quantity: x.quantity === '' || x.quantity == null ? null : String(x.quantity), unit: String(x.unit ?? ''), perOne: x.perOne === true, source: x.source ? String(x.source) : undefined }); break
        case 'groupIntoSubItem': editor.groupIntoSubItem(p, { operationIds: (x.operationIds ?? []).map(String), name: String(x.name ?? '').trim() || 'Sub-assembly' }); break
        default: return fail(400, `no editor action ${body.action}`)
      }
      return ok(productDetail(ws, b, asOf), true)
    }
    if (b && c === 'save' && POST) { saveProductDraft(ws, productById(ws, b), body.note); return ok(productDetail(ws, b, asOf), true) }
    if (b && c === 'join' && POST) { const { alsoSaved } = joinToProduct(ws, productById(ws, b), joinAsked(body)); return ok({ ...productDetail(ws, b, asOf), alsoSaved }, true) }
    if (b && c === 'list' && POST) { const { alsoSaved } = listToProduct(ws, productById(ws, b), listAsked(body)); return ok({ ...productDetail(ws, b, asOf), alsoSaved }, true) }
    if (b && c === 'not-part' && POST) { notPart(productById(ws, b), Array.isArray(body.inputIds) ? body.inputIds.map(String) : []); return ok(productDetail(ws, b, asOf), true) }
    if (b && c === 'whole' && POST) {
      const p = productById(ws, b), itemId = String(body.itemId ?? ''), use = body.whole !== false
      const w = weightPicture(productAnswer(p, asOf).saved, latestModel(p)).wholes.find((x) => x.itemId === itemId)
      if (!w || (use && !w.fill) || (!use && !w.factor)) return fail(400, use ? 'no one figure fits the whole of that part of the product' : 'that is counted by its parts already')
      const { products } = countWhole(ws, { itemId, study: use ? w.fill!.id as StudyKey : null })
      return ok({ ...productDetail(ws, b, asOf), alsoSaved: products.filter((x) => x !== b) }, true)
    }
    if (b && c === 'discard' && POST) { discardDraft(productById(ws, b)); return ok(productDetail(ws, b, asOf), true) }
    if (b && c === 'modelling' && (GET || POST)) {
      if (!ctx.books?.modelling) return fail(400, 'this is worked out in the books (the HTTP route or a journey on the database)')
      return ok(await ctx.books.modelling(b, POST ? String(body?.action ?? '') : null, body ?? {}, asOf), POST)
    }
    if (b && c === 'ratings' && POST) {
      if (!ctx.books?.rate) return fail(400, 'this is worked out in the books (the HTTP route or a journey on the database)')
      const said = await ctx.books.rate(b, body ?? {}, asOf)
      return ok({ ...productDetail(ws, b, asOf), said }, true)
    }
    if (b && c === 'report-words' && POST) {
      // R11b: who to ask about its footprint report, and why it is made. A blank empties it.
      const p = productById(ws, b)
      if (body.rev == null) return fail(400, 'say which revision of the product this change was made on')
      if (Number(body.rev) !== (p.revision ?? 0)) return fail(409, `${p.name} changed since you opened it (another person or tab saved first): reload it and make the change again`)
      const said = { ...p.reportWords }
      for (const [k, name] of [['contact', 'who to ask'], ['purpose', 'why it was made']] as const) {
        if (body[k] === undefined) continue
        const words = String(body[k] ?? '').trim()
        if (words.length > 500) return fail(400, `${name} has ${words.length} letters, and at most 500 are kept: shorten it`)
        if (words) said[k] = words
        else delete said[k]
      }
      p.reportWords = said
      p.revision = (p.revision ?? 0) + 1
      return ok({ words: wordsOf(p) }, true)
    }
    if (b && c === 'made-at' && POST) { setMadeAt(ws, productById(ws, b), body.placeId == null || body.placeId === '' ? null : String(body.placeId)); return ok(productDetail(ws, b, asOf), true) }
    if (b && c === 'positions' && POST) {
      const p = productById(ws, b)
      if (typeof body.nodeId !== 'string' || !Number.isFinite(body.x) || !Number.isFinite(body.y)) return fail(400, 'a position is nodeId, x and y')
      p.positions[body.nodeId] = { x: Math.round(body.x), y: Math.round(body.y) }
      return ok({ positions: p.positions }, true)
    }
  }

  // ── Site, plan, forecast ──
  if (a === 'coverage' && GET) return ok(coverageGrid(ws))
  if (a === 'ties' && GET) return ok(ties(ws))
  if (a === 'site' && b === 'facility' && POST) {
    if (!ctx.books) return fail(400, 'a facility is changed in the books (the HTTP route or a journey on the database)')
    return ok({ facility: await ctx.books.facility(body) }, true)
  }
  if (a === 'site' && b === 'what-if' && POST) {
    const out = siteWhatIf(ws, body ?? {})
    return out ? ok(out) : fail(400, "the site has no utility bills in the books yet: drop its bills or ITAC workbook on Records")
  }
  if (a === 'site' && GET && q.site) {
    // T4, C3: one site alone. Its own bills, inventory and peers; what is kept for the whole company (the accounts, the
    // products' shares, the other records) is not shown as the site's.
    const one = ctx.books?.siteOf ? await ctx.books.siteOf(Number(q.site)) : null
    if (!one) return fail(404, 'no such site in this company')
    const question = 'What does this site cost and emit, and what are we missing?'
    if (!one.books) return ok({ question, site: one.site, empty: `No bills for ${one.site.name} in the records yet: drop its utility bills on Records, or pick All sites.` })
    const b1 = one.books
    const own: Workspace = {
      ...ws, products: [], facility: one.site,
      site: { record: b1.record, emissions: b1.emissions, year: b1.year, facilities: b1.facilities, charges: b1.charges, demand: b1.demand, records: b1.records, region: b1.region, periodBills: b1.periodBills, cost: b1.cost } as Workspace['site'],
    }
    const site = siteAnswer(own)
    return site ? ok({ ...site, site: one.site, coverage: null, reconciliation: null, ledger: null }) : fail(404, 'no such site in this company')
  }
  if (a === 'site' && GET) {
    const site = siteAnswer(ws)
    if (!site) {
      // No bills yet. A company with the year's profit and loss (Odoo's journal, say) still sees where its dollars land
      // (Shreya, 2026-12-10); with no profit and loss either, Site's empty state stays as it was.
      const year = ws.period?.year ?? null
      const books = year != null && ws.site.booksYear && ws.site.booksYear.year === year ? ws.site.booksYear : null
      const ledger = books && ctx.books?.ledgerFlows ? siteLedger(ws, books, null, await ctx.books.ledgerFlows()) : null
      // T9: accounts that wait to be placed, or none known to be a cost: said in place of a figure, or under it.
      const open = costOpen(books)
      return ok({ question: 'What does this site cost and emit, and what are we missing?', empty: siteEmpty(ws), ...(ledger ? { ledger } : {}), ...(open ? { costOpen: open } : {}) })
    }
    // The ledger: where every dollar of the year's cost of making lands (lib/workspace/ledger.ts), beside the bills' tie.
    const year = Number(ws.site.year ?? site.plant.fiscalYear.value)
    const books = ws.site.booksYear && ws.site.booksYear.year === year ? ws.site.booksYear : null
    const flows = ctx.books?.ledgerFlows ? await ctx.books.ledgerFlows() : null
    // A failing site verdict that holds back the spend (the same bill twice) holds the ledger back too.
    const open = costOpen(books)
    return ok({ ...site, ledger: site.withheld.includes('spend') ? null : siteLedger(ws, books, site.reconciliation, flows), ...(open ? { costOpen: open } : {}) })
  }
  if (a === 'plan' && b === 'targets') {
    if (!ctx.books?.targets || !ctx.books.saveTarget) return fail(400, 'targets are kept in the books')
    if (POST) await ctx.books.saveTarget(body)
    return ok({ targets: await ctx.books.targets(), sites: ws.sites ?? [], year: ws.site.year ?? null }, POST)
  }
  if (a === 'plan') {
    // Stage 5: the plan is the company's cuts (V2's initiatives): an assessment's recommendations file, an ITAC workbook's
    // import, or a cut typed in plain units. A confirmed recommendations file not in the plan yet is offered here.
    const plan = () => planAnswer(ws, q.budget || '20000')
    if (!b && GET) {
      const p = plan()
      return ok(p.options.length || p.waiting.length ? p : { question: p.question, empty: PLAN_EMPTY, waiting: [] })
    }
    if (b === 'status' && POST) {
      if (!STATUSES.includes(body.status)) return fail(400, `a status is one of ${STATUSES.join(', ')}`)
      setStatus(ws, String(body.id), body.status)
      return ok(plan(), true)
    }
    if (b === 'cuts' && POST) {
      if (!ctx.books) return fail(400, 'a cut is kept in the database')
      await ctx.books.cut(body ?? {})
      return ok(plan(), true)
    }
    if (b === 'in-service' && POST) {
      if (!ctx.books) return fail(400, 'a cut is kept in the database')
      const date = body?.date ? String(body.date) : null
      await ctx.books.inService(initiativeOf(ws, String(body?.id ?? '')), date)
      return ok(plan(), true)
    }
  }
  if (a === 'forecast' && GET) {
    // Stage 5: from the bills, for every company (books kept here or elsewhere); a company with no bills is told so.
    // R3: from production when the plant's steps carry its energy.
    const chosen = (q.chosen ?? '').split(',').filter(Boolean)
    return ok(forecastAnswer(ws, { chosen, years: q.years ? Number(q.years) : undefined }) ?? { question: 'What will the coming years cost and emit?', empty: NO_FORECAST })
  }
  if (a === 'forecast' && b === 'plans' && POST) {
    if (!ctx.books) return fail(400, 'a production plan is kept in the database')
    if (!productionMode(ws).use) return fail(400, ws.forecast.production ? 'The forecast works from the bills here, so a production plan would change nothing: give the products\' steps their drivers on the map first' : 'No product here carries a driver from the map, so the forecast works from the bills')
    const changed = await ctx.books.plans(body ?? {})
    return ok({ changed, ...(forecastAnswer(ws) ?? {}) }, changed > 0)
  }

  // ── Home (HOME-1) ──
  if (a === 'home' && b === 'bill' && POST) {
    if (!ctx.books?.billAnswer) return fail(400, 'an answer about a bill is kept in the database')
    await ctx.books.billAnswer(body ?? {})
    return ok({ bills: billsNow(ws) }, true)
  }
  if (a === 'home' && GET) return ok(homeAnswer(ws, ctx.books && ws.site.year != null ? await ctx.books.trace(ws.site.year) : null))

  // ── Reports ──
  if (a === 'reports') {
    if (!b && GET) return ok({ question: 'What can I hand to someone else?', reports: reportCatalogue(ws), methods: VIEW_METHODS, capacity: ctx.books ? await ctx.books.capacity() : [] })
    // Stage 6: the retailer and CDP pack for the reporting year, every figure traced to its bills and rows.
    if (b === 'pack' && GET) {
      const pack = packAnswer(ws, ctx.books && ws.site.year != null ? await ctx.books.trace(ws.site.year) : null)
      if (!q.format || q.format === 'json') return ok(pack)
      if (pack.empty != null) return fail(400, pack.empty)
      const ready = pack as PackReady
      if (!ready.ready) return fail(400, `the pack is not ready: ${ready.checks.filter((c) => c.verdict === 'fails').map((c) => c.said).join('; ') || 'no scope is counted yet'}`)
      const name = `carbon-pack-${ready.year}`
      if (q.format === 'csv') return download(packCsv(ready), 'text/csv; charset=utf-8', `${name}.csv`)
      if (q.format === 'html') return download(packHtml(ready), 'text/html; charset=utf-8', `${name}.html`)
      if (q.format === 'pdf') return download(await packPdf(ready), 'application/pdf', `${name}.pdf`)
      return fail(400, 'a pack is json, csv, html or pdf')
    }
    if (b === 'product' && c && GET) {
      // TR-1: with inputs left out, the person states the share and why (it goes into the cut-off); never a silent 0%.
      const stated = { leftOut: q.leftOut, why: q.why }
      const need = reportNeeds(ws, c, stated, asOf)
      if (need) return fail(400, need)
      // R8: a report can carry one more method beside its usual figures: its own section, never added to them.
      const by = q.method || USUAL
      if (!isViewMethod(by)) return fail(400, `the method is one of ${VIEW_METHODS.join(', ')}`)
      const r = { ...productReport(ws, c, asOf, stated), alsoBy: by === USUAL ? null : await viewOf(ctx, productById(ws, c), by, asOf) }
      const name = `${c}-v${r.product.version}`
      switch (q.format ?? 'json') {
        case 'html': return download(productReportHtml(r), 'text/html; charset=utf-8', `${name}.html`)
        case 'csv': return download(productReportCsv(r), 'text/csv; charset=utf-8', `${name}.csv`)
        case 'pdf': return download(await productReportPdf(r, ws.company.name), 'application/pdf', `${name}.pdf`)
        case 'pptx': return download(await productReportPptx(r), 'application/vnd.openxmlformats-officedocument.presentationml.presentation', `${name}.pptx`)
        default: return ok(r)
      }
    }
    // R4: cost per product, for the plant's own accountant.
    if (b === 'cost' && GET) {
      if (!costReady(ws, asOf)) return fail(400, 'no product can be computed yet: add one with its steps and parts')
      return download(costWorkbook(ws, asOf, ctx.books ? await ctx.books.capacity() : []), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `cost-per-product-${asOf}.xlsx`)
    }
    if (b === 'pact' && c && POST) {
      const out = pactFootprint(ws, c, (body.stated ?? {}) as PactStated, { asOf })
      return ok(out)
    }
    // R4: the same footprint as a PDF for the person who receives it; what was stated comes as the query's JSON.
    if (b === 'pact' && c && GET && q.format === 'pdf') {
      let stated: PactStated = {}
      try { stated = JSON.parse(q.stated || '{}') } catch { return fail(400, 'what was stated is not readable') }
      // R4: the footprint the screen checked, at the time it was made (the id is the content's, so only created moves).
      const created = typeof q.created === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(q.created) ? q.created : undefined
      const out = pactFootprint(ws, c, stated, { asOf, created })
      if (!out.doc) return fail(400, `the footprint is not ready: ${out.needs.map((n) => n.why).join('; ')}`)
      if (out.errors.length) return fail(400, `the footprint breaks PACT: ${out.errors.join('; ')}`)
      return download(await pactPdf(out), 'application/pdf', `${c}-pact.pdf`)
    }
    // V2 sprint, R11: the ratings, the ISO 14067 report and the EPD draft. JSON is the preview: the same blocks the page and the PDF are made from.
    if ((b === 'quality' || b === 'iso14067' || b === 'epd') && c && GET) {
      const entry = reportCatalogue({ ...ws, products: [productById(ws, c)] }).find((e) => e.id === `${b}:${c}`)
      if (!entry?.ready) { const need = entry?.needs.join('; ') ?? ''; return fail(400, need.startsWith('Not ready') ? need : `this report still needs ${need}`) }
      const p = productById(ws, c), res = productAnswer({ ...p, draft: [] }, asOf).saved, typed = (x?: string) => x?.trim().slice(0, 500)
      const values = b === 'quality' || !ctx.books ? new Map() : await ctx.books.methodValues('EN 15804+A2', datasetsOf(res))
      const beside = b === 'iso14067' && ctx.books?.modelling ? await ctx.books.modelling(c, null, {}, asOf) as any : null
      const out = b === 'quality' ? qualityReport(ws, c, { asOf }) : b === 'epd' ? epdDraft(ws, c, { values, asOf })
        : isoReport(ws, c, { en: methodView(res, 'EN 15804+A2', values), stated: { contact: typed(q.contact), purpose: typed(q.purpose) }, beside: beside ? { afterUse: beside.afterUse, scenarios: beside.scenarios.columns } : {}, asOf })
      const name = `${c}-${b === 'quality' ? 'data-quality' : b === 'epd' ? 'epd-draft' : 'footprint-iso14067'}`
      if (q.format === 'html') return download(documentHtml(out.document), 'text/html; charset=utf-8', `${name}.html`)
      if (q.format === 'pdf') return download(await documentPdf(out.document), 'application/pdf', `${name}.pdf`)
      return ok({ document: out.document, ...(b === 'iso14067' ? { words: wordsOf(p) } : {}), ...('items' in out ? { stated: out.stated, of: out.items.length, notStated: out.items.filter((x) => !x.stated).map(({ id, item, said, fix }) => ({ id, item, said, fix })) } : {}) })
    }
    if ((b === 'site' || b === 'plan' || b === 'forecast') && GET) {
      // The plan's report from the company's own initiatives or an ITAC record, as the Plan screen answers (Stage Z part 2).
      const data: any = b === 'site' ? siteAnswer(ws) : b === 'plan' ? (ws.plan.initiatives?.length ? planAnswer(ws, q.budget || '20000') : null) : forecastAnswer(ws, { chosen: (q.chosen ?? '').split(',').filter(Boolean) })
      if (!data && b === 'forecast') return fail(400, NO_FORECAST)
      if (!data) return fail(400, 'the site has no utility bills in the books yet (or no recommendations, for the plan)')
      if (q.format === 'csv') {
        const rows = b === 'site' ? data.cost.byKind : b === 'plan' ? data.options.map((o: any) => ({ ...o, saved: undefined, kwh: o.saved.kwh, mmbtu: o.saved.mmbtu })) : data.rows.map((r: any) => ({ year: r.year, ...(r.units != null ? { units: r.units } : {}), kwh: r.kwh, mmbtu: r.mmbtu, cost: r.cost.reference, costLow: r.cost.low, costHigh: r.cost.high, carbonT: r.carbonT, withPlanCost: r.withPlan?.cost ?? '', withPlanCarbonT: r.withPlan?.carbonT ?? '' }))
        return download(tableCsv(rows), 'text/csv; charset=utf-8', `${b}.csv`)
      }
      return ok(data)
    }
  }
  return fail(404, `no ${req.method} /api/w/${req.path.join('/')}`)
}

/** Run one request; a person's mistake comes back as a 400 with a sentence, never as a crash. */
export async function handle(ctx: ApiCtx, req: ApiRequest): Promise<ApiResponse> {
  try {
    return await route(ctx, req)
  } catch (e) {
    // R6.7: a file the company may not keep is a 413, with its sentence.
    if (e instanceof UploadRefused) return fail(e.status, e.message)
    if (e instanceof WorkspaceError || e instanceof ModelError || e instanceof HeldReadingError || e instanceof BooksError) return fail(400, e.message)
    if ((e as Error)?.message?.startsWith('[DecimalError]')) return fail(400, 'a number was not a number')
    throw e
  }
}
