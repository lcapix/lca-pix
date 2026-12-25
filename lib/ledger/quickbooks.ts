// Reading a QuickBooks export into opening balances (T9): the Trial balance,
// the A/P and A/R aging detail, or a general ledger with debit and credit
// columns, as QuickBooks Online and Desktop write them (title rows on top,
// group headings, subtotals, a TOTAL row). Nothing is guessed: every total
// the file states is added up again here, to the cent, and one that does not
// tie is named with its row. The reader posts nothing; the opening still ties
// everything before it posts (lib/ledger/opening.ts).

import * as XLSX from 'xlsx'
import { money, toDb, type Money } from '@/lib/exact-money'
import { ledgerRoles, readLedger, type LedgerCheck } from '@/lib/intake/ledger'
import { toTable } from '@/lib/intake/table'
import { limitedRange, readWorkbook, SHEET_LIMITS } from '@/lib/ingest/sheet-reader'
import { BooksError } from './books'

export interface ReadAccount {
  row: number
  code: string | null
  name: string
  debit: string
  credit: string
}
export interface ReadItem {
  row: number
  /** A credit or a payment not yet used is carried as a credit. */
  credit: boolean
  party: string
  number: string
  date: string
  due_date: string | null
  open_amount: string
}
export interface TotalCheck {
  row: number
  what: string
  /** What the file says, and what its rows add to. */
  said: string
  adds_to: string
  ties: boolean
}
export interface QuickBooksRead {
  kind: 'trial_balance' | 'payables' | 'receivables' | 'general_ledger'
  as_of: string | null
  accounts: ReadAccount[]
  items: ReadItem[]
  totals: { debit: string; credit: string } | { open: string }
  checks: TotalCheck[]
  problems: Array<{ row: number; problem: string }>
  /** A ledger from another system: its debits against its credits, whole and by fund, company and entry. */
  ledger?: LedgerCheck
}

const zero = () => money(0)!
const text = (m: Money) => toDb(m, 2)!
const cell = (v: unknown) => String(v ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()

/** "$1,234.50", "(12.00)", "-12.00", "12.00-" or a workbook's number, exact; null when blank, undefined when it is not an amount in cents. */
export function amountOf(v: unknown): Money | null | undefined {
  if (typeof v === 'number') {
    // A workbook keeps binary numbers: 1234.5600000000001 is 1234.56, and 0.005 is not an amount in cents.
    const m = money(v)!
    const c = m.toDecimalPlaces(2)
    return m.minus(c).abs().lessThan('0.000001') ? c : undefined
  }
  let s = cell(v)
  if (!s) return null
  let negative = false
  if (/^\(.*\)$/.test(s)) [negative, s] = [true, s.slice(1, -1)]
  s = s.replace(/^(-?)\s*(?:US)?\$\s*/i, '$1').trim()
  if (/^-/.test(s)) [negative, s] = [!negative, s.slice(1).replace(/^\s*\$\s*/, '')]
  else if (/-$/.test(s)) [negative, s] = [!negative, s.slice(0, -1).trim()]
  if (!/^(\d{1,3}(,\d{3})+|\d+)?(\.\d{0,2})?$/.test(s) || !/\d/.test(s)) return undefined
  const m = money(s.replace(/,/g, '').replace(/^\./, '0.').replace(/\.$/, ''))!
  return negative ? m.negated() : m
}

const iso = (y: number, m: number, d: number): string | null => {
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** A date as QuickBooks writes it; `dayFirst` when another date of the file shows the day comes first. */
export function dateOf(v: unknown, dayFirst = false): string | null {
  if (typeof v === 'number') {
    const p = v > 0 && v < 200000 ? XLSX.SSF.parse_date_code(v) : null
    return p ? iso(p.y, p.m, p.d) : null
  }
  const s = cell(v)
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(s)
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]
    return dayFirst ? iso(y, +m[2], +m[1]) : iso(y, +m[1], +m[2])
  }
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(s)
  if (m) return iso(+m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2])
  return null
}

/** The day the report is as of, from its title rows: "As of December 31, 2024", or the end of "January - December 2024". */
function asOfTitle(rows: unknown[][]): string | null {
  for (const r of rows) {
    for (const c of r) {
      const s = cell(c)
      const day = /([A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2}\/\d{1,2}\/\d{2,4})\s*$/.exec(s)
      if (day && (/as of|all dates|through| - |–|^[A-Za-z]{3,9} \d/i.test(s))) return dateOf(day[1])
      const month = /([A-Za-z]{3,9})\.? (\d{4})\s*$/.exec(s)
      const m = month ? MONTHS.indexOf(month[1].slice(0, 3).toLowerCase()) : -1
      if (month && m >= 0) return new Date(Date.UTC(+month[2], m + 1, 0)).toISOString().slice(0, 10)
    }
  }
  return null
}

/** "1000 · Checking" or "1000 Checking" -> its number and its name. */
function accountOf(s: string): { code: string | null; name: string } {
  const m = /^(\d{3,}(?:[-.]\d+)*)\s*(?:·|:|-)?\s+(.+)$/.exec(s)
  return m ? { code: m[1], name: m[2] } : { code: null, name: s }
}

type Cols = Record<'date' | 'due' | 'type' | 'num' | 'party' | 'open' | 'debit' | 'credit' | 'account' | 'code' | 'balance', number>
const NAMES: Array<[keyof Cols, RegExp]> = [
  ['date', /^(date|transaction date|trans date)$/],
  ['due', /^due date$/],
  ['type', /^(transaction type|type)$/],
  ['num', /^(num|no\.?|number|doc num|ref no\.?|#)$/],
  ['party', /^(vendor|supplier|customer|name|vendor display name|customer display name|customer full name)$/],
  ['open', /^open balance$/],
  ['balance', /^balance$/],
  ['debit', /^debits?$/],
  ['credit', /^credits?$/],
  ['account', /^(account|account name|full name|distribution account)$/],
  ['code', /^(account (#|no\.?|number|code)|acct (#|no\.?))$/],
]
function header(r: unknown[]): Cols {
  const cols = Object.fromEntries(NAMES.map(([k]) => [k, -1])) as Cols
  r.forEach((c, i) => {
    const s = cell(c).toLowerCase()
    const hit = NAMES.find(([k, re]) => cols[k] < 0 && re.test(s))
    if (hit) cols[hit[0]] = i
  })
  return cols
}

const TOTAL = /^(total|totals)\b(?:\s+for\b)?\s*[:-]?\s*/i

/** One sheet's rows, read. Null when it is none of the reports. */
export function readQuickBooksRows(rows: unknown[][]): QuickBooksRead | null {
  let at = -1
  let cols = header([])
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const c = header(rows[i] ?? [])
    if ((c.debit >= 0 && c.credit >= 0) || (c.open >= 0 && c.date >= 0)) {
      at = i
      cols = c
      break
    }
  }
  if (at < 0) return null
  // QuickBooks leaves the header of its account column blank. A first column headed as something else, with no account
  // column named, is another system's file (read by readOtherLedger), or its first column would pass for the account.
  if (cols.open < 0 && cols.account < 0 && cols.code < 0 && cols.date < 0 && cell((rows[at] ?? [])[0]) && cols.debit !== 0 && cols.credit !== 0) return null
  const title = rows.slice(0, at)
  const titles = title.flat().map(cell).join(' ').toLowerCase()
  const body = rows.slice(at + 1).map((r, i) => ({ r, row: at + i + 2 })).filter(({ r }) => r.some((c) => cell(c)))
  const as_of = asOfTitle(title)
  const problems: QuickBooksRead['problems'] = []
  const checks: TotalCheck[] = []
  const first = (r: unknown[]) => cell(r.find((c) => cell(c)))
  const check = (row: number, what: string, said: Money, adds: Money) =>
    checks.push({ row, what, said: text(said), adds_to: text(adds), ties: said.equals(adds) })
  const amt = (row: number, v: unknown, what: string): Money => {
    const m = amountOf(v)
    if (m === undefined) problems.push({ row, problem: `${what}: "${cell(v)}" is not an amount in dollars and cents.` })
    return m ?? zero()
  }

  if (cols.open >= 0) {
    const vendorSide = /vendor|supplier/.test((rows[at] ?? []).map(cell).join(' ').toLowerCase()) || /a\/?p |payable|unpaid bills/.test(titles)
    const customerSide = /customer/.test((rows[at] ?? []).map(cell).join(' ').toLowerCase()) || /a\/?r |receivable|open invoices/.test(titles)
    if (vendorSide === customerSide) return null
    // Day first when some date can only be read that way.
    const dayFirst = body.some(({ r }) => [cols.date, cols.due].some((c) => c >= 0 && typeof r[c] !== 'number' && dateOf(r[c]) === null && dateOf(r[c], true) !== null))
    const items: ReadItem[] = []
    let group = ''
    let groupSum = zero()
    let all = zero()
    for (const { r, row } of body) {
      const label = first(r)
      if (TOTAL.test(label)) {
        const said = amt(row, r[cols.open], label)
        const grand = /^totals?$/i.test(label)
        check(row, label, said, grand ? all : groupSum)
        if (!grand) groupSum = zero()
        continue
      }
      const raw = r[cols.open]
      if (cell(r[cols.date]) === '') {
        if (cell(raw) === '') group = label
        else problems.push({ row, problem: `"${label}" has an open balance and no date.` })
        continue
      }
      const open = amt(row, raw, 'Open balance')
      groupSum = groupSum.plus(open)
      all = all.plus(open)
      if (open.isZero()) continue
      const date = dateOf(r[cols.date], dayFirst)
      const party = cols.party >= 0 ? cell(r[cols.party]) : group
      if (!date) problems.push({ row, problem: `"${cell(r[cols.date])}" is not a date.` })
      if (!party) problems.push({ row, problem: 'No name on the row.' })
      if (!date || !party) continue
      items.push({
        row, credit: open.isNegative(), party,
        number: (cols.num >= 0 && cell(r[cols.num])) || `${cell(r[cols.type]) || 'No number'} ${date}`,
        date, due_date: cols.due >= 0 ? dateOf(r[cols.due], dayFirst) : null, open_amount: text(open.abs()),
      })
    }
    return { kind: vendorSide ? 'payables' : 'receivables', as_of, accounts: [], items, totals: { open: text(all) }, checks, problems }
  }

  const ledger = cols.date >= 0
  const by = new Map<string, { row: number; code: string | null; name: string; debit: Money; credit: Money }>()
  let debit = zero()
  let credit = zero()
  let group: { name: string; debit: Money; credit: Money } | null = null
  for (const { r, row } of body) {
    const label = first(r)
    if (TOTAL.test(label)) {
      const rest = label.replace(TOTAL, '')
      const [d, c] = [amt(row, r[cols.debit], label), amt(row, r[cols.credit], label)]
      const sums = rest && ledger ? group : { debit, credit }
      if (!rest || (group && group.name === rest)) {
        check(row, `${label}, debits`, d, sums!.debit)
        check(row, `${label}, credits`, c, sums!.credit)
      }
      if (rest) group = null
      continue
    }
    const [hasDebit, hasCredit] = [cell(r[cols.debit]) !== '', cell(r[cols.credit]) !== '']
    if (/^beginning balance$/i.test(label) && !hasDebit && !hasCredit) {
      // What the account held before the file starts, given in the Balance column alone: neither a debit nor a credit.
      const b = cols.balance >= 0 ? amountOf(r[cols.balance]) : null
      if (b === undefined || (b && !b.isZero())) problems.push({ row, problem: `${group?.name ?? 'An account'} starts with a balance the file gives no debit or credit for. Export the trial balance instead.` })
      continue
    }
    if (!hasDebit && !hasCredit) {
      if (ledger && cell(r[cols.date]) === '') group = { name: label, debit: zero(), credit: zero() }
      continue
    }
    const named = cols.account >= 0 ? cell(r[cols.account]) : ledger ? (group?.name ?? '') : label
    if (!named) {
      problems.push({ row, problem: 'An amount with no account.' })
      continue
    }
    const read = accountOf(named)
    const code = (cols.code >= 0 && cell(r[cols.code])) || read.code
    const name = cols.code >= 0 ? named : read.name
    let [d, c] = [amt(row, r[cols.debit], name), amt(row, r[cols.credit], name)]
    debit = debit.plus(d)
    credit = credit.plus(c)
    if (group) {
      group.debit = group.debit.plus(d)
      group.credit = group.credit.plus(c)
    }
    const key = `${code ?? ''}|${name}`
    const a = by.get(key) ?? { row, code, name, debit: zero(), credit: zero() }
    a.debit = a.debit.plus(d)
    a.credit = a.credit.plus(c)
    by.set(key, a)
  }
  if (!debit.equals(credit)) checks.push({ row: at + 1, what: 'Debits and credits', said: text(debit), adds_to: text(credit), ties: false })
  const accounts = [...by.values()].flatMap((a) => {
    const net = a.debit.minus(a.credit)
    return net.isZero() ? [] : [{ row: a.row, code: a.code, name: a.name, debit: net.isNegative() ? '0.00' : text(net), credit: net.isNegative() ? text(net.negated()) : '0.00' }]
  })
  return { kind: ledger ? 'general_ledger' : 'trial_balance', as_of, accounts, items: [], totals: { debit: text(debit), credit: text(credit) }, checks, problems }
}

/**
 * T9: a trial balance or a general ledger from another system, one row an account or many, with a debit and a credit
 * column or one signed amount: summed by account and checked as Records checks it (lib/intake/ledger.ts).
 */
function readOtherLedger(buf: Buffer, filename: string): QuickBooksRead | null {
  const t = toTable(buf, filename)
  const roles = ledgerRoles(t)
  if (!roles) return null
  const { lines, ledger } = readLedger(t, roles, filename)
  const difference = money(ledger.difference)!
  const checks: TotalCheck[] = ledger.stated.flatMap((s) => (ledger.signed
    ? [{ row: s.row, what: s.label, said: s.debits, adds_to: ledger.difference, ties: s.ties }]
    : [{ row: s.row, what: `${s.label}, debits`, said: s.debits, adds_to: ledger.debits, ties: s.debits === ledger.debits }, { row: s.row, what: `${s.label}, credits`, said: s.credits, adds_to: ledger.credits, ties: s.credits === ledger.credits }]))
  if (!difference.isZero()) checks.push({ row: t.headerRow, what: 'Debits and credits', said: ledger.debits, adds_to: ledger.credits, ties: false })
  return {
    kind: ledger.rows > lines.length ? 'general_ledger' : 'trial_balance', as_of: null, items: [],
    // A row here is an account's place in the summed list: it may stand for many rows of the file.
    accounts: lines.flatMap(({ fields: f }, i) => {
      const net = money(f.amount)!
      const code = String(f.account), name = String(f.name)
      return net.isZero() ? [] : [{ row: i + 1, code: code === name ? null : code, name, debit: net.isNegative() ? '0.00' : text(net), credit: net.isNegative() ? text(net.negated()) : '0.00' }]
    }),
    totals: { debit: ledger.debits, credit: ledger.credits }, checks,
    problems: [...ledger.unread.map((u) => ({ row: u.row, problem: `"${u.said}" is not an amount.` })), ...ledger.noAccount.map((row) => ({ row, problem: 'An amount with no account.' }))],
    ledger,
  }
}

/** The first sheet of the file that is one of the reports. Refuses a file that is none, or one cut by the size limit. */
export function readQuickBooks(buf: Buffer, filename: string): QuickBooksRead {
  const { wb } = readWorkbook(buf, filename)
  for (const name of wb.SheetNames.slice(0, SHEET_LIMITS.maxSheets)) {
    const ws = wb.Sheets[name]
    const { range, truncated } = limitedRange(ws)
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', raw: true, blankrows: true, ...(range ? { range } : {}) })
    const read = readQuickBooksRows(rows)
    if (!read) continue
    const full = ws['!fullref'] as string | undefined
    if (truncated || (full && XLSX.utils.decode_range(full).e.r > XLSX.utils.decode_range(ws['!ref'] ?? 'A1').e.r)) {
      throw new BooksError(`This file is longer than ${SHEET_LIMITS.maxRows.toLocaleString('en-US')} rows, so its totals cannot be checked. Export the trial balance instead.`)
    }
    return read
  }
  const other = readOtherLedger(buf, filename)
  if (other) return other
  throw new BooksError('This is not a report the opening can read. In QuickBooks, open the Trial balance, the A/P aging detail or the A/R aging detail as of your last day, and export it to Excel or CSV.')
}
