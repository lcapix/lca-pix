/**
 * What the expert's engine works from: the plant's year as figures, each with where it is from (V2 sprint T7). Plain
 * data: lib/agent/expert/load.ts fills it from the company's own records, and the exam fills it from DOE's.
 *
 * Names never enter here except where marked "stays here": those are for the person's own screen, and
 * lib/agent/expert/payload.ts, which writes what may be sent, never reads them.
 */
import type { FactorUse } from '@/lib/forecast/changes'
import type { ChemicalId } from './chemicals'

/** A file and its row. Stays here: the screen shows it, and it is kept beside a suggestion. */
export interface Cite { documentId: number; row: string; file?: string }

export type Service = 'electricity' | 'naturalGas' | 'otherFuel'
export interface EnergyFact {
  service: Service
  /** The year's use and what it cost (the energy charge only), as billed; null when the bills do not say. */
  quantity: string | null
  unit: string | null
  cost: string | null
  /** Electricity: what the bills charge for demand, when they do. */
  demand: { quantity: string; cost: string } | null
  /** Days of the year the bills cover. */
  days: number
  /** kg CO2e a unit at the site's own factor, or why there is none. */
  factor: FactorUse
  cites: Cite[]
}

/** What a step does, in our own words only: a step's printed name never leaves the company. */
export const STEP_KINDS = ['machining', 'cutting and forming', 'welding', 'heat treating', 'casting', 'moulding', 'drying or baking', 'cleaning', 'painting or coating', 'plating', 'mixing', 'printing', 'assembly', 'testing', 'packing', 'other work'] as const
export type StepKind = (typeof STEP_KINDS)[number]
export interface StepFact { kind: StepKind; hours: string | null; kwh: string | null }

/** A chemical that leaves as waste. */
export interface ThrownAway {
  /** The waste's own key (its DOT number or waste code). Stays here. */
  key: string
  chemical: ChemicalId
  kg: string | null
  /** Shipped by volume, and nobody has said how heavy it is yet. */
  needsDensity?: boolean
  /** What the hauler charged for it in the year; null when no invoice is on record. */
  paid: string | null
  /** An invoice is on record, though its part for this waste waits for a weight. */
  billed?: boolean
  /** kg CO2e a kg of it thrown away, or null. */
  kgPerKg: string | null
  factorSource: string | null
  /** The manifest says a solvent recoverer takes it already. */
  recoveredElsewhere: boolean
  simulated: boolean
  cites: Cite[]
}

/** A chemical the plant buys: one figure a chemical, over the year. */
export interface Bought {
  chemical: ChemicalId
  /** The bought item's own name. Stays here. */
  name: string
  kg: string | null
  paid: string | null
  kgPerKg: string | null
  factorSource: string | null
  cites: Cite[]
}

export interface PlantFacts {
  year: number | null
  currency: string
  /** The site's industry code (NAICS), or null. */
  naics: string | null
  hasRegion: boolean
  energy: EnergyFact[]
  /** Units made in the year are on record. */
  countsMade: boolean
  /** The steps its products go through, empty when no routing is on record. */
  steps: StepFact[]
  /** A step or a machine burns fuel (an oven, a furnace, a boiler), so a fuel bill should exist. */
  burnsFuel: boolean
  machines: { count: number; withPower: number; withHours: number }
  thrownAway: ThrownAway[]
  bought: Bought[]
  /** A waste hauler was paid in the year, and no manifest says for what. */
  haulerWithNoManifest: boolean
  /** A manifest dropped on Records waits there for its waste's density. */
  densityAsked?: boolean
  /** ITAC codes and reuse keys already on Plan, or turned down before. */
  inPlan: string[]
  turnedDown: string[]
}

/** A year is whole when its bills cover all but two weeks of it (a last reading a few days early is still a year). */
export const WHOLE_YEAR_DAYS = 351
export const isWhole = (e: EnergyFact) => e.days >= WHOLE_YEAR_DAYS
export const energyOf = (f: PlantFacts, s: Service) => f.energy.find((e) => e.service === s) ?? null
