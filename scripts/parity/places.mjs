/**
 * The P4 half of the parity check (plan 08): every V2 screen the ledger puts in P4 is carried by a place of the new
 * screens (lib/workspace/places.json), and every P4 route is called by a carried screen, found by following the
 * screen's own imports (components, hooks, lib clients) to the '/api/...' paths they name. A place's page must exist
 * and render the component it names. Nothing here is hand-listed: hide a place and its screens and routes fail.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const EXT = ['', '.tsx', '.ts', '/index.tsx', '/index.ts']
function resolve(root, from, spec) {
  const base = spec.startsWith('@/') ? path.join(root, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null
  if (!base) return null
  for (const e of EXT) { const p = base + e; if (existsSync(p) && statSync(p).isFile()) return p }
  return null
}

/** The '/api/...' paths a file and everything it imports (outside app/api) name, as written. */
export function routesCalled(root, entry) {
  const seen = new Set(), calls = new Set(), stack = [entry]
  while (stack.length) {
    const f = stack.pop()
    if (seen.has(f) || !/\.(tsx?|mjs|js)$/.test(f)) continue
    seen.add(f)
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/['"`](\/api\/[^'"`?\s]*)/g)) calls.add(m[1])
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)) {
      const p = resolve(root, f, m[1])
      if (p && !path.relative(root, p).startsWith(`app${path.sep}api`)) stack.push(p)
    }
  }
  return [...calls]
}

const routeRe = (route) => new RegExp(`^${route.replace(/[.*+?^${}()|\\]/g, '\\$&').replace(/\\\[[^\]]+\\\]|\[[^\]]+\]/g, '[^/]+')}/?$`)

/** Problems with the places against the ledger's P4 rows (a Map of `${kind} ${id}` to { stage }), or none. */
export function checkPlaces(root, places, ledger) {
  const problems = []
  const carried = new Set()
  const calls = new Set()
  for (const s of places.screens) for (const p of s.places) {
    const page = path.join(root, `app${s.href}/${p.slug}/page.tsx`)
    if (!existsSync(page)) { problems.push(`place without its page: ${s.href}/${p.slug}`); continue }
    if (!readFileSync(page, 'utf8').includes(`<${p.component}`)) problems.push(`place ${s.href}/${p.slug} does not render ${p.component}`)
    const mod = resolve(root, page, p.from)
    if (!mod) { problems.push(`place ${s.href}/${p.slug}: ${p.from} not found`); continue }
    for (const c of routesCalled(root, mod)) calls.add(c)
    for (const v2 of [p.v2, ...(p.opens ?? [])].filter(Boolean)) {
      carried.add(v2)
      const screen = path.join(root, `app${v2 === '/' ? '' : v2}/page.tsx`)
      if (existsSync(screen)) for (const c of routesCalled(root, screen)) calls.add(c)
    }
  }
  const called = [...calls]
  for (const [k, r] of ledger) {
    if (r.stage !== 'P4') continue
    if (r.kind === 'Screen' && !carried.has(r.id)) problems.push(`P4 screen no place carries: ${r.id}`)
    if (r.kind === 'API') { const re = routeRe(r.id); if (!called.some((c) => re.test(c))) problems.push(`P4 route no carried screen calls: ${r.id}`) }
  }
  return problems
}
