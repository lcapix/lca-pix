'use client'

// What the books hold (Phase 10b). The sentence and the table come from the
// coverage the server computed for the period. A missing category names the
// document that would fill it and the screen that takes that document.

import Link from 'next/link'
import { booksMoney } from '@/lib/books/format'
import { BooksTable } from './books-table'

export type CoverageRow = {
  currency: string
  summary: string
  margin_basis: 'energy_only' | 'without_labour' | 'without_materials' | 'complete'
  categories: Array<{
    category: string
    label: string
    amount: string
    share: string
    present: boolean
    documents: string
    screen: string
    screen_path: string
  }>
  uncategorised: Array<{ account_number: string; account_name: string; amount: string }>
  context?: { itac: string | null; census: string | null; citation: string | null; caveat: string }
}

export function marginHeading(basis: string): string {
  if (basis === 'energy_only') return 'Energy-only margin'
  if (basis === 'without_labour') return 'Margin without labour'
  if (basis === 'without_materials') return 'Margin without materials'
  return 'Margin'
}

export function CoveragePanel({ row }: { row: CoverageRow }) {
  return (
    <section aria-label={`What the books hold, ${row.currency}`} style={{ margin: '8px 0 20px' }}>
      <p style={{ margin: '0 0 8px', maxWidth: 720 }}>{row.summary}</p>
      <BooksTable
        empty="No categories in this period."
        head={['Category', 'Amount', 'Share', 'What would fill it']}
        numeric={[1, 2]}
        rows={row.categories.map((c) => [
          c.label,
          c.present ? booksMoney(c.amount, row.currency) : 'not entered',
          c.present ? `${c.share}%` : '',
          c.present ? '' : (
            <span key={c.category}>
              {c.documents}
              {'. '}
              <Link href={c.screen_path}>{c.screen}</Link>
            </span>
          ),
        ])}
      />
      {row.context?.itac && <p style={{ margin: '8px 0 0', maxWidth: 720 }}>{row.context.itac}</p>}
      {row.context?.census && <p style={{ margin: '8px 0 0', maxWidth: 720 }}>{row.context.census}</p>}
      {row.context?.citation && <p style={{ margin: '4px 0 0', maxWidth: 720, fontSize: 12, color: 'var(--ds-text-3)' }}>{row.context.citation}</p>}
      {row.context?.caveat && <p style={{ margin: '4px 0 0', maxWidth: 720, fontSize: 12, color: 'var(--ds-text-3)' }}>{row.context.caveat}</p>}
      {row.uncategorised.length > 0 && (
        <p style={{ margin: '8px 0 0', maxWidth: 720 }}>
          Not in a category:{' '}
          {row.uncategorised.map((a) => `${a.account_number} ${a.account_name} ${booksMoney(a.amount, row.currency)}`).join('; ')}.
        </p>
      )}
    </section>
  )
}
