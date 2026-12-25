/**
 * The plant's year as facts for the expert's engine (lib/agent/expert/facts.ts), read from the company's own records:
 * its bills, manifests, haulers' invoices, purchases, products' steps and machines. Nothing is guessed: what a record
 * does not give stays null, and lib/agent/expert/records.ts asks for it.
 */
import type { PoolConnection } from '@/lib/db'
import { factors as loadFactors, pick } from '@/lib/carbon/emissions'
import { D, RESOURCES } from '@/lib/forecast/changes'
import { forecastBase } from '@/lib/forecast/base'
import { purchasedItems, normName, type PurchaseLine } from '@/lib/items/purchase-lines'
import { convert, factorOf } from '@/lib/model/engine'
import type { Item } from '@/lib/model/types'
import { plantModel, type PlantModel } from '@/lib/plant/map'
import { wasteFactor, wasteState } from '@/lib/plant/waste'
import { convertQuantity } from '@/lib/units'
import { loadWorkspace } from '@/lib/workspace/sql'
import type { Workspace } from '@/lib/workspace/types'
import { chemicalIn } from './chemicals'
import { PAST } from './past'
import type { Bought, Cite, EnergyFact, PlantFacts, Service, StepFact, StepKind, ThrownAway } from './facts'

type Conn = PoolConnection
const q = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }

/** What a step does, from its name; anything else is "other work", so a printed name is never passed on. */
const KINDS: Array<[StepKind, RegExp]> = [
  ['cleaning', /clean|wash|degreas|rins/i], ['painting or coating', /paint|coat|spray|lacquer|varnish/i], ['plating', /plat(e|ing)\b|anodi|galvani/i], ['heat treating', /heat ?treat|anneal|temper|harden|quench|furnace/i],
  ['drying or baking', /\bdry|bak(e|ing)|cur(e|ing)|oven|kiln/i], ['welding', /weld|braz|solder/i], ['casting', /\bcast(ing)?\b|foundry|\bpour|\bmelt/i], ['moulding', /mou?ld|extru|thermoform/i],
  ['machining', /machin|\bmill|turn(ing)?\b|lathe|drill|grind|\bcnc\b|\bbor(e|ing)\b|ream|hon(e|ing)\b/i], ['cutting and forming', /\bcut|shear|\bsaw|stamp|press|bend|form|punch|laser|forg|roll|slit/i],
  ['mixing', /\bmix|blend|compound/i], ['printing', /print/i], ['assembly', /assembl|\bfit(ting)?\b|\bkit/i], ['testing', /test|inspect|\bqa\b|\bqc\b|quality/i], ['packing', /pack|wrap|palleti|ship/i],
]
export const stepKind = (name: string): StepKind => KINDS.find(([, re]) => re.test(name))?.[0] ?? 'other work'

const BURNS = /\bboilers?\b|\bfurnaces?\b|\bburners?\b|(gas|oil|fuel)[- ]?fired|\bgas (oven|dryer|kiln|heater)|natural gas|propane/i
const NOT_BURNT = /electric|induction|\barc\b|vacuum/i
const burns = (s: string) => BURNS.test(s) && !NOT_BURNT.test(s)
const HAULED = /hazardous waste|hazmat|chemical waste|(spent|waste) (solvent|acid|oil|coolant|chemical)|waste drums?|drums? of (waste|spent)/i

/** "rows 4 to 15": a file's rows in as few words as they take. */
export function rowsSaid(rows: number[]): string {
  const s = [...new Set(rows)].sort((a, b) => a - b), runs: Array<[number, number]> = []
  for (const r of s) { const last = runs[runs.length - 1]; if (last && r === last[1] + 1) last[1] = r; else runs.push([r, r]) }
  const said = `${s.length === 1 ? 'row' : 'rows'} ${runs.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a} to ${b}`)).join(', ')}`
  return said.length > 200 ? `${s.length} rows, ${s[0]} to ${s[s.length - 1]}` : said
}
/** Rows of a file and other places in it, one citation a file. */
function cited(places: Array<{ documentId: number | null; row: number | null; else: string }>): Cite[] {
  const by = new Map<number, { rows: number[]; other: Set<string> }>()
  for (const p of places) {
    if (p.documentId == null) continue
    const d = by.get(p.documentId) ?? by.set(p.documentId, { rows: [], other: new Set() }).get(p.documentId)!
    if (p.row != null) d.rows.push(p.row); else d.other.add(p.else)
  }
  return [...by].map(([documentId, d]) => ({ documentId, row: [...(d.rows.length ? [rowsSaid(d.rows)] : []), ...d.other].join(', ').slice(0, 255) }))
}

const DAY = 86_400_000
/** The days of the year any of the bills covers, each once; a bill with no service period covers its month. */
function daysCovered(year: number, bills: Array<{ start: string | null; end: string | null; billDate: string; endExclusive?: boolean }>): number {
  const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`), days = new Set<number>()
  const first = at(`${year}-01-01`), last = at(`${year}-12-31`)
  for (const b of bills) {
    const [y, m] = b.billDate.split('-').map(Number)
    const from = b.start ? at(b.start) : Date.UTC(y, m - 1, 1), to = b.end ? at(b.end) - (b.endExclusive ? DAY : 0) : Date.UTC(y, m, 0)
    for (let t = Math.max(from, first); t <= Math.min(to, last); t += DAY) days.add(t)
  }
  return days.size
}

const FUELS: Record<string, { service: Service; code: string }> = {
  electricity: { service: 'electricity', code: 'EC' }, naturalGas: { service: 'naturalGas', code: 'E2' }, lpg: { service: 'otherFuel', code: 'E3' }, fuelOil2: { service: 'otherFuel', code: 'E5' }, propane: { service: 'otherFuel', code: 'E3' },
}

async function energyFacts(conn: Conn, orgId: number, ws: Workspace, year: number): Promise<EnergyFact[]> {
  const charges = ws.site.charges ?? [], base = ws.forecast.base ?? await forecastBase(conn, orgId, { asOf: new Date().toISOString().slice(0, 10), siteYear: ws.site.year ?? null })
  const all = await loadFactors(conn as any, orgId)
  const bills = ((ws.site as any).periodBills ?? []) as Array<{ id: number; service: string; start: string | null; end: string | null; billDate: string; endExclusive?: boolean }>
  const lines = bills.length ? await q(conn, `SELECT b.bill_id, b.bill_number, b.document_id, l.description, coalesce(l.charge_type, 'other') AS charge FROM bills b JOIN bill_lines l ON l.bill_id = b.bill_id AND l.org_id = b.org_id WHERE b.org_id = ? AND b.bill_id = ANY(?::integer[]) ORDER BY b.bill_id, l.line_no`, [orgId, bills.map((b) => b.id)]) : []
  const out: EnergyFact[] = []
  for (const [name, { service, code }] of Object.entries(FUELS)) {
    const energy = charges.find((c) => c.service === name && c.charge === 'energy'), demand = charges.find((c) => c.service === name && c.charge === 'demand')
    const mine = bills.filter((b) => b.service === name)
    if (!mine.length && !energy) continue
    const r = RESOURCES[code]
    let quantity: string | null = null
    if (energy?.quantity != null && energy.unit) {
      if (energy.unit === r.unit) quantity = energy.quantity
      else {
        // Another unit of energy by the unit table; a volume of gas by the heat content its factor states (EPA).
        const same = convertQuantity(1, energy.unit, r.unit)
        const p = same ? null : pick(all, { activity: r.activity!, region: ws.facility?.region ?? null, unit: energy.unit, day: `${year}-12-31` })
        if (same) quantity = D(energy.quantity).times(String(same.factor)).toFixed()
        else if (p && 'factor' in p && p.factor.unit === r.unit) quantity = D(p.qtyFactor(D(energy.quantity) as any).toString()).toFixed()
      }
    }
    const ids = new Set(mine.map((b) => b.id))
    out.push({
      service, quantity, unit: quantity == null ? null : r.unit, cost: energy && D(energy.cost).gt(0) ? energy.cost : null,
      demand: demand?.quantity != null && D(demand.quantity).gt(0) && D(demand.cost).gt(0) ? { quantity: demand.quantity, cost: demand.cost } : null,
      days: daysCovered(year, mine),
      factor: (r.activity ? base.factors.now[r.activity] : null) ?? { reason: `no factor for ${r.words}` },
      cites: cited(lines.filter((l) => ids.has(Number(l.bill_id)) && (l.charge === 'energy' || l.charge === 'demand')).map((l) => {
        const row = /\brow (\d+)\)?\s*$/.exec(String(l.description ?? ''))
        return { documentId: l.document_id == null ? null : Number(l.document_id), row: row ? Number(row[1]) : null, else: `bill ${l.bill_number}`.slice(0, 120) }
      })),
    })
  }
  return out
}

/** Steps by the kind of work: the year's hours over the units made, and the kWh of places that do only that kind. */
function stepFacts(plant: PlantModel, ws: Workspace): StepFact[] {
  const made = new Map<string, ReturnType<typeof D>>()
  for (const m of ws.site.made ?? []) made.set(m.name.toLowerCase(), (made.get(m.name.toLowerCase()) ?? D(0)).plus(m.quantity))
  const by = new Map<StepKind, { hours: ReturnType<typeof D> | null; kwh: ReturnType<typeof D> | null }>()
  for (const p of plant.places) {
    const kinds = new Set(p.steps.map((s) => stepKind(s.name)))
    for (const s of p.steps) {
      const k = stepKind(s.name), at = by.get(k) ?? by.set(k, { hours: null, kwh: null }).get(k)!
      const units = made.get(s.product.toLowerCase()), hour = s.timeUnit ? convertQuantity(1, s.timeUnit, 'h') : null
      if (s.time != null && units && hour) at.hours = (at.hours ?? D(0)).plus(D(s.time).times(units).times(String(hour.factor)))
    }
    if (kinds.size !== 1) continue
    const at = by.get([...kinds][0])!
    for (const f of p.figures) if (f.unit === 'kWh' && !f.standing) at.kwh = (at.kwh ?? D(0)).plus(f.quantity)
  }
  return [...by].map(([kind, x]) => ({ kind, hours: x.hours?.toFixed() ?? null, kwh: x.kwh?.toFixed() ?? null }))
}

const VOLUME = new Set(['G', 'L', 'N', 'Y'])
async function wasteFacts(conn: Conn, orgId: number, ws: Workspace, meta: any, year: number): Promise<{ thrownAway: ThrownAway[]; any: boolean }> {
  const w = await wasteState(conn, orgId, year, ws.products, { rowOf: (p) => meta.products.get(p.id)?.itemId, partRowOf: (p, id) => meta.products.get(p.id)?.items.get(id)?.itemId })
  if (!w) return { thrownAway: [], any: false }
  const docs = await q(conn, `SELECT tracking_number, document_id FROM waste_manifests WHERE org_id = ? AND document_id IS NOT NULL`, [orgId])
  const docOf = new Map(docs.map((d) => [String(d.tracking_number), Number(d.document_id)]))
  const billIds = w.haulers.flatMap((h) => h.bills.map((b) => b.billId))
  const billDocs = billIds.length ? await q(conn, `SELECT bill_id, document_id FROM bills WHERE org_id = ? AND bill_id = ANY(?::integer[])`, [orgId, billIds]) : []
  const out = new Map<string, ThrownAway>()
  for (const s of w.streams) {
    const c = chemicalIn([s.description, s.handling ?? '', s.key].join(' '))
    if (!c) continue
    const haulers = w.haulers.filter((h) => h.streams.includes(s.key) && h.bills.length)
    // A hauler paid for this waste alone was paid that for it, whatever it weighs.
    const paid = s.cost ?? (haulers.length && haulers.every((h) => new Set(h.streams).size === 1) ? haulers.reduce((a, h) => a.plus(h.total), D(0)).toFixed(2) : null)
    const factor = s.perKg == null ? null : await wasteFactor(conn, D(s.perKg) as any, year)
    out.set(s.key, {
      key: s.key, chemical: c.id, kg: s.kg, needsDensity: s.kg == null && !s.density && s.manifests.some((m) => VOLUME.has(m.unit)), paid, billed: haulers.length > 0,
      kgPerKg: factor?.value ?? null, factorSource: factor ? factor.source.label : null, recoveredElsewhere: s.method?.code === 'H020', simulated: s.simulated,
      cites: cited([
        ...s.manifests.map((m) => ({ documentId: docOf.get(m.tracking) ?? null, row: null, else: `manifest ${m.tracking}` })),
        ...haulers.flatMap((h) => h.bills.map((b) => { const d = billDocs.find((x) => Number(x.bill_id) === b.billId)?.document_id; return { documentId: d == null ? null : Number(d), row: null, else: `invoice ${b.number}` } })),
      ]),
    })
  }
  return { thrownAway: [...out.values()], any: true }
}

/** What the plant bought in the year of each chemical: from its purchases files when they name it, else from its bills. */
async function boughtFacts(conn: Conn, orgId: number, ws: Workspace, year: number): Promise<Bought[]> {
  interface Line { name: string; quantity: string | null; unit: string | null; amount: string | null; cite: { documentId: number | null; row: number | null; else: string } }
  const files = ws.files.filter((f) => String(f.result.kind.value) === 'purchases' && f.result.status !== 'held' && !f.result.asked.length)
  const fromFiles: Line[] = files.flatMap((f) => purchasedItems((f.result.read.lines ?? []) as PurchaseLine[], year).flatMap((it) =>
    (it.rows.length ? it.rows : [null]).map((row, i) => ({ name: it.name, quantity: i ? '0' : it.quantity, unit: it.unit, amount: i ? '0' : it.amount, cite: { documentId: Number(f.id.replace(/^d/, '')) || null, row, else: 'its purchases' } }))))
  const billed = await q(conn,
    `SELECT b.bill_number, b.document_id, b.kind, l.line_no, l.description, l.quantity::text AS quantity, l.unit, l.amount::text AS amount, s.item_name
       FROM bills b JOIN bill_lines l ON l.bill_id = b.bill_id AND l.org_id = b.org_id LEFT JOIN stock_items s ON s.item_id = l.item_id AND s.org_id = l.org_id
      WHERE b.org_id = ? AND b.meter_id IS NULL AND NOT b.is_void AND b.bill_date BETWEEN ?::date AND ?::date ORDER BY b.bill_id, l.line_no`, [orgId, `${year}-01-01`, `${year}-12-31`])
  const sign = (r: any, v: string | null) => (v == null ? null : r.kind === 'credit_memo' ? D(v).neg().toFixed() : v)
  const fromBills: Line[] = billed.map((r) => ({ name: String(r.item_name ?? r.description ?? ''), quantity: sign(r, r.quantity), unit: r.unit ?? null, amount: sign(r, r.amount), cite: { documentId: r.document_id == null ? null : Number(r.document_id), row: null, else: `invoice ${r.bill_number} line ${r.line_no}` } }))
  const items = new Map<string, Item>(Object.values(ws.library).map((i) => [normName(i.name), i]))
  const asOf = new Date().toISOString().slice(0, 10)
  const take = (lines: Line[]) => {
    const by = new Map<string, { chemical: Bought['chemical']; lines: Line[] }>()
    for (const l of lines) {
      const c = HAULED.test(l.name) ? null : chemicalIn(l.name)
      if (c) (by.get(c.id) ?? by.set(c.id, { chemical: c.id, lines: [] }).get(c.id)!).lines.push(l)
    }
    return by
  }
  const a = take(fromFiles), b = take(fromBills)
  return [...new Set([...a.keys(), ...b.keys()])].map((k) => {
    // The same purchase can be on both; one of the two is read, never their sum.
    const { chemical, lines } = a.get(k) ?? b.get(k)!
    const kgOf = (l: Line): ReturnType<typeof D> | null => {
      if (l.quantity == null || !l.unit) return null
      const item = items.get(normName(l.name)) ?? ({ id: l.name, name: l.name, category: 'material', prices: [], factors: [] } as unknown as Item)
      const c = convert(D(l.quantity) as any, l.unit, 'kg', item)
      return 'problem' in c ? null : D(c.value.toString())
    }
    const whole = lines.filter((l) => !(l.quantity === '0' && l.amount === '0'))
    const kgs = whole.map(kgOf), kg = kgs.every((x) => x != null) ? kgs.reduce((s, x) => s!.plus(x!), D(0))! : null
    // One factor for the chemical: the item's own in the Library, per kg.
    const item = whole.map((l) => items.get(normName(l.name))).find((i) => i && factorOf(i, asOf)), f = item ? factorOf(item, asOf) : null
    const perKg = item && f ? convert(D(1) as any, 'kg', f.perUnit, item) : null
    return {
      chemical, name: whole[0].name, kg: kg?.toFixed() ?? null, paid: whole.every((l) => l.amount != null) ? whole.reduce((s, l) => s.plus(l.amount!), D(0)).toFixed(2) : null,
      kgPerKg: perKg && 'value' in perKg ? D(f!.value).times(perKg.value.toString()).toFixed() : null, factorSource: f?.source.label ?? null, cites: cited(lines.map((l) => l.cite)),
    }
  })
}

const mainWords = (s: string) => new Set((s.toLowerCase().match(/[a-z]{4,}/g) ?? []).map((w) => w.replace(/s$/, '')))
/** The engine's changes that a cut with no code of its own (an audit's measure, one typed) already names, word for word. */
function sameAs(name: string): string[] {
  const has = mainWords(name)
  return PAST.changes.filter((c) => { const w = [...mainWords(c.words)]; return w.length >= 2 && w.every((x) => has.has(x)) }).map((c) => c.code)
}

/** The facts of the company's reporting year, from its own records. */
export async function loadFacts(conn: Conn, orgId: number): Promise<{ facts: PlantFacts; ws: Workspace }> {
  const { ws, meta } = await loadWorkspace(conn, orgId, { lines: { kinds: ['purchases'] } })
  const year = ws.site.year ?? ws.period?.year ?? null
  const plant = await plantModel(conn, orgId, ws, meta)
  const machines = [...plant.places.flatMap((p) => (p.machines?.machines ?? []).map((m) => ({ m, steps: p.steps }))), ...(plant.machines?.others ?? []).flatMap((o) => o.machines.map((m) => ({ m, steps: [] as PlantModel['places'][number]['steps'] })))]
  const [site] = await q(conn, `SELECT f.naics_code, s.currency FROM organizations o LEFT JOIN org_settings s ON s.org_id = o.org_id LEFT JOIN facilities f ON f.org_id = o.org_id WHERE o.org_id = ? ORDER BY f.facility_id LIMIT 1`, [orgId])
  const told = String(site?.naics_code ?? ws.site.record?.plant.naics.value ?? '').trim()
  const waste = year == null ? { thrownAway: [], any: false } : await wasteFacts(conn, orgId, ws, meta, year)
  const bought = year == null ? [] : await boughtFacts(conn, orgId, ws, year)
  const hauled = year == null || waste.any ? [] : [
    ...(await q(conn, `SELECT l.description FROM bills b JOIN bill_lines l ON l.bill_id = b.bill_id AND l.org_id = b.org_id WHERE b.org_id = ? AND NOT b.is_void AND b.meter_id IS NULL AND b.bill_date BETWEEN ?::date AND ?::date`, [orgId, `${year}-01-01`, `${year}-12-31`])).map((r) => String(r.description ?? '')),
    ...ws.files.filter((f) => String(f.result.kind.value) === 'purchases').flatMap((f) => (f.result.read.lines ?? []).map((l: any) => `${l.fields?.item ?? ''} ${l.fields?.description ?? ''}`)),
  ]
  const decided = await q(conn, `SELECT change_code, status FROM agent_proposals WHERE org_id = ? AND item_kind = 'change' AND status <> 'draft'`, [orgId])
  return {
    ws,
    facts: {
      year, currency: String(site?.currency ?? 'USD').trim(), naics: /^\d{3,6}$/.test(told) ? told : null, hasRegion: !!ws.facility?.region,
      energy: year == null ? [] : await energyFacts(conn, orgId, ws, year),
      countsMade: (ws.site.made ?? []).some((m) => D(m.quantity).gt(0)),
      steps: stepFacts(plant, ws),
      burnsFuel: plant.places.some((p) => p.steps.some((s) => burns(s.name))) || machines.some(({ m }) => burns(m.name)),
      machines: { count: machines.length, withPower: machines.filter(({ m }) => m.kw != null).length, withHours: machines.filter(({ m, steps }) => m.kw != null && steps.some((s) => s.time != null)).length },
      thrownAway: waste.thrownAway, bought, densityAsked: ws.files.some((f) => f.result.asked.some((a) => /^density:/.test(a.code))), haulerWithNoManifest: hauled.some((d) => HAULED.test(d)),
      inPlan: [...(ws.plan.initiatives ?? []).flatMap((i: any) => (i.arc_code == null ? sameAs(String(i.initiative_name)) : [D(i.arc_code).toFixed(4)])), ...decided.filter((d) => d.status === 'accepted').map((d) => String(d.change_code))],
      turnedDown: decided.filter((d) => d.status === 'rejected').map((d) => String(d.change_code)),
    },
  }
}
