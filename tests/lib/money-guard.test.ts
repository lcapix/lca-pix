/**
 * Money is exact (RIGOUR.md 2.5, V2 Phase 2b): sums and products of money are
 * done in decimal arithmetic (lib/exact-money), never in a JavaScript number.
 * This fails when a money column or rate passes through Number() or
 * parseFloat() anywhere in the shipped source, unless the line (or the one
 * above it) says `money: display`: a number made for a chart, a formatted
 * figure or an API answer, never for arithmetic that is stored.
 *
 * What counts as money here: the step cost columns (snake_case and the
 * editor's camelCase), opex and capex, a cached rate (rate_value, rateValue),
 * and a document's cost line (c.amount, line.amount). It reads one line at a
 * time, so a call split over lines or a unary + is not caught.
 */
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const SHIPPED = ['app', 'components', 'lib', 'hooks']

function sources(dir: string, out: string[] = []): string[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return out
  }
  for (const name of names) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) sources(full, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

const KINDS = '(labor|energy|transportation|material|equipment|overhead|total)'
const MONEY = new RegExp(`\\b(opex|capex|${KINDS}_cost|${KINDS}Cost|operationalCostUSD|capitalCostUSD|rate_value|rateValue|c\\.amount|line\\.amount)\\b`)
const CALL = /\b(Number|parseFloat)\(/g
const MARK = 'money: display'

/** True when a Number( or parseFloat( call on the line names money in its argument (to its closing parenthesis). */
function convertsMoney(line: string): boolean {
  for (const m of line.matchAll(CALL)) {
    let depth = 1
    let end = m.index! + m[0].length
    while (end < line.length && depth > 0) {
      if (line[end] === '(') depth++
      else if (line[end] === ')') depth--
      end++
    }
    if (MONEY.test(line.slice(m.index! + m[0].length, end))) return true
  }
  return false
}

function offenders(text: string): number[] {
  const lines = text.split('\n')
  const out: number[] = []
  lines.forEach((l, i) => {
    if (convertsMoney(l) && !l.includes(MARK) && !(i > 0 && lines[i - 1].includes(MARK))) out.push(i + 1)
  })
  return out
}

describe('money never goes through a float (the guard)', () => {
  it('catches the patterns it is for, and lets a marked display line through', () => {
    expect(offenders('total += Number(c.amount) || 0')).toEqual([1])
    expect(offenders('const r = parseFloat(String(cached.rate_value))')).toEqual([1])
    expect(offenders('labor: Number(r.labor_cost ?? 0),')).toEqual([1])
    expect(offenders('laborCost: parseFloat(dbComponent.labor_cost) // money: display')).toEqual([])
    expect(offenders('{/* money: display */}\n${Number(c.amount).toLocaleString()}')).toEqual([])
    // A flow quantity is not money, nor a count with "amount" in its name.
    expect(offenders('quantity: Number(f.amount)')).toEqual([])
    expect(offenders('missing: Number(r.flows_missing_amount ?? 0)')).toEqual([])
    // Only the call's own argument counts, not the rest of the line.
    expect(offenders('const n = Number(r.hours) * c.amount')).toEqual([])
  })

  it('no money column or rate is turned into a float outside a marked display line', () => {
    const files = SHIPPED.flatMap((d) => sources(path.join(ROOT, d)))
    expect(files.length).toBeGreaterThan(300)
    const found = files.flatMap((f) => offenders(readFileSync(f, 'utf8')).map((n) => `${path.relative(ROOT, f)}:${n}`))
    expect(found).toEqual([])
  })
})
