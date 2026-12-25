'use client'

// Who owes the company, and what it owes, by how late each is (T9): two
// cards on Bills and payments, as of the end of a day a person picks. Each
// customer or vendor opens to its own invoices and bills. The total is set
// beside the ledger's own balance, and a difference is said, never hidden.

import { useContext, useEffect, useRef, useState } from 'react'
import { Callout, EmptyState } from '@/components/lcapix/ds'
import { booksDate, booksMoney, isZeroText } from '@/lib/books/format'
import { BooksContext, Why } from '@/components/lcapix/workspace/ws'
import { BooksSection, Field, words } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksApi } from './use-books-api'

type Age = 'not_due' | 'd1_30' | 'd31_60' | 'd61_90' | 'over_90'
type Item = { kind: string; number: string; date: string; due_date: string | null; days_late: number; open: string }
type Ageing = {
  currency: string
  parties: Array<{ party_id: number; name: string; ages: Record<Age, string>; total: string; items: Item[] }>
  ages: Record<Age, string>
  total: string
  ledger: string
  difference: string
  no_due_date: number
}

const AGES: Array<[Age, string]> = [
  ['not_due', 'Not yet due'],
  ['d1_30', '1 to 30 days late'],
  ['d31_60', '31 to 60 days'],
  ['d61_90', '61 to 90 days'],
  ['over_90', 'Over 90 days'],
]
const today = () => new Date().toISOString().slice(0, 10)

export function AgeingPanel({ mark }: { mark: string }) {
  const books = useContext(BooksContext)
  const [day, setDay] = useState(today)
  const on = books !== 'elsewhere' && /^\d{4}-\d{2}-\d{2}$/.test(day)
  const r = useBooksApi<{ receivable: Ageing[]; payable: Ageing[] }>(on ? `/api/books/ageing?as_of=${day}` : null)
  // `mark` changes when a bill, an invoice or a payment does: the balances are read again.
  const seen = useRef(mark)
  const { reload } = r
  useEffect(() => {
    if (seen.current === mark) return
    seen.current = mark
    void reload()
  }, [mark, reload])
  if (books === 'elsewhere') return null
  const pick = <Field label="As of the end of">{(id) => <input id={id} type="date" className="ds-input" value={day} onChange={(e) => setDay(e.target.value)} />}</Field>
  return (
    <>
      <Side title="Who owes you (receivables)" sides={r.data?.receivable} error={r.error} party="Customer" none="No customer owes you anything on this day." account="receivables" end={pick} />
      <Side title="What you owe (payables)" sides={r.data?.payable} error={r.error} party="Vendor" none="You owe no vendor anything on this day." account="payables" />
    </>
  )
}

function Side({ title, sides, error, party, none, account, end }: { title: string; sides: Ageing[] | undefined; error: string | null; party: string; none: string; account: string; end?: React.ReactNode }) {
  return (
    <BooksSection title={title} end={end}>
      {error ? <p role="alert" style={{ color: 'var(--ds-error)' }}>{error}</p> : !sides ? <p aria-busy="true">Adding them up…</p> : sides.length === 0 ? <EmptyState line={none} /> : null}
      {(sides ?? []).map((a) => {
        const late = AGES.slice(1).filter(([k]) => !isZeroText(a.ages[k]))
        return (
          <div key={a.currency}>
            <p style={{ margin: '0 0 8px', fontSize: 15 }}>
              <strong>{booksMoney(a.total, a.currency)}</strong>
              {late.length === 0 ? ', none of it late.' : `. Of it, ${late.map(([k, label]) => `${booksMoney(a.ages[k], a.currency)} is ${label.toLowerCase()}${k === 'd1_30' ? '' : ' late'}`).join(', ')}.`}
            </p>
            <BooksTable
              label={`${title}, ${a.currency}`}
              empty={none}
              head={[party, ...AGES.map(([, l]) => l), 'Total']}
              numeric={[1, 2, 3, 4, 5, 6]}
              rows={a.parties.map((p) => [p.name, ...AGES.map(([k]) => booksMoney(p.ages[k], a.currency)), booksMoney(p.total, a.currency)])}
              foot={['Total', ...AGES.map(([k]) => booksMoney(a.ages[k], a.currency)), booksMoney(a.total, a.currency)]}
            />
            {isZeroText(a.difference) ? null : (
              <Callout lead={`The ledger's ${account} account says ${booksMoney(a.ledger, a.currency)}.`}>
                {booksMoney(a.difference, a.currency)} of it was posted by hand, with no {party === 'Customer' ? 'invoice' : 'bill'} behind it. Find that entry on the Ledger.
              </Callout>
            )}
            <Why label="Each one">
              <BooksTable
                label={`${title}, each one`}
                empty={none}
                head={[party, 'What', 'Dated', 'Due', 'Days late', 'Still open']}
                numeric={[4, 5]}
                rows={a.parties.flatMap((p) =>
                  p.items.map((i) => [
                    p.name,
                    `${words(i.kind)}${i.number ? ` ${i.number}` : ''}${i.kind === 'payment' ? ', not matched yet' : ''}`,
                    booksDate(i.date),
                    i.kind === 'payment' ? 'none' : i.due_date ? booksDate(i.due_date) : 'not given',
                    i.days_late,
                    booksMoney(i.open, a.currency),
                  ]),
                )}
              />
              {a.no_due_date > 0 && <p>{a.no_due_date} with no due date: counted late from its own date.</p>}
              <p>A payment not matched yet and a credit not used yet are taken off the total.</p>
            </Why>
          </div>
        )
      })}
    </BooksSection>
  )
}
