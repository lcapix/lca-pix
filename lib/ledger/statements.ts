// Bank statements (V2 Phase 2e, migrate-204): read from the bank's export,
// stored one row per transaction, and matched to the payments and entries
// they settle, in parts when they need to be.
//
// OFX (Open Financial Exchange) is the format banks export for accounting
// software. A statement response (STMTRS) names the account (BANKACCTFROM:
// BANKID, ACCTID, ACCTTYPE), its currency (CURDEF), the period (BANKTRANLIST:
// DTSTART, DTEND), each transaction (STMTTRN: TRNTYPE, DTPOSTED, TRNAMT,
// FITID, CHECKNUM, NAME, MEMO) and the ledger balance (LEDGERBAL). Version 1
// is SGML (a value runs to the end of its line, no closing tag); version 2 is
// XML; one reader takes both. TRNAMT is signed from the account holder's
// side (negative is money out). FITID is the bank's id for a transaction and
// what stops a second download adding it again.
//
// A CSV export has no standard; it is read through a column map the person
// gives once per bank, and a line with no id gets a key from its own fields
// and its place among identical lines on the same day.

import { createHash } from 'node:crypto'
import { money, toDb } from '@/lib/exact-money'
import { BooksError, type Conn } from './books'

export interface StatementTransaction {
  posted_on: string
  amount: string
  trn_type: string | null
  fitid: string | null
  check_number: string | null
  payee: string | null
  memo: string | null
}

export interface ParsedStatement {
  bank_id: string | null
  account_id: string | null
  account_type: string | null
  currency: string | null
  starts_on: string | null
  ends_on: string | null
  ledger_balance: string | null
  balance_as_of: string | null
  transactions: StatementTransaction[]
}

/** "19991004", "19991029101003", "20250131120000.000[-5:EST]" -> "1999-10-04". */
export function ofxDate(v: string | null): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(v ?? '')
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

/** A leaf element's value inside `block`: up to the next tag or line end (SGML and XML alike). */
function leaf(block: string, tag: string): string | null {
  const m = new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i').exec(block)
  const v = m?.[1].trim()
  return v ? v.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') : null
}

/** An aggregate's inside (it always closes, in both versions). */
function aggregate(text: string, tag: string): string | null {
  return new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i').exec(text)?.[1] ?? null
}

/** Read one OFX bank statement. Throws a BooksError when it is not one. */
export function parseOfx(text: string): ParsedStatement {
  const stmt = aggregate(text, 'STMTRS')
  if (!stmt) throw new BooksError('This is not an OFX bank statement (no STMTRS).')
  const from = aggregate(stmt, 'BANKACCTFROM') ?? ''
  const list = aggregate(stmt, 'BANKTRANLIST') ?? ''
  const ledger = aggregate(stmt, 'LEDGERBAL') ?? ''
  const transactions: StatementTransaction[] = []
  for (const m of list.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)) {
    const t = m[1]
    const posted = ofxDate(leaf(t, 'DTPOSTED'))
    const amt = leaf(t, 'TRNAMT')
    if (!posted || !amt) throw new BooksError('A transaction in the statement has no date or amount.')
    let amountText: string
    try {
      amountText = toDb(money(amt.replace(',', '.')), 2)!
    } catch {
      throw new BooksError(`A transaction amount is not a number: ${amt}`)
    }
    transactions.push({
      posted_on: posted,
      amount: amountText,
      trn_type: leaf(t, 'TRNTYPE'),
      fitid: leaf(t, 'FITID'),
      check_number: leaf(t, 'CHECKNUM'),
      payee: leaf(t, 'NAME'),
      memo: leaf(t, 'MEMO'),
    })
  }
  const bal = leaf(ledger, 'BALAMT')
  return {
    bank_id: leaf(from, 'BANKID'),
    account_id: leaf(from, 'ACCTID'),
    account_type: leaf(from, 'ACCTTYPE'),
    currency: leaf(stmt, 'CURDEF'),
    starts_on: ofxDate(leaf(list, 'DTSTART')),
    ends_on: ofxDate(leaf(list, 'DTEND')),
    ledger_balance: bal ? toDb(money(bal), 2) : null,
    balance_as_of: ofxDate(leaf(ledger, 'DTASOF')),
    transactions,
  }
}

/** Which column holds what in a bank's CSV (header names), given once per bank. */
export interface CsvMap {
  date: string
  /** One signed column, or separate money-out and money-in columns. */
  amount?: string
  debit?: string
  credit?: string
  description?: string
  id?: string
  check_number?: string
  /** How the dates are written. */
  date_format: 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY'
}

/** RFC 4180 rows: quoted fields may hold commas, quotes ("") and line breaks. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      if (row.some((f) => f.trim() !== '')) rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  row.push(field)
  if (row.some((f) => f.trim() !== '')) rows.push(row)
  return rows
}

function csvDate(v: string, f: CsvMap['date_format']): string | null {
  const s = v.trim()
  const m = f === 'YYYY-MM-DD' ? /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s) : /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)
  if (!m) return null
  const [y, mo, d] = f === 'YYYY-MM-DD' ? [m[1], m[2], m[3]] : f === 'MM/DD/YYYY' ? [m[3], m[1], m[2]] : [m[3], m[2], m[1]]
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`
}

/** Read a CSV statement through its column map. */
export function parseCsv(text: string, map: CsvMap): ParsedStatement {
  const [header, ...body] = csvRows(text)
  if (!header) throw new BooksError('The CSV is empty.')
  const col = (name: string | undefined) => {
    if (!name) return -1
    const i = header.findIndex((h) => h.trim().toLowerCase() === name.trim().toLowerCase())
    if (i < 0) throw new BooksError(`The CSV has no column "${name}".`)
    return i
  }
  const [cDate, cAmount, cDebit, cCredit, cDesc, cId, cCheck] = [map.date, map.amount, map.debit, map.credit, map.description, map.id, map.check_number].map(col)
  if (cAmount < 0 && (cDebit < 0 || cCredit < 0)) throw new BooksError('Name an amount column, or both a money-out and a money-in column.')
  const transactions = body.map((r, i): StatementTransaction => {
    const posted = csvDate(r[cDate] ?? '', map.date_format)
    if (!posted) throw new BooksError(`Row ${i + 2}: the date "${r[cDate] ?? ''}" is not ${map.date_format}.`)
    const num = (v: string | undefined) => {
      const t = (v ?? '').replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1')
      return t === '' ? null : money(t)
    }
    let amt
    try {
      amt = cAmount >= 0 ? num(r[cAmount]) : (num(r[cCredit]) ?? money(0)!).minus(num(r[cDebit]) ?? money(0)!)
    } catch {
      throw new BooksError(`Row ${i + 2}: the amount is not a number.`)
    }
    if (!amt || amt.isZero()) throw new BooksError(`Row ${i + 2}: no amount.`)
    return {
      posted_on: posted,
      amount: toDb(amt, 2)!,
      trn_type: null,
      fitid: cId >= 0 ? r[cId]?.trim() || null : null,
      check_number: cCheck >= 0 ? r[cCheck]?.trim() || null : null,
      payee: cDesc >= 0 ? r[cDesc]?.trim() || null : null,
      memo: null,
    }
  })
  const dates = transactions.map((t) => t.posted_on).sort()
  return {
    bank_id: null, account_id: null, account_type: null, currency: null,
    starts_on: dates[0] ?? null, ends_on: dates[dates.length - 1] ?? null,
    ledger_balance: null, balance_as_of: null, transactions,
  }
}

/**
 * The key a transaction is known by: the bank's FITID, or for one without, a
 * hash of its date, amount, payee and cheque number with its place among the
 * identical lines on the statement (two real $50 fees on one day stay two).
 */
export function dedupeKeys(transactions: StatementTransaction[]): string[] {
  const seen = new Map<string, number>()
  return transactions.map((t) => {
    if (t.fitid) return `fitid:${t.fitid}`
    const base = [t.posted_on, t.amount, t.payee ?? '', t.check_number ?? ''].join('|')
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return `hash:${createHash('sha256').update(`${base}|${n}`).digest('hex')}`
  })
}

/** sha256 of "routing|account": how a bank account is recognised without keeping its number. */
export const accountHash = (bankId: string | null, accountId: string) => createHash('sha256').update(`${bankId ?? ''}|${accountId}`).digest('hex')

export interface ImportResult {
  statement_id: number | null
  document_id: number
  /** The same file was imported before: nothing changed. */
  already_imported: boolean
  added: number
  /** Transactions the account had already (an overlapping statement). */
  skipped: number
}

/**
 * Import a parsed statement for one bank account. The file is a document
 * (its sha256): the same file twice changes nothing; a transaction the
 * account has (same FITID or key) is skipped, so overlapping statements add
 * each transaction once. An OFX statement for another account is refused.
 */
export async function importStatement(
  conn: Conn,
  orgId: number,
  userId: number,
  bankAccountId: number,
  file: { name: string; bytes: Buffer },
  st: ParsedStatement,
): Promise<ImportResult | null> {
  const [bank] = (await conn.query(`SELECT bank_account_id, currency, account_hash FROM bank_accounts WHERE bank_account_id = ? AND org_id = ?`, [
    bankAccountId,
    orgId,
  ]))[0] as any[]
  if (!bank) return null
  if (st.currency && st.currency.toUpperCase() !== String(bank.currency).toUpperCase()) {
    throw new BooksError(`The statement is in ${st.currency}; this bank account is in ${bank.currency}.`)
  }
  if (st.account_id) {
    const hash = accountHash(st.bank_id, st.account_id)
    if (bank.account_hash && bank.account_hash !== hash) throw new BooksError('This statement is for another bank account.')
    if (!bank.account_hash) {
      await conn.query(`UPDATE bank_accounts SET account_hash = ?, bank_id = coalesce(bank_id, ?), account_last4 = ? WHERE bank_account_id = ? AND org_id = ?`, [
        hash, st.bank_id, st.account_id.slice(-4).padStart(4, '0'), bankAccountId, orgId,
      ])
    }
  }
  const contentHash = createHash('sha256').update(file.bytes).digest('hex')
  const [existing] = (await conn.query(`SELECT document_id FROM documents WHERE org_id = ? AND content_hash = ?`, [orgId, contentHash]))[0] as any[]
  if (existing) return { statement_id: null, document_id: Number(existing.document_id), already_imported: true, added: 0, skipped: st.transactions.length }
  const [d] = await conn.query(`INSERT INTO documents (org_id, doc_kind, content_hash, file_name, uploaded_by) VALUES (?, 'bank_statement', ?, ?, ?)`, [
    orgId, contentHash, file.name.slice(0, 255), userId,
  ])
  const documentId = Number((d as any).insertId)
  const [s] = await conn.query(
    `INSERT INTO bank_statements (org_id, bank_account_id, document_id, starts_on, ends_on, ledger_balance, balance_as_of) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [orgId, bankAccountId, documentId, st.starts_on, st.ends_on, st.ledger_balance, st.balance_as_of],
  )
  const statementId = Number((s as any).insertId)
  const keys = dedupeKeys(st.transactions)
  let added = 0
  for (const [i, t] of st.transactions.entries()) {
    const [r] = await conn.query(
      `INSERT INTO bank_statement_lines (org_id, bank_account_id, statement_id, posted_on, amount, trn_type, fitid, check_number, payee, memo, dedupe_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (bank_account_id, dedupe_key) DO NOTHING`,
      [orgId, bankAccountId, statementId, t.posted_on, t.amount, t.trn_type, t.fitid, t.check_number, t.payee?.slice(0, 255) ?? null,
        t.memo?.slice(0, 500) ?? null, keys[i]],
    )
    added += Number((r as any).affectedRows ?? 0)
  }
  return { statement_id: statementId, document_id: documentId, already_imported: false, added, skipped: st.transactions.length - added }
}

/** A bank account's transactions with what is matched and what is not, newest first. */
export async function listStatementLines(conn: Conn, orgId: number, bankAccountId: number, lineId?: number) {
  const [rows] = await conn.query(
    `SELECT l.statement_line_id, l.posted_on::text AS posted_on, l.amount, l.trn_type, l.fitid, l.check_number, l.payee, l.memo,
            coalesce((SELECT sum(m.amount) FROM bank_matches m WHERE m.statement_line_id = l.statement_line_id), 0) AS matched
       FROM bank_statement_lines l
      WHERE l.org_id = ? AND l.bank_account_id = ? AND (?::integer IS NULL OR l.statement_line_id = ?::integer)
      ORDER BY l.posted_on DESC, l.statement_line_id DESC LIMIT 1000`,
    [orgId, bankAccountId, lineId ?? null, lineId ?? null],
  )
  return (rows as any[]).map((r) => {
    const amt = money(r.amount)!
    const matched = money(r.matched)!
    return {
      statement_line_id: Number(r.statement_line_id),
      posted_on: String(r.posted_on),
      amount: toDb(amt, 2)!,
      trn_type: r.trn_type ?? null,
      fitid: r.fitid ?? null,
      check_number: r.check_number ?? null,
      payee: r.payee ?? null,
      memo: r.memo ?? null,
      /** As ERPNext's bank transaction keeps them. */
      allocated: toDb(matched, 2)!,
      unallocated: toDb(amt.abs().minus(matched), 2)!,
    }
  })
}

/** Match part or all of a statement line to a payment or a journal entry. Null when the line is not in these books. */
export async function matchLine(
  conn: Conn,
  orgId: number,
  userId: number,
  lineId: number,
  m: { payment_id?: number; entry_id?: number; amount: unknown },
): Promise<number | null> {
  const [[line]] = (await conn.query(`SELECT statement_line_id FROM bank_statement_lines WHERE statement_line_id = ? AND org_id = ?`, [lineId, orgId])) as any
  if (!line) return null
  if ((m.payment_id === undefined) === (m.entry_id === undefined)) throw new BooksError('Match to a payment or an entry, one of them.')
  let amt
  try {
    amt = money(m.amount)
  } catch {
    throw new BooksError('amount: not an amount')
  }
  if (!amt || !amt.isPositive() || amt.isZero() || amt.decimalPlaces() > 2) throw new BooksError('amount: more than zero, in cents')
  const [r] = await conn.query(`INSERT INTO bank_matches (org_id, statement_line_id, payment_id, entry_id, amount, matched_by) VALUES (?, ?, ?, ?, ?, ?)`, [
    orgId, lineId, m.payment_id ?? null, m.entry_id ?? null, toDb(amt, 2), userId,
  ])
  return Number((r as any).insertId)
}
