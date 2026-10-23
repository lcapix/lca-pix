'use client'

// The frame every Books page shares (V2 Phase 2h): its header with the Books
// pages as tabs, and the states a read can end in (loading, refused, error).

import type { ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ErrorCard, PageHeader } from '@/components/lcapix/ds'

export const BOOKS_PAGES = [
  { href: '/books', label: 'Overview' },
  { href: '/books/ledger', label: 'Ledger' },
  { href: '/books/documents', label: 'Documents' },
  { href: '/books/statements', label: 'Statements' },
  { href: '/books/accounts', label: 'Chart of accounts' },
] as const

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
      <nav aria-label="Books pages" className="ds-content" style={{ paddingBottom: 0, flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {BOOKS_PAGES.map((p) => (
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
