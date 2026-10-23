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
import { csvRows } from '@/lib/books/csv'
import { booksDate, booksMoney } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, FormRow, useBooksNames } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksAction } from './use-books-action'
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

type Csv = { file: string; headers: string[]; rows: string[][]; map: Record<string, number | -1> }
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

function CsvPart({ title, hint, fields, csv, onChange }: { title: string; hint: string; fields: FieldSpec[]; csv: Csv | null; onChange: (c: Csv | null) => void }) {
  const read = async (file: File | undefined) => {
    if (!file) return onChange(null)
    const [headers = [], ...rows] = csvRows(await file.text())
    onChange({ file: file.name, headers, rows, map: guessMap(headers, fields) })
  }
  const missing = csv ? fields.filter((f) => f.required && (csv.map[f.key] ?? -1) < 0) : []
  return (
    <BooksSection title={title}>
      <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--ds-text-2)' }}>{hint}</p>
      <FormRow>
        <Field label="CSV file">{(id) => <input id={id} type="file" accept=".csv,text/csv" className="ds-input" onChange={(e) => read(e.target.files?.[0])} />}</Field>
        {csv && <span style={{ fontSize: 13 }}>{`${csv.rows.length} row${csv.rows.length === 1 ? '' : 's'} in ${csv.file}`}</span>}
      </FormRow>
      {csv && (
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

export function OpeningPage() {
  const current = useBooksApi<{ opening: Opening | null }>('/api/books/opening')
  const names = useBooksNames()
  const [asOf, setAsOf] = useState('')
  const [source, setSource] = useState('quickbooks')
  const [tb, setTb] = useState<Csv | null>(null)
  const [bills, setBills] = useState<Csv | null>(null)
  const [assets, setAssets] = useState<Csv | null>(null)
  const [accountFor, setAccountFor] = useState<Record<number, string>>({})
  const check = useBooksAction<{ report: Report }>()
  const post = useBooksAction<{ opening: { report: Report }; report?: Report }>()
  const [report, setReport] = useState<Report | null>(null)
  const [checkedBody, setCheckedBody] = useState<string | null>(null)
  const [posted, setPosted] = useState(false)

  const cell = (c: Csv, r: string[], key: string) => ((c.map[key] ?? -1) >= 0 ? r[c.map[key] as number]?.trim() ?? '' : '')
  const autoAccount = (code: string, name: string) =>
    names.accounts.find((a) => a.account_number === code) ?? names.accounts.find((a) => a.account_name.toLowerCase() === name.toLowerCase())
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
    if (bills?.rows.length)
      out.open_bills = bills.rows.map((r) => {
        const due = dateOf(cell(bills, r, 'due_date'))
        return {
          vendor_name: cell(bills, r, 'vendor_name'),
          number: cell(bills, r, 'number'),
          date: dateOf(cell(bills, r, 'date')),
          ...(due ? { due_date: due } : {}),
          open_amount: amountOf(cell(bills, r, 'open_amount'))?.text ?? '0',
        }
      })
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
  }, [tb, bills, assets, asOf, source, accountFor, names.accounts])
  const bodyKey = body ? JSON.stringify(body) : null
  const canPost = !!report?.ties && checkedBody === bodyKey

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
              At {booksDate(o.as_of)}, the trial balance, payables, receivables, asset register and stock are what came in.
            </Callout>
          ) : (
            <Callout lead="The books at the cut-over no longer equal the opening.">
              {o.differences.length} difference{o.differences.length === 1 ? '' : 's'}: an entry dated on or before {booksDate(o.as_of)} has changed them.
            </Callout>
          )}
          <Card>
            <KeyValue
              rows={[
                ['Cut-over', booksDate(o.as_of)],
                ['From', o.source_system === 'quickbooks' ? 'QuickBooks' : o.source_system],
                ['Brought in', `${o.lines.length} trial balance rows, ${o.brought_in.bills} open bills, ${o.brought_in.invoices} open invoices, ${o.brought_in.assets} assets, ${o.brought_in.stock} stock lines`],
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
              Bring in the old books at a month end: the trial balance, and the open bills and fixed assets that stand behind payables and the asset
              accounts. Nothing posts until every part ties to the cent. A new plant with no old books starts without an opening.
            </p>
            <FormRow>
              <Field label="Cut-over (a month end)">{(id) => <input id={id} type="date" className="ds-input" value={asOf} onChange={(e) => setAsOf(e.target.value)} />}</Field>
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

          <CsvPart title="Trial balance" hint="A row per old account, with its debit or its credit at the cut-over." fields={TB_FIELDS} csv={tb} onChange={(c) => { setTb(c); setAccountFor({}) }} />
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
                  cell(tb, r, 'debit') || '–',
                  cell(tb, r, 'credit') || '–',
                  <select
                    key="a"
                    className="ds-input"
                    aria-label={`Account in these books for ${name}`}
                    value={accountOf(i, code, name)}
                    onChange={(e) => setAccountFor((cur) => ({ ...cur, [i]: e.target.value }))}
                  >
                    <option value="">Through the plant’s chart</option>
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
          <CsvPart title="Open bills" hint="What was still owed on each bill at the cut-over. Payables must equal them. Dates as YYYY-MM-DD or MM/DD/YYYY." fields={BILL_FIELDS} csv={bills} onChange={setBills} />
          <CsvPart title="Fixed assets" hint="Each asset at cost with its depreciation so far, depreciated straight line. The asset accounts must equal them." fields={ASSET_FIELDS} csv={assets} onChange={setAssets} />

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 20 }}>
            <Button onClick={runCheck} busy={check.busy} disabled={!body} disabledReason={!body ? 'Give the cut-over and the trial balance first' : undefined}>
              Check the opening
            </Button>
            <Button
              variant="primary"
              onClick={runPost}
              busy={post.busy}
              disabled={!canPost}
              disabledReason={!canPost ? (report && !report.ties ? 'It does not tie yet' : 'Check it first; post what you checked') : undefined}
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
    <BooksSection title={`Tie report at ${booksDate(report.as_of)}`}>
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
            <strong>{c.ok ? '✓' : '✗'}</strong> {c.what}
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
          booksMoney(a.behind_it),
          booksMoney(a.difference),
          a.stands_for.join(', ') || '–',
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
