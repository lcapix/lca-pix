'use client'

// Bills and payments (V2 Phase 10a; interim, redesigned under D7): vendors
// and customers; vendor bills and customer invoices entered line by line,
// and voided (their entry reversed on a date); payments out and receipts in,
// recorded from the bank and allocated to what they settle; tax codes with
// the published rate and its source. Every form posts to the route as it is.

import { useMemo, useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { booksDate, booksMoney, isZeroText } from '@/lib/books/format'
import { ActionForm, useOptions, type FieldDef, type Opt } from './action-form'
import { AgeingPanel } from './ageing-panel'
import { BooksFrame } from './books-frame'
import { BooksSection, useBooksCurrency } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksApi } from './use-books-api'

type Party = { id: number; name: string; tax_id: string | null; is_active: boolean }
type Doc = {
  bill_id?: number
  invoice_id?: number
  kind: string
  number: string
  date: string
  due_date: string | null
  currency: string
  total: string
  open: string
  vendor_id?: number
  vendor_name?: string
  customer_id?: number
  customer_name?: string
  is_void: boolean
}
type Payment = {
  payment_id: number
  direction: 'out' | 'in'
  vendor_id: number | null
  customer_id: number | null
  bank_account_id: number
  payment_date: string
  amount: string
  currency: string
  reference: string | null
  allocated: string
  unallocated: string
}
type TaxCode = { tax_code_id: number; code: string; tax_name: string; jurisdiction: string | null; rate: string; source: string; valid_from: string; valid_to: string | null }

type Acting =
  | { kind: 'void-bill'; doc: Doc }
  | { kind: 'void-invoice'; doc: Doc }
  | { kind: 'allocate'; payment: Payment }
  | null

export function PayablesPage() {
  const home = useBooksCurrency()
  const vendors = useBooksApi<{ vendors: Party[] }>('/api/books/vendors')
  const customers = useBooksApi<{ customers: Party[] }>('/api/books/customers')
  const bills = useBooksApi<{ bills: Doc[] }>('/api/books/bills')
  const invoices = useBooksApi<{ invoices: Doc[] }>('/api/books/invoices')
  const payments = useBooksApi<{ payments: Payment[] }>('/api/books/payments')
  const taxCodes = useBooksApi<{ tax_codes: TaxCode[] }>('/api/books/tax-codes')
  const accounts = useOptions<{ account_id: number; account_number: string; account_name: string; is_active: boolean }>(
    '/api/books/accounts',
    'accounts',
    (a) => ({ value: String(a.account_id), label: `${a.account_number} ${a.account_name}` }),
  )
  const centres = useOptions<{ cost_center_id: number; code: string; center_name: string }>('/api/books/cost-centers', 'cost_centers', (c) => ({
    value: String(c.cost_center_id),
    label: `${c.code} ${c.center_name}`,
  }))
  const jobs = useOptions<{ job_id: number; job_number: string; description: string | null }>('/api/books/jobs', 'jobs', (j) => ({
    value: String(j.job_id),
    label: `${j.job_number}${j.description ? ` ${j.description}` : ''}`,
  }))
  const initiatives = useOptions<{ initiative_id: number; initiative_name: string }>('/api/books/initiatives', 'initiatives', (i) => ({
    value: String(i.initiative_id),
    label: i.initiative_name,
  }))
  const banks = useOptions<{ bank_account_id: number; account_name: string; currency: string }>('/api/books/bank-accounts', 'bank_accounts', (b) => ({
    value: String(b.bank_account_id),
    label: `${b.account_name} (${b.currency})`,
  }))
  const [acting, setActing] = useState<Acting>(null)

  const vendorOpts: Opt[] = (vendors.data?.vendors ?? []).map((v) => ({ value: String(v.id), label: v.name }))
  const customerOpts: Opt[] = (customers.data?.customers ?? []).map((c) => ({ value: String(c.id), label: c.name }))
  const taxOpts: Opt[] = (taxCodes.data?.tax_codes ?? []).map((t) => ({ value: String(t.tax_code_id), label: `${t.code} ${t.tax_name}` }))
  const partyName = (p: Payment) =>
    p.vendor_id !== null ? (vendors.data?.vendors.find((v) => v.id === p.vendor_id)?.name ?? 'a vendor not listed') : (customers.data?.customers.find((c) => c.id === p.customer_id)?.name ?? 'a customer not listed')
  const openBills = (bills.data?.bills ?? []).filter((b) => !b.is_void && !isZeroText(b.open) && b.kind === 'bill')
  const openInvoices = (invoices.data?.invoices ?? []).filter((i) => !i.is_void && !isZeroText(i.open) && i.kind === 'invoice')
  const docOpt = (d: Doc): Opt => ({ value: String(d.bill_id ?? d.invoice_id), label: `${d.number}, ${d.vendor_name ?? d.customer_name}, open ${booksMoney(d.open, d.currency)}` })

  // A bill's line can name the job it is for, the project (initiative) it is spent on, and its own kg CO2e when
  // the supplier states one; an invoice's line names the job it is revenue for.
  const docLine = (withTax: boolean): FieldDef[] => [
    { name: 'account_id', label: 'Account', kind: 'id', options: accounts.options, required: true, width: 240 },
    { name: 'cost_center_id', label: 'Cost centre', kind: 'id', options: centres.options },
    { name: 'job_id', label: 'Job', kind: 'id', options: jobs.options, width: 160 },
    ...(withTax
      ? []
      : ([
          { name: 'initiative_id', label: 'Project', kind: 'id', options: initiatives.options, width: 200 },
          { name: 'kg_co2e', label: 'kg CO2e', kind: 'number', hint: 'Only when the supplier states it for this line.' },
        ] as FieldDef[])),
    { name: 'description', label: 'Description', width: 220 },
    { name: 'amount', label: 'Amount', kind: 'money', required: true },
    { name: 'quantity', label: 'Quantity', kind: 'number' },
    { name: 'unit', label: 'Unit', width: 90 },
    ...(withTax ? [{ name: 'tax_code_id', label: 'Tax code', kind: 'id' as const, options: taxOpts }] : []),
  ]
  const allocationTargets = useMemo(() => {
    if (acting?.kind !== 'allocate') return []
    const p = acting.payment
    return p.direction === 'out' ? openBills.filter((b) => b.vendor_id === p.vendor_id).map(docOpt) : openInvoices.filter((i) => i.customer_id === p.customer_id).map(docOpt)
  }, [acting, openBills, openInvoices]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <BooksFrame title="Bills and payments" refused={bills.refused} error={bills.error} onRetry={bills.reload} loading={bills.loading && !bills.data}>
      {/* T9: who owes you and what you owe, by age; read again when a bill, an invoice or a payment changes. */}
      <AgeingPanel mark={[bills, invoices, payments].map((x) => JSON.stringify(x.data)?.length ?? 0).join('-')} />
      <BooksSection title="Vendors and customers">
        <BooksTable
          empty="No vendors or customers yet."
          head={['Name', 'Kind', 'Tax id']}
          rows={[
            ...(vendors.data?.vendors ?? []).map((v) => [v.name, 'vendor', v.tax_id ?? 'not given']),
            ...(customers.data?.customers ?? []).map((c) => [c.name, 'customer', c.tax_id ?? 'not given']),
          ]}
        />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
          <ActionForm
            title="Add a vendor"
            url="/api/books/vendors"
            submitLabel="Add the vendor"
            fields={[
              { name: 'name', label: 'Name', required: true },
              { name: 'tax_id', label: 'Tax id' },
            ]}
            onDone={async (a) => {
              await vendors.reload()
              return `${a.vendor?.name ?? 'The vendor'} added.`
            }}
          />
          <ActionForm
            title="Add a customer"
            url="/api/books/customers"
            submitLabel="Add the customer"
            fields={[
              { name: 'name', label: 'Name', required: true },
              { name: 'tax_id', label: 'Tax id' },
            ]}
            onDone={async (a) => {
              await customers.reload()
              return `${a.customer?.name ?? 'The customer'} added.`
            }}
          />
        </div>
      </BooksSection>

      <BooksSection title="Bills">
        <BooksTable
          empty="No bills yet."
          head={['Date', 'Vendor', 'Number', 'Total', 'Open', '']}
          numeric={[3, 4]}
          rows={(bills.data?.bills ?? []).map((b) => [
            booksDate(b.date),
            b.vendor_name ?? 'not known',
            `${b.kind === 'credit_memo' ? 'Credit memo ' : ''}${b.number}${b.is_void ? ' (void)' : ''}`,
            booksMoney(b.total, b.currency),
            booksMoney(b.open, b.currency),
            b.is_void ? (
              ''
            ) : (
              <Button key="v" size="small" onClick={() => setActing({ kind: 'void-bill', doc: b })}>
                Void
              </Button>
            ),
          ])}
        />
        {acting?.kind === 'void-bill' && (
          <ActionForm
            title={`Void bill ${acting.doc.number}`}
            note="Its entry is reversed on the date you give. A bill with a payment or a credit memo on it takes those off first; one brought in at the cut-over is settled, not voided."
            url={`/api/books/bills/${acting.doc.bill_id}/void`}
            submitLabel="Void the bill"
            fields={[
              { name: 'posting_date', label: 'Reverse on', kind: 'date', required: true },
              { name: 'override_reason', label: 'Reason, for a closed month' },
            ]}
            onCancel={() => setActing(null)}
            onDone={async () => {
              setActing(null)
              await bills.reload()
              return `Bill ${acting.doc.number} voided.`
            }}
          />
        )}
        <ActionForm
          title="Enter a bill"
          note="Each line goes to its account and cost centre; the total is owed to the vendor until a payment settles it."
          url="/api/books/bills"
          submitLabel="Post the bill"
          fields={[
            { name: 'vendor_id', label: 'Vendor', kind: 'id', options: vendorOpts, required: true },
            { name: 'kind', label: 'Kind', kind: 'select', options: [{ value: 'bill', label: 'Bill' }, { value: 'credit_memo', label: 'Credit memo' }] },
            { name: 'bill_number', label: 'Number', required: true },
            { name: 'bill_date', label: 'Date', kind: 'date', required: true },
            { name: 'due_date', label: 'Due', kind: 'date' },
            { name: 'currency', label: 'Currency', placeholder: home, width: 90 },
            { name: 'memo', label: 'Memo', width: 260 },
          ]}
          lines={{ name: 'lines', label: 'Lines', fields: docLine(false) }}
          onDone={async () => {
            await bills.reload()
            return 'Bill posted.'
          }}
        />
      </BooksSection>

      <BooksSection title="Customer invoices">
        <BooksTable
          empty="No customer invoices yet."
          head={['Date', 'Customer', 'Number', 'Total', 'Open', '']}
          numeric={[3, 4]}
          rows={(invoices.data?.invoices ?? []).map((i) => [
            booksDate(i.date),
            i.customer_name ?? 'not known',
            `${i.kind === 'credit_note' ? 'Credit note ' : ''}${i.number}${i.is_void ? ' (void)' : ''}`,
            booksMoney(i.total, i.currency),
            booksMoney(i.open, i.currency),
            i.is_void ? (
              ''
            ) : (
              <Button key="v" size="small" onClick={() => setActing({ kind: 'void-invoice', doc: i })}>
                Void
              </Button>
            ),
          ])}
        />
        {acting?.kind === 'void-invoice' && (
          <ActionForm
            title={`Void invoice ${acting.doc.number}`}
            note="Its entry is reversed on the date you give."
            url={`/api/books/invoices/${acting.doc.invoice_id}/void`}
            submitLabel="Void the invoice"
            fields={[
              { name: 'posting_date', label: 'Reverse on', kind: 'date', required: true },
              { name: 'override_reason', label: 'Reason, for a closed month' },
            ]}
            onCancel={() => setActing(null)}
            onDone={async () => {
              setActing(null)
              await invoices.reload()
              return `Invoice ${acting.doc.number} voided.`
            }}
          />
        )}
        <ActionForm
          title="Enter a customer invoice"
          note="A line with a tax code adds its sales tax, owed to the tax authority."
          url="/api/books/invoices"
          submitLabel="Post the invoice"
          fields={[
            { name: 'customer_id', label: 'Customer', kind: 'id', options: customerOpts, required: true },
            { name: 'kind', label: 'Kind', kind: 'select', options: [{ value: 'invoice', label: 'Invoice' }, { value: 'credit_note', label: 'Credit note' }] },
            { name: 'invoice_number', label: 'Number', required: true },
            { name: 'invoice_date', label: 'Date', kind: 'date', required: true },
            { name: 'due_date', label: 'Due', kind: 'date' },
            { name: 'currency', label: 'Currency', placeholder: home, width: 90 },
            { name: 'memo', label: 'Memo', width: 260 },
          ]}
          lines={{ name: 'lines', label: 'Lines', fields: docLine(true) }}
          onDone={async () => {
            await invoices.reload()
            return 'Invoice posted.'
          }}
        />
      </BooksSection>

      <BooksSection title="Payments and receipts">
        <BooksTable
          empty="No payments yet. Money moves at the bank; record each payment here and say what it settles."
          head={['Date', 'Direction', 'Party', 'Amount', 'Not yet allocated', '']}
          numeric={[3, 4]}
          rows={(payments.data?.payments ?? []).map((p) => [
            booksDate(p.payment_date),
            p.direction === 'out' ? 'paid out' : 'received',
            `${partyName(p)}${p.reference ? ` · ${p.reference}` : ''}`,
            booksMoney(p.amount, p.currency),
            isZeroText(p.unallocated) ? 'allocated' : booksMoney(p.unallocated, p.currency),
            isZeroText(p.unallocated) ? (
              ''
            ) : (
              <Button key="a" size="small" onClick={() => setActing({ kind: 'allocate', payment: p })}>
                Allocate
              </Button>
            ),
          ])}
        />
        {acting?.kind === 'allocate' && (
          <ActionForm
            title={`Allocate ${booksMoney(acting.payment.unallocated, acting.payment.currency)} of this payment`}
            url={`/api/books/payments/${acting.payment.payment_id}/allocations`}
            submitLabel="Allocate"
            fields={[
              {
                name: acting.payment.direction === 'out' ? 'bill_id' : 'invoice_id',
                label: acting.payment.direction === 'out' ? 'Bill' : 'Invoice',
                kind: 'id',
                options: allocationTargets,
                required: true,
                width: 320,
              },
              { name: 'amount', label: 'Amount', kind: 'money', required: true },
            ]}
            onCancel={() => setActing(null)}
            onDone={async () => {
              setActing(null)
              await Promise.all([payments.reload(), bills.reload(), invoices.reload()])
              return 'Allocated.'
            }}
          />
        )}
        <ActionForm
          title="Record a payment or a receipt"
          note="Paid out to a vendor or received from a customer, from one bank account. What it settles is allocated now or later; what is left is a prepayment or a deposit."
          url="/api/books/payments"
          submitLabel="Record it"
          fields={[
            { name: 'direction', label: 'Direction', kind: 'select', options: [{ value: 'out', label: 'Paid out' }, { value: 'in', label: 'Received' }], required: true, initial: 'out' },
            { name: 'vendor_id', label: 'Vendor (paid out)', kind: 'id', options: vendorOpts },
            { name: 'customer_id', label: 'Customer (received)', kind: 'id', options: customerOpts },
            { name: 'bank_account_id', label: 'Bank account', kind: 'id', options: banks.options, required: true },
            { name: 'payment_date', label: 'Date', kind: 'date', required: true },
            { name: 'amount', label: 'Amount', kind: 'money', required: true },
            { name: 'reference', label: 'Reference or check number' },
          ]}
          lines={{
            name: 'allocations',
            label: 'What it settles',
            min: 1,
            fields: [
              { name: 'bill_id', label: 'Bill', kind: 'id', options: openBills.map(docOpt), width: 300 },
              { name: 'invoice_id', label: 'Invoice', kind: 'id', options: openInvoices.map(docOpt), width: 300 },
              { name: 'amount', label: 'Amount', kind: 'money' },
            ],
          }}
          onDone={async () => {
            await Promise.all([payments.reload(), bills.reload(), invoices.reload()])
            return 'Recorded.'
          }}
        />
      </BooksSection>

      <BooksSection title="Tax codes">
        <BooksTable
          empty="No tax codes yet. A tax code holds a published rate with its source."
          head={['Code', 'Name', 'Jurisdiction', 'Rate', 'Valid', 'Source']}
          rows={(taxCodes.data?.tax_codes ?? []).map((t) => [
            t.code,
            t.tax_name,
            t.jurisdiction ?? 'not given',
            t.rate,
            `${booksDate(t.valid_from)}${t.valid_to ? ` to ${booksDate(t.valid_to)}` : ' on'}`,
            t.source,
          ])}
        />
        <ActionForm
          title="Add a tax code"
          note="The rate as a fraction (0.06 for 6%), where it is published, and the liability account it accrues to."
          url="/api/books/tax-codes"
          submitLabel="Add the tax code"
          fields={[
            { name: 'code', label: 'Code', required: true, width: 110 },
            { name: 'tax_name', label: 'Name', required: true },
            { name: 'jurisdiction', label: 'Jurisdiction' },
            { name: 'rate', label: 'Rate (fraction)', required: true, width: 120, placeholder: '0.06' },
            { name: 'source', label: 'Source', required: true, width: 280 },
            { name: 'valid_from', label: 'Valid from', kind: 'date', required: true },
            { name: 'valid_to', label: 'Valid to', kind: 'date' },
            { name: 'account_id', label: 'Liability account', kind: 'id', options: accounts.options, required: true, width: 260 },
          ]}
          onDone={async () => {
            await taxCodes.reload()
            return 'Tax code added.'
          }}
        />
      </BooksSection>
    </BooksFrame>
  )
}
