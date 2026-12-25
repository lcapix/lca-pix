/**
 * R9c: a formula for an amount, in a product's named amounts ("length*width*(1+scrap)"). Read by hand, one character at a
 * time, and worked out in exact decimals: nothing in it is ever run as code. A formula that cannot be worked out is refused
 * with the reason in words, and the amount saved before it stays.
 */
import Decimal from 'decimal.js'

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP })
type Dec = Decimal

export class FormulaError extends Error {}

/** The most characters a formula may have. */
export const FORMULA_MAX = 500
const DEPTH_MAX = 50
/** An amount is kept to nine places, as a recipe line's is. */
export const FORMULA_PLACES = 9
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/

const FUNCTIONS: Record<string, { args: [number, number]; run: (a: Dec[]) => Dec }> = {
  min: { args: [1, 20], run: (a) => a.reduce((x, y) => (y.lt(x) ? y : x)) },
  max: { args: [1, 20], run: (a) => a.reduce((x, y) => (y.gt(x) ? y : x)) },
  round: { args: [1, 1], run: ([x]) => x.toDecimalPlaces(0) },
  ceil: { args: [1, 1], run: ([x]) => x.ceil() },
  floor: { args: [1, 1], run: ([x]) => x.floor() },
  sqrt: { args: [1, 1], run: ([x]) => { if (x.isNegative()) throw new FormulaError('it takes the square root of a number below zero'); return x.sqrt() } },
}
export const FUNCTION_NAMES = Object.keys(FUNCTIONS)

/** Why a name cannot be a named amount; null when it can. */
export function nameProblem(name: string): string | null {
  if (!name) return 'give it a name'
  if (name.length > 40) return 'a name has at most 40 characters'
  if (!NAME.test(name)) return 'a name starts with a letter and has only letters, numbers and _ (no spaces)'
  if (Object.hasOwn(FUNCTIONS, name.toLowerCase())) return `${name} is already a function in formulas: pick another name`
  return null
}

/** What a value is measured in ("kg/m2/mm" as powers); null when it is not known, as for a plain number. */
type Unit = Record<string, number> | null
interface Val { v: Dec; u: Unit }
/** A named amount: its value, or its value with its unit. */
export type Named = string | { value: string; unit?: string | null }

/** A unit read from its text; null when it says nothing that can be checked. */
function unitOf(text: string | null | undefined): Unit {
  const s = (text ?? '').trim().toLowerCase().replace(/²/g, '2').replace(/³/g, '3').replace(/\s+per\s+|\s+a\s+/g, '/')
  if (!s) return null
  const out: Record<string, number> = {}
  let sign = 1
  for (const p of s.split(/([*/·])/)) {
    if (p === '*' || p === '·') { sign = 1; continue }
    if (p === '/') { sign = -1; continue }
    const m = /^([a-z]+)\^?(\d)?$/.exec(p.trim())
    if (!m) return null
    const name = m[1].length > 2 ? m[1].replace(/s$/, '') : m[1]
    out[name] = (out[name] ?? 0) + sign * Number(m[2] ?? 1)
  }
  return out
}
const clean = (u: Record<string, number>) => Object.entries(u).filter(([, n]) => n !== 0).sort(([a], [b]) => a.localeCompare(b))
const sameUnit = (a: Record<string, number>, b: Record<string, number>) => JSON.stringify(clean(a)) === JSON.stringify(clean(b))
const unitSaid = (u: Record<string, number>) => {
  const say = (sign: number) => clean(u).filter(([, n]) => n * sign > 0).map(([k, n]) => (Math.abs(n) === 1 ? k : `${k}${Math.abs(n)}`))
  const down = say(-1)
  return `${say(1).join('*') || '1'}${down.length ? `/${down.join('/')}` : ''}`
}
const timesUnit = (a: Unit, b: Unit, sign: 1 | -1): Unit => {
  if (!a || !b) return null
  const out = { ...a }
  for (const [k, n] of Object.entries(b)) out[k] = (out[k] ?? 0) + sign * n
  return out
}
/** Two amounts added, taken away or compared: in one unit, or refused. */
function oneUnit(a: Unit, b: Unit): Unit {
  if (a && b && !sameUnit(a, b)) throw new FormulaError(`it puts ${unitSaid(a)} and ${unitSaid(b)} together, which are different units`)
  return a ?? b
}

type Token = { kind: 'number' | 'name' | 'sign'; text: string }

function tokens(text: string): Token[] {
  const out: Token[] = []
  for (let i = 0; i < text.length;) {
    const c = text[i]
    if (/\s/.test(c)) { i++; continue }
    const rest = text.slice(i)
    const n = /^(\d+(\.\d+)?|\.\d+)/.exec(rest)
    if (n) {
      if (rest[n[0].length] === '.') throw new FormulaError(`${n[0]}. is not a number`)
      out.push({ kind: 'number', text: n[0] }); i += n[0].length; continue
    }
    const w = /^[A-Za-z][A-Za-z0-9_]*/.exec(rest)
    if (w) { out.push({ kind: 'name', text: w[0] }); i += w[0].length; continue }
    if ('+-*/^(),'.includes(c)) { out.push({ kind: 'sign', text: c }); i++; continue }
    throw new FormulaError(`"${c}" cannot be used in a formula: use numbers, names, + - * / ^ and brackets`)
  }
  return out
}

/** Work a formula out. names: each named amount's value. Returns the exact answer and the names it used. */
export function workOut(text: string, names: Record<string, Named>): { value: Dec; unit: Unit; used: string[] } {
  if (!text.trim()) throw new FormulaError('the formula is empty')
  if (text.length > FORMULA_MAX) throw new FormulaError(`a formula has at most ${FORMULA_MAX} characters`)
  const byName = new Map(Object.entries(names).map(([k, v]) => [k.toLowerCase(), { name: k, ...(typeof v === 'string' ? { value: v, unit: null } : v) }]))
  const list = tokens(text)
  const used = new Set<string>()
  let at = 0
  let depth = 0
  const is = (t: string) => list[at]?.kind === 'sign' && list[at].text === t
  const take = (t: string) => { if (!is(t)) return false; at++; return true }
  const close = () => { if (!take(')')) throw new FormulaError(at >= list.length ? 'a bracket is opened and never closed' : `a bracket is not closed before "${list[at].text}"`) }
  const nested = <T,>(f: () => T): T => { if (++depth > DEPTH_MAX) throw new FormulaError('it has too many brackets inside each other'); const v = f(); depth--; return v }

  const sum = (): Val => {
    let x = product()
    for (;;) {
      const add = take('+')
      if (!add && !take('-')) return x
      const y = product()
      x = { v: add ? x.v.plus(y.v) : x.v.minus(y.v), u: oneUnit(x.u, y.u) }
    }
  }
  const product = (): Val => {
    let x = signed()
    for (;;) {
      if (take('*')) { const y = signed(); x = { v: x.v.times(y.v), u: timesUnit(x.u, y.u, 1) } }
      else if (take('/')) {
        const y = signed()
        if (y.v.isZero()) throw new FormulaError('it divides by zero')
        x = { v: x.v.div(y.v), u: timesUnit(x.u, y.u, -1) }
      } else return x
    }
  }
  const signed = (): Val => nested(() => { if (take('-')) { const x = signed(); return { v: x.v.negated(), u: x.u } } return take('+') ? signed() : power() })
  const power = (): Val => {
    const base = one()
    if (!take('^')) return base
    const v = base.v, by = signed().v
    if (by.abs().gt(100)) throw new FormulaError('a power is at most 100')
    if (v.isZero() && by.isNegative()) throw new FormulaError('it divides by zero')
    const out = v.pow(by)
    if (!out.isFinite()) throw new FormulaError('it has no answer (a root of a number below zero)')
    const u = base.u && by.isInteger() ? Object.fromEntries(Object.entries(base.u).map(([k, n]) => [k, n * by.toNumber()])) : null
    return { v: out, u }
  }
  const one = (): Val => {
    const t = list[at]
    if (!t) throw new FormulaError(`it ends too early${at ? `, after "${list[at - 1].text}"` : ''}`)
    if (t.kind === 'number') { at++; return { v: new D(t.text), u: null } }
    if (t.kind === 'name') {
      at++
      if (is('(')) {
        const f = Object.hasOwn(FUNCTIONS, t.text.toLowerCase()) ? FUNCTIONS[t.text.toLowerCase()] : null
        if (!f) throw new FormulaError(`there is no function called ${t.text}: use ${FUNCTION_NAMES.join(', ')}`)
        at++
        return nested(() => {
          const args: Val[] = []
          if (!is(')')) do args.push(sum()); while (take(','))
          close()
          if (args.length < f.args[0] || args.length > f.args[1]) throw new FormulaError(`${t.text} takes ${f.args[1] === 1 ? 'one number' : 'one number or more'}`)
          return { v: f.run(args.map((a) => a.v)), u: t.text.toLowerCase() === 'sqrt' ? null : args.map((a) => a.u).reduce(oneUnit) }
        })
      }
      const hit = byName.get(t.text.toLowerCase())
      if (!hit) throw new FormulaError(`there is no parameter called ${t.text}`)
      used.add(hit.name)
      return { v: new D(hit.value), u: unitOf(hit.unit) }
    }
    if (take('(')) return nested(() => { const x = sum(); close(); return x })
    throw new FormulaError(at ? `"${t.text}" cannot come after "${list[at - 1].text}"` : `it cannot start with "${t.text}"`)
  }

  const { v: value, u: unit } = sum()
  if (at < list.length) {
    const t = list[at]
    throw new FormulaError(t.text === ')' ? 'a bracket is closed that was never opened' : `a sign such as * or + is missing before "${t.text}"`)
  }
  if (!value.isFinite() || value.abs().gte('1e15')) throw new FormulaError('the answer is too large')
  return { value, unit, used: [...used] }
}

/** A formula as an amount: zero or more, to nine places, in the unit its line is in (where the parameters say theirs). */
export function amountOf(text: string, names: Record<string, Named>, lineUnit?: string): { quantity: string; used: string[] } {
  const { value, unit, used } = workOut(text, names)
  const want = unitOf(lineUnit)
  if (unit && want && clean(unit).length && !sameUnit(unit, want)) throw new FormulaError(`the answer is in ${unitSaid(unit)}, and this amount is in ${lineUnit}`)
  if (value.isNegative() && !value.isZero()) throw new FormulaError(`the answer is ${value.toSignificantDigits(9).toFixed()}, and an amount cannot be below zero`)
  return { quantity: value.toDecimalPlaces(FORMULA_PLACES).toFixed(), used }
}
