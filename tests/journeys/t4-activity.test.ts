/**
 * T4, C1: a refrigerant, a freight and a travel log dropped on Records, confirmed, added, and counted in the inventory at
 * the hand answers (tests/lib/t4/hand.ts LOGS). The three files are made up and say so inside.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import { LOGS as H } from '../lib/t4/hand'

let co: Company, other: Company
const drop = async (name: string) => {
  const buf = readFileSync(path.join('tests/fixtures/t4', name))
  const out = await request(co, { method: 'POST', path: ['files'], query: {}, file: { name, buf } } as any)
  expect(out.status).toBe(200)
  return (out.json as any).file.id as string
}
const get = async (c: Company, ...p: string[]) => (await request(c, { method: 'GET', path: p, query: {} } as any)).json as any
const post = (c: Company, p: string[], body: any) => request(c, { method: 'POST', path: p, query: {}, body } as any)
const confirm = async (id: string) => {
  const f = await get(co, 'files', id)
  expect(f.file.stage).toBe('needs you')
  expect(f.reading.kind).toBe('activity_log')
  expect((await post(co, ['files', id, 'answers'], { answers: { confirm_columns: JSON.stringify({ kind: f.reading.kind, roles: f.reading.roles }) } })).status).toBe(200)
}
beforeAll(async () => {
  co = await company('t4 logs'); other = await company('t4 other')
  await get(co)
  if (!(await query(co, `SELECT 1 FROM facilities WHERE org_id = ?`, [co.orgId])).length) await query(co, `INSERT INTO facilities (org_id, facility_name, region_code) VALUES (?, 'Main site', 'RFCW')`, [co.orgId])
})

describe('logs on Records', () => {
  it('refrigerant: held until confirmed, two visits counted, the row with no gas named and left out', async () => {
    const id = await drop('refrigerant-log.csv')
    expect((await post(co, ['files', id, 'post'], {})).status).toBe(400)
    await confirm(id)
    const out = await post(co, ['files', id, 'post'], {})
    expect(out.status).toBe(200)
    const p = (out.json as any).posted
    expect([p.posted, p.refused]).toEqual([H.refrigerant.counted, ['refrigerant-log.csv row 4: no gas named']])
    const rows = await query(co, `SELECT gas, quantity_added::text AS q, quantity_recovered::text AS r, unit, invoice_number, document_id FROM refrigerant_events WHERE org_id = ? ORDER BY serviced_on`, [co.orgId])
    expect(rows.map((r) => [r.gas, Number(r.q), r.r == null ? null : Number(r.r), r.unit, r.invoice_number, r.document_id != null])).toEqual([['R-410A', 10, null, 'lb', '88121', true], ['R-134a', 6, 2, 'lb', '88390', true]])
    expect((await post(co, ['files', id, 'post'], {})).status).toBe(400)
    expect((await get(co, 'files', id)).file.stage).toBe('in the numbers')
  })
  it('freight: in and out from the file, a mode with no rate left out', async () => {
    const id = await drop('freight-log.csv'); await confirm(id)
    const p = ((await post(co, ['files', id, 'post'], {})).json as any).posted
    expect([p.posted, p.refused.length]).toEqual([H.freight.counted, H.freight.refused])
    expect(p.refused[0]).toMatch(/"Drone"/)
  })
  it('travel: asks travel or commuting, never guesses', async () => {
    const id = await drop('travel-log.csv'); await confirm(id)
    const asked = await post(co, ['files', id, 'post'], {})
    expect([asked.status, (asked.json as any).error]).toEqual([400, 'say whether the trips are business travel or commuting'])
    expect(((await post(co, ['files', id, 'post'], { kind: 'travel' })).json as any).posted.posted).toBe(H.travel.counted)
  })
  it('the year counts them at the hand answers, and another company sees none', async () => {
    const { refrigerantRows, activityRows } = await import('@/lib/carbon/activity')
    const { connect } = await import('../db/support/db')
    const conn = await connect()
    try {
      const Y = { from: '2024-01-01', to: '2024-12-31' }, D = (await import('decimal.js')).default
      const sum = (xs: string[]) => xs.reduce((a, x) => a.plus(x), new D(0)).toFixed()
      const gas = await refrigerantRows(conn as any, co.orgId, Y), trips = await activityRows(conn as any, co.orgId, Y)
      expect(sum(gas.map((r) => r.kg!))).toBe(H.refrigerant.kg)
      const of = (k: string) => sum(trips.filter((t) => t.kind === k).map((t) => t.kg))
      expect([of('freight_in'), of('freight_out'), of('travel')]).toEqual([H.freight.in, H.freight.out, H.travel.kg])
      expect([await refrigerantRows(conn as any, other.orgId, Y), await activityRows(conn as any, other.orgId, Y)]).toEqual([[], []])
    } finally { await conn.end() }
  })
})
