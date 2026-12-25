'use client'

// Opening balances (V2 Phase 8, D17): the old books brought in at a cut-over
// month end. The trial balance comes as a CSV with its columns mapped and
// each row given an account of these books; the open bills and the fixed
// assets behind the control accounts come the same way. Check gives the tie
// report; Post is there only when the opening checked ties to the cent and
// nothing changed since. Once posted, the page shows the opening and whether
// the books at the cut-over still equal it.

import { useMemo, useState } from 'react'
import { Button, Callout, Card, ErrorCard, KeyValue, SavedLine } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { csvRows } from '@/lib/books/csv'
import { booksDate, booksMoney } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, FormRow, useBooksNames } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksAction } from './use-books-action'
import { LedgerCheck } from '@/components/lcapix/records/ledger-check'
import type { LedgerCheck as Ledger } from '@/lib/intake/ledger'
import { OPENING_ROWS, tooManyRows } from '@/lib/ledger/opening-limits'
import { useBooksApi } from './use-books-api'

type Check = { check: string; ok: boolean; what: string }
type Report = {
  as_of: string
  ties: boolean
  totals: { debit: string; credit: string }
  checks: Check[]
  accounts: Array<{ account_id: number; account_number: string; account_name: string; trial_balance: string; behind_it: string | null; stands_for: string[]; difference: string | null }>
  unmapped: Array<{ row: number; code: string | null; name: string }>
  problems: Array<{ section: string; row: number; problem: string }>
  notes: string[]
}
type Opening = {
  as_of: string
  source_system: string
  imported_at: string
  lines: Array<{ line_no: number; code: string | null; name: string; debit: string; credit: string; account_number: string; account_name: string }>
  brought_in: { bills: number; invoices: number; assets: number; stock: number }
  ties_now: boolean
  differences: unknown[]
}

/** A total the file states, added up again from its rows. */
type TotalCheck = { row: number; what: string; said: string; adds_to: string; ties: boolean }
type Read = {
  kind: 'trial_balance' | 'payables' | 'receivables' | 'general_ledger'
  as_of: string | null
  accounts: Array<{ code: string | null; name: string; debit: string; credit: string; account_id: number | null }>
  items: Array<{ credit: boolean; party: string; number: string; date: string; due_date: string | null; open_amount: string }>
  checks: TotalCheck[]
  problems: Array<{ row: number; problem: string }>
  ledger?: Ledger
}
/** `read`: the file was a QuickBooks report, so its columns are known and its own totals were checked. */
type Csv = { file: string; headers: string[]; rows: string[][]; map: Record<string, number | -1>; read?: Read }
type FieldSpec = { key: string; label: string; required?: boolean; aliases: string[] }

const TB_FIELDS: FieldSpec[] = [
  { key: 'code', label: 'Account number', aliases: ['code', 'number', 'account number', 'acct', 'no'] },
  { key: 'name', label: 'Account name', required: true, aliases: ['name', 'account', 'account name', 'description'] },
  { key: 'debit', label: 'Debit', aliases: ['debit', 'dr'] },
  { key: 'credit', label: 'Credit', aliases: ['credit', 'cr'] },
]
const BILL_FIELDS: FieldSpec[] = [
  { key: 'vendor_name', label: 'Vendor', required: true, aliases: ['vendor', 'supplier', 'name', 'vendor name'] },
  { key: 'number', label: 'Bill number', required: true, aliases: ['number', 'num', 'bill', 'bill number', 'ref', 'no'] },
  { key: 'date', label: 'Bill date', required: true, aliases: ['date', 'bill date'] },
  { key: 'due_date', label: 'Due date', aliases: ['due', 'due date'] },
  { key: 'open_amount', label: 'Open amount', required: true, aliases: ['open', 'open balance', 'open amount', 'balance', 'amount due'] },
]
const INVOICE_FIELDS: FieldSpec[] = [
  { key: 'customer_name', label: 'Customer', required: true, aliases: ['customer', 'name', 'customer name'] },
  { key: 'number', label: 'Invoice number', required: true, aliases: ['number', 'num', 'invoice', 'invoice number', 'no'] },
  { key: 'date', label: 'Invoice date', required: true, aliases: ['date', 'invoice date'] },
  { key: 'due_date', label: 'Due date', aliases: ['due', 'due date'] },
  { key: 'open_amount', label: 'Open amount', required: true, aliases: ['open', 'open balance', 'open amount', 'balance', 'amount due'] },
]
const ASSET_FIELDS: FieldSpec[] = [
  { key: 'asset_name', label: 'Asset', required: true, aliases: ['asset', 'name', 'asset name', 'description'] },
  { key: 'acquired_on', label: 'Acquired on', required: true, aliases: ['acquired', 'acquired on', 'date', 'purchase date', 'in service'] },
  { key: 'cost', label: 'Cost', required: true, aliases: ['cost', 'basis'] },
  { key: 'life_months', label: 'Life in months', required: true, aliases: ['life', 'life months', 'life in months', 'months'] },
  { key: 'accumulated_depreciation', label: 'Depreciation to the cut-over', required: true, aliases: ['accumulated', 'accumulated depreciation', 'depreciation'] },
  { key: 'months_depreciated', label: 'Months depreciated', aliases: ['months depreciated', 'depreciated months'] },
]

const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
function guessMap(headers: string[], fields: FieldSpec[]): Csv['map'] {
  const map: Csv['map'] = {}
  const taken = new Set<number>()
  for (const f of fields) {
    const i = headers.findIndex((h, j) => !taken.has(j) && f.aliases.includes(norm(h)))
    map[f.key] = i
    if (i >= 0) taken.add(i)
  }
  return map
}
/** "$5,100.00" -> "5100.00"; "(68.27)" and "-68.27" -> negative. Blank -> null. */
function amountOf(raw: string | undefined): { text: string; negative: boolean } | null {
  const t = (raw ?? '').trim()
  if (!t) return null
  const negative = t.startsWith('-') || (t.startsWith('(') && t.endsWith(')'))
  const text = t.replace(/[()$,\s-]/g, '')
  return /^\d+(\.\d+)?$/.test(text) && !/^0+(\.0+)?$/.test(text) ? { text, negative } : null
}
/** YYYY-MM-DD as it is; M/D/YYYY (QuickBooks' US dates) to YYYY-MM-DD. */
function dateOf(raw: string | undefined): string {
  const t = (raw ?? '').trim()
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t)
  return us ? `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : t
}

/** The rows of a QuickBooks report as the part's own columns, in the order of its fields. */
function fromReport(file: string, read: Read, fields: FieldSpec[]): Csv {
  const rows = read.items.length
    ? read.items.map((x) => [x.party, x.number, x.date, x.due_date ?? '', `${x.credit ? '-' : ''}${x.open_amount}`])
    : read.accounts.map((a) => [a.code ?? '', a.name, a.debit === '0.00' ? '' : a.debit, a.credit === '0.00' ? '' : a.credit])
  return { file, headers: fields.map((f) => f.label), rows, map: Object.fromEntries(fields.map((f, k) => [f.key, k])), read }
}
const KIND_WORDS: Record<Read['kind'], string> = { trial_balance: 'a trial balance', general_ledger: 'a general ledger', payables: 'the open bills', receivables: 'the open invoices' }

function CsvPart({ title, hint, fields, csv, onChange, kinds, most }: { title: string; hint: string; most: number; fields: FieldSpec[]; csv: Csv | null; onChange: (c: Csv | null) => void; kinds?: Array<Read['kind']> }) {
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const read = async (file: File | undefined) => {
    setProblem(null)
    onChange(null)
    if (!file) return
    setBusy(true)
    try {
      if (kinds) {
        const form = new FormData()
        form.append('file', file)
        const res = await apiRequest('/api/books/opening/read', { method: 'POST', body: form })
        const body = await res.json().catch(() => ({}))
        if (res.ok) {
          const got = body.read as Read
          if (!kinds.includes(got.kind)) return setProblem(`${file.name} holds ${KIND_WORDS[got.kind]}: bring it in under that part.`)
          if (got.accounts.length + got.items.length > most) return setProblem(tooManyRows(file.name, got.accounts.length + got.items.length, most))
          return onChange(fromReport(file.name, got, fields))
        }
        // Not one of QuickBooks' reports: a plain CSV is read by naming its columns; anything else says why it was not read.
        if (res.status === 413 || !/\.csv$/i.test(file.name)) return setProblem(String(body?.error ?? 'The file was not read.'))
      }
      const [headers = [], ...rows] = csvRows(await file.text())
      if (rows.length > most) return setProblem(tooManyRows(file.name, rows.length, most))
      onChange({ file: file.name, headers, rows, map: guessMap(headers, fields) })
    } catch (e: any) {
      setProblem(String(e?.message ?? 'The file was not read.'))
    } finally {
      setBusy(false)
    }
  }
  const missing = csv ? fields.filter((f) => f.required && (csv.map[f.key] ?? -1) < 0) : []
  return (
    <BooksSection title={title}>
      <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--ds-text-2)' }}>{hint}</p>
      <FormRow>
        <Field label={kinds ? 'Excel or CSV file' : 'CSV file'}>{(id) => <input id={id} type="file" accept={kinds ? '.csv,.xlsx,.xls' : '.csv,text/csv'} className="ds-input" onChange={(e) => read(e.target.files?.[0])} />}</Field>
        {busy && <span style={{ fontSize: 13 }}>Reading it…</span>}
        {csv && <span style={{ fontSize: 13 }}>{csv.read?.ledger ? `${csv.rows.length} account${csv.rows.length === 1 ? '' : 's'} with a balance, from ${csv.read.ledger.rows.toLocaleString('en-US')} rows in ${csv.file}` : `${csv.rows.length} row${csv.rows.length === 1 ? '' : 's'} in ${csv.file}`}</span>}
      </FormRow>
      {problem && <p role="alert" style={{ color: 'var(--ds-error)' }}>{problem}</p>}
      {csv?.read && <FileTies read={csv.read} />}
      {csv && !csv.read && (
        <FormRow>
          {fields.map((f) => (
            <Field key={f.key} label={`${f.label}${f.required ? '' : ' (if any)'}`}>
              {(id) => (
                <select id={id} className="ds-input" value={csv.map[f.key] ?? -1} onChange={(e) => onChange({ ...csv, map: { ...csv.map, [f.key]: Number(e.target.value) } })}>
                  <option value={-1}>Not in the file</option>
                  {csv.headers.map((h, i) => (
                    <option key={`${h}-${i}`} value={i}>
                      {h || `Column ${i + 1}`}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ))}
        </FormRow>
      )}
      {missing.length > 0 && <Callout lead="Map every column it needs.">{missing.map((f) => f.label).join(', ')} not mapped yet.</Callout>}
    </BooksSection>
  )
}

/** What the file says of itself: its own totals, added up again. A line that does not tie is named. */
function FileTies({ read }: { read: Read }) {
  // Another system's ledger says its debits and credits in its own section, with each fund or company that is out.
  const off = read.checks.filter((c) => !c.ties && !(read.ledger && c.what === 'Debits and credits'))
  const ties = read.checks.every((c) => c.ties)
  return (
    <>
      {ties && read.problems.length === 0 ? (
        <Callout tone="info" lead={read.checks.length ? 'The file ties.' : 'The file gives no total of its own.'}>
          {read.checks.length ? `Its ${read.checks.length} total${read.checks.length === 1 ? '' : 's'} equal the rows above them, to the cent.` : 'Its rows were read; the check below ties them.'}
        </Callout>
      ) : (
        <Callout lead="The file does not tie.">Nothing is changed to make it fit. Export it again, or correct the line in {read.ledger ? 'the old system' : 'QuickBooks'}.</Callout>
      )}
      {read.ledger && <LedgerCheck check={read.ledger} />}
      {off.length > 0 && (
        <BooksTable
          label="Totals that do not tie"
          empty=""
          head={['Row', 'Line', 'The file says', 'Its rows add to']}
          numeric={[2, 3]}
          rows={off.map((c) => [c.row, c.what, booksMoney(c.said), booksMoney(c.adds_to)])}
        />
      )}
      {read.problems.length > 0 && <BooksTable label="Rows not read" empty="" head={['Row', 'Why it was not read']} rows={read.problems.map((p) => [p.row, p.problem])} />}
    </>
  )
}

export function OpeningPage() {
  const current = useBooksApi<{ opening: Opening | null }>('/api/books/opening')
  const names = useBooksNames()
  const [asOf, setAsOf] = useState('')
  const [source, setSource] = useState('quickbooks')
  const [tb, setTb] = useState<Csv | null>(null)
  const [bills, setBills] = useState<Csv | null>(null)
  const [invoices, setInvoices] = useState<Csv | null>(null)
  const [assets, setAssets] = useState<Csv | null>(null)
  const [accountFor, setAccountFor] = useState<Record<number, string>>({})
  const check = useBooksAction<{ report: Report }>()
  const post = useBooksAction<{ opening: { report: Report }; report?: Report }>()
  const [report, setReport] = useState<Report | null>(null)
  const [checkedBody, setCheckedBody] = useState<string | null>(null)
  const [posted, setPosted] = useState(false)

  const cell = (c: Csv, r: string[], key: string) => ((c.map[key] ?? -1) >= 0 ? r[c.map[key] as number]?.trim() ?? '' : '')
  const autoAccount = (code: string, name: string) =>
    names.accounts.find((a) => a.account_name.toLowerCase() === name.toLowerCase()) ?? names.accounts.find((a) => a.account_number === code)
  const accountOf = (i: number, code: string, name: string) => accountFor[i] ?? String(autoAccount(code, name)?.account_id ?? '')

  const body = useMemo(() => {
    if (!tb || !asOf) return null
    const trial_balance = tb.rows.map((r, i) => {
      const code = cell(tb, r, 'code')
      const name = cell(tb, r, 'name') || code
      const debit = amountOf(cell(tb, r, 'debit'))
      const credit = amountOf(cell(tb, r, 'credit'))
      const row: Record<string, unknown> = { name }
      if (code) row.code = code
      for (const [side, a] of [['debit', debit], ['credit', credit]] as const) {
        if (!a) continue
        const to = a.negative ? (side === 'debit' ? 'credit' : 'debit') : side
        row[to] = a.text
      }
      const account = accountOf(i, code, name)
      if (account) row.account_id = Number(account)
      return row
    })
    const out: Record<string, unknown> = { as_of: asOf, source_system: source, trial_balance }
    const openItems = (c: Csv, party: 'vendor_name' | 'customer_name', credit: string) =>
      c.rows.map((r) => {
        const due = dateOf(cell(c, r, 'due_date'))
        const open = amountOf(cell(c, r, 'open_amount'))
        return {
          [party]: cell(c, r, party),
          // Below zero, the vendor or the customer is the one owed: a credit.
          ...(open?.negative ? { kind: credit } : {}),
          number: cell(c, r, 'number'),
          date: dateOf(cell(c, r, 'date')),
          ...(due ? { due_date: due } : {}),
          open_amount: open?.text ?? '0',
        }
      })
    if (bills?.rows.length) out.open_bills = openItems(bills, 'vendor_name', 'credit_memo')
    if (invoices?.rows.length) out.open_invoices = openItems(invoices, 'customer_name', 'credit_note')
    if (assets?.rows.length)
      out.assets = assets.rows.map((r) => {
        const months = cell(assets, r, 'months_depreciated')
        return {
          asset_name: cell(assets, r, 'asset_name'),
          acquired_on: dateOf(cell(assets, r, 'acquired_on')),
          cost: amountOf(cell(assets, r, 'cost'))?.text ?? '0',
          method: 'straight_line',
          life_months: Number(cell(assets, r, 'life_months')),
          accumulated_depreciation: amountOf(cell(assets, r, 'accumulated_depreciation'))?.text ?? '0',
          ...(months ? { months_depreciated: Number(months) } : {}),
        }
      })
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tb, bills, invoices, assets, asOf, source, accountFor, names.accounts])
  const bodyKey = body ? JSON.stringify(body) : null
  // A file whose own totals do not tie, or with a row that was not read, is not posted around.
  const fileOff = [tb, bills, invoices].some((c) => c?.read && (c.read.problems.length > 0 || c.read.checks.some((x) => !x.ties)))
  const canPost = !!report?.ties && checkedBody === bodyKey && !fileOff

  const runCheck = async () => {
    if (!body) return
    setPosted(false)
    const r = await check.run('/api/books/opening/check', 'POST', body)
    if (r.ok) {
      setReport(r.body.report)
      setCheckedBody(bodyKey)
    } else setReport(null)
  }
  const runPost = async () => {
    if (!body) return
    const r = await post.run('/api/books/opening', 'POST', body)
    if (r.ok) {
      setPosted(true)
      await current.reload()
    } else if (r.body.report) {
      setReport(r.body.report)
      setCheckedBody(null)
    }
  }

  const o = current.data?.opening
  return (
    <BooksFrame title="Opening balances" refused={current.refused} error={current.error} onRetry={current.reload} loading={current.loading && !current.data}>
      {posted && <SavedLine>The opening is posted. The books start the day after {booksDate(o?.as_of ?? asOf)}.</SavedLine>}
      {o ? (
        <>
          {o.ties_now ? (
            <Callout tone="info" lead="The books still equal the opening.">
              At {booksDate(o.as_of)}, every account, bill, invoice, asset and stock line is what came in.
            </Callout>
          ) : (
            <Callout lead="The books on that day no longer equal the opening.">
              {o.differences.length} difference{o.differences.length === 1 ? '' : 's'}: an entry dated on or before {booksDate(o.as_of)} has changed them.
            </Callout>
          )}
          <Card>
            <KeyValue
              rows={[
                ['Last day of the old books', booksDate(o.as_of)],
                ['From', o.source_system === 'quickbooks' ? 'QuickBooks' : o.source_system],
                ['Brought in', `${o.lines.length} trial balance rows, ${o.brought_in.bills} open bills, ${o.brought_in.invoices} open invoices, ${o.brought_in.assets} asset${o.brought_in.assets === 1 ? '' : 's'}, ${o.brought_in.stock} stock lines`],
              ]}
            />
          </Card>
          <BooksSection title="The trial balance as it came">
            <BooksTable
              empty="No rows."
              head={['Old account', 'Account here', 'Debit', 'Credit']}
              numeric={[2, 3]}
              rows={o.lines.map((l) => [`${l.code ? `${l.code} ` : ''}${l.name}`, `${l.account_number} ${l.account_name}`, booksMoney(l.debit), booksMoney(l.credit)])}
            />
          </BooksSection>
        </>
      ) : (
        <>
          <Card>
            <p style={{ margin: 0, maxWidth: 720 }}>
              Bring in the old books at a month end: the trial balance, and the open bills, open invoices and fixed assets behind it. Nothing posts until every part ties to the cent. A new plant with no old books starts without an opening.
            </p>
            <FormRow>
              <Field label="Last day of the old books (a month end)">{(id) => <input id={id} type="date" className="ds-input" value={asOf} onChange={(e) => setAsOf(e.target.value)} />}</Field>
              <Field label="The old system">
                {(id) => (
                  <select id={id} className="ds-input" value={source} onChange={(e) => setSource(e.target.value)}>
                    <option value="quickbooks">QuickBooks</option>
                    <option value="xero">Xero</option>
                    <option value="sage">Sage</option>
                    <option value="netsuite">NetSuite</option>
                    <option value="other">A spreadsheet or another system</option>
                  </select>
                )}
              </Field>
            </FormRow>
          </Card>

          <CsvPart title="Trial balance" hint="In QuickBooks: Reports, Trial balance, as of your last day, exported to Excel or CSV. From another system: a trial balance, or a general ledger, which is summed by account." most={OPENING_ROWS.accounts} fields={TB_FIELDS} csv={tb} kinds={['trial_balance', 'general_ledger']} onChange={(c) => { setTb(c); setAccountFor({}); if (c?.read?.as_of && !asOf) setAsOf(c.read.as_of) }} />
          {tb && (
            <BooksTable
              label="Each row's account in these books"
              empty="The file has no rows."
              head={['Old account', 'Debit', 'Credit', 'Account in these books']}
              numeric={[1, 2]}
              rows={tb.rows.map((r, i) => {
                const code = cell(tb, r, 'code')
                const name = cell(tb, r, 'name') || code
                return [
                  `${code ? `${code} ` : ''}${name}`,
                  cell(tb, r, 'debit') || '',
                  cell(tb, r, 'credit') || '',
                  <select
                    key="a"
                    className="ds-input"
                    aria-label={`Account in these books for ${name}`}
                    value={accountOf(i, code, name)}
                    onChange={(e) => setAccountFor((cur) => ({ ...cur, [i]: e.target.value }))}
                  >
                    <option value="">Choose an account</option>
                    {names.accounts.map((a) => (
                      <option key={a.account_id} value={a.account_id}>
                        {a.account_number} {a.account_name}
                      </option>
                    ))}
                  </select>,
                ]
              })}
            />
          )}
          <CsvPart most={OPENING_ROWS.bills} title="Open bills (what you owe)" hint="In QuickBooks: Reports, A/P aging detail, as of the same day. Accounts payable must equal them." fields={BILL_FIELDS} csv={bills} kinds={['payables']} onChange={setBills} />
          <CsvPart most={OPENING_ROWS.invoices} title="Open invoices (who owes you)" hint="In QuickBooks: Reports, A/R aging detail, as of the same day. Accounts receivable must equal them." fields={INVOICE_FIELDS} csv={invoices} kinds={['receivables']} onChange={setInvoices} />
          <CsvPart most={OPENING_ROWS.assets} title="Fixed assets" hint="Each asset at cost, with its depreciation so far and its life in months. The asset accounts must equal them." fields={ASSET_FIELDS} csv={assets} onChange={setAssets} />

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 20 }}>
            <Button onClick={runCheck} busy={check.busy} disabled={!body} disabledReason={!body ? 'Give the last day and the trial balance first' : undefined}>
              Check the opening
            </Button>
            <Button
              variant="primary"
              onClick={runPost}
              busy={post.busy}
              disabled={!canPost}
              disabledReason={!canPost ? (fileOff ? 'A file does not tie yet' : report && !report.ties ? 'It does not tie yet' : 'Check it first; post what you checked') : undefined}
            >
              Post the opening
            </Button>
          </div>
          {check.error && <ErrorCard title="The check did not run" cause={check.error} />}
          {post.error && <ErrorCard title="The opening was not posted" cause={post.error} />}
          {report && <TieReport report={report} />}
        </>
      )}
    </BooksFrame>
  )
}

function TieReport({ report }: { report: Report }) {
  return (
    <BooksSection title={`Does it add up at ${booksDate(report.as_of)}?`}>
      {report.ties ? (
        <Callout tone="info" lead="It ties.">
          Debits {booksMoney(report.totals.debit)}, credits {booksMoney(report.totals.credit)}; every check passes. Post it.
        </Callout>
      ) : (
        <Callout lead="It does not tie.">Nothing posts until every check passes. The checks below say which part is off.</Callout>
      )}
      <ul style={{ margin: '8px 0 0', paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 4 }}>
        {report.checks.map((c) => (
          <li key={c.check}>
            <strong style={{ display: 'inline-block', minWidth: 72, color: c.ok ? 'var(--ds-green)' : 'var(--ds-error)' }}>{c.ok ? 'Ties' : 'Does not'}</strong> {c.what}
          </li>
        ))}
      </ul>
      <BooksTable
        label="By account"
        empty="No accounts."
        head={['Account', 'Trial balance', 'Behind it', 'Difference', 'Stands for']}
        numeric={[1, 2, 3]}
        rows={report.accounts.map((a) => [
          `${a.account_number} ${a.account_name}`,
          booksMoney(a.trial_balance),
          a.behind_it === null ? 'none' : booksMoney(a.behind_it),
          a.difference === null ? 'none' : booksMoney(a.difference),
          a.stands_for.join(', ') || 'nothing to check',
        ])}
      />
      {report.unmapped.length > 0 && (
        <Callout lead="Rows with no account here.">{report.unmapped.map((u) => `row ${u.row}: ${u.code ? `${u.code} ` : ''}${u.name}`).join('; ')}. Pick an account for each.</Callout>
      )}
      {report.problems.length > 0 && (
        <BooksTable label="Problems" empty="" head={['Part', 'Row', 'Problem']} numeric={[1]} rows={report.problems.map((p) => [p.section.replace(/_/g, ' '), p.row, p.problem])} />
      )}
      {report.notes.map((n) => (
        <p key={n} style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '8px 0 0' }}>
          {n}
        </p>
      ))}
    </BooksSection>
  )
}
