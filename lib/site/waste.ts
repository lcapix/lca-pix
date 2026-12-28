/**
 * Waste and chemicals for the screen (sprint V2, T4, C2): a year of one site's manifests month by month against the
 * generator limits, and its chemicals against the TRI limits. A site's size and its TRI duty are each site's own, so a
 * company with several sites reads them one at a time. The rules themselves are lib/site/rules.ts.
 */
import type { PoolConnection } from '@/lib/db'
import { money, type Money } from '@/lib/exact-money'
import { manifestLines } from '@/lib/ledger/manifests'
import { casOf, federal, generatorMonth, groupOf, industryCovered, kgOf, loadThresholds, triCheck, TRI_STAFF_SOURCE, UNIT_WORDS, type ChemicalAmount, type Size, type Threshold } from './rules'

type Conn = PoolConnection
const q = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }

export interface Rule { said: string; citation: string; source: string; url: string }
export interface WasteMonth {
  month: string; size: Size | null; hazardousKg: string; acuteKg: string; why: string; rules: Rule[]; notFederal: number
  /** Manifests with four lines, the most the records keep of one: a longer one is held in part, so the month may be more. */
  full: string[]
  lines: Array<{ manifest: string; shippedOn: string; what: string; quantity: string; codes: string[]; kg: string | null }>
}
export interface Chemical {
  cas: string; name: string; listed: boolean; report: boolean; why: string | null; nearestPercent: string | null
  uses: Array<{ use: string; amount: string; unit: string; limit: string; percent: string; over: boolean; rule: Rule }>
  rows: Array<{ id: number; day: string; what: string | null; cas: string; use: string; quantity: string; unit: string; source: string; simulated: boolean }>
}
export interface WasteChecks {
  year: number; site: { id: number; name: string; naics: string | null; industry: 'yes' | 'some' | 'no' | 'not known' }
  months: WasteMonth[]; missingMonths: string[]
  /** A manifest among them says inside itself that it is simulated: the screen says so. */
  simulated: boolean
  chemicals: Chemical[]
  /** The rules a person can open: the generator limits, and who has to file TRI. */
  limits: Rule[]; staff: Rule
}

const num = (x: string) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 6 })
const WORDS: Record<string, string> = { hazardous: 'hazardous waste', acute: 'acute hazardous waste', acute_residue: 'acute cleanup residue' }
const ruleOf = (t: Threshold): Rule => ({
  said: t.program === 'tri'
    ? `More than ${num(t.quantity)} ${t.unit} a year ${t.amountOf === 'otherwise_used' ? 'otherwise used' : 'made, or processed'}`
    : `${WORDS[t.category][0].toUpperCase()}${WORDS[t.category].slice(1)}: ${t.comparison === 'over' ? 'more than' : ''} ${num(t.quantity)} kg${t.comparison === 'over' ? '' : ' or more'} in a month is a ${t.outcome} quantity generator`.replace(/\s+/g, ' '),
  citation: t.citation, source: t.sourceName, url: t.sourceUrl,
})

export async function wasteChecks(conn: Conn, orgId: number, p: { year: number; facilityId: number }): Promise<WasteChecks | null> {
  const [site] = await q(conn, `SELECT facility_id, facility_name, naics_code FROM facilities WHERE org_id = ? AND facility_id = ?`, [orgId, p.facilityId])
  if (!site) return null
  const from = `${p.year}-01-01`, to = `${p.year}-12-31`
  const limits = await loadThresholds(conn, to)
  const mineOf = await q(conn,
    `SELECT m.manifest_id, EXISTS (SELECT 1 FROM document_drafts d WHERE d.org_id = m.org_id AND d.document_id = m.document_id AND d.reading #>> '{result,read,values,simulated}' = 'yes') AS simulated
       FROM waste_manifests m WHERE m.org_id = ? AND m.facility_id = ? AND m.shipped_on BETWEEN ?::date AND ?::date`, [orgId, p.facilityId, from, to])
  const own = new Set(mineOf.map((r) => Number(r.manifest_id)))
  const lines = (await manifestLines(conn as any, orgId, from, to)).filter((l) => own.has(l.manifestId))
  // The density a person gave on Records for a waste shipped by volume.
  const density = new Map<string, string>()
  for (const a of await q(conn, `SELECT code, answer FROM intake_layout_answers WHERE org_id = ? AND layout = 'epa-emanifest-json' AND code COLLATE "C" LIKE 'density:%'`, [orgId])) {
    const m = /^\s*(\d*\.?\d+)\s*(kg\s*(\/|per)\s*l(itre|iter)?)?\s*$/i.exec(String(a.answer ?? ''))
    if (m && Number(m[1]) > 0 && Number(m[1]) <= 23) density.set(String(a.code).slice('density:'.length), m[1])
  }
  const months: WasteMonth[] = []
  for (const month of [...new Set(lines.map((l) => l.shippedOn.slice(0, 7)))].sort()) {
    const mine = lines.filter((l) => l.shippedOn.startsWith(month)).map((l) => ({ l, kg: kgOf(String(l.quantity), l.unit, density.get(l.waste) ?? null) }))
    const c = generatorMonth(mine.map(({ l, kg }) => ({ kg, codes: l.codes })), limits)
    months.push({
      month, size: c.size, hazardousKg: c.kg.hazardous.toFixed(), acuteKg: c.kg.acute.toFixed(), why: c.why, rules: c.rules.map(ruleOf), notFederal: c.notFederal,
      full: [...new Set(mine.map((x) => x.l.tracking))].filter((t) => mine.filter((x) => x.l.tracking === t).length >= 4),
      lines: mine.map(({ l, kg }) => ({ manifest: l.tracking, shippedOn: l.shippedOn, what: l.description, quantity: `${num(String(l.quantity))} ${UNIT_WORDS[l.unit]}`, codes: l.codes, kg: federal(l.codes).length ? kg?.toFixed() ?? null : null })),
    })
  }
  const held = new Set(months.map((m) => m.month))
  const rows = await q(conn,
    `SELECT activity_record_id, happened_on::text AS day, description, cas_number, chemical_use, quantity::text AS quantity, quantity_unit, in_alloy, source, source_kind::text AS source_kind
       FROM activity_records WHERE org_id = ? AND facility_id = ? AND kind = 'chemical' AND ended_at IS NULL AND happened_on BETWEEN ?::date AND ?::date ORDER BY happened_on, activity_record_id`,
    [orgId, p.facilityId, from, to])
  const amounts: ChemicalAmount[] = rows.map((r) => ({ cas: String(r.cas_number), use: r.chemical_use, quantity: String(r.quantity), unit: r.quantity_unit, alloy: !!r.in_alloy }))
  const chemicals = [...new Set(rows.map((r) => groupOf(String(r.cas_number), limits)))].map((g): Chemical => {
    const mine = rows.filter((r) => groupOf(String(r.cas_number), limits) === g)
    const c = triCheck(g, amounts, limits, { naics: site.naics_code })
    return {
      cas: g, name: c.name ?? (mine.find((r) => r.description)?.description ?? casOf(g)), listed: c.listed, report: c.report, why: c.why, nearestPercent: c.nearest?.toFixed(1) ?? null,
      uses: c.uses.map((u) => ({ use: u.use, amount: u.amount.toFixed(), unit: u.unit, limit: u.limit.quantity, percent: u.percent.toFixed(1), over: u.over, rule: ruleOf(u.limit) })),
      rows: mine.map((r) => ({ id: Number(r.activity_record_id), day: r.day, what: r.description ?? null, cas: String(r.cas_number), use: r.chemical_use, quantity: (money(String(r.quantity)) as Money).toFixed(), unit: r.quantity_unit, source: String(r.source), simulated: r.source_kind === 'simulated' })),
    }
  }).sort((a, b) => Number(b.nearestPercent ?? -1) - Number(a.nearestPercent ?? -1))
  return {
    year: p.year, site: { id: Number(site.facility_id), name: String(site.facility_name), naics: site.naics_code ?? null, industry: industryCovered(site.naics_code) },
    simulated: mineOf.some((r) => r.simulated === true || r.simulated === 't' || Number(r.simulated) === 1),
    months, missingMonths: months.length ? Array.from({ length: 12 }, (_, i) => `${p.year}-${String(i + 1).padStart(2, '0')}`).filter((m) => !held.has(m)) : [], chemicals,
    limits: limits.filter((t) => t.program === 'rcra_generator').map(ruleOf),
    staff: { said: 'ten or more full-time staff (20,000 hours paid in the year), in an industry EPA covers', citation: TRI_STAFF_SOURCE.citation, source: TRI_STAFF_SOURCE.name, url: TRI_STAFF_SOURCE.url },
  }
}
