/**
 * V2 sprint, T8: the volume a body's faces close in, by the divergence theorem. Each face is added up in its own coordinates
 * round its own edges (Green's theorem), so nothing is cut into small flat pieces first.
 *
 * What is added up for every face, with N the outward direction times area and S the point:
 *   the area; N itself (three sums); and S times N (nine sums).
 * For a body that is closed and read right:
 *   - N adds up to nothing, which is the same statement as "the volume does not change when the origin moves";
 *   - the volume worked along x, along y and along z is one number, and the six mixed sums are nothing.
 * The first alone would miss a whole round hole left out or turned inside out, since a full cylinder's N adds up to nothing
 * by itself. The second sees it. Edges are also counted: each must be shared by two faces, once each way, which sees a
 * missing ball. If any of the three fails, the body is refused in words: a wrong volume shown quietly is the worst answer.
 */
import { add, ball, cross, dist, dot, frame, len, sub, TWO_PI, type Curve, type Frame, type Surface, type V3 } from './geometry'
import { ShapeRefusal } from './part21'

/** An edge as a loop walks it: the curve, from t0 to t1. */
export interface Walk { edge: number; curve: Curve; t0: number; t1: number }
export interface Face { id: number; surface: Surface; /** Set for a ball, whose poles are placed clear of the edges. */ ball?: { frame: Frame; r: number }; loops: Walk[][]; sameSense: boolean }

/** The most the two checks may be off, as a share of the volume. A part's weight is held to 5%. */
export const CHECK_WITHIN = 0.001
/** The most an edge may lie off its face, as a share of the body's length. */
const OFF_FACE = 0.0005

const GAUSS = new Map<number, { x: Float64Array; w: Float64Array }>()
/** The points and weights of Gauss's rule on [-1, 1], worked out once for each size. */
export function gauss(n: number): { x: Float64Array; w: Float64Array } {
  const known = GAUSS.get(n)
  if (known) return known
  const x = new Float64Array(n), w = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let t = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), d = 1
    for (let k = 0; k < 100; k++) {
      let a = 1, b = t
      for (let j = 2; j <= n; j++) { const c = ((2 * j - 1) * t * b - (j - 1) * a) / j; a = b; b = c }
      if (n === 1) { a = 1; b = t }
      d = n * (t * b - a) / (t * t - 1)
      const s = b / d
      t -= s
      if (Math.abs(s) < 1e-16) break
    }
    x[n - 1 - i] = t; w[n - 1 - i] = 2 / ((1 - t * t) * d * d)
  }
  const g = { x, w }
  GAUSS.set(n, g)
  return g
}

// area, N, and S_i N_j in rows.
const SUMS = 13
type Sums = Float64Array

interface Spot { u: number; v: number }

/** The pieces of [a, b], cut where the surface is pieced together (its breaks repeat when it is closed). */
function pieces(a: number, b: number, breaks: number[], period: number): number[] {
  const lo = Math.min(a, b), hi = Math.max(a, b), out = [lo]
  if (breaks.length) {
    const from = period ? Math.floor((lo - breaks[breaks.length - 1]) / period) : 0, to = period ? Math.ceil((hi - breaks[0]) / period) : 0
    for (let k = from; k <= to; k++) for (const x of breaks) { const y = x + k * period; if (y > out[out.length - 1] + 1e-12 * (1 + Math.abs(y)) && y < hi - 1e-12 * (1 + Math.abs(hi))) out.push(y) }
  }
  out.push(hi)
  return out
}

export class FaceSums {
  private readonly scale2: number
  private readonly scale3: number
  /** The farthest any edge was found off its face. */
  off = 0
  /** A face whose edges run against the side it says is out. Its own sums are still right: the edges decide them. */
  insideOut = false
  /** A face with edges on a ball or a ring: there the side it says is out decides which of two parts is meant. */
  eitherPart = false
  constructor(private readonly origin: V3, size: number, private readonly check: () => void) {
    this.scale2 = size * size
    this.scale3 = size * size * size
  }

  /** What one spot of the surface adds, times k. */
  private spot(out: Sums, s: Surface, u: number, v: number, k: number): void {
    const p = s.at(u, v), n = cross(p.u, p.v), S = sub(p.s, this.origin)
    out[0] += k * len(n)
    for (let j = 0; j < 3; j++) {
      out[1 + j] += k * n[j]
      out[4 + j] += k * S[0] * n[j]; out[7 + j] += k * S[1] * n[j]; out[10 + j] += k * S[2] * n[j]
    }
  }

  /** The sums along v from v0 to v, at one u. */
  private along(out: Sums, s: Surface, u: number, v0: number, v: number, k: number): void {
    if (v === v0) return
    const cut = pieces(v0, v, s.breaksV, s.periodV), g = gauss(s.nodesV), sign = v > v0 ? k : -k
    for (let i = 0; i + 1 < cut.length; i++) {
      const h = (cut[i + 1] - cut[i]) / 2, m = (cut[i + 1] + cut[i]) / 2
      for (let q = 0; q < g.x.length; q++) this.spot(out, s, u, m + h * g.x[q], sign * h * g.w[q])
    }
  }

  /** The whole of a closed surface: a ball or a ring with no edge. */
  private whole(s: Surface): Sums {
    const out = new Float64Array(SUMS)
    const [ua, ub] = s.rangeU ?? [0, s.periodU], [va, vb] = s.rangeV ?? [0, s.periodV]
    const cut = s.breaksU.length ? s.breaksU : [0, 1, 2, 3, 4].map((k) => ua + (ub - ua) * k / 4)
    const g = gauss(s.nodesU)
    for (let i = 0; i + 1 < cut.length; i++) {
      const h = (cut[i + 1] - cut[i]) / 2, m = (cut[i + 1] + cut[i]) / 2
      for (let q = 0; q < g.x.length; q++) this.along(out, s, m + h * g.x[q], va, vb, h * g.w[q])
    }
    return out
  }

  face(f: Face): Sums {
    this.check()
    let s = f.surface
    if (f.ball) s = ball(clearOf(f.ball.frame, f.loops), f.ball.r)
    // Walk every loop with the face on the left as the surface's own coordinates see it.
    const loops = f.sameSense ? f.loops : f.loops.map((l) => [...l].reverse().map((w) => ({ ...w, t0: w.t1, t1: w.t0 })))
    const sign = f.sameSense ? 1 : -1
    const closed = (s.periodU > 0 && s.periodV > 0) || (s.periodU > 0 && s.tipsV.length === 2)
    let out: Sums
    if (!loops.length) {
      if (!closed) throw new ShapeRefusal('It has a face with no edge, on a surface that goes on for ever.')
      out = this.whole(s)
    } else {
      let traced = loops.map((l) => this.trace(s, l))
      const around = (t: Traced[], k: 'u' | 'v') => t.some((x) => x.turns[k] !== 0)
      let turnedOver = 1
      if (around(traced, 'v') || (!around(traced, 'u') && !s.tipsV.length && cost(swapped(s), traced, true) < cost(s, traced, false))) {
        if (around(traced, 'u')) throw new ShapeRefusal('It has a face that winds round its surface both ways, a kind that is not read here.')
        s = swapped(s)
        traced = traced.map((t) => ({ ...t, turns: { u: t.turns.v, v: t.turns.u }, edges: t.edges.map((e) => ({ ...e, spots: e.spots.map((x) => ({ u: x.v, v: x.u })) })), gaps: t.gaps.map((g) => ({ u1: g.v1, u2: g.v2, v1: g.u1, v2: g.u2 })) }))
        turnedOver = -1
      }
      out = this.green(s, traced)
      out[0] *= turnedOver
      if (closed) this.eitherPart = true
      else if (out[0] < 0) this.insideOut = true
      // On a closed surface the inside of a loop is one of two parts. An area below nothing is the other one.
      if (closed && out[0] < 0) { const w = this.whole(s); for (let i = 0; i < SUMS; i++) out[i] += i ? turnedOver * w[i] : w[i] }
    }
    for (let i = 1; i < SUMS; i++) out[i] *= sign
    return out
  }

  /** Follows a loop on the surface: where each edge runs, joined up when the surface closes on itself. */
  private trace(s: Surface, loop: Walk[]): Traced {
    const edges: TracedEdge[] = [], gaps: Gap[] = []
    let last: Spot | null = null
    for (const w of loop) {
      const cut = panels(w)
      const spots: Spot[] = []
      let near: Spot | null = last
      for (let i = 0; i < cut.length; i++) {
        let q = this.locate(s, w.curve, cut[i], near)
        if (this.onTip(s, q.v)) {
          // On a tip every u is the same point, so u is read a little way in along the edge.
          const inside = i === 0 ? cut[0] + (cut[1] - cut[0]) * 1e-3 : cut[i] - (cut[i] - cut[i - 1]) * 1e-3
          const r = this.locate(s, w.curve, inside, near)
          q = { u: r.u, v: q.v }
        }
        spots.push(q)
        near = q
      }
      if (last) {
        const gap = this.jump(s, last, spots[0], spots[1])
        if (gap) {
          const move = gap.u2 - spots[0].u
          for (const q of spots) q.u += move
          gaps.push(gap)
        } else if (this.apart(s, last, spots[0])) throw new ShapeRefusal('It has a face whose edges do not meet.')
      }
      edges.push({ walk: w, cut, spots })
      last = spots[spots.length - 1]
    }
    const start = edges[0].spots[0], stop = last!
    // The end of the loop against its start: whole turns round a closed surface, or a jump on a tip.
    let end = stop
    const gap = this.jump(s, stop, start, edges[0].spots[1])
    if (gap) { gaps.push(gap); end = { u: gap.u2, v: gap.v2 } }
    const turns = { u: s.periodU ? Math.round((end.u - start.u) / s.periodU) : 0, v: s.periodV ? Math.round((end.v - start.v) / s.periodV) : 0 }
    if (!gap && this.apart(s, { u: end.u - turns.u * s.periodU, v: end.v - turns.v * s.periodV }, start)) throw new ShapeRefusal('It has a face whose edges do not close.')
    return { edges, gaps, turns }
  }

  private onTip(s: Surface, v: number): boolean {
    return s.tipsV.some((t) => Math.abs(v - t) <= 1e-6 * (1 + Math.abs(t)))
  }

  private apart(s: Surface, a: Spot, b: Spot): boolean {
    if (a.u === b.u && a.v === b.v) return false
    const p = s.at(a.u, a.v)
    return Math.abs(a.u - b.u) * len(p.u) + Math.abs(a.v - b.v) * len(p.v) > 0.01 * Math.sqrt(this.scale2)
  }

  /**
   * Two edges that meet on a tip: the loop crosses it from one u to another. The face is on the left, so a tip above the
   * face is crossed towards smaller u and a tip below it towards larger u; the same u again is a whole turn.
   */
  private jump(s: Surface, a: Spot, b: Spot, next: Spot): Gap | null {
    const tip = s.tipsV.find((t) => Math.abs(a.v - t) <= 1e-6 * (1 + Math.abs(t)) && Math.abs(b.v - t) <= 1e-6 * (1 + Math.abs(t)))
    if (tip === undefined) return null
    if (!s.periodU) return { u1: a.u, u2: b.u, v1: tip, v2: tip }
    const above = next.v < tip
    let d = ((b.u - a.u) % s.periodU + s.periodU) % s.periodU // up to a whole turn, towards larger u
    if (d < 1e-6 * s.periodU || s.periodU - d < 1e-6 * s.periodU) d = above ? 0 : s.periodU
    return { u1: a.u, u2: above ? a.u + d - s.periodU : a.u + d, v1: tip, v2: tip }
  }

  private locate(s: Surface, c: Curve, t: number, near: Spot | null): Spot {
    const p = c.at(t)
    const [u, v] = s.find(p, near ? [near.u, near.v] : null)
    const off = dist(s.at(u, v).s, p)
    if (off > this.off) this.off = off
    return { u: near ? closer(u, near.u, s.periodU) : u, v: near ? closer(v, near.v, s.periodV) : v }
  }

  /** The face's sums from its edges alone: minus the sum round the loop of (the sums along v from v0) times du. */
  private green(s: Surface, loops: Traced[]): Sums {
    const W = loops.reduce((n, l) => n + l.turns.u, 0)
    const vs = loops.flatMap((l) => l.edges.flatMap((e) => e.spots.map((q) => q.v)))
    const lo = Math.min(...vs), hi = Math.max(...vs)
    let v0: number
    if (W === 0) {
      const met = loops.flatMap((l) => l.gaps).find((g) => g.v1 === g.v2 && s.tipsV.includes(g.v1))
      v0 = met ? met.v1 : base(s, loops, lo, hi)
    } else {
      if (Math.abs(W) !== 1) throw new ShapeRefusal('It has a face that winds round its surface more than once, a kind that is not read here.')
      const tip = W > 0 ? s.tipsV.find((t) => t >= hi - 1e-9 * (1 + Math.abs(t))) : [...s.tipsV].reverse().find((t) => t <= lo + 1e-9 * (1 + Math.abs(t)))
      if (tip === undefined) throw new ShapeRefusal('It has a round face that is open at one end.')
      v0 = tip
    }
    const out = new Float64Array(SUMS)
    for (const l of loops) {
      for (const e of l.edges) {
        for (let i = 0; i + 1 < e.cut.length; i++) {
          const one = this.panel(s, e.walk.curve, e.cut[i], e.cut[i + 1], e.spots[i], e.spots[i + 1], v0)
          this.refine(out, s, e.walk.curve, e.cut[i], e.cut[i + 1], e.spots[i], e.spots[i + 1], v0, one, 0)
        }
      }
      for (const g of l.gaps) {
        if (g.v1 === v0 || g.u1 === g.u2) continue
        const n = Math.max(4, Math.ceil(Math.abs(g.u2 - g.u1) / (Math.PI / 2))), G = gauss(10)
        for (let i = 0; i < n; i++) {
          const a = g.u1 + (g.u2 - g.u1) * i / n, h = (g.u2 - g.u1) / n / 2
          for (let q = 0; q < 10; q++) this.along(out, s, a + h + h * G.x[q], v0, g.v1, -h * G.w[q])
        }
      }
    }
    return out
  }

  private panel(s: Surface, c: Curve, a: number, b: number, qa: Spot, qb: Spot, v0: number): Sums {
    const out = new Float64Array(SUMS), G = gauss(6), h = (b - a) / 2, m = (a + b) / 2
    // Along a cylinder's or a cone's own straight lines u stands still, and nothing is added.
    if (c.kind === 'line' && (s.kind === 'cylinder' || s.kind === 'cone')) return out
    for (let q = 0; q < 6; q++) {
      const t = m + h * G.x[q], p = c.at(t), k = (G.x[q] + 1) / 2
      const guess: [number, number] = [qa.u + (qb.u - qa.u) * k, qa.v + (qb.v - qa.v) * k]
      const [u0, w0] = s.find(p, guess)
      const u = closer(u0, guess[0], s.periodU), v = closer(w0, guess[1], s.periodV)
      const at = s.at(u, v), d = c.d(t)
      const off = dist(at.s, p)
      if (off > this.off) this.off = off
      const uu = dot(at.u, at.u), uv = dot(at.u, at.v), vv = dot(at.v, at.v), du = dot(d, at.u), dv = dot(d, at.v), det = uu * vv - uv * uv
      const move = det > 1e-14 * uu * vv ? (vv * du - uv * dv) / det : uu > 0 ? du / uu : 0
      if (Math.abs(move) * Math.sqrt(uu) <= 1e-13 * len(d)) continue
      this.along(out, s, u, v0, v, -h * G.w[q] * move)
    }
    return out
  }

  /** One stretch against its two halves: kept when they agree, else halved again. */
  private refine(out: Sums, s: Surface, c: Curve, a: number, b: number, qa: Spot, qb: Spot, v0: number, one: Sums, depth: number): void {
    if (s.kind === 'plane' && c.kind === 'line') { for (let i = 0; i < SUMS; i++) out[i] += one[i]; return }
    if (c.kind === 'line' && (s.kind === 'cylinder' || s.kind === 'cone')) return
    if (depth === 0) this.check()
    const m = (a + b) / 2
    const [u, v] = s.find(c.at(m), [(qa.u + qb.u) / 2, (qa.v + qb.v) / 2])
    const qm = { u: closer(u, (qa.u + qb.u) / 2, s.periodU), v: closer(v, (qa.v + qb.v) / 2, s.periodV) }
    const l = this.panel(s, c, a, m, qa, qm, v0), r = this.panel(s, c, m, b, qm, qb, v0)
    let fine = depth >= 7
    if (!fine) {
      fine = true
      for (let i = 0; i < SUMS && fine; i++) if (Math.abs(one[i] - l[i] - r[i]) > 1e-9 * (i < 4 ? this.scale2 : this.scale3)) fine = false
    }
    if (fine) { for (let i = 0; i < SUMS; i++) out[i] += l[i] + r[i]; return }
    this.refine(out, s, c, a, m, qa, qm, v0, l, depth + 1)
    this.refine(out, s, c, m, b, qm, qb, v0, r, depth + 1)
  }
}

interface TracedEdge { walk: Walk; cut: number[]; spots: Spot[] }
interface Gap { u1: number; u2: number; v1: number; v2: number }
interface Traced { edges: TracedEdge[]; gaps: Gap[]; turns: { u: number; v: number } }

const closer = (x: number, to: number, period: number): number => (period ? x + Math.round((to - x) / period) * period : x)

/** Where an edge is cut for its sums: quarter turns, a B-spline's own pieces taken a few at a time. */
function panels(w: Walk): number[] {
  const { curve: c, t0, t1 } = w
  if (t0 === t1) return [t0, t1]
  if (c.kind === 'line') return [t0, t1]
  if (c.kind === 'round') { const n = Math.max(1, Math.ceil(Math.abs(t1 - t0) / (Math.PI / 2) - 1e-9)); return Array.from({ length: n + 1 }, (_, i) => t0 + (t1 - t0) * i / n) }
  const cut = pieces(t0, t1, c.breaks, c.period)
  const every = Math.max(1, Math.floor((cut.length - 1) / 24)), out: number[] = []
  for (let i = 0; i < cut.length - 1; i += every) out.push(cut[i])
  out.push(cut[cut.length - 1])
  while (out.length < 5) { const more: number[] = []; for (let i = 0; i + 1 < out.length; i++) more.push(out[i], (out[i] + out[i + 1]) / 2); more.push(out[out.length - 1]); out.splice(0, out.length, ...more) }
  return t1 >= t0 ? out : out.reverse()
}

/** The same surface with its two coordinates changed about. */
function swapped(s: Surface): Surface {
  return {
    kind: s.kind, at: (u, v) => { const p = s.at(v, u); return { s: p.s, u: p.v, v: p.u } }, find: (p, near) => { const [u, v] = s.find(p, near ? [near[1], near[0]] : null); return [v, u] },
    periodU: s.periodV, periodV: s.periodU, rangeU: s.rangeV, rangeV: s.rangeU, breaksU: s.breaksV, breaksV: s.breaksU.length ? s.breaksU : s.periodU ? quarters : [], nodesU: s.nodesV, nodesV: s.nodesU, tipsV: s.tipsU, tipsU: s.tipsV,
  }
}
const quarters = [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2, TWO_PI]

/** Where the sums along v start: the line the most edges already run on, so the fewest sums are done. */
function base(s: Surface, loops: Traced[], lo: number, hi: number): number {
  if (s.kind === 'plane' || s.kind === 'cylinder' || s.kind === 'cone') return lo
  let best = lo, least = Infinity
  for (const v of [lo, hi, (lo + hi) / 2]) { const n = costFrom(s, loops, v, false); if (n < least) { least = n; best = v } }
  return best
}
function costFrom(s: Surface, loops: Traced[], v0: number, over: boolean): number {
  let n = 0
  for (const l of loops) for (const e of l.edges) for (let i = 0; i + 1 < e.spots.length; i++) {
    const a = e.spots[i], b = e.spots[i + 1], du = over ? b.v - a.v : b.u - a.u, v = over ? (a.u + b.u) / 2 : (a.v + b.v) / 2
    if (Math.abs(du) > 1e-9 && Math.abs(v - v0) > 1e-12) n += s.nodesV * (pieces(v0, v, s.breaksV, s.periodV).length - 1)
  }
  return n
}
function cost(s: Surface, loops: Traced[], over: boolean): number {
  if (s.kind !== 'spline' && s.kind !== 'turned' && s.kind !== 'pushed') return over ? 1 : 0
  if (over && s.tipsV.length) return Infinity
  const vs = loops.flatMap((l) => l.edges.flatMap((e) => e.spots.map((q) => (over ? q.u : q.v))))
  const lo = Math.min(...vs), hi = Math.max(...vs)
  return Math.min(costFrom(s, loops, lo, over), costFrom(s, loops, hi, over), costFrom(s, loops, (lo + hi) / 2, over))
}

/** A ball looks the same from every side, so its poles are put where no edge passes. */
function clearOf(f: Frame, loops: Walk[][]): Frame {
  const at: V3[] = []
  for (const l of loops) for (const w of l) for (let i = 0; i <= 12; i++) at.push(w.curve.at(w.t0 + (w.t1 - w.t0) * i / 12))
  if (!at.length) return f
  const dirs = at.map((p) => { const d = sub(p, f.o), l = len(d); return l > 0 ? [d[0] / l, d[1] / l, d[2] / l] as V3 : [0, 0, 0] as V3 })
  let best = f.z, most = -1
  const n = 60
  for (let i = 0; i < n; i++) {
    // Points spread evenly over half a ball.
    const z = 1 - (i + 0.5) / n, r = Math.sqrt(1 - z * z), a = i * Math.PI * (3 - Math.sqrt(5)), d: V3 = [r * Math.cos(a), r * Math.sin(a), z]
    const near = dirs.reduce((m, q) => Math.min(m, 1 - Math.abs(dot(q, d))), 2)
    if (near > most) { most = near; best = d }
  }
  return frame(f.o, best, null)
}

export interface BodyVolume {
  volume: number
  area: number
  /** How far the checks were off, as a share of the volume: moving the origin by the body's length, and x against y against z. */
  moved: number
  directions: number
  /** The farthest an edge was found off its face. */
  off: number
  /** A ball or a ring cut by edges is in it: turned inside out, such a body gives another volume, not the same below nothing. */
  eitherPart: boolean
}

/**
 * The volume one shell closes in, with its sign: below nothing when every face is written inside out.
 */
export function shellVolume(faces: Face[], check: () => void): BodyVolume {
  const ends: V3[] = []
  for (const f of faces) for (const l of f.loops) for (const w of l) ends.push(w.curve.at(w.t0), w.curve.at((w.t0 + w.t1) / 2))
  for (const f of faces) if (f.ball) for (const k of [-1, 1]) ends.push(add(f.ball.frame.o, [k * f.ball.r, k * f.ball.r, k * f.ball.r]))
  if (!ends.length) for (const f of faces) for (let i = 0; i < 8; i++) ends.push(f.surface.at(i, i).s)
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity]
  for (const p of ends) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]) }
  const size = dist(lo, hi)
  if (!(size > 0) || !Number.isFinite(size)) throw new ShapeRefusal('It has no size.')
  const mid: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2]
  const sums = new FaceSums(mid, size, check)
  const all = new Float64Array(SUMS)
  for (const f of faces) { const s = sums.face(f); all[0] += Math.abs(s[0]); for (let i = 1; i < SUMS; i++) all[i] += s[i] }
  if (!all.every(Number.isFinite)) throw new ShapeRefusal('Its faces do not add up to a number.')
  const v = [all[4], all[8], all[12]], volume = (v[0] + v[1] + v[2]) / 3, V = Math.abs(volume)
  if (sums.off > OFF_FACE * size) throw new ShapeRefusal(`One of its edges lies ${short(sums.off / size * 100)}% of the part's length away from its own face, so the faces cannot be trusted.`)
  if (!(V > 1e-12 * size * size * size)) throw new ShapeRefusal('Its faces close in no space, so it has no volume.')
  const moved = len([all[1], all[2], all[3]]) * size / 3 / V
  const mixed = Math.max(...[5, 6, 7, 9, 10, 11].map((i) => Math.abs(all[i])))
  const directions = Math.max(Math.abs(v[0] - v[1]), Math.abs(v[1] - v[2]), Math.abs(v[0] - v[2]), mixed) / V
  if (moved > CHECK_WITHIN) throw new ShapeRefusal(`Its faces do not close: the volume changes by ${short(moved * 100)}% when the starting point moves, and it must not.`)
  if (directions > CHECK_WITHIN) throw new ShapeRefusal(`Its faces do not close: the volume worked from the side and from above differ by ${short(directions * 100)}%, and they must be the same.`)
  if (sums.insideOut && sums.eitherPart) throw new ShapeRefusal('Some of its faces are written inside out, so which part of a round face is meant cannot be told.')
  return { volume, area: all[0], moved, directions, off: sums.off, eitherPart: sums.eitherPart }
}
const short = (n: number): string => (n >= 100 ? Math.round(n).toLocaleString('en-US') : Number(n.toPrecision(2)).toString())
