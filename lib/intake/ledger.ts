/**
 * T9: a general ledger, a journal or a trial balance dropped on Records, as an accounting system or a government
 * publishes it: debit and credit columns, or one signed amount a row (a debit above zero, a credit below), with its
 * account, and often its fund, its company or agency, and its journal entry.
 *
 * It is read as spend by account (one line an account, debit less credit), and checked as a ledger: debits against
 * credits over the whole file and by each fund, company or agency and journal entry, exact to the cent. What does not
 * balance is named with its difference; nothing is ever put in to make it tie. Rules by header words and values only.
 */
import { money, toDb, type Money } from '@/lib/exact-money'
import { simulatedTag, type Line, type Read } from './read'
import type { Proposal } from './rules'
import type { Table } from './table'

/** A fund, a company or agency, or a journal entry whose debits and credits differ. Amounts in dollars and cents. */
export interface LedgerOut { code: string; name: string; rows: number; debits: string; credits: string; difference: string; row: number }
export interface LedgerCheck {
  rows: number
  debits: string
  credits: string
  /** Debits less credits: "0.00" when the ledger balances. */
  difference: string
  /** One column of signed amounts, not a debit and a credit column. */
  signed: boolean
  /** By each column a ledger balances by: how many there are, and the ones that do not (at most OUT_KEPT, widest first). */
  by: Array<{ what: string; count: number; out: number; list: LedgerOut[] }>
  /** Rows whose amount is the whole difference (its other side may be missing) or half of it (it may be on the wrong side). */
  hints: Array<{ row: number; account: string; amount: string; half: boolean }>
  /** The file's own totals of everything, each against its rows (one signed amount: `debits` is the net, `credits` empty). */
  stated: Array<{ row: number; label: string; debits: string; credits: string; ties: boolean }>
  /** Rows with an amount that does not read as one: left out, never guessed. */
  unread: Array<{ row: number; said: string }>
  /** Rows with an amount and no account: counted in the debits and credits, in no account. */
  noAccount: number[]
}
/** At most this many out of balance are kept by name; the count is always whole. */
export const OUT_KEPT = 200

/** What a column of a ledger can be, in the order a person reads them (the reading step offers these). */
export const LEDGER_ROLES = ['account', 'account_name', 'type', 'debit', 'credit', 'amount', 'fund', 'fund_name', 'entity', 'entity_name', 'year', 'date', 'entry', 'label']

const words = (h: string) => h.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9#]+/g, ' ').trim()
const CODE = '(?: ?(?:nbr|num|number|no|code|cd|id|#))?'
const NAME = ' ?(?:name|descr|desc|description|title|text)'
const ENTITY = '(agency|company|business unit|legal entity|entity|subsidiary|organi[sz]ation)'
const RULES: Array<[string, RegExp, string]> = [
  ['debit', /^(?:(?:total|posted|period|net) )*(?:debits?|dr)(?: (?:amount|amt|balance|total))?$/, 'header names the debit'],
  ['credit', /^(?:(?:total|posted|period|net) )*(?:credits?|cr)(?: (?:amount|amt|balance|total))?$/, 'header names the credit'],
  ['account_name', new RegExp(`^(?:(?:gl|ledger|main|natural) )?(?:account|acct)${NAME}$`), "header names the account's name"],
  ['account', new RegExp(`^(?:(?:gl|ledger|main|natural) )?(?:account|acct)${CODE}$`), 'header names the account'],
  ['type', /^(?:account|acct) ?(?:type|class|category)$|^type$/, 'header names what kind of account'],
  ['fund_name', new RegExp(`^fund${NAME}$`), "header names the fund's name"],
  ['fund', new RegExp(`^fund${CODE}$`), 'header names the fund'],
  ['entity_name', new RegExp(`^${ENTITY}${NAME}$`), 'header names the company or agency'],
  ['entity', new RegExp(`^${ENTITY}${CODE}$`), "header names the company or agency's number"],
  ['amount', /^(?:(?:posted|total|net|period|transaction|functional|local|base|gl|ending) )*(?:amount|amt|balance)$|^net$/, 'header names the amount'],
  ['year', /^(?:(?:fiscal|calendar|accounting|budget) ?)?(?:year|yr)$|^fy$/, 'header names the year'],
  ['date', /^(?:(?:posting|posted|entry|accounting|effective|journal|gl|transaction) )?date$/, 'header names when'],
  ['entry', /^(?:journal )?entry(?: (?:no|number|id|#))?$|^journal(?: (?:id|no|number|#))?$|^je(?: (?:no|number|#))?$|^voucher(?: (?:no|number|#))?$/, 'header names the entry'],
  ['label', /^(?:label|memo|narration|description|line description)$/, 'header names what the line was for'],
]
/** Words that say a table of signed amounts is a ledger, not a list of spending. */
const LEDGER_WORDS = /^(?:(?:general )?ledger(?: (?:name|type|group))?|journal(?: .*)?|gl .*|(?:accounting|posting|fiscal) period|posted .*)$/

/** An amount as a ledger writes it, exact: "1,234.50", "(12.00)", "12.00-", "12.00 CR", "$5", "-3.2000"; null when blank, undefined when it does not read as one. */
export function ledgerAmount(v: string | undefined): Money | null | undefined {
  let s = String(v ?? '').replace(/\u00a0/g, ' ').trim()
  if (!s || /^-+$/.test(s)) return null
  let negative = false
  const flip = (re: RegExp) => { if (re.test(s)) { negative = !negative; s = s.replace(re, '').trim() } }
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1).trim() }
  flip(/ ?cr$/i)
  s = s.replace(/ ?dr$/i, '').trim()
  flip(/^-/)
  s = s.replace(/^(?:US)?\$ ?/i, '')
  flip(/^-/); flip(/-$/)
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?$/.test(s) || !/\d/.test(s)) return undefined
  const m = money(s.replace(/,/g, '').replace(/^\./, '0.').replace(/\.$/, ''))!
  // A workbook's sum can end in binary dust (1234.5600000000001): within a millionth of a cent it is the cents.
  const c = m.toDecimalPlaces(2)
  const x = m.minus(c).abs().lessThan('0.00000001') ? c : m
  return negative ? x.negated() : x
}

/** "1234567.80" as "$1,234,567.80", from its text: exact, never through a number. */
export const dollarText = (v: string) => {
  const [whole, cents] = v.replace(/^-/, '').split('.')
  return `${v.startsWith('-') ? '-' : ''}$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${cents ? `.${cents}` : ''}`
}
const zero = () => money(0)!
const text = (m: Money) => toDb(m, 2)!
/** The first column whose header has a word in it, for a ledger whose own name for the column is longer ("Local account"). */
const holding = (headers: string[], taken: Record<string, unknown>, re: RegExp, not: RegExp) => headers.find((h) => !(h in taken) && re.test(words(h)) && !not.test(words(h)))

/**
 * Each column's role when the table is a ledger, else null. It is one when it has a debit and a credit column with
 * amounts in both, or when a header says ledger, journal or accounting period and its one amount column holds both
 * sides (the smaller at least half the larger: a list of spending with a few refunds has one side, and is not a ledger).
 */
export function ledgerRoles(t: Table): Record<string, Proposal<string>> | null {
  const out: Record<string, Proposal<string>> = {}
  const has = (role: string) => Object.keys(out).find((h) => out[h].value === role)
  // A column with nothing in it has no role: another may hold what its header names.
  const headers = t.headers.filter((h) => t.rows.some((r) => String(r.cells[h] ?? '').trim()))
  for (const h of headers) {
    const hit = RULES.find(([role, re]) => !has(role) && re.test(words(h)))
    if (hit) out[h] = { value: hit[0], reason: hit[2], sure: false }
  }
  const debit = has('debit'), credit = has('credit'), amount = has('amount')
  const any = (h: string) => t.rows.some((r) => { const m = ledgerAmount(r.cells[h]); return !!m && !m.isZero() })
  if (debit && credit) {
    if (!any(debit) || !any(credit)) return null
  } else {
    if (!amount || !t.headers.some((h) => LEDGER_WORDS.test(words(h)))) return null
    let up = zero(), down = zero()
    for (const r of t.rows) { const m = ledgerAmount(r.cells[amount]); if (m) { if (m.isNegative()) down = down.minus(m); else up = up.plus(m) } }
    const [less, more] = up.lessThan(down) ? [up, down] : [down, up]
    if (less.isZero() || less.times(2).lessThan(more)) return null
  }
  if (!has('account') && !has('account_name')) {
    const h = holding(headers, out, /account|acct/, /accounting|type|class|category|name|descr|desc$/)
    if (!h) return null
    out[h] = { value: 'account', reason: 'header names an account', sure: false }
  }
  if (!has('fund') && !has('fund_name')) {
    const h = holding(headers, out, /fund/, /refund|funding|funded|type|class|category|name|descr|desc$/)
    if (h) out[h] = { value: 'fund', reason: 'header names a fund', sure: false }
  }
  return out
}
/** Whether a table with these roles is read as a ledger: a debit and a credit, or a signed amount in a table that is one. */
export const isLedger = (t: Table, roles: Record<string, { value: string }>): boolean => {
  const v = new Set(Object.values(roles).map((r) => r.value))
  if (!v.has('account') && !v.has('account_name')) return false
  return (v.has('debit') && v.has('credit')) || (v.has('amount') && ledgerRoles(t) !== null)
}

/** A row that sums the ones above it. The file's own last word on its debits and credits is checked against its rows. */
const SUBTOTAL = /^(total\b|gross (profit|margin)\b|net (income|operating income|profit|loss|other income)\b)/i
const GRAND = /^(grand |report )?totals?:?$/i

interface Sum { code: string; name: string; rows: number; row: number; debits: Money; credits: Money }
const add = (into: Map<string, Sum>, code: string, name: string, row: number, d: Money, c: Money) => {
  const s = into.get(code)
  if (!s) into.set(code, { code, name, rows: 1, row, debits: d, credits: c })
  else { s.rows++; s.debits = s.debits.plus(d); s.credits = s.credits.plus(c); if (!s.name) s.name = name }
}

/** What a fund, a company or an entry column is called, from its own header ("AGENCYNBR": agency). */
function entityWord(h: string): string {
  const m = new RegExp(`^${ENTITY}`).exec(words(h))
  return m ? m[1] : 'company'
}

/**
 * The ledger read: one line an account (debit less credit, exact), and the check. A row whose amount does not read, or
 * that names no account, is said with its row. A file of one year with no
 * dates puts each line in that year.
 */
export function readLedger(t: Table, roles: Record<string, { value: string }>, file: string): Read & { ledger: LedgerCheck } {
  const col = (r: string) => Object.keys(roles).find((h) => roles[h].value === r)
  const acct = col('account'), nameCol = col('account_name'), type = col('type'), debit = col('debit'), credit = col('credit'), amount = col('amount')
  const date = col('date'), yearCol = col('year'), entry = col('entry')
  const signed = !(debit && credit)
  const said = (r: Table['rows'][number], h: string | undefined) => (h ? String(r.cells[h] ?? '').trim() : '')

  const accounts = new Map<string, { ref: string; name: string; type?: string; amount: Money; rows: number; first: number; from?: string; to?: string }>()
  const sides: Array<{ what: string; groups: Map<string, Sum>; of: (r: Table['rows'][number]) => [string, string] }> = []
  const side = (what: string, code: string | undefined, name: string | undefined) => {
    if (code || name) sides.push({ what, groups: new Map(), of: (r) => [said(r, code) || said(r, name), code ? said(r, name) : ''] })
  }
  side('fund', col('fund'), col('fund_name'))
  const ent = col('entity') ?? col('entity_name')
  if (ent) side(entityWord(ent), col('entity'), col('entity_name'))
  if (entry) {
    // An export that names the entry on its first row only: the rows under it are the same entry.
    let last = ''
    sides.push({ what: 'journal entry', groups: new Map(), of: (r) => { last = said(r, entry) || last; return [last, ''] } })
  }

  const unread: LedgerCheck['unread'] = [], noAccount: number[] = [], stated: Array<{ row: number; label: string; d: Money; c: Money }> = []
  const kept: Array<{ row: number; account: string; v: Money }> = []
  const years = new Set<string>()
  let debits = zero(), credits = zero(), rows = 0
  // Some systems write every credit with a minus sign, in a credit column of its own. Taken as it stands, such a ledger
  // could never balance, so the sign says "credit" once more. One minus among credits without is a credit taken back.
  const inCredit = signed ? [] : t.rows.map((r) => ledgerAmount(r.cells[credit!])).filter((m): m is Money => !!m && !m.isZero())
  const minusCredits = inCredit.length > 0 && inCredit.every((m) => m.isNegative())
  for (const r of t.rows) {
    const code = said(r, acct), nm = said(r, nameCol), label = nm || code
    let d: Money, c: Money
    if (!signed && (said(r, debit) || said(r, credit))) {
      const a = ledgerAmount(r.cells[debit!]), b = ledgerAmount(r.cells[credit!])
      if (a === undefined || b === undefined) { unread.push({ row: r.row, said: said(r, a === undefined ? debit : credit) }); continue }
      d = a ?? zero(); c = b ? (minusCredits ? b.negated() : b) : zero()
    } else {
      if (!amount) continue
      const v = ledgerAmount(r.cells[amount])
      if (v === undefined) { unread.push({ row: r.row, said: said(r, amount) }); continue }
      if (v === null) continue
      d = v.isNegative() ? zero() : v; c = v.isNegative() ? v.negated() : zero()
    }
    if (SUBTOTAL.test(label) || GRAND.test(label)) { stated.push({ row: r.row, label, d, c }); continue }
    const v = d.minus(c)
    rows++
    debits = debits.plus(d); credits = credits.plus(c)
    for (const s of sides) { const [k, n] = s.of(r); add(s.groups, k, n, r.row, d, c) }
    if (yearCol) { const y = ledgerAmount(r.cells[yearCol]); if (y && y.isInteger() && y.greaterThan(1900) && y.lessThan(2200)) years.add(y.toFixed(0)) }
    if (!label) { noAccount.push(r.row); continue }
    kept.push({ row: r.row, account: code && nm ? `${code} ${nm}` : label, v })
    const day = said(r, date).slice(0, 10)
    const key = `${code}|${nm}`, had = accounts.get(key)
    if (had) {
      had.amount = had.amount.plus(v); had.rows++
      if (day && (!had.from || day < had.from)) had.from = day
      if (day && (!had.to || day > had.to)) had.to = day
    } else accounts.set(key, { ref: code || nm, name: nm || code, ...(said(r, type) ? { type: said(r, type) } : {}), amount: v, rows: 1, first: r.row, ...(day ? { from: day, to: day } : {}) })
  }

  // One line an account, as every spend file is read; an account of several rows says how many.
  const several = rows > accounts.size
  const year = !date && years.size === 1 ? [...years][0] : null
  const lines: Line[] = [...accounts.values()].map((a) => ({
    ref: (date && !signed) || several ? `${file}, account ${a.name} (${a.rows} row${a.rows === 1 ? '' : 's'})` : `${file} row ${a.first}`,
    fields: {
      account: a.ref, name: a.name, amount: a.amount.toDecimalPlaces(2).toNumber(), ...(a.type ? { type: a.type } : {}), ...((date && !signed) || several ? { rows: a.rows } : {}),
      ...(a.from ? { period_start: a.from, period_end: a.to! } : {}),
    },
  }))

  const difference = debits.minus(credits)
  const off = !difference.toDecimalPlaces(2).isZero()
  const flags: Read['flags'] = []
  const usd = (m: Money) => dollarText(text(m))
  if (off) flags.push({ code: 'does_not_balance', text: `Debits are ${usd(debits)} and credits ${usd(credits)}: ${usd(difference.abs())} ${difference.isNegative() ? 'more credits' : 'more debits'}.` })
  const grand = stated.filter((x) => GRAND.test(x.label)).map((s) => ({ ...s, ties: signed ? s.d.minus(s.c).minus(difference).toDecimalPlaces(2).isZero() : s.d.minus(debits).toDecimalPlaces(2).isZero() && s.c.minus(credits).toDecimalPlaces(2).isZero() }))
  for (const s of grand.filter((x) => !x.ties)) {
    flags.push({ code: 'total_off', text: signed
      ? `The total on row ${s.row} is ${text(s.d.minus(s.c))}; the rows come to ${text(difference)}.`
      : `The total on row ${s.row} gives debits ${usd(s.d)} and credits ${usd(s.c)}; the rows come to ${usd(debits)} and ${usd(credits)}.` })
  }
  const many = (n: number) => n.toLocaleString('en-US')
  const rowsSaid = (xs: number[]) => `${xs.slice(0, 5).join(', ')}${xs.length > 5 ? ` and ${many(xs.length - 5)} more` : ''}`
  if (unread.length) flags.push({ code: 'amount_not_read', text: `${many(unread.length)} row${unread.length === 1 ? ' has an amount' : 's have amounts'} that could not be read and ${unread.length === 1 ? 'is' : 'are'} not counted: row ${rowsSaid(unread.map((u) => u.row))}.` })
  if (noAccount.length) flags.push({ code: 'no_account', text: `${many(noAccount.length)} row${noAccount.length === 1 ? ' names' : 's name'} no account: counted in the debits and credits, in no account. Row ${rowsSaid(noAccount)}.` })

  const by = sides.filter((s) => s.groups.size > 1).map((s) => {
    const outs = [...s.groups.values()].map((g) => ({ g, diff: g.debits.minus(g.credits) })).filter((x) => !x.diff.toDecimalPlaces(2).isZero())
      .sort((a, b) => b.diff.abs().comparedTo(a.diff.abs()))
    return { what: s.what, count: s.groups.size, out: outs.length, list: outs.slice(0, OUT_KEPT).map(({ g, diff }) => ({ code: g.code, name: g.name, rows: g.rows, debits: text(g.debits), credits: text(g.credits), difference: text(diff), row: g.row })) }
  })
  const hints = off ? kept.flatMap(({ row, account, v }) => {
    const whole = v.abs().eq(difference.abs()), half = v.times(2).eq(difference)
    return whole || half ? [{ row, account, amount: text(v), half: !whole }] : []
  }).slice(0, 5) : []

  const out: Read & { ledger: LedgerCheck } = {
    lines, totals: { amount: difference.toDecimalPlaces(2).toNumber() }, values: { spend: 'yes' }, questions: [], flags,
    ...(date && !signed ? { notes: [`${t.rows.length} journal items summed by account into ${lines.length} accounts.`] }
      : several ? { notes: [`${many(rows)} ledger rows summed by account into ${many(lines.length)} accounts`] } : {}),
    ledger: { rows, debits: text(debits), credits: text(credits), difference: text(difference), signed, by, hints,
      stated: grand.map((s) => ({ row: s.row, label: s.label, debits: text(signed ? s.d.minus(s.c) : s.d), credits: signed ? '' : text(s.c), ties: s.ties })),
      unread: unread.slice(0, OUT_KEPT), noAccount: noAccount.slice(0, OUT_KEPT) },
  }
  if (minusCredits) out.notes = [...(out.notes ?? []), 'Every credit in the file has a minus sign: read as credits']
  simulatedTag(t, out)
  if (year && out.values.year == null) {
    out.values.year = Number(year)
    for (const l of lines) Object.assign(l.fields, { period_start: `${year}-01-01`, period_end: `${year}-12-31` })
    if (/fiscal|budget|^fy$/.test(words(yearCol!))) out.notes = [...(out.notes ?? []), `The file gives a fiscal year, ${year}, and no dates, so its rows are put in ${year}`]
  }
  out.values.accounts = lines.length
  return out
}
