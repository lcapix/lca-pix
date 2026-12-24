'use client'

// The statements (V2 Phase 2h; T9): profit and loss, cash flow and the balance
// sheet for a year or one of its months, grouped by each account's US GAAP reporting line,
// one per currency. The balance sheet's difference is zero, or the books are
// broken, and the page says so.

import { useContext, useState } from 'react'
import { Button, Callout, EmptyState, SavedLine } from '@/components/lcapix/ds'
import { booksDate, booksMoney, isZeroText } from '@/lib/books/format'
import { Why } from '@/components/lcapix/workspace/ws'
import { BooksErpContext, BooksFrame } from './books-frame'
import { BooksSection, Field, FormRow, useFiscalYears } from './books-shared'
import { BooksTable } from './books-table'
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
  if (PLAIN[el]) return PLAIN[el]
  const words = el.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}
/** The starting chart's reporting lines in an owner's words; the accounting taxonomy's own names are longer. */
const PLAIN: Record<string, string> = {
  RevenueFromContractWithCustomerExcludingAssessedTax: 'Sales',
  CostOfGoodsAndServicesSold: 'Cost of making (cost of goods sold)',
  SellingGeneralAndAdministrativeExpense: 'Office and selling costs',
  InterestExpense: 'Interest',
  IncomeTaxExpenseBenefit: 'Income tax',
  ProvisionForDoubtfulAccounts: 'Bad debts',
  OtherNonoperatingIncomeExpense: 'Other income and costs',
  CashAndCashEquivalentsAtCarryingValue: 'Cash',
  AccountsReceivableNetCurrent: 'Owed by customers (receivables)',
  InventoryRawMaterials: 'Raw materials',
  InventoryWorkInProcess: 'Work in process',
  InventoryFinishedGoods: 'Finished goods',
  PrepaidExpenseCurrent: 'Paid in advance',
  PropertyPlantAndEquipmentGross: 'Plant and equipment, at cost',
  AccumulatedDepreciationDepletionAndAmortizationPropertyPlantAndEquipment: 'Less depreciation so far',
  AccountsPayableCurrent: 'Owed to vendors (payables)',
  AccruedLiabilitiesCurrent: 'Costs set aside (accrued)',
  EmployeeRelatedLiabilitiesCurrent: 'Wages and payroll taxes owed',
  SalesAndExciseTaxPayableCurrent: 'Sales tax owed',
  LongTermDebtCurrent: 'Loans due within a year',
  LongTermDebtNoncurrent: 'Loans due later',
  StockholdersEquity: "Owners' equity",
  RetainedEarningsAccumulatedDeficit: 'Earnings kept from earlier years (retained earnings)',
}

const monthName = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** The twelve months between a fiscal year's first and last day. */
function monthsOf(from: string, to: string): Array<{ from: string; to: string; label: string }> {
  const out = []
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    const start = d.toISOString().slice(0, 10)
    out.push({ from: start, to: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10), label: monthName(start) })
  }
  return out
}

export function StatementsPage() {
  // Fiscal years, by the organisation's first month (a July year runs July to June), as the year close names them.
  const fy = useFiscalYears()
  const whole = fy.picked
  const year = whole ? String(whole.year) : null
  // The whole year, or one of its months (its first day; another year picked starts at the whole year again).
  const [month, setMonth] = useState('')
  const months = whole ? monthsOf(whole.from, whole.to) : []
  const span = whole ? { ...whole, ...(months.find((m) => m.from === month) ?? {}) } : null
  const pnl = useBooksApi<{ statements: Pnl[]; coverage: CoverageRow[] }>(span ? `/api/books/reports/profit-and-loss?from=${span.from}&to=${span.to}` : null)
  const flow = useBooksApi<{ statements: Array<{ currency: string; net_income: string; operating: string; investing: string; financing: string; net_increase: string; beginning_cash: string; ending_cash: string; difference: string; methods_differ_by: string; working_capital: string }> }>(
    span ? `/api/books/reports/cash-flow?from=${span.from}&to=${span.to}` : null,
  )
  const bs = useBooksApi<{ statements: Bs[] }>(span ? `/api/books/reports/balance-sheet?as_of=${span.to}` : null)
  const close = useBooksApi<YearClose>(year ? `/api/books/year-close?fiscal_year=${year}` : null)
  const who = useBooksApi<{ org: { org_role: string } }>('/api/books')
  const role = who.data?.org.org_role

  return (
    <BooksFrame
      title="Statements"
      meta={span ? `${booksDate(span.from)} to ${booksDate(span.to)}` : undefined}
      refused={fy.periods.refused}
      error={fy.periods.error ?? pnl.error ?? bs.error ?? close.error}
      onRetry={fy.periods.reload}
      loading={fy.periods.loading && !fy.periods.data}
    >
      {fy.years.length > 0 && (
        <FormRow>
          <Field label="Year">
            {(id) => (
              <select id={id} className="ds-input" value={year ?? ''} onChange={(e) => fy.setYear(Number(e.target.value))}>
                {fy.years.map((y) => (
                  <option key={y.year} value={y.year}>
                    {y.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Month">
            {(id) => (
              <select id={id} className="ds-input" value={months.some((m) => m.from === month) ? month : ''} onChange={(e) => setMonth(e.target.value)}>
                <option value="">The whole year</option>
                {months.map((m) => (
                  <option key={m.from} value={m.from}>
                    {m.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </FormRow>
      )}
      {fy.years.length === 0 ? (
        <EmptyState line="No year is open yet. The statements add up what the books hold in each one." />
      ) : (
        <>
          {pnl.data && pnl.data.statements.length === 0 && (
            <BooksSection title="What you earned (income statement)">
              <EmptyState line="Nothing posted in this period yet." />
            </BooksSection>
          )}
          {(pnl.data?.statements ?? []).map((s) => (
            <BooksSection key={`pnl-${s.currency}`} title={`What you earned (income statement) · ${s.currency}`}>
              <p style={{ margin: '0 0 8px' }}>
                <strong>Net income {booksMoney(s.net_income, s.currency)}</strong>: income {booksMoney(s.total_income, s.currency)}, costs {booksMoney(s.total_expense, s.currency)}.
              </p>
              <StatementTable
                currency={s.currency}
                sections={[
                  { title: 'Income', groups: s.income, total: s.total_income },
                  { title: 'Costs', groups: s.expense, total: s.total_expense },
                ]}
                bottom={['Net income', s.net_income]}
              />
              {(pnl.data?.coverage ?? [])
                .filter((c) => c.currency === s.currency)
                .map((c) => (
                  <CoveragePanel key={c.currency} row={c} />
                ))}
            </BooksSection>
          ))}
          {(flow.data?.statements ?? []).map((s) => (
            <BooksSection key={`cf-${s.currency}`} title={`Where the cash went (cash flow) · ${s.currency}`}>
              <p style={{ margin: '0 0 8px' }}>
                <strong>Cash changed by {booksMoney(s.net_increase, s.currency)}</strong>, from {booksMoney(s.beginning_cash, s.currency)} to {booksMoney(s.ending_cash, s.currency)}.
              </p>
              <BooksTable
                label={`Cash flow, ${s.currency}`}
                empty=""
                head={['Line', 'Amount']}
                numeric={[1]}
                rows={[
                  ['From running the plant (operating)', booksMoney(s.operating, s.currency)],
                  ['From buying and selling equipment (investing)', booksMoney(s.investing, s.currency)],
                  ['From loans and owners (financing)', booksMoney(s.financing, s.currency)],
                ]}
                foot={['Change in cash', booksMoney(s.net_increase, s.currency)]}
              />
              <Why>
                <p>
                  Net income {booksMoney(s.net_income, s.currency)}. What customers owe, what you owe and stock moved cash by {booksMoney(s.working_capital, s.currency)}. The rest of operating is costs that took no cash, such as depreciation.
                </p>
              </Why>
              {!isZeroText(s.difference) && (
                <Callout lead="The statement does not tie to the change in cash.">
                  It differs from the cash accounts by {booksMoney(s.difference, s.currency)}.
                </Callout>
              )}
              {!isZeroText(s.methods_differ_by) && (
                <Callout lead="Two ways of adding up operating cash disagree.">
                  They differ by {booksMoney(s.methods_differ_by, s.currency)}.
                </Callout>
              )}
            </BooksSection>
          ))}
          {(bs.data?.statements ?? []).map((s) => (
            <BooksSection key={`bs-${s.currency}`} title={`What you own and owe (balance sheet) at ${span ? booksDate(span.to) : ''} · ${s.currency}`}>
              {!isZeroText(s.difference) && (
                <Callout lead="The balance sheet does not balance.">
                  Assets differ from liabilities and equity by {booksMoney(s.difference, s.currency)}. That should never happen: write to LCAPIX before you post more.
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
                  ['Earnings kept from earlier years (retained earnings)', s.retained_earnings],
                  ['Earnings this year', s.current_year_earnings],
                ]}
                bottom={['Liabilities and equity', s.total_liabilities_and_equity]}
              />
            </BooksSection>
          ))}
          {year && close.data && (
            <YearClosePanel
              key={year}
              year={year}
              preview={close.data}
              open={(fy.periods.data?.periods as Array<{ period_id: number; starts_on: string; is_closed: boolean }> | undefined ?? []).filter((p) => whole && p.starts_on >= whole.from && p.starts_on <= whole.to && !p.is_closed)}
              canClose={role === 'owner' || role === 'admin'}
              canReopen={role === 'owner'}
              reload={async () => { await Promise.all([close.reload(), pnl.reload(), bs.reload(), flow.reload(), fy.periods.reload()]) }}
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

/**
 * Close the year (V2 Phase 9b; T9): what is done, what blocks it, then Close with the reason the history keeps on the
 * months it closes. The owner reopens, with a reason.
 */
function YearClosePanel({ year, preview, open, canClose, canReopen, reload }: { year: string; preview: YearClose; open: Array<{ period_id: number; starts_on: string }>; canClose: boolean; canReopen: boolean; reload: () => Promise<void> }) {
  const erp = useContext(BooksErpContext)
  const action = useBooksAction()
  const [reason, setReason] = useState('')
  const [said, setSaid] = useState<string | null>(null)
  // The months are closed here, together; anything else that blocks is said as it is.
  const blockers = preview.blockers.filter((b) => !/ is still open\.$/.test(b))
  const closeMonths = async () => {
    for (const p of open) {
      const r = await action.run(`/api/books/periods/${p.period_id}`, 'PUT', { closed: true, reason: reason.trim() })
      if (!r.ok) return reload()
    }
    setSaid(`${open.length} month${open.length === 1 ? '' : 's'} closed.`)
    await reload()
  }
  const send = async (url: string, body: unknown, done: string) => {
    const r = await action.run(url, 'POST', body)
    if (!r.ok) return
    setSaid(done)
    setReason('')
    await reload()
  }
  if (erp) return null
  return (
    <BooksSection title={preview.closed ? `${year} is closed` : `Close ${year}`}>
      {said && <SavedLine>{said}</SavedLine>}
      {preview.closed ? (
        <p style={{ margin: 0 }}>Its earnings are in equity, and its months take no more entries.</p>
      ) : (
        <ul aria-label={`Checklist for ${year}`} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          {[
            { state: open.length ? 'To do' : 'Done', what: open.length ? `${open.length} month${open.length === 1 ? ' is' : 's are'} still open: ${open.map((p) => monthName(p.starts_on)).join(', ')}.` : 'Every month is closed.' },
            ...blockers.map((b) => ({ state: 'To do', what: b })),
            ...preview.warnings.map((w) => ({ state: 'Check', what: w })),
          ].map((x) => (
            <li key={x.what} style={{ display: 'flex', gap: 12 }}>
              <strong style={{ minWidth: 64, color: x.state === 'Done' ? 'var(--ds-green)' : 'var(--ds-text-2)' }}>{x.state}</strong>
              <span>{x.what}</span>
            </li>
          ))}
        </ul>
      )}
      {!preview.closed &&
        preview.entries.map((e) => (
          <Why key={e.currency} label={`What closing posts, ${e.currency}`}>
            <p>Net income {booksMoney(e.net_income, e.currency)} goes to retained earnings, and every income and cost account back to zero.</p>
            <BooksTable
              label={`Closing entry, ${e.currency}`}
              empty="Nothing: no income or cost this year."
              head={['Account', 'Debit', 'Credit']}
              numeric={[1, 2]}
              rows={e.lines.map((l) => [`${l.account_number} ${l.account_name}`, booksMoney(l.debit, e.currency), booksMoney(l.credit, e.currency)])}
            />
          </Why>
        ))}
      {action.error && <Callout lead="The books did not take it.">{action.error}</Callout>}
      {(preview.closed ? canReopen : canClose) ? (
        <FormRow>
          <Field label={preview.closed ? 'Reason for reopening, kept in the history' : 'Reason, kept in the history'}>
            {(id) => <input id={id} className="ds-input" maxLength={500} style={{ minWidth: 320 }} value={reason} onChange={(ev) => setReason(ev.target.value)} />}
          </Field>
          {preview.closed ? (
            <Button busy={action.busy} disabled={!reason.trim()} disabledReason={!reason.trim() ? 'Give a reason first' : undefined} onClick={() => void send('/api/books/year-close/reopen', { fiscal_year: Number(year), reason: reason.trim() }, `${year} is open again.`)}>
              Reopen {year}
            </Button>
          ) : open.length > 0 ? (
            <Button busy={action.busy} disabled={!reason.trim()} disabledReason={!reason.trim() ? 'Give a reason first' : undefined} onClick={() => void closeMonths()}>
              Close {open.length === 1 ? 'the open month' : `the ${open.length} open months`}
            </Button>
          ) : (
            <Button variant="primary" busy={action.busy} disabled={preview.blockers.length > 0 || !reason.trim()} disabledReason={blockers[0] ?? (!reason.trim() ? 'Give a reason first' : undefined)} onClick={() => void send('/api/books/year-close', { fiscal_year: Number(year), reason: reason.trim() }, `${year} is closed.`)}>
              Close {year}
            </Button>
          )}
        </FormRow>
      ) : (
        <p style={{ color: 'var(--ds-text-2)', fontSize: 13 }}>{preview.closed ? 'Only the owner reopens a closed year.' : 'The owner or an admin closes the year.'}</p>
      )}
    </BooksSection>
  )
}
