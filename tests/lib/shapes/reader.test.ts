/**
 * V2 sprint, T8: the STEP reader (lib/shapes) against answers worked another way. The simple shapes' volumes are formulas on
 * paper (scripts/shapes/paper.py, which shares no code with the app); the files were written by Open CASCADE from the same
 * sizes and say inside that they are made for a test (scripts/shapes/make-simple.py).
 *
 * The second half is the forced red: a file cut short, turned about, or changed so that it no longer closes must be
 * refused in words, never given a volume.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isStep, readShape, type Reading } from '@/lib/shapes'
import { cylinder, ellipse, frame, fullKnots, line, plane, splineSurface, type V3 } from '@/lib/shapes/geometry'
import { shellVolume } from '@/lib/shapes/solid'

const DIR = join(process.cwd(), 'tests/fixtures/shapes')
const file = (name: string) => readFileSync(join(DIR, `${name}.step`))
const text = (name: string) => file(name).toString('latin1')
const read = (s: string, opts = {}) => readShape(Buffer.from(s, 'latin1'), opts)
const paper = readFileSync(join(DIR, 'paper.tsv'), 'utf8').trim().split('\n').map((l) => l.split('\t'))
const volume = (r: Reading) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.shape }
const why = (r: Reading) => (r.ok ? `read as ${r.shape.volumeMm3} mm3` : r.needsUnit ? 'needs a unit' : r.why)

describe('volumes worked on paper', () => {
  it.each(paper.filter(([, v]) => v !== 'none'))('%s is %s mm3', (name, want, bodies) => {
    const s = volume(readShape(file(name)))
    expect(Math.abs(s.volumeMm3 / Number(want) - 1)).toBeLessThan(1e-6)
    expect(s.count).toBe(Number(bodies))
    for (const b of s.bodies) expect(b.checked).toBeLessThan(1e-5)
    expect(s.description).toContain('not a real part')
  })

  it('reads the unit the file is written in', () => {
    expect(volume(readShape(file('drilled-block-inch'))).unit).toBe('inches')
    expect(volume(readShape(file('drilled-block-metre'))).unit).toBe('metres')
    expect(volume(readShape(file('drilled-block-mm'))).unit).toBe('millimetres')
    expect(volume(readShape(file('drilled-block-mm'))).unitSaidBy).toBe('file')
  })

  it('counts each body as often as it is placed, by name', () => {
    const s = volume(readShape(file('plate-and-pins-mm')))
    expect(s.bodies.map((b) => [b.name, b.copies, b.volumeMm3.toFixed(3)])).toEqual([['Plate', 1, '24000.000'], ['Pin', 3, '565.487']])
  })

  it('counts the same when a program writes the assembly first and the part second', () => {
    // SolidWorks writes the two representations of a move the other way about from Open CASCADE.
    const s = volume(read(text('plate-and-pins-mm').replace(/REPRESENTATION_RELATIONSHIP\('','',(#\d+),(#\d+)\)/g, "REPRESENTATION_RELATIONSHIP('','',$2,$1)")))
    expect(s.bodies.map((b) => [b.name, b.copies])).toEqual([['Plate', 1], ['Pin', 3]])
  })

  it('knows a STEP file by its first bytes', () => {
    expect(isStep(file('block-mm'))).toBe(true)
    expect(isStep(Buffer.from('\r\n  ISO-10303-21;\r\nHEADER;'))).toBe(true)
    expect(isStep(Buffer.from('solid cube\nfacet normal 0 0 1'))).toBe(false)
    expect(isStep(Buffer.from('PK\u0003\u0004'))).toBe(false)
  })
})

describe('a point found again on a screw thread', () => {
  it('lands on its own turn, not the next one', () => {
    // A strip half a millimetre wide wound forty times round, a turn 0.7 mm above the last, as threads are written.
    const spans = 320, at = (i: number, r: number): V3 => [r * Math.cos(i * Math.PI / 4), r * Math.sin(i * Math.PI / 4), 0.7 * i / 8 + (2 - r)]
    const points = [2, 1.5].map((r) => Array.from({ length: spans + 3 }, (_, i) => at(i, r)))
    const inner = Array.from({ length: spans + 1 }, (_, i) => i / spans)
    const s = splineSurface(1, 3, points, null, fullKnots([0, 1], [2, 2], 2, 1), fullKnots(inner, inner.map((_, i) => (i === 0 || i === spans ? 4 : 1)), spans + 3, 3))
    for (let k = 1; k < 60; k++) {
      const u = (k * 0.37) % 1, v = (k * 0.618) % 1, [fu, fv] = s.find(s.at(u, v).s, null)
      expect(Math.abs(fu - u)).toBeLessThan(1e-7)
      expect(Math.abs(fv - v)).toBeLessThan(1e-7)
      // From a near point a few pieces away, too.
      expect(Math.abs(s.find(s.at(u, v).s, [u, Math.min(1, v + 0.004)])[1] - v)).toBeLessThan(1e-7)
    }
  })
})

describe('a file that must not be given a volume', () => {
  const noUnit = text('block-mm').replace(/\( LENGTH_UNIT\(\) NAMED_UNIT\(\*\) SI_UNIT\(\.MILLI\.,\.METRE\.\) \)/, "( NAMED_UNIT(*) RATIO_UNIT() SI_UNIT($,.STERADIAN.) )")

  it('asks for the unit when the file has none, and uses the one the person says', () => {
    expect(read(noUnit)).toEqual({ ok: false, needsUnit: true })
    const s = volume(read(noUnit, { unit: 'cm' }))
    expect(s.volumeMm3).toBeCloseTo(12_000_000, 3)
    expect(s.unitSaidBy).toBe('person')
    // A unit the person says never replaces the file's own.
    expect(volume(readShape(file('block-mm'), { unit: 'cm' })).volumeMm3).toBeCloseTo(12000, 6)
  })

  it('refuses a skin of faces that is not a solid', () => {
    expect(why(readShape(file('faces-only-mm')))).toBe('This file holds faces only, not a closed body, so it has no volume. Export the part as a solid.')
  })

  it('refuses a file cut short', () => {
    const t = text('drilled-block-mm')
    expect(why(read(t.slice(0, t.length - 40)))).toContain('cut short')
    expect(why(read(t.slice(0, 3000)))).toContain('cut short')
  })

  /** The faces of the body's shell, in the file's order. */
  const shell = (t: string) => { const m = /CLOSED_SHELL\('',\(([^)]*)\)\)/.exec(t)!; return { whole: m[0], faces: m[1].replace(/\s/g, '').split(',') } }
  const typeOf = (t: string, face: string) => { const f = new RegExp(`${face} = ADVANCED_FACE\\('',\\(([^)]*)\\),(#\\d+)`).exec(t)!; return new RegExp(`${f[2]} = (\\w+)`).exec(t)![1] }

  it('refuses a body with any one of its faces left out', () => {
    for (const name of ['drilled-block-mm', 'cone-mm', 'rounded-block-mm']) {
      const t = text(name), s = shell(t)
      expect(s.faces.length).toBeGreaterThan(2)
      for (const f of s.faces) expect(why(read(t.replace(s.whole, `CLOSED_SHELL('',(${s.faces.filter((x) => x !== f).join(',')}))`))), `${name} without ${f}`).toContain('do not close')
    }
  })

  const flagTurned = (name: string, type: string) => {
    const t = text(name), face = shell(t).faces.find((f) => typeOf(t, f) === type)!
    const line = new RegExp(`${face} = ADVANCED_FACE\\([^;]*;`).exec(t)![0]
    return { t, face, line, turned: t.replace(line, line.includes('.F.') ? line.replace('.F.', '.T.') : line.replace('.T.', '.F.')) }
  }

  it('refuses a round hole turned inside out', () => {
    // Its side and its edges' direction both turned: the hole would be added, not taken away.
    const { line, turned } = flagTurned('drilled-block-mm', 'CYLINDRICAL_SURFACE')
    let t = turned
    for (const b of /\(([^)]*)\)/.exec(line.slice(line.indexOf("('',") + 4))![1].split(',')) t = t.replace(new RegExp(`(${b.trim()} = FACE_(?:OUTER_)?BOUND\\('',#\\d+),\\.([TF])\\.`), (_, x, f) => `${x},.${f === 'T' ? 'F' : 'T'}.`)
    expect(why(read(t))).toContain('do not close')
  })

  it('takes the side of a face from its edges when its own flag disagrees, and refuses where that cannot settle it', () => {
    expect(volume(read(flagTurned('drilled-block-mm', 'CYLINDRICAL_SURFACE').turned)).volumeMm3).toBeCloseTo(22869.026645, 5)
    // On a ball the flag chooses between the corner and the rest of the ball.
    expect(why(read(flagTurned('ball-corner-mm', 'SPHERICAL_SURFACE').turned))).toContain('inside out')
  })

  it('sees a missing round face that the sum of the normals alone would pass', () => {
    // A tube 20 across, 16 inside, 50 long, handed over without its inner face: the normals still add up to nothing.
    const at = (z: number) => frame([0, 0, z], [0, 0, 1], [1, 0, 0])
    const round = (edge: number, r: number, z: number, way: 1 | -1) => [{ edge, curve: ellipse(at(z), r, r), t0: 0, t1: way * 2 * Math.PI }]
    const faces = [
      { id: 1, surface: plane(at(50)), loops: [round(1, 10, 50, 1), round(2, 8, 50, -1)], sameSense: true },
      { id: 2, surface: plane(at(0)), loops: [round(3, 10, 0, -1), round(4, 8, 0, 1)], sameSense: false },
      { id: 3, surface: cylinder(at(0), 10), loops: [[...round(3, 10, 0, 1), { edge: 5, curve: line([10, 0, 0], [0, 0, 1]), t0: 0, t1: 50 }, ...round(1, 10, 50, -1), { edge: 5, curve: line([10, 0, 0], [0, 0, 1]), t0: 50, t1: 0 }]], sameSense: true },
    ]
    expect(() => shellVolume(faces, () => {})).toThrow(/from the side and from above differ/)
    const inner = { id: 4, surface: cylinder(at(0), 8), loops: [round(4, 8, 0, -1), round(2, 8, 50, 1)], sameSense: false }
    expect(shellVolume([...faces, inner], () => {}).volume).toBeCloseTo(5654.866776, 5)
  })

  it('refuses a face moved off its edges', () => {
    const t = text('tube-mm'), r = /CYLINDRICAL_SURFACE\('',(#\d+),10\.\)/.exec(t)!
    expect(why(read(t.replace(r[0], `CYLINDRICAL_SURFACE('',${r[1]},10.5)`)))).toMatch(/away from its own face|do not/)
  })

  it('refuses a kind of face it cannot read, by name', () => {
    expect(why(read(text('sphere-mm').replace(/SPHERICAL_SURFACE\('',(#\d+),[\d.]+\)/, "OFFSET_SURFACE('',$1,1.,.F.)")))).toBe('It has a face of a kind that is not read here (a face drawn as another face moved outwards).')
  })

  it('refuses a damaged file in words', () => {
    const t = text('block-mm')
    expect(why(read('hello'))).toContain('not a STEP file')
    expect(why(read('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n'))).toContain('holds no shape')
    expect(why(read(t.replace(/#2 = /, '#1 = ')))).toContain('uses the number 1 twice')
    expect(why(read(t.replace(/(ADVANCED_FACE\('',\([^)]*\)),#\d+/, '$1,#999999')))).toContain('points to record 999999')
    expect(why(read(t.replace(/CLOSED_SHELL\('',\(/, `CLOSED_SHELL('',${'('.repeat(5000)}`)))).toMatch(/brackets|damaged|never closed/)
    expect(why(read(t.replace(/CARTESIAN_POINT\('',\([^)]*\)\)/g, "CARTESIAN_POINT('',(1.,2.))")))).toMatch(/damaged/)
  })

  it('refuses an assembly that holds itself', () => {
    const t = text('plate-and-pins-mm'), l = [...t.matchAll(/NEXT_ASSEMBLY_USAGE_OCCURRENCE\('\d+','[^']*','',(#\d+),(#\d+)/g)]
    const [top, pin] = [l[1][1], l[1][2]]
    expect(why(read(t.replace('ENDSEC;\nEND-ISO', `#90001 = NEXT_ASSEMBLY_USAGE_OCCURRENCE('9','loop','',${pin},${top},$);\nENDSEC;\nEND-ISO`)))).toContain('holds itself')
  })

  it('stops when its time is up', () => {
    expect(why(readShape(file('rounded-block-mm'), { budgetMs: -1 }))).toContain('more faces than can be worked out')
  })
})
