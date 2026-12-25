/**
 * What past DOE plants were told to change (lib/agent/expert/past-plants.json, written by
 * scripts/expert/learn_past_plants.py): fiscal years 2010 to 2021 only, public data. Reference figures, never a company's.
 */
import data from './past-plants.json'

export type Resource = 'EC' | 'ED' | 'E2'
type Quart = number[]
export interface PastChange {
  code: string; words: string; plants: number; main: Resource | null; demandToo: boolean; needsGas: boolean
  shares: Partial<Record<Resource, { n: number; all: Quart; bands: Array<Quart | null> }>>
  payback: { n: number; years: Quart } | null
}
export interface Past {
  source: string; url: string; sha256: string; wordsFrom: string; years: number[]; plants: number; recommendations: number
  sizeCuts: Record<Resource, number[]>
  industries: Record<string, { plants: number; told: Record<string, number> }>
  changes: PastChange[]
}
export const PAST = data as unknown as Past
export const pastChange = (code: string) => PAST.changes.find((c) => c.code === code) ?? null

/** Manufacturing's trades by the first three digits of NAICS, in the Census Bureau's words. */
export const TRADES: Readonly<Record<string, string>> = {
  '311': 'food manufacturing', '312': 'beverage and tobacco product manufacturing', '313': 'textile mills', '314': 'textile product mills', '315': 'apparel manufacturing',
  '316': 'leather and allied product manufacturing', '321': 'wood product manufacturing', '322': 'paper manufacturing', '323': 'printing and related support activities',
  '324': 'petroleum and coal products manufacturing', '325': 'chemical manufacturing', '326': 'plastics and rubber products manufacturing', '327': 'nonmetallic mineral product manufacturing',
  '331': 'primary metal manufacturing', '332': 'fabricated metal product manufacturing', '333': 'machinery manufacturing', '334': 'computer and electronic product manufacturing',
  '335': 'electrical equipment, appliance, and component manufacturing', '336': 'transportation equipment manufacturing', '337': 'furniture and related product manufacturing', '339': 'miscellaneous manufacturing',
}
export const tradeOf = (naics: string | null) => { const t = (naics ?? '').slice(0, 3); return TRADES[t] ? t : null }
