'use client'

// Books, the overview (V2 Phase 2h): whether the organisation's books are set
// up, and if they are, how many entries and open periods they hold and
// whether the trial balance nets to zero in every currency. Setting up gives
// the plating chart of accounts, a first site and this fiscal year's months.

import { useState } from 'react'
import Link from 'next/link'
import { BigValue, Button, Callout, Card, ErrorCard, SectionLabel } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { booksMoney, isZeroText } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { useBooksApi } from './use-books-api'

type Status = { org: { org_name: string; org_role: string }; books: { set_up: boolean; accounts: number; periods: number; open_periods: number; entries: number } }
type TrialBalance = { nets: Record<string, string> }

export function BooksOverview() {
  const status = useBooksApi<Status>('/api/books')
  const setUp = status.data?.books.set_up ?? false
  const tb = useBooksApi<TrialBalance>(setUp ? '/api/books/trial-balance' : null)
  const [busy, setBusy] = useState(false)
  const [setupError, setSetupError] = useState<string | null>(null)

  const setUpBooks = async () => {
    setBusy(true)
    setSetupError(null)
    try {
      const res = await apiRequest('/api/books', { method: 'POST' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) setSetupError(String(body?.error ?? `Setting up did not work (${res.status}).`))
      else await status.reload()
    } finally {
      setBusy(false)
    }
  }

  const nets = Object.entries(tb.data?.nets ?? {})
  const off = nets.filter(([, v]) => !isZeroText(v))
  return (
    <BooksFrame
      title="The books"
      meta={status.data ? status.data.org.org_name : undefined}
      refused={status.refused}
      error={status.error}
      onRetry={status.reload}
      loading={status.loading && !status.data}
    >
      {status.data && !setUp && (
        <Card>
          <SectionLabel as="h2">Set up the books</SectionLabel>
          <p style={{ margin: '8px 0 16px', maxWidth: 640 }}>
            A starting list of accounts for a small plant, a first site with a general cost centre, and the months of this fiscal
            year. You can rename and add to all of it.
          </p>
          {setupError && <ErrorCard title="The books were not set up" cause={setupError} />}
          {['owner', 'admin'].includes(status.data.org.org_role) ? (
            <Button variant="primary" onClick={setUpBooks} busy={busy}>
              Set up the books
            </Button>
          ) : (
            <p style={{ margin: 0 }}>The owner or an admin sets them up.</p>
          )}
        </Card>
      )}
      {status.data && setUp && (
        <>
          {off.length > 0 ? (
            <Callout lead="Debits and credits differ.">
              {off.map(([cur, v]) => `${booksMoney(v, cur)} in ${cur}`).join(', ')}. That should never happen: write to LCAPIX before you post more.
            </Callout>
          ) : nets.length > 0 ? (
            <Callout tone="info" lead="Balanced.">
              Debits equal credits in {nets.map(([cur]) => cur).join(' and ')}.
            </Callout>
          ) : null}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16 }}>
            <Card>
              <SectionLabel>Entries</SectionLabel>
              <BigValue value={status.data.books.entries.toLocaleString('en-US')} />
            </Card>
            <Card>
              <SectionLabel>Open months</SectionLabel>
              <BigValue value={status.data.books.open_periods} unit={`of ${status.data.books.periods}`} />
            </Card>
            <Card>
              <SectionLabel>Accounts</SectionLabel>
              <BigValue value={status.data.books.accounts} />
            </Card>
          </div>
          <Card>
            {status.data.books.entries === 0 ? (
              <>Nothing is posted yet. Coming from other books, start with <Link href="/w/settings/opening">Opening balances</Link>; a new company starts with <Link href="/w/records/bills">Bills and payments</Link>.</>
            ) : (
              <>Enter bills and invoices on <Link href="/w/records/bills">Bills and payments</Link>, match the bank on <Link href="/w/records/bank">Bank</Link>, close the month on <Link href="/w/records/ledger">Ledger</Link>, then read the <Link href="/w/reports/statements">Statements</Link>.</>
            )}
          </Card>
        </>
      )}
    </BooksFrame>
  )
}
