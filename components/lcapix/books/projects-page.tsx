'use client'

// Projects (V2 Phase 5): improvement initiatives with their cost, the savings
// planned and verified, and payback from the record; purchase orders against
// them; the plant's obligations (permits, fees) over their terms. Phase 10a
// (interim, redesigned under D7): an initiative added, or an energy
// assessment's recommendations loaded; its budget (capital, other, rebates,
// financing) revised and approved; its estimate to complete and its savings
// planned or verified; the best set chosen under a cash budget; purchase
// orders raised and closed; obligations added.

import { useState } from 'react'
import { BigValue, Button, Card, SectionLabel } from '@/components/lcapix/ds'
import { ActionForm, useOptions } from './action-form'
import { EconomicsPanel } from './economics-panel'
import { booksDate, booksMoney, booksNumber, sumText } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksSection, useBooksCurrency, words } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksApi } from './use-books-api'

type Initiative = {
  initiative_id: number
  initiative_name: string
  kind: string
  status: string
  currency: string
  source: string | null
  itac_ref: string | null
  latest_revision: { revision: number; approved_on: string | null; total: string } | null
  committed: string
  actual: { total: string }
  savings: { planned_per_year: string; verified_per_year: string }
  payback_years: string | null
  payback_basis: string | null
}
type PurchaseOrder = {
  po_id: number
  po_number: string
  po_date: string
  initiative_id: number | null
  currency: string
  status: string
  ordered: string
  billed: string
  committed: string
}
type Obligation = {
  obligation_id: number
  obligation_name: string
  kind: string
  authority: string | null
  amount: string
  currency: string
  every_months: number | null
  starts_on: string
  ends_on: string | null
  end_basis: string | null
  source: string | null
}

export function ProjectsPage() {
  const list = useBooksApi<{ initiatives: Initiative[] }>('/api/books/initiatives')
  const pos = useBooksApi<{ purchase_orders: PurchaseOrder[] }>('/api/books/purchase-orders')
  const obligations = useBooksApi<{ obligations: Obligation[] }>('/api/books/obligations')
  const all = list.data?.initiatives ?? []
  const home = useBooksCurrency()
  const usd = all.filter((i) => i.currency === home)
  const [acting, setActing] = useState<{ kind: 'budget' | 'approve' | 'estimate' | 'saving' | 'weigh'; initiative: Initiative } | { kind: 'close-po'; po: PurchaseOrder } | null>(null)
  const [choice, setChoice] = useState<{ budget: string; value_by: string; chosen: number[]; cost: string; value: string } | null>(null)
  const accountOpts = useOptions<{ account_id: number; account_number: string; account_name: string }>('/api/books/accounts', 'accounts', (a) => ({
    value: String(a.account_id),
    label: `${a.account_number} ${a.account_name}`,
  }))
  const vendorOpts = useOptions<{ id: number; name: string }>('/api/books/vendors', 'vendors', (v) => ({ value: String(v.id), label: v.name }))
  const facilityOpts = useOptions<{ facility_id: number; facility_name: string }>('/api/books/facilities', 'facilities', (f) => ({ value: String(f.facility_id), label: f.facility_name }))
  const initiativeOpts = all.map((i) => ({ value: String(i.initiative_id), label: i.initiative_name }))
  const reloadAll = () => Promise.all([list.reload(), pos.reload(), obligations.reload()])

  return (
    <BooksFrame title="Projects" refused={list.refused} error={list.error} onRetry={list.reload} loading={list.loading && !list.data}>
      {all.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
          <Card>
            <SectionLabel>Initiatives</SectionLabel>
            <BigValue value={all.length} unit={`${all.filter((i) => i.status === 'candidate').length} candidates`} />
          </Card>
          <Card>
            <SectionLabel>Their cost</SectionLabel>
            <BigValue value={booksMoney(sumText(usd.map((i) => i.latest_revision?.total)), home)} />
          </Card>
          <Card>
            <SectionLabel>Savings planned a year</SectionLabel>
            <BigValue value={booksMoney(sumText(usd.map((i) => i.savings.planned_per_year)), home)} />
          </Card>
        </div>
      )}

      <BooksSection title="Initiatives">
        <BooksTable
          empty="No initiatives yet. An energy assessment's recommendations, or the plant's own ideas, come in as candidates."
          head={['Initiative', 'Status', 'Cost', 'Spent', 'Planned a year', 'Verified a year', 'Payback', 'Source', '']}
          numeric={[2, 3, 4, 5, 6]}
          rows={all.map((i) => [
            i.initiative_name,
            words(i.status),
            i.latest_revision ? (
              <div key="c">
                {booksMoney(i.latest_revision.total, i.currency)}
                {!i.latest_revision.approved_on && <div style={{ color: 'var(--ds-text-2)', fontSize: 12, fontFamily: 'var(--ds-font)' }}>not approved</div>}
              </div>
            ) : (
              '–'
            ),
            booksMoney(i.actual.total, i.currency),
            booksMoney(i.savings.planned_per_year, i.currency),
            booksMoney(i.savings.verified_per_year, i.currency),
            i.payback_years === null ? '–' : `${booksNumber(i.payback_years, 2)} years`,
            i.source ?? '–',
            <div key="a" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Button size="small" onClick={() => setActing({ kind: 'budget', initiative: i })} aria-label={`Budget for ${i.initiative_name}`}>
                Budget
              </Button>
              {i.latest_revision && !i.latest_revision.approved_on && (
                <Button size="small" onClick={() => setActing({ kind: 'approve', initiative: i })} aria-label={`Approve ${i.initiative_name}`}>
                  Approve
                </Button>
              )}
              <Button size="small" onClick={() => setActing({ kind: 'estimate', initiative: i })} aria-label={`Estimate to complete ${i.initiative_name}`}>
                Estimate
              </Button>
              <Button size="small" onClick={() => setActing({ kind: 'saving', initiative: i })} aria-label={`Savings of ${i.initiative_name}`}>
                Savings
              </Button>
              <Button size="small" onClick={() => setActing({ kind: 'weigh', initiative: i })} aria-label={`Weigh ${i.initiative_name}`}>
                Weigh
              </Button>
            </div>,
          ])}
        />
        {acting?.kind === 'weigh' && (
          <EconomicsPanel key={acting.initiative.initiative_id} initiativeId={acting.initiative.initiative_id} currency={acting.initiative.currency} onClose={() => setActing(null)} />
        )}
        {acting?.kind === 'budget' && (
          <ActionForm
            title={`A budget revision for ${acting.initiative.initiative_name}`}
            note="Capital and other cost, rebates and financing (an amount at a rate over years), with where the figures come from. Approve it now with a date, or later."
            url={`/api/books/initiatives/${acting.initiative.initiative_id}/budgets`}
            submitLabel="Add the revision"
            fields={[
              { name: 'capital', label: 'Capital', kind: 'money', required: true },
              { name: 'other', label: 'Other cost', kind: 'money', required: true },
              { name: 'rebates', label: 'Rebates', kind: 'money' },
              { name: 'financing.amount', label: 'Financed', kind: 'money' },
              { name: 'financing.rate', label: 'At rate (fraction)', width: 110 },
              { name: 'financing.years', label: 'Over years', kind: 'number', width: 100 },
              { name: 'source', label: 'Source', required: true, width: 280 },
              { name: 'approved_on', label: 'Approved on', kind: 'date' },
            ]}
            onCancel={() => setActing(null)}
            onDone={async () => {
              setActing(null)
              await reloadAll()
              return 'Budget revision added.'
            }}
          />
        )}
        {acting?.kind === 'approve' && acting.initiative.latest_revision && (
          <ActionForm
            title={`Approve revision ${acting.initiative.latest_revision.revision} of ${acting.initiative.initiative_name}`}
            note="A forecast dated after this day sets itself beside it (the plan-vintage rule)."
            url={`/api/books/initiatives/${acting.initiative.initiative_id}/approve`}
            submitLabel="Approve it"
            fields={[
              { name: 'revision', label: 'Revision', kind: 'number', required: true, initial: String(acting.initiative.latest_revision.revision), width: 90 },
              { name: 'approved_on', label: 'Approved on', kind: 'date', required: true },
            ]}
            onCancel={() => setActing(null)}
            onDone={async () => {
              setActing(null)
              await reloadAll()
              return 'Approved.'
            }}
          />
        )}
        {acting?.kind === 'estimate' && (
          <ActionForm
            title={`Estimate to complete ${acting.initiative.initiative_name}`}
            note="What is still to spend, as of a date, and on what basis; with actuals and commitments it gives the forecast at completion."
            url={`/api/books/initiatives/${acting.initiative.initiative_id}/estimates`}
            submitLabel="Add the estimate"
            fields={[
              { name: 'as_of', label: 'As of', kind: 'date', required: true },
              { name: 'estimate_to_complete', label: 'Still to spend', kind: 'money', required: true },
              { name: 'basis', label: 'Basis', required: true, width: 300 },
            ]}
            onCancel={() => setActing(null)}
            onDone={async () => {
              setActing(null)
              await reloadAll()
              return 'Estimate added.'
            }}
          />
        )}
        {acting?.kind === 'saving' && (
          <ActionForm
            title={`Savings of ${acting.initiative.initiative_name}`}
            note="Planned (from the study), or verified over a measured period. A saved quantity comes with its unit."
            url={`/api/books/initiatives/${acting.initiative.initiative_id}/savings`}
            submitLabel="Add the saving"
            fields={[
              {
                name: 'kind',
                label: 'Kind',
                kind: 'select',
                required: true,
                options: [
                  { value: 'planned', label: 'planned' },
                  { value: 'verified', label: 'verified' },
                ],
              },
              { name: 'resource', label: 'Resource', required: true, width: 140, placeholder: 'electricity' },
              { name: 'quantity', label: 'Quantity a year', kind: 'number' },
              { name: 'unit', label: 'Unit', width: 90 },
              { name: 'amount_per_year', label: 'Amount a year', kind: 'money', required: true },
              { name: 'period_from', label: 'Measured from', kind: 'date' },
              { name: 'period_to', label: 'Measured to', kind: 'date' },
              { name: 'method', label: 'Method', required: true, width: 280 },
            ]}
            onCancel={() => setActing(null)}
            onDone={async () => {
              setActing(null)
              await reloadAll()
              return 'Saving added.'
            }}
          />
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 12 }}>
          <ActionForm
            title="Add an initiative"
            url="/api/books/initiatives"
            submitLabel="Add the initiative"
            fields={[
              { name: 'initiative_name', label: 'Name', required: true, width: 260 },
              {
                name: 'kind',
                label: 'Kind',
                kind: 'select',
                options: ['improvement', 'capital', 'compliance', 'other'].map((k) => ({ value: k, label: k })),
              },
              { name: 'facility_id', label: 'Facility', kind: 'id', options: facilityOpts.options },
              { name: 'currency', label: 'Currency', width: 80, placeholder: home },
              { name: 'source', label: 'Source', required: true, width: 260 },
              { name: 'description', label: 'Description', width: 300 },
            ]}
            onDone={async () => {
              await reloadAll()
              return 'Initiative added.'
            }}
          />
          <ActionForm
            title="Choose under a cash budget"
            note="The set of candidates that saves the most a year (or, with a rate and a life, has the highest NPV) for at most the budget. Exhaustive, so the answer is the best one."
            url="/api/books/initiatives/choose"
            submitLabel="Choose"
            fields={[
              { name: 'budget', label: 'Cash budget', kind: 'money', required: true },
              {
                name: 'value',
                label: 'Best by',
                kind: 'select',
                options: [
                  { value: 'savings', label: 'savings a year' },
                  { value: 'npv', label: 'NPV' },
                ],
              },
              { name: 'rate', label: 'Rate (fraction, for NPV)', width: 110 },
              { name: 'years', label: 'Life (years, for NPV)', kind: 'number', width: 110 },
            ]}
            onDone={(a) => {
              setChoice(a.choice)
              return `Chosen: ${a.choice.chosen.length} initiatives.`
            }}
          />
        </div>
        {choice && (
          <Card>
            <SectionLabel>Best set for {booksMoney(choice.budget)}</SectionLabel>
            <p style={{ margin: '8px 0 0' }}>
              {choice.chosen.map((id) => all.find((i) => i.initiative_id === id)?.initiative_name ?? `initiative ${id}`).join(', ') || 'none fits'}: costs{' '}
              {booksMoney(choice.cost)}, {choice.value_by === 'npv' ? 'NPV' : 'saves a year'} {booksMoney(choice.value)}.
            </p>
          </Card>
        )}
        <ItacLoad accountOpts={accountOpts.options} onDone={reloadAll} />
      </BooksSection>

      <BooksSection title="Purchase orders">
        <BooksTable
          empty="No purchase orders yet. An order against an initiative commits its budget."
          head={['Order', 'Date', 'Initiative', 'Status', 'Ordered', 'Billed', 'Still committed', '']}
          numeric={[4, 5, 6]}
          rows={(pos.data?.purchase_orders ?? []).map((p) => [
            p.po_number,
            booksDate(p.po_date),
            all.find((i) => i.initiative_id === p.initiative_id)?.initiative_name ?? '–',
            words(p.status),
            booksMoney(p.ordered, p.currency),
            booksMoney(p.billed, p.currency),
            booksMoney(p.committed, p.currency),
            p.status === 'open' ? (
              <Button key="c" size="small" onClick={() => setActing({ kind: 'close-po', po: p })} aria-label={`Close order ${p.po_number}`}>
                Close
              </Button>
            ) : (
              ''
            ),
          ])}
        />
        {acting?.kind === 'close-po' && (
          <ActionForm
            title={`Close order ${acting.po.po_number}`}
            note="What is still committed on it is released."
            url={`/api/books/purchase-orders/${acting.po.po_id}/close`}
            submitLabel="Close the order"
            fields={[
              { name: 'closed_on', label: 'Closed on', kind: 'date', required: true },
              { name: 'reason', label: 'Why', required: true, width: 280 },
            ]}
            onCancel={() => setActing(null)}
            onDone={async () => {
              setActing(null)
              await reloadAll()
              return 'Order closed.'
            }}
          />
        )}
        <ActionForm
          title="Raise a purchase order"
          note="Against an initiative it commits that budget (checked as the books' settings say: stop, warn or ignore). Each line is capital or other cost."
          url="/api/books/purchase-orders"
          submitLabel="Raise the order"
          fields={[
            { name: 'vendor_id', label: 'Vendor', kind: 'id', options: vendorOpts.options, required: true },
            { name: 'initiative_id', label: 'Initiative', kind: 'id', options: initiativeOpts },
            { name: 'po_number', label: 'Order number', required: true },
            { name: 'po_date', label: 'Date', kind: 'date', required: true },
            { name: 'currency', label: 'Currency', width: 80, placeholder: home },
          ]}
          lines={{
            name: 'lines',
            label: 'Lines',
            fields: [
              { name: 'description', label: 'Description', width: 240 },
              { name: 'account_id', label: 'Account', kind: 'id', options: accountOpts.options, required: true, width: 240 },
              {
                name: 'kind',
                label: 'Kind',
                kind: 'select',
                required: true,
                options: [
                  { value: 'capital', label: 'capital' },
                  { value: 'other', label: 'other' },
                ],
              },
              { name: 'quantity', label: 'Quantity', kind: 'number' },
              { name: 'unit', label: 'Unit', width: 80 },
              { name: 'amount', label: 'Amount', kind: 'money', required: true },
            ],
          }}
          onDone={async () => {
            await reloadAll()
            return 'Order raised.'
          }}
        />
      </BooksSection>

      <BooksSection title="Obligations">
        <BooksTable
          empty="No obligations yet: permits, licence fees and other payments the plant owes over a term."
          head={['Obligation', 'Authority', 'Amount', 'Every', 'Term', 'Why it ends then', 'Source']}
          numeric={[2]}
          rows={(obligations.data?.obligations ?? []).map((o) => [
            `${o.obligation_name} (${words(o.kind)})`,
            o.authority ?? '–',
            booksMoney(o.amount, o.currency),
            o.every_months ? `${o.every_months} months` : 'once',
            `${booksDate(o.starts_on)} to ${o.ends_on ? booksDate(o.ends_on) : 'open'}`,
            o.end_basis ?? '–',
            o.source ?? '–',
          ])}
        />
        <ActionForm
          title="Add an obligation"
          note="A permit, monitoring, closure or reporting cost the plant owes: an amount, every so many months (or once), from a date to an end with the reason it ends then."
          url="/api/books/obligations"
          submitLabel="Add the obligation"
          fields={[
            { name: 'obligation_name', label: 'Name', required: true, width: 240 },
            {
              name: 'kind',
              label: 'Kind',
              kind: 'select',
              required: true,
              options: ['permit', 'monitoring', 'closure', 'reporting', 'other'].map((k) => ({ value: k, label: k })),
            },
            { name: 'facility_id', label: 'Facility', kind: 'id', options: facilityOpts.options },
            { name: 'authority', label: 'Authority' },
            { name: 'amount', label: 'Amount', kind: 'money', required: true },
            { name: 'currency', label: 'Currency', width: 80, placeholder: home },
            { name: 'every_months', label: 'Every (months)', kind: 'number', width: 110 },
            { name: 'starts_on', label: 'From', kind: 'date', required: true },
            { name: 'ends_on', label: 'To', kind: 'date' },
            { name: 'end_basis', label: 'Why it ends then', width: 240 },
            { name: 'account_id', label: 'Account', kind: 'id', options: accountOpts.options, width: 240 },
            { name: 'source', label: 'Source', required: true, width: 280 },
          ]}
          onDone={async () => {
            await reloadAll()
            return 'Obligation added.'
          }}
        />
      </BooksSection>
    </BooksFrame>
  )
}

/**
 * An energy assessment's recommendations, as V2's ITAC import gives them
 * (one assessment's recommendations as JSON), loaded as candidate
 * initiatives; with the date and accounts for the ones the plant carried out.
 */
function ItacLoad({ accountOpts, onDone }: { accountOpts: Array<{ value: string; label: string }>; onDone: () => Promise<unknown> }) {
  const [text, setText] = useState('')
  return (
    <ActionForm
      title="Load an energy assessment's recommendations"
      note="The recommendations of one DOE ITAC assessment as JSON, in the layout the ITAC import reads; the ones the plant carried out post their cost as actuals on the date and accounts you name."
      url="/api/books/initiatives/itac"
      submitLabel="Load them"
      fields={[
        { name: 'assessment', label: 'Assessment', required: true, width: 120, placeholder: 'WV0661' },
        { name: 'actuals.posted_on', label: 'Carried out by (date)', kind: 'date' },
        { name: 'actuals.capital_account_id', label: 'Capital account', kind: 'id', options: accountOpts, width: 220 },
        { name: 'actuals.other_account_id', label: 'Other cost account', kind: 'id', options: accountOpts, width: 220 },
        { name: 'actuals.paid_from_account_id', label: 'Paid from', kind: 'id', options: accountOpts, width: 220 },
        { name: 'actuals.memo', label: 'Memo', width: 220 },
      ]}
      extra={
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 12 }}>
          <label htmlFor="itac-json" className="ds-label" style={{ margin: 0 }}>
            The recommendations (JSON)
          </label>
          <textarea id="itac-json" className="ds-input ds-mono" rows={4} value={text} onChange={(e) => setText(e.target.value)} style={{ maxWidth: 720 }} />
        </div>
      }
      shape={(b) => {
        let parsed: unknown = []
        try {
          parsed = JSON.parse(text)
        } catch {
          parsed = []
        }
        return { ...b, recommendations: Array.isArray(parsed) ? parsed : ((parsed as { recommendations?: unknown })?.recommendations ?? []) }
      }}
      onDone={async (a) => {
        setText('')
        await onDone()
        const n = Array.isArray(a.loaded) ? a.loaded.length : a.loaded?.initiatives?.length
        return n ? `${n} recommendations loaded.` : 'Recommendations loaded.'
      }}
    />
  )
}
