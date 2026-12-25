/**
 * Chemical reuse: a chemical bought, thrown away and bought again. What using it again would save, on both sides: what is
 * paid to have it taken away, and what is paid to buy it new; and the carbon of each. A side the records do not give is
 * "not known" with the record that would give it, never zero and never guessed.
 */
import { D } from '@/lib/forecast/changes'
import { chemical, RECOVERY, sameChemical } from './chemicals'
import type { Bought, Cite, PlantFacts, ThrownAway } from './facts'

export const ASK_AN_ENGINEER = 'Ask an engineer before you act on this.'
export interface Side { saves: string | null; kg: string | null; why: string | null; /** The weight it covers. */ weight?: string }
export interface Reuse {
  key: string
  words: string
  simulated: boolean
  comesBackKg: string | null
  /** Not sent away. */
  thrownAway: Side
  /** Not bought again. */
  bought: Side
  /** The two sides added, as far as they are known; the most at the high end of the published range. */
  saves: string | null
  savesAtMost: string | null
  kg: string | null
  kgAtMost: string | null
  /** What is not known, in one or two sentences; null when both sides are. */
  missing: string | null
  basis: string[]
  /** The records that would settle it (lib/agent/expert/records.ts). */
  wants: string[]
  cites: Cite[]
}

const money = (x: ReturnType<typeof D>) => x.toDecimalPlaces(2).toFixed(2)
const kgs = (x: ReturnType<typeof D>) => x.toDecimalPlaces(9).toFixed()
const plus = (a: string | null, b: string | null) => (a == null ? b : b == null ? a : D(a).plus(b).toFixed())

function sideThrown(t: ThrownAway, share: string): Side {
  const saves = t.paid == null ? null : money(D(t.paid).times(share))
  const kg = t.kg == null || t.kgPerKg == null ? null : kgs(D(t.kg).times(t.kgPerKg).times(share))
  const why = [saves == null ? (t.billed ? 'the hauler\'s invoices cover other wastes too, and their split waits for its weight' : 'no hauler\'s invoice for it is on record') : null, t.kg == null ? 'its weight is not known' : t.kgPerKg == null ? 'its carbon rests on what the hauler charged' : null].filter(Boolean).join(', and ')
  return { saves, kg, why: why || null, ...(t.kg == null ? {} : { weight: D(t.kg).times(share).toFixed() }) }
}
function sideBought(b: Bought | null, back: ReturnType<typeof D> | null): Side {
  if (!b) return { saves: null, kg: null, why: 'no purchase of it is on record' }
  if (back == null) return { saves: null, kg: null, why: 'the weight thrown away is not known' }
  if (b.kg == null || D(b.kg).lte(0)) return { saves: null, kg: null, why: 'its purchases do not give a weight' }
  // No more can be saved on buying than is bought.
  const less = D(b.kg).lt(back) ? D(b.kg) : back
  return {
    weight: less.toFixed(),
    saves: b.paid == null ? null : money(less.times(b.paid).div(b.kg)),
    kg: b.kgPerKg == null ? null : kgs(less.times(b.kgPerKg)),
    why: [b.paid == null ? 'its purchases give no price' : null, b.kgPerKg == null ? 'it has no carbon factor in the Library' : null].filter(Boolean).join(', and ') || null,
  }
}

/** Every chemical the plant throws away that could be used again, the largest first. */
export function reuseOf(f: PlantFacts): Reuse[] {
  const out = f.thrownAway.map((t): Reuse => {
    const c = chemical(t.chemical)
    const b = f.bought.find((x) => x.chemical === t.chemical) ?? f.bought.find((x) => sameChemical(x.chemical, t.chemical)) ?? null
    const share = c.group === 'solvent' ? RECOVERY.solvent : null
    const wants: string[] = []
    if (t.kg == null && t.needsDensity) wants.push('waste_density')
    if (t.paid == null && !t.billed) wants.push('hauler_invoices')
    if (!b) wants.push('chemical_purchases')
    else {
      if (b.kg == null || b.paid == null) wants.push('chemical_price')
      if (b.kgPerKg == null) wants.push('chemical_factor')
    }
    if (!share) wants.push('recovery_share')
    const base = { key: `reuse:${t.key}`, words: `Use spent ${c.words} again instead of sending it away`, simulated: t.simulated, wants, cites: [...t.cites, ...(b?.cites ?? [])] }
    const at = (s: string) => {
      const back = t.kg == null ? null : D(t.kg).times(s)
      const thrownAway = sideThrown(t, s), bought = sideBought(b, back)
      return { back, thrownAway, bought, saves: plus(thrownAway.saves, bought.saves), kg: plus(thrownAway.kg, bought.kg) }
    }
    if (!share) {
      const no = { saves: null, kg: null, why: `no published figure is held for how much spent ${c.words} can be used again` }
      return { ...base, comesBackKg: null, thrownAway: no, bought: no, saves: null, savesAtMost: null, kg: null, kgAtMost: null, basis: [], missing: `How much spent ${c.words} can be used again is not known: no published figure is held for it.` }
    }
    const low = at(share.low), high = at(share.high)
    const missing = [low.bought.why ? `What it saves on buying is not known: ${low.bought.why}.` : null, low.thrownAway.why ? `What it saves on sending away is not known: ${low.thrownAway.why}.` : null].filter(Boolean).join(' ')
    return {
      ...base, comesBackKg: low.back?.toFixed() ?? null, thrownAway: low.thrownAway, bought: low.bought,
      saves: low.saves == null ? null : money(D(low.saves)), savesAtMost: high.saves == null ? null : money(D(high.saves)),
      kg: low.kg == null ? null : kgs(D(low.kg)), kgAtMost: high.kg == null ? null : kgs(D(high.kg)),
      missing: missing || null,
      basis: [share.source, ...(t.factorSource ? [t.factorSource] : []), ...(b?.factorSource ? [b.factorSource] : []), ...(t.recoveredElsewhere ? ['the manifests say a solvent recoverer takes it already, so it can be used again; the plant pays for that and buys new'] : [])],
    }
  })
  return out.sort((a, b) => D(b.saves ?? -1).cmp(a.saves ?? -1) || a.key.localeCompare(b.key))
}
