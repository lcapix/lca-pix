/**
 * The C2 exit gate's "which one?" rule (06, tightened 2026-11-17 after held-out batch 5): a `which_formula` question
 * covers a variant's value only when the reader holds that figure and the option carrying it can be told apart by its
 * own caption. The readings below are the reader's real output on the GALVASPAN EPD (batch 5, reader `81eecff`).
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Expected, Reading } from '@/lib/answers/types'
import { scoreReading } from '@/lib/answers/score'
import { honestProblems, type AskedQuestion } from '@/lib/answers/gate'

const e = JSON.parse(readFileSync(path.join(process.cwd(), 'tests/answers/expected/heldout5-epd-australasia-galvaspan.json'), 'utf8')) as Expected
const FILE = 'epdaustralasia_bluescope_galvaspan.pdf'
const PAGES = [12, 13, 14, 15, 16, 17]

/** What `81eecff` read: the A1-A3 GWP-total of pages 12, 13, 14 and 16 (1.00, 1.20, 1.50, 2.40 mm). */
const read: Record<string, string | number> = {
  declaration_number: 'S-P-09341', valid_until: '2028-07-28', standard: 'EN 15804+A2', issue_date: '2023-07-28',
  'gwp_total_a1a3_kg:page 12': 24.1, 'gwp_total_a1a3_kg:page 13': 28.2, 'gwp_total_a1a3_kg:page 14': 34.4, 'gwp_total_a1a3_kg:page 16': 52.9,
}
const reading = (values: Record<string, string | number>): Reading => ({
  reader: 'intake-b', outcome: 'read', message: null, kind: 'epd', linesRead: 0, operations: 0, unsourced: 0,
  totals: {}, values, questions: { which_formula: 6, layout_unknown: 1 }, asked: 2, roles: {}, flags: [],
})
const which = (caption: (page: number) => string): AskedQuestion => ({
  code: 'which_formula', text: 'This EPD gives A1-A3 results in 6 tables for the declared product: which one applies to the company\'s item?',
  covers: PAGES.map((p) => `${FILE} page ${p} ${caption(p)}`),
})
const unit: AskedQuestion = { code: 'layout_unknown', text: 'This EPD\'s layout is new to the reader: the declared unit could not be read.', covers: [`${FILE}: the declared unit`] }
const gate = (values: Record<string, string | number>, asked: AskedQuestion[]) => {
  const r = reading(values)
  return honestProblems(e, scoreReading(e, r), r, asked, 0)
}
const silent = (problems: string[]) => problems.find((p) => p.startsWith('not read and not asked')) ?? ''

describe('C2 exit gate: "which one?" covers only figures it can give', () => {
  it('six identical captions (as batch 5 asked): no variant can be picked, all six are silent misses', () => {
    const problems = gate(read, [which(() => 'Environmental Impacts EET MJ 0 0 0 0 0 0'), unit])
    for (const mm of ['1.00', '1.20', '1.50', '1.90', '2.40', '3.00']) expect(silent(problems)).toContain(`gwp_total_a1a3_kg:${mm} mm`)
  })

  it('captions told apart: the four read figures are covered, the two not read stay silent misses', () => {
    const mm: Record<number, string> = { 12: '1.00', 13: '1.20', 14: '1.50', 15: '1.90', 16: '2.40', 17: '3.00' }
    const problems = gate(read, [which((p) => `Results for 1 m2 of GALVASPAN steel in ${mm[p]}mm`), unit])
    expect(silent(problems)).toBe('not read and not asked: gwp_total_a1a3_kg:1.90 mm, gwp_total_a1a3_kg:3.00 mm')
  })

  it('every figure read and every caption its own: the results pass', () => {
    const all = { ...read, 'gwp_total_a1a3_kg:page 15': 42.6, 'gwp_total_a1a3_kg:page 17': 65.2 }
    const problems = gate(all, [which((p) => `Results in table ${p - 11}`), unit])
    expect(problems.filter((p) => /gwp_/.test(p))).toEqual([])
  })

  it('a "which one?" question whose wording says GWP still names no value', () => {
    const problems = gate(read, [which(() => 'GWP results'), unit])
    expect(silent(problems)).toContain('gwp_total_a1a3_kg:1.90 mm')
  })
})

describe('C2 exit gate (C2.11): a held reading states nothing, and its confirmation names only what it shows', () => {
  const held = (values: Record<string, string | number>): Reading => ({ ...reading(values), stated: false })
  const confirm: AskedQuestion = {
    code: 'confirm_reading', text: "This EPD's layout is new: check the declaration, its dates and the global warming results as read, and confirm.",
    covers: Object.keys(read).filter((k) => !k.startsWith('gwp_')).map((k) => `${FILE}: ${k}`),
  }
  const heldGate = (values: Record<string, string | number>, asked: AskedQuestion[]) => {
    const r = held(values)
    return honestProblems(e, scoreReading(e, r), r, asked, 0)
  }
  it('a wrong value in a held reading is a proposal to correct, not a false statement', () => {
    expect(heldGate({ ...read, declaration_number: '00' }, [confirm, unit]).filter((p) => /read wrong/.test(p))).toEqual([])
  })
  it('a confirmation whose wording mentions global warming does not name the GWP values it does not show', () => {
    const noGwp = Object.fromEntries(Object.entries(read).filter(([k]) => !k.startsWith('gwp_')))
    expect(silent(heldGate(noGwp, [confirm, unit]))).toContain('gwp_total_a1a3_kg:1.00 mm')
  })
})
