/**
 * V2 sprint, T8: the sum a weight from a 3D file is: volume x density, body by body, in exact decimals. The screen shows it
 * with these same functions the server saves by. Browser-safe: no server imports.
 */
import Decimal from 'decimal.js'
import { materialOf } from './densities'

/** One body as the file's reading keeps it: one copy's volume, and how many are placed. */
export interface Weighed { name: string | null; copies: number; volumeMm3: string }
/** What a person said a body is made of: one of the list, or a material of their own with its density and source. */
export type Pick = { material: string } | { name: string; density: string; source: string }
export interface Picked { name: string; density: string; source: string; url: string | null }

/** What was picked, checked; in words what is wrong with it. */
export function picked(p: Pick | null | undefined): Picked | string {
  if (!p) return 'Say what it is made of.'
  if ('material' in p) {
    const m = materialOf(p.material)
    return m ? { name: m.name, density: m.density, source: m.source, url: m.url } : 'Say what it is made of.'
  }
  const name = String(p.name ?? '').trim(), source = String(p.source ?? '').trim(), said = String(p.density ?? '').trim()
  if (!name) return 'Name the material.'
  let d: Decimal
  try { d = new Decimal(said) } catch { return 'A density is a number, such as 1.42.' }
  // The heaviest metal there is weighs 22.6 g/cm3: a larger figure is in another unit.
  if (!d.isFinite() || d.lte(0) || d.gt(23)) return `A density in g/cm³ is more than 0 and at most 23, and ${said} is not: check its unit.`
  if (!source) return 'Say where the density comes from.'
  return { name: name.slice(0, 120), density: d.toDecimalPlaces(4).toFixed(), source: source.slice(0, 200), url: null }
}

export const cm3 = (volumeMm3: string): Decimal => new Decimal(volumeMm3).div(1000)
/** All copies of one body, in grams. */
export const grams = (b: Weighed, density: string): Decimal => cm3(b.volumeMm3).times(b.copies).times(density)

/** A volume or a weight as the screen and the source line say it: two places of a gram, three of a cm3, more when it is tiny. */
export const saidCm3 = (v: Decimal): string => (v.gte('0.1') ? v.toDecimalPlaces(3) : v.toSignificantDigits(3)).toNumber().toLocaleString('en-US', { maximumFractionDigits: 9 })
export const saidGrams = (g: Decimal): string => (g.gte('0.1') ? g.toDecimalPlaces(2).toNumber().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : g.toSignificantDigits(3).toNumber().toLocaleString('en-US', { maximumFractionDigits: 9 }))
/** A weight in kg, to the millionth the app keeps. */
export const kilograms = (g: Decimal): string => g.div(1000).toDecimalPlaces(6).toFixed()

/** Bodies and what each is made of, as one weight. */
export function weigh(bodies: Weighed[], materials: Picked[]): { grams: Decimal; volumeCm3: Decimal; rows: Decimal[] } {
  const rows = bodies.map((b, i) => grams(b, materials[i].density))
  return { rows, grams: rows.reduce((n, g) => n.plus(g), new Decimal(0)), volumeCm3: bodies.reduce((n, b) => n.plus(cm3(b.volumeMm3).times(b.copies)), new Decimal(0)) }
}

/** The sum in one line: "13.112 cm³ x 2.70 g/cm³ (aluminum 6061, PNNL-15870 Rev. 2)", one part for each material. */
export function sumWords(bodies: Weighed[], materials: Picked[], sources = true): string {
  const by = new Map<string, { m: Picked; volume: Decimal }>()
  bodies.forEach((b, i) => {
    const m = materials[i], k = `${m.name}|${m.density}|${m.source}`, was = by.get(k)
    const v = cm3(b.volumeMm3).times(b.copies)
    if (was) was.volume = was.volume.plus(v); else by.set(k, { m, volume: v })
  })
  return [...by.values()].map(({ m, volume }) => `${saidCm3(volume)} cm³ x ${m.density} g/cm³ (${m.name}${sources ? `, ${m.source}` : ''})`).join(' + ')
}

/** How far a new weight is from the one already stated, in words. */
export function against(newKg: string, wasKg: string): string {
  const d = new Decimal(newKg).div(wasKg).minus(1).times(100)
  if (d.abs().lt('0.05')) return 'the same to a tenth of a percent'
  return `${d.abs().gte(100) ? d.abs().toDecimalPlaces(0).toNumber().toLocaleString('en-US') : d.abs().toFixed(1)}% ${d.gt(0) ? 'more' : 'less'}`
}
