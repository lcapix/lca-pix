/**
 * F60 (T9). The ledger's screens' routes, back since this sprint, under today's rules:
 *  - each of them, for the company's own people: a member (who sees projects, not the books) and an owner with no
 *    second factor where the company asks for one are refused before anything is read; the accountant reads;
 *  - where the books are kept elsewhere, each hand-entry change says so (409) and writes nothing;
 *  - closing a year is the owner's or an admin's, reopening it the owner's;
 *  - a month through the routes, in a made-up company ("Practice Stamping Co. (made up)"): a QuickBooks export read,
 *    an opening a cent off refused (422), the opening posted, a statement brought in twice, a line matched, a cost set
 *    aside and taken back, balances by age, and the year closed, reopened and closed again.
 * The table of every signed-in role and of other companies' ids is tests/api-real/authz; the rate limits' is
 * tests/lib/middleware-limits.test.ts.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { api, expectStatus } from '../support/api'
import { createUser, type TestUser } from '../support/users'
import { inviteAndAccept } from '../support/orgs'

const ROUTES: Array<['get' | 'post' | 'put', string, unknown?]> = [
  ['post', '/api/books', {}],
  ['put', '/api/books/accounts/1', { account_name: 'x' }],
  ['post', '/api/books/bank-accounts/1/statements', {}],
  ['post', '/api/books/bank-lines/1/matches', { entry_id: 1, amount: '1.00' }],
  ['put', '/api/books/cost-centers/1', { center_name: 'x' }],
  ['post', '/api/books/entries/1/reverse', { posting_date: '2025-01-31' }],
  ['get', '/api/books/opening'],
  ['post', '/api/books/opening', {}],
  ['post', '/api/books/opening/check', {}],
  ['post', '/api/books/opening/read', {}],
  ['get', '/api/books/plant-accounts'],
  ['post', '/api/books/plant-accounts', {}],
  ['put', '/api/books/plant-accounts/1', { account_id: 1 }],
  ['get', '/api/books/reports/balance-sheet?as_of=2025-01-31'],
  ['get', '/api/books/reports/cash-flow?from=2025-01-01&to=2025-01-31'],
  ['get', '/api/books/stock-items'],
  ['post', '/api/books/stock-items', {}],
  ['get', '/api/books/stock-locations'],
  ['post', '/api/books/stock-locations', {}],
  ['get', '/api/books/stock-moves'],
  ['post', '/api/books/stock-moves', {}],
  ['get', '/api/books/stock-on-hand'],
  ['post', '/api/books/stock-receipts', {}],
  ['get', '/api/books/trial-balance'],
  ['get', '/api/books/year-close?fiscal_year=2025'],
  ['post', '/api/books/year-close', { fiscal_year: 2025 }],
  ['post', '/api/books/year-close/reopen', { fiscal_year: 2025, reason: 'x' }],
  ['get', '/api/books/ageing?as_of=2025-01-31'],
  ['get', '/api/books/accruals?month_end=2025-01-31'],
  ['post', '/api/books/accruals', {}],
  ['post', '/api/books/accruals/1/take-back', {}],
]
const call = (u: TestUser, [m, url, json]: (typeof ROUTES)[number]) => (api as any)[m](url, { token: u.token, ...(json === undefined ? {} : { json }) })
const get = async (u: TestUser, url: string) => expectStatus(await api.get(url, { token: u.token }), 200, url).json
const post = async (u: TestUser, url: string, json: unknown, status = 201) => expectStatus(await api.post(url, { token: u.token, json }), status, url).json
const send = (u: TestUser, url: string, name: string, text: string) => {
  const form = new FormData()
  form.append('file', new File([text], name, { type: 'text/csv' }))
  return api.post(url, { token: u.token, form })
}

let owner: TestUser
let accountant: TestUser
let member: TestUser
let admin: TestUser

beforeAll(async () => {
  owner = await createUser('t9-owner', { company: 'Practice Stamping Co. (made up)' })
  accountant = await createUser('t9-accountant')
  member = await createUser('t9-member')
  admin = await createUser('t9-admin')
  const org = (await get(owner, '/api/orgs')).current.org_id
  await inviteAndAccept(owner, accountant, 'accountant')
  await inviteAndAccept(owner, member, 'member')
  await inviteAndAccept(owner, admin, 'admin')
  for (const u of [accountant, member, admin]) await post(u, '/api/orgs/current', { org_id: org }, 200)
  expectStatus(await api.post('/api/books', { token: owner.token }), 200, 'open the books')
})

describe('F60 who may', () => {
  it.each(ROUTES)('%s %s: a member of the company is refused', async (...r) => {
    const res = await call(member, r)
    expect([res.status, res.json.error]).toEqual([403, expect.stringMatching(/^Only the organisation's owner/)])
  })

  it('an owner with no second factor, where the company asks for one, is refused on every one', async () => {
    const bare = await createUser('t9-bare', { company: 'Bare Co. (made up)', secondFactor: false })
    for (const r of ROUTES) {
      const res = await call(bare, r)
      expect([r[1], res.status, res.json.code]).toEqual([r[1], 403, 'second_factor_needed'])
    }
  })

  it('the accountant reads every one that reads', async () => {
    for (const r of ROUTES.filter(([m]) => m === 'get')) expect([r[1], (await call(accountant, r)).status]).toEqual([r[1], 200])
  })

  it('the accountant neither sets the books up nor closes or reopens a year; an admin does not reopen one', async () => {
    expect((await api.post('/api/books', { token: accountant.token })).status).toBe(403)
    expect((await api.post('/api/books/year-close', { token: accountant.token, json: { fiscal_year: 2025 } })).status).toBe(403)
    for (const u of [accountant, admin]) expect((await api.post('/api/books/year-close/reopen', { token: u.token, json: { fiscal_year: 2025, reason: 'x' } })).status).toBe(403)
  })

  it('books kept in another system: each hand-entry change is refused there and says so; reading stays open', async () => {
    const elsewhere = await createUser('t9-elsewhere', { company: 'Elsewhere Co. (made up)' })
    expectStatus(await api.post('/api/books', { token: elsewhere.token }), 200, 'open')
    expectStatus(await api.put('/api/books/settings', { token: elsewhere.token, json: { books_kept_in: 'erp', books_erp: 'QuickBooks' } }), 200, 'kept elsewhere')
    const locked = ROUTES.filter(([m, u]) => m !== 'get' && /\/(accounts|bank-accounts|bank-lines|entries|year-close|accruals)(\/|$)|\/opening$/.test(u) && !/plant-accounts/.test(u))
    expect(locked).toHaveLength(9)
    for (const r of locked) {
      const res = await call(elsewhere, r)
      expect([r[1], res.status, res.json.error]).toEqual([r[1], 409, expect.stringContaining('kept in QuickBooks')])
    }
    expect((await call(elsewhere, ['get', '/api/books/trial-balance'])).status).toBe(200)
  })
})

describe('F60 the month, through the routes', () => {
  let acct: Record<string, number>
  let bank: number
  const tb = (cash: string) => [',Debit,Credit', `Cash at bank,"${cash}",`, 'Accounts payable,,"2,100.00"', "Owners' equity,,\"7,900.00\"", 'TOTAL,"$10,000.00","$10,000.00"'].join('\n')
  const body = (payable: string) => ({
    as_of: '2024-12-31', source_system: 'quickbooks',
    trial_balance: [{ name: 'Cash', debit: '10000.00', account_id: acct['1000'] }, { name: 'AP', credit: '2100.00', account_id: acct['2000'] }, { name: 'Equity', credit: '7900.00', account_id: acct['3000'] }],
    open_bills: [{ vendor_name: 'Valley Power (made up)', number: 'E-1210', date: '2024-12-18', due_date: '2025-01-17', open_amount: payable }],
  })

  it('reads the export and names the line that does not tie', async () => {
    acct = Object.fromEntries((await get(owner, '/api/books/accounts')).accounts.map((a: any) => [a.account_number, a.account_id]))
    const good = expectStatus(await send(accountant, '/api/books/opening/read', 'tb.csv', tb('10,000.00')), 200, 'read').json.read
    expect([good.kind, good.totals, good.checks.map((c: any) => c.ties)]).toEqual(['trial_balance', { debit: '10000.00', credit: '10000.00' }, [true, true]])
    expect(good.accounts.map((a: any) => a.account_id)).toEqual([acct['1000'], acct['2000'], acct['3000']])
    const off = expectStatus(await send(owner, '/api/books/opening/read', 'tb.csv', tb('10,000.01')), 200, 'read').json.read
    expect(off.checks.find((c: any) => !c.ties)).toMatchObject({ row: 5, what: 'TOTAL, debits', said: '10000.00', adds_to: '10000.01' })
    expect((await send(owner, '/api/books/opening/read', 'notes.csv', 'a,b\n1,2')).status).toBe(400)
    expect((await send(owner, '/api/books/opening/read', 'x.exe', 'MZ')).status).toBe(400)
  })

  it('an opening a cent off is refused with its report and writes nothing; then it posts', async () => {
    const off = await api.post('/api/books/opening', { token: accountant.token, json: body('2100.01') })
    expect([off.status, off.json.report.ties]).toEqual([422, false])
    expect((await get(owner, '/api/books/opening')).opening).toBeNull()
    await post(accountant, '/api/books/opening', body('2100.00'))
    expect((await get(owner, '/api/books/trial-balance?as_of=2024-12-31')).nets).toEqual({ USD: '0.00' })
  })

  it('a bank statement brought in twice adds nothing; a line is matched to the entry behind it, and not twice', async () => {
    bank = (await post(owner, '/api/books/bank-accounts', { account_name: 'Checking', gl_account_id: acct['1000'] })).bank_account.bank_account_id
    await post(owner, '/api/books/periods', { year: 2025 }, 200)
    const csv = 'Date,Description,Amount\n2025-01-31,MONTHLY FEE,-25.00\n'
    const form = () => {
      const f = new FormData()
      f.append('file', new File([csv], 'jan.csv', { type: 'text/csv' }))
      f.append('format', 'csv')
      f.append('csv_map', JSON.stringify({ date: 'Date', description: 'Description', amount: 'Amount', date_format: 'YYYY-MM-DD' }))
      return { token: owner.token, form: f }
    }
    const first = await api.post(`/api/books/bank-accounts/${bank}/statements`, form())
    expect([first.status, first.json.error]).toEqual([201, undefined])
    expect((await api.post(`/api/books/bank-accounts/${bank}/statements`, form())).status).toBe(200)
    const lines = (await get(owner, `/api/books/bank-accounts/${bank}/lines`)).lines
    expect(lines).toHaveLength(1)
    const entry = (await post(owner, '/api/books/entries', { posting_date: '2025-01-31', memo: 'Bank fee', lines: [{ account_id: acct['6600'], debit: '25.00' }, { account_id: acct['1000'], credit: '25.00' }] })).entry.entry_id
    await post(owner, `/api/books/bank-lines/${lines[0].statement_line_id}/matches`, { entry_id: entry, amount: '25.00' })
    expect((await api.post(`/api/books/bank-lines/${lines[0].statement_line_id}/matches`, { token: owner.token, json: { entry_id: entry, amount: '25.00' } })).status).toBe(400)
  })

  it('a cost set aside, by age, and taken back', async () => {
    const vendor = (await get(owner, '/api/books/accruals?month_end=2025-01-31')).maybe_late[0]
    expect(vendor).toMatchObject({ vendor_name: 'Valley Power (made up)', last_total: '2100.00' })
    const set = await post(accountant, '/api/books/accruals', { month_end: '2025-01-31', vendor_id: vendor.vendor_id, account_id: acct['5200'], amount: '2240.00', basis: 'the meter' })
    expect((await get(owner, '/api/books/accruals?month_end=2025-01-31')).set_aside).toMatchObject([{ entry_id: set.entry_id, amount: '2240.00' }])
    const aged = await get(owner, '/api/books/ageing?as_of=2025-01-31')
    expect(aged.payable[0]).toMatchObject({ total: '2100.00', difference: '0.00', ages: { d1_30: '2100.00' } })
    await post(owner, `/api/books/accruals/${set.entry_id}/take-back`, {})
    expect((await api.post(`/api/books/accruals/${set.entry_id}/take-back`, { token: owner.token })).status).toBe(404)
    expect((await api.get('/api/books/accruals?month_end=2025-01-30', { token: owner.token })).status).toBe(400)
    expect((await api.get('/api/books/ageing', { token: owner.token })).status).toBe(400)
  })

  it('the year closed, reopened and closed again: the same balances, and the history says who and why', async () => {
    const shut = async () => {
      for (const p of (await get(owner, '/api/books/periods')).periods.filter((x: any) => !x.is_closed && x.ends_on <= '2025-12-31')) expectStatus(await api.put(`/api/books/periods/${p.period_id}`, { token: admin.token, json: { closed: true, reason: 'the month is complete' } }), 200, 'close')
    }
    const balances = async () => (await get(owner, '/api/books/trial-balance?as_of=2025-12-31')).rows.map((r: any) => [r.account_number, r.balance]).filter(([, b]: string[]) => b !== '0.00')
    const early = await api.post('/api/books/year-close', { token: owner.token, json: { fiscal_year: 2025 } })
    expect(early.status).toBe(400)
    await shut()
    await post(owner, '/api/books/year-close', { fiscal_year: 2024 }, 200)
    await post(admin, '/api/books/year-close', { fiscal_year: 2025 }, 200)
    const first = await balances()
    expect(first).toEqual([['1000', '9975.00'], ['2000', '-2100.00'], ['3000', '-7900.00'], ['3100', '25.00']])
    await post(owner, '/api/books/year-close/reopen', { fiscal_year: 2025, reason: 'the auditor asked' }, 200)
    await shut()
    await post(owner, '/api/books/year-close', { fiscal_year: 2025, reason: 'closed again after the audit' }, 200)
    expect(await balances()).toEqual(first)
    const events = (await get(owner, '/api/books/events')).events as any[]
    const years = events.filter((e) => /^year\./.test(e.action) && e.details.fiscal_year === 2025).map((e) => [e.action, e.reason, e.user_name === null])
    expect(years).toEqual([['year.closed', 'closed again after the audit', false], ['year.reopened', 'the auditor asked', false], ['year.closed', null, false]])
  })
})
