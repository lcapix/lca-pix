/**
 * V2 sprint, T8: a STEP file dropped on Records or the Library, read as a part: each body in it, how many times it is placed
 * and its volume (lib/shapes). What it is made of is never read from the file: the person says. A file with no unit of
 * length is asked about, and one that cannot be trusted is kept with the reason and no volume.
 */
import Decimal from 'decimal.js'
import { readShape, SAID_UNITS, type SaidUnit } from '@/lib/shapes'
import { cm3, saidCm3 } from '@/lib/shapes/weigh'
import type { Kind, Proposal } from './rules'
import type { Read } from './read'

export const LENGTH_UNIT = 'length_unit'

export function readPart(buf: Buffer, said: string | undefined): { kind: Proposal<Kind>; read: Read; message: string | null } {
  const kind: Proposal<Kind> = { value: 'part_3d', reason: 'a STEP file (ISO 10303-21): it says so in its first line', sure: true }
  const read: Read = { lines: [], totals: {}, values: {}, questions: [], flags: [] }
  const unit = said && said in SAID_UNITS ? (said as SaidUnit) : undefined
  const r = readShape(buf, { unit })
  if (!r.ok && r.needsUnit) {
    read.questions.push({ code: LENGTH_UNIT, text: 'What unit is this part drawn in?', covers: [], proposed: '', reason: 'The file does not say, and its volume depends on it: a part drawn in inches and read as millimetres comes out 16,387 times too light.' })
    return { kind, read, message: 'Its shape was read, but it does not say what unit it is drawn in.' }
  }
  if (!r.ok) return { kind, read, message: `Its volume cannot be read. ${r.why} You can still type what the part weighs on the Library.` }
  const s = r.shape
  read.lines = s.bodies.map((b, i) => ({ ref: `body ${i + 1}`, fields: { ...(b.name ? { name: b.name } : {}), copies: b.copies, volume_mm3: new Decimal(b.volumeMm3).toDecimalPlaces(b.volumeMm3 >= 1 ? 3 : 9).toFixed() } }))
  const total = s.bodies.reduce((n, b, i) => n.plus(new Decimal(String(read.lines[i].fields.volume_mm3)).times(b.copies)), new Decimal(0))
  read.values = { part_3d: 'yes', bodies: s.count, volume_cm3: cm3(total.toFixed()).toFixed(), drawn_in: s.unit, unit_said_by: s.unitSaidBy }
  // A file that says it is not a real part is kept as saying so, and every weight that rests on it says so.
  if (/^SIMULATED\b/.test(s.description)) read.values.simulated = 'yes'
  return { kind, read, message: `${s.count === 1 ? 'One body' : `${s.count.toLocaleString('en-US')} bodies`}, ${saidCm3(cm3(total.toFixed()))} cm³ in all, drawn in ${s.unit}${s.unitSaidBy === 'person' ? ' (you said so)' : ''}.` }
}
