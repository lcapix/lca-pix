'use client'

// Getting started (V2 Phase 8, D17): the steps a plant takes moving its books
// over, each with what the records show now and the page that does the next
// part.

import Link from 'next/link'
import { Callout } from '@/components/lcapix/ds'
import { BooksFrame } from './books-frame'
import { plain } from './books-shared'
import { useBooksApi } from './use-books-api'

type Step = { step: string; done: boolean; what: string; next: string | null }

const STEPS: Record<string, { title: string; href: string; page: string }> = {
  books: { title: 'Set up the books', href: '/books', page: 'Overview' },
  facility: { title: 'Name each facility’s industry and grid', href: '/books/carbon', page: 'Carbon' },
  people: { title: 'Add the people who work in the books', href: '/books/people', page: 'People' },
  opening: { title: 'Bring in the opening balances', href: '/books/opening', page: 'Opening balances' },
  first_month: { title: 'Close a first month', href: '/books/documents', page: 'Documents' },
  first_product: { title: 'Cost a first job or product', href: '/books/jobs', page: 'Jobs' },
  readiness: { title: 'See what the records support', href: '/books/readiness', page: 'Readiness' },
}

export function OnboardingPage() {
  const o = useBooksApi<{ onboarding: { done: boolean; steps: Step[] } }>('/api/books/onboarding')
  const steps = o.data?.onboarding.steps ?? []
  const left = steps.filter((s) => !s.done).length
  return (
    <BooksFrame
      title="Getting started"
      meta={o.data ? (left ? `${steps.length - left} of ${steps.length} steps done` : 'Every step done') : undefined}
      refused={o.refused}
      error={o.error}
      onRetry={o.reload}
      loading={o.loading && !o.data}
    >
      {o.data?.onboarding.done && (
        <Callout tone="info" lead="Moved over.">
          Every step is done. The books run from here.
        </Callout>
      )}
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }}>
        {steps.map((s, i) => {
          const meta = STEPS[s.step] ?? { title: s.step, href: '/books', page: 'Books' }
          return (
            <li key={s.step} className="ds-card ds-card-pad" style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
              <span
                aria-hidden
                style={{
                  flex: 'none',
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontFamily: 'var(--ds-mono)',
                  fontSize: 13,
                  background: s.done ? 'var(--ds-green)' : 'var(--ds-row-selected)',
                  color: s.done ? '#fff' : 'var(--ds-text-2)',
                }}
              >
                {s.done ? '✓' : i + 1}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>
                  {meta.title}
                  <span style={{ fontWeight: 400, color: 'var(--ds-text-2)' }}>{s.done ? ' · done' : ' · to do'}</span>
                </h2>
                <p style={{ margin: '4px 0 0' }}>{s.what}</p>
                {s.next && <p style={{ margin: '4px 0 0', color: 'var(--ds-text-2)' }}>{plain(s.next)}</p>}
              </div>
              <Link href={meta.href} className="ds-btn ds-btn--small" style={{ flex: 'none' }}>
                {meta.page}
              </Link>
            </li>
          )
        })}
      </ol>
    </BooksFrame>
  )
}
