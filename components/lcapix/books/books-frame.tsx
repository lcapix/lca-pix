'use client'

// The frame every Books page shares (V2 Phase 2h): its header with the Books
// pages as tabs, grouped as a plant works through them (Phase 8: costing,
// carbon and plans, setting up), and the states a read can end in (loading,
// refused, error).

import { createContext, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Callout, ErrorCard, PageHeader } from '@/components/lcapix/ds'
import { HeadParts } from '@/components/lcapix/workspace/head-slots'
import { useBooksApi } from './use-books-api'
import { isBooksPlace } from '@/components/lcapix/workspace/places'

/** The ERP the company keeps its books in, inside the /w frame (null: kept here). V2's action forms read it. */
export const BooksErpContext = createContext<string | null>(null)

/** The Books pages, in the order a plant works through them (Phases 2 to 8; Phase 10a's interim entry screens). */
export const BOOKS_GROUPS = [
  {
    label: 'Books',
    pages: [
      { href: '/books', label: 'Overview' },
      { href: '/books/ledger', label: 'Ledger' },
      { href: '/books/documents', label: 'Documents' },
      { href: '/books/payables', label: 'Bills and payments' },
      { href: '/books/bank', label: 'Bank' },
      { href: '/books/intake', label: 'Utilities, waste, payroll' },
      { href: '/books/statements', label: 'Statements' },
      { href: '/books/accounts', label: 'Chart of accounts' },
      { href: '/books/history', label: 'Months and history' },
    ],
  },
  {
    label: 'Costing',
    pages: [
      { href: '/books/costing', label: 'Rates and allocation' },
      { href: '/books/stock', label: 'Stock' },
      { href: '/books/assets', label: 'Fixed assets' },
      { href: '/books/jobs', label: 'Jobs' },
      { href: '/books/should-cost', label: 'Should-cost' },
    ],
  },
  {
    label: 'Carbon and plans',
    pages: [
      { href: '/books/carbon', label: 'Carbon' },
      { href: '/books/projects', label: 'Projects' },
      { href: '/books/forecast', label: 'Forecast' },
      { href: '/books/outputs', label: 'Checks and exports' },
    ],
  },
  {
    label: 'Setting up',
    pages: [
      { href: '/books/onboarding', label: 'Getting started' },
      { href: '/books/opening', label: 'Opening balances' },
      { href: '/books/readiness', label: 'Readiness' },
      { href: '/books/people', label: 'People' },
    ],
  },
] as const

export const BOOKS_PAGES: ReadonlyArray<{ href: string; label: string }> = BOOKS_GROUPS.flatMap((g) => [...g.pages])

export function BooksFrame({
  title,
  meta,
  actions,
  refused,
  error,
  onRetry,
  loading,
  children,
}: {
  title: string
  meta?: ReactNode
  actions?: ReactNode
  refused?: string | null
  error?: string | null
  onRetry?: () => void
  loading?: boolean
  children?: ReactNode
}) {
  const pathname = usePathname() ?? ''
  // Inside the new screens (plan 08 P4) the /w frame carries the navigation, and a company that keeps its books in
  // an ERP is told its ledger is read here, changed there (the routes refuse the changes: lib/ledger/http.ts).
  const inW = pathname.startsWith('/w/')
  const settings = useBooksApi<{ settings: { books_kept_in: string; books_erp: string | null } }>(inW ? '/api/books/settings' : null)
  const erp = settings.data?.settings?.books_kept_in === 'erp' ? settings.data.settings.books_erp : null
  // ACT-1: a ledger page opened by its address while the books are kept elsewhere says so, and where to turn them on
  // (only the ledger's own places: Site's Carbon or Stock are not the ledger).
  const elsewhere = settings.data?.settings?.books_kept_in === 'elsewhere' && isBooksPlace(pathname)
  return (
    <BooksErpContext.Provider value={erp}>
      {/* Inside /w the shell draws the head (head-slots.tsx): the page sends its title, line and actions up into it. */}
      {inW ? <HeadParts title={typeof title === 'string' ? title : null} meta={meta} actions={actions} /> : null}
      {inW ? null : <PageHeader title={title} meta={meta} actions={actions} breadcrumb={<Link href="/books">Books</Link>} />}
      {elsewhere ? (
        <div className="ds-content" style={{ paddingBottom: 0 }}>
          <Callout>The company keeps its books outside LCAPIX, so this ledger page is hidden. Bills and invoices are counted as activity by their service period. To keep the books here, turn it on in <Link href="/w/settings">Settings</Link>.</Callout>
        </div>
      ) : null}
      {erp ? (
        <div className="ds-content" style={{ paddingBottom: 0 }}>
          <Callout>The books are kept in {erp}. Entries, accounts, bank, payments, opening balances and the period close are changed there and read here.</Callout>
        </div>
      ) : null}
      {inW ? null : <nav aria-label="Books pages" className="ds-content" style={{ paddingBottom: 0, gap: 6 }}>
        {BOOKS_GROUPS.map((g) => (
          <div key={g.label} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <span className="ds-section-label" style={{ flex: '0 0 150px' }}>
              {g.label}
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, flex: '1 1 300px' }}>
              {g.pages.map((p) => (
                <Link
                  key={p.href}
                  href={p.href}
                  className="ds-btn ds-btn--small"
                  aria-current={pathname === p.href ? 'page' : undefined}
                  style={pathname === p.href ? { background: 'var(--ds-row-selected)', borderColor: 'var(--ds-green)', fontWeight: 600 } : undefined}
                >
                  {p.label}
                </Link>
              ))}
            </div>
          </div>
        ))}
      </nav>}
      <div className="ds-content ds-pad">
        {refused ? (
          <div className="ds-card ds-card-pad" role="status">
            <strong>{refused}.</strong> The books hold payroll, margins and debts; ask the owner to make you an admin if you need them.
          </div>
        ) : error ? (
          <ErrorCard title="The books did not load" cause={error} onRetry={onRetry} />
        ) : loading ? (
          <div className="ds-card ds-card-pad" aria-busy="true">
            Loading the books…
          </div>
        ) : (
          children
        )}
      </div>
    </BooksErpContext.Provider>
  )
}
