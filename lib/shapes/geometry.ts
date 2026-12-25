/**
 * V2 sprint, T8: the curves and surfaces a STEP file draws a solid with, each as a function of its own coordinates, and the
 * way back from a point on it to those coordinates. Plane, cylinder, cone, ball, ring, a curve turned round an axis, a curve
 * pushed along a line, and B-spline curves and surfaces, plain and rational.
 *
 * Lengths here are in the file's own unit; angles in radians.
 */
import { ShapeRefusal } from './part21'

export type V3 = [number, number, number]
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const len = (a: V3): number => Math.sqrt(dot(a, a))
export const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
export function unit(a: V3, what = 'a direction'): V3 {
  const l = len(a)
  if (!(l > 0) || !Number.isFinite(l)) throw new ShapeRefusal(`This STEP file is damaged: ${what} in it has no length.`)
  return mul(a, 1 / l)
}
export const TWO_PI = 2 * Math.PI

/** Where a shape stands: its corner and its three axes, square to one another. */
export interface Frame { o: V3; x: V3; y: V3; z: V3 }
export function frame(o: V3, z: V3 | null, ref: V3 | null): Frame {
  const zz = z ? unit(z) : [0, 0, 1] as V3
  let r: V3 = ref ?? (Math.abs(zz[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])
  let x = sub(r, mul(zz, dot(r, zz)))
  if (len(x) < 1e-9 * (len(r) || 1)) { r = Math.abs(zz[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; x = sub(r, mul(zz, dot(r, zz))) }
  x = unit(x)
  return { o, x, y: cross(zz, x), z: zz }
}
const local = (f: Frame, p: V3): V3 => { const d = sub(p, f.o); return [dot(d, f.x), dot(d, f.y), dot(d, f.z)] }

// ── Curves ──

export interface Curve {
  /** The point at t, and how it moves with t. */
  at(t: number): V3
  d(t: number): V3
  /** The t of a point on the curve, near a guess when there is one. */
  find(p: V3): number
  /** The span t goes round in, for a closed curve; 0 for an open one. */
  period: number
  /** Where the curve's own range ends, when it has one. */
  range: [number, number] | null
  /** Where the curve is pieced together: the sums are done piece by piece. */
  breaks: number[]
  /** A straight line needs few points; a circle more. */
  kind: 'line' | 'round' | 'spline' | 'other'
}

export function line(p: V3, d: V3): Curve {
  const l2 = dot(d, d)
  if (!(l2 > 0)) throw new ShapeRefusal('This STEP file is damaged: a line in it has no direction.')
  return { at: (t) => add(p, mul(d, t)), d: () => d, find: (q) => dot(sub(q, p), d) / l2, period: 0, range: null, breaks: [], kind: 'line' }
}

export function ellipse(f: Frame, a: number, b: number): Curve {
  if (!(a > 0) || !(b > 0)) throw new ShapeRefusal('This STEP file is damaged: a circle in it has no size.')
  return {
    at: (t) => add(f.o, add(mul(f.x, a * Math.cos(t)), mul(f.y, b * Math.sin(t)))),
    d: (t) => add(mul(f.x, -a * Math.sin(t)), mul(f.y, b * Math.cos(t))),
    find: (p) => { const [x, y] = local(f, p); return Math.atan2(y / b, x / a) },
    period: TWO_PI, range: null, breaks: [], kind: 'round',
  }
}

/** z along the axis, x to the side: a hyperbola (a cosh t, b sinh t) or a parabola (f t^2, 2 f t). */
export function hyperbola(f: Frame, a: number, b: number): Curve {
  return {
    at: (t) => add(f.o, add(mul(f.x, a * Math.cosh(t)), mul(f.y, b * Math.sinh(t)))),
    d: (t) => add(mul(f.x, a * Math.sinh(t)), mul(f.y, b * Math.cosh(t))),
    find: (p) => Math.asinh(local(f, p)[1] / b), period: 0, range: null, breaks: [], kind: 'other',
  }
}
export function parabola(f: Frame, k: number): Curve {
  return {
    at: (t) => add(f.o, add(mul(f.x, k * t * t), mul(f.y, 2 * k * t))),
    d: (t) => add(mul(f.x, 2 * k * t), mul(f.y, 2 * k)),
    find: (p) => local(f, p)[1] / (2 * k), period: 0, range: null, breaks: [], kind: 'other',
  }
}

/** The knots written out in full, checked: rising, and as many as the points and the degree need. */
export function fullKnots(values: number[], times: number[], points: number, degree: number): Float64Array {
  if (values.length !== times.length) throw new ShapeRefusal('This STEP file is damaged: a B-spline\'s knots do not match.')
  const out: number[] = []
  for (let i = 0; i < values.length; i++) {
    if (i && !(values[i] > values[i - 1])) throw new ShapeRefusal('This STEP file is damaged: a B-spline\'s knots do not rise.')
    if (!Number.isInteger(times[i]) || times[i] < 1 || times[i] > degree + 1) throw new ShapeRefusal('This STEP file is damaged: a B-spline\'s knots do not match.')
    for (let k = 0; k < times[i]; k++) out.push(values[i])
  }
  if (out.length !== points + degree + 1) throw new ShapeRefusal('This STEP file is damaged: a B-spline has the wrong number of knots.')
  return Float64Array.from(out)
}

const MOST_DEGREE = 25

/** The knot span t falls in, by halving. */
function spanOf(U: Float64Array, n: number, p: number, t: number): number {
  if (t >= U[n + 1]) { let i = n; while (i > p && U[i] >= U[n + 1]) i--; return i }
  if (t <= U[p]) { let i = p; while (i < n && U[i + 1] <= U[p]) i++; return i }
  let lo = p, hi = n + 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (t < U[mid]) hi = mid; else lo = mid }
  return lo
}

/** The blending weights of the points that count at t, and how they change (the book's A2.3, first order). */
class Basis {
  readonly N: Float64Array
  readonly D: Float64Array
  span = 0
  private readonly left: Float64Array
  private readonly right: Float64Array
  private readonly nd: Float64Array
  constructor(readonly U: Float64Array, readonly n: number, readonly p: number) {
    if (p < 1 || p > MOST_DEGREE) throw new ShapeRefusal('This STEP file holds a B-spline of a degree that is not read here.')
    this.N = new Float64Array(p + 1); this.D = new Float64Array(p + 1)
    this.left = new Float64Array(p + 1); this.right = new Float64Array(p + 1)
    this.nd = new Float64Array((p + 1) * (p + 1))
  }
  set(t: number): void {
    const { U, p, N, D, left, right, nd } = this, w = p + 1
    const i = this.span = spanOf(U, this.n, p, t)
    nd[0] = 1
    for (let j = 1; j <= p; j++) {
      left[j] = t - U[i + 1 - j]; right[j] = U[i + j] - t
      let saved = 0
      for (let r = 0; r < j; r++) {
        nd[j * w + r] = right[r + 1] + left[j - r]
        const tmp = nd[r * w + j - 1] / nd[j * w + r]
        nd[r * w + j] = saved + right[r + 1] * tmp
        saved = left[j - r] * tmp
      }
      nd[j * w + j] = saved
    }
    for (let j = 0; j <= p; j++) N[j] = nd[j * w + p]
    for (let r = 0; r <= p; r++) {
      const a = r > 0 ? nd[(r - 1) * w + p - 1] / nd[p * w + r - 1] : 0
      const b = r < p ? nd[r * w + p - 1] / nd[p * w + r] : 0
      D[r] = p * (a - b)
    }
  }
}

const distinct = (U: Float64Array, from: number, to: number): number[] => {
  const out: number[] = []
  for (const u of U) if (u >= from && u <= to && (!out.length || u > out[out.length - 1])) out.push(u)
  return out
}

/** A curve's nearest t to a point: the closest of many samples, then Newton's steps. */
function nearest(c: { at(t: number): V3; d(t: number): V3 }, a: number, b: number, samples: number, p: V3): number {
  let best = a, bd = Infinity
  for (let i = 0; i <= samples; i++) { const t = a + (b - a) * i / samples, d = dist(c.at(t), p); if (d < bd) { bd = d; best = t } }
  const h = (b - a) / samples
  let lo = Math.max(a, best - h), hi = Math.min(b, best + h), t = best
  for (let k = 0; k < 60; k++) {
    const r = sub(c.at(t), p), d = c.d(t), g = dot(r, d), s = dot(d, d)
    if (g > 0) hi = t; else lo = t
    let next = s > 0 ? t - g / s : (lo + hi) / 2
    if (!(next > lo && next < hi)) next = g === 0 ? t : (lo + hi) / 2
    if (Math.abs(next - t) <= 1e-15 * (Math.abs(b) + Math.abs(a) + (b - a)) || hi - lo <= 1e-15 * (b - a)) { t = next; break }
    t = next
  }
  // The end of the range is the answer when it is at least as near.
  for (const e of [a, b]) if (dist(c.at(e), p) <= dist(c.at(t), p) + 1e-14 * (1 + len(p))) t = e
  return t
}

export function splineCurve(degree: number, points: V3[], weights: number[] | null, U: Float64Array): Curve {
  const n = points.length - 1, a = U[degree], b = U[n + 1]
  if (weights && weights.some((w) => !(w > 0))) throw new ShapeRefusal('This STEP file is damaged: a B-spline in it has a weight that is not more than zero.')
  const basis = new Basis(U, n, degree)
  let closed = false
  const value = (t: number): { s: V3; ds: V3 } => {
    basis.set(closed ? wrapInto(t, [a, b], b - a) : t < a ? a : t > b ? b : t)
    let x = 0, y = 0, z = 0, w = 0, dx = 0, dy = 0, dz = 0, dw = 0
    for (let j = 0; j <= degree; j++) {
      const i = basis.span - degree + j, P = points[i], k = weights ? weights[i] : 1, N = basis.N[j] * k, D = basis.D[j] * k
      x += N * P[0]; y += N * P[1]; z += N * P[2]; w += N
      dx += D * P[0]; dy += D * P[1]; dz += D * P[2]; dw += D
    }
    if (!weights) return { s: [x, y, z], ds: [dx, dy, dz] }
    const s: V3 = [x / w, y / w, z / w]
    return { s, ds: [(dx - dw * s[0]) / w, (dy - dw * s[1]) / w, (dz - dw * s[2]) / w] }
  }
  const breaks = distinct(U, a, b)
  const c = { at: (t: number) => value(t).s, d: (t: number) => value(t).ds }
  const size = points.reduce((m, p) => Math.max(m, dist(p, points[0])), 0)
  closed = dist(c.at(a), c.at(b)) <= 1e-7 * (size || 1)
  return { ...c, find: (p) => nearest(c, a, b, Math.max(32, 4 * breaks.length), p), period: closed ? b - a : 0, range: [a, b], breaks, kind: 'spline' }
}

export function polyline(points: V3[]): Curve {
  const U = Float64Array.from([0, ...points.map((_, i) => i), points.length - 1])
  return splineCurve(1, points, null, U)
}

// ── Surfaces ──

export interface Patch { s: V3; u: V3; v: V3 }
export interface Surface {
  kind: 'plane' | 'cylinder' | 'cone' | 'ball' | 'ring' | 'turned' | 'pushed' | 'spline'
  /** The point at (u, v), and how it moves with each. */
  at(u: number, v: number): Patch
  /** (u, v) of a point on the surface; near is where the last point was, for a surface found by steps. */
  find(p: V3, near: [number, number] | null): [number, number]
  periodU: number
  periodV: number
  /** The surface's own range, when it has one. */
  rangeU: [number, number] | null
  rangeV: [number, number] | null
  /** Where the surface is pieced together, and how many points a piece needs for its sums to be exact enough. */
  breaksU: number[]
  breaksV: number[]
  nodesU: number
  nodesV: number
  /** Lines of constant v (or u) that are one point: a ball's poles, a cone's tip. */
  tipsV: number[]
  tipsU: number[]
}
const none = { periodU: 0, periodV: 0, rangeU: null, rangeV: null, breaksU: [], breaksV: [], tipsV: [], tipsU: [] }

export function plane(f: Frame): Surface {
  return { ...none, kind: 'plane', nodesU: 2, nodesV: 2, at: (u, v) => ({ s: add(f.o, add(mul(f.x, u), mul(f.y, v))), u: f.x, v: f.y }), find: (p) => { const [x, y] = local(f, p); return [x, y] } }
}

export function cylinder(f: Frame, r: number): Surface {
  if (!(r > 0)) throw new ShapeRefusal('This STEP file is damaged: a cylinder in it has no radius.')
  return {
    ...none, kind: 'cylinder', periodU: TWO_PI, nodesU: 12, nodesV: 2,
    at: (u, v) => {
      const c = Math.cos(u), s = Math.sin(u), out = add(mul(f.x, c), mul(f.y, s))
      return { s: add(f.o, add(mul(out, r), mul(f.z, v))), u: mul(add(mul(f.x, -s), mul(f.y, c)), r), v: f.z }
    },
    find: (p) => { const [x, y, z] = local(f, p); return [Math.atan2(y, x), z] },
  }
}

export function cone(f: Frame, r: number, half: number): Surface {
  const k = Math.tan(half)
  if (!(r >= 0) || !(Math.abs(half) > 1e-12) || Math.abs(half) >= Math.PI / 2) throw new ShapeRefusal('This STEP file is damaged: a cone in it has no shape.')
  const tip = -r / k
  return {
    ...none, kind: 'cone', periodU: TWO_PI, nodesU: 12, nodesV: 3, tipsV: [tip],
    at: (u, v) => {
      const c = Math.cos(u), s = Math.sin(u), out = add(mul(f.x, c), mul(f.y, s)), R = r + v * k
      return { s: add(f.o, add(mul(out, R), mul(f.z, v))), u: mul(add(mul(f.x, -s), mul(f.y, c)), R), v: add(f.z, mul(out, k)) }
    },
    find: (p) => { const [x, y, z] = local(f, p); return [Math.atan2(y, x) + (r + z * k < 0 ? Math.PI : 0), z] },
  }
}

export function ball(f: Frame, r: number): Surface {
  if (!(r > 0)) throw new ShapeRefusal('This STEP file is damaged: a ball in it has no radius.')
  const q = Math.PI / 2
  return {
    ...none, kind: 'ball', periodU: TWO_PI, rangeV: [-q, q], breaksV: [-q, 0, q], nodesU: 12, nodesV: 12, tipsV: [-q, q],
    at: (u, v) => {
      const c = Math.cos(u), s = Math.sin(u), cv = Math.cos(v), sv = Math.sin(v), out = add(mul(f.x, c), mul(f.y, s))
      return { s: add(f.o, add(mul(out, r * cv), mul(f.z, r * sv))), u: mul(add(mul(f.x, -s), mul(f.y, c)), r * cv), v: add(mul(out, -r * sv), mul(f.z, r * cv)) }
    },
    find: (p) => { const [x, y, z] = local(f, p); return [Math.atan2(y, x), Math.atan2(z, Math.hypot(x, y))] },
  }
}

export function ring(f: Frame, R: number, r: number): Surface {
  if (!(R > 0) || !(r > 0)) throw new ShapeRefusal('This STEP file is damaged: a ring in it has no radius.')
  if (r >= R) throw new ShapeRefusal('It has a ring thicker than its own hole, a kind of face that is not read here.')
  const h = Math.PI / 2
  return {
    ...none, kind: 'ring', periodU: TWO_PI, periodV: TWO_PI, breaksV: [-2 * Math.PI, -3 * h, -Math.PI, -h, 0, h, Math.PI, 3 * h, 2 * Math.PI], nodesU: 12, nodesV: 10,
    at: (u, v) => {
      const c = Math.cos(u), s = Math.sin(u), cv = Math.cos(v), sv = Math.sin(v), out = add(mul(f.x, c), mul(f.y, s)), W = R + r * cv
      return { s: add(f.o, add(mul(out, W), mul(f.z, r * sv))), u: mul(add(mul(f.x, -s), mul(f.y, c)), W), v: add(mul(out, -r * sv), mul(f.z, r * cv)) }
    },
    find: (p) => { const [x, y, z] = local(f, p); return [Math.atan2(y, x), Math.atan2(z, Math.hypot(x, y) - R)] },
  }
}

/** A curve turned round an axis: u is the angle, v the curve's own t. */
export function turned(axis: { o: V3; z: V3 }, c: Curve): Surface {
  const f = frame(axis.o, axis.z, null)
  const spin = (p: V3, u: number): V3 => { const co = Math.cos(u), si = Math.sin(u); return add(add(mul(f.x, p[0] * co - p[1] * si), mul(f.y, p[0] * si + p[1] * co)), mul(f.z, p[2])) }
  const dir = (d: V3): V3 => [dot(d, f.x), dot(d, f.y), dot(d, f.z)]
  // The curve as (how far from the axis, how high): a point is found on that flat picture first.
  const flat = { at: (t: number): V3 => { const p = local(f, c.at(t)); return [Math.hypot(p[0], p[1]), p[2], 0] }, d: (t: number): V3 => { const p = local(f, c.at(t)), d = dir(c.d(t)), r = Math.hypot(p[0], p[1]); return [r > 0 ? (p[0] * d[0] + p[1] * d[1]) / r : Math.hypot(d[0], d[1]), d[2], 0] } }
  const range = c.range ?? (c.period ? [0, c.period] as [number, number] : null)
  const tips: number[] = []
  if (range) for (const e of range) { const p = local(f, c.at(e)); if (Math.hypot(p[0], p[1]) <= 1e-9 * (1 + Math.abs(p[2]) + len(flat.d(e)))) tips.push(e) }
  return {
    ...none, kind: 'turned', periodU: TWO_PI, periodV: c.period, rangeV: range, breaksV: c.kind === 'round' ? [0, 1, 2, 3, 4].map((k) => k * Math.PI / 2) : c.breaks, nodesU: 12, nodesV: c.kind === 'line' ? 3 : 10, tipsV: tips,
    at: (u, v) => {
      const t = c.period ? wrapInto(v, range!, c.period) : v
      const p = local(f, c.at(t)), d = dir(c.d(t)), s = spin(p, u)
      return { s: add(f.o, s), u: cross(f.z, s), v: spin(d, u) }
    },
    find: (p, near) => {
      const q = local(f, p), r = Math.hypot(q[0], q[1]), want: V3 = [r, q[2], 0]
      let v: number
      if (c.kind === 'line') { const a = c.at(0), d = c.d(0); v = closestOnTurnedLine(flat, want, near?.[1] ?? dot(sub(p, a), d) / dot(d, d)) }
      else if (range) v = nearest(flat, range[0], range[1], Math.max(48, 4 * c.breaks.length), want)
      else v = closestOnTurnedLine(flat, want, near?.[1] ?? c.find(p))
      const g = local(f, c.at(v))
      return [r > 0 && Math.hypot(g[0], g[1]) > 0 ? Math.atan2(q[1], q[0]) - Math.atan2(g[1], g[0]) : near?.[0] ?? 0, v]
    },
  }
}
function closestOnTurnedLine(c: { at(t: number): V3; d(t: number): V3 }, p: V3, t0: number): number {
  let t = t0
  for (let k = 0; k < 40; k++) { const r = sub(c.at(t), p), d = c.d(t), s = dot(d, d); if (!(s > 0)) break; const step = dot(r, d) / s; t -= step; if (Math.abs(step) <= 1e-14 * (1 + Math.abs(t))) break }
  return t
}
export const wrapInto = (x: number, range: [number, number], period: number): number => {
  if (x >= range[0] && x <= range[1]) return x
  const t = range[0] + ((x - range[0]) % period + period) % period
  return t > range[1] ? range[1] : t
}

/** A curve pushed along a line: u is the curve's own t, v how far along. */
export function pushed(c: Curve, along: V3): Surface {
  const l2 = dot(along, along)
  if (!(l2 > 0)) throw new ShapeRefusal('This STEP file is damaged: a pushed curve in it has no direction.')
  // The curve seen along the push: a point's place on it does not depend on how far along it is.
  const off = (p: V3): V3 => sub(p, mul(along, dot(p, along) / l2))
  const flat = { at: (t: number) => off(c.at(t)), d: (t: number) => off(c.d(t)) }
  const range = c.range ?? (c.period ? [0, c.period] as [number, number] : null)
  return {
    ...none, kind: 'pushed', periodU: c.period, rangeU: range, breaksU: c.kind === 'round' ? [] : c.breaks, nodesU: 10, nodesV: 2,
    at: (u, v) => { const t = c.period && range ? wrapInto(u, range, c.period) : u; return { s: add(c.at(t), mul(along, v)), u: c.d(t), v: along } },
    find: (p, near) => {
      const q = off(p)
      const u = c.kind === 'line' ? dot(sub(q, flat.at(0)), flat.d(0)) / dot(flat.d(0), flat.d(0)) : range ? nearest(flat, range[0], range[1], Math.max(48, 4 * c.breaks.length), q) : closestOnTurnedLine(flat, q, near?.[0] ?? c.find(p))
      return [u, dot(sub(p, c.at(u)), along) / l2]
    },
  }
}

/** A B-spline surface. points[i][j]: i along u, j along v. */
export function splineSurface(pu: number, pv: number, points: V3[][], weights: number[][] | null, U: Float64Array, V: Float64Array): Surface {
  const nu = points.length - 1, nv = points[0].length - 1
  const w = nv + 1, count = (nu + 1) * w
  const net = new Float64Array(count * 4)
  let size = 0
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const P = points[i][j], k = weights ? weights[i][j] : 1, at = (i * w + j) * 4
    if (!(k > 0)) throw new ShapeRefusal('This STEP file is damaged: a B-spline in it has a weight that is not more than zero.')
    net[at] = P[0] * k; net[at + 1] = P[1] * k; net[at + 2] = P[2] * k; net[at + 3] = k
    size = Math.max(size, dist(P, points[0][0]))
  }
  const bu = new Basis(U, nu, pu), bv = new Basis(V, nv, pv)
  const ua = U[pu], ub = U[nu + 1], va = V[pv], vb = V[nv + 1]
  const tiny = 1e-7 * (size || 1)
  const gap = (a: [number, number], b: [number, number]) => dist(points[a[0]][a[1]], points[b[0]][b[1]])
  const all = (n: number, f: (k: number) => boolean) => { for (let k = 0; k <= n; k++) if (!f(k)) return false; return true }
  const periodU = all(nv, (j) => gap([0, j], [nu, j]) <= tiny) ? ub - ua : 0
  const periodV = all(nu, (i) => gap([i, 0], [i, nv]) <= tiny) ? vb - va : 0
  const tipsV = [va, vb].filter((_, k) => all(nu, (i) => gap([0, k ? nv : 0], [i, k ? nv : 0]) <= tiny))
  const tipsU = [ua, ub].filter((_, k) => all(nv, (j) => gap([k ? nu : 0, 0], [k ? nu : 0, j]) <= tiny))
  const breaksU = distinct(U, ua, ub), breaksV = distinct(V, va, vb)
  // The row of points that counts at one u, blended once: the sums along v all use it.
  let atU = NaN
  const row = new Float64Array(w * 4), rowD = new Float64Array(w * 4)
  const blend = (u: number) => {
    if (u === atU) return
    atU = u
    bu.set(u)
    row.fill(0); rowD.fill(0)
    for (let a = 0; a <= pu; a++) {
      const base = (bu.span - pu + a) * w * 4, N = bu.N[a], D = bu.D[a]
      for (let k = 0; k < w * 4; k++) { row[k] += N * net[base + k]; rowD[k] += D * net[base + k] }
    }
  }
  const patch = (X: number, Y: number, Z: number, W: number, XU: number, YU: number, ZU: number, WU: number, XV: number, YV: number, ZV: number, WV: number): Patch => {
    if (!weights) return { s: [X, Y, Z], u: [XU, YU, ZU], v: [XV, YV, ZV] }
    const s: V3 = [X / W, Y / W, Z / W]
    return { s, u: [(XU - WU * s[0]) / W, (YU - WU * s[1]) / W, (ZU - WU * s[2]) / W], v: [(XV - WV * s[0]) / W, (YV - WV * s[1]) / W, (ZV - WV * s[2]) / W] }
  }
  const clampU = (u: number) => (periodU ? wrapInto(u, [ua, ub], periodU) : u < ua ? ua : u > ub ? ub : u)
  const clampV = (v: number) => (periodV ? wrapInto(v, [va, vb], periodV) : v < va ? va : v > vb ? vb : v)
  const at = (u0: number, v0: number): Patch => {
    blend(clampU(u0))
    bv.set(clampV(v0))
    let X = 0, Y = 0, Z = 0, W = 0, XU = 0, YU = 0, ZU = 0, WU = 0, XV = 0, YV = 0, ZV = 0, WV = 0
    for (let b = 0; b <= pv; b++) {
      const k = (bv.span - pv + b) * 4, N = bv.N[b], D = bv.D[b]
      X += N * row[k]; Y += N * row[k + 1]; Z += N * row[k + 2]; W += N * row[k + 3]
      XU += N * rowD[k]; YU += N * rowD[k + 1]; ZU += N * rowD[k + 2]; WU += N * rowD[k + 3]
      XV += D * row[k]; YV += D * row[k + 1]; ZV += D * row[k + 2]; WV += D * row[k + 3]
    }
    return patch(X, Y, Z, W, XU, YU, ZU, WU, XV, YV, ZV, WV)
  }
  // Without the row kept: for steps where u changes each time.
  const single = (u0: number, v0: number): Patch => {
    bu.set(clampU(u0)); bv.set(clampV(v0))
    let X = 0, Y = 0, Z = 0, W = 0, XU = 0, YU = 0, ZU = 0, WU = 0, XV = 0, YV = 0, ZV = 0, WV = 0
    for (let a = 0; a <= pu; a++) {
      const base = (bu.span - pu + a) * w
      let x = 0, y = 0, z = 0, q = 0, xv = 0, yv = 0, zv = 0, qv = 0
      for (let b = 0; b <= pv; b++) {
        const k = (base + bv.span - pv + b) * 4, N = bv.N[b], D = bv.D[b]
        x += N * net[k]; y += N * net[k + 1]; z += N * net[k + 2]; q += N * net[k + 3]
        xv += D * net[k]; yv += D * net[k + 1]; zv += D * net[k + 2]; qv += D * net[k + 3]
      }
      const N = bu.N[a], D = bu.D[a]
      X += N * x; Y += N * y; Z += N * z; W += N * q
      XU += D * x; YU += D * y; ZU += D * z; WU += D * q
      XV += N * xv; YV += N * yv; ZV += N * zv; WV += N * qv
    }
    return patch(X, Y, Z, W, XU, YU, ZU, WU, XV, YV, ZV, WV)
  }
  // A coarse net of points on the surface, made once: where a search starts when there is no near point.
  let coarse: { u: number; v: number; s: V3 }[] | null = null
  const grid = () => {
    if (coarse) return coarse
    coarse = []
    const us = samples(breaksU, 64), vs = samples(breaksV, 64)
    for (const u of us) for (const v of vs) coarse.push({ u, v, s: single(u, v).s })
    return coarse
  }
  const step = (p: V3, u: number, v: number): { u: number; v: number; d: number } => {
    let best = { u, v, d: Infinity }
    for (let k = 0; k < 40; k++) {
      const q = single(u, v), r = sub(q.s, p), d = len(r)
      if (d < best.d) best = { u, v, d }
      if (d <= 1e-12 * (size || 1)) break
      const a = dot(q.u, q.u), b = dot(q.u, q.v), c = dot(q.v, q.v), e = dot(r, q.u), f = dot(r, q.v)
      const det = a * c - b * b
      let du: number, dv: number
      if (det > 1e-14 * a * c && a > 0 && c > 0) { du = -(c * e - b * f) / det; dv = -(a * f - b * e) / det }
      else { du = a > 0 ? -e / a : 0; dv = c > 0 ? -f / c : 0 }
      const mu = (ub - ua) / 4, mv = (vb - va) / 4
      du = Math.max(-mu, Math.min(mu, du)); dv = Math.max(-mv, Math.min(mv, dv))
      let nu2 = u + du, nv2 = v + dv
      if (!periodU) nu2 = Math.max(ua, Math.min(ub, nu2))
      if (!periodV) nv2 = Math.max(va, Math.min(vb, nv2))
      // At the edge of the surface only the free direction moves.
      if (!periodU && (nu2 === ua || nu2 === ub) && nu2 === u && c > 0) nv2 = periodV ? v - f / c : Math.max(va, Math.min(vb, v - f / c))
      else if (!periodV && (nv2 === va || nv2 === vb) && nv2 === v && a > 0) nu2 = periodU ? u - e / a : Math.max(ua, Math.min(ub, u - e / a))
      if (Math.abs(nu2 - u) <= 1e-14 * (ub - ua) && Math.abs(nv2 - v) <= 1e-14 * (vb - va)) break
      u = nu2; v = nv2
    }
    return best
  }
  return {
    kind: 'spline', at, periodU, periodV, rangeU: [ua, ub], rangeV: [va, vb], breaksU, breaksV, nodesU: Math.min(12, weights ? pu + 5 : Math.ceil(1.5 * pu) + 1), nodesV: Math.min(12, weights ? pv + 5 : Math.ceil(1.5 * pv) + 1), tipsV, tipsU,
    find: (p, near) => {
      let best = near ? step(p, near[0], near[1]) : { u: 0, v: 0, d: Infinity }
      if (best.d > 1e-5 * (size || 1)) {
        const starts = grid().map((g) => ({ g, d: dist(g.s, p) })).sort((a, b) => a.d - b.d).slice(0, 6)
        for (const { g } of starts) { const r = step(p, g.u, g.v); if (r.d < best.d) best = r; if (best.d <= 1e-7 * (size || 1)) break }
      }
      return [best.u, best.v]
    },
  }
}

/** Points along a pieced range: a few in each piece, at most about `most` in all. */
function samples(breaks: number[], most: number): number[] {
  const pieces = breaks.length - 1
  const each = Math.max(1, Math.min(6, Math.floor(most / pieces)))
  const skip = Math.max(1, Math.ceil(pieces / most))
  const out: number[] = []
  for (let i = 0; i < pieces; i += skip) for (let k = 0; k < each; k++) out.push(breaks[i] + (breaks[Math.min(pieces, i + skip)] - breaks[i]) * (k / each))
  out.push(breaks[pieces])
  return out
}
