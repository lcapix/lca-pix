/**
 * An energy audit report as a PDF, from a dropped file to cuts on Plan (V2 sprint T7). The report is made up here and says
 * SIMULATED inside itself; every expected figure is written by hand. A measure's $ goes on its energy only when it saves one
 * energy and nothing else; with none printed its carbon is "not known", never 0.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import { call, ok } from './cc0015'

type Cell = [x: number, s: string]
type Row = [y: number, ...Cell[]]
const TABLE: Row[] = [
  [100, [330, 'ID'], [380, 'First Cost ($)'], [450, 'Savings ($)'], [520, 'Payback (yrs)']],
  [130, [78, 'Change the yard lamps'], [329, 'ECM1'], [396, '$1,000'], [454, '$400'], [521, '2.5']],
  [150, [78, 'Seal the oven doors'], [329, 'ECM2'], [396, '$600'], [454, '$300'], [521, '2.0']],
  [170, [78, 'Fit a new air handler'], [329, 'ECM3'], [396, '$9,000'], [454, '$900'], [521, '10.0']],
  [190, [78, 'Fit low flow taps'], [329, 'WCM1'], [396, '$200'], [454, '$250'], [521, '0.8']],
  [210, [78, 'Buy a better boiler'], [329, 'ECM4'], [396, '$5,000'], [454, '$500'], [521, '10.0']],
  [230, [78, 'Set the thermostats'], [329, 'ECM5'], [396, '$0'], [454, '$150'], [521, '0.0']],
]
const units = (y: number, cost: string, saves: string, years: string, kwh: string, therms: string, gallons: string): Row[] => [
  [y, [280, '(kWh)'], [342, '(therms)'], [401, '(gallons/year)']], [y + 20, [86, cost], [154, saves], [225, years], [282, kwh], [345, therms], [405, gallons]],
]
const PAGES: Row[][] = [
  [[80, [200, 'Energy Audit Report']], [100, [200, 'SIMULATED: Example Works, made up for a test']]],
  TABLE,
  [...units(100, '$1,000', '$400', '2.5', '5,000', '0', '0'), ...units(180, '$600', '$300', '2.0', '0', '520', '0'), ...units(260, '$9,000', '$900', '10.0', '4,000', '200', '0'), ...units(340, '$200', '$250', '0.8', '0', '100', '9,000')],
]
/** The smallest PDF that prints these words at these places. */
function pdf(pages: Row[][]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`)
  const bodies = pages.map((rows) => rows.flatMap(([y, ...cells]) => cells.map(([x, s]) => `BT /F1 9 Tf ${x} ${792 - y} Td (${esc(s)}) Tj ET`)).join('\n'))
  const objects = [`<< /Type /Catalog /Pages 2 0 R >>`, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`,
    ...bodies.flatMap((b, i) => [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${b.length} >>\nstream\n${b}\nendstream`])]
  let out = '%PDF-1.4\n'; const at: number[] = []
  objects.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = out.length
  return Buffer.from(`${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1')
}

describe('an energy audit report dropped on Records', () => {
  let ctx: Company, id: string
  const name = 'made-up-audit-simulated.pdf'
  beforeAll(async () => {
    ctx = await company('Audit report')
    ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: pdf(PAGES), name } }))
    id = (ok(await call(ctx, 'GET', '/files')).files as any[]).find((x) => x.name === name).id
  }, 120_000)

  it('is read as recommendations and held until a person confirms it', async () => {
    const f = ok(await call(ctx, 'GET', `/files/${id}`))
    expect(f.result.kind.value).toBe('recommendations')
    expect(f.result.read.lines.map((l: any) => [l.fields.ref, l.fields.cost, l.fields.saved, l.fields.kwh ?? null, l.fields.mmbtu ?? null])).toEqual([
      ['ECM1', 1000, 400, 5000, 0], ['ECM2', 600, 300, 0, 52], ['ECM3', 9000, 900, 4000, 20], ['WCM1', 200, 250, 0, 10], ['ECM4', 5000, 500, null, null], ['ECM5', 0, 150, null, null],
    ])
    expect((f.result.asked as any[]).map((x) => x.code)).toEqual(['confirm_reading'])
    expect((await call(ctx, 'POST', `/files/${id}/post`, {})).status).toBeGreaterThanOrEqual(400)
    expect(await query(ctx, `SELECT 1 FROM initiatives WHERE org_id = ?`, [ctx.orgId])).toEqual([])
  })

  it('goes into the plan once: each $ once, on its energy only when it saves one energy and nothing else', async () => {
    ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { confirm_reading: { 'cost:ECM2': '650' } } }))
    ok(await call(ctx, 'POST', `/files/${id}/post`, {}))
    const saved = await query(ctx, `SELECT i.initiative_name AS name, s.resource, s.quantity::float8 AS quantity, s.amount_per_year::float8 AS usd FROM initiatives i JOIN initiative_savings s ON s.initiative_id = i.initiative_id WHERE i.org_id = ? ORDER BY i.initiative_id, s.amount_per_year DESC, s.resource`, [ctx.orgId])
    expect(saved.map((r: any) => [r.name, r.resource, r.quantity, r.usd])).toEqual([
      ['Change the yard lamps', 'EC', 5000, 400],
      ['Seal the oven doors', 'E2', 52, 300],
      ['Fit a new air handler', 'U1', null, 900], ['Fit a new air handler', 'E2', 20, 0], ['Fit a new air handler', 'EC', 4000, 0],
      ['Fit low flow taps', 'U1', null, 250], ['Fit low flow taps', 'E2', 10, 0],
      ['Buy a better boiler', 'U1', null, 500],
      ['Set the thermostats', 'U1', null, 150],
    ])
    await call(ctx, 'POST', `/files/${id}/post`, {})
    expect((await query(ctx, `SELECT count(*)::int AS n FROM initiatives WHERE org_id = ?`, [ctx.orgId]))[0].n).toBe(6)
  })

  it('Plan shows each with the report\'s page, and carbon "not known" with its reason where no energy is printed', async () => {
    const { options } = ok(await call(ctx, 'GET', '/plan'))
    const by = (n: string) => options.find((o: any) => o.name === n)
    expect([by('Seal the oven doors').cost, by('Seal the oven doors').savesPerYear]).toEqual(['650.00', '300.00'])
    expect(by('Seal the oven doors').row).toContain('page 2, ECM2')
    // 52 MMBtu x 53.1143 kg CO2e an MMBtu (EPA hub, AR6) = 2,761.944 kg.
    expect(Number(by('Seal the oven doors').avoidsKgPerYear)).toBeCloseTo(2761.944, 1)
    expect([by('Buy a better boiler').savesPerYear, by('Buy a better boiler').carbonWhy]).toEqual(['500.00', 'the report gives its $ but not the kWh or gas saved'])
    expect([by('Set the thermostats').cost, by('Set the thermostats').savesPerYear]).toEqual(['0.00', '150.00'])
    expect(by('Fit low flow taps').carbonWhy).toBeUndefined()
  })
})
