/**
 * Stage 5: an energy assessment's recommended cuts, on the two real files (DOE ITAC's RECC rows for TT0355 and GT1003,
 * corpus/itac, SOURCES.md 2026-12-03). The expected values are discovery's answer set
 * (research/v2/redesign/answer-sets/itac-tt0355-gt1003.md), worked from the ITAC workbook by a script that uses none of
 * the app's code: each cut's implementation cost, $ saved a year and units conserved, as ITAC gives them.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { answer, intake, type IntakeContext } from '@/lib/intake'

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const file = (plant: string) => readFileSync(path.join(CORPUS, 'itac', `${plant}-recommendations.xlsx`))
const context = (): IntakeContext => {
  const mem = new Map<string, string>()
  return { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
}

describe("an assessment's recommendations file", () => {
  it('is known by its RECC column codes, read, and held until the company confirms the layout once', async () => {
    const ctx = context()
    const first = await intake(file('TT0355'), 'TT0355-recommendations.xlsx', ctx)
    expect([first.kind.value, first.kind.sure, first.status, first.read.lines.length]).toEqual(['recommendations', true, 'held', 12])
    const q = first.asked.find((x) => x.code === 'confirm_columns')!
    const roles = JSON.parse(q.proposed).roles as Record<string, string>
    expect(roles['Total implementation cost (IMPCOST)']).toBe('cost')
    expect(roles['Secondary resource: cost savings (SSAVED)']).toBe('saved_2')
    // A column the cuts do not need (source units conserved) is left as data.
    expect(roles['Primary resource: source units conserved (PSOURCONSV)']).toBeUndefined()
    answer(ctx, first, { confirm_columns: q.proposed })
    // The second plant's file has the same layout: read with the confirmed columns, nothing asked.
    const second = await intake(file('GT1003'), 'GT1003-recommendations.xlsx', ctx)
    expect([second.kind.value, second.status, second.asked.length, second.read.lines.length]).toEqual(['recommendations', 'stated', 0, 10])
  })

  it("TT0355: twelve cuts with ITAC's cost, $ saved and units conserved, row by row", async () => {
    const ctx = context()
    const first = await intake(file('TT0355'), 't.xlsx', ctx)
    answer(ctx, first, { confirm_columns: first.asked[0].proposed })
    const r = (await intake(file('TT0355'), 't.xlsx', { ...ctx, kept: new Set() })).read
    const got = r.lines.map((l) => [l.fields.number, l.fields.arc, l.fields.cost, l.fields.resource_1, l.fields.conserved_1 ?? null, l.fields.saved_1])
    expect(got).toEqual([
      [1, 2.7142, 285, 'EC', 3635.3, 272.3], [2, 2.8114, 480, 'R6', null, 35295], [3, 2.4236, 390, 'EC', 41403, 3101],
      [4, 2.4239, 10000, 'EC', 25425, 1904], [5, 2.4324, 1520, 'EC', 90439, 6773.8], [6, 2.4231, 60, 'EC', 31782.4, 2380.5],
      [7, 2.4111, 150, 'EC', 9310.08, 697.32], [8, 2.4146, 80240, 'EC', 327700, 24547], [9, 2.4322, 335000, 'EC', 530400, 39727],
      [10, 2.4239, 1800, 'EC', 8418, 630.5], [11, 2.2511, 399, 'E2', 10.16, 121], [12, 2.4157, 6000, 'R6', null, 2703],
    ])
    expect(r.lines[7].ref).toBe('t.xlsx row 9')
    expect([r.values.assessment, r.flags]).toEqual(['TT0355', []])
  })

  it('GT1003: a second resource on three cuts, saved and conserved below zero where ITAC gives them so', async () => {
    const ctx = context()
    const first = await intake(file('GT1003'), 'g.xlsx', ctx)
    answer(ctx, first, { confirm_columns: first.asked[0].proposed })
    const r = (await intake(file('GT1003'), 'g.xlsx', { ...ctx, kept: new Set() })).read
    const two = r.lines.filter((l) => l.fields.resource_2).map((l) => [l.fields.number, l.fields.resource_2, l.fields.conserved_2 ?? null, l.fields.saved_2])
    expect(two).toEqual([[2, 'E2', 3933, 18955], [5, 'R1', null, -2900], [7, 'R1', null, -1220], [9, 'E2', -3927, -18926]])
    expect(r.lines.map((l) => [l.fields.cost, l.fields.capital ?? null, l.fields.other ?? null])).toEqual([
      [400, null, 400], [6600, 5500, 1100], [2400, 2000, 400], [600, 400, 200], [1850, 250, 1600], [1495, 920, 575],
      [1850, 250, 1600], [61212, 57565, 3647], [414000, 414000, null], [694521, 694521, null],
    ])
    expect(r.lines.filter((l) => l.fields.rebate === 'Y').map((l) => l.fields.number)).toEqual([9, 10])
  })
})
