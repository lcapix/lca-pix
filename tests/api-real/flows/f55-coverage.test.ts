/**
 * F55. Coverage of the seeded world (V2 Phase 10b): 2024 USD is energy only,
 * 2017 EUR has materials and no labour. The figures are read back from the
 * books the browser builds, not typed into the test.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildBooks } from '../../e2e/support/books'
import { coverage } from '@/lib/books/coverage'
import { publishedContext } from '@/lib/books/published-context'
import { withBooks } from '@/lib/ledger/books'
import { api } from '../support/api'
import { createUser, type TestUser } from '../support/users'

let owner: TestUser
let orgId: number

async function call(method: 'get' | 'post' | 'put', url: string, body?: unknown) {
  const res = await api[method](url, method === 'get' ? { token: owner.token } : { token: owner.token, json: body ?? {} })
  if (res.status >= 400) throw new Error(`${method} ${url} -> ${res.status}: ${res.text.slice(0, 500)}`)
  return res.json
}

beforeAll(async () => {
  owner = await createUser('Coverage owner', { company: 'Coverage Co' })
  orgId = (await call('get', '/api/orgs')).current.org_id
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

const of = async (from: string, to: string) => withBooks(owner.id, orgId, (conn) => coverage(conn, orgId, from, to))

describe('F55 what the books hold', () => {
  it('2024 USD is electricity, fuels and depreciation, and the margin is energy-only', async () => {
    const usd = (await of('2024-01-01', '2024-12-31')).find((c) => c.currency === 'USD')
    expect(usd).toBeTruthy()
    const share = (id: string) => usd!.categories.find((c) => c.category === id)
    expect(share('electricity')).toMatchObject({ share: '76.95', present: true })
    expect(share('fuels')).toMatchObject({ share: '22.75', present: true })
    expect(share('depreciation')).toMatchObject({ share: '0.30', present: true })
    expect(usd!.categories.filter((c) => c.present).map((c) => c.category).sort()).toEqual(['depreciation', 'electricity', 'fuels'])
    expect(usd!.margin_basis).toBe('energy_only')
    expect(usd!.summary).toBe(
      'These books hold electricity, natural gas and depreciation. Materials, labour, water, waste, rent, insurance, freight and outside processing are not entered, so the margins below are energy-only margins.',
    )
    const beside = publishedContext(usd!, '332813')
    expect(beside.itac).toBe("Plating plants in DOE's ITAC records (50 plants, fiscal 2015 on) spend a median 4.0% of sales on energy; these books show 5.1%.")
    expect(beside.census).toBe("In Census's 2024 survey, U.S. plating and finishing firms spent 41% of operating costs on payroll, 32% on materials and 5% on energy. These books show energy as nearly all of their costs.")
    expect(beside.citation).toBe('U.S. Census Bureau, 2024 AIES, table AIES31BASIC01, accessed 2026-10-27.')
    expect(share('materials')!.documents).toBe('Supplier invoice')
    expect(share('materials')!.screen_path).toBe('/books/payables')
  })

  it('2017 EUR holds materials and insurance, so the margin is without labour', async () => {
    const eur = (await of('2017-01-01', '2017-12-31')).find((c) => c.currency === 'EUR')
    expect(eur).toBeTruthy()
    const present = eur!.categories.filter((c) => c.present).map((c) => c.category).sort()
    expect(present).toEqual(['insurance', 'materials'])
    expect(eur!.margin_basis).toBe('without_labour')
  })

  it('an expense with no category is listed, not dropped', async () => {
    const added = await call('post', '/api/books/accounts', {
      account_number: '5199',
      account_name: 'Shop supplies',
      account_type: 'expense',
    })
    const cash = (await call('get', '/api/books/accounts')).accounts.find((a: { account_number: string }) => a.account_number === '1000')
    await call('post', '/api/books/entries', {
      posting_date: '1999-06-01',
      memo: 'Supplies with no category',
      lines: [
        { account_id: added.account.account_id, debit: '10.00' },
        { account_id: cash.account_id, credit: '10.00' },
      ],
    })
    const usd = (await of('1999-06-01', '1999-06-01')).find((c) => c.currency === 'USD')
    expect(usd!.uncategorised).toEqual([{ account_number: '5199', account_name: 'Shop supplies', amount: '10.00' }])
    expect(usd!.margin_basis).toBe('energy_only')
  })
})
