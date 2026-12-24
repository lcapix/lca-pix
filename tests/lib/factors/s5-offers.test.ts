/**
 * S5: up to three datasets offered per bought item, scored on the LumenPnP parts list matched by hand beforehand
 * (tests/fixtures/factors/lumenpnp). A line with no right USLCI factor counts right only when nothing is offered.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { offersFor } from '@/lib/factors/offers'

/** The hand-match file: quoted fields, no line breaks inside one. */
function table(text: string): any[] {
  const row = (l: string) => [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => (m[1].startsWith('"') ? m[1].slice(1, -1).replace(/""/g, '"') : m[1]))
  const [head, ...rest] = text.trimEnd().split('\n').map(row)
  return rest.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])))
}
const lines = table(readFileSync('tests/fixtures/factors/lumenpnp/hand-match.csv', 'utf8'))
function score(rows: any[], offer = offersFor) {
  const out = { lines: rows.length, right: 0, withFactor: 0, rightWithFactor: 0, kg: 0, kgRight: 0, wrong: [] as string[] }
  for (const x of rows) {
    const got = offer({ name: x.name, material: x.notes || null }).offers.map((o) => o.pick as string)
    const want: string[] = x.right ? x.right.split('|') : []
    const ok = want.length ? got.some((g) => want.includes(g)) : got.length === 0
    if (ok) out.right++; else out.wrong.push(`${x.name}: offered ${got.join(', ') || 'nothing'}; right ${want[0] ?? 'nothing'}`)
    if (want.length) { out.withFactor++; if (ok) out.rightWithFactor++ }
    // The spool is the plastic the printed parts are made of: counting both would count it twice.
    if (x.grams_each && x.name !== 'PLA-filament') { const kg = (x.grams_each * x.quantity) / 1000; out.kg += kg; if (want.length && ok) out.kgRight += kg }
  }
  return out
}

describe('the 100 hand-matched lines', () => {
  const scored = lines.filter((x) => x.set === 'scored')
  it('93 right of 100, 53 of the 60 USLCI has a factor for; every miss offers nothing, never a wrong one', () => {
    const s = score(scored)
    expect([s.lines, s.right, s.withFactor, s.rightWithFactor]).toEqual([100, 93, 60, 53])
    expect(s.wrong.filter((w) => !/offered nothing/.test(w))).toEqual([])
  })
  it('the score sees a wrong matcher: concrete offered for everything is right for nothing', () => {
    expect(score(scored, () => ({ offers: [{ pick: 'cement', why: '', basis: 'kind', on: 'name', text: '' }], none: null })).right).toBe(0)
  })
})

describe('what is offered', () => {
  const picks = (name: string, material?: string) => offersFor({ name, material }).offers.map((o) => [o.pick, o.basis])
  it('a stated material comes first, then its other forms; never more than three', () => {
    expect(picks('Bracket', 'Aluminum')).toEqual([['al_ingot_mix', 'material'], ['al_extrusion', 'material'], ['al_cold_rolled', 'material']])
    expect(picks('Housing', 'ABS')).toEqual([['abs', 'material']])
  })
  it('a part known only by its kind is a guess and says no material is stated', () => {
    const o = offersFor({ name: 'ISO 4762 screw M5x10' }).offers
    expect(o.map((x) => [x.pick, x.basis])).toEqual([['steel_hdg', 'kind'], ['steel_hrc', 'kind'], ['stainless_coil', 'kind']])
    expect(o.every((x) => /no material is stated/.test(x.why))).toBe(true)
  })
  it('a note about other parts is not read as this one', () => {
    expect(picks('Tape feeder', 'Mount it on the plate. Use 2x M3x10 steel screws to attach it.')).toEqual([])
  })
  it('a motor, a cable, and what holds a motor get nothing; nor does a material USLCI has no data for', () => {
    expect([picks('Stepper motor'), picks('USB cable'), picks('Screw rack')]).toEqual([[], [], []])
    expect(offersFor({ name: 'Bushing', material: 'Brass' }).none?.answer).toMatch(/USLCI has no brass/)
  })
})
