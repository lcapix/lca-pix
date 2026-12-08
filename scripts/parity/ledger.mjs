#!/usr/bin/env node
/**
 * The parity ledger (plan 08, stage P0a): one row for every V2 API route file and every V2 screen, with where each
 * lives once plan 08 is done. Rows are generated from the code so none is missed; the "Where", "Stage" and "Note"
 * columns are written by hand and kept when the ledger is regenerated.
 *
 *   node scripts/parity/ledger.mjs --write [ledger.md]   add rows for new routes and screens, refresh the generated
 *                                                       columns, keep the hand-written ones, drop rows for files
 *                                                       that no longer exist (listed on stdout)
 *   node scripts/parity/ledger.mjs [ledger.md]          check: one row per route file and screen, nothing extra,
 *                                                       every row placed; exits 1 otherwise
 *
 * The ledger defaults to ../research/v2/redesign/08a-parity-ledger.md beside this checkout.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPlaces } from './places.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const WRITE = args.includes('--write')
const LEDGER = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(ROOT, '../research/v2/redesign/08a-parity-ledger.md'))

/** Stages a row may be placed in, and the places a row may live. */
export const STAGES = ['P1', 'P2', 'P3', 'P4', 'P5', 'kept', 'retire', 'parked']

const walk = (dir, keep) => {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n)
    return statSync(p).isDirectory() ? walk(p, keep) : keep(p) ? [p] : []
  })
}
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/')
const read = (p) => readFileSync(p, 'utf8')
const cell = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim()

// ---- what the code has -------------------------------------------------------------------------------------------

/** Table names from the Postgres schema and every migration. */
function tableNames() {
  const files = [path.join(ROOT, 'db/pg/000-schema.sql'), ...walk(path.join(ROOT, 'db/pg/migrations'), (p) => p.endsWith('.sql'))]
  const names = new Set()
  for (const f of files) for (const m of read(f).matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?"?([a-z_][a-z0-9_]*)"?/gi)) names.add(m[1].toLowerCase())
  return names
}

function resolveLib(spec) {
  const base = path.join(ROOT, spec.replace(/^@\//, ''))
  for (const c of [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) if (existsSync(c)) return c
  return null
}

/** Tables a file and the @/lib modules it imports (one level) name in SQL. */
function tablesTouched(file, names) {
  const src = read(file)
  const files = [file, ...[...src.matchAll(/from\s+['"](@\/lib\/[^'"]+)['"]/g)].map((m) => resolveLib(m[1])).filter(Boolean)]
  const found = new Set()
  for (const f of files) {
    for (const m of read(f).matchAll(/\b(?:from|into|update|join)\s+"?([a-z_][a-z0-9_]*)"?/gi)) {
      const t = m[1].toLowerCase()
      if (names.has(t)) found.add(t)
    }
  }
  return [...found].sort()
}

/** The route's own header comment, first sentence. */
function header(src) {
  const lines = []
  for (const l of src.split('\n')) {
    const t = l.trim()
    if (t.startsWith('//')) lines.push(t.replace(/^\/\/\s?/, ''))
    else if (t.startsWith('/**') || t.startsWith('*')) { const s = t.replace(/^\/?\*+\/?\s?/, ''); if (s) lines.push(s) }
    else break
  }
  const text = lines.join(' ').replace(/^(GET|POST|PUT|PATCH|DELETE)(,\s*(GET|POST|PUT|PATCH|DELETE))*\s+\/api\/\S+:\s*/, '')
  const first = /^(.+?[.;])(\s|$)/.exec(text)?.[1] ?? text
  return first.length > 160 ? `${first.slice(0, 157)}...` : first
}

function testIndex() {
  const files = walk(path.join(ROOT, 'tests'), (p) => /\.(ts|tsx)$/.test(p))
  return files.map((f) => ({ file: rel(f), src: read(f) }))
}

/** Modules nearly every route imports (sign-in, HTTP, database, money): a test importing one says nothing about a route. */
const SHARED = new Set([
  '@/lib/ledger/http', '@/lib/ledger/books', '@/lib/auth', '@/lib/http', '@/lib/db', '@/lib/db-helpers', '@/lib/db-errors',
  '@/lib/exact-money', '@/lib/money', '@/lib/org', '@/lib/field-limits', '@/lib/rate-limit', '@/lib/route-guard', '@/lib/api-client',
  '@/lib/utils', '@/lib/ids', '@/lib/units', '@/lib/books/format', '@/lib/project-role', '@/lib/org-members', '@/lib/upload-limits',
])
const SHOW = 4

/**
 * Tests for a route: those that import the route or call its URL, then ("via lib") those that import one of the
 * route's own domain modules, which is how most of V2's database tests reach Books.
 */
function testsFor(kind, id, tests, src) {
  if (kind === 'API') {
    const url = id // e.g. /api/books/bills/[billId]/void
    const importPath = `app${url}/route`
    const pattern = new RegExp(`['"\`]${url.replace(/[.*+?^${}()|\\]/g, '\\$&').replace(/\\\[[^\]]+\\\]|\[[^\]]+\]/g, '[^/\'"`?]+')}(?=['"\`?])`)
    const direct = tests.filter((t) => t.src.includes(importPath) || pattern.test(t.src)).map((t) => t.file)
    const libs = [...src.matchAll(/from\s+['"](@\/lib\/[^'"]+)['"]/g)].map((m) => m[1]).filter((m) => !SHARED.has(m))
    const via = tests.filter((t) => !direct.includes(t.file) && libs.some((m) => t.src.includes(`'${m}'`) || t.src.includes(`"${m}"`))).map((t) => t.file)
    const short = (fs) => (fs.length > SHOW ? [...fs.slice(0, SHOW), `+${fs.length - SHOW}`] : fs)
    return [...short(direct), ...(via.length ? ['via lib:', ...short(via)] : [])]
  }
  const importPath = id // the page file without extension
  return tests.filter((t) => t.src.includes(importPath)).map((t) => t.file)
}

function inventory() {
  const names = tableNames()
  const tests = testIndex()
  const rows = []
  for (const f of walk(path.join(ROOT, 'app/api'), (p) => p.endsWith(`${path.sep}route.ts`))) {
    const src = read(f)
    const url = `/${rel(f).replace(/^app\//, '').replace(/\/route\.ts$/, '')}`
    if (url === '/api/w' || url.startsWith('/api/w/')) continue // the new area itself
    const methods = [...new Set([...src.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]))]
    rows.push({ kind: 'API', id: url, methods: methods.join(' '), what: header(src), tables: tablesTouched(f, names).join(' '), tests: testsFor('API', url, tests, src).join(' ') })
  }
  for (const f of walk(path.join(ROOT, 'app'), (p) => /[\\/]page\.tsx$/.test(p))) {
    const r = rel(f)
    if (r.startsWith('app/w/') || r.startsWith('app/api/')) continue
    const src = read(f)
    const url = `/${r.replace(/^app\//, '').replace(/\/?page\.tsx$/, '').replace(/\([^)]*\)\/?/g, '')}`.replace(/\/$/, '') || '/'
    rows.push({ kind: 'Screen', id: url, file: r, methods: '', what: header(src), tables: tablesTouched(f, names).join(' '), tests: testsFor('Screen', r.replace(/\.tsx$/, ''), tests).join(' ') })
  }
  return rows.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id))
}

// ---- the ledger file ---------------------------------------------------------------------------------------------

const HEAD = ['Kind', 'Route or screen', 'Methods', 'What it does', 'Tables', 'V2 tests', 'Where after 08', 'Stage', 'Note']

function parseLedger(text) {
  const rows = new Map()
  for (const line of text.split('\n')) {
    if (!line.startsWith('| API ') && !line.startsWith('| Screen ')) continue
    const c = line.split('|').slice(1, -1).map((s) => s.trim())
    if (c.length !== HEAD.length) throw new Error(`ledger row has ${c.length} columns, expected ${HEAD.length}: ${line.slice(0, 120)}`)
    const id = c[1].replace(/^`|`$/g, '')
    rows.set(`${c[0]} ${id}`, { kind: c[0], id, where: c[6], stage: c[7], note: c[8] })
  }
  return rows
}

const PREAMBLE = `# 08a. Parity ledger (plan 08, stage P0a)

One row for every V2 API route file and every V2 screen. Generated by \`scripts/parity/ledger.mjs --write\` in the
\`v2-redesign\` checkout: Kind, Route or screen, Methods, What it does (the route's own header comment), Tables (named in
SQL in the route and the \`@/lib\` modules it imports, one level) and V2 tests (test files that import the route or
call its URL) are regenerated each time. **Where after 08, Stage and Note are written by hand** and kept.

Stages: P1 (moves with storage), P2 (behind Site, Records, Plan or Forecast through V2's engines), P3 (SAP), P4 (its
own place in the new screens), P5 (big-company depth), kept (no screen: sign-in, health, admin; stays as it is),
retire (replaced, with the replacement named in Note). The check (\`node scripts/parity/ledger.mjs\`) fails if a route
or screen has no row, a row has no file, or a row has no place.

`

function writeLedger(rows, old) {
  const out = [PREAMBLE, `| ${HEAD.join(' | ')} |`, `|${HEAD.map(() => '---').join('|')}|`]
  for (const r of rows) {
    const k = old.get(`${r.kind} ${r.id}`) ?? { where: '', stage: '', note: '' }
    out.push(`| ${[r.kind, `\`${r.id}\``, r.methods, cell(r.what), cell(r.tables), cell(r.tests ? r.tests.split(' ').map((t) => t.replace(/^tests\//, '')).join(' ') : ''), cell(k.where), cell(k.stage), cell(k.note)].join(' | ')} |`)
  }
  writeFileSync(LEDGER, `${out.join('\n')}\n`)
}

// ---- main --------------------------------------------------------------------------------------------------------

const rows = inventory()
const old = existsSync(LEDGER) ? parseLedger(read(LEDGER)) : new Map()
const want = new Set(rows.map((r) => `${r.kind} ${r.id}`))

if (WRITE) {
  const dropped = [...old.keys()].filter((k) => !want.has(k))
  writeLedger(rows, old)
  console.log(`wrote ${rows.length} rows (${rows.filter((r) => r.kind === 'API').length} API, ${rows.filter((r) => r.kind === 'Screen').length} screens) to ${LEDGER}`)
  if (dropped.length) console.log(`dropped (file gone): ${dropped.join(', ')}`)
  process.exit(0)
}

const problems = []
for (const k of want) if (!old.has(k)) problems.push(`no row: ${k}`)
for (const k of old.keys()) if (!want.has(k)) problems.push(`row with no file: ${k}`)
for (const [k, r] of old) {
  if (!want.has(k)) continue
  if (!r.where) problems.push(`not placed: ${k}`)
  if (!STAGES.includes(r.stage)) problems.push(`stage "${r.stage}" not one of ${STAGES.join(', ')}: ${k}`)
  if (r.stage === 'retire' && !r.note) problems.push(`retired without its replacement named: ${k}`)
}
// P4: every P4 screen carried by a place of the new screens, every P4 route called by a carried screen.
problems.push(...checkPlaces(ROOT, JSON.parse(read(path.join(ROOT, 'lib/workspace/places.json'))), old))
const placed = [...old.values()].filter((r) => r.where && STAGES.includes(r.stage)).length
console.log(`${want.size} routes and screens; ${old.size} rows; ${placed} placed`)
if (problems.length) {
  console.log(problems.slice(0, 40).join('\n'))
  if (problems.length > 40) console.log(`... and ${problems.length - 40} more`)
  process.exit(1)
}
console.log('parity ledger: every route and screen has one placed row')
