/**
 * Phase 10b gate: no books margin leaves the API without its basis.
 * Every route that returns listJobs or margins is named here, and the profit
 * and loss, whose statements say which costs their period holds. The seeded
 * world's jobs and customer margins are walked; an object that carries a
 * margin beside revenue or cost must carry margin_basis.
 *
 * A should-cost sheet's margin is the markup on that sheet (a fraction of
 * its own cost), not the books' revenue less cost, so it is not this label.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildBooks } from '../../e2e/support/books'
import { api } from '../support/api'
import { createUser, type TestUser } from '../support/users'

const BASES = new Set(['energy_only', 'without_labour', 'without_materials', 'complete'])

/** Route files whose answer is a job or a customer margin. */
const ROUTES = [
  'app/api/books/jobs/route.ts',
  'app/api/books/jobs/[jobId]/route.ts',
  'app/api/books/jobs/[jobId]/close/route.ts',
  'app/api/books/jobs/[jobId]/reopen/route.ts',
  'app/api/books/margins/route.ts',
]

function routeFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name)
    if (statSync(abs).isDirectory()) routeFiles(abs, out)
    else if (name === 'route.ts') out.push(abs)
  }
  return out
}

function walk(value: unknown, at: string, problems: string[]) {
  if (Array.isArray(value)) {
    value.forEach((item, i) => walk(item, `${at}[${i}]`, problems))
    return
  }
  if (!value || typeof value !== 'object') return
  const row = value as Record<string, unknown>
  const booksMargin = typeof row.margin === 'string' && ('revenue' in row || 'cost' in row)
  if (booksMargin && !BASES.has(String(row.margin_basis))) {
    problems.push(`${at} has margin ${row.margin} without margin_basis`)
  }
  for (const [key, child] of Object.entries(row)) walk(child, `${at}.${key}`, problems)
}

let owner: TestUser

async function call(method: 'get' | 'post' | 'put', url: string, body?: unknown) {
  const res = await api[method](url, method === 'get' ? { token: owner.token } : { token: owner.token, json: body ?? {} })
  if (res.status >= 400) throw new Error(`${method} ${url} -> ${res.status}: ${res.text.slice(0, 500)}`)
  return res.json
}

beforeAll(async () => {
  owner = await createUser('Margin basis', { company: 'Margin Basis Co' })
  const ofx = readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'standards', 'ofx-2.0.1-stmtrs-example.xml'))
  await buildBooks({
    token: owner.token,
    baseURL: 'http://localhost',
    get: (url: string) => call('get', url),
    post: (url: string, body?: unknown) => call('post', url, body),
    put: (url: string, body: unknown) => call('put', url, body),
    request: {
      fetch: async (url: string) => {
        const fd = new FormData()
        fd.append('file', new File([ofx], 'statement.ofx', { type: 'application/x-ofx' }))
        fd.append('format', 'ofx')
        const res = await api.post(new URL(url).pathname, { token: owner.token, form: fd })
        return { ok: () => res.status < 400, status: () => res.status, text: async () => res.text }
      },
    },
  } as never)
}, 180_000)

describe('every books margin carries its basis', () => {
  it('names every route that returns a job or a customer margin, and each one returns listJobs or margins', () => {
    const root = process.cwd()
    const found = routeFiles(path.join(root, 'app', 'api'))
      .filter((file) => {
        const text = readFileSync(file, 'utf8')
        return text.includes('listJobs') || /\bmargins\(/.test(text)
      })
      .map((file) => path.relative(root, file))
      .sort()
    expect(found).toEqual([...ROUTES].sort())
    for (const file of found) {
      const text = readFileSync(path.join(root, file), 'utf8')
      expect(text.includes('listJobs') || text.includes('margins('), file).toBe(true)
    }
  })

  it('the seeded jobs and customer margins have a basis on every margin', async () => {
    const jobs = await call('get', '/api/books/jobs')
    const one = jobs.jobs[0]
    expect(one, 'the seeded world has a job').toBeTruthy()
    const job = await call('get', `/api/books/jobs/${one.job_id}`)
    const margins = await call('get', '/api/books/margins')
    const problems: string[] = []
    walk(jobs, 'GET /api/books/jobs', problems)
    walk(job, 'GET /api/books/jobs/{id}', problems)
    walk(margins, 'GET /api/books/margins', problems)
    expect(problems).toEqual([])
    const saw = JSON.stringify(jobs).includes('"margin"') && JSON.stringify(margins).includes('"margin"')
    expect(saw).toBe(true)
  })

  it("the profit and loss carries its basis in every currency, the coverage panel's own", async () => {
    const pnl = await call('get', '/api/books/reports/profit-and-loss?from=2024-01-01&to=2024-12-31')
    expect(pnl.statements.length, 'the seeded world has a 2024 profit and loss').toBeGreaterThan(0)
    for (const s of pnl.statements) {
      expect(BASES.has(String(s.margin_basis)), `${s.currency}: ${s.margin_basis}`).toBe(true)
      const held = pnl.coverage.find((c: { currency: string }) => c.currency === s.currency)
      if (held) expect(s.margin_basis).toBe(held.margin_basis)
    }
  })
})
