/**
 * Refrigerant, freight and travel logs dropped on Records (sprint V2, T4, C1). A column is known by its header's own
 * words; a unit is taken from its column, or from the header ("Weight (lbs)", "Miles"), and is otherwise asked, never
 * guessed. A row that lacks what its carbon needs is kept as read and named, not counted.
 */
import type { ActivityLogKind, ActivityLogRow } from './activity-types'

export type { ActivityLogKind, ActivityLogRow } from './activity-types'

const plain = (h: string) => h.toLowerCase().replace(/#/g, ' number ').replace(/[^a-z0-9]+/g, ' ').trim()

const RULES: Array<[string, RegExp, string]> = [
  ['date', /^(date|service date|serviced on|date of service|ship date|shipped date|shipment date|shipping date|pick ?up date|travel date|trip date|departure date|delivery date)$/, 'header names the day'],
  ['gas', /^(refrigerant|refrigerant type|refrigerant gas|type of refrigerant|gas|gas type)$/, 'header names the gas'],
  ['equipment', /^(equipment|equipment (id|name|description)|appliance|system|unit (id|name)|asset|asset (id|name))$/, 'header names the equipment'],
  ['added', /^((amount|quantity|qty|refrigerant|amt)( of refrigerant)? )?(added|charged)( (lbs?|pounds|kgs?|oz|ounces))?$/, 'header names how much was put in'],
  ['recovered', /^((amount|quantity|qty|refrigerant|amt)( of refrigerant)? )?(recovered|removed)( (lbs?|pounds|kgs?|oz|ounces))?$/, 'header names how much was taken out'],
  ['unit', /^(unit|units|uom|unit of measure)$/, 'header names the unit'],
  ['invoice', /^(invoice|work order|invoice (number|no)|work order (number|no))$/, 'header names the invoice'],
  ['mode', /^(mode|mode of transport|transport mode|transportation mode|travel mode|shipping mode|ship mode)$/, 'header names how it moved'],
  ['distance', /^(distance|miles|mileage|km|kilomet(er|re)s|total miles|trip miles|distance (miles?|mi|kms?|kilomet(er|re)s))$/, 'header names the distance'],
  ['distance_unit', /^distance (unit|uom)$/, "header names the distance's unit"],
  ['weight', /^((gross |net |shipment |total |billed )?weight)( (lbs?|pounds|kgs?|short tons?|tonnes?))?$/, 'header names the weight'],
  ['weight_unit', /^weight (unit|uom)$/, "header names the weight's unit"],
  ['times', /^(trips|number of trips|times|days|number of days|days worked)$/, 'header names how many times'],
  ['direction', /^(direction|inbound outbound|inbound or outbound|in out)$/, 'header names which way it went'],
  ['description', /^(description|purpose|route|trip|carrier)$/, 'header names what it was'],
]
export function activityRoles(headers: string[]): Record<string, { value: string; reason: string; sure: boolean }> {
  const out: Record<string, { value: string; reason: string; sure: boolean }> = {}, taken = new Set<string>()
  for (const h of headers) {
    const hit = RULES.find(([role, re]) => !taken.has(role) && re.test(plain(h)))
    if (hit) { out[h] = { value: hit[0], reason: hit[2], sure: false }; taken.add(hit[0]) }
  }
  return out
}

/** Which log the columns make, or null: a day always, then what each kind cannot do without. */
export function activityLogOf(roles: Iterable<string>): ActivityLogKind | null {
  const r = new Set(roles)
  if (!r.has('date')) return null
  if (r.has('gas') && r.has('added')) return 'refrigerant'
  if (r.has('weight') && r.has('distance')) return 'freight'
  if (r.has('distance') && (r.has('mode') || r.has('times'))) return 'travel'
  return null
}

const UNIT: Array<[RegExp, string]> = [[/\b(lbs?|pounds?)\b/, 'lb'], [/\b(kgs?|kilograms?)\b/, 'kg'], [/\b(oz|ounces?)\b/, 'oz'], [/\bshort tons?\b/, 'short ton'], [/\b(tonnes?|metric tons?)\b/, 'tonne']]
const FAR: Array<[RegExp, string]> = [[/\b(mi|miles?|mileage)\b/, 'mile'], [/\b(kms?|kilomet(er|re)s?)\b/, 'km']]
const named = (words: string, list: Array<[RegExp, string]>) => list.find(([re]) => re.test(plain(words)))?.[1] ?? null
const FREIGHT: Array<[RegExp, string]> = [[/^(truck|ltl|ftl|tl|road|ground|motor|motor carrier)$/, 'truck'], [/^(rail|train)$/, 'rail'], [/^(ocean|sea|ship|vessel|barge|water|waterborne)$/, 'waterborne'], [/^(air|plane|air freight)$/, 'air']]
const TRIP: Array<[RegExp, string]> = [[/^(car|personal car|personal vehicle|own car|rental car|auto|automobile)$/, 'car'], [/^(light truck|pickup|van|suv)$/, 'light_truck'], [/^(motorcycle)$/, 'motorcycle'], [/^(air|flight|plane|airline)$/, 'air'], [/^(bus|coach)$/, 'bus'], [/^(commuter rail)$/, 'commuter_rail'], [/^(subway|metro|tram|light rail)$/, 'transit_rail'], [/^(rail|train|amtrak)$/, 'rail']]
const amount = (cell: string | undefined): string | null => {
  const s = String(cell ?? '').replace(/,/g, '').trim()
  return /^\d{1,12}(\.\d{1,6})?$/.test(s) ? s : null
}

/** The rows, each with what it lacks in words; the unit is null when neither its cell nor its header says it. */
export function activityLogRows(p: { headers: string[]; rows: Array<{ row: number; cells: Record<string, string> }>; roles: Record<string, { value: string }>; day: (v: string) => string | null; isTotal: (cells: Array<string | undefined>) => boolean }): { kind: ActivityLogKind | null; rows: ActivityLogRow[]; totals: number[] } {
  const col = (role: string) => Object.entries(p.roles).find(([, x]) => x.value === role)?.[0]
  const kind = activityLogOf(Object.values(p.roles).map((x) => x.value))
  const out: ActivityLogRow[] = [], totals: number[] = []
  if (!kind) return { kind, rows: out, totals }
  const at = (r: { cells: Record<string, string> }, role: string) => { const c = col(role); return c ? String(r.cells[c] ?? '').trim() : '' }
  const head = (role: string) => col(role) ?? ''
  for (const r of p.rows) {
    if (!Object.values(r.cells).some((c) => String(c ?? '').trim())) continue
    if (p.isTotal([r.cells[p.headers[0]], at(r, 'equipment'), at(r, 'description')])) { totals.push(r.row); continue }
    const lacks: string[] = [], day = p.day(at(r, 'date'))
    if (!day) lacks.push(at(r, 'date') ? `the date "${at(r, 'date')}" could not be read` : 'no date')
    const row: ActivityLogRow = { row: r.row, day, lacks }
    const read = (role: string, words: string) => { const v = amount(at(r, role)); if (!v || Number(v) === 0) { lacks.push(at(r, role) ? `${words} "${at(r, role)}" is not an amount above zero` : `no ${words}`); return null } return v }
    if (kind === 'refrigerant') {
      row.gas = at(r, 'gas') || null
      if (!row.gas) lacks.push('no gas named')
      row.equipment = at(r, 'equipment') || 'not named in the file'
      row.quantity = read('added', 'amount put in')
      if (at(r, 'recovered')) { row.recovered = amount(at(r, 'recovered')); if (row.recovered === null) lacks.push(`the amount taken out "${at(r, 'recovered')}" is not a number`) }
      row.unit = named(at(r, 'unit'), UNIT) ?? named(head('added'), UNIT)
      row.invoice = at(r, 'invoice') || null
    } else {
      row.distance = read('distance', 'distance')
      row.distanceUnit = named(at(r, 'distance_unit'), FAR) ?? named(head('distance'), FAR)
      const said = at(r, 'mode')
      row.mode = said ? named(said, kind === 'freight' ? FREIGHT : TRIP) : null
      if (said && !row.mode) lacks.push(`"${said}" is not a way of moving EPA gives a rate for`)
      row.what = at(r, 'description') || null
      if (kind === 'freight') {
        row.quantity = read('weight', 'weight')
        row.unit = named(at(r, 'weight_unit'), UNIT) ?? named(head('weight'), UNIT)
        const way = plain(at(r, 'direction'))
        row.direction = /^(in|inbound|incoming|received)$/.test(way) ? 'freight_in' : /^(out|outbound|outgoing|shipped)$/.test(way) ? 'freight_out' : null
        if (way && !row.direction) lacks.push(`the direction "${at(r, 'direction')}" is not in or out`)
      } else {
        const n = at(r, 'times')
        row.times = n ? (/^\d{1,6}$/.test(n) && Number(n) > 0 ? Number(n) : null) : 1
        if (row.times === null) lacks.push(`"${n}" is not a whole number of trips`)
      }
    }
    out.push(row)
  }
  return { kind, rows: out, totals }
}
