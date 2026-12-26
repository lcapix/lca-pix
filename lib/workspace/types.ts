/**
 * A company's workspace for the first demo (finish plan, 2026-11-17): its files and what intake made of them, its
 * Library, its products (versions, the open draft, canvas positions), its site record, its plan choices and forecast
 * assumptions. Kept as one document per company; the file bytes are kept beside it. Every number shown is computed
 * from these by the engine (lib/model) and the readers (lib/intake), never stored as a result.
 *
 * Since plan 08's P1 (2026-11-18) this is a request's view of the company, loaded from V2's tables and written back to
 * them (lib/workspace/sql.ts); nothing is kept as a document. The logic works on it unchanged.
 */
import type { QualityRecords } from './quality'
import type { SharesRun } from './shares'
import type { IntakeResult } from '@/lib/intake'
import type { Change, Item, Model, Place } from '@/lib/model/types'
import type { ItacRecord } from './itac'
import type { Peers } from './site'
import type { SiteCharge, SiteDemand, SiteEmissions, SiteFacility, SiteRecords } from './site-books'
import type { SiteBill } from '@/lib/checks/verdict'
import type { ForecastBase } from '@/lib/forecast/base'
import type { ForecastProduction } from '@/lib/forecast/production'
import type { CheckInputs } from '@/lib/forecast/check'

export interface WsFile {
  id: string
  name: string
  sha256: string
  bytes: number
  addedAt: string
  /** What intake made of it; for a held file, the reading awaiting the person's confirmation. */
  result: IntakeResult
  /** The person's answers so far, by question code. */
  answers: Record<string, string>
  /** Products and records built from it. */
  usedBy: string[]
  /** A file V2's readers know is held in the books as V2's own draft (a bill, credit memo or utility bill) until approved. */
  /** waiting (S8): the posted purchase lines still waiting for a person to say which item each is. */
  books?: { becomes: string; status: string; postedId: number | null; waiting?: number }
  /** T8: the items whose weight now comes from this 3D file, by name (part_shapes). */
  weighs?: string[]
}

export interface ProductVersion {
  version: number
  savedAt: string
  note: string
  model: Model
  /**
   * An earlier version is worked out as of its day: the recipes, prices and factors are dated by the day, so of several
   * saves on one day only the last can be worked out (S9 keeps each save; the earlier ones keep their number and note).
   */
  asOf?: string
  /**
   * The figures as worked out when the version was saved (migrate-281): a save that a later save the same day covers can
   * no longer be worked out again, so History shows these. A figure the product's check held back is null, with why.
   */
  figures?: { cost: string | null; kg: string | null; said?: string }
}

export interface SiteShare {
  year: number
  place: string
  cost: string
  kg: string
  units: string
  /** As the record gives it ("units", "code 6"); null when it gives none. */
  unit: string | null
  perUnitCost: string | null
  perUnitKg: string | null
  /** Why no per-unit figure (the record gives no unit). */
  why: string | null
  /** The place's whole bills for the year, which the share is part of. */
  billsCost: string
  billsKg: string
  /** R2: what the products' steps carry of those bills; the share is of the rest. Absent on a run before R2. */
  carriedCost?: string
  carriedKg?: string
  /** R5a: the spend a person placed at the site's rest that joined the shared cost (overhead, not energy). */
  spendCost?: string
  /**
   * R5a: what the rest's cost and carbon were shared by, the product's quantity of each and the place's total (its
   * working); absent when both were shared by units made.
   */
  keys?: {
    cost: { kind: 'made' | 'machine_h' | 'kWh'; quantity: string | null; total: string | null; unit: string | null }
    carbon: { kind: 'made' | 'machine_h' | 'kWh'; quantity: string | null; total: string | null; unit: string | null }
  }
}

export interface Product {
  id: string
  name: string
  /** The made item the product is, in its model. */
  itemId: string
  versions: ProductVersion[]
  /** The open draft: changes on top of the latest version, shown before and after, kept until Save or Discard. */
  draft: Change[]
  /** Canvas positions by node id, saved with the product (V2 lost them on reload). */
  positions: Record<string, { x: number; y: number }>
  /** The files it was built from. */
  files: string[]
  /** Answers it was built with (packs, moved pages). */
  answers: Record<string, unknown>
  /** Units a year, when known (the site's production level for its one product). */
  unitsPerYear?: string
  /** R11b: who to ask about its footprint report, and why it is made: what only a person knows (migrate-308). */
  reportWords?: { contact?: string; purpose?: string }
  /**
   * LNK-1: its share of the site's bills for the reporting year, from the shares run's rows (lib/workspace/shares.ts):
   * the share, the units made and their unit, and per unit when the unit is known (never divided by a missing unit).
   */
  siteShare?: SiteShare
  /** Raised on every change; a change sent with an older revision is refused (another person changed it first). */
  revision?: number
}

/** V2's initiative statuses (plan 08: as close to V2 as possible); a verified saving is recorded with it, not as a status. */
export type PlanStatus = 'candidate' | 'approved' | 'in_progress' | 'completed' | 'cancelled'

export interface Workspace {
  version: 1
  company: { name: string; plantId?: string; discountRate?: string }
  files: WsFile[]
  library: Record<string, Item>
  products: Product[]
  /** R2: the map's places with their current drivers, read live each load (the same object every product's model holds). */
  places?: Record<string, Place>
  /**
   * The site. record and emissions come from Books each load (lib/workspace/site-books.ts: the year's utility bills and V2's
   * emission run); itac is the ITAC record kept as evidence with its reading (plant facts, recommendations), when there is one.
   */
  site: { booksYear?: import('@/lib/workspace/books-year').BooksYear | null; itac?: ItacRecord; itacFile?: string; peers?: Peers; record?: ItacRecord; emissions?: SiteEmissions; year?: number; facilities?: SiteFacility[]; charges?: SiteCharge[]; demand?: SiteDemand | null; records?: SiteRecords; region?: string | null; periodBills?: SiteBill[]; cost?: string; shares?: SharesRun[]; made?: Array<{ name: string; quantity: string; unit: string | null; year: number; row: string | null }>; /** R5a: per spend file (its id), how many of its lines a person has placed (pool_lines). */ pooled?: Record<string, number> }
  /** Plan statuses set by people, by option id (ITAC recommendations start at their recorded status). */
  /** initiatives: V2's initiative summaries (listInitiatives), loaded each request; status: what people set, by option id. */
  plan: { status: Record<string, PlanStatus>; initiatives?: any[] }
  /** base: what the plan and the forecast read from the books (Stage 5, lib/forecast/base.ts), loaded for their routes;
   *  production: what the forecast reads to work from production (R3, lib/forecast/production.ts), loaded for its routes. */
  forecast: { years: number; outlook: 'reference' | 'low' | 'high'; base?: ForecastBase; production?: ForecastProduction; /** Forecasts kept and answers given (T1), for Home and the forecast. */ kept?: CheckInputs }
  /**
   * PER-1: the one reporting period, a calendar year, every screen shows. chosen: the year the person picked
   * (org_settings.reporting_year), null until they pick one; year: the one shown (chosen, else the year the bills
   * cover, else the latest year with records); years: the years the records cover, latest first.
   */
  period?: { chosen: number | null; year: number | null; years: number[] }
  /**
   * UI-8: the company's site (its first facility, the one Site reads): its name and grid region, read on every load and
   * changed only through the facility route (POST /site/facility), never written by persist.
   */
  facility?: { id: number; name: string; region: string | null }
  /** T4, C3: every site of the company, the first one first; the shell shows its site switcher with two or more. */
  sites?: Array<{ id: number; name: string; region: string | null }>
  /**
   * ACT-1: where the company keeps its books. 'elsewhere' (an accountant, QuickBooks, a spreadsheet, or none): bills are
   * activity with no journal entry and the ledger's places are hidden. Read on every load, changed in Settings.
   */
  books?: 'lcapix' | 'erp' | 'elsewhere'
  /** R10: by item, what a supplier's accepted answer said of its own primary data, with the figure it goes with (lib/suppliers), loaded for the reports. */
  supplierShares?: Record<string, { perOne: string; unit: string; share: string }>
  /** R11a: what the data quality ratings read beside the product (lib/workspace/quality-sql.ts), loaded for a product and the reports. */
  quality?: QualityRecords
  /** Intake's per-layout answers (AnswerMemory), keyed company|layout|code. */
  memory: Record<string, string>
}
