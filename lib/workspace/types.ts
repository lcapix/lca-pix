/**
 * A company's workspace for the first demo (finish plan, 2026-11-17): its files and what intake made of them, its
 * Library, its products (versions, the open draft, canvas positions), its site record, its plan choices and forecast
 * assumptions. Kept as one document per company; the file bytes are kept beside it. Every number shown is computed
 * from these by the engine (lib/model) and the readers (lib/intake), never stored as a result.
 *
 * FROZEN (plan 08, stage P0c, 2026-11-18): add nothing to Workspace. Stage P1 moves it onto V2's tables.
 */
import type { IntakeResult } from '@/lib/intake'
import type { ClassFactors } from '@/lib/intake/map'
import type { Change, Item, Model } from '@/lib/model/types'
import type { ItacRecord } from './itac'
import type { Peers } from './site'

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
}

export interface ProductVersion {
  version: number
  savedAt: string
  note: string
  model: Model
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
}

export type PlanStatus = 'idea' | 'candidate' | 'approved' | 'in progress' | 'done' | 'verified'

export interface Workspace {
  version: 1
  company: { name: string; plantId?: string }
  files: WsFile[]
  library: Record<string, Item>
  classFactors: ClassFactors
  products: Product[]
  site: { itac?: ItacRecord; itacFile?: string; peers?: Peers }
  /** Plan statuses set by people, by option id (ITAC recommendations start at their recorded status). */
  plan: { status: Record<string, PlanStatus> }
  forecast: { years: number; outlook: 'reference' | 'low' | 'high' }
  /** Intake's per-layout answers (AnswerMemory), keyed company|layout|code. */
  memory: Record<string, string>
}
