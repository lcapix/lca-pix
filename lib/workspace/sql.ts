/**
 * The /w workspace in V2's tables (plan 08, stage P1; migrate-235; Shreya's decisions of 2026-11-18).
 *
 * A request loads the company's view from the tables (loadWorkspace), the logic in lib/workspace works on it as it
 * always has, and only what the request changed is written back (persistWorkspace), inside the caller's org-scoped
 * transaction so row-level security holds. A refused request keeps nothing (serveWorkspace rolls it back).
 *   files      documents and document_files (the bytes); the reading in document_drafts (becomes 'reading': the reading
 *              kept as JSON evidence, held until a person confirms it), the person's answers in document_draft_answers
 *   Library    stock_items flagged library, keyed by the Library's own ids, with dated item_prices and item_factors
 *   a product  products; its items under the product's key (stock_items.item_key '<product>/<item>'); its recipes,
 *              operations and inputs by stable keys; every save its own version (product_versions, S9). A change closes the old
 *              price, factor or recipe the day before and starts the new one that day; a row written the same day is
 *              replaced in place (D1). The open draft as typed scenario_changes (D2); canvas positions; its files
 *   the site   the ITAC record and its peers kept with the ITAC file's reading (evidence), until P2 makes ITAC one
 *              importer into facilities and meters
 *   the plan   each ITAC recommendation's status as an initiative, in V2's statuses
 *   settings   org_settings (forecast years and case, the ITAC plant); intake's layout answers
 * A product row carries a revision; a write made from an older one is refused (WorkspaceConflict, HTTP 409).
 */
import { checkRoom, companyRoom } from '@/lib/uploads/room'
import { createHash } from 'node:crypto'
import { yearTrace } from '@/lib/reports/trace'
import { clip } from '@/lib/text/clip'
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { keepOriginal } from '@/lib/books/document-store'
import { approveDraft, holdOnReading, holdRead } from '@/lib/books/drafts'
import { keepsLedger } from '@/lib/ledger/settings'
import { billYears } from '@/lib/activity/bills'
import { draftFrom } from '@/lib/books/read-invoice'
import { setUpBooks } from '@/lib/ledger/setup'
import { syncListAssets } from '@/lib/plant/asset-rows'
import { FacilityPatch } from '@/lib/ledger/sites'
import { addHours, addJob, PRODUCTION_HOURS } from '@/lib/costing/jobs'
import { latestShares, runShares, withExact, workShares } from './shares'
import { addManifest, CONTAINER_TYPES, MANIFEST_UNITS } from '@/lib/ledger/manifests'
import { fiscalYearOf, openFiscalYear } from '@/lib/ledger/books'
import { facilityInventory, runEmissions, runFacilityYears } from '@/lib/carbon/emissions'
import { addParty } from '@/lib/ledger/payables'
import { enterUtilityBill } from '@/lib/ledger/utility-bills'
import { SERVICE_KINDS } from '@/lib/ledger/sites'
import { seedSite } from '@/lib/ledger/sites'
import { OPEN_START } from '@/lib/model/store'
import type { Change, CoProducts, DatedValue, FactorValue, Input, Item, Model, Operation, Recipe, Source } from '@/lib/model/types'
import { IMPACT_CODES, IMPACT_METHOD, impactOf, isImpactCode, type ImpactCode } from '@/lib/model/impacts'
import { handle, versionFigures, type ApiRequest, type ApiResponse, type BooksHooks } from './api'
import { recordedCosts, recordedFor } from './records'
import { cloneWorkspace, fileState, lineCount, linesLoaded, WorkspaceError, withoutLines } from './files'
import { importItac, superIdOf } from './itac-import'
import { listInitiatives } from '@/lib/projects/initiatives'
import { forecastBase } from '@/lib/forecast/base'
import { loadProduction, savePlans } from '@/lib/forecast/production'
import { answerBill, keepRun, loadKept, unitMoves } from '@/lib/forecast/runs'
import { addTypedCut, postRecommendations, setInService } from '@/lib/forecast/cuts'
import { initiativeOf, planOptions } from './plan'
import { postActivityLog } from '@/lib/site/activity-log'
import { saveTarget, targetStates } from '@/lib/site/targets'
import { recordYears, siteFromBooks } from './site-books'
import { LIBRARY_ITEMS } from './library'
import type { WorkspaceStore } from './store'
import type { PlanStatus, Product, ProductVersion, Workspace, WsFile } from './types'
import { keepOwnName, keepOwnNames, keepSpelling, waitingNames, confirmName } from '@/lib/items/identities'
import { pricePurchases, purchaseStatus, withPriceNotes } from '@/lib/items/purchase-prices'
import { catalogueDataset, decideSuggestions, holdSuggestions, methodValues, searchCatalogue, suggestionStates } from '@/lib/factors/catalogue'
import { money } from '@/lib/exact-money'
import { batchesOf, loadPlaces, withPlant } from '@/lib/plant/places'
import { siteGridFactor } from '@/lib/plant/grid'
import { carryOf } from '@/lib/plant/carry'
import { wasteState, wasteSummary } from '@/lib/plant/waste'
import { isWasteItem } from '@/lib/model/engine'
import { unitFamily, type Family } from '@/lib/units'
import { loadBooksYear } from '@/lib/workspace/books-year'

type Conn = PoolConnection

/** The party bills go to when neither the log nor the person names the utility (fault 3, doc 14 R0). */
export const UNNAMED_UTILITY = 'Utility (the records do not name it)'

/** Another person (or tab) changed the product first: nothing of this request is kept (HTTP 409). */
export class WorkspaceConflict extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspaceConflict'
  }
}

/** A refused request: its answer is returned and everything it wrote is rolled back (a dropped file's bytes too). */
export class WorkspaceRollback extends Error {
  constructor(readonly response: ApiResponse) {
    super('rolled back')
    this.name = 'WorkspaceRollback'
  }
}

// ---- small helpers -----------------------------------------------------------------------------------------------

async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}
async function ins(conn: Conn, sql: string, params: unknown[]): Promise<number> {
  const [r] = await conn.query(sql, params)
  return Number((r as any).insertId)
}
async function run(conn: Conn, sql: string, params: unknown[]): Promise<number> {
  const [r] = await conn.query(sql, params)
  return Number((r as any).affectedRows ?? (r as any).rowCount ?? 0)
}
const today = () => new Date().toISOString().slice(0, 10)
const dayBefore = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() - 1)
  return t.toISOString().slice(0, 10)
}
/** A stored number as the model writes it (no trailing zeros). */
const num = (v: unknown): string | null => (v == null ? null : new Decimal(String(v)).toFixed())
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const nn = <T>(v: T | undefined): T | null => (v === undefined ? null : v)
const sourceCols = (s: Source) => [clip(s.label, 255), s.url?.slice(0, 500) ?? null, s.kind, s.year ?? null]
const sourceOf = (label: string, kind: Source['kind'], url: string | null, year: number | null): Source => ({
  label, kind, ...(url ? { url } : {}), ...(year != null ? { year: Number(year) } : {}),
})
/** A factor's other categories as content (R1): its values, where each is not the factor's own source, and its dataset. */
const impactsKey = (v: Partial<Pick<FactorValue, 'impacts' | 'impactSources' | 'dataset'>>) => !v.impacts && !v.dataset ? '' : JSON.stringify([
  IMPACT_CODES.map((k) => num(v.impacts?.[k] ?? null)), IMPACT_CODES.map((k) => v.impactSources?.[k] ?? null), v.dataset ?? null,
])
/** A dated value as content, to tell what a change added or removed. Rule and region stay last (ruleUnit reads them so). */
const valueKey = (v: DatedValue & { rule?: string; region?: string | null } & Partial<Pick<FactorValue, 'impacts' | 'impactSources' | 'dataset'>>) =>
  [num(v.value), v.perUnit, v.validFrom ?? '', v.validTo ?? '', v.source.label, v.source.kind, v.source.url ?? '', v.source.year ?? '', impactsKey(v), v.rule ?? '', v.region ?? ''].join('|')
const scalarsKey = (i: Item) =>
  JSON.stringify([i.name, i.category, i.perPurchase === undefined ? 'unset' : num(i.perPurchase), num(i.weightKg ?? null), i.weightSource ?? null, nn(i.material) ?? null, i.recipeId ?? null,
    num(i.densityKgPerL ?? null), i.densitySource ?? null])
/** A recipe's content: its structure, not its label or dates (those are the store's). */
const recipeKey = (r: Recipe) =>
  JSON.stringify([num(r.baseQuantity), r.unit ?? 'piece', r.madeAt ?? null, r.operations.map((o) => [o.id, o.seq, o.name, o.workCentre ?? null, o.group ?? null, o.outputs ?? null, o.remark ?? null, coKey(o.coProducts), o.inputs.map(inputKey)]), r.unallocated.map(inputKey)])
// R9e: what else a step makes; its amounts as numbers, so a stored 1.200000000 is a typed 1.2.
const coKey = (c: Operation['coProducts']) => (c ? [c.basis, c.reason, c.outputs.map((o) => [o.label, num(o.massKg ?? null), num(o.energyMj ?? null), num(o.valueUsd ?? null)])] : null)
const inputKey = (i: Input) => [i.id, i.itemId, i.label, i.kind, num(i.quantity), i.unit, i.source, i.placed ?? null, i.formula ?? null]

const KIND_DOC: Record<string, string> = { utility_bill: 'utility_bill', bank_statement: 'bank_statement', waste_manifest: 'manifest' }

// ---- what a load knows about the rows behind the view --------------------------------------------------------------

interface ValueRow { id: number; key: string; createdOn: string; from: string | null; to: string | null }
interface FactorRow extends ValueRow { factorId: number }
interface ItemRow { itemId: number; scalars: string; prices: ValueRow[]; factors: FactorRow[] }
/** shared: the recipe of a made part that is the company's one row (S6): written once a request, never ended by one product. */
interface RecipeRow { recipeId: number; content: string; createdOn: string; from: string | null; shared?: true }
/** shared: the product's items that are the company's one row (S6), by key; the rest of `items` are the product's own. */
interface ProductMeta { itemId: number; revision: number; scenarioId: number | null; items: Map<string, ItemRow>; recipes: Map<string, RecipeRow>; shared: Set<string> }
/**
 * S6: a request's changes to the company's one row of an item. copies: the item as a product (or the Library) that held
 * it changed it; linked: as a product that now uses it for the first time brought it (it only adds what the row lacks).
 */
interface SharedWrite { copies: Item[]; linked: Item[] }
export interface Meta {
  library: Map<string, ItemRow>
  /** ledger: the row is V2's own draft (a bill, credit memo or utility bill); its status is V2's (held until approved). */
  files: Map<string, { documentId: number; draftId: number; reading: string; status: string; ledger: boolean; light?: boolean }>
  products: Map<string, ProductMeta>
  /** S6: every row keyed by the model's own id (the Library's and the items the products share), and its content as read. */
  shared: Map<string, ItemRow>
  base: Map<string, Item>
  writes: Map<string, SharedWrite>
  /** S6, made items: the recipes of each made part that is the company's one row, by its key and the recipe's id (as read, or as this request wrote them). */
  made: Map<string, Map<string, RecipeRow>>
  /** S6, made items: the shared recipes this request wrote, by item key and recipe id, with their content: each is written once. */
  recipeWrites: Map<string, string>
}

// ---- loading -----------------------------------------------------------------------------------------------------

/**
 * A company's first visit: its books set up as V2 sets them up (setUpBooks: chart, site, accounts, factors, this
 * year's periods) and the cited Library, as /w always started.
 */
/** Whether a company's books are set up (its Library and its accounts), so /w can open for its accountant (R6.8). */
export async function companyReady(conn: Conn, orgId: number) {
  return Number((await q(conn, `SELECT (SELECT count(*) FROM stock_items WHERE org_id = ? AND library) * (SELECT count(*) FROM gl_accounts WHERE org_id = ?) AS n`, [orgId, orgId]))[0].n) > 0
}

async function ensureCompany(conn: Conn, orgId: number) {
  await conn.query(`INSERT INTO org_settings (org_id) VALUES (?) ON CONFLICT (org_id) DO NOTHING`, [orgId])
  const ready = () => companyReady(conn, orgId)
  if (await ready()) return
  // A first visit's page and layout ask at once: one sets the company up, the other waits for it (a lock held to commit).
  await conn.query(`SELECT pg_advisory_xact_lock(7235, ?)`, [orgId])
  if (await ready()) return
  await setUpBooks(conn as any, orgId)
  if (!Number((await q(conn, `SELECT count(*) AS n FROM stock_items WHERE org_id = ? AND library`, [orgId]))[0].n)) {
    for (const item of Object.values(LIBRARY_ITEMS)) await insertItem(conn, orgId, item.id, item, true)
  }
}

interface ItemsLoaded {
  items: Map<string, { row: any; item: Item; meta: ItemRow }>
}

const PRICE_COLS = `p.*, p.valid_from::text AS vf, p.valid_to::text AS vt, (p.created_at AT TIME ZONE 'UTC')::date::text AS created_on`
const FACTOR_COLS = `l.link_id, l.item_id, l.rule, l.source_kind, l.source_year, (l.created_at AT TIME ZONE 'UTC')::date::text AS created_on,
            g.factor_id, g.co2e_kg, g.unit, g.valid_from::text AS vf, g.valid_to::text AS vt, g.source, g.source_url, g.region_code, g.lci_dataset_id`
const priceOf = (p: any): DatedValue => ({ value: num(p.price)!, perUnit: p.per_unit, validFrom: p.vf, validTo: p.vt, source: sourceOf(p.source, p.source_kind, p.source_url, p.source_year) })
interface ImpactRows { impacts: Partial<Record<ImpactCode, string>>; sources: Partial<Record<ImpactCode, string>> }
const factorOf = (f: any, imp?: ImpactRows): FactorValue => ({
  value: num(f.co2e_kg)!, perUnit: f.unit, rule: f.rule, validFrom: f.vf === OPEN_START ? null : f.vf, validTo: f.vt, ...(f.region_code ? { region: f.region_code } : {}),
  source: sourceOf(f.source, f.source_kind ?? (f.rule === 'proxy' ? 'proxy' : 'published'), f.source_url, f.source_year),
  ...(imp && Object.keys(imp.impacts).length ? { impacts: imp.impacts } : {}),
  ...(imp && Object.keys(imp.sources).length ? { impactSources: imp.sources } : {}),
  ...(f.lci_dataset_id ? { dataset: f.lci_dataset_id } : {}),
})
/** R1: every category of the org's factors (or one item's), by factor; carbon stays on ghg_factors. */
async function impactRows(conn: Conn, orgId: number, itemId?: number): Promise<Map<number, ImpactRows>> {
  const rows = itemId == null
    ? await q(conn, `SELECT factor_id, category, value::text AS value, source FROM factor_impacts WHERE org_id = ? AND method <> 'IPCC AR6'`, [orgId])
    : await q(conn, `SELECT fi.factor_id, fi.category, fi.value::text AS value, fi.source FROM factor_impacts fi
                       JOIN item_factors l ON l.factor_id = fi.factor_id AND l.org_id = fi.org_id
                      WHERE fi.org_id = ? AND l.item_id = ? AND fi.method <> 'IPCC AR6'`, [orgId, itemId])
  const by = new Map<number, ImpactRows>()
  for (const r of rows) {
    const k = String(r.category)
    if (!isImpactCode(k)) continue
    const at = by.get(Number(r.factor_id)) ?? { impacts: {}, sources: {} }
    at.impacts[k] = num(r.value)!
    if (r.source) at.sources[k] = String(r.source)
    by.set(Number(r.factor_id), at)
  }
  return by
}

/** One item's rows as written (S6: a row a request just made, so the next copy in the request is compared with it). */
async function itemRowOf(conn: Conn, orgId: number, itemId: number, item: Item): Promise<ItemRow> {
  const prices = (await q(conn, `SELECT ${PRICE_COLS} FROM item_prices p WHERE p.org_id = ? AND p.item_id = ? ORDER BY p.price_id`, [orgId, itemId]))
    .map((p) => ({ id: Number(p.price_id), key: valueKey(priceOf(p)), createdOn: p.created_on, from: p.vf, to: p.vt }))
  const imp = await impactRows(conn, orgId, itemId)
  const factors = (await q(conn, `SELECT ${FACTOR_COLS} FROM item_factors l JOIN ghg_factors g ON g.factor_id = l.factor_id AND g.org_id = l.org_id WHERE l.org_id = ? AND l.item_id = ? ORDER BY l.link_id`, [orgId, itemId]))
    .map((f) => { const v = factorOf(f, imp.get(Number(f.factor_id))); return { id: Number(f.link_id), factorId: Number(f.factor_id), key: valueKey(v), createdOn: f.created_on, from: v.validFrom ?? null, to: f.vt } })
  return { itemId, scalars: scalarsKey(item), prices, factors }
}

async function loadItems(conn: Conn, orgId: number): Promise<ItemsLoaded> {
  const items = new Map<string, { row: any; item: Item; meta: ItemRow }>()
  const byId = new Map<number, { item: Item; meta: ItemRow }>()
  for (const r of await q(conn, `SELECT *, (created_at AT TIME ZONE 'UTC')::date::text AS created_on FROM stock_items WHERE org_id = ? AND item_key IS NOT NULL ORDER BY item_id`, [orgId])) {
    const perPurchase = r.per_purchase_state === 'unknown' ? null : r.per_purchase_state === 'unset' ? undefined : num(r.stock_per_purchase) ?? '1'
    const item: Item = {
      id: r.item_key, name: r.item_name, category: r.category ?? 'part',
      ...(r.sku != null ? { code: r.sku } : {}),
      ...(perPurchase !== undefined ? { perPurchase } : {}),
      ...(r.weight_kg != null ? { weightKg: num(r.weight_kg) } : {}),
      ...(r.weight_source ? { weightSource: sourceOf(r.weight_source, r.weight_source_kind ?? 'published', r.weight_source_url, r.weight_source_year) } : {}),
      ...(r.material != null ? { material: r.material } : {}),
      ...(r.recipe_key ? { recipeId: r.recipe_key } : {}),
      ...(r.density_kg_per_l != null ? { densityKgPerL: num(r.density_kg_per_l), densitySource: sourceOf(r.density_source, r.density_source_kind ?? 'published', r.density_source_url, r.density_source_year) } : {}),
      prices: [], factors: [],
    }
    const meta: ItemRow = { itemId: Number(r.item_id), scalars: '', prices: [], factors: [] }
    items.set(r.item_key, { row: r, item, meta })
    byId.set(Number(r.item_id), { item, meta })
  }
  for (const p of await q(
    conn,
    `SELECT ${PRICE_COLS}
       FROM item_prices p WHERE p.org_id = ? ORDER BY p.price_id`,
    [orgId],
  )) {
    const at = byId.get(Number(p.item_id))
    if (!at) continue
    const v = priceOf(p)
    at.item.prices.push(v)
    at.meta.prices.push({ id: Number(p.price_id), key: valueKey(v), createdOn: p.created_on, from: p.vf, to: p.vt })
  }
  const imp = await impactRows(conn, orgId)
  for (const f of await q(
    conn,
    `SELECT ${FACTOR_COLS}
       FROM item_factors l JOIN ghg_factors g ON g.factor_id = l.factor_id AND g.org_id = l.org_id
      WHERE l.org_id = ? ORDER BY l.link_id`,
    [orgId],
  )) {
    const at = byId.get(Number(f.item_id))
    if (!at) continue
    const v = factorOf(f, imp.get(Number(f.factor_id)))
    at.item.factors.push(v)
    at.meta.factors.push({ id: Number(f.link_id), factorId: Number(f.factor_id), key: valueKey(v), createdOn: f.created_on, from: v.validFrom ?? null, to: f.vt })
  }
  for (const { item, meta } of items.values()) meta.scalars = scalarsKey(item)
  return { items }
}

interface RecipesLoaded {
  rows: any[]
  ops: Map<number, any[]>
  inputs: Map<number, any[]>
  /** Each item's recipe rows, by its key, in the order read. */
  byItem: Map<string, any[]>
  /** R9e: what else a step makes, by its operation. */
  outputs: Map<number, CoProducts>
}

async function loadRecipes(conn: Conn, orgId: number, items: ItemsLoaded): Promise<RecipesLoaded> {
  const rows = await q(
    conn,
    `SELECT r.*, r.valid_from::text AS vf, r.valid_to::text AS vt, (r.created_at AT TIME ZONE 'UTC')::date::text AS created_on, s.item_key
       FROM recipes r JOIN stock_items s ON s.item_id = r.item_id AND s.org_id = r.org_id
      WHERE r.org_id = ? AND s.item_key IS NOT NULL AND NOT s.library ORDER BY r.recipe_id`,
    [orgId],
  )
  const ops = new Map<number, any[]>()
  for (const o of await q(
    conn,
    `SELECT o.*, c.center_name FROM operations o
       JOIN recipes r ON r.recipe_id = o.recipe_id AND r.org_id = o.org_id
       JOIN stock_items s ON s.item_id = r.item_id AND s.org_id = r.org_id
       LEFT JOIN cost_centers c ON c.cost_center_id = o.work_centre_id AND c.org_id = o.org_id
      WHERE o.org_id = ? AND s.item_key IS NOT NULL ORDER BY o.recipe_id, o.seq, o.operation_id`,
    [orgId],
  )) (ops.get(Number(o.recipe_id)) ?? ops.set(Number(o.recipe_id), []).get(Number(o.recipe_id))!).push(o)
  // The lines alone, each item's key put to it here: joined in the database this took seconds for a car's list until the
  // database had next counted its rows (a minute or so after they were written).
  const inputs = new Map<number, any[]>(), keyOf = new Map([...items.items.values()].map((v) => [Number(v.row.item_id), String(v.row.item_key)]))
  const known = new Set(rows.map((r) => Number(r.recipe_id)))
  for (const i of (await q(conn, `SELECT * FROM recipe_inputs WHERE org_id = ? ORDER BY recipe_id, input_id`, [orgId]))
    .filter((i) => known.has(Number(i.recipe_id)))
    .map((i) => ({ ...i, input_item_key: keyOf.get(Number(i.item_id)) ?? null, carries_item_key: keyOf.get(Number(i.carries_item_id)) ?? null }))
    .filter((i) => i.kind === 'time' || i.input_item_key != null)) (inputs.get(Number(i.recipe_id)) ?? inputs.set(Number(i.recipe_id), []).get(Number(i.recipe_id))!).push(i)
  const byItem = new Map<string, any[]>()
  for (const r of rows) (byItem.get(String(r.item_key)) ?? byItem.set(String(r.item_key), []).get(String(r.item_key))!).push(r)
  // R9e: what else a step makes, by its operation.
  const outputs = new Map<number, CoProducts>()
  for (const o of await q(conn, `SELECT operation_id, label, mass_kg, energy_mj, value_usd, basis, reason FROM recipe_outputs WHERE org_id = ? ORDER BY operation_id, seq`, [orgId])) {
    const c = outputs.get(Number(o.operation_id)) ?? outputs.set(Number(o.operation_id), { basis: o.basis, reason: String(o.reason), outputs: [] }).get(Number(o.operation_id))!
    c.outputs.push({ label: String(o.label), massKg: num(o.mass_kg), energyMj: num(o.energy_mj), valueUsd: num(o.value_usd) })
  }
  return { rows, ops, inputs, byItem, outputs }
}

/** A recipe row as the model's recipe, its items' keys read through `local` (a product's own keys without the product). */
function recipeOf(pick: any, recipes: RecipesLoaded, local: (k: string) => string): Recipe {
  const toInput = (i: any): Input => ({
    id: i.input_key ?? `i${i.input_id}`, itemId: i.kind === 'time' ? '' : local(i.input_item_key), label: i.label, kind: i.kind, quantity: num(i.quantity), unit: i.unit,
    source: sourceOf(i.source, i.source_kind, i.source_url, i.source_year), ...(i.placed === 'first-operation' ? { placed: 'first-operation' as const } : {}),
    // R5a: a transport leg (the part it carries, by its key in this product, and the km).
    ...(i.carries_item_key ? { leg: { carries: local(i.carries_item_key), distanceKm: num(i.distance_km)! } } : {}),
    ...(i.formula ? { formula: String(i.formula) } : {}),
  })
  const ins = recipes.inputs.get(Number(pick.recipe_id)) ?? []
  const operations: Operation[] = (recipes.ops.get(Number(pick.recipe_id)) ?? []).map((o) => ({
    id: o.op_key ?? `o${o.operation_id}`, seq: Number(o.seq), name: o.operation_name,
    ...(o.center_name ? { workCentre: o.center_name } : {}),
    ...(o.work_centre_id != null ? { placeId: String(o.work_centre_id) } : {}),
    ...(o.group_label ? { group: o.group_label } : {}),
    ...(o.outputs ? { outputs: o.outputs } : {}),
    ...(o.remark ? { remark: o.remark } : {}),
    ...(recipes.outputs.has(Number(o.operation_id)) ? { coProducts: recipes.outputs.get(Number(o.operation_id))! } : {}),
    inputs: ins.filter((i) => Number(i.operation_id) === Number(o.operation_id)).map(toInput),
  }))
  return {
    id: pick.recipe_key ?? `r${pick.recipe_id}`, itemId: local(pick.item_key), version: String(pick.source).replace(/^recipe version /, ''),
    ...(pick.vf ? { validFrom: pick.vf } : {}), ...(pick.vt ? { validTo: pick.vt } : {}),
    baseQuantity: num(pick.base_quantity)!, ...(pick.base_unit && pick.base_unit !== 'piece' ? { unit: pick.base_unit } : {}), operations, unallocated: ins.filter((i) => i.operation_id == null).map(toInput),
    ...(pick.made_at != null ? { madeAt: String(pick.made_at) } : {}),
  }
}

/**
 * One product's model: its own items, and for each of its recipes (by key) the latest row, or the row in force on a
 * day (an earlier version is what was in force on its day).
 */
function productModel(key: string, items: ItemsLoaded, recipes: RecipesLoaded, on?: string): { model: Model; meta: Pick<ProductMeta, 'items' | 'recipes' | 'shared'> } {
  const prefix = `${key}/`
  const local = (k: string) => (k.startsWith(prefix) ? k.slice(prefix.length) : k)
  const model: Model = { items: {}, recipes: {} }
  const metaItems = new Map<string, ItemRow>()
  for (const [k, v] of items.items) {
    if (!k.startsWith(prefix) || v.row.library) continue
    model.items[local(k)] = { ...structuredClone(v.item), id: local(k) }
    metaItems.set(local(k), v.meta)
  }
  // S6: the company's one row of each item the product's recipes use (any version of them), under its own key; a made
  // part that is the company's one row brings its own recipes (any version of them) and what they use, all the way down.
  const shared = new Set<string>()
  const reached = recipes.rows.filter((r) => String(r.item_key).startsWith(prefix))
  for (let n = 0; n < reached.length; n++) {
    for (const i of recipes.inputs.get(Number(reached[n].recipe_id)) ?? []) {
      const k = String(i.input_item_key)
      const v = isSharedKey(k) && !model.items[k] ? items.items.get(k) : undefined
      if (!v) continue
      model.items[k] = structuredClone(v.item)
      metaItems.set(k, v.meta)
      shared.add(k)
      reached.push(...(recipes.byItem.get(k) ?? []))
    }
  }
  reached.sort((a, b) => Number(a.recipe_id) - Number(b.recipe_id))
  const groups = new Map<string, any[]>()
  for (const r of reached) {
    const g = `${r.item_id}|${r.recipe_key ?? `r${r.recipe_id}`}`
    ;(groups.get(g) ?? groups.set(g, []).get(g)!).push(r)
  }
  const metaRecipes = new Map<string, RecipeRow>()
  for (const rows of groups.values()) {
    const pick = on
      ? [...rows].reverse().find((r) => (!r.vf || r.vf <= on) && (!r.vt || on <= r.vt))
      : rows[rows.length - 1]
    if (!pick) continue
    const recipe = recipeOf(pick, recipes, local)
    model.recipes[recipe.id] = recipe
    metaRecipes.set(recipe.id, { recipeId: Number(pick.recipe_id), content: recipeKey(recipe), createdOn: pick.created_on, from: pick.vf, ...(shared.has(String(pick.item_key)) ? { shared: true as const } : {}) })
  }
  return { model, meta: { items: metaItems, recipes: metaRecipes, shared } }
}

/** S6: a row keyed by the model's own id (no product in front) is the company's one row of that item. */
const isSharedKey = (k: string) => !k.includes('/') && k.trim().length > 0
/** An item's whole content: its facts, prices and factors (a copy that matches the row as read changed nothing). */
const contentKey = (i: Item) => JSON.stringify([scalarsKey(i), i.prices.map(valueKey).sort(), i.factors.map(valueKey).sort()])

/** A file loaded without its lines, given them from its row (persist posts a file's lines the first time it is stated). */
async function ensureLines(conn: Conn, orgId: number, draftId: number, f: WsFile) {
  if (linesLoaded(f)) return
  const [r] = await q(conn, `SELECT COALESCE(reading #> '{result,read,lines}', '[]'::jsonb) AS lines FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, draftId])
  f.result.read.lines = (typeof r?.lines === 'string' ? JSON.parse(r.lines) : r?.lines ?? []) as WsFile['result']['read']['lines']
}

/** Which files' lines a request loads: all of them, some by id, or those of some kinds (see linesFor). */
export interface LinesWanted { all?: boolean; ids?: string[]; kinds?: string[] }

// The kinds of file whose lines Coverage and Ties read (lib/workspace/records.ts).
const COVERAGE_KINDS = ['work_centers', 'utility_bill', 'invoice', 'credit_note', 'waste_manifest', 'production_orders', 'work_center_time']
const TIES_KINDS = ['work_centers', 'production_orders', 'work_center_time', 'item_master']

/**
 * The files whose lines a request reads. A file's lines are nearly all of its reading (a big company's SAP records run
 * to tens of megabytes), and most requests read none: the rest come with a count, and reading them throws, so a
 * request left off this list fails loudly instead of answering from no lines.
 */
export function linesFor(req: ApiRequest): LinesWanted {
  const [a, b, c] = req.path
  const body = (req.body ?? {}) as Record<string, unknown>
  if (a === 'files' && b) return { ids: [b] }
  if (a === 'coverage') return { kinds: COVERAGE_KINDS }
  if (a === 'ties') return { kinds: TIES_KINDS }
  // Products built from files (SAP, Odoo, a parts list) read the files they are built from.
  if (a === 'products' && !b && req.method !== 'GET') return { all: true }
  // A part's own list, looked for among the parts lists and joined from one of them; and a list that stands beside the product's own.
  if (a === 'joins' || (a === 'products' && b && (c === 'join' || c === 'list'))) return { kinds: ['bom'] }
  if (a === 'library' && b === 'factor' && !c) return { ids: [String(body.fileId ?? '')] }
  if (a === 'library' && b === 'shape') return { ids: [c ?? String(body.fileId ?? '')] }
  return {}
}

/** The company's view, and what the rows behind it are. `history` names the product whose earlier versions to work out. */
export async function loadWorkspace(conn: Conn, orgId: number, opts: { history?: string; lines?: LinesWanted } = {}): Promise<{ ws: Workspace; meta: Meta }> {
  await ensureCompany(conn, orgId)
  const [org] = await q(conn, `SELECT o.org_name, s.forecast_years, s.outlook_case, s.itac_plant, s.discount_rate::text AS discount_rate, s.reporting_year, s.books_kept_in FROM organizations o JOIN org_settings s ON s.org_id = o.org_id WHERE o.org_id = ?`, [orgId])
  const items = await loadItems(conn, orgId)
  const recipes = await loadRecipes(conn, orgId, items)
  const meta: Meta = { library: new Map(), files: new Map(), products: new Map(), shared: new Map(), base: new Map(), writes: new Map(), made: new Map(), recipeWrites: new Map() }

  const library: Record<string, Item> = {}
  for (const [k, v] of items.items) if (v.row.library) { library[k] = structuredClone(v.item); meta.library.set(k, v.meta) }
  for (const [k, v] of items.items) if (isSharedKey(k)) { meta.shared.set(k, v.meta); meta.base.set(k, structuredClone(v.item)) }
  // S6, made items: the latest row of each recipe of a made part that is the company's one row.
  for (const [k, rows] of recipes.byItem) {
    if (!isSharedKey(k)) continue
    const latest = new Map<string, any>()
    for (const r of rows) latest.set(String(r.recipe_key ?? `r${r.recipe_id}`), r)
    meta.made.set(k, new Map([...latest].map(([id, r]) => [id, { recipeId: Number(r.recipe_id), content: recipeKey(recipeOf(r, recipes, (x) => x)), createdOn: r.created_on, from: r.vf, shared: true as const }])))
  }

  // Files, their readings and answers; the site from the latest reading that holds an ITAC record.
  const files: WsFile[] = []
  let site: Workspace['site'] = {}
  const answers = new Map<number, Record<string, string>>()
  for (const a of await q(conn, `SELECT draft_id, code, answer FROM document_draft_answers WHERE org_id = ? ORDER BY answered_at, code`, [orgId])) {
    ;(answers.get(Number(a.draft_id)) ?? answers.set(Number(a.draft_id), {}).get(Number(a.draft_id))!)[a.code] = a.answer
  }
  const uses = await q(
    conn,
    `SELECT d.document_id, p.product_key FROM product_documents d JOIN products p ON p.item_id = d.item_id AND p.org_id = d.org_id
      WHERE d.org_id = ? ORDER BY p.created_at, p.item_id, d.seq`,
    [orgId],
  )
  // Each reading without its lines (with their count); the lines of the files the request reads come after.
  const fileRows = await q(
    conn,
    `SELECT d.document_id, d.content_hash, d.file_name, d.received_at, f.size_bytes, r.draft_id, r.status, r.becomes, r.posted_id,
            r.reading #- '{result,read,lines}' AS reading, jsonb_array_length(COALESCE(r.reading #> '{result,read,lines}', '[]'::jsonb)) AS line_count
       FROM documents d JOIN document_drafts r ON r.document_id = d.document_id AND r.org_id = d.org_id AND r.reading IS NOT NULL
       LEFT JOIN document_files f ON f.document_id = d.document_id AND f.org_id = d.org_id
      WHERE d.org_id = ? ORDER BY d.document_id`,
    [orgId],
  )
  const parse = (x: unknown) => (typeof x === 'string' ? JSON.parse(x) : x)
  const wanted = (id: string, reading: any) =>
    !!(opts.lines?.all || opts.lines?.ids?.includes(id) || opts.lines?.kinds?.includes(String(reading?.result?.kind?.value)))
  const wantedDrafts = fileRows.filter((r) => wanted(`d${r.document_id}`, parse(r.reading))).map((r) => Number(r.draft_id))
  const lines = new Map<number, unknown[]>()
  if (wantedDrafts.length) {
    for (const l of await q(conn, `SELECT draft_id, COALESCE(reading #> '{result,read,lines}', '[]'::jsonb) AS lines FROM document_drafts WHERE org_id = ? AND draft_id IN (${wantedDrafts.map(() => '?').join(', ')})`, [orgId, ...wantedDrafts])) {
      lines.set(Number(l.draft_id), parse(l.lines) as unknown[])
    }
  }
  // S8: a posted purchase bill's lines still waiting for a person to say their item, by the bill's document.
  const waiting = new Map((await q(
    conn,
    `SELECT b.document_id, count(*)::int AS n FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
      WHERE bl.org_id = ? AND bl.item_id IS NULL AND b.meter_id IS NULL AND NOT b.is_void AND b.document_id IS NOT NULL AND bl.description IS NOT NULL
        AND EXISTS (SELECT 1 FROM item_identities ii WHERE ii.org_id = bl.org_id AND ii.kind = 'invoice_text' AND ii.item_id IS NULL
                     AND coalesce(ii.vendor_id, 0) = coalesce(b.vendor_id, 0) AND ii.name_norm = lower(regexp_replace(btrim(bl.description COLLATE "C"), '\\s+', ' ', 'g')))
      GROUP BY b.document_id`,
    [orgId],
  )).map((w) => [Number(w.document_id), Number(w.n)]))
  // T8: the items each 3D file weighs now.
  const weighs = new Map<number, string[]>()
  if (fileRows.some((r) => parse(r.reading)?.result?.kind?.value === 'part_3d')) {
    for (const w of await q(conn, `SELECT DISTINCT p.document_id, s.item_name FROM part_shapes p JOIN stock_items s ON s.item_id = p.item_id AND s.org_id = p.org_id
        WHERE p.org_id = ? AND p.ended_at IS NULL AND p.document_id IS NOT NULL ORDER BY s.item_name`, [orgId])) {
      weighs.set(Number(w.document_id), [...(weighs.get(Number(w.document_id)) ?? []), String(w.item_name)])
    }
  }
  for (const r of fileRows) {
    const reading = parse(r.reading)
    const id = `d${r.document_id}`
    const f: WsFile = {
      id, name: r.file_name ?? id, sha256: r.content_hash, bytes: Number(r.size_bytes ?? 0), addedAt: iso(r.received_at), result: reading.result,
      answers: answers.get(Number(r.draft_id)) ?? {},
      usedBy: [...new Set(uses.filter((u) => Number(u.document_id) === Number(r.document_id)).map((u) => u.product_key as string))],
      ...(r.becomes !== 'reading' ? { books: { becomes: r.becomes, status: r.status, postedId: r.posted_id == null ? null : Number(r.posted_id), ...(waiting.get(Number(r.document_id)) ? { waiting: waiting.get(Number(r.document_id)) } : {}) } } : {}),
      ...(weighs.has(Number(r.document_id)) ? { weighs: weighs.get(Number(r.document_id)) } : {}),
      // A log of bills posted as one bill a row (Excel fix 2): its reading's draft records the first bill.
      ...(r.becomes === 'reading' && reading?.result?.read?.values?.bill_log && r.posted_id != null ? { books: { becomes: 'utility_bill', status: 'approved', postedId: Number(r.posted_id) } } : {}),
      ...(r.becomes === 'reading' && reading?.result?.kind?.value === 'activity_log' && r.posted_id != null ? { books: { becomes: 'activity', status: 'approved', postedId: Number(r.posted_id) } } : {}),
      ...(r.becomes === 'reading' && reading?.result?.kind?.value === 'recommendations' && r.posted_id != null ? { books: { becomes: 'plan', status: 'approved', postedId: Number(r.posted_id) } } : {}),
    }
    const full = lines.get(Number(r.draft_id))
    if (full) f.result.read.lines = full as WsFile['result']['read']['lines']
    else withoutLines(f, Number(r.line_count))
    files.push(f)
    if (reading.itac) site = { itac: reading.itac, itacFile: id, ...(reading.peers ? { peers: reading.peers } : {}) }
    // What was read, as persist will compare it (without the lines, for a file loaded without them).
    meta.files.set(id, { documentId: Number(r.document_id), draftId: Number(r.draft_id), reading: JSON.stringify(reading), status: r.status, ledger: r.becomes !== 'reading', ...(full ? {} : { light: true }) })
  }

  // The site from Books: the year's posted utility bills and V2's emission run (ITAC, when there is one, only as evidence).
  // PER-1: in the reporting year the person chose, else the year the bills cover.
  const chosen = org.reporting_year == null ? null : Number(org.reporting_year)
  const books = await siteFromBooks(conn, orgId, site.itac ?? null, chosen)
  const booksYears = await recordYears(conn, orgId)
  // R5a: a plant with no books (no bills, no journal entries) takes its production records' years, latest first, as its
  // forecast already did (R3 months): its products' runs, setups and shares are read in the year its orders were made.
  const years = booksYears.length ? booksYears
    : (await q(conn, `SELECT DISTINCT extract(year FROM opened_on)::int AS y FROM jobs WHERE org_id = ? AND made_name IS NOT NULL AND quantity IS NOT NULL ORDER BY 1 DESC`, [orgId])).map((r) => Number(r.y))
  const period = { chosen, year: chosen ?? books?.year ?? years[0] ?? null, years }
  // UI-8: the site the shell asks about first (setUpBooks made it on the first visit).
  const sites = (await q(conn, `SELECT facility_id, facility_name, region_code FROM facilities WHERE org_id = ? ORDER BY facility_id`, [orgId]))
    .map((f) => ({ id: Number(f.facility_id), name: String(f.facility_name), region: f.region_code == null ? null : String(f.region_code) }))
  const facility = sites[0] ? { ...sites[0] } : undefined
  // R2: the map's places with their current drivers, and the site's grid, attached to each product's model (read live).
  const itemById = new Map([...items.items.values()].map((v) => [Number(v.row.item_id), v.item]))
  const places = await loadPlaces(conn, orgId, (id) => itemById.get(id))
  const grid = siteGridFactor(facility?.region)
  // R5a: how many lines of each spend file a person has placed (Records says where the file stands).
  const pooled = await q(conn, `SELECT document_id, count(DISTINCT line_ref)::int AS n FROM pool_lines WHERE org_id = ? AND ended_at IS NULL GROUP BY document_id`, [orgId])
  if (pooled.length) site = { ...site, pooled: Object.fromEntries(pooled.map((r) => [`d${r.document_id}`, Number(r.n)])) }
  // F1: the year's accounts (the spend-by-account file as placed on Pools), for Home's spend and Site's coverage.
  const booksYearRead = await loadBooksYear(conn, orgId, files, (id) => meta.files.get(id)?.draftId, period.year)
  if (booksYearRead) site = { ...site, booksYear: booksYearRead }
  // R5a: runs per product in the year (production orders), what a driver per run (a setup) is spread over.
  const batches = await batchesOf(conn, orgId, period.year, (id) => itemById.get(id))
  // Runs are keyed by the item's stored key; a product's model names its own items without the product in front (a
  // shared row has none), so each product takes them under its model's own ids.
  const onPlant = (m: Model, key: string) =>
    withPlant(m, places, grid, Object.fromEntries(Object.entries(batches).map(([k, b]) => [k.startsWith(`${key}/`) ? k.slice(key.length + 1) : k, b])))
  if (books) site = { ...site, record: books.record, emissions: books.emissions, year: books.year, facilities: books.facilities, charges: books.charges, demand: books.demand, records: books.records, region: books.region, periodBills: books.periodBills, cost: books.cost }

  // Products: their own models, versions, drafts, positions, files and answers.
  const products: Product[] = []
  const prows = await q(conn, `SELECT p.*, s.item_key FROM products p JOIN stock_items s ON s.item_id = p.item_id AND s.org_id = p.org_id WHERE p.org_id = ? ORDER BY p.created_at, p.item_id`, [orgId])
  const versions = await q(conn, `SELECT item_id, version_no, saved_on::text AS saved_on, note, saved_at, cost::text AS cost, kg_co2e::text AS kg, figures_said, figures_kept FROM product_versions WHERE org_id = ? ORDER BY item_id, version_no`, [orgId])
  const drafts = await q(conn, `SELECT scenario_id, item_id FROM scenarios WHERE org_id = ? AND item_id IS NOT NULL`, [orgId])
  const changes = await q(conn, `SELECT c.*, c.valid_from::text AS vf, c.valid_to::text AS vt FROM scenario_changes c JOIN scenarios s ON s.scenario_id = c.scenario_id AND s.org_id = c.org_id WHERE c.org_id = ? AND s.item_id IS NOT NULL ORDER BY c.scenario_id, c.seq`, [orgId])
  const positions = await q(conn, `SELECT item_id, node_key, x, y FROM product_positions WHERE org_id = ?`, [orgId])
  const panswers = await q(conn, `SELECT item_id, code, answer FROM product_answers WHERE org_id = ?`, [orgId])
  const built = await q(conn, `SELECT item_id, document_id FROM product_documents WHERE org_id = ? AND role = 'built_from' ORDER BY item_id, seq`, [orgId])
  for (const r of prows) {
    const itemId = Number(r.item_id)
    const key = r.product_key as string
    const latest = productModel(key, items, recipes)
    onPlant(latest.model, key)
    const vs = versions.filter((v) => Number(v.item_id) === itemId)
    const scenario = drafts.find((d) => Number(d.item_id) === itemId)
    // Dated by the day, so a day's saves are one model, built once: a car whose gaps are filled group by group has 25 in a day.
    const days = new Map<string, Model>()
    const asOfDay = (on: string) => days.get(on) ?? days.set(on, onPlant(productModel(key, items, recipes, on).model, key)).get(on)!
    const p: Product = {
      id: key, name: r.product_name, itemId: String(r.item_key).slice(key.length + 1),
      versions: vs.map((v, n): ProductVersion => {
        const last = n === vs.length - 1
        const model = last || opts.history !== key ? latest.model : asOfDay(String(v.saved_on))
        // migrate-281: the figures kept when it was saved (none for saves before it).
        const figures = v.figures_kept ? { cost: v.cost ?? null, kg: v.kg ?? null, ...(v.figures_said ? { said: String(v.figures_said) } : {}) } : null
        return { version: Number(v.version_no), savedAt: iso(v.saved_at), note: v.note, model, ...(last ? {} : { asOf: v.saved_on }), ...(figures ? { figures } : {}) }
      }),
      draft: scenario ? changes.filter((c) => Number(c.scenario_id) === Number(scenario.scenario_id)).map((c) => changeOf(c, library)) : [],
      positions: Object.fromEntries(positions.filter((x) => Number(x.item_id) === itemId).map((x) => [x.node_key, { x: Number(x.x), y: Number(x.y) }])),
      files: built.filter((b) => Number(b.item_id) === itemId).map((b) => `d${b.document_id}`),
      answers: Object.fromEntries(panswers.filter((a) => Number(a.item_id) === itemId).map((a) => [a.code, JSON.parse(a.answer)])),
      ...(r.units_per_year != null ? { unitsPerYear: num(r.units_per_year)! } : {}),
      reportWords: { ...(r.report_contact != null ? { contact: String(r.report_contact) } : {}), ...(r.report_purpose != null ? { purpose: String(r.report_purpose) } : {}) },
      revision: Number(r.revision),
    }
    products.push(p)
    meta.products.set(key, { itemId, revision: Number(r.revision), scenarioId: scenario ? Number(scenario.scenario_id) : null, ...latest.meta })
  }

  // LNK-1, LNK-2: the year's production (the jobs that say what they made) and the shares run's rows; each product its
  // share, per unit only when the unit is known.
  if (period.year != null) {
    const madeRows = await q(conn, `SELECT made_name, quantity::text AS quantity, unit, source_row FROM jobs WHERE org_id = ? AND made_name IS NOT NULL AND quantity IS NOT NULL AND extract(year FROM opened_on) = ? ORDER BY job_id`, [orgId, period.year])
    if (madeRows.length) site = { ...site, made: madeRows.map((r) => ({ name: String(r.made_name), quantity: String(Number(r.quantity)), unit: r.unit == null ? null : String(r.unit), year: period.year!, row: r.source_row ?? null })) }
    const stored = await latestShares(conn as any, orgId, period.year)
    // R2: with what the steps carry, so each share's exact kg is of what is shared (the bills less the steps' part).
    const carry = stored.length ? carryOf(products, (x) => meta.products.get(x.id)?.itemId, today(), (x, id) => meta.products.get(x.id)?.items.get(id)?.itemId) : undefined
    const shares = stored.length ? withExact(stored, await workShares(conn as any, orgId, period.year, carry)) : stored
    if (shares.length) {
      site = { ...site, shares }
      for (const p of products) {
        const itemId = meta.products.get(p.id)?.itemId
        const s = shares.find((x) => x.lines.some((l) => l.itemId != null && l.itemId === itemId))
        const l = s?.lines.find((x) => x.itemId === itemId)
        if (!s || !l) continue
        const units = new Decimal(l.keyQuantity ?? 0)
        const known = l.keyUnit != null && units.gt(0)
        p.siteShare = {
          year: period.year, place: s.placeName, cost: l.cost, kg: l.kg, units: units.toFixed(), unit: l.keyUnit,
          perUnitCost: known ? new Decimal(l.cost).div(units).toDecimalPlaces(10).toFixed() : null,
          // Per unit: the share's exact kg divided by the units made, rounded once (the answer set, corrected 2026-12-03:
          // 1,207,256.89918774 / 140,400 = 8.5986958632; dividing the rounded share rounds twice).
          perUnitKg: known ? new Decimal(l.exactKg ?? l.kg).div(units).toDecimalPlaces(10).toFixed() : null,
          why: known ? null : `the records give no unit for the ${units.toNumber().toLocaleString('en-US')} made, so its share of the site's bills is not divided per unit`,
          billsCost: s.billsCost, billsKg: s.billsKg,
          ...(s.carriedCost != null ? { carriedCost: s.carriedCost, carriedKg: s.carriedKg! } : {}),
          ...(s.spendCost ? { spendCost: s.spendCost } : {}),
          ...(s.keys && (s.keys.cost.kind !== 'made' || s.keys.carbon.kind !== 'made') ? { keys: {
            cost: { kind: s.keys.cost.kind, quantity: l.costKey?.quantity ?? null, total: s.keys.cost.total, unit: s.keys.cost.unit },
            carbon: { kind: s.keys.carbon.kind, quantity: l.kgKey?.quantity ?? null, total: s.keys.carbon.total, unit: s.keys.carbon.unit },
          } } : {}),
        }
      }
    }
  }
  // R6.14 item 3: the year's waste against the steps that carry it (Home and Site say whether every kg has a place).
  if (period.year != null && site.records && site.records.wasteManifests > 0) {
    const waste = await wasteState(conn, orgId, period.year, products, { rowOf: (x) => meta.products.get(x.id)?.itemId, partRowOf: (x, id) => meta.products.get(x.id)?.items.get(id)?.itemId }, { propose: false })
    if (waste) site = { ...site, records: { ...site.records, waste: wasteSummary(waste, site.records.wasteManifests) } }
  }

  // Plan statuses: the initiatives' (V2's), keyed back to the plan's option ids (itac-<number>) for the site's plant.
  const status: Record<string, PlanStatus> = {}
  const plant = site.itac?.plant.id ?? org.itac_plant ?? null
  for (const i of await q(conn, `SELECT itac_ref, status FROM initiatives WHERE org_id = ? AND itac_ref IS NOT NULL`, [orgId])) {
    const ref = String(i.itac_ref)
    status[plant && ref.startsWith(plant) && /^\d+$/.test(ref.slice(plant.length)) ? `itac-${Number(ref.slice(plant.length))}` : ref] = i.status
  }
  const memory: Record<string, string> = {}
  for (const m of await q(conn, `SELECT layout, code, answer FROM intake_layout_answers WHERE org_id = ?`, [orgId])) memory[`company|${m.layout}|${m.code}`] = m.answer

  const ws: Workspace = {
    version: 1,
    company: { name: org.org_name, ...(org.itac_plant ? { plantId: org.itac_plant } : {}), ...(org.discount_rate != null ? { discountRate: num(org.discount_rate)! } : {}) },
    files, library, products, site, places,
    plan: { status, initiatives: await listInitiatives(conn as any, orgId, today()) }, forecast: { years: Number(org.forecast_years), outlook: org.outlook_case }, period, ...(facility ? { facility, sites } : {}), books: String(org.books_kept_in ?? 'lcapix') as Workspace['books'], memory,
  }
  return { ws, meta }
}

// ---- a draft's typed changes (D2) ----------------------------------------------------------------------------------

const PATCHABLE = { name: 'op_name', seq: 'op_seq', group: 'group_label', workCentre: 'work_centre', remark: 'remark' } as const

export function changeOf(c: any, library: Record<string, Item>): Change {
  const source = (): Source => sourceOf(c.source_label, c.source_kind, c.source_url, c.source_year)
  const dated = (): DatedValue => ({ value: num(c.value)!, perUnit: c.per_unit, ...(c.vf ? { validFrom: c.vf } : {}), ...(c.vt ? { validTo: c.vt } : {}), source: source() })
  const note = c.note as string
  switch (c.kind) {
    case 'input.quantity': return { kind: 'input.quantity', inputId: c.input_ref, quantity: num(c.quantity), note }
    case 'input.move': return { kind: 'input.move', inputId: c.input_ref, operationId: c.operation_ref, note }
    case 'input.add': return {
      kind: 'input.add', operationId: c.operation_ref, note,
      input: {
        id: c.new_ref, itemId: c.item_ref, label: c.label, kind: c.input_kind, quantity: num(c.quantity), unit: c.unit, source: source(), ...(c.placed ? { placed: c.placed } : {}),
        // R5a: a transport leg: the part it carries and how far.
        ...(c.carries_ref ? { leg: { carries: String(c.carries_ref), distanceKm: num(c.distance_km)! } } : {}),
      },
    }
    case 'input.remove': return { kind: 'input.remove', inputId: c.input_ref, note }
    case 'item.price': return { kind: 'item.price', itemId: c.item_ref, price: dated(), note }
    case 'item.factor': return { kind: 'item.factor', itemId: c.item_ref, factor: { ...dated(), rule: c.rule }, note }
    case 'operation.add': return {
      kind: 'operation.add', recipeId: c.recipe_ref, note,
      operation: { id: c.new_ref, seq: Number(c.op_seq), name: c.op_name, ...(c.group_label ? { group: c.group_label } : {}), ...(c.work_centre ? { workCentre: c.work_centre } : {}), ...(c.remark ? { remark: c.remark } : {}), inputs: [] },
    }
    case 'item.add': return { kind: 'item.add', item: structuredClone(library[c.item_ref] ?? { id: c.item_ref, name: c.item_ref, category: 'part', prices: [], factors: [] }), note }
    case 'operation.update': {
      const patch: Record<string, unknown> = {}
      for (const f of String(c.patched).split(',').filter(Boolean) as Array<keyof typeof PATCHABLE>) {
        const v = c[PATCHABLE[f]]
        patch[f] = f === 'seq' ? (v == null ? undefined : Number(v)) : v ?? undefined
      }
      return { kind: 'operation.update', operationId: c.operation_ref, patch, note }
    }
    case 'operation.remove': return { kind: 'operation.remove', operationId: c.operation_ref, note }
  }
  throw new Error(`a draft change of kind ${c.kind}`)
}

/** The typed columns of one change, in the order of CHANGE_COLUMNS. */
export function changeRow(c: Change): Record<string, unknown> {
  const src = (s: Source) => ({ source_label: clip(s.label, 255), source_kind: s.kind, source_url: s.url?.slice(0, 500) ?? null, source_year: s.year ?? null })
  const dated = (v: DatedValue) => ({ value: v.value, per_unit: v.perUnit, valid_from: v.validFrom ?? null, valid_to: v.validTo ?? null, ...src(v.source) })
  switch (c.kind) {
    case 'input.quantity': return { input_ref: c.inputId, quantity: c.quantity }
    case 'input.move': return { input_ref: c.inputId, operation_ref: c.operationId }
    case 'input.add': return {
      operation_ref: c.operationId, new_ref: c.input.id, item_ref: c.input.itemId, label: c.input.label.slice(0, 200), input_kind: c.input.kind,
      quantity: c.input.quantity, unit: c.input.unit, placed: c.input.placed ?? null, ...src(c.input.source),
      carries_ref: c.input.leg?.carries.slice(0, 200) ?? null, distance_km: c.input.leg?.distanceKm ?? null,
    }
    case 'input.remove': return { input_ref: c.inputId }
    case 'item.price': return { item_ref: c.itemId, ...dated(c.price) }
    case 'item.factor': return { item_ref: c.itemId, ...dated(c.factor), rule: c.factor.rule }
    case 'operation.add': {
      if (c.operation.inputs.length) throw new WorkspaceError('an operation is added empty; its inputs are added one by one')
      return { recipe_ref: c.recipeId, new_ref: c.operation.id, op_name: c.operation.name.slice(0, 160), op_seq: c.operation.seq, group_label: c.operation.group ?? null, work_centre: c.operation.workCentre ?? null, remark: c.operation.remark ?? null }
    }
    case 'item.add': return { item_ref: c.item.id }
    case 'operation.update': {
      const keys = Object.keys(c.patch).filter((k) => k in PATCHABLE) as Array<keyof typeof PATCHABLE>
      const row: Record<string, unknown> = { operation_ref: c.operationId, patched: keys.join(',') || '-' }
      for (const k of keys) row[PATCHABLE[k]] = (c.patch as any)[k] ?? null
      return row
    }
    case 'operation.remove': return { operation_ref: c.operationId }
    // A density is stated on the Library and saved at once (every product using the item takes it in a new version).
    case 'item.factor.end': throw new WorkspaceError('counting an assembly by its parts again is saved at once, never kept in a draft')
    case 'item.density': throw new WorkspaceError('a density is stated on the Library and saved at once, never kept in a draft')
    case 'item.weight': throw new WorkspaceError('a weight is stated on the Library and saved at once, never kept in a draft')
    case 'recipe.madeAt': throw new WorkspaceError('where a product is made is set on its page and saved at once, never kept in a draft')
    case 'input.formula': throw new WorkspaceError('a formula is saved at once, never kept in a draft')
    case 'operation.coProducts': throw new WorkspaceError('what else a step makes is saved at once, never kept in a draft')
  }
}
export const CHANGE_COLUMNS = [
  'input_ref', 'operation_ref', 'item_ref', 'recipe_ref', 'new_ref', 'quantity', 'unit', 'label', 'input_kind', 'placed', 'value', 'per_unit',
  'valid_from', 'valid_to', 'rule', 'source_label', 'source_kind', 'source_url', 'source_year', 'op_name', 'op_seq', 'group_label', 'work_centre',
  'remark', 'patched', 'carries_ref', 'distance_km',
]

// ---- writing items, prices, factors and recipes ----------------------------------------------------------------------

/**
 * The unit an item is stocked in: pieces when it is bought in packs, else the unit it is priced or factored per, else
 * the base unit of the kind its recipe line counts it in (G3-1: a formula line in grams gives kg, never "piece"). Null
 * when none says: a new row is then pieces, and a row already written keeps its unit.
 */
function stockUnit(item: Item, lineUnit: string | null = null): string | null {
  if (item.perPurchase && item.perPurchase !== '1') return 'piece'
  return (item.prices[0]?.perUnit ?? item.factors[0]?.perUnit ?? lineUnit)?.slice(0, 20) ?? null
}
const BASE_UNIT: Record<Family, string> = { mass: 'kg', energy: 'kWh', volume: 'L', transport: 'tkm', time: 'h', area: 'm2', count: 'piece' }
/**
 * The base unit of the item's kind: the unit its own recipe declares one of it is in (a paint made per kg is kept in kg),
 * else the kind of the first recipe line that counts it (kg for a line in grams), if either names a unit of a known kind.
 */
function lineUnitOf(model: Model, itemId: string): string | null {
  for (const r of Object.values(model.recipes)) {
    const family = r.itemId === itemId && r.unit ? unitFamily(r.unit) : null
    if (family) return BASE_UNIT[family]
  }
  for (const r of Object.values(model.recipes)) for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) {
    if (i.itemId !== itemId) continue
    const family = i.unit === 'pack' ? 'count' : unitFamily(i.unit)
    if (family) return BASE_UNIT[family]
  }
  return null
}
/** Scope of a factor row: grid electricity 2, fuels 1, everything bought 3 (category 1). */
function scopeOf(item: Item, f: FactorValue): [number, number | null] {
  if (item.category === 'energy') return f.perUnit.toLowerCase() === 'kwh' ? [2, null] : [1, null]
  // R6.14 item 3: a waste stream's factor is scope 3 category 5, waste generated in operations.
  if (isWasteItem(item)) return [3, 5]
  return [3, 1]
}
function itemCols(item: Item, lineUnit: string | null = null) {
  const pack = item.perPurchase && item.perPurchase !== '1' ? item.perPurchase : null
  const state = item.perPurchase === null ? 'unknown' : item.perPurchase === undefined ? 'unset' : null
  const ws = item.weightSource
  return [
    // sku is the company's own code (ID-4), never the model's key.
    item.name.slice(0, 200), item.code ? item.code.slice(0, 60) : null, stockUnit(item, lineUnit), pack ? 'pack' : null, pack, state, item.category,
    item.weightKg ?? null, item.weightKg != null ? (ws?.label ?? 'not stated').slice(0, 500) : null, item.weightKg != null && ws ? ws.kind : null,
    item.weightKg != null ? ws?.url ?? null : null, item.weightKg != null ? ws?.year ?? null : null, item.material ?? null, item.recipeId ?? null,
    // MOD-2: the density with where it comes from (a density is never kept without one).
    item.densityKgPerL ?? null, item.densityKgPerL != null ? clip(item.densitySource?.label ?? 'not stated', 500) : null,
    item.densityKgPerL != null ? item.densitySource?.kind ?? null : null, item.densityKgPerL != null ? item.densitySource?.url?.slice(0, 500) ?? null : null,
    item.densityKgPerL != null ? item.densitySource?.year ?? null : null,
  ]
}

async function insertItem(conn: Conn, orgId: number, key: string, item: Item, library: boolean, where: string | null = null, lineUnit: string | null = null): Promise<number> {
  const id = await ins(
    conn,
    `INSERT INTO stock_items (org_id, item_name, sku, stock_unit, purchase_unit, stock_per_purchase, per_purchase_state, category, weight_kg, weight_source,
                              weight_source_kind, weight_source_url, weight_source_year, material, recipe_key,
                              density_kg_per_l, density_source, density_source_kind, density_source_url, density_source_year, stocked, item_key, library)
     VALUES (?, ?, ?, coalesce(?, 'piece'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, false, ?, ?)`,
    [orgId, ...itemCols(item, lineUnit), key.slice(0, 200), library],
  )
  for (const p of item.prices) await insertPrice(conn, orgId, id, p, p.validFrom ?? null)
  let n = 0
  for (const f of item.factors) await insertFactor(conn, orgId, id, item, f, f.validFrom ?? null, ++n)
  // S7: the names it goes by from the start: its Library name; or the name on the recipe line it came in (and the
  // company's own number for it), with the file and row that line names. A made item and work-centre time are not bought.
  if (library) await keepOwnName(conn, orgId, id, { kind: 'library_name', name: item.name })
  else if (item.category !== 'made' && item.category !== 'labour') {
    await keepOwnName(conn, orgId, id, { kind: 'formula_name', name: item.name, foundAt: where })
    if (item.code?.trim()) await keepOwnName(conn, orgId, id, { kind: 'sap_number', name: item.code, foundAt: where })
  }
  return id
}

/** What insertItem writes for each, many at a time (a car's list brings 1,900 items): for items that carry no factor. */
async function insertItems(conn: Conn, orgId: number, list: Array<{ key: string; item: Item; where: string | null; lineUnit: string | null }>): Promise<Map<string, ItemRow>> {
  const out = new Map<string, ItemRow>()
  for (let k = 0; k < list.length; k += 400) {
    const part = list.slice(k, k + 400), keys = part.map((x) => x.key.slice(0, 200)), at = (n: number, one: string) => Array(n).fill(one).join(', ')
    await conn.query(
      `INSERT INTO stock_items (org_id, item_name, sku, stock_unit, purchase_unit, stock_per_purchase, per_purchase_state, category, weight_kg, weight_source,
                                weight_source_kind, weight_source_url, weight_source_year, material, recipe_key,
                                density_kg_per_l, density_source, density_source_kind, density_source_url, density_source_year, stocked, item_key, library)
       VALUES ${at(part.length, `(?, ?, ?, coalesce(?, 'piece'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, false, ?, false)`)}`,
      part.flatMap((x, n) => [orgId, ...itemCols(x.item, x.lineUnit), keys[n]]),
    )
    const ids = new Map((await q(conn, `SELECT item_id, item_key FROM stock_items WHERE org_id = ? AND item_key IN (${at(keys.length, '?')})`, [orgId, ...keys])).map((r) => [String(r.item_key), Number(r.item_id)]))
    const made = part.map((x, n) => ({ ...x, id: ids.get(keys[n])! })), prices = made.flatMap((x) => x.item.prices.map((p) => ({ id: x.id, p })))
    const had = new Map<number, ValueRow[]>()
    if (prices.length) {
      await conn.query(
        `INSERT INTO item_prices (org_id, item_id, price, per_unit, valid_from, valid_to, source, source_url, source_kind, source_year) VALUES ${at(prices.length, '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')}`,
        prices.flatMap(({ id, p }) => [orgId, id, p.value, p.perUnit.slice(0, 20), p.validFrom ?? null, p.validTo ?? null, ...sourceCols(p.source)]),
      )
      const priced = [...new Set(prices.map((x) => x.id))]
      for (const p of await q(conn, `SELECT ${PRICE_COLS} FROM item_prices p WHERE p.org_id = ? AND p.item_id IN (${at(priced.length, '?')}) ORDER BY p.price_id`, [orgId, ...priced])) {
        const id = Number(p.item_id)
        ;(had.get(id) ?? had.set(id, []).get(id)!).push({ id: Number(p.price_id), key: valueKey(priceOf(p)), createdOn: p.created_on, from: p.vf, to: p.vt })
      }
    }
    await keepOwnNames(conn as any, orgId, made.filter((x) => x.item.category !== 'made' && x.item.category !== 'labour').flatMap((x) => [
      { itemId: x.id, kind: 'formula_name' as const, name: x.item.name, foundAt: x.where }, ...(x.item.code?.trim() ? [{ itemId: x.id, kind: 'sap_number' as const, name: x.item.code, foundAt: x.where }] : []),
    ]))
    for (const x of made) out.set(x.key, { itemId: x.id, scalars: scalarsKey(x.item), prices: had.get(x.id) ?? [], factors: [] })
  }
  return out
}

/** S7: an item renamed (or given its own number) is known by the new name too; the old names stay its names. */
async function keepNewNames(conn: Conn, orgId: number, itemId: number, item: Item) {
  const [r] = await q(conn, `SELECT library, category FROM stock_items WHERE org_id = ? AND item_id = ?`, [orgId, itemId])
  if (!r || r.category === 'made' || r.category === 'labour') return
  await keepOwnName(conn, orgId, itemId, { kind: r.library ? 'library_name' : 'formula_name', name: item.name })
  if (item.code?.trim()) await keepOwnName(conn, orgId, itemId, { kind: 'sap_number', name: item.code })
}

/** Where a model's item came in: the source of the first recipe line that names it (its file and row). */
function cameFrom(model: Model, itemId: string): string | null {
  for (const r of Object.values(model.recipes)) for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) if (i.itemId === itemId && i.source?.label) return i.source.label
  return null
}
async function insertPrice(conn: Conn, orgId: number, itemId: number, p: DatedValue, from: string | null) {
  await conn.query(
    `INSERT INTO item_prices (org_id, item_id, price, per_unit, valid_from, valid_to, source, source_url, source_kind, source_year) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, itemId, p.value, p.perUnit.slice(0, 20), from, p.validTo ?? null, ...sourceCols(p.source)],
  )
}
/**
 * Doc 14 item 1: a price from the plant's purchases (lib/items/purchase-prices.ts) on the company's one row of the item,
 * so every product using it takes it. Every price per that unit in force on or after its start is retired as any
 * replaced price is (ended the day before, or removed when it starts on or after it or was written today): a published
 * price stays only where no purchase matches. A record from another document (an invoice) that starts later stands, and
 * this one ends the day before it. The same price already in force is left as it is.
 */
export async function putPurchasePrice(conn: Conn, orgId: number, itemId: number, p: DatedValue, file: string): Promise<{ status: 'set' | 'same' | 'kept'; kept?: string }> {
  const day = today(), from = p.validFrom ?? day
  const rows = (await q(conn, `SELECT ${PRICE_COLS} FROM item_prices p WHERE p.org_id = ? AND p.item_id = ? AND p.per_unit = ? ORDER BY p.price_id`, [orgId, itemId, p.perUnit]))
    .filter((r) => !r.vt || r.vt >= from)
  if (rows.some((r) => valueKey(priceOf(r)) === valueKey(p))) return { status: 'same' }
  const ours = (r: any) => r.source_kind === 'record' && String(r.source).startsWith(`${file}: `)
  const later = rows.filter((r) => r.source_kind === 'record' && !ours(r) && r.vf && r.vf > from).sort((a, b) => String(a.vf).localeCompare(String(b.vf)))
  for (const r of rows.filter((x) => !later.includes(x))) {
    await retire(conn, { id: Number(r.price_id), key: valueKey(priceOf(r)), createdOn: r.created_on, from: r.vf, to: r.vt }, day,
      (to) => conn.query(`UPDATE item_prices SET valid_to = ? WHERE org_id = ? AND price_id = ?`, [to, orgId, Number(r.price_id)]),
      () => conn.query(`DELETE FROM item_prices WHERE org_id = ? AND price_id = ?`, [orgId, Number(r.price_id)]),
      from)
  }
  await insertPrice(conn, orgId, itemId, { ...p, ...(later.length ? { validTo: dayBefore(String(later[0].vf)) } : {}) }, from)
  return later.length ? { status: 'kept', kept: `${later[0].source_kind} price from ${later[0].source}` } : { status: 'set' }
}
/** One factor to write on an item: its nth in this write. */
interface NewFactor { itemId: number; item: Item; f: FactorValue; from: string | null; n: number }
const insertFactor = (conn: Conn, orgId: number, itemId: number, item: Item, f: FactorValue, from: string | null, n: number) => insertFactors(conn, orgId, [{ itemId, item, f, from, n }])
/** Factors written, one or many at a time (a group of a car's gaps is 600 parts at one factor). */
async function insertFactors(conn: Conn, orgId: number, all: NewFactor[]) {
  for (let k = 0; k < all.length; k += 300) await insertSomeFactors(conn, orgId, all.slice(k, k + 300))
}
async function insertSomeFactors(conn: Conn, orgId: number, list: NewFactor[]) {
  const ids = [...new Set(list.map((x) => x.itemId))], at = (n: number, one: string) => Array(n).fill(one).join(', ')
  const has = new Map((await q(conn, `SELECT item_id, count(*) AS c FROM item_factors WHERE org_id = ? AND item_id IN (${at(ids.length, '?')}) GROUP BY item_id`, [orgId, ...ids])).map((r) => [Number(r.item_id), Number(r.c)]))
  const rows = list.map((x) => ({ ...x, activity: `i${x.itemId}f${(has.get(x.itemId) ?? 0) + x.n}`.slice(0, 20) }))
  // Read back in the order written: ids are given in that order, and the same activity and unit can start on two days.
  const made = await q(
    conn,
    `WITH made AS (INSERT INTO ghg_factors (org_id, activity, scope, scope3_category, unit, co2e_kg, valid_from, valid_to, source, source_url, factor_set, region_code, lci_dataset_id)
     VALUES ${at(rows.length, '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')} RETURNING factor_id, activity) SELECT factor_id, activity FROM made ORDER BY factor_id`,
    rows.flatMap(({ item, f, from, activity }) => {
      const [scope, cat] = scopeOf(item, f)
      return [orgId, activity, scope, cat, f.perUnit.slice(0, 20), f.value, from ?? OPEN_START, f.validTo ?? null, clip(f.source.label, 255), f.source.url?.slice(0, 500) ?? null, clip(f.source.label, 120), f.region?.slice(0, 20) ?? null, f.dataset ?? null]
    }),
  )
  if (made.length !== rows.length || made.some((m, n) => m.activity !== rows[n].activity)) throw new Error('the factors written did not come back in the order they were given')
  const done = rows.map((x, n) => ({ ...x, factorId: Number(made[n].factor_id) }))
  await conn.query(`INSERT INTO item_factors (org_id, item_id, factor_id, rule, source_kind, source_year) VALUES ${at(done.length, '(?, ?, ?, ?, ?, ?)')}`,
    done.flatMap(({ itemId, factorId, f }) => [orgId, itemId, factorId, f.rule, f.source.kind, f.source.year ?? null]))
  // R1: its other categories, each with its own source where that is not the factor's (an EPD keeps the catalogue's
  // value for a category it does not report). A supplier's own figure is method EPD; the catalogue's is TRACI 2.1.
  const impacts = done.flatMap(({ factorId, f }) => IMPACT_CODES.flatMap((k) => {
    const v = f.impacts?.[k], own = f.impactSources?.[k] ?? null
    return v == null ? [] : [[orgId, factorId, f.rule === 'supplier' && !own ? 'EPD' : IMPACT_METHOD, k, impactOf(k).unit, v, own ? clip(own, 255) : null]]
  }))
  if (impacts.length) await conn.query(`INSERT INTO factor_impacts (org_id, factor_id, method, category, unit, value, source) VALUES ${at(impacts.length, '(?, ?, ?, ?, ?, ?, ?)')}`, impacts.flat())
}

/**
 * End a row on the day before `until` (the day the value replacing it starts; today when it gives no date), or, if it
 * was written today (D1: the same day's version) or starts on or after `until`, remove it.
 */
async function retire(conn: Conn, row: ValueRow, day: string, end: (to: string) => Promise<unknown>, drop: () => Promise<unknown>, until = day) {
  if (row.to && row.to < until) return
  if (row.createdOn === day || (row.from && row.from >= until)) await drop()
  else await end(dayBefore(until))
}
/** The day a removed row's replacement starts: the new value with the same unit and its own start date, if any. */
const replacedFrom = (r: ValueRow, added: DatedValue[], day: string) => {
  const unit = r.key.split('|')[1]
  return added.find((v) => v.perUnit === unit && v.validFrom)?.validFrom ?? day
}

/** Write an item's changes: its own facts, and its prices and factors as dated rows. */
async function writeItem(conn: Conn, orgId: number, meta: ItemRow, item: Item, day: string) {
  if (scalarsKey(item) !== meta.scalars) {
    await conn.query(
      `UPDATE stock_items SET item_name = ?, sku = ?, stock_unit = coalesce(?, stock_unit), purchase_unit = ?, stock_per_purchase = ?, per_purchase_state = ?, category = ?, weight_kg = ?,
              weight_source = ?, weight_source_kind = ?, weight_source_url = ?, weight_source_year = ?, material = ?, recipe_key = ?,
              density_kg_per_l = ?, density_source = ?, density_source_kind = ?, density_source_url = ?, density_source_year = ? WHERE org_id = ? AND item_id = ?`,
      [...itemCols(item), orgId, meta.itemId],
    )
    await keepNewNames(conn, orgId, meta.itemId, item)
  }
  const priceKeys = new Set(item.prices.map(valueKey))
  const removedPrice = meta.prices.filter((r) => !priceKeys.has(r.key))
  const hadPrice = new Set(meta.prices.map((r) => r.key))
  const addedPrices = item.prices.filter((p) => !hadPrice.has(valueKey(p)))
  for (const r of removedPrice) {
    await retire(conn, r, day,
      (to) => conn.query(`UPDATE item_prices SET valid_to = ? WHERE org_id = ? AND price_id = ?`, [to, orgId, r.id]),
      () => conn.query(`DELETE FROM item_prices WHERE org_id = ? AND price_id = ?`, [orgId, r.id]),
      replacedFrom(r, addedPrices, day))
  }
  for (const p of item.prices) if (!hadPrice.has(valueKey(p))) await insertPrice(conn, orgId, meta.itemId, p, p.validFrom ?? (removedPrice.length ? day : null))
  const factorKeys = new Set(item.factors.map(valueKey))
  const removedFactor = meta.factors.filter((r) => !factorKeys.has(r.key))
  const hadFactorKeys = new Set(meta.factors.map((r) => r.key))
  const addedFactors = item.factors.filter((f) => !hadFactorKeys.has(valueKey(f)))
  for (const r of removedFactor) {
    await retire(conn, r, day,
      (to) => conn.query(`UPDATE ghg_factors SET valid_to = ? WHERE org_id = ? AND factor_id = ?`, [to, orgId, r.factorId]),
      async () => {
        await conn.query(`DELETE FROM item_factors WHERE org_id = ? AND link_id = ?`, [orgId, r.id])
        await conn.query(`DELETE FROM ghg_factors WHERE org_id = ? AND factor_id = ?`, [orgId, r.factorId])
      },
      replacedFrom(r, addedFactors, day))
  }
  const hadFactor = new Set(meta.factors.map((r) => r.key))
  let n = 0
  for (const f of item.factors) if (!hadFactor.has(valueKey(f))) await insertFactor(conn, orgId, meta.itemId, item, f, f.validFrom ?? (removedFactor.length ? day : null), ++n)
}

/**
 * S6: a product using a shared row for the first time links to it only where the two agree: each price it states is
 * one the row holds or is for a unit the row has no price for, each factor likewise by rule and unit, and its weight,
 * density and pack size are the row's. Otherwise the product's numbers are its own (a site's paid rate from its records
 * beside the Library's national average, say), and its item stays its own row, as migration 244 leaves a copy that
 * disagrees: no product's cost moves because another row of the same name exists.
 */
const agrees = (item: Item, base: Item) => {
  const held = new Set([...base.prices, ...base.factors].map(valueKey))
  const priced = new Set(base.prices.map((p) => p.perUnit)), factored = new Set(base.factors.map((f) => `${f.rule}|${f.perUnit}`))
  const eq = (a: unknown, b: unknown) => num(a ?? null) === num(b ?? null)
  return item.prices.every((p) => held.has(valueKey(p)) || !priced.has(p.perUnit))
    && item.factors.every((f) => held.has(valueKey(f)) || !factored.has(`${f.rule}|${f.perUnit}`))
    && eq(item.weightKg, base.weightKg) && eq(item.densityKgPerL, base.densityKgPerL) && eq(item.perPurchase, base.perPurchase)
}

/**
 * S6: a product's (or the Library's) item that is the company's one row. A row no one held yet is written now, keyed by
 * the item's own id; a copy that differs from the row as read is kept for flushShared, which writes the row once.
 * `had`: the product used this row before the request (its copy may take values away); otherwise it only adds, and
 * one that disagrees with the row (see `agrees`) is written as the product's own row under `ownKey`.
 */
async function shareItem(conn: Conn, orgId: number, meta: Meta, item: Item, had: boolean, ownKey: string | null = null, where: string | null = null, lineUnit: string | null = null): Promise<number> {
  const row = meta.shared.get(item.id)
  if (!row) {
    const itemId = await insertItem(conn, orgId, item.id, item, false, where, lineUnit)
    meta.shared.set(item.id, await itemRowOf(conn, orgId, itemId, item))
    meta.base.set(item.id, structuredClone(item))
    return itemId
  }
  if (!had && ownKey && !agrees(item, meta.base.get(item.id)!)) return insertItem(conn, orgId, ownKey, item, false, where, lineUnit)
  if (contentKey(item) !== contentKey(meta.base.get(item.id)!)) {
    const w = meta.writes.get(item.id) ?? meta.writes.set(item.id, { copies: [], linked: [] }).get(item.id)!
    ;(had ? w.copies : w.linked).push(item)
  }
  // S7: the product's own spelling of the name, with its row ("Acticide MV" on the trim, "ACTICIDE MV" on the matt).
  if (!had && ownKey) await keepSpelling(conn, orgId, row.itemId, { kind: 'formula_name', name: item.name, foundAt: where })
  return row.itemId
}

/**
 * S6: write each shared row a request changed, once. Its own facts: the one change made to them (two different
 * changes in one request are refused, naming the item). Its prices and factors: a value any copy took away ends (the
 * day before its replacement starts, or goes when it was written today, as for a product's own row); a value any copy
 * added starts, and a new price for a unit closes the one in force for that unit. A product that uses the row for the
 * first time adds only prices and factors for units (and rules) the row has none of: what the row holds stands (one
 * whose numbers disagree with it was written as the product's own row instead, see `agrees`).
 */
async function flushShared(conn: Conn, orgId: number, meta: Meta, day: string) {
  const factors: NewFactor[] = []
  for (const [key, w] of meta.writes) {
    const row = meta.shared.get(key)!, base = meta.base.get(key)!
    const copies = [...new Map(w.copies.map((c) => [contentKey(c), c])).values()]
    const facts = [...new Map(copies.filter((c) => scalarsKey(c) !== row.scalars).map((c) => [scalarsKey(c), c])).values()]
    if (facts.length > 1) throw new WorkspaceError(`${base.name} was changed two different ways at once (it is one item, used by several products): change it in one place, then the other`)
    const item = facts[0] ?? copies[0] ?? base
    if (facts.length) {
      await conn.query(
        `UPDATE stock_items SET item_name = ?, sku = ?, stock_unit = coalesce(?, stock_unit), purchase_unit = ?, stock_per_purchase = ?, per_purchase_state = ?, category = ?, weight_kg = ?,
                weight_source = ?, weight_source_kind = ?, weight_source_url = ?, weight_source_year = ?, material = ?, recipe_key = ?,
                density_kg_per_l = ?, density_source = ?, density_source_kind = ?, density_source_url = ?, density_source_year = ? WHERE org_id = ? AND item_id = ?`,
        [...itemCols(facts[0]), orgId, row.itemId],
      )
      await keepNewNames(conn, orgId, row.itemId, facts[0])
    }
    // Prices: what a copy took away, what any added; a unit's open price is closed by a new one.
    const taken = (rows: ValueRow[], keys: (c: Item) => Set<string>) => rows.filter((r) => copies.some((c) => !keys(c).has(r.key)))
    const removedPrices = taken(row.prices, (c) => new Set(c.prices.map(valueKey)))
    const kept = row.prices.filter((r) => !removedPrices.includes(r))
    const hadPrice = new Set(row.prices.map((r) => r.key))
    const unitOf = (r: ValueRow) => r.key.split('|')[1]
    const addedPrices = [...new Map([
      ...copies.flatMap((c) => c.prices),
      ...w.linked.flatMap((c) => c.prices).filter((p) => !kept.some((r) => unitOf(r) === p.perUnit)),
    ].filter((p) => !hadPrice.has(valueKey(p))).map((p) => [valueKey(p), p])).values()]
    const closed = kept.filter((r) => !r.to && addedPrices.some((p) => p.perUnit === unitOf(r) && !p.validTo))
    for (const r of [...removedPrices, ...closed]) {
      await retire(conn, r, day,
        (to) => conn.query(`UPDATE item_prices SET valid_to = ? WHERE org_id = ? AND price_id = ?`, [to, orgId, r.id]),
        () => conn.query(`DELETE FROM item_prices WHERE org_id = ? AND price_id = ?`, [orgId, r.id]),
        replacedFrom(r, addedPrices, day))
    }
    for (const p of addedPrices) {
      const ended = [...removedPrices, ...closed].some((r) => unitOf(r) === p.perUnit)
      await insertPrice(conn, orgId, row.itemId, p, p.validFrom ?? (ended ? day : null))
    }
    // Factors: as a product's own row, with a first-time user adding only for a rule and unit the row has none of.
    const removedFactors = taken(row.factors, (c) => new Set(c.factors.map(valueKey))) as FactorRow[]
    const keptFactors = row.factors.filter((r) => !removedFactors.includes(r))
    const hadFactor = new Set(row.factors.map((r) => r.key))
    // A key ends with the rule and the region (a source label before them may hold a "|").
    const ruleUnit = (r: ValueRow) => { const k = r.key.split('|'); return `${k[k.length - 2]}|${k[1]}` }
    const addedFactors = [...new Map([
      ...copies.flatMap((c) => c.factors),
      ...w.linked.flatMap((c) => c.factors).filter((f) => !keptFactors.some((r) => ruleUnit(r) === `${f.rule}|${f.perUnit}`)),
    ].filter((f) => !hadFactor.has(valueKey(f))).map((f) => [valueKey(f), f])).values()]
    for (const r of removedFactors) {
      await retire(conn, r, day,
        (to) => conn.query(`UPDATE ghg_factors SET valid_to = ? WHERE org_id = ? AND factor_id = ?`, [to, orgId, r.factorId]),
        async () => {
          await conn.query(`DELETE FROM item_factors WHERE org_id = ? AND link_id = ?`, [orgId, r.id])
          await conn.query(`DELETE FROM ghg_factors WHERE org_id = ? AND factor_id = ?`, [orgId, r.factorId])
        },
        replacedFrom(r, addedFactors, day))
    }
    addedFactors.forEach((f, n) => factors.push({ itemId: row.itemId, item, f, from: f.validFrom ?? (removedFactors.length ? day : null), n: n + 1 }))
  }
  await insertFactors(conn, orgId, factors)
  meta.writes.clear()
}

/**
 * A production row's job: its product and when, in the 40 characters a job number holds. A name too long for it keeps
 * a short mark of the whole name, so two products whose names share their first characters stay two jobs (the R2 gate's
 * "Aerospace filtration, product 1" and "..., product 2" were one).
 */
export function jobNumberOf(name: string, when: string): string {
  const full = `${name} ${when}`
  if (full.length <= 40) return full
  const mark = createHash('sha256').update(name).digest('hex').slice(0, 4)
  return `${name.slice(0, Math.max(1, 40 - when.length - 6)).trimEnd()}~${mark} ${when}`.slice(0, 40)
}

/** A work centre is one of the company's cost centres (V2's), at its first site (V2's own "Main site" if it has none). */
async function workCentreId(conn: Conn, orgId: number, name: string): Promise<number> {
  // R2: a place in use before a retired one of the same name (the map keeps one name per place in use).
  const [found] = await q(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND center_name = ? ORDER BY is_active DESC, cost_center_id`, [orgId, name.slice(0, 120)])
  if (found) return Number(found.cost_center_id)
  await seedSite(conn as any, orgId)
  const [site] = await q(conn, `SELECT facility_id FROM facilities WHERE org_id = ? ORDER BY facility_id LIMIT 1`, [orgId])
  const base = `WC-${name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 12) || 'X'}`
  let code = base, n = 2
  while ((await q(conn, `SELECT 1 AS ok FROM cost_centers WHERE org_id = ? AND code = ?`, [orgId, code])).length) code = `${base}-${n++}`
  const id = await ins(conn, `INSERT INTO cost_centers (org_id, facility_id, code, center_name, center_kind) VALUES (?, ?, ?, ?, 'production')`, [orgId, site.facility_id, code, name.slice(0, 120)])
  // R2: the map says where a place came from (a product's step named it; it sits under the site until moved).
  await conn.query(`INSERT INTO place_events (org_id, facility_id, cost_center_id, action, after_text, note) VALUES (?, ?, ?, 'made', ?, 'named by a product step when the product was saved')`, [orgId, site.facility_id, id, `${name.slice(0, 120)}, under the site`])
  return id
}

async function writeRecipeBody(conn: Conn, orgId: number, recipeId: number, r: Recipe, itemIds: (key: string) => number) {
  // The recipe's lines are written together, in their order: a car's own recipe has hundreds.
  const lines: unknown[][] = []
  const saveInput = (i: Input, opId: number | null) => void lines.push(
    [orgId, recipeId, opId, i.kind === 'time' ? null : itemIds(i.itemId), i.label.slice(0, 200), i.kind, i.quantity, i.unit.slice(0, 20), i.placed ?? 'named', ...sourceCols(i.source), i.id.slice(0, 200),
      i.leg ? itemIds(i.leg.carries) : null, i.leg?.distanceKm ?? null, i.formula ?? null],
  )
  for (const op of r.operations) {
    const wc = op.workCentre ? await workCentreId(conn, orgId, op.workCentre) : null
    const opId = await ins(
      conn,
      `INSERT INTO operations (org_id, recipe_id, seq, operation_name, work_centre_id, group_label, outputs, remark, op_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, recipeId, op.seq, op.name.slice(0, 160), wc, op.group?.slice(0, 120) ?? null, op.outputs?.slice(0, 255) ?? null, op.remark?.slice(0, 255) ?? null, op.id.slice(0, 200)],
    )
    for (const i of op.inputs) saveInput(i, opId)
    for (const [n, o] of (op.coProducts?.outputs ?? []).entries()) {
      await conn.query(
        `INSERT INTO recipe_outputs (org_id, recipe_id, operation_id, seq, label, is_product, mass_kg, energy_mj, value_usd, basis, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, recipeId, opId, n, o.label.slice(0, 200), n === 0, o.massKg ?? null, o.energyMj ?? null, o.valueUsd ?? null, op.coProducts!.basis, op.coProducts!.reason.slice(0, 500)],
      )
    }
  }
  for (const i of r.unallocated) saveInput(i, null)
  for (let k = 0; k < lines.length; k += 500) {
    const part = lines.slice(k, k + 500)
    await conn.query(
      `INSERT INTO recipe_inputs (org_id, recipe_id, operation_id, item_id, label, kind, quantity, unit, placed, source, source_url, source_kind, source_year, input_key, carries_item_id, distance_km, formula)
       VALUES ${part.map((l) => `(${l.map(() => '?').join(', ')})`).join(', ')}`,
      part.flat(),
    )
  }
}

async function insertRecipe(conn: Conn, orgId: number, itemId: number, r: Recipe, from: string | null, day: string, itemIds: (key: string) => number): Promise<number> {
  // recipes.version is unique per item: an older row keeps the label, the new one carries its day.
  let label = r.version.slice(0, 60), n = 2
  while ((await q(conn, `SELECT 1 AS ok FROM recipes WHERE org_id = ? AND item_id = ? AND version = ?`, [orgId, itemId, label])).length) label = `${r.version.slice(0, 40)} (${day}${n > 2 ? ` ${n}` : ''})`, n++
  const recipeId = await ins(
    conn,
    `INSERT INTO recipes (org_id, item_id, version, valid_from, valid_to, base_quantity, base_unit, source, recipe_key, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, itemId, label, from, r.validTo ?? null, r.baseQuantity, (r.unit ?? 'piece').slice(0, 20), `recipe version ${r.version}`.slice(0, 255), r.id.slice(0, 200), r.madeAt == null ? null : Number(r.madeAt)],
  )
  await writeRecipeBody(conn, orgId, recipeId, r, itemIds)
  return recipeId
}

/**
 * S6: which of a model's items are (or become) the product's own rows. A row already written stays what it is. A new
 * item is the company's one row, except the product's own item, an item whose id cannot be a key of its own, a bought
 * item that disagrees with the company's row (see `agrees`), and a made part that is made of one of those, or whose
 * facts or recipes differ from the company's row of the same key: as a bought item, no product's cost moves because
 * another product names a part the same way.
 */
function ownItems(model: Model, productItemId: string, known: Pick<ProductMeta, 'items' | 'recipes' | 'shared'> | null, meta: Meta): Set<string> {
  const memo = new Map<string, boolean>()
  const isOwn = (id: string): boolean => {
    if (memo.has(id)) return memo.get(id)!
    memo.set(id, false)
    const item = model.items[id], row = known?.items.get(id), base = meta.base.get(id)
    let own: boolean
    if (!item) own = false
    else if (row) own = !known!.shared.has(id)
    else if (id === productItemId || !isSharedKey(id)) own = true
    else if (item.category !== 'made') own = !!base && !agrees(item, base)
    else {
      const rs = Object.values(model.recipes).filter((r) => r.itemId === id)
      const parts = rs.flatMap((r) => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]).map((i) => i.itemId)
      const theirs = meta.made.get(id)
      own = parts.some((p) => p !== id && isOwn(p))
        || (!!base && (!agrees(item, base) || !theirs || theirs.size !== rs.length || rs.some((r) => theirs.get(r.id)?.content !== recipeKey(r))))
    }
    memo.set(id, own)
    return own
  }
  return new Set(Object.keys(model.items).filter(isOwn))
}

/**
 * S6: a recipe of a made part that is the company's one row, written once a request (every product that uses the part
 * holds the same recipe): ended the day before and started anew, or, when written that same day, replaced in place. Its
 * lines name only rows the company shares, so every product reads the same recipe.
 */
async function writeSharedRecipe(conn: Conn, orgId: number, meta: Meta, model: Model, r: Recipe, day: string, itemIds: (key: string) => number, own: Set<string>) {
  const name = model.items[r.itemId]?.name ?? r.itemId
  const k = `${r.itemId}|${r.id}`, content = recipeKey(r)
  const done = meta.recipeWrites.get(k)
  if (done !== undefined) {
    if (done !== content) throw new WorkspaceError(`${name} was changed two different ways at once (it is one part, made for several products): change it in one place, then the other`)
    return
  }
  const theirs = meta.made.get(r.itemId) ?? meta.made.set(r.itemId, new Map()).get(r.itemId)!
  const row = theirs.get(r.id)
  if (row?.content === content) return
  for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) {
    if (own.has(i.itemId)) throw new WorkspaceError(`${name} is one part, made for several products: its recipe can only use items the company shares, and ${model.items[i.itemId]?.name ?? i.itemId} is this product's own (its numbers differ from the company's)`)
  }
  let recipeId: number, from: string | null
  if (!row) { from = r.validFrom ?? null; recipeId = await insertRecipe(conn, orgId, itemIds(r.itemId), r, from, day, itemIds) }
  else if (row.createdOn === day || (row.from && row.from >= day)) {
    await conn.query(`DELETE FROM recipe_inputs WHERE org_id = ? AND recipe_id = ?`, [orgId, row.recipeId])
    await conn.query(`DELETE FROM operations WHERE org_id = ? AND recipe_id = ?`, [orgId, row.recipeId])
    await conn.query(`UPDATE recipes SET base_quantity = ?, base_unit = ?, valid_to = ?, made_at = ? WHERE org_id = ? AND recipe_id = ?`, [r.baseQuantity, (r.unit ?? 'piece').slice(0, 20), r.validTo ?? null, r.madeAt == null ? null : Number(r.madeAt), orgId, row.recipeId])
    await writeRecipeBody(conn, orgId, row.recipeId, r, itemIds)
    recipeId = row.recipeId
    from = row.from
  } else {
    await conn.query(`UPDATE recipes SET valid_to = ? WHERE org_id = ? AND recipe_id = ?`, [dayBefore(day), orgId, row.recipeId])
    from = day
    recipeId = await insertRecipe(conn, orgId, itemIds(r.itemId), r, day, day, itemIds)
  }
  meta.recipeWrites.set(k, content)
  theirs.set(r.id, { recipeId, content, createdOn: row?.createdOn === day ? row.createdOn : day, from, shared: true })
}

/**
 * Write a product's model as of `day`: new items and recipes as written; a changed item's facts, prices and factors;
 * a changed recipe ended the day before and started anew that day, or, when written that same day, replaced in place.
 */
async function writeModel(conn: Conn, orgId: number, key: string, productItemId: string, model: Model, day: string, known: Pick<ProductMeta, 'items' | 'recipes' | 'shared'> | null, meta: Meta): Promise<Map<string, number>> {
  const ids = new Map<string, number>()
  for (const [id, row] of known?.items ?? []) ids.set(id, row.itemId)
  const own = ownItems(model, productItemId, known, meta)
  // Items new to the company, as the lines below write each, together: a product read from a list is nearly all of these.
  const fresh = Object.values(model.items).filter((i) => !known?.items.has(i.id) && !i.factors.length && (own.has(i.id) || !meta.shared.has(i.id)))
  if (fresh.length > 1) {
    const keyed = (i: Item) => (own.has(i.id) ? `${key}/${i.id}` : i.id)
    const made = await insertItems(conn, orgId, fresh.map((item) => ({ key: keyed(item), item, where: cameFrom(model, item.id), lineUnit: lineUnitOf(model, item.id) })))
    for (const item of fresh) {
      const row = made.get(keyed(item))!
      ids.set(item.id, row.itemId)
      if (!own.has(item.id)) { meta.shared.set(item.id, row); meta.base.set(item.id, structuredClone(item)) }
    }
  }
  const written = new Set(fresh.length > 1 ? fresh.map((i) => i.id) : [])
  for (const item of Object.values(model.items)) {
    if (written.has(item.id)) continue
    const row = known?.items.get(item.id)
    // The product's own rows as before; an item the company shares goes to its one row (S6), written once per request.
    // A made part was settled above (its recipes compared), so its first use is never split off again here.
    if (row && !known!.shared.has(item.id)) await writeItem(conn, orgId, row, item, day)
    else if (!row && own.has(item.id)) ids.set(item.id, await insertItem(conn, orgId, `${key}/${item.id}`, item, false, cameFrom(model, item.id), lineUnitOf(model, item.id)))
    else ids.set(item.id, await shareItem(conn, orgId, meta, item, !!row, item.category === 'made' ? null : `${key}/${item.id}`, cameFrom(model, item.id), lineUnitOf(model, item.id)))
  }
  // S7: an input's own spelling of its item's name, with its row. One file's lines that differ only by case and spaces
  // are one item named as first read (the matt's "ACTICIDE MV", row 16); the trim's "Acticide MV" (row 30) is kept too.
  const spelt = (t: string) => t.trim().replace(/\s+/g, ' ').toLowerCase()
  for (const r of Object.values(model.recipes)) for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) {
    const item = i.itemId ? model.items[i.itemId] : undefined
    if (!item || !i.label || i.label === item.name || spelt(i.label) !== spelt(item.name) || !ids.has(item.id)) continue
    await keepSpelling(conn, orgId, ids.get(item.id)!, { kind: 'formula_name', name: i.label, foundAt: i.source?.label ?? null })
  }
  const itemIds = (k: string) => {
    const id = ids.get(k)
    if (id == null) throw new Error(`the model names item ${k}, which it does not hold`)
    return id
  }
  for (const r of Object.values(model.recipes)) {
    if (!own.has(r.itemId)) { await writeSharedRecipe(conn, orgId, meta, model, r, day, itemIds, own); continue }
    const row = known?.recipes.get(r.id)
    if (!row) { await insertRecipe(conn, orgId, itemIds(r.itemId), r, r.validFrom ?? null, day, itemIds); continue }
    if (recipeKey(r) === row.content) continue
    if (row.createdOn === day || (row.from && row.from >= day)) {
      await conn.query(`DELETE FROM recipe_inputs WHERE org_id = ? AND recipe_id = ?`, [orgId, row.recipeId])
      await conn.query(`DELETE FROM operations WHERE org_id = ? AND recipe_id = ?`, [orgId, row.recipeId])
      await conn.query(`UPDATE recipes SET base_quantity = ?, base_unit = ?, valid_to = ?, made_at = ? WHERE org_id = ? AND recipe_id = ?`, [r.baseQuantity, (r.unit ?? 'piece').slice(0, 20), r.validTo ?? null, r.madeAt == null ? null : Number(r.madeAt), orgId, row.recipeId])
      await writeRecipeBody(conn, orgId, row.recipeId, r, itemIds)
    } else {
      await conn.query(`UPDATE recipes SET valid_to = ? WHERE org_id = ? AND recipe_id = ?`, [dayBefore(day), orgId, row.recipeId])
      await insertRecipe(conn, orgId, itemIds(r.itemId), r, day, day, itemIds)
    }
  }
  for (const [id, row] of known?.recipes ?? []) {
    // A shared part's recipe is the company's: a product that stops using the part leaves it as it is.
    if (model.recipes[id] || row.shared) continue
    if (row.createdOn === day) await conn.query(`DELETE FROM recipes WHERE org_id = ? AND recipe_id = ?`, [orgId, row.recipeId])
    else await conn.query(`UPDATE recipes SET valid_to = ? WHERE org_id = ? AND recipe_id = ? AND (valid_to IS NULL OR valid_to >= ?)`, [dayBefore(day), orgId, row.recipeId, day])
  }
  return ids
}

// ---- writing a request's changes -----------------------------------------------------------------------------------

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const docId = (fileId: string) => Number(fileId.replace(/^d/, ''))

async function writeDraft(conn: Conn, orgId: number, userId: number, p: Product, pm: ProductMeta) {
  let scenarioId = pm.scenarioId
  if (scenarioId == null) {
    scenarioId = await ins(conn, `INSERT INTO scenarios (org_id, scenario_name, description, item_id, created_by) VALUES (?, ?, ?, ?, ?)`, [
      orgId, `Draft of ${p.id}`.slice(0, 160), `The open draft of ${p.name}: changes shown before and after, kept until Save or Discard`.slice(0, 500), pm.itemId, userId,
    ])
    pm.scenarioId = scenarioId
  }
  await conn.query(`DELETE FROM scenario_changes WHERE org_id = ? AND scenario_id = ?`, [orgId, scenarioId])
  let seq = 0
  for (const c of p.draft) {
    const row = changeRow(c)
    await conn.query(
      `INSERT INTO scenario_changes (org_id, scenario_id, seq, kind, note, created_by, ${CHANGE_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?, ?, ${CHANGE_COLUMNS.map(() => '?').join(', ')})`,
      [orgId, scenarioId, seq++, c.kind, (c.note || c.kind).slice(0, 255), userId, ...CHANGE_COLUMNS.map((k) => row[k] ?? null)],
    )
  }
}

async function writePositions(conn: Conn, orgId: number, itemId: number, before: Product['positions'], after: Product['positions']) {
  for (const [node, at] of Object.entries(after)) {
    if (same(before[node], at)) continue
    await conn.query(
      `INSERT INTO product_positions (item_id, org_id, node_key, x, y) VALUES (?, ?, ?, ?, ?) ON CONFLICT (item_id, node_key) DO UPDATE SET x = EXCLUDED.x, y = EXCLUDED.y`,
      [itemId, orgId, node.slice(0, 200), at.x, at.y],
    )
  }
  for (const node of Object.keys(before)) if (!(node in after)) await conn.query(`DELETE FROM product_positions WHERE org_id = ? AND item_id = ? AND node_key = ?`, [orgId, itemId, node])
}

/** A save's figures as worked out now (migrate-281), so a later save the same day does not lose them. */
const keptFigures = (ws: Workspace, p: Product, v: ProductVersion) => {
  try { return versionFigures(p, v.model, v.savedAt.slice(0, 10), recordedFor(recordedCosts(ws), p)) } catch { return null }
}
const VERSION_INSERT = `INSERT INTO product_versions (org_id, item_id, version_no, saved_on, note, saved_by, saved_at, cost, kg_co2e, figures_said, figures_kept) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
const figureCols = (f: ReturnType<typeof keptFigures>) => (f ? [f.cost, f.kg, f.said ? f.said.slice(0, 2000) : null, true] : [null, null, null, false])

async function createProduct(conn: Conn, orgId: number, userId: number, p: Product, meta: Meta, ws: Workspace) {
  const last = p.versions[p.versions.length - 1]
  const day = last.savedAt.slice(0, 10)
  const ids = await writeModel(conn, orgId, p.id, p.itemId, last.model, day, null, meta)
  const itemId = ids.get(p.itemId)
  if (itemId == null) throw new Error(`product ${p.id}: its model does not hold its item ${p.itemId}`)
  await conn.query(
    `INSERT INTO products (item_id, org_id, product_key, product_name, units_per_year, revision, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [itemId, orgId, p.id.slice(0, 60), p.name.slice(0, 200), p.unitsPerYear ?? null, p.revision ?? 0, userId],
  )
  for (const v of p.versions) {
    await conn.query(VERSION_INSERT, [
      orgId, itemId, v.version, v.savedAt.slice(0, 10), (v.note || 'saved').slice(0, 1000), userId, v.savedAt, ...figureCols(keptFigures(ws, p, v)),
    ])
  }
  let seq = 0
  for (const f of p.files) await conn.query(`INSERT INTO product_documents (item_id, org_id, document_id, role, seq) VALUES (?, ?, ?, 'built_from', ?)`, [itemId, orgId, docId(f), seq++])
  for (const [code, answer] of Object.entries(p.answers)) {
    await conn.query(`INSERT INTO product_answers (item_id, org_id, code, answer) VALUES (?, ?, ?, ?)`, [itemId, orgId, code.slice(0, 60), JSON.stringify(answer)])
  }
  const pm: ProductMeta = { itemId, revision: p.revision ?? 0, scenarioId: null, items: new Map(), recipes: new Map(), shared: new Set() }
  meta.products.set(p.id, pm)
  if (p.draft.length) await writeDraft(conn, orgId, userId, p, pm)
  await writePositions(conn, orgId, itemId, {}, p.positions)
}

async function updateProduct(conn: Conn, orgId: number, userId: number, b: Product, a: Product, pm: ProductMeta, meta: Meta, ws: Workspace) {
  if (same(b, a)) return
  // A card moved on the canvas is where it sits, not a change to the product: no revision, so nobody's edit is refused.
  if (same({ ...b, positions: null }, { ...a, positions: null })) return writePositions(conn, orgId, pm.itemId, b.positions, a.positions)
  // One writer at a time: the row moves from the revision this request read to the next, or the request is refused.
  const next = Math.max(a.revision ?? 0, pm.revision + 1)
  const moved = await run(conn, `UPDATE products SET revision = ?, product_name = ?, units_per_year = ?, report_contact = ?, report_purpose = ? WHERE org_id = ? AND item_id = ? AND revision = ?`, [
    next, a.name.slice(0, 200), a.unitsPerYear ?? null, a.reportWords?.contact ?? null, a.reportWords?.purpose ?? null, orgId, pm.itemId, pm.revision,
  ])
  if (moved !== 1) throw new WorkspaceConflict(`${a.name} changed since this was read (another person or tab saved first): reload it and make the change again`)
  const bl = b.versions[b.versions.length - 1], al = a.versions[a.versions.length - 1]
  if (!same([bl.version, bl.savedAt, bl.note], [al.version, al.savedAt, al.note])) {
    const day = al.savedAt.slice(0, 10)
    if (!same(bl.model, al.model)) await writeModel(conn, orgId, a.id, a.itemId, al.model, day, pm, meta)
    // S9: every save is a new row with the next number and its own note; none replaces another (a save that kept the
    // number would be refused by the version number's own unique rule).
    await conn.query(VERSION_INSERT, [
      orgId, pm.itemId, al.version, day, (al.note || 'saved').slice(0, 1000), userId, al.savedAt, ...figureCols(keptFigures(ws, a, al)),
    ])
  }
  if (!same(b.draft, a.draft)) await writeDraft(conn, orgId, userId, a, pm)
  // A list joined after the product was made (lib/intake/join.ts): one more file it is built from.
  for (const [seq, f] of a.files.entries()) if (!b.files.includes(f)) await conn.query(`INSERT INTO product_documents (item_id, org_id, document_id, role, seq) VALUES (?, ?, ?, 'built_from', ?) ON CONFLICT DO NOTHING`, [pm.itemId, orgId, docId(f), seq])
  await writePositions(conn, orgId, pm.itemId, b.positions, a.positions)
}

/** The facility initiatives hang on: the company's first site (V2's own "Main site" when it has none). */
/**
 * Where a job was made (S10, S11): the line a record names, when the site has a place of that name, else the site's own
 * place (each facility has one, migrate-249). Line depth on screen waits for a plant with sub-meters (trim 3).
 */
async function placeOf(conn: Conn, orgId: number, line: string | null): Promise<{ facility: number; place: number }> {
  const facility = await firstFacility(conn, orgId)
  if (line) {
    const [c] = await q(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND facility_id = ? AND center_name = ? AND place_kind <> 'site'`, [orgId, facility, line.slice(0, 160)])
    if (c) return { facility, place: Number(c.cost_center_id) }
  }
  const [s] = await q(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND facility_id = ? AND place_kind = 'site'`, [orgId, facility])
  return { facility, place: Number(s.cost_center_id) }
}

/** The row a job came from as a person sees it: a workbook tab's line names its file already, a file's line does not. */
const rowOf = (file: string, ref: string) => (ref.startsWith(file) ? ref : `${file}, ${ref}`).slice(0, 255)

/** The company's product of a name, when it has one (a job finds its product by what the record calls it). */
async function madeItem(conn: Conn, orgId: number, name: string): Promise<number | null> {
  const [p] = await q(conn, `SELECT p.item_id FROM products p WHERE p.org_id = ? AND p.product_name = ? ORDER BY p.item_id LIMIT 1`, [orgId, name.slice(0, 200)])
  if (p) return Number(p.item_id)
  // R5a: a made part (a recipe of its own, used inside a product) made in its own orders: its runs spread its setups.
  const [m] = await q(conn, `SELECT i.item_id FROM stock_items i JOIN recipes r ON r.item_id = i.item_id AND r.org_id = i.org_id AND r.valid_to IS NULL
                              WHERE i.org_id = ? AND i.item_name = ? ORDER BY i.item_id LIMIT 1`, [orgId, name.slice(0, 200)])
  return m ? Number(m.item_id) : null
}

/** T4, C3: the site a file's rows go to: the company's only one, or the one the person names. Never a guess between two. */
async function postSite(conn: Conn, orgId: number, body: any): Promise<number> {
  const first = await firstFacility(conn, orgId)
  const ids = (await q(conn, `SELECT facility_id FROM facilities WHERE org_id = ?`, [orgId])).map((f) => Number(f.facility_id))
  if (body?.facilityId == null && ids.length === 1) return first
  if (!ids.includes(Number(body?.facilityId))) throw new WorkspaceError('say which site the file is for')
  return Number(body.facilityId)
}

async function firstFacility(conn: Conn, orgId: number): Promise<number> {
  await seedSite(conn as any, orgId)
  const [f] = await q(conn, `SELECT facility_id FROM facilities WHERE org_id = ? ORDER BY facility_id LIMIT 1`, [orgId])
  return Number(f.facility_id)
}

/** Write what a request changed in the view, and nothing else. */
export async function persistWorkspace(conn: Conn, orgId: number, userId: number, before: Workspace, after: Workspace, meta: Meta): Promise<void> {
  const day = today()
  if (before.company.name !== after.company.name) await conn.query(`UPDATE organizations SET org_name = ? WHERE org_id = ?`, [after.company.name.slice(0, 160), orgId])
  if (before.company.plantId !== after.company.plantId || !same(before.forecast, after.forecast)) {
    await conn.query(`UPDATE org_settings SET itac_plant = ?, forecast_years = ?, outlook_case = ? WHERE org_id = ?`, [
      after.company.plantId?.slice(0, 20) ?? null, after.forecast.years, after.forecast.outlook, orgId,
    ])
  }
  // The reporting year (PER-1); org_settings__event puts the change in the books' history.
  if ((before.period?.chosen ?? null) !== (after.period?.chosen ?? null)) {
    const y = after.period?.chosen ?? null
    await conn.query(`UPDATE org_settings SET reporting_year = ? WHERE org_id = ?`, [y, orgId])
    // The year's lines not run yet are counted now, so the year picked never shows them as waiting (the run is repeat-safe).
    if (y != null) await runEmissions(conn as any, orgId, userId, { period_from: `${y}-01-01`, period_to: `${y}-12-31` })
  }
  for (const [k, answer] of Object.entries(after.memory)) {
    if (before.memory[k] === answer) continue
    const layout = k.slice(k.indexOf('|') + 1, k.lastIndexOf('|')), code = k.slice(k.lastIndexOf('|') + 1)
    await conn.query(
      `INSERT INTO intake_layout_answers (org_id, layout, code, answer) VALUES (?, ?, ?, ?) ON CONFLICT (org_id, layout, code) DO UPDATE SET answer = EXCLUDED.answer`,
      [orgId, layout.slice(0, 2000), code.slice(0, 60), answer],
    )
  }

  // The Library: new items as written; a changed item's prices and factors as dated rows. A Library item is the
  // company's one row of it (S6): what the Library changed joins what products changed, written once at the end.
  for (const item of Object.values(after.library)) {
    const row = meta.shared.get(item.id)
    if (!row) {
      const itemId = await insertItem(conn, orgId, item.id, item, true)
      const made = await itemRowOf(conn, orgId, itemId, item)
      meta.library.set(item.id, made); meta.shared.set(item.id, made); meta.base.set(item.id, structuredClone(item))
      continue
    }
    if (!meta.library.has(item.id)) { await conn.query(`UPDATE stock_items SET library = true WHERE org_id = ? AND item_id = ?`, [orgId, row.itemId]); meta.library.set(item.id, row) }
    if (!same(before.library[item.id], item)) await shareItem(conn, orgId, meta, item, true)
  }

  // Files: each reading (the site's record with the ITAC file's), its status and the person's answers. A file loaded
  // without its lines is written with the lines it has in the table (they were not read, so they did not change).
  const KEEP_LINES = `jsonb_set(?::jsonb, '{result,read,lines}', COALESCE(reading #> '{result,read,lines}', '[]'::jsonb))`
  for (const f of after.files) {
    const reading = JSON.stringify({ result: f.result, ...(after.site.itacFile === f.id && after.site.itac ? { itac: after.site.itac, peers: after.site.peers ?? null } : {}) })
    const status = fileState(f) === 'needs you' ? 'held' : 'approved'
    const confirmed = 'confirm_reading' in f.answers
    let known = meta.files.get(f.id)
    if (!known) {
      const documentId = docId(f.id)
      // A file V2's own readers know (Green Button, UBL, Peppol, Factur-X) is held as V2's draft, posted by V2's approve.
      const [kept] = await q(conn, `SELECT recognised, bytes FROM document_files WHERE org_id = ? AND document_id = ?`, [orgId, documentId])
      let read: ReturnType<typeof draftFrom> = null
      try { read = kept ? draftFrom(kept.recognised, Buffer.from(kept.bytes)) : null } catch { read = null }
      if (read) {
        const held = await holdRead(conn as any, orgId, documentId, read)
        await conn.query(`UPDATE document_drafts SET intake_kind = ?, reading = ? WHERE org_id = ? AND draft_id = ?`, [String(f.result.kind.value).slice(0, 24), reading, orgId, held.draft_id])
        known = { documentId, draftId: Number(held.draft_id), reading, status: 'held', ledger: true }
        meta.files.set(f.id, known)
        f.books = { becomes: read.becomes, status: 'held', postedId: null }
      }
    }
    if (!known) {
      const documentId = docId(f.id)
      const draftId = await ins(
        conn,
        `INSERT INTO document_drafts (org_id, document_id, becomes, status, reader, intake_kind, reading, decided_by, decided_at)
         VALUES (?, ?, 'reading', ?, 'intake', ?, ?, ?, ${status === 'approved' ? 'now()' : 'NULL'})`,
        [orgId, documentId, status, String(f.result.kind.value).slice(0, 24), reading, status === 'approved' && confirmed ? userId : null],
      )
      const kind = KIND_DOC[String(f.result.kind.value)]
      if (kind) await conn.query(`UPDATE documents SET doc_kind = ? WHERE org_id = ? AND document_id = ?`, [kind, orgId, documentId])
      known = { documentId, draftId, reading: '', status: '', ledger: false }
      meta.files.set(f.id, known)
    } else if (known.ledger) {
      if (known.reading !== reading) await conn.query(`UPDATE document_drafts SET intake_kind = ?, reading = ${linesLoaded(f) ? '?' : KEEP_LINES} WHERE org_id = ? AND draft_id = ?`, [String(f.result.kind.value).slice(0, 24), reading, orgId, known.draftId])
    } else if (known.reading !== reading || known.status !== status) {
      await conn.query(
        `UPDATE document_drafts SET status = ?, intake_kind = ?, reading = ${linesLoaded(f) ? '?' : KEEP_LINES},
                decided_by = CASE WHEN ? = 'approved' AND decided_at IS NULL THEN ? ELSE decided_by END,
                decided_at = CASE WHEN ? = 'approved' AND decided_at IS NULL THEN now() ELSE decided_at END
          WHERE org_id = ? AND draft_id = ?`,
        [status, String(f.result.kind.value).slice(0, 24), reading, status, confirmed ? userId : null, status, orgId, known.draftId],
      )
    }
    const was = before.files.find((x) => x.id === f.id)?.answers ?? {}
    for (const [code, answer] of Object.entries(f.answers)) {
      if (was[code] === answer) continue
      await conn.query(
        `INSERT INTO document_draft_answers (draft_id, org_id, code, answer, answered_by) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (draft_id, code) DO UPDATE SET answer = EXCLUDED.answer, answered_by = EXCLUDED.answered_by, answered_at = now()`,
        [known.draftId, orgId, code.slice(0, 60), answer, userId],
      )
    }
  }

  // Plan item 2: a fixed-asset list confirmed, confirmed again, changed or taken off Records keeps its machines' rows of
  // `assets` in step (one row a line, updated by its tag, never added twice): lib/plant/asset-rows.ts.
  const listKey = (f: Workspace['files'][number]) => `${fileState(f)}|${JSON.stringify(f.answers)}`
  const lists = (w: Workspace) => new Map(w.files.filter((f) => f.result.kind.value === 'asset_list').map((f) => [f.id, listKey(f)]))
  const listsBefore = lists(before), listsAfter = lists(after)
  if (listsBefore.size !== listsAfter.size || [...listsAfter].some(([id, k]) => listsBefore.get(id) !== k)) await syncListAssets(conn, orgId, userId, after)

  // ITAC is one importer (P2): the first time a confirmed record is in the view, it goes into Books once (facility,
  // meters, the year's utility bills, the recommendations as initiatives); its reading's draft records what it posted.
  if (after.site.itac && after.site.itacFile) {
    const known = meta.files.get(after.site.itacFile)
    const [draft] = known ? await q(conn, `SELECT posted_id FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, known.draftId]) : []
    if (known && draft && draft.posted_id == null) {
      const out = await importItac(conn, orgId, userId, after.site.itac, known.documentId)
      await conn.query(`UPDATE document_drafts SET posted_id = ? WHERE org_id = ? AND draft_id = ?`, [out.facilityId, orgId, known.draftId])
    }
  }

  // A stated bill the intake read (a PDF or a scan V2's own readers do not read) becomes a held V2 bill on its own row:
  // the reading's number, date, currency, total and lines; the vendor, accounts and (for a utility) the meter are asked
  // when it is posted. V2's checks hold it if its lines do not come to the stated total.
  const BECOMES: Record<string, 'bill' | 'credit_memo' | 'utility_bill'> = { invoice: 'bill', credit_note: 'credit_memo', utility_bill: 'utility_bill' }
  for (const f of after.files) {
    const becomes = BECOMES[String(f.result.kind.value)]
    const known = meta.files.get(f.id)
    // A log of bills is posted a bill a row when the person names its meter (books.post), never held as one bill.
    if (!becomes || !known || known.ledger || fileState(f) !== 'stated' || !lineCount(f) || f.result.read.values.bill_log) continue
    await ensureLines(conn, orgId, known.draftId, f)
    const v = f.result.read.values as Record<string, unknown>, t = f.result.read.totals as Record<string, unknown>
    const dated = (x: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(x ?? '')) ? String(x).slice(0, 10) : null)
    await holdOnReading(conn as any, orgId, known.draftId, {
      becomes, reader: 'intake', bill_number: v.number ? String(v.number).slice(0, 60) : null, bill_date: dated(v.issue_date),
      currency: typeof v.currency === 'string' && /^[A-Z]{3}$/.test(v.currency) ? v.currency : null,
      stated_total: t.payable != null ? String(t.payable) : t.amount != null ? String(t.amount) : null,
      checks: (f.result.read.flags ?? []).filter((x: any) => x.code === 'totals_do_not_tie').map((x: any) => String(x.text)),
      lines: f.result.read.lines.map((l) => {
        const x = l.fields as Record<string, unknown>
        // The books keep a quantity with its unit; a line that states none posts its amount (the reading keeps the rest),
        // except a count bought at a unit price that ties to the line (1 x $439.55 = $439.55): a count of pieces (S8).
        const unit = x.unit ? String(x.unit).slice(0, 20) : null
        const count = !unit && x.quantity != null && x.unit_price != null && x.amount != null
          && money(String(x.unit_price))!.times(String(x.quantity)).toDecimalPlaces(2).eq(money(String(x.amount))!)
        return { description: String(x.description ?? x.name ?? '').slice(0, 500) || null, amount: x.amount != null ? String(x.amount) : null, quantity: (unit || count) && x.quantity != null ? Number(x.quantity) : null, unit, source_text: l.ref.slice(0, 500) } as any
      }),
    })
    known.ledger = true
    f.books = { becomes, status: 'held', postedId: null }
  }

  // Records into Books (P2 step 3b): a stated export of manufacturing orders makes V2's jobs (confirmed and done ones; a
  // draft order is not a job yet), and a time log that names its order makes V2's job hours at its work centre (the
  // productive ones; a centre's time with no order stays as the reading's evidence). Once per file, by order number.
  // LNK-2 (S11): a production log's rows are jobs too, and every job says what it made (its product by name, the item
  // once the company has it), where (the site, or the line the row names), when, and the file row it came from.
  let made = false
  for (const f of after.files) {
    const kind = String(f.result.kind.value)
    if ((kind !== 'production_orders' && kind !== 'work_center_time' && kind !== 'production_log') || fileState(f) !== 'stated') continue
    const known = meta.files.get(f.id)
    if (!known || known.ledger) continue
    const [d] = await q(conn, `SELECT posted_id FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, known.draftId])
    if (!d || d.posted_id != null) continue
    let first: number | null = null
    await ensureLines(conn, orgId, known.draftId, f)
    for (const l of f.result.read.lines) {
      const x = l.fields as Record<string, unknown>
      if (kind === 'production_log') {
        const name = String(x.product ?? '').trim()
        const qty = Number(x.quantity)
        if (!name || !(qty > 0)) continue
        const when = String(x.year ?? x.period_start ?? day)
        const number = jobNumberOf(name, when)
        const [had] = await q(conn, `SELECT job_id FROM jobs WHERE org_id = ? AND job_number = ?`, [orgId, number])
        const where = await placeOf(conn, orgId, x.place ? String(x.place) : null)
        const id = had ? Number(had.job_id) : await addJob(conn as any, orgId, {
          job_number: number, description: `${name}: ${qty.toLocaleString('en-US', { maximumFractionDigits: 6 })} made${x.unit ? ` (${x.unit})` : ', no unit given'}${x.year ? `, the year ${x.year} (no dates)` : ''}`.slice(0, 255),
          quantity: qty, unit: x.unit ? String(x.unit).slice(0, 20) : null, opened_on: String(x.period_start ?? day).slice(0, 10),
          closed_on: x.period_end ? String(x.period_end).slice(0, 10) : null, item_id: await madeItem(conn, orgId, name), made_name: name.slice(0, 200),
          facility_id: where.facility, cost_center_id: where.place, document_id: known.documentId, source_row: rowOf(f.name, l.ref),
        })
        // Fault 12 (doc 14, R0): the row's production hours, once confirmed, are kept on its job as job hours at its place
        // (the table the Odoo time log fills), under their own driver so a costing run never charges them as job hours.
        // Site reads them for kWh per production hour. Written directly: a year's row makes a job closed on its last day.
        const hours = Number(x.hours)
        if (!had && hours > 0) {
          await conn.query(
            `INSERT INTO job_hours (org_id, job_id, cost_center_id, work_date, driver, quantity, is_rework, source, created_by) VALUES (?, ?, ?, ?, ?, ?, false, ?, ?)`,
            [orgId, id, where.place, String(x.period_start ?? day).slice(0, 10), PRODUCTION_HOURS, hours, `${rowOf(f.name, l.ref)}: production hours`.slice(0, 255), userId],
          )
        }
        first ??= id
        made = true
      } else if (kind === 'production_orders') {
        const state = String(x.state ?? '').trim().toLowerCase()
        if (!x.reference || state === 'draft' || state === 'cancelled') continue
        const number = String(x.reference).slice(0, 40)
        const [had] = await q(conn, `SELECT job_id FROM jobs WHERE org_id = ? AND job_number = ?`, [orgId, number])
        const qty = Number(x.quantity)
        const name = x.product ? String(x.product).trim() : null
        const where = await placeOf(conn, orgId, null)
        const id = had ? Number(had.job_id) : await addJob(conn as any, orgId, {
          job_number: number, description: `${x.product ?? 'an order'} (${x.state ?? 'state not given'} in ${f.name}, ${l.ref})`.slice(0, 255),
          quantity: qty > 0 ? qty : null, unit: qty > 0 ? 'units' : null, opened_on: String(x.start ?? '').slice(0, 10) || day,
          ...(name ? { item_id: await madeItem(conn, orgId, name), made_name: name.slice(0, 200) } : {}),
          facility_id: where.facility, cost_center_id: where.place, document_id: known.documentId, source_row: rowOf(f.name, l.ref),
        })
        first ??= id
        made = true
      } else {
        if (!x.work_order || String(x.category ?? '').toLowerCase() !== 'productive' || !(Number(x.minutes) > 0)) continue
        const [job] = await q(conn, `SELECT job_id FROM jobs WHERE org_id = ? AND job_number = ?`, [orgId, String(x.work_order).split(' - ')[0].trim().slice(0, 40)])
        if (!job) continue
        const id = await addHours(conn as any, orgId, userId, {
          job_id: Number(job.job_id), cost_center_id: await workCentreId(conn, orgId, String(x.work_centre)), work_date: String(x.start ?? '').slice(0, 10) || day,
          quantity: Number(x.minutes) / 60, source: `${f.name}, ${l.ref}: ${x.minutes} min logged`.slice(0, 255),
        })
        first ??= id
      }
    }
    if (first != null) await conn.query(`UPDATE document_drafts SET posted_id = ? WHERE org_id = ? AND draft_id = ?`, [first, orgId, known.draftId])
  }

  // Products: new ones whole; changed ones under the revision check.
  for (const p of after.products) {
    const b = before.products.find((x) => x.id === p.id)
    const pm = meta.products.get(p.id)
    if (!b || !pm) await createProduct(conn, orgId, userId, p, meta, after)
    else await updateProduct(conn, orgId, userId, b, p, pm, meta, after)
  }

  // S6: each shared row changed by this request, written once.
  await flushShared(conn, orgId, meta, day)

  // Doc 14 item 1: a purchases ledger stated (or read again) prices the items it names; items added since (a Library
  // item, a product's parts) settle the names that waited. Its notes on Records say what was priced and what was not.
  const grew = Object.keys(after.library).length > Object.keys(before.library).length
    || after.products.length > before.products.length
    || after.products.some((p) => p.versions.length !== (before.products.find((x) => x.id === p.id)?.versions.length ?? 0))
  // Stated as fileState says it, read from what a copy keeps: before is a clone, and a clone of a file whose lines were
  // not loaded for this request has no lines to count (lib/workspace/files.ts withoutLines). A purchases reading always
  // has values (purchases: 'yes').
  const statedBuy = (x: WsFile) => String(x.result.kind.value) === 'purchases' && !x.result.asked.length && x.result.status !== 'held' && Object.keys(x.result.read.values ?? {}).length > 0
  for (const f of after.files) {
    if (!statedBuy(f)) continue
    const was = before.files.find((x) => x.id === f.id)
    const fresh = !was || !statedBuy(was) || JSON.stringify(was.result) !== JSON.stringify(f.result)
    if (!fresh && !grew) continue
    const known = meta.files.get(f.id)
    if (!known) continue
    const [d] = await q(conn, `SELECT COALESCE(reading #> '{result,read,lines}', '[]'::jsonb) AS lines, reading #> '{result,read,values}' AS vals, COALESCE(reading #> '{result,read,notes}', '[]'::jsonb) AS notes FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, known.draftId])
    const js = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v)
    const file = { documentId: known.documentId, name: f.name, lines: js(d?.lines) ?? [], values: js(d?.vals) ?? {} }
    const matched = await pricePurchases(conn as any, orgId, file, (itemId, price, name) => putPurchasePrice(conn, orgId, itemId, price, name), { onlyWaiting: !fresh })
    if (!fresh && !matched) continue // no name that waited has an item yet: the notes stand
    const status = await purchaseStatus(conn as any, orgId, file)
    const notes = withPriceNotes(js(d?.notes) ?? [], status.notes)
    await conn.query(`UPDATE document_drafts SET reading = jsonb_set(reading, '{result,read,notes}', ?::jsonb) WHERE org_id = ? AND draft_id = ?`, [JSON.stringify(notes), orgId, known.draftId])
  }

  // A file's figure on products that were not built from it (an EPD's factor): kept as where the factor came from.
  for (const f of after.files) {
    const was = new Set(before.files.find((x) => x.id === f.id)?.usedBy ?? [])
    for (const key of f.usedBy) {
      if (was.has(key)) continue
      const p = after.products.find((x) => x.id === key)
      const pm = meta.products.get(key)
      if (!p || !pm || p.files.includes(f.id)) continue
      await conn.query(`INSERT INTO product_documents (item_id, org_id, document_id, role) VALUES (?, ?, ?, 'factor_from') ON CONFLICT DO NOTHING`, [pm.itemId, orgId, docId(f.id)])
    }
  }

  // The plan: each recommendation's status as an initiative (V2's statuses), on the company's first site.
  const rec = after.site.itac
  for (const [ref, status] of Object.entries(after.plan.status)) {
    if (before.plan.status[ref] === status) continue
    if (/^i\d+$/.test(ref)) { await conn.query(`UPDATE initiatives SET status = ? WHERE org_id = ? AND initiative_id = ?`, [status, orgId, Number(ref.slice(1))]); continue }
    const n = ref.replace(/^itac-/, '')
    const r = rec?.recommendations.find((x) => String(x.number) === n)
    const plant = rec?.plant.id ?? after.company.plantId ?? 'site'
    // The recommendation is an initiative V2's loadItac made on import (itac_ref is ITAC's own id); its status is set.
    const superId = rec ? superIdOf(rec.plant.id, Number(n)) : ref
    if (await run(conn, `UPDATE initiatives SET status = ? WHERE org_id = ? AND itac_ref = ?`, [status, orgId, superId.slice(0, 20)])) continue
    await conn.query(
      `INSERT INTO initiatives (org_id, facility_id, initiative_name, kind, status, source, itac_ref, description, created_by)
       VALUES (?, ?, ?, 'improvement', ?, ?, ?, ?, ?)`,
      [orgId, await firstFacility(conn, orgId), `ITAC ${plant} recommendation ${n}`.slice(0, 200), status, `DOE ITAC ${plant}, recommendation ${n}`.slice(0, 255),
       superId.slice(0, 20), r ? `ARC ${r.arc}`.slice(0, 500) : null, userId],
    )
  }
}

// ---- the store the logic calls for file bytes, and one request end to end ------------------------------------------

/**
 * INT-1, Effect: what a posted bill log changed, every figure from the books and the emission run that just ran: the bills,
 * the energy they hold, their service periods, the site, and each year's scope (2 for electricity, steam and heat; 1 for
 * fuels burned on site) as the site's inventory now counts it.
 */
async function postEffect(conn: Conn, orgId: number, facility: number, kind: string, unit: string, ids: number[], years: number[]) {
  const ph = ids.map(() => '?').join(', ')
  const [b] = await q(conn, `SELECT min(service_start)::text AS ss, max(service_end)::text AS se, min(bill_date)::text AS d0, max(bill_date)::text AS d1 FROM bills WHERE org_id = ? AND bill_id IN (${ph})`, [orgId, ...ids])
  const [l] = await q(conn, `SELECT sum(quantity)::text AS qty FROM bill_lines WHERE org_id = ? AND charge_type = 'energy' AND quantity IS NOT NULL AND bill_id IN (${ph})`, [orgId, ...ids])
  const [f] = await q(conn, `SELECT facility_name, region_code FROM facilities WHERE org_id = ? AND facility_id = ?`, [orgId, facility])
  const scope = ['electricity', 'steam', 'heat'].includes(kind) ? 2 : ['naturalGas', 'propane', 'fuelOil2', 'lpg'].includes(kind) ? 1 : null
  const byYear: Array<{ year: number; kg: string; counted: boolean }> = []
  if (scope) for (const y of years) {
    const inv = await facilityInventory(conn as any, orgId, { from: `${y}-01-01`, to: `${y}-12-31`, facility_id: facility })
    const kg = scope === 2 ? String((inv.scope_2_location_based as any).kg_co2e) : String(inv.scope_1.kg_co2e)
    byYear.push({ year: y, kg, counted: Number(kg) > 0 })
  }
  const effect = { bills: ids.length, quantity: l?.qty ?? null, unit, service: kind, from: b?.ss ?? b?.d0 ?? null, to: b?.se ?? b?.d1 ?? null, site: String(f?.facility_name ?? 'the site'), region: f?.region_code ?? null, scope, byYear }
  return { ...effect, said: effectWords(effect) }
}

/** A unit as a meter keeps it ("kWh", "MMBtu", "therm", "gal"), from the words a log writes it in. */
function meterUnit(u: string | null | undefined): string | null {
  const w = String(u ?? '').trim()
  if (!w) return null
  const k = w.toLowerCase().replace(/[^a-z0-9]+/g, '')
  return ({ kwh: 'kWh', mwh: 'MWh', mmbtu: 'MMBtu', therm: 'therm', therms: 'therm', ccf: 'ccf', mcf: 'Mcf', dth: 'Dth', gal: 'gal', gallon: 'gal', gallons: 'gal', kbtu: 'kBtu' } as Record<string, string>)[k] ?? w.slice(0, 20)
}

/**
 * SITE-1: a log whose rows each name what they are for (a year's statement: electricity used, demand, fees, natural
 * gas, LPG; a diesel delivery read as fuel oil No. 2). One bill per service and period, on that service's meter at the
 * site, its rows as the bill's lines (charge, quantity, cost), each traced to its row. A row the books refuse is listed;
 * the others post. Each year the bills reach then runs its emissions, and what changed is said per service.
 */
async function postStatement(conn: Conn, orgId: number, userId: number, file: any, known: { draftId: number; documentId: number | null }, body: any) {
  const facility = await postSite(conn, orgId, body)
  const ledger = await keepsLedger(conn as any, orgId)
  const amountOf = (x: unknown) => (x == null || x === '' ? null : String(x))
  const header = (role: string) => Object.entries((file.result as any).roles ?? {}).find(([, p]: any) => (p?.value ?? p) === role)?.[0]
  type Group = { kind: string; said: string; x: Record<string, any>; lines: any[]; refs: string[]; unit: string | null }
  const groups = new Map<string, Group>()
  const refused: string[] = []
  for (const l of file.result.read.lines as Array<{ ref: string; fields: Record<string, any> }>) {
    const x = l.fields
    if (!x.service_kind) { refused.push(`${l.ref}: what the row is for was not read`); continue }
    if (!x.bill_date) { refused.push(`${l.ref}: no bill date was read`); continue }
    const amount = amountOf(x.amount)
    if (amount == null) { refused.push(`${l.ref}: no cost was read`); continue }
    const key = [x.service_kind, x.bill_date, x.period_start ?? '', x.period_end ?? '', x.vendor ?? '', x.bill_number ?? ''].join('|')
    const g = groups.get(key) ?? { kind: String(x.service_kind), said: String(x.service_said ?? x.service_kind), x, lines: [], refs: [], unit: null }
    const q1 = x.quantity != null ? Number(x.quantity) : null
    const unit = meterUnit(x.unit)
    // The row's own words, without brackets (Site reads a line's description up to its first bracket as its column).
    const words = String(x.service_said ?? x.service_kind).replace(/\s*\(([^)]*)\)/g, ', $1').slice(0, 300)
    const col = header('service')
    const description = `${words}${col ? `, column "${col}"` : ''} (${l.ref})`.slice(0, 500)
    if (x.charge === 'demand') g.lines.push({ charge_type: 'demand', amount, quantity: q1, unit: q1 != null ? (/kw.?month/i.test(String(x.unit ?? '')) ? 'kW-month' : unit ?? 'kW') : null, description })
    else if (x.charge === 'fee') g.lines.push({ charge_type: 'fee', amount, description })
    else {
      g.lines.push({ charge_type: 'energy', amount, quantity: q1, unit: q1 != null ? unit : null, description })
      if (q1 != null && unit && !g.unit) g.unit = unit
      if (x.charge === 'energy' && x.service_kind === 'electricity' && !g.said.startsWith('electricity')) g.said = 'electricity'
    }
    g.refs.push(l.ref)
    groups.set(key, g)
  }
  // A service whose rows carry no quantity (its fees alone) takes the unit its energy reads in elsewhere in the file.
  const unitOf = new Map<string, string>()
  for (const g of groups.values()) if (g.unit && !unitOf.has(g.kind)) unitOf.set(g.kind, g.unit)
  const vendors = new Map<string, number>()
  const vendorId = async (name: string) => {
    if (!vendors.has(name)) {
      const [v] = await q(conn, `SELECT vendor_id FROM vendors WHERE org_id = ? AND vendor_name = ?`, [orgId, name])
      vendors.set(name, v ? Number(v.vendor_id) : Number((await addParty(conn as any, orgId, 'vendor', { name })).id))
    }
    return vendors.get(name)!
  }
  const posted: number[] = []
  const byKind = new Map<string, { unit: string; ids: number[] }>()
  for (const g of groups.values()) {
    const unit = g.unit ?? unitOf.get(g.kind) ?? null
    if (!unit) { refused.push(`${g.refs.join(', ')}: no quantity with a unit for ${g.said}, so no meter to put it on`); continue }
    // Fault 3 (doc 14, R0): as a log of bills, a statement whose rows name no utility takes the person's "the record
    // does not say" (the ITAC energy table is one: it names the service, never the utility).
    const vendor = String(g.x.vendor ?? body?.vendor ?? (body?.vendorUnnamed === true ? UNNAMED_UTILITY : '')).trim().slice(0, 200)
    if (!vendor) throw new WorkspaceError(`${file.name} names no utility or supplier: say who the bills are from (a name), or that the record does not say`)
    const [m] = await q(conn, `SELECT meter_id FROM meters WHERE org_id = ? AND facility_id = ? AND service_kind = ? AND unit = ?`, [orgId, facility, g.kind, unit])
    const meterId = m ? Number(m.meter_id) : await ins(conn, `INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [orgId, facility, g.kind.slice(0, 40), unit.slice(0, 20)])
    const vid = await vendorId(vendor)
    const when = g.x.year ? String(g.x.year) : String(g.x.bill_date)
    const memo = g.x.year
      ? `${file.name}, ${g.refs.join(', ')}: ${g.x.year}'s total as the file states it; it gives the year and no dates, so it is counted 1 January to 31 December ${g.x.year}`
      : `${file.name}, ${g.refs.join(', ')}`
    await conn.query('SAVEPOINT bill_row')
    try {
      if (ledger) await openFiscalYear(conn as any, orgId, await fiscalYearOf(conn as any, orgId, new Date(`${g.x.bill_date}T12:00:00Z`)))
      const id = await enterUtilityBill(conn as any, orgId, userId, {
        vendor_id: vid, meter_id: meterId, bill_number: String(g.x.bill_number ?? `${g.said} ${when}`).slice(0, 60), bill_date: g.x.bill_date,
        ...(g.x.period_start && g.x.period_end ? { service_start: g.x.period_start, service_end: g.x.period_end } : {}),
        document_id: known.documentId, memo: memo.slice(0, 500), lines: g.lines,
      }, { ledger })
      await conn.query('RELEASE SAVEPOINT bill_row')
      posted.push(id)
      const k = byKind.get(g.kind) ?? { unit, ids: [] }
      k.ids.push(id); byKind.set(g.kind, k)
    } catch (e) {
      await conn.query('ROLLBACK TO SAVEPOINT bill_row')
      refused.push(`${g.refs.join(', ')}: ${(e as Error).message}`)
    }
  }
  if (!posted.length) throw new WorkspaceError(`no bill in ${file.name} could be posted: ${refused.slice(0, 3).join('; ')}`)
  await conn.query(`UPDATE document_drafts SET posted_id = ? WHERE org_id = ? AND draft_id = ?`, [posted[0], orgId, known.draftId])
  const years = await billYears(conn as any, orgId, posted)
  for (const y of years) await runEmissions(conn as any, orgId, userId, { period_from: `${y}-01-01`, period_to: `${y}-12-31` })
  const effects = [] as Array<Awaited<ReturnType<typeof postEffect>>>
  for (const [kind, k] of byKind) effects.push(await postEffect(conn, orgId, facility, kind, k.unit, k.ids, await billYears(conn as any, orgId, k.ids)))
  return { postedId: posted[0], becomes: 'utility_bill', posted: posted.length, refused, effect: { ...effects[0], said: effects.map((e) => e.said).join(' ') }, effects }
}

const MONTH_WORDS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dateWords = (iso: string | null) => (iso ? `${Number(iso.slice(8, 10))} ${MONTH_WORDS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : null)
const SERVICE_IN_WORDS: Record<string, string> = { electricity: 'electricity', naturalGas: 'natural gas', propane: 'propane', fuelOil2: 'fuel oil', lpg: 'LPG', water: 'water', sewerage: 'sewerage', refuse: 'refuse', steam: 'steam', heat: 'heat', air: 'compressed air', other: 'other' }
/** "12 bills, 1,669,416 kWh of electricity, 23 Jan 2024 to 23 Jan 2025, at Holmes Towers. Scope 2 for 2024 is now 700.0 t CO2e; for 2025, 39.2 t." */
export function effectWords(e: { bills: number; quantity: string | null; unit: string; service: string; from: string | null; to: string | null; site: string; region: string | null; scope: number | null; byYear: Array<{ year: number; kg: string; counted: boolean }> }): string {
  const qty = e.quantity != null ? `${Number(e.quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })} ${e.unit} of ${SERVICE_IN_WORDS[e.service] ?? e.service}` : `${SERVICE_IN_WORDS[e.service] ?? e.service}, no quantity read`
  const when = e.from && e.to ? `, ${dateWords(e.from)} to ${dateWords(e.to)}` : ''
  const head = `${e.bills} bill${e.bills === 1 ? '' : 's'}, ${qty}${when}, at ${e.site}.`
  if (!e.scope) return `${head} No carbon: ${SERVICE_IN_WORDS[e.service] ?? e.service} is not counted in scope 1 or 2.`
  if (e.scope === 2 && !e.region) return `${head} Scope 2 is not counted yet: the site has no grid region (set it on Site, Carbon).`
  const t = (kg: string) => `${(Number(kg) / 1000).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t`
  const years = e.byYear.map((y, i) => (i === 0 ? `for ${y.year} is now ${t(y.kg)} CO2e` : `for ${y.year}, ${t(y.kg)}`))
  return `${head} Scope ${e.scope}${e.scope === 2 ? ' (location-based)' : ''} ${years.join('; ')}.`
}

export function sqlStore(conn: Conn, orgId: number, userId: number): WorkspaceStore {
  return {
    // The bytes are kept as V2 keeps any original (keepOriginal: recognised, hashed, one document per content).
    async putBytes(org: number, _sha256: string, name: string, bytes: Buffer) {
      const kept = await keepOriginal(conn as any, org, userId, { name, bytes })
      if (kept.duplicate) throw new WorkspaceError(`${name}: this exact file is in the company's records already, and nothing is counted twice`)
      return `d${kept.document.document_id}`
    },
    async getBytes(org: number, sha256: string) {
      const [r] = await q(conn, `SELECT f.bytes FROM document_files f JOIN documents d ON d.document_id = f.document_id AND d.org_id = f.org_id WHERE d.org_id = ? AND d.content_hash = ?`, [org, sha256])
      return r ? Buffer.from(r.bytes) : null
    },
    // R6.7: the quick check before a file is read (keepOriginal checks again, locked, when it is kept).
    checkRoom: (org: number, name: string, size: number) => checkRoom(conn as any, org, name, size),
    room: (org: number) => companyRoom(conn as any, org),
  }
}

/**
 * One /w request inside the caller's org-scoped transaction: load, handle, write what changed. A refused request
 * (status 400 and up) throws WorkspaceRollback so its transaction keeps nothing; a stale write throws WorkspaceConflict.
 */
export async function serveWorkspace(conn: Conn, orgId: number, userId: number, req: ApiRequest): Promise<ApiResponse> {
  const history = req.path[0] === 'products' && req.path[1] ? req.path[1] : undefined
  const { ws, meta } = await loadWorkspace(conn, orgId, { history, lines: linesFor(req) })
  // Stage 5: the plan and the forecast read the books through one loader (lib/forecast/base.ts): the bills as activity by
  // calendar month, and the factor the emission run picks for each saved resource, today and in the reporting year.
  if (['plan', 'forecast', 'reports', 'home'].includes(req.path[0])) {
    ws.forecast.base = await forecastBase(conn, orgId, { asOf: String(req.query?.asOf || today()), siteYear: ws.site.year ?? null })
  }
  // R3: the forecast from production reads the products' drivers, the units made and planned, and the year's bills check.
  if (['forecast', 'reports', 'home'].includes(req.path[0])) {
    ws.forecast.production = await loadProduction(conn, orgId, ws, (x) => meta.products.get(x.id)?.itemId, String(req.query?.asOf || today()), (x, id) => meta.products.get(x.id)?.items.get(id)?.itemId)
  }
  // R10: what suppliers said of their own primary data, for a report's share (lib/suppliers).
  if (req.path[0] === 'reports') ws.supplierShares = await (await import('@/lib/suppliers/shares')).supplierShares(conn, orgId)
  // R11a: what the data quality ratings read, for a product's own page and the reports.
  if (history || req.path[0] === 'reports') ws.quality = await (await import('@/lib/workspace/quality-sql')).loadQuality(conn, orgId, ws, (id) => meta.products.get(id)?.itemId)
  // T1: the forecasts kept before the bills, the answers given, and what the change in units made takes.
  if (['forecast', 'home'].includes(req.path[0])) ws.forecast.kept = { ...(await loadKept(conn, orgId)), units: await unitMoves(conn, orgId, ws.forecast.production) }
  const before = cloneWorkspace(ws)
  const books: BooksHooks = {
    async capacity() {
      // The map's own figures (lib/plant/map.ts), loaded late: the map module reads the workspace this file loads.
      const { plantModel } = await import('@/lib/plant/map')
      const plant = await plantModel(conn, orgId, ws, meta)
      return plant.places.filter((p) => p.capacity).map((p) => ({ place: p.name, year: plant.year, ...p.capacity! }))
    },
    async ledgerFlows() {
      // The Site ledger's figures for the year (lib/workspace/ledger-flows.ts), loaded late as the map is.
      const { ledgerFlows } = await import('@/lib/workspace/ledger-flows')
      return ledgerFlows(conn, orgId, ws, meta)
    },
    async facility(body) {
      const patch: Record<string, unknown> = {}
      for (const k of ['facility_name', 'naics_code', 'region_code'] as const) if (body?.[k] != null) patch[k] = body[k]
      const parsed = FacilityPatch.safeParse(patch)
      if (!parsed.success || !Object.keys(patch).length) throw new WorkspaceError(parsed.success ? 'say what to change: region_code, naics_code or facility_name' : parsed.error.issues[0].message)
      if (parsed.data.region_code) {
        const regions = (await q(conn, `SELECT DISTINCT region_code FROM ghg_factors WHERE org_id = ? AND activity = 'electricity' AND region_code IS NOT NULL ORDER BY 1`, [orgId])).map((r) => String(r.region_code))
        if (!regions.includes(parsed.data.region_code)) throw new WorkspaceError(`${parsed.data.region_code} is not a grid region the factor library has (it has ${regions.slice(0, 30).join(', ')}${regions.length > 30 ? ', ...' : ''})`)
      }
      const facilityId = body?.facility_id ? Number(body.facility_id) : await firstFacility(conn, orgId)
      const set = Object.entries(parsed.data).filter(([, v]) => v !== undefined)
      const moved = await run(conn, `UPDATE facilities SET ${set.map(([k]) => `${k} = ?`).join(', ')} WHERE facility_id = ? AND org_id = ?`, [...set.map(([, v]) => v), facilityId, orgId])
      if (!moved) throw new WorkspaceError(`no facility ${facilityId} in this company`)
      // The lines that waited for a factor are counted now (V2's run is incremental). FB-1: a new grid region counts or
      // re-posts every year this site has energy bills in, each line at the region's factor (the run takes back the old).
      const also = ws.site.year != null ? [ws.site.year] : []
      if (parsed.data.region_code) await runFacilityYears(conn as any, orgId, userId, facilityId, also)
      else for (const y of also) await runEmissions(conn as any, orgId, userId, { period_from: `${y}-01-01`, period_to: `${y}-12-31` })
      const [f] = await q(conn, `SELECT facility_name, region_code FROM facilities WHERE facility_id = ? AND org_id = ?`, [facilityId, orgId])
      if (ws.facility?.id === facilityId) ws.facility = { id: facilityId, name: String(f.facility_name), region: f.region_code ?? null }
      return { facilityId, name: String(f.facility_name), region: f?.region_code ?? null }
    },
    // R1: the catalogue and the record of material suggestions (lib/factors/catalogue.ts).
    catalogue: (words) => searchCatalogue(conn, words),
    dataset: (id) => catalogueDataset(conn, id),
    methodValues: (method, ids) => methodValues(conn, method, ids),
    suggestionStates: () => suggestionStates(conn, orgId),
    holdSuggestions: (list) => holdSuggestions(conn, orgId, list),
    decideSuggestions: (list) => decideSuggestions(conn, orgId, userId, list),
    async names() {
      return waitingNames(conn as any, orgId)
    },
    // V2 sprint, R9: scenarios, parameters, after use and co-products (lib/workspace/modelling-sql.ts), loaded late as the map is.
    async modelling(productId, action, body, asOf) {
      const { serveModelling } = await import('@/lib/workspace/modelling-sql')
      return serveModelling(conn, orgId, userId, ws, (id) => meta.products.get(id)?.itemId, { productId, action, body, asOf })
    },
    // V2 sprint, R11a: a data quality score a person gives (lib/workspace/quality-sql.ts), loaded late as the map is.
    async rate(productId, body, asOf) {
      const { rateInput } = await import('@/lib/workspace/quality-sql')
      return rateInput(conn, orgId, userId, ws, (id) => meta.products.get(id)?.itemId, productId, body, asOf)
    },
    // V2 sprint, T8: an item's weight from its 3D file (lib/workspace/shapes-sql.ts), loaded late as the map is.
    shapes: (() => {
      const load = () => import('@/lib/workspace/shapes-sql')
      const itemRow = (id: string) => (meta.library.get(id) ?? meta.shared.get(id) ?? ws.products.map((p) => meta.products.get(p.id)?.items.get(id)).find(Boolean))?.itemId
      return {
        async read(fileId: string) { return (await load()).readShapeFile(conn, orgId, ws, fileId) },
        async save(body: any) { return (await load()).saveShapeWeight(conn, orgId, userId, ws, { itemRow, documentId: (id) => meta.files.get(id)?.documentId }, body) },
        async saveMany(body: any) { return (await load()).saveShapeWeights(conn, orgId, userId, ws, { itemRow, documentId: () => undefined }, body) },
        async end(itemId: string) { const row = itemRow(itemId); if (row != null) await (await load()).endShapes(conn, orgId, userId, row) },
      }
    })(),
    // T4, C3: one site's own year, and the carbon targets with where the accepted cuts take each.
    async siteOf(id) {
      const site = ws.sites?.find((x) => x.id === id)
      if (!site) return null
      const own = await siteFromBooks(conn, orgId, null, ws.period?.chosen ?? null, id)
      return { site, books: own }
    },
    targets: () => targetStates(conn as any, orgId, ws.sites ?? [], planOptions(ws).filter((o) => o.status === 'approved' || o.status === 'in_progress')
      .map((o) => ({ id: o.id, name: o.name, kg: o.avoidsKgPerYear, from: o.inService, facilityId: Number((ws.plan.initiatives as any[] | undefined)?.find((i) => Number(i.initiative_id) === initiativeOf(ws, o.id))?.facility_id ?? 0) || null }))),
    saveTarget: (body) => saveTarget(conn as any, orgId, userId, body),
    async trace(year) {
      return yearTrace(conn as any, orgId, year)
    },
    async confirmName(id, body) {
      const out = await confirmName(conn as any, orgId, userId, id, { item: body?.item ? String(body.item) : undefined, newItem: body?.newItem ? { name: String(body.newItem.name ?? ''), category: body.newItem.category ? String(body.newItem.category) : undefined } : undefined })
      // The lines that now name an item count at its factor (or stay with their spend): their years run again.
      for (const y of await billYears(conn as any, orgId, out.bills)) await runEmissions(conn as any, orgId, userId, { period_from: `${y}-01-01`, period_to: `${y}-12-31` })
      return { itemId: out.itemId, bills: out.bills.length }
    },
    // Stage 5: a cut typed in plain units, and a cut's in-service date (lib/forecast/cuts.ts).
    async cut(body) {
      const id = await addTypedCut(conn, orgId, userId, ws, body)
      ws.plan.initiatives = await listInitiatives(conn as any, orgId, today())
      return id
    },
    async inService(initiativeId, date) {
      await setInService(conn, orgId, initiativeId, date)
      ws.plan.initiatives = await listInitiatives(conn as any, orgId, today())
    },
    async billAnswer(body) {
      await answerBill(conn, orgId, userId, ws.forecast.base!, ws.forecast.kept!, body)
      ws.forecast.kept = { ...ws.forecast.kept!, ...(await loadKept(conn, orgId)) }
    },
    async plans(body) {
      return savePlans(conn, orgId, userId, ws, body)
    },
    async post(fileId, body) {
      const known = meta.files.get(fileId)
      // A waste manifest (EPA e-Manifest) is V2's manifest once it has shipped: tracking number and shipped date from the
      // file, or from the person when the file is a scheduled one (EPA assigns the number; the date is when it left).
      const file = ws.files.find((x) => x.id === fileId)
      if (known && !known.ledger && String(file?.result.kind.value) === 'waste_manifest') {
        const [d] = await q(conn, `SELECT posted_id FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, known.draftId])
        if (d?.posted_id != null) throw new WorkspaceError(`${file!.name} is in the books already`)
        const [kept] = await q(conn, `SELECT bytes FROM document_files WHERE org_id = ? AND document_id = ?`, [orgId, known.documentId])
        let doc: any
        try { doc = JSON.parse(Buffer.from(kept.bytes).toString('utf8')) } catch { throw new WorkspaceError(`${file!.name} is not an e-Manifest the books can read`) }
        const tracking = String(doc.manifestTrackingNumber ?? body?.tracking_number ?? '').trim()
        const shipped = String(doc.shippedDate ?? body?.shipped_on ?? '').slice(0, 10)
        if (!/^\d{9}[A-Z]{3}$/.test(tracking)) throw new WorkspaceError(`${file!.name} has no manifest tracking number yet (EPA assigns it): give the one on the shipped manifest`)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(shipped)) throw new WorkspaceError(`${file!.name} is scheduled, not shipped: give the date it shipped`)
        const lines = (doc.wastes ?? []).map((w: any) => {
          const unit = String(w?.quantity?.unitOfMeasurement?.code ?? ''), type = String(w?.quantity?.containerType?.code ?? '')
          const codes = (w?.hazardousWaste?.federalWasteCodes ?? []).map((c: any) => String(c.code)).filter(Boolean).slice(0, 6)
          if (!(MANIFEST_UNITS as readonly string[]).includes(unit)) throw new WorkspaceError(`${file!.name} line ${w.lineNumber}: unit ${unit || 'none'} is not one of the manifest's (Table II)`)
          if (!codes.length) throw new WorkspaceError(`${file!.name} line ${w.lineNumber} has no federal waste code; the books keep hazardous waste manifests`)
          return {
            description: String(w?.dotInformation?.printedDotInformation ?? w?.wasteDescription ?? `waste line ${w.lineNumber}`).slice(0, 500),
            containers: Number.isInteger(w?.quantity?.containerNumber) && w.quantity.containerNumber > 0 ? w.quantity.containerNumber : null,
            container_type: (CONTAINER_TYPES as readonly string[]).includes(type) ? (type as any) : null,
            quantity: Math.max(1, Math.round(Number(w?.quantity?.quantity))), unit: unit as any, waste_codes: codes,
          }
        })
        if (!lines.length) throw new WorkspaceError(`${file!.name} lists no wastes`)
        const { manifest_id: id } = await addManifest(conn as any, orgId, userId, {
          facility_id: await postSite(conn, orgId, body), tracking_number: tracking, generator_epa_id: doc?.generator?.epaSiteId ? String(doc.generator.epaSiteId).slice(0, 12) : null,
          shipped_on: shipped, transporter: doc?.transporters?.[0]?.name ? String(doc.transporters[0].name).slice(0, 200) : null, document_id: known.documentId, lines: lines.slice(0, 4),
        })
        await conn.query(`UPDATE document_drafts SET posted_id = ? WHERE org_id = ? AND draft_id = ?`, [id, orgId, known.draftId])
        return { postedId: id, becomes: 'manifest' }
      }
      // Stage 5: an assessment's recommendations file puts its cuts in the plan (lib/forecast/cuts.ts), once.
      if (known && !known.ledger && String(file?.result.kind.value) === 'recommendations') {
        const [done] = await q(conn, `SELECT posted_id FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, known.draftId])
        if (done?.posted_id != null) throw new WorkspaceError(`${file!.name}'s cuts are in the plan already`)
        if (file!.result.status === 'held') throw new WorkspaceError(`${file!.name} is waiting for its columns to be confirmed`)
        await ensureLines(conn, orgId, known.draftId, file!)
        const out = await postRecommendations(conn, orgId, userId, file!, known.documentId)
        await conn.query(`UPDATE document_drafts SET posted_id = ? WHERE org_id = ? AND draft_id = ?`, [out.postedId, orgId, known.draftId])
        return out
      }
      // T4, C1: a refrigerant, freight or travel log: its rows are kept with their file and row, once.
      if (known && !known.ledger && String(file?.result.kind.value) === 'activity_log') {
        const [done] = await q(conn, `SELECT posted_id FROM document_drafts WHERE org_id = ? AND draft_id = ? FOR UPDATE`, [orgId, known.draftId])
        if (done?.posted_id != null) throw new WorkspaceError(`${file!.name}'s rows are in the numbers already`)
        if (file!.result.status === 'held') throw new WorkspaceError(`${file!.name} is waiting for its columns to be confirmed`)
        await ensureLines(conn, orgId, known.draftId, file!)
        const out = await postActivityLog(conn as any, orgId, userId, { file: file!, documentId: known.documentId, body, sites: ws.sites ?? [] })
        await conn.query(`UPDATE document_drafts SET posted_id = ? WHERE org_id = ? AND draft_id = ?`, [out.postedId, orgId, known.draftId])
        return out
      }
      // A log of bills (Excel fix 2): one V2 utility bill a row, to the meter the person names, through V2's own
      // enterUtilityBill. Each row posts in its own savepoint, so a row V2's checks refuse is listed and the others still
      // post; each bill's fiscal year is opened as V2 opens any (a closed year stays closed); then each year's emissions run.
      if (known && !known.ledger && file?.result.read.values.bill_log) {
        const [done] = await q(conn, `SELECT posted_id FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, known.draftId])
        if (done?.posted_id != null) throw new WorkspaceError(`${file.name} is in the books already`)
        if (file.result.status === 'held') throw new WorkspaceError(`${file.name} is waiting for its columns to be confirmed`)
        await ensureLines(conn, orgId, known.draftId, file)
        if (file.result.read.lines.some((l) => (l.fields as any).service_kind)) return await postStatement(conn, orgId, userId, file, known, body)
        const kind = String(body?.meter?.service_kind ?? '').trim()
        const stated = String(file.result.read.values.unit ?? '')
        const unit = String(body?.meter?.unit ?? (stated && stated !== 'per row' ? stated : '')).trim()
        if (!(SERVICE_KINDS as readonly string[]).includes(kind) || !unit) throw new WorkspaceError(`say which meter the bills are for: its service (${SERVICE_KINDS.join(', ')}) and the unit they read in (kWh, therm, MMBtu)`)
        const facility = await postSite(conn, orgId, body)
        const [m] = await q(conn, `SELECT meter_id FROM meters WHERE org_id = ? AND facility_id = ? AND service_kind = ? AND unit = ?`, [orgId, facility, kind, unit])
        const meterId = m ? Number(m.meter_id) : await ins(conn, `INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [orgId, facility, kind.slice(0, 40), unit.slice(0, 20)])
        const vendors = new Map<string, number>()
        const vendorId = async (name: string) => {
          if (!vendors.has(name)) {
            const [v] = await q(conn, `SELECT vendor_id FROM vendors WHERE org_id = ? AND vendor_name = ?`, [orgId, name])
            vendors.set(name, v ? Number(v.vendor_id) : Number((await addParty(conn as any, orgId, 'vendor', { name })).id))
          }
          return vendors.get(name)!
        }
        const money = (x: unknown) => (x == null || Number(x) === 0 ? null : String(x))
        // Each line names the log's own column it came from (SITE-4), so Site traces a charge to its column.
        const header = (role: string) => Object.entries((file.result as any).roles ?? {}).find(([, p]: any) => (p?.value ?? p) === role)?.[0]
        const from = (role: string, words: string, ref: string) => (header(role) ? `${words}, column "${header(role)}" (${ref})` : `${words} (${ref})`).slice(0, 500)
        // ACT-1: kept elsewhere, each bill is activity with no journal entry (no fiscal year to open); kept here, the ledger.
        const ledger = await keepsLedger(conn as any, orgId)
        const posted: number[] = [], refused: string[] = []
        for (const l of file.result.read.lines) {
          const x = l.fields as Record<string, any>
          // Fault 3 (doc 14, R0): a log may name no utility, and a person may say the record does not either; the bills
          // then go to one party named for that, as the ITAC path does ("ITAC does not name it"), never a guessed name.
          const vendor = String(x.vendor ?? body?.vendor ?? (body?.vendorUnnamed === true ? UNNAMED_UTILITY : '')).trim().slice(0, 200)
          if (!vendor) throw new WorkspaceError(`${file.name} names no utility: say who the bills are from (a vendor name), or that the log does not say`)
          if (!x.bill_date) { refused.push(`${l.ref}: no bill date was read`); continue }
          const lines: any[] = []
          const q1 = x.quantity != null ? Number(x.quantity) : null
          if (money(x.energy_amount)) lines.push({ charge_type: 'energy', amount: money(x.energy_amount), quantity: q1, unit: q1 != null ? unit : null, description: from('energy_amount', 'energy', l.ref) })
          if (money(x.demand_amount)) lines.push({ charge_type: 'demand', amount: money(x.demand_amount), quantity: x.demand_kw ?? null, unit: x.demand_kw != null ? 'kW' : null, description: from('demand_amount', 'demand', l.ref) })
          if (money(x.other_amount)) lines.push({ charge_type: 'other', amount: money(x.other_amount), description: from('other_amount', 'other charges', l.ref) })
          // A log that states only a total: one energy line carries it, with the quantity.
          if (!lines.length && money(x.amount)) lines.push({ charge_type: 'energy', amount: money(x.amount), quantity: q1, unit: q1 != null ? unit : null, description: `bill total (${l.ref})`.slice(0, 500) })
          if (!lines.length) { refused.push(`${l.ref}: no charges were read`); continue }
          const vid = await vendorId(vendor)
          await conn.query('SAVEPOINT bill_row')
          try {
            if (ledger) await openFiscalYear(conn as any, orgId, await fiscalYearOf(conn as any, orgId, new Date(`${x.bill_date}T12:00:00Z`)))
            const id = await enterUtilityBill(conn as any, orgId, userId, {
              vendor_id: vid, meter_id: meterId, bill_number: String(x.bill_number ?? `${file.name} ${l.ref}`.slice(-60)).slice(0, 60), bill_date: x.bill_date,
              ...(x.period_start && x.period_end ? { service_start: x.period_start, service_end: x.period_end } : {}),
              ...(x.estimated ? { estimated_read: x.estimated === 'yes' } : {}),
              document_id: known.documentId, memo: `${file.name}, ${l.ref}`.slice(0, 500), lines,
            }, { ledger })
            await conn.query('RELEASE SAVEPOINT bill_row')
            posted.push(id)
          } catch (e) {
            await conn.query('ROLLBACK TO SAVEPOINT bill_row')
            refused.push(`${l.ref}: ${(e as Error).message}`)
          }
        }
        if (!posted.length) throw new WorkspaceError(`no bill in ${file.name} could be posted: ${refused.slice(0, 3).join('; ')}`)
        await conn.query(`UPDATE document_drafts SET posted_id = ? WHERE org_id = ? AND draft_id = ?`, [posted[0], orgId, known.draftId])
        // PER-2: each year the bills' service periods reach is run (a bill from 23 Dec to 23 Jan counts in both).
        const years = await billYears(conn as any, orgId, posted)
        for (const y of years) await runEmissions(conn as any, orgId, userId, { period_from: `${y}-01-01`, period_to: `${y}-12-31` })
        return { postedId: posted[0], becomes: 'utility_bill', posted: posted.length, refused, effect: await postEffect(conn, orgId, facility, kind, unit, posted, years) }
      }
      if (!known?.ledger) throw new WorkspaceError(`${fileId} is not a bill the books hold for approval`)
      const [d] = await q(conn, `SELECT becomes, status, vendor_id, meter_id, header_from FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, known.draftId])
      if (d.status !== 'held') throw new WorkspaceError(`${fileId} is ${d.status} already`)
      if (d.vendor_id == null) {
        const header = typeof d.header_from === 'string' ? JSON.parse(d.header_from) : d.header_from ?? {}
        const name = String(body?.vendor ?? header?.supplier?.text ?? '').trim().slice(0, 200)
        if (!name) throw new WorkspaceError('say who the bill is from (a vendor name)')
        const [v] = await q(conn, `SELECT vendor_id FROM vendors WHERE org_id = ? AND vendor_name = ?`, [orgId, name])
        const vendorId = v ? Number(v.vendor_id) : Number((await addParty(conn as any, orgId, 'vendor', { name })).id)
        await conn.query(`UPDATE document_drafts SET vendor_id = ? WHERE org_id = ? AND draft_id = ?`, [vendorId, orgId, known.draftId])
      }
      if (d.becomes === 'utility_bill' && d.meter_id == null) {
        const kind = String(body?.meter?.service_kind ?? '').trim(), unit = String(body?.meter?.unit ?? '').trim()
        if (!kind || !unit) throw new WorkspaceError('say which meter the bill is for: its service (electricity, naturalGas, water) and unit (kWh, MMBtu, m3)')
        const facility = await postSite(conn, orgId, body)
        const [m] = await q(conn, `SELECT meter_id FROM meters WHERE org_id = ? AND facility_id = ? AND service_kind = ? AND unit = ?`, [orgId, facility, kind, unit])
        const meterId = m ? Number(m.meter_id) : await ins(conn, `INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [orgId, facility, kind.slice(0, 40), unit.slice(0, 20)])
        await conn.query(`UPDATE document_drafts SET meter_id = ? WHERE org_id = ? AND draft_id = ?`, [meterId, orgId, known.draftId])
      }
      // Lines with no account take the one the person names (by its number in the chart, 5000 for materials, say).
      if (d.becomes !== 'utility_bill' && body?.account) {
        const [a] = await q(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = ?`, [orgId, String(body.account)])
        if (!a) throw new WorkspaceError(`no account ${body.account} in the chart`)
        await conn.query(`UPDATE document_draft_lines SET account_id = ? WHERE org_id = ? AND draft_id = ? AND account_id IS NULL`, [Number(a.account_id), orgId, known.draftId])
      }
      // A bill from a past year posts into that year: its periods are opened as V2 opens any (a closed year stays closed).
      const ledger = await keepsLedger(conn as any, orgId)
      const [dated] = await q(conn, `SELECT bill_date::text AS d FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, known.draftId])
      if (dated?.d && ledger) await openFiscalYear(conn as any, orgId, await fiscalYearOf(conn as any, orgId, new Date(`${dated.d}T12:00:00Z`)))
      // S7, S8: approving names each line's supplier code too (Grainger's ITEM#), as the Review queue's approval does.
      const out = await approveDraft(conn as any, orgId, userId, known.draftId, { ledger })
      // A confirmed bill's emissions are run for each year its service period reaches (V2's run is incremental).
      for (const y of await billYears(conn as any, orgId, [Number(out.posted_id)])) await runEmissions(conn as any, orgId, userId, { period_from: `${y}-01-01`, period_to: `${y}-12-31` })
      // S8: its purchase lines that no rule matched to an item wait for the person (Records says how many).
      const [w] = await q(conn, `SELECT count(*)::int AS n FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
                                  WHERE bl.org_id = ? AND bl.bill_id = ? AND b.meter_id IS NULL AND bl.item_id IS NULL AND bl.description IS NOT NULL`, [orgId, Number(out.posted_id)])
      return { postedId: Number(out.posted_id), waiting: Number(w?.n ?? 0) }
    },
  }
  const out = await handle({ ws, store: sqlStore(conn, orgId, userId), orgId, books }, req)
  if (out.status >= 400) throw new WorkspaceRollback(out)
  if (out.changed) await persistWorkspace(conn, orgId, userId, before, ws, meta)
  // T1: once bills are put in the books, the forecast they make is kept, so the next bill has one made before it.
  if (req.method === 'POST' && req.path[0] === 'files' && req.path[2] === 'post') await keepRun(conn, orgId, userId, await forecastBase(conn, orgId, { asOf: today(), siteYear: ws.site.year ?? null }))
  // LNK-1: after anything that may change a year's bills, production or products, its shares run again (a run is
  // written only for a place whose shares changed; a company with no production in its records runs nothing).
  if (req.method !== 'GET') await runShares(conn as any, orgId, userId, carryOf(ws.products, (p) => meta.products.get(p.id)?.itemId, today(), (p, id) => meta.products.get(p.id)?.items.get(id)?.itemId))
  return out
}
