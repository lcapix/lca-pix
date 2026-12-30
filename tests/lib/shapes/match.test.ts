import { describe, expect, it } from 'vitest'
import { matchShapes, plain, type BodyIn, type FileIn, type PartIn } from '@/lib/shapes/match'

// Names and counts as the Mekanika FAB's parts list and its 3D file print them (CC-BY-SA-4.0, CERN-OHL-S-2.0); volumes in mm3.
const part = (itemId: string, name: string, quantity: string, code: string | null = null): PartIn => ({ itemId, name, code, quantity })
const body = (name: string | null, volumeMm3: string, copies = 1): BodyIn => ({ name, copies, volumeMm3 })
const file = (name: string, bodies: BodyIn[], unread: FileIn['unread'] = []): FileIn => ({ name, bodies, unread })

describe('a file of one part', () => {
  it('its name starts with the part\'s number: every body in it is that part', () => {
    const { matches } = matchShapes([part('a', 'Front plate', '2', '1111'), part('b', 'Rear plate', '1', '1112')], [file('1111_front_plate_v4.step', [body('Solid', '72000'), body('Insert', '700')])])
    expect(matches).toEqual([{ itemId: 'a', file: 0, bodies: [0, 1], pieces: 1, volumeMm3: '72700', sure: true, why: 'its file name starts with 1111' }])
  })
  it('a longer number is another part: 11110 is not 1111', () => { expect(matchShapes([part('a', 'Front plate', '2', '1111')], [file('11110.step', [body('x', '5')])]).matches).toEqual([]) })
  it('a body that could not be measured would leave it too light: refused, and said', () => {
    const r = matchShapes([part('a', 'Front plate', '2', '1111')], [file('1111.step', [body('Solid', '72000')], [{ name: 'Cover', copies: 1 }])])
    expect(r.matches).toEqual([])
    expect(r.notes[0]).toContain('1 of its 2 bodies could not be measured')
  })
})

it('two files that both look like one part: only one is weighed, so it is to be checked, and said', () => {
  const r = matchShapes([part('bar', 'Busbar Pair, Positive + Negative', '2', '4010')], [file('4010_busbar_negative.step', [body('Bar', '1902')]), file('4010_busbar_positive.step', [body('Bar', '1902')])])
  expect(r.matches).toHaveLength(1)
  expect(r.matches[0]).toMatchObject({ sure: false, volumeMm3: '1902' })
  expect(r.matches[0].why).toContain('4010_busbar_positive.step looks like it too')
  expect(r.notes[0]).toContain('if it is made of both')
})

describe('an assembly', () => {
  const rail = part('rail', 'Linear rail HGR20 (1500mm) - Docking', '6'), short = part('short', 'Linear Rail HGR20 (200mm)', '2')
  it('words in common and the same count; two lengths under one name are two parts, each one piece\'s own volume', () => {
    const { matches } = matchShapes([rail, short], [file('FAB.stp', [
      ...['', ' (1)', ' (2)', ' (3)', ' (4)', ' (5)'].map((n) => body(`Linear Rail HGR20R (parametric) v5${n}`, '426900')), body('Linear Rail HGR20R (parametric) v5 (6)', '56400', 2),
    ])])
    expect(matches.map((m) => [m.itemId, m.pieces, m.volumeMm3, m.sure])).toEqual([['rail', 6, '426900', false], ['short', 2, '56400', false]])
  })
  it('the same count without the words, or the words without the count, is no match; the nearest part is only named', () => {
    const r = matchShapes([part('b', 'Angle Bracket 6060', '46'), part('c', 'Timing belt', '50')], [file('FAB.stp', [body('Angle Bracket 6060 (Gubo)', '37300', 50), body('Pulley', '1000')])])
    expect(r.matches).toEqual([])
    expect(r.loose[0]).toMatchObject({ name: 'Angle Bracket 6060 (Gubo)', pieces: 50, maybe: 'b', named: true })
  })
  it('one in both says little: two words are not enough, three are', () => {
    const parts = [part('coupler', 'Flexible Shaft Coupler D30L40 - 12.7mm to 10mm', '1'), part('plate', 'CNC Fab - Steel Parts - Y gantry back plate', '1')]
    const r = matchShapes(parts, [file('FAB.stp', [body('Coupler 12.7mm Hole', '8800'), body('Gantry back plate v12', '757600')])])
    expect(r.matches.map((m) => [m.itemId, m.why])).toEqual([['plate', 'gantry, back, plate in both names, and 1 in both']])
  })
  it('a bought assembly is not weighed as if it were solid, even under its own name or number: a motor; and not a foot with its nut by words', () => {
    const parts = [part('m', 'Nema23 Stepper Motor 5A 6.35mm Shaft', '2', '3111'), part('f', 'Foot M12 + nut', '4')]
    expect(matchShapes(parts, [file('FAB.stp', [body('Nema 23 Stepper Motor v11', '14300', 2), body('Nema23 Stepper Motor 5A 6.35mm Shaft', '14300', 2), body('Nut M12', '900', 4)])]).matches).toEqual([])
    const own = matchShapes(parts, [file('3111_motor.step', [body('Solid', '80000')])])
    expect(own.matches).toEqual([])
    expect(own.notes[0]).toContain('many materials')
  })
  it('one that could not be measured still counts toward how many are placed', () => {
    const r = matchShapes([part('n', 'Lock Nut DIN985 M6', '14')], [file('FAB.stp', [body('DIN985 Nut M6 v3', '300', 13)], [{ name: 'DIN985 Nut M6 v3', copies: 1 }])])
    expect(r.matches[0]).toMatchObject({ itemId: 'n', pieces: 13, volumeMm3: '300' })
  })
  it('bodies with no name of their own come last, and are never guessed', () => {
    const r = matchShapes([part('b', 'Body panel', '1')], [file('FAB.stp', [body('Body12', '988100'), body('Knuckle Foot M12x60', '57600', 6)])])
    expect(r.loose.map((l) => [l.name, l.named, l.maybe])).toEqual([['Knuckle Foot M12x60', true, null], ['Body12', false, null]])
  })
})

it('a program\'s own endings go: copy numbers, versions, mirrors', () => { expect(['1410mm 6060 profile (2)', 'Gantry_V2 v25', 'M6x25 v4(Mirror)'].map(plain)).toEqual(['1410mm 6060 profile', 'Gantry', 'M6x25']) })
