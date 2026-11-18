/**
 * A plant's DOE ITAC record read from the ITAC workbook (ASSESS and RECC sheets): its facts, its energy streams and its
 * recommendations, every value with its workbook cell. The same extraction as scripts/fixtures/wv0661-extract.mjs,
 * for a workbook a company drops (stage E, M3 of the finish plan).
 */
import * as XLSX from 'xlsx'

export interface ItacStream { code: string; label: string | null; costCents: number | null; costCell: string; usage: number | null; usageUnit: string | null; usageCell: string | null }
export interface ItacResource { code: string; conserved: number | null; sourceConserved: number | null; savedCents: number | null }
export interface ItacRecommendation {
  number: number; arc: number | null; implemented: boolean; status: string | null
  costCents: number | null; capitalCents: number | null; otherCents: number | null; payback: number | null
  resources: ItacResource[]; row: string
}
export interface ItacFact { value: number | string | null; unit: string; cell: string }
export interface ItacRecord {
  source: { name: string; url: string; file: string }
  plant: { id: string; fiscalYear: ItacFact; naics: ItacFact; state: ItacFact; products: ItacFact; salesCents: ItacFact; employees: ItacFact; plantAreaSqFt: ItacFact; productionLevel: ItacFact; productionHours: ItacFact }
  streams: ItacStream[]
  recommendations: ItacRecommendation[]
}

const cents = (v: unknown): number | null => (v == null || v === '' ? null : Math.round(Number(v) * 100))

/** Read one plant's record from the ITAC workbook; null when the plant is not in it. */
export function readItacRecord(buf: Buffer, plantId: string, file: string): ItacRecord | null {
  const wb = XLSX.read(buf, { type: 'buffer', sheets: ['ASSESS', 'RECC', 'Terms'], dense: true })
  const table = (name: string) => {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: null })
    const header = (rows[0] ?? []) as string[]
    return { header, rows: rows.slice(1), at: (k: string) => header.indexOf(k) }
  }
  const terms: Record<string, string> = {}
  if (wb.Sheets.Terms) for (const r of XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets.Terms, { header: 1, defval: null })) if (r[0]) terms[String(r[0])] = String(r[1] ?? '')
  const A = table('ASSESS')
  const ai = A.rows.findIndex((r) => r[A.at('ID')] === plantId)
  if (ai < 0) return null
  const arow = A.rows[ai]
  const cell = (key: string) => `ASSESS!${XLSX.utils.encode_col(A.at(key))}${ai + 2}`
  const fact = (key: string, unit: string, money = false): ItacFact => {
    const v = A.at(key) >= 0 ? arow[A.at(key)] : null
    return { value: v == null ? null : money ? cents(v) : (v as number | string), unit, cell: cell(key) }
  }
  const unitOf = (term?: string) => term?.match(/\(([^)]+)\)\s*$/)?.[1] ?? null
  const streams: ItacStream[] = []
  for (const key of A.header) {
    const m = /^([A-Z]+\d*)_plant_cost$/.exec(key ?? '')
    if (!m) continue
    const usageKey = `${m[1]}_plant_usage`
    const cost = arow[A.at(key)], usage = A.at(usageKey) >= 0 ? arow[A.at(usageKey)] : null
    if (cost == null && usage == null) continue
    streams.push({ code: m[1], label: terms[key] ?? null, costCents: cents(cost), costCell: cell(key), usage: (usage as number) ?? null, usageUnit: A.at(usageKey) >= 0 ? unitOf(terms[usageKey]) : null, usageCell: A.at(usageKey) >= 0 ? cell(usageKey) : null })
  }
  const R = table('RECC')
  const recommendations: ItacRecommendation[] = []
  R.rows.forEach((r, i) => {
    if (r[R.at('ID')] !== plantId) return
    const get = (k: string) => (R.at(k) >= 0 ? r[R.at(k)] : null) as any
    const resources: ItacResource[] = []
    for (const p of ['P', 'S', 'T', 'Q']) {
      const code = get(`${p}SOURCCODE`)
      if (!code) continue
      resources.push({ code: String(code), conserved: get(`${p}CONSERVED`), sourceConserved: get(`${p}SOURCONSV`), savedCents: cents(get(`${p}SAVED`)) })
    }
    recommendations.push({
      number: Number(get('AR_NUMBER')), arc: get('ARC2'), implemented: get('IMPSTATUS') === 'I', status: get('IMPSTATUS'),
      costCents: cents(get('IMPCOST')), capitalCents: cents(get('IC_CAPITAL')), otherCents: cents(get('IC_OTHER')), payback: get('PAYBACK'),
      resources, row: `RECC!${i + 2}`,
    })
  })
  recommendations.sort((a, b) => a.number - b.number)
  return {
    source: { name: 'DOE Industrial Training and Assessment Centers (ITAC) database', url: 'https://itac.university/download', file },
    plant: {
      id: plantId, fiscalYear: fact('FY', 'year'), naics: fact('NAICS', 'code'), state: fact('STATE', 'code'), products: fact('PRODUCTS', 'text'),
      salesCents: fact('SALES', 'USD cents', true), employees: fact('EMPLOYEES', 'people'), plantAreaSqFt: fact('PLANT_AREA', 'sq ft'),
      productionLevel: fact('PRODLEVEL', 'units (ITAC does not say what a unit is)'), productionHours: fact('PRODHOURS', 'h'),
    },
    streams, recommendations,
  }
}

/** Every plant of the workbook with the same industry code: its sales and its energy costs (for the site's peers). */
export function readItacPeerRows(buf: Buffer, naics: unknown): Array<{ naics: unknown; sales: unknown; costs: number[] }> {
  const wb = XLSX.read(buf, { type: 'buffer', sheets: ['ASSESS'], dense: true })
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets.ASSESS, { header: 1, defval: null })
  const header = (rows[0] ?? []) as string[]
  const at = (k: string) => header.indexOf(k)
  const costCols = header.map((h, i) => (/^[A-Z]+\d*_plant_cost$/.test(h ?? '') ? i : -1)).filter((i) => i >= 0)
  return rows.slice(1).filter((r) => r[at('NAICS')] === naics).map((r) => ({ naics: r[at('NAICS')], sales: r[at('SALES')], costs: costCols.map((i) => Number(r[i]) || 0) }))
}
