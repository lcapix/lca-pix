/**
 * S5: up to three datasets offered per bought item, scored on the LumenPnP parts list matched by hand beforehand
 * (tests/fixtures/factors/lumenpnp). A line with no right USLCI factor counts right only when nothing is offered.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { offersFor } from '@/lib/factors/offers'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { partsListModel } from '@/lib/intake/map'
import { offerRecords, PARTS_LISTED, suggestionRows } from '@/lib/workspace/suggestions'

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
    expect(score(scored, () => ({ offers: [{ pick: 'cement', why: '', basis: 'kind', on: 'name', text: '' }], none: null, study: null })).right).toBe(0)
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
  it('standard hardware is offered its usual metals, as a guess that says so', () => {
    for (const [name, first] of [
      ['M4 shim', 'steel_crc'], ['E-clip 5mm', 'steel_crc'], ['Retaining ring, 12mm', 'steel_crc'], ['M4 locknut', 'steel_hdg'], ['Thumbscrew M5', 'steel_hdg'], ['M3x10 button head', 'steel_hdg'], ['M3x10 standoff', 'al_ingot_mix'],
      ['Hex standoff M3 x 12', 'al_ingot_mix'], ['Spacer 6mm', 'al_ingot_mix'], ['Shaft coupler 5mm to 6mm', 'al_ingot_mix'], ['Wheel hub, 8mm bore', 'al_ingot_mix'], ['Drive pulley for 9mm belt', 'al_ingot_mix'],
      ['Thrust bearing 8mm', 'steel_hrc'], ['Bearing 608', 'steel_hrc'],
    ]) {
      const { offers } = offersFor({ name })
      expect(offers.map((o) => o.pick)[0], name).toBe(first)
      expect(offers.every((o) => o.basis === 'kind' && /no material is stated/.test(o.why)), name).toBe(true)
    }
  })
  it('a part that only shares a word with them gets nothing', () => {
    for (const name of ['USB hub', 'Hose coupler', 'Pipe coupling 1/2"', 'Cable clip', 'Lead screw nut T8', 'Heat-set insert M3', 'Walnut veneer', 'Plain bearing', 'Bearing holder', 'Belt for drive pulley', 'O-ring', 'Hub motor', 'M3x10 tap', 'M12x1 sensor'])
      expect(picks(name), name).toEqual([])
  })
  it('what a part is for, or comes with, is not what it is or is made of', () => {
    expect(picks('Screws for aluminium extrusion').every(([p, b]) => /^st/.test(p) && b === 'kind')).toBe(true)
    for (const name of ['Wheel with bearings', 'Wheel with steel bearings', 'Cover for steel frame', 'Foot with M6 screw']) expect(picks(name), name).toEqual([])
    expect(picks('Cover for steel frame, ABS')).toEqual([['abs', 'material']])
  })
  it('the last word of its phrase says what the part is, and a project may be named before it', () => {
    for (const name of ['Screw 2 way PCB terminal block 5mm pitch', 'Mill - Washer bag - M6x18', 'Mill - Bearing support Z', 'Mill - Spring cable', 'Extrusion end cap', 'Nut driver 8mm', 'Bearing assembly'])
      expect(picks(name), name).toEqual([])
    expect([picks('Mill - Washer M6')[0], picks('Mill - Steel parts - Belt tensioner')[0]]).toEqual([['steel_hdg', 'kind'], ['steel_hrc', 'material']])
  })
  it('a thread and a length is a screw only beside words screws go by', () => {
    for (const name of ['M5x20 low profile', 'M3x8mm countersunk, black oxide', 'M4 x 12 flat head torx']) expect(picks(name)[0], name).toEqual(['steel_hdg', 'kind'])
    for (const name of ['Foot M6x40', 'M8x30 knob', 'M10x25 rubber buffer']) expect(picks(name), name).toEqual([])
  })
  it('a coloured washer is no metal anyone named; a zinc coat may be yellow or blue', () => {
    expect([picks('Washer M3, red'), picks('Coloured spacer M3')]).toEqual([[], []])
    expect(picks('Washer M3, yellow zinc plated')[0]).toEqual(['steel_hdg', 'material'])
  })
  it('keys, spanners, stop rings, linear guides and slotted profiles by their size are offered their usual metal, as a guess', () => {
    for (const [name, first] of [['Allen key 4mm', 'steel_hrc'], ['Hex keys, set of 5', 'steel_hrc'], ['Spanner 8mm', 'steel_hrc'], ['Stop ring M8', 'steel_crc'], ['MGN12H linear guide', 'steel_hrc'], ['Profile 40x40, 300 mm', 'al_extrusion']])
      expect(picks(name)[0], name).toEqual([first, 'kind'])
  })
  it('anodised parts and cast tooling plate are aluminium; anodised titanium is not', () => {
    expect([picks('Joining plate 90 degree, black anodized')[0], picks('Bed plate, cast tooling plate, 6mm')[0]]).toEqual([['al_ingot_mix', 'material'], ['al_casting', 'material']])
    expect([picks('Titanium bolt, anodised blue'), picks('V-slot door handle')]).toEqual([[], []])
  })
  it('"Cu" is copper alone or as a grade, never inside a maker\'s own code', () => {
    expect(['Busbar CU 20x3', 'Plate, Cu', 'Cu-ETP strip', 'Cu/Sn wire'].map((name) => offersFor({ name }).study?.study)).toEqual(['copper', 'copper', 'copper', 'copper'])
    expect(['CU-VFD-Mounting plate 3mm', 'PRO-CU bracket'].map((name) => offersFor({ name }).study)).toEqual([null, null])
  })
  it('acrylic is said to have no dataset', () => expect(offersFor({ name: 'Acrylic sheet 3mm' }).none?.answer).toMatch(/USLCI has no acrylic/))
  it('a fibre part is the fibre in its resin; fibre sold as fibre is the fibre alone', () => {
    expect(picks('Side plate', '3mm carbon fiber twill')).toEqual([['cfrp', 'material']])
    expect(picks('Carbon fibre tube 20mm')).toEqual([['cfrp', 'material']])
    expect(picks('Panel', 'glass fibre sheet')).toEqual([['gfrp', 'material']])
    expect(picks('Carbon fiber tow 12K')).toEqual([['carbon_fiber', 'material']])
    expect(picks('Chopped carbon fiber')).toEqual([['carbon_fiber', 'material']])
  })
  it('a composite USLCI has no data for gets nothing and is told why, not the dataset of one part of it', () => {
    for (const m of ['Dibond', 'aluminium composite panel, 3mm', 'Kevlar sheet', 'phenolic laminate', 'aluminum honeycomb panel']) {
      const o = offersFor({ name: 'Cover', material: m })
      expect(o.offers, m).toEqual([])
      expect(o.none?.answer, m).toMatch(/one of its materials alone would be wrong/)
    }
    expect(offersFor({ name: 'Cover', material: 'composite' }).none?.answer).toMatch(/say which fibre and resin/)
  })
})

describe('a line whose own parts are on the same list', () => {
  /** Each line names the part it goes into, and no line gives a level. The bag and the plate have lines of their own. */
  const LIST = ['component_reference,component_name,component_quantity,parent_bom_reference,parent_bom_name',
    'A-10,Washer bag,1,A-01,Mill', 'P-11,Washer M6,24,A-10,Washer bag', 'A-12,Steel plate kit,1,A-01,Mill', 'P-13,Steel plate 4mm,2,A-12,Steel plate kit',
    'P-14,Steel frame,1,A-01,Mill', 'P-15,Spacer 6mm,4,A-01,Mill'].join('\n')
  it('is offered nothing and says why; its parts, and a line with none below it, are offered as they were', async () => {
    const mem = new Map<string, string>()
    const ctx: IntakeContext = { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
    const first = await intake(Buffer.from(LIST), 'mill.csv', ctx)
    answer(ctx, first, { confirm_columns: first.asked[0].proposed })
    const model = partsListModel(await intake(Buffer.from(LIST), 'mill.csv', { ...ctx, kept: new Set() }), {}, { id: 'mill', name: 'Mill' })
    const ws = { products: [{ id: 'mill', name: 'Mill', itemId: 'mill', files: [], answers: {}, versions: [{ version: 1, savedAt: '', note: '', model }] }], library: {}, files: [] } as any
    const rows = Object.fromEntries(suggestionRows(ws).map((r) => [r.name, r]))
    for (const name of ['Washer bag', 'Steel plate kit']) {
      expect([rows[name].offers, rows[name].dataset, rows[name].answer], name).toEqual([[], null, PARTS_LISTED])
      expect(offerRecords(ws, model.items[rows[name].itemId]), name).toEqual([])
    }
    expect(['Washer M6', 'Steel plate 4mm', 'Steel frame', 'Spacer 6mm'].map((n) => [rows[n].offers[0]?.basis, rows[n].partsListed])).toEqual([['kind', false], ['material', false], ['material', false], ['kind', false]])
  })
})
