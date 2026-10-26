'use client'

// The frame every Books page shares (V2 Phase 2h): its header with the Books
// pages as tabs, grouped as a plant works through them (Phase 8: costing,
// carbon and plans, setting up), and the states a read can end in (loading,
// refused, error).

import type { ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ErrorCard, PageHeader } from '@/components/lcapix/ds'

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
  return (
    <>
      <PageHeader title={title} meta={meta} actions={actions} breadcrumb={<Link href="/books">Books</Link>} />
      <nav aria-label="Books pages" className="ds-content" style={{ paddingBottom: 0, gap: 6 }}>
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
      </nav>
      <div className="ds-content">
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
    </>
  )
}
