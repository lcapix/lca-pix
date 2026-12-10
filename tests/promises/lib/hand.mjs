// The hand work (doc 17 §3): the answer-set hand scripts, run as they stand (or with one edit swapped in by
// hand/edit-hand.py), parsed into the figures the checks compare with. They share no code with the app.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const LCA = process.env.LCA_ROOT || path.resolve(HERE, '..', '..', '..', '..', '..', '..', '..')
const PY = process.env.HAND_PYTHON || path.join(LCA, 'lcapix-ingest', '.venv', 'bin', 'python')

export const P1 = 'Aerospace filtration, product 1'
export const P2 = 'Aerospace filtration, product 2'

const cache = new Map()
/** The base plant's figures by hand, with any edits ({ mach_cap: '40000', al: '0.35' }). */
export function cc0015Hand(edits = {}) {
  const args = Object.entries(edits).map(([k, v]) => `${k}=${v}`)
  const key = args.join(' ')
  if (cache.has(key)) return cache.get(key)
  const r = spawnSync(PY, ['-W', 'ignore', '-I', path.join(HERE, '..', 'hand', 'edit-hand.py'), LCA, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (r.status !== 0) throw new Error(`hand work failed (${key || 'as it stands'}): ${r.stderr.slice(-600)}`)
  const text = r.stdout
  const out = { text, products: {}, capacity: {}, edits }
  let current = null
  for (const line of text.split('\n')) {
    const head = line.match(/^(Aerospace filtration, product \d), per piece:$/)
    if (head) { current = head[1]; continue }
    const total = line.match(/^\s+TOTAL \$([\d.]+) \(exact ([\d.]+)\); kg CO2e as R2: ([\d.]+)$/)
    if (total && current) { out.products[current] = { cost: total[1], costExact: total[2], kg: total[3] }; current = null; continue }
    const cap = line.match(/^(Machining|Assembly and test): \d+ h paid x 0\.8 = [\d.]+ -> (\d+) h practical .* \(stored \$([\d.]+)\)$/)
    if (cap) out.capacity[cap[1]] = { hours: cap[2], rate: cap[3] }
    const used = line.match(/^(Machining|Assembly and test): used (\d+) h .*charged \$([\d.]+); unused (\d+) h, \$([\d.]+)/)
    if (used) Object.assign(out.capacity[used[1]] ??= {}, { usedHours: used[2], usedCost: used[3], unusedHours: used[4], unusedCost: used[5] })
    const pools = line.match(/^pools: Machining \$([\d.]+), Assembly and test \$([\d.]+), the rest \$([\d.]+);/)
    if (pools) out.pools = { Machining: pools[1], 'Assembly and test': pools[2], rest: pools[3] }
    const tie = line.match(/^tie: the P&L lines placed ([\d.]+) = .*; the payroll ([\d.]+) =/)
    if (tie) out.files = { pl: tie[1], payroll: tie[2] }
    const rest = line.match(/^the rest: bills \$([\d.]+) \+ spend \$([\d.]+) = \$([\d.]+);/)
    if (rest) out.rest = { bills: rest[1], spend: rest[2], total: rest[3] }
    const unused = line.match(/^unused capacity, not charged: \$([\d.]+)$/)
    if (unused) out.unused = unused[1]
  }
  if (!out.products[P1] || !out.products[P2]) throw new Error(`hand work gave no product totals (${key || 'as it stands'})`)
  cache.set(key, out)
  return out
}
