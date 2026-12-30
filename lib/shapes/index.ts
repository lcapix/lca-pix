/**
 * V2 sprint, T8: a STEP file in, the volume of every body in it out, or a refusal in words. Nothing here looks at what the
 * part is made of: the file's own material notes are not read, and the person picks the material.
 */
import {
  ball, cone, cylinder, dist, ellipse, frame, fullKnots, hyperbola, len, line, mul, parabola, plane, polyline, pushed, ring, splineCurve,
  splineSurface, sub, turned, unit, type Curve, type Frame, type Surface, type V3,
} from './geometry'
import { isEnum, isRef, isTyped, Part21, ShapeRefusal, type Rec, type Typed, type Value } from './part21'
import { shellVolume, type Face, type Walk } from './solid'

export { isStep, ShapeRefusal } from './part21'
export { CHECK_WITHIN } from './solid'

/** The length units a person can say when the file has none, in millimeters. */
export const SAID_UNITS = { mm: 1, cm: 10, m: 1000, inch: 25.4 } as const
export type SaidUnit = keyof typeof SAID_UNITS
const UNIT_WORDS: [number, string][] = [[1, 'millimeters'], [10, 'centimeters'], [1000, 'meters'], [25.4, 'inches'], [304.8, 'feet'], [0.001, 'micrometers']]
export const unitWord = (mm: number): string => UNIT_WORDS.find(([k]) => Math.abs(k - mm) <= 1e-6 * k)?.[1] ?? `units of ${Number(mm.toPrecision(7))} mm`

export interface Body {
  /** What the file calls it, when it says. */
  name: string | null
  /** How many times it is placed. */
  copies: number
  /** One copy, in cubic millimeters. */
  volumeMm3: number
  /** The most either check was off, as a share of the volume. */
  checked: number
}
export interface Shape {
  bodies: Body[]
  /** Every body as placed, repeats included. */
  count: number
  volumeMm3: number
  /** The file's length unit in millimeters and in words, and who said it. */
  unitMm: number
  unit: string
  unitSaidBy: 'file' | 'person'
  schema: string
  description: string
  /** An assembly read body by body (ReadOptions.each): the bodies that gave no volume, and why. Never in the volume above. */
  unread?: Array<{ name: string | null; copies: number; why: string }>
}
export type Reading = { ok: true; shape: Shape } | { ok: false; needsUnit: true } | { ok: false; needsUnit?: false; why: string }

export interface ReadOptions {
  /** Said by the person, used only when the file has no unit. */
  unit?: SaidUnit
  /** Milliseconds allowed for the whole reading. */
  budgetMs?: number
  /** An assembly, where each body is a part of its own: one that cannot be measured is named and left out, not the whole
   *  file refused. Never for one part's own file, whose weight would then come out too light. */
  each?: boolean
}
export const MOST_BYTES = 40 * 1024 * 1024
export const BUDGET_MS = 25_000
const MOST_BODIES = 2000
const MOST_PLACED = 100_000

class NeedsUnit extends Error {}

export function readShape(buf: Buffer, opts: ReadOptions = {}): Reading {
  if (buf.length > MOST_BYTES) return { ok: false, why: `This file is larger than ${MOST_BYTES / 1024 / 1024} MB, more than is read here.` }
  return readShapeText(buf.toString('latin1'), opts)
}

/** Of an assembly, how long each body gets, and how long the ones that needed more get when the rest are done. */
const FIRST_MS = 300, AGAIN_MS = 2000
class BodyLate extends ShapeRefusal { constructor() { super('It has more faces than can be worked out in the time there is.') } }

/** The same, on the file's text (one character a byte): the browser reads its own large files with this, and sends none. */
export function readShapeText(text: string, opts: ReadOptions = {}): Reading {
  try {
    const clock = { until: Date.now() + (opts.budgetMs ?? BUDGET_MS), body: Infinity }
    const check = () => {
      const now = Date.now()
      if (now > clock.until && !(opts.each && clock.body !== Infinity)) throw new ShapeRefusal(`This file has more faces than can be worked out in ${Math.round((opts.budgetMs ?? BUDGET_MS) / 1000)} seconds. Export the part with less detail, or type its weight.`)
      if (now > clock.body) throw new BodyLate()
    }
    return { ok: true, shape: new Reader(new Part21(text, check), check, opts.unit ?? null).read(opts.each ? clock : null) }
  } catch (e) {
    if (e instanceof NeedsUnit) return { ok: false, needsUnit: true }
    if (e instanceof ShapeRefusal) return { ok: false, why: e.message }
    if (e instanceof RangeError) return { ok: false, why: 'This STEP file is damaged: its records point at one another without end.' }
    throw e
  }
}

const KINDS_IN_WORDS: Record<string, string> = {
  OFFSET_SURFACE: 'a face drawn as another face moved outwards', DEGENERATE_TOROIDAL_SURFACE: 'a ring thicker than its own hole', RECTANGULAR_COMPOSITE_SURFACE: 'a face patched from several others',
  OFFSET_CURVE_3D: 'an edge drawn as another edge moved sideways', COMPOSITE_CURVE: 'an edge patched from several others',
}
const words = (type: string) => KINDS_IN_WORDS[type] ?? type.toLowerCase().replaceAll('_', ' ')

const SOLIDS = ['MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS', 'FACETED_BREP']
const OTHER_SHAPES: [string, string][] = [
  ['SHELL_BASED_SURFACE_MODEL', 'This file holds faces only, not a closed body, so it has no volume. Export the part as a solid.'],
  ['FACE_BASED_SURFACE_MODEL', 'This file holds faces only, not a closed body, so it has no volume. Export the part as a solid.'],
  ['TESSELLATED_SOLID', 'This file holds small flat triangles, not the part\'s own faces. Export the part as a solid in STEP AP214 or AP242.'],
  ['TESSELLATED_SHAPE_REPRESENTATION', 'This file holds small flat triangles, not the part\'s own faces. Export the part as a solid in STEP AP214 or AP242.'],
  ['CSG_SOLID', 'This file describes the part as blocks added and cut, a kind that is not read here. Export it as a solid made of faces.'],
  ['GEOMETRIC_CURVE_SET', 'This file holds lines only, not a body, so it has no volume.'],
  ['EDGE_BASED_WIREFRAME_MODEL', 'This file holds lines only, not a body, so it has no volume.'],
]

/** A move: how the body's scale changes. A turn or a shift changes no volume. */
interface Placed { rep: number; scale: number }

class Reader {
  private unitSaidBy: 'file' | 'person' = 'file'
  private readonly points = new Map<number, V3>()
  private readonly curves = new Map<number, Curve>()
  private readonly surfaces = new Map<number, { surface: Surface; ball?: { frame: Frame; r: number } }>()
  /** Of the representation being read. */
  private angle = 1

  constructor(private readonly file: Part21, private readonly check: () => void, private readonly said: SaidUnit | null) {}

  read(clock: { until: number; body: number } | null): Shape {
    const { file } = this
    const solids = new Map<number, Rec>()
    for (const k of SOLIDS) for (const r of file.having(k)) solids.set(r.id, r)
    if (!solids.size) {
      for (const [k, why] of OTHER_SHAPES) if (file.having(k).length) throw new ShapeRefusal(why)
      throw new ShapeRefusal('This STEP file has no solid body in it, so there is no volume to read.')
    }
    if (solids.size > MOST_BODIES) throw new ShapeRefusal(`This file has more than ${MOST_BODIES.toLocaleString('en-US')} bodies, more than is read here. Export the part on its own.`)
    const { holds, times, names } = this.structure(solids)
    const bodies: Body[] = []
    const units = new Set<number>()
    let count = 0
    const all = [...solids.values()]
    const unread = new Map<number, { name: string | null; copies: number; why: string }>()
    const measure = (solid: Rec, i: number): boolean => {
      const placed = times.get(solid.id)
      if (!placed?.size) return true // in the file, and placed nowhere
      const rep = holds.get(solid.id)
      const unitMm = this.unitOf(rep)
      units.add(unitMm)
      let own: ReturnType<Reader['body']>
      try { own = this.body(solid) } catch (e) {
        if (clock && e instanceof ShapeRefusal) {
          unread.set(i, { name: names.get(solid.id) ?? null, copies: [...placed.values()].reduce((n, c) => n + c, 0), why: e.message })
          return !(e instanceof BodyLate)
        }
        if (e instanceof ShapeRefusal && all.length > 1) throw new ShapeRefusal(`Body ${i + 1} of ${all.length}${names.get(solid.id) ? ` (${names.get(solid.id)})` : ''}: ${e.message}`)
        throw e
      }
      unread.delete(i)
      for (const [scale, copies] of placed) {
        count += copies
        bodies.push({ name: names.get(solid.id) ?? null, copies, volumeMm3: own.volume * (unitMm * scale) ** 3, checked: own.checked })
      }
      return true
    }
    const late: number[] = []
    for (const [i, solid] of all.entries()) {
      if (clock) clock.body = Date.now() + (Date.now() > clock.until ? 0 : FIRST_MS)
      if (!measure(solid, i)) late.push(i)
    }
    for (const i of late) {
      if (Date.now() >= clock!.until) break
      clock!.body = Date.now() + AGAIN_MS
      measure(all[i], i)
    }
    if (!bodies.length && unread.size) throw new ShapeRefusal(`None of its ${unread.size} bodies gave a volume. ${[...unread.values()][0].why}`)
    if (!bodies.length) throw new ShapeRefusal('This STEP file has a body in it that is placed nowhere, so nothing says how many there are.')
    const unitMm = [...units][0]
    return {
      bodies, count, volumeMm3: bodies.reduce((n, b) => n + b.volumeMm3 * b.copies, 0), unitMm, unit: units.size > 1 ? [...units].map(unitWord).join(' and ') : unitWord(unitMm),
      unitSaidBy: this.unitSaidBy, schema: file.schema, description: file.description, ...(clock ? { unread: [...unread.values()] } : {}),
    }
  }

  // ── Which bodies, and how often each is placed ──

  /**
   * A body sits in a representation; a representation is placed in others, by a transform between the two or by a mapped
   * copy. Counting starts at the representations nothing else places, and walks down.
   */
  private structure(solids: Map<number, Rec>) {
    const { file } = this
    const holds = new Map<number, number>() // body -> its representation
    const inside = new Map<number, { child: number; scale: number }[]>() // representation -> what it places
    const placed = new Set<number>()
    const put = (parent: number, child: number, scale: number) => {
      if (parent === child) return
      const l = inside.get(parent)
      if (l) l.push({ child, scale }); else inside.set(parent, [{ child, scale }])
      placed.add(child)
    }
    const reps = new Map<number, Rec>()
    for (const k of [...file.kindsEnding('REPRESENTATION'), 'REPRESENTATION']) for (const r of file.having(k)) reps.set(r.id, r)
    const nested = new Map<number, { child: number; scale: number }[]>()
    for (const r of reps.values()) {
      const p = part(r, 'REPRESENTATION') ?? r.parts[0]
      const items = p.args.find((a) => Array.isArray(a)) as Value[] | undefined
      for (const it of items ?? []) {
        if (!isRef(it) || !file.has(it.ref)) continue
        if (solids.has(it.ref)) {
          if (r.parts.some((x) => x.type.includes('PRESENTATION_REPRESENTATION') || x.type.startsWith('DRAUGHTING') || x.type.startsWith('PRESENTATION'))) continue // a drawing's colours, not another copy
          if (!holds.has(it.ref)) holds.set(it.ref, r.id)
          continue
        }
        const item = file.get(it.ref)
        const m = part(item, 'MAPPED_ITEM')
        if (m) {
          const map = this.ref(m.args.find(isRef), item.id)
          const from = map.parts[0].args.filter(isRef)[1]
          const to = m.args.filter(isRef)[1]
          if (from && file.has(from.ref)) (nested.get(r.id) ?? nested.set(r.id, []).get(r.id)!).push({ child: from.ref, scale: to ? this.scaleOf(to.ref) : 1 })
        }
      }
    }
    for (const [parent, list] of nested) for (const { child, scale } of list) put(parent, child, scale)
    // The product a representation is shown by: assembly lines name products, moves name representations.
    const shownBy = new Map<number, number>() // representation -> product definition
    const shows = new Map<number, number>()
    for (const r of file.having('SHAPE_DEFINITION_REPRESENTATION')) {
      const [def, rep] = r.parts[0].args.filter(isRef)
      if (!def || !rep || !file.has(def.ref)) continue
      const pd = [...file.get(def.ref).parts[0].args].reverse().find(isRef)
      if (pd) { shownBy.set(rep.ref, pd.ref); if (!shows.has(pd.ref)) shows.set(pd.ref, rep.ref) }
    }
    // An assembly line: this product (the third part) holds that one (the fourth), once.
    const lines = new Map<number, { parent: number; child: number }>()
    for (const r of file.all('NEXT_ASSEMBLY_USAGE_OCCURRENCE')) {
      const [parent, child] = r.parts[0].args.filter(isRef)
      if (parent && child) lines.set(r.id, { parent: parent.ref, child: child.ref })
    }
    // A move tied to an assembly line. Programs differ in which of the two representations they write first, so the line decides.
    const lineOf = new Map<number, number>()
    for (const r of file.all('CONTEXT_DEPENDENT_SHAPE_REPRESENTATION')) {
      const [move, shape] = r.parts[0].args.filter(isRef)
      if (!move || !shape || !file.has(shape.ref)) continue
      const l = [...file.get(shape.ref).parts[0].args].reverse().find(isRef)
      if (l && lines.has(l.ref)) lineOf.set(move.ref, l.ref)
    }
    const same: [number, number][] = []
    for (const r of [...file.having('SHAPE_REPRESENTATION_RELATIONSHIP'), ...file.all('REPRESENTATION_RELATIONSHIP')]) {
      const base = part(r, 'REPRESENTATION_RELATIONSHIP') ?? r.parts[0]
      const [a, b] = base.args.filter(isRef)
      if (!a || !b) continue
      const how = part(r, 'REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION')?.args.find(isRef)
      if (!how) { same.push([a.ref, b.ref]); continue }
      const at = lineOf.get(r.id), l = at === undefined ? undefined : lines.get(at)
      const firstIsParent = l ? shownBy.get(a.ref) === l.parent || shownBy.get(b.ref) === l.child : [...solids.keys()].some((s) => holds.get(s) === b.ref)
      if (firstIsParent) put(a.ref, b.ref, this.scaleOf(how.ref)); else put(b.ref, a.ref, this.scaleOf(how.ref))
      if (at !== undefined) lines.delete(at)
    }
    // An assembly line whose move is written another way, or not at all, still places its product once.
    for (const l of lines.values()) {
      const parent = shows.get(l.parent), child = shows.get(l.child)
      if (parent !== undefined && child !== undefined && !nested.get(parent)?.length) put(parent, child, 1)
    }
    // Two representations of one product, tied without a move: the one the product points at stands for the one with the bodies.
    for (const [a, b] of same) {
      if (shownBy.has(b) && !shownBy.has(a)) put(b, a, 1)
      else put(a, b, 1)
    }
    for (const id of solids.keys()) if (!holds.has(id)) holds.set(id, 0)
    const times = new Map<number, Map<number, number>>()
    const held = new Map<number, number[]>()
    for (const [solid, rep] of holds) held.set(rep, [...(held.get(rep) ?? []), solid])
    let steps = 0
    const walk = (at: Placed, above: Set<number>) => {
      if (above.has(at.rep)) throw new ShapeRefusal('This STEP file is damaged: an assembly in it holds itself.')
      if (++steps > MOST_PLACED) throw new ShapeRefusal(`This assembly places more than ${MOST_PLACED.toLocaleString('en-US')} pieces, more than is counted here.`)
      for (const s of held.get(at.rep) ?? []) {
        const m = times.get(s) ?? times.set(s, new Map()).get(s)!
        const k = Number(at.scale.toPrecision(9))
        m.set(k, (m.get(k) ?? 0) + 1)
      }
      const next = new Set(above).add(at.rep)
      for (const c of inside.get(at.rep) ?? []) walk({ rep: c.child, scale: at.scale * c.scale }, next)
    }
    const starts = new Set([...held.keys(), ...inside.keys()].filter((r) => !placed.has(r)))
    if (!starts.size) throw new ShapeRefusal('This STEP file is damaged: an assembly in it holds itself.')
    for (const r of starts) walk({ rep: r, scale: 1 }, new Set())
    return { holds, times, names: this.names(solids, holds, same) }
  }

  /** How much a move enlarges: 1 for a plain turn and shift. */
  private scaleOf(id: number): number {
    const r = this.file.get(id)
    const op = r.parts.find((p) => p.type.startsWith('CARTESIAN_TRANSFORMATION_OPERATOR'))
    if (!op) return 1
    const k = r.parts.flatMap((p) => p.args).find((a): a is number => typeof a === 'number')
    if (k !== undefined && !(k > 0)) throw new ShapeRefusal('This STEP file is damaged: it places a body at no size.')
    return k ?? 1
  }

  /** A body's name: its own, or its product's. */
  private names(solids: Map<number, Rec>, holds: Map<number, number>, same: [number, number][]): Map<number, string> {
    const { file } = this
    const product = new Map<number, string>()
    for (const r of file.having('SHAPE_DEFINITION_REPRESENTATION')) {
      try {
        const [def, rep] = r.parts[0].args.filter(isRef)
        if (!def || !rep) continue
        const pd = this.ref(this.ref(def, r.id).parts[0].args.find(isRef), r.id)
        if (pd.parts[0].type !== 'PRODUCT_DEFINITION' && pd.parts[0].type !== 'PRODUCT_DEFINITION_WITH_ASSOCIATED_DOCUMENTS') continue
        const formation = this.ref(pd.parts[0].args.find(isRef), pd.id)
        const p = this.ref(formation.parts[0].args.find(isRef), formation.id)
        const name = [p.parts[0].args[1], p.parts[0].args[0]].find((x): x is string => typeof x === 'string' && !!x.trim())
        if (name) product.set(rep.ref, tidy(name))
      } catch (e) { if (!(e instanceof ShapeRefusal)) throw e } // a name is a help, not a need
    }
    for (const [a, b] of same) { const n = product.get(a) ?? product.get(b); if (n) { product.set(a, product.get(a) ?? n); product.set(b, product.get(b) ?? n) } }
    const out = new Map<number, string>()
    const perRep = new Map<number, number>()
    for (const rep of holds.values()) perRep.set(rep, (perRep.get(rep) ?? 0) + 1)
    for (const [id, rec] of solids) {
      const rep = holds.get(id)!, of = product.get(rep)
      const own = rec.parts.map((p) => p.args[0]).find((x): x is string => typeof x === 'string' && !!x.trim() && x.trim().toUpperCase() !== 'NONE')
      const name = of && (perRep.get(rep) ?? 0) < 2 ? of : own ? tidy(own) : of
      if (name) out.set(id, name)
    }
    return out
  }

  // ── Units ──

  /** The representation's length unit in millimeters; its angle unit is kept for cones and arcs. */
  private unitOf(rep: number | undefined): number {
    let mm: number | null = null
    this.angle = 1
    const context = rep ? this.file.get(rep).parts.flatMap((p) => p.args).filter(isRef).map((r) => r.ref).filter((id) => this.file.has(id)).map((id) => this.file.get(id)).find((r) => r.parts.some((p) => p.type.endsWith('_CONTEXT') || p.type === 'GLOBAL_UNIT_ASSIGNED_CONTEXT')) : undefined
    const assigned = context ? part(context, 'GLOBAL_UNIT_ASSIGNED_CONTEXT') : this.file.having('GLOBAL_UNIT_ASSIGNED_CONTEXT').map((r) => part(r, 'GLOBAL_UNIT_ASSIGNED_CONTEXT'))[0]
    for (const u of (assigned?.args[0] as Value[] | undefined) ?? []) {
      if (!isRef(u)) continue
      const rec = this.file.get(u.ref)
      if (part(rec, 'LENGTH_UNIT')) mm = this.size(rec, 'METRE', 0) * 1000
      if (part(rec, 'PLANE_ANGLE_UNIT')) this.angle = this.size(rec, 'RADIAN', 0)
    }
    if (mm === null) {
      if (!this.said) throw new NeedsUnit()
      this.unitSaidBy = 'person'
      return SAID_UNITS[this.said]
    }
    if (!(mm > 0) || !Number.isFinite(mm)) throw new ShapeRefusal('This STEP file is damaged: its unit of length is not a length.')
    return mm
  }

  /** A unit as a number of its base: meters, or radians. */
  private size(rec: Rec, si: string, depth: number): number {
    if (depth > 6) throw new ShapeRefusal('This STEP file is damaged: a unit in it is defined by itself.')
    const s = part(rec, 'SI_UNIT')
    if (s) {
      const names = s.args.filter(isEnum).map((e) => e.is)
      if (names[names.length - 1] !== si) throw new ShapeRefusal(`This STEP file measures ${si === 'METRE' ? 'length' : 'angles'} in a unit that is not read here (${names.join(' ').toLowerCase()}).`)
      if (names.length < 2) return 1
      const k = PREFIX[names[0]]
      if (k === undefined) throw new ShapeRefusal(`This STEP file measures length in a unit that is not read here (${names.join(' ').toLowerCase()}).`)
      return k
    }
    const c = part(rec, 'CONVERSION_BASED_UNIT')
    if (c) {
      const m = this.ref(c.args.find(isRef), rec.id)
      const measure = m.parts.map((p) => p.args.find(isTyped)).find(Boolean) as Typed | undefined
      const number = measure?.args.find((x): x is number => typeof x === 'number') ?? m.parts.flatMap((p) => p.args).find((x): x is number => typeof x === 'number')
      const base = m.parts.flatMap((p) => p.args).find(isRef)
      if (number !== undefined && base) return number * this.size(this.file.get(base.ref), si, depth + 1)
    }
    throw new ShapeRefusal('This STEP file has a unit that cannot be read.')
  }

  // ── One body ──

  private body(solid: Rec): { volume: number; checked: number } {
    const voids = part(solid, 'BREP_WITH_VOIDS')
    const outer = (part(solid, 'MANIFOLD_SOLID_BREP') ?? solid.parts[0]).args.find(isRef)
    const outside = this.shell(this.ref(outer, solid.id))
    if (outside.volume < 0 && outside.eitherPart) throw new ShapeRefusal('Its faces are written inside out, so which part of a round face is meant cannot be told.')
    let volume = Math.abs(outside.volume), checked = Math.max(outside.moved, outside.directions)
    const list = voids?.args.find((a) => Array.isArray(a)) as Value[] | undefined
    for (const v of list ?? []) {
      const hollow = this.shell(this.ref(isRef(v) ? v : undefined, solid.id))
      volume -= Math.abs(hollow.volume)
      checked = Math.max(checked, hollow.moved, hollow.directions)
    }
    if (!(volume > 0)) throw new ShapeRefusal('Its hollows are larger than the body itself.')
    return { volume, checked }
  }

  private shell(rec: Rec) {
    let r = rec, turn = true
    for (let n = 0; r.parts[0].type === 'ORIENTED_CLOSED_SHELL' && n < 4; n++) { if (this.no(r.parts[0].args)) turn = !turn; r = this.ref([...r.parts[0].args].reverse().find(isRef), r.id) }
    const p = r.parts[0]
    if (p.type === 'OPEN_SHELL') throw new ShapeRefusal('Its faces are written as an open skin, not a closed body, so it has no volume.')
    if (p.type !== 'CLOSED_SHELL') throw new ShapeRefusal(`Its skin is of a kind that is not read here (${words(p.type)}).`)
    const list = p.args.find((a) => Array.isArray(a)) as Value[] | undefined
    if (!list?.length) throw new ShapeRefusal('Its skin has no faces.')
    const uses = new Map<number, number[]>()
    const faces: Face[] = []
    for (const f of list) { this.check(); faces.push(this.face(this.ref(isRef(f) ? f : undefined, r.id), uses)) }
    // A closed body: each edge is shared by two faces, walked once each way.
    let odd = 0
    for (const u of uses.values()) if (u.length % 2 || u.reduce((n, x) => n + x, 0) !== 0) odd++
    if (odd) throw new ShapeRefusal(`Its faces do not close: ${odd.toLocaleString('en-US')} of its ${uses.size.toLocaleString('en-US')} edges ${odd === 1 ? 'does' : 'do'} not join two faces.`)
    const v = shellVolume(faces, this.check)
    return turn ? v : { ...v, volume: -v.volume }
  }

  private face(rec: Rec, uses: Map<number, number[]>): Face {
    let r = rec, flip = false
    for (let n = 0; r.parts[0].type === 'ORIENTED_FACE' && n < 4; n++) { if (this.no(r.parts[0].args)) flip = !flip; r = this.ref([...r.parts[0].args].reverse().find(isRef), r.id) }
    const p = r.parts[0]
    if (p.type !== 'ADVANCED_FACE' && p.type !== 'FACE_SURFACE') throw new ShapeRefusal(`It has a face of a kind that is not read here (${words(p.type)}).`)
    const bounds = p.args.find((a) => Array.isArray(a)) as Value[] | undefined
    const { surface, ball: round } = this.surface(this.ref(p.args.filter(isRef)[0], r.id))
    const loops: Walk[][] = []
    for (const b of bounds ?? []) {
      const bound = this.ref(isRef(b) ? b : undefined, r.id).parts[0]
      const walk = this.loop(this.ref(bound.args.find(isRef), r.id), surface)
      if (!walk.length) continue // a single point: a ball's or a cone's own tip
      const turned = this.no(bound.args) !== flip
      const way = turned ? walk.reverse().map((w) => ({ ...w, t0: w.t1, t1: w.t0, way: -w.way })) : walk
      for (const w of way) { const l = uses.get(w.edge); if (l) l.push(w.way); else uses.set(w.edge, [w.way]) }
      loops.push(way)
    }
    // Walked with the face's own outward side up, the face is on the left whichever way its surface faces.
    return { id: r.id, surface, ball: round, loops, sameSense: !this.no(p.args) !== flip }
  }

  private loop(rec: Rec, surface: Surface): (Walk & { way: number })[] {
    const p = rec.parts[0]
    if (p.type === 'VERTEX_LOOP') return []
    if (p.type === 'POLY_LOOP') {
      const pts = ((p.args.find((a) => Array.isArray(a)) as Value[] | undefined) ?? []).filter(isRef)
      if (surface.kind !== 'plane') throw new ShapeRefusal('It has a flat face written on a curved surface.')
      return pts.map((a, i) => {
        const b = pts[(i + 1) % pts.length], from = this.point(a.ref), to = this.point(b.ref), up = a.ref < b.ref
        // The same two points name the same edge, whichever face walks it.
        return { edge: -(Math.min(a.ref, b.ref) * 4_000_000 + Math.max(a.ref, b.ref)), curve: line(from, sub(to, from)), t0: 0, t1: 1, way: up ? 1 : -1 }
      }).filter((_, i) => pts[i].ref !== pts[(i + 1) % pts.length].ref)
    }
    if (p.type !== 'EDGE_LOOP') throw new ShapeRefusal(`It has a loop of a kind that is not read here (${words(p.type)}).`)
    const list = (p.args.find((a) => Array.isArray(a)) as Value[] | undefined) ?? []
    return list.map((x) => {
      const o = this.ref(isRef(x) ? x : undefined, rec.id)
      const refs = o.parts[0].args.filter(isRef)
      const edge = this.ref(refs[refs.length - 1], o.id)
      const w = this.edge(edge)
      return this.no(o.parts[0].args) ? { edge: edge.id, curve: w.curve, t0: w.t1, t1: w.t0, way: -1 } : { edge: edge.id, curve: w.curve, t0: w.t0, t1: w.t1, way: 1 }
    }).filter((w) => w.t0 !== w.t1)
  }

  private readonly edges = new Map<number, { curve: Curve; t0: number; t1: number }>()
  /** An edge: its curve from its first corner to its last. */
  private edge(rec: Rec): { curve: Curve; t0: number; t1: number } {
    const known = this.edges.get(rec.id)
    if (known) return known
    const p = rec.parts[0]
    if (p.type !== 'EDGE_CURVE') throw new ShapeRefusal(`It has an edge of a kind that is not read here (${words(p.type)}).`)
    const [a, b, c] = p.args.filter(isRef)
    if (!a || !b || !c) throw new ShapeRefusal(`This STEP file is damaged at record ${rec.id}.`)
    const from = this.corner(a.ref), to = this.corner(b.ref), curve = this.curve(this.ref(c, rec.id), 0)
    const forward = !this.no(p.args)
    const same = a.ref === b.ref || dist(from, to) <= 1e-9 * (len(from) + len(to))
    let t0 = curve.find(from), t1 = curve.find(to)
    const gap = Math.max(dist(curve.at(t0), from), dist(curve.at(t1), to))
    const reach = Math.max(dist(from, to), dist(curve.at((t0 + t1) / 2), from), 1e-9)
    if (gap > 0.02 * reach) throw new ShapeRefusal('It has an edge whose ends are not on its own line.')
    if (curve.period) {
      const T = curve.period
      if (same) t1 = forward ? t0 + T : t0 - T
      else if (forward) while (t1 <= t0) t1 += T
      else while (t1 >= t0) t1 -= T
      if (!same && Math.abs(t1 - t0) > T) t1 -= Math.sign(t1 - t0) * T
    } else if (same && curve.range && a.ref === b.ref) [t0, t1] = forward ? curve.range : [curve.range[1], curve.range[0]]
    const out = { curve, t0, t1 }
    this.edges.set(rec.id, out)
    return out
  }

  // ── Records to numbers ──

  private ref(v: Value | undefined, from: number): Rec {
    if (!isRef(v)) throw new ShapeRefusal(`This STEP file is damaged at record ${from}.`)
    return this.file.get(v.ref)
  }
  /** Whether a record's last flag says no. */
  private no(args: Value[]): boolean {
    for (let i = args.length - 1; i >= 0; i--) { const a = args[i]; if (isEnum(a)) return a.is === 'F' }
    return false
  }

  private corner(id: number): V3 {
    const p = this.file.get(id, false).parts[0]
    if (p.type !== 'VERTEX_POINT') throw new ShapeRefusal(`This STEP file is damaged at record ${id}.`)
    const at = p.args.find(isRef)
    if (!at) throw new ShapeRefusal(`This STEP file is damaged at record ${id}.`)
    return this.point(at.ref)
  }
  private point(id: number): V3 {
    const known = this.points.get(id)
    if (known) return known
    const p = this.file.get(id, false).parts[0]
    const n = p.args.find((a) => Array.isArray(a)) as Value[] | undefined
    if (p.type !== 'CARTESIAN_POINT' || !n || n.length !== 3 || !n.every((x) => typeof x === 'number')) throw new ShapeRefusal(`This STEP file is damaged at record ${id}: a point is not three numbers.`)
    const v = n as V3
    this.points.set(id, v)
    return v
  }
  private direction(v: Value | undefined, from: number): V3 | null {
    if (!isRef(v)) return null
    const p = this.file.get(v.ref, false).parts[0]
    const n = p.args.find((a) => Array.isArray(a)) as Value[] | undefined
    if (p.type !== 'DIRECTION' || !n || n.length !== 3 || !n.every((x) => typeof x === 'number')) throw new ShapeRefusal(`This STEP file is damaged at record ${from}.`)
    return unit(n as V3)
  }
  private vector(id: number): V3 {
    const p = this.file.get(id, false).parts[0]
    const k = p.args.find((a): a is number => typeof a === 'number')
    const d = this.direction(p.args.find(isRef), id)
    if (p.type !== 'VECTOR' || !d || k === undefined) throw new ShapeRefusal(`This STEP file is damaged at record ${id}.`)
    return mul(d, k || 1)
  }
  /** A corner and axes. The arguments are name, corner, axis, first direction. */
  private place(v: Value | undefined, from: number): Frame {
    const r = this.ref(v, from)
    const p = r.parts[0]
    if (p.type !== 'AXIS2_PLACEMENT_3D' && p.type !== 'AXIS1_PLACEMENT') throw new ShapeRefusal(`This STEP file is damaged at record ${r.id}.`)
    return frame(this.point(this.ref(p.args[1], r.id).id), this.direction(p.args[2], r.id), p.type === 'AXIS1_PLACEMENT' ? null : this.direction(p.args[3], r.id))
  }
  private number(v: Value | undefined, from: number): number {
    if (isTyped(v)) return this.number(v.args[0], from)
    if (typeof v !== 'number') throw new ShapeRefusal(`This STEP file is damaged at record ${from}.`)
    return v
  }
  private numbers(v: Value | undefined, from: number): number[] {
    if (!Array.isArray(v)) throw new ShapeRefusal(`This STEP file is damaged at record ${from}.`)
    return v.map((x) => this.number(x, from))
  }

  private curve(r: Rec, depth: number): Curve {
    const known = this.curves.get(r.id)
    if (known) return known
    if (depth > 6) throw new ShapeRefusal('This STEP file is damaged: an edge in it is drawn from itself.')
    const c = this.makeCurve(r, depth)
    this.curves.set(r.id, c)
    return c
  }

  private makeCurve(r: Rec, depth: number): Curve {
    const p = r.parts.length === 1 ? r.parts[0] : null
    if (p) {
      const a = p.args
      switch (p.type) {
        case 'LINE': return line(this.point(this.ref(a[1], r.id).id), this.vector(this.ref(a[2], r.id).id))
        case 'CIRCLE': return ellipse(this.place(a[1], r.id), this.number(a[2], r.id), this.number(a[2], r.id))
        case 'ELLIPSE': return ellipse(this.place(a[1], r.id), this.number(a[2], r.id), this.number(a[3], r.id))
        case 'HYPERBOLA': return hyperbola(this.place(a[1], r.id), this.number(a[2], r.id), this.number(a[3], r.id))
        case 'PARABOLA': return parabola(this.place(a[1], r.id), this.number(a[2], r.id))
        case 'POLYLINE': return polyline((a[1] as Value[]).filter(isRef).map((x) => this.point(x.ref)))
        case 'SURFACE_CURVE': case 'SEAM_CURVE': case 'INTERSECTION_CURVE': return this.curve(this.ref(a[1], r.id), depth + 1)
        case 'TRIMMED_CURVE': return this.curve(this.ref(a[1], r.id), depth + 1)
      }
    }
    const s = this.spline(r, false)
    if (!s) throw new ShapeRefusal(`It has an edge of a kind that is not read here (${words(kindOf(r))}).`)
    const pts = (s.points as Value[]).map((x) => this.point(isRef(x) ? x.ref : -1))
    const n = s.degree[0]
    return splineCurve(n, pts, s.weights as number[] | null, s.knots[0] ? fullKnots(s.knots[0].values, s.knots[0].times, pts.length, n) : plainKnots(s.plain, pts.length, n))
  }

  private surface(r: Rec): { surface: Surface; ball?: { frame: Frame; r: number } } {
    const known = this.surfaces.get(r.id)
    if (known) return known
    const s = this.makeSurface(r)
    this.surfaces.set(r.id, s)
    return s
  }

  private makeSurface(r: Rec): { surface: Surface; ball?: { frame: Frame; r: number } } {
    const p = r.parts.length === 1 ? r.parts[0] : null
    if (p) {
      const a = p.args
      switch (p.type) {
        case 'PLANE': return { surface: plane(this.place(a[1], r.id)) }
        case 'CYLINDRICAL_SURFACE': return { surface: cylinder(this.place(a[1], r.id), this.number(a[2], r.id)) }
        case 'CONICAL_SURFACE': return { surface: cone(this.place(a[1], r.id), this.number(a[2], r.id), this.number(a[3], r.id) * this.angle) }
        case 'SPHERICAL_SURFACE': { const f = this.place(a[1], r.id), R = this.number(a[2], r.id); return { surface: ball(f, R), ball: { frame: f, r: R } } }
        case 'TOROIDAL_SURFACE': return { surface: ring(this.place(a[1], r.id), this.number(a[2], r.id), this.number(a[3], r.id)) }
        case 'SURFACE_OF_REVOLUTION': { const f = this.place(a[2], r.id); return { surface: turned({ o: f.o, z: f.z }, this.curve(this.ref(a[1], r.id), 0)) } }
        case 'SURFACE_OF_LINEAR_EXTRUSION': return { surface: pushed(this.curve(this.ref(a[1], r.id), 0), this.vector(this.ref(a[2], r.id).id)) }
        case 'RECTANGULAR_TRIMMED_SURFACE': return this.surface(this.ref(a[1], r.id))
      }
    }
    const s = this.spline(r, true)
    if (!s) throw new ShapeRefusal(`It has a face of a kind that is not read here (${words(kindOf(r))}).`)
    const rows = s.points as Value[][]
    if (rows.some((x) => !Array.isArray(x) || x.length !== rows[0].length) || rows[0].length < 2) throw new ShapeRefusal(`This STEP file is damaged at record ${r.id}.`)
    const pts = rows.map((row) => row.map((x) => this.point(isRef(x) ? x.ref : -1)))
    const [nu, nv] = s.degree
    const U = s.knots[0] ? fullKnots(s.knots[0].values, s.knots[0].times, pts.length, nu) : plainKnots(s.plain, pts.length, nu)
    const V = s.knots[1] ? fullKnots(s.knots[1].values, s.knots[1].times, pts[0].length, nv) : plainKnots(s.plain, pts[0].length, nv)
    return { surface: splineSurface(nu, nv, pts, s.weights as number[][] | null, U, V) }
  }

  /** The numbers of a B-spline, written as one record or as a combination of several. */
  private spline(r: Rec, surface: boolean) {
    const what = surface ? 'SURFACE' : 'CURVE'
    const kinds = [`B_SPLINE_${what}_WITH_KNOTS`, `UNIFORM_${what}`, `QUASI_UNIFORM_${what}`, `BEZIER_${what}`]
    const named = r.parts.find((p) => kinds.includes(p.type))
    const whole = r.parts.length === 1 ? named : undefined
    const base = whole ? { args: whole.args.slice(1) } : part(r, `B_SPLINE_${what}`)
    if (!base) return null
    const n = surface ? 2 : 1
    const degree = base.args.slice(0, n).map((x) => this.number(x, r.id))
    const points = base.args[n]
    if (!Array.isArray(points) || points.length < 2 || degree.some((d) => !Number.isInteger(d) || d < 1)) throw new ShapeRefusal(`This STEP file is damaged at record ${r.id}.`)
    const knots: ({ values: number[]; times: number[] } | null)[] = [null, null]
    const k = r.parts.find((p) => p.type === `B_SPLINE_${what}_WITH_KNOTS`)
    if (k) {
      const lists = k.args.slice(whole ? 1 + n + 1 : 0).filter((x) => Array.isArray(x)) as Value[][]
      const l = lists.map((x) => this.numbers(x, r.id))
      if (l.length !== 2 * n) throw new ShapeRefusal(`This STEP file is damaged at record ${r.id}.`)
      for (let i = 0; i < n; i++) knots[i] = { times: l[i], values: l[n + i] }
    }
    const rational = part(r, `RATIONAL_B_SPLINE_${what}`)
    const w = rational?.args.find((x) => Array.isArray(x)) as Value[] | undefined
    const weights = w ? (surface ? w.map((row) => this.numbers(row, r.id)) : this.numbers(w, r.id)) : null
    if (weights && (weights.length !== points.length || (surface && (weights as number[][]).some((row, i) => row.length !== (points[i] as Value[]).length)))) throw new ShapeRefusal(`This STEP file is damaged at record ${r.id}.`)
    return { degree, points: points as Value[] | Value[][], knots, weights, plain: named?.type ?? 'BEZIER' }
  }
}

const part = (r: Rec, type: string): Typed | undefined => r.parts.find((p) => p.type === type)
const kindOf = (r: Rec): string => r.parts.map((p) => p.type).find((t) => !['BOUNDED_CURVE', 'BOUNDED_SURFACE', 'CURVE', 'SURFACE', 'GEOMETRIC_REPRESENTATION_ITEM', 'REPRESENTATION_ITEM'].includes(t)) ?? r.parts[0].type
const tidy = (s: string): string => s.trim().slice(0, 120)
const PREFIX: Record<string, number> = { KILO: 1e3, HECTO: 1e2, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 0.001, MICRO: 1e-6, NANO: 1e-9 }

/** The knots a B-spline has when the file leaves them out. */
function plainKnots(kind: string, points: number, degree: number): Float64Array {
  const n = points + degree + 1
  if (kind.startsWith('UNIFORM')) return Float64Array.from({ length: n }, (_, i) => i - degree)
  if (kind.startsWith('BEZIER')) {
    if ((points - 1) % degree) throw new ShapeRefusal('This STEP file is damaged: a curve in it has the wrong number of points.')
    return Float64Array.from({ length: n }, (_, i) => (i === 0 ? 0 : i === n - 1 ? (points - 1) / degree : Math.floor((i - 1) / degree)))
  }
  return Float64Array.from({ length: n }, (_, i) => Math.max(0, Math.min(points - degree, i - degree)))
}
