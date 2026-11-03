'use client'

// The statements (V2 Phase 2h): profit and loss for a period and the balance
// sheet at its last day, grouped by each account's US GAAP reporting line,
// one per currency. The balance sheet's difference is zero, or the books are
// broken, and the page says so.

import { useState } from 'react'
import { Callout, SectionLabel } from '@/components/lcapix/ds'
import { booksDate, booksMoney, isZeroText } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { useFiscalYears } from './books-shared'
import { CoveragePanel, type CoverageRow } from './coverage-panel'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Group = { gaap_element: string | null; amount: string; accounts: Array<{ account_number: string; account_name: string; amount: string }> }
type Pnl = { currency: string; income: Group[]; expense: Group[]; total_income: string; total_expense: string; net_income: string }
type Bs = {
  currency: string
  assets: Group[]
  liabilities: Group[]
  equity: Group[]
  retained_earnings: string
  current_year_earnings: string
  earnings: string
  total_assets: string
  total_liabilities_and_equity: string
  difference: string
}
type CloseLine = { account_number: string; account_name: string; debit: string; credit: string }
type YearClose = {
  fiscal_year: number
  closed: boolean
  blockers: string[]
  warnings: string[]
  entries: Array<{ currency: string; net_income: string; lines: CloseLine[] }>
}

/** "CostOfGoodsAndServicesSold" -> "Cost of goods and services sold". */
export function elementLabel(el: string | null): string {
  if (!el) return 'Not mapped to a reporting line'
  const words = el.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function StatementsPage() {
  // Fiscal years, by the organisation's first month (a July year runs July to June), as the year close names them.
  const fy = useFiscalYears()
  const span = fy.picked
  const year = span ? String(span.year) : null
  const pnl = useBooksApi<{ statements: Pnl[]; coverage: CoverageRow[] }>(span ? `/api/books/reports/profit-and-loss?from=${span.from}&to=${span.to}` : null)
  const flow = useBooksApi<{ statements: Array<{ currency: string; net_income: string; operating: string; investing: string; financing: string; net_increase: string; beginning_cash: string; ending_cash: string; difference: string; methods_differ_by: string; working_capital: string }> }>(
    span ? `/api/books/reports/cash-flow?from=${span.from}&to=${span.to}` : null,
  )
  const bs = useBooksApi<{ statements: Bs[] }>(span ? `/api/books/reports/balance-sheet?as_of=${span.to}` : null)
  const close = useBooksApi<YearClose>(year ? `/api/books/year-close?fiscal_year=${year}` : null)
  const who = useBooksApi<{ org: { org_role: string } }>('/api/books')
  const action = useBooksAction()
  const role = who.data?.org.org_role

  return (
    <BooksFrame
      title="Statements"
      meta={span ? `Fiscal year ${span.year}: ${booksDate(span.from)} to ${booksDate(span.to)}` : undefined}
      refused={fy.periods.refused}
      error={fy.periods.error ?? pnl.error ?? bs.error ?? close.error}
      onRetry={fy.periods.reload}
      loading={fy.periods.loading && !fy.periods.data}
      actions={
        fy.years.length > 0 ? (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="ds-label" style={{ margin: 0 }}>
              Year
            </span>
            <select className="ds-input" value={year ?? ''} onChange={(e) => fy.setYear(Number(e.target.value))}>
              {fy.years.map((y) => (
                <option key={y.year} value={y.year}>
                  {y.label}
                </option>
              ))}
            </select>
          </label>
        ) : undefined
      }
    >
      {fy.years.length === 0 ? (
        <div className="ds-card ds-card-pad">No fiscal year is open yet: the statements build from what the books hold in each year.</div>
      ) : (
        <>
          {pnl.data && pnl.data.statements.length === 0 && (
            <section aria-label="Profit and loss">
              <SectionLabel as="h2">Profit and loss</SectionLabel>
              <div className="ds-card ds-card-pad">Nothing posted in fiscal year {year} yet.</div>
            </section>
          )}
          {(pnl.data?.statements ?? []).map((s) => (
            <section key={`pnl-${s.currency}`} aria-label={`Profit and loss, ${s.currency}`}>
              <SectionLabel as="h2">Profit and loss · {s.currency}</SectionLabel>
              <StatementTable
                currency={s.currency}
                sections={[
                  { title: 'Income', groups: s.income, total: s.total_income },
                  { title: 'Expense', groups: s.expense, total: s.total_expense },
                ]}
                bottom={['Net income', s.net_income]}
              />
              {(pnl.data?.coverage ?? [])
                .filter((c) => c.currency === s.currency)
                .map((c) => (
                  <CoveragePanel key={c.currency} row={c} />
                ))}
            </section>
          ))}
          {(flow.data?.statements ?? []).map((s) => (
            <section key={`cf-${s.currency}`} aria-label={`Cash flow, ${s.currency}`}>
              <SectionLabel as="h2">Cash flow · {s.currency}</SectionLabel>
              <p style={{ margin: '0 0 8px', maxWidth: 720 }}>
                Operating {booksMoney(s.operating, s.currency)}, investing {booksMoney(s.investing, s.currency)}, financing {booksMoney(s.financing, s.currency)}. Net increase {booksMoney(s.net_increase, s.currency)}, cash from {booksMoney(s.beginning_cash, s.currency)} to {booksMoney(s.ending_cash, s.currency)}.
                {!isZeroText(s.working_capital) && <> Working capital changed by {booksMoney(s.working_capital, s.currency)}.</>}
              </p>
              {!isZeroText(s.difference) && (
                <Callout lead="The statement does not tie to the change in cash.">
                  The indirect total differs from cash by {booksMoney(s.difference, s.currency)}.
                </Callout>
              )}
              {!isZeroText(s.methods_differ_by) && (
                <Callout lead="The direct and indirect methods disagree.">
                  Operating differs by {booksMoney(s.methods_differ_by, s.currency)}.
                </Callout>
              )}
            </section>
          ))}
          {(bs.data?.statements ?? []).map((s) => (
            <section key={`bs-${s.currency}`} aria-label={`Balance sheet, ${s.currency}`}>
              <SectionLabel as="h2">Balance sheet at {span ? booksDate(span.to) : ''} · {s.currency}</SectionLabel>
              {!isZeroText(s.difference) && (
                <Callout lead="The balance sheet does not balance.">
                  Assets differ from liabilities and equity by {booksMoney(s.difference, s.currency)}. The books are broken: tell us.
                </Callout>
              )}
              <StatementTable
                currency={s.currency}
                sections={[
                  { title: 'Assets', groups: s.assets, total: s.total_assets },
                  { title: 'Liabilities', groups: s.liabilities },
                  { title: 'Equity', groups: s.equity },
                ]}
                extra={[
                  ['Retained earnings (prior years)', s.retained_earnings],
                  ['Current-year earnings', s.current_year_earnings],
                ]}
                bottom={['Liabilities and equity', s.total_liabilities_and_equity]}
              />
            </section>
          ))}
          {year && close.data && (
            <YearClosePanel
              year={year}
              preview={close.data}
              canClose={role === 'owner' || role === 'admin'}
              canReopen={role === 'owner'}
              busy={action.busy}
              error={action.error}
              onClose={async () => {
                const res = await action.run('/api/books/year-close', 'POST', { fiscal_year: Number(year) })
                if (res.ok) {
                  close.reload()
                  pnl.reload()
                  bs.reload()
                }
              }}
              onReopen={async (reason) => {
                const res = await action.run('/api/books/year-close/reopen', 'POST', { fiscal_year: Number(year), reason })
                if (res.ok) {
                  close.reload()
                  pnl.reload()
                  bs.reload()
                }
              }}
            />
          )}
        </>
      )}
    </BooksFrame>
  )
}

function StatementTable({
  currency,
  sections,
  extra,
  bottom,
}: {
  currency: string
  sections: Array<{ title: string; groups: Group[]; total?: string }>
  extra?: Array<[string, string]>
  bottom: [string, string]
}) {
  return (
    <div className="ds-table-wrap" style={{ marginTop: 8, marginBottom: 16, overflowX: 'auto' }}>
      <table className="ds-table">
        <thead>
          <tr>
            <th scope="col">Line</th>
            <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {sections.flatMap((sec) => [
            <tr key={`h-${sec.title}`}>
              <td colSpan={2}>
                <strong>{sec.title}</strong>
              </td>
            </tr>,
            ...(sec.groups.length
              ? sec.groups.flatMap((g) => [
                  <tr key={`${sec.title}-${g.gaap_element}`}>
                    <td style={{ paddingLeft: 28 }}>{elementLabel(g.gaap_element)}</td>
                    <td className="ds-num">{booksMoney(g.amount, currency)}</td>
                  </tr>,
                  ...g.accounts.map((a) => (
                    <tr key={`${sec.title}-${g.gaap_element}-${a.account_number}`}>
                      <td style={{ paddingLeft: 48, color: 'var(--ds-text-2)' }}>
                        {a.account_number} {a.account_name}
                      </td>
                      <td className="ds-num" style={{ color: 'var(--ds-text-2)' }}>
                        {booksMoney(a.amount, currency)}
                      </td>
                    </tr>
                  )),
                ])
              : [
                  <tr key={`${sec.title}-none`}>
                    <td style={{ paddingLeft: 28, color: 'var(--ds-text-3)' }} colSpan={2}>
                      None
                    </td>
                  </tr>,
                ]),
            ...(sec.total !== undefined
              ? [
                  <tr key={`${sec.title}-total`}>
                    <td>Total {sec.title.toLowerCase()}</td>
                    <td className="ds-num">{booksMoney(sec.total, currency)}</td>
                  </tr>,
                ]
              : []),
          ])}
          {(extra ?? []).map(([label, amount]) => (
            <tr key={label}>
              <td>{label}</td>
              <td className="ds-num">{booksMoney(amount, currency)}</td>
            </tr>
          ))}
          <tr>
            <td>
              <strong>{bottom[0]}</strong>
            </td>
            <td className="ds-num">
              <strong>{booksMoney(bottom[1], currency)}</strong>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

/** Close the year (V2 Phase 9b; interim, redesigned under D7). */
function YearClosePanel({
  year,
  preview,
  canClose,
  canReopen,
  busy,
  error,
  onClose,
  onReopen,
}: {
  year: string
  preview: YearClose
  canClose: boolean
  canReopen: boolean
  busy: boolean
  error: string | null
  onClose: () => void
  onReopen: (reason: string) => void
}) {
  const [reason, setReason] = useState('')
  return (
    <section aria-label={`Close ${year}`}>
      <SectionLabel as="h2">Close {year}</SectionLabel>
      {preview.blockers.length > 0 && (
        <Callout lead="This year cannot be closed yet.">
          <ul>
            {preview.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Callout>
      )}
      {preview.warnings.map((w) => (
        <Callout key={w}>{w}</Callout>
      ))}
      {preview.entries.map((e) => (
        <div key={e.currency} className="ds-card ds-card-pad" style={{ marginBottom: 12 }}>
          <p>
            Closing entry, {e.currency}. Net income {booksMoney(e.net_income, e.currency)} goes to retained earnings.
          </p>
          <ul>
            {e.lines.map((l) => (
              <li key={`${e.currency}-${l.account_number}`}>
                {l.account_number} {l.account_name}: {l.debit !== '0.00' ? `debit ${booksMoney(l.debit, e.currency)}` : `credit ${booksMoney(l.credit, e.currency)}`}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {error && <Callout lead="The books did not take it.">{error}</Callout>}
      {preview.closed && canReopen ? (
        <form
          onSubmit={(ev) => {
            ev.preventDefault()
            onReopen(reason)
          }}
        >
          <label className="ds-label" htmlFor="reopen-reason">
            Reason for reopening
          </label>
          <input id="reopen-reason" className="ds-input" value={reason} onChange={(ev) => setReason(ev.target.value)} />
          <button className="ds-btn" type="submit" disabled={busy || reason.trim() === ''}>
            Reopen {year}
          </button>
        </form>
      ) : !preview.closed && canClose ? (
        <button className="ds-btn" type="button" disabled={busy || preview.blockers.length > 0} onClick={onClose}>
          Close {year}
        </button>
      ) : null}
    </section>
  )
}
