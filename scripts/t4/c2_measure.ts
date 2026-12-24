/**
 * C2: a year's hazardous waste from a site's public manifests against its own Biennial Report, through the app's own
 * engine (lib/site/rules.ts).  npx tsx scripts/t4/c2_measure.ts <folder with br.csv, manifests.csv, lines.csv>
 *
 * A volume line has no density in EPA's extract. Two figures: at water's density (1 kg per litre, what EPA's own kg
 * column assumes), and the kg by weight alone with the volume lines counted as not known, which is what the app shows
 * until a person gives the density.
 */
import fs from 'node:fs'
import path from 'node:path'
import { money, type Money } from '../../lib/exact-money'
import { federal, kgOf } from '../../lib/site/rules'

function csv(file: string): Record<string, string>[] {
  const s = fs.readFileSync(file, 'utf8'), out: string[][] = []
  let row: string[] = [], cell = '', inQ = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inQ) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++ } else inQ = false } else cell += ch }
    else if (ch === '"') inQ = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); out.push(row); row = []; cell = '' }
    else cell += ch
  }
  if (cell || row.length) { row.push(cell); out.push(row) }
  const [h, ...rest] = out
  return rest.filter((r) => r.length > 1).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])))
}
const dir = process.argv[2], zero = money('0')!
const add = (xs: Money[]) => xs.reduce((a, x) => a.plus(x), zero)
const br = csv(path.join(dir, 'br.csv')), man = csv(path.join(dir, 'manifests.csv')), lines = csv(path.join(dir, 'lines.csv'))
const site = new Map(man.map((m) => [m['MANIFEST TRACKING NUMBER'], m['GENERATOR ID']]))
let within = 0, n = 0
console.log('site | report kg | manifests kg | off by | lines | by volume | kg not known without a density')
for (const id of [...new Set(br.map((r) => r['HANDLER ID']))].sort()) {
  const reported = add(br.filter((r) => r['HANDLER ID'] === id && r['BR FORM'] === 'GM' && r['FEDERAL WASTE'] === 'Y').map((r) => money(r['SHIPPED TONS'] || '0')!)).times('907.18474')
  const mine = lines.filter((l) => site.get(l['MANIFEST TRACKING NUMBER']) === id && federal(l['FEDERAL WASTE CODES'].split(/[\s,]+/)).length)
  const known = mine.map((l) => kgOf(l.QUANTITY || '0', l['QTY UNIT OF MEASURE CODE'])), all = mine.map((l) => kgOf(l.QUANTITY || '0', l['QTY UNIT OF MEASURE CODE'], '1')!)
  const kg = add(all), off = kg.div(reported).minus(1).times(100), vol = known.filter((k) => k === null).length
  n++; if (off.abs().lte(10)) within++
  console.log([id, reported.toFixed(0), kg.toFixed(0), `${off.toFixed(1)}%`, mine.length, vol, kg.minus(add(known.filter((k): k is Money => k !== null))).toFixed(0)].join(' | '))
}
console.log(`${within} of ${n} within 10%`)
