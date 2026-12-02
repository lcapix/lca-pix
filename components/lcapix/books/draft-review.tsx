'use client'

// Reviewing a held draft beside its original (V2 Phase 11.7; interim, redesigned
// under D7). The file as it arrived on one side; on the other, what was read
// from it: the vendor, number and dates, and each line with its account, cost
// centre and job. A line the vendor's last bill filled in says so. Changes are
// kept only by Save (Enter does not save), and leaving with unsaved changes
// warns. Approve posts the bill through the books' own code; Reject keeps a
// reason and posts nothing. A failed check (a total that does not tie, a
// currency the books do not hold) keeps Approve shut until it is cleared.

import { useEffect, useMemo, useState } from 'react'
import { Button, Callout, SavedLine, SectionLabel } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { booksMoney } from '@/lib/books/format'
import { money, sum, toDb } from '@/lib/exact-money'
import { FieldInput, useOptions, type FieldDef } from './action-form'
import { downloadFromBooks, useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Line = {
  line_id: number
  description: string | null
  amount: string | null
  quantity: number | null
  unit: string | null
  charge_type: string | null
  account_id: number | null
  cost_center_id: number | null
  job_id: number | null
  source_text: string | null
  suggested_from: number | null
}
type Draft = {
  draft_id: number
  document_id: number
  becomes: 'bill' | 'credit_memo' | 'utility_bill' | string
  status: 'held' | 'approved' | 'rejected'
  reader: string
  vendor_id: number | null
  bill_number: string | null
  bill_date: string | null
  due_date: string | null
  currency: string | null
  memo: string | null
  meter_id: number | null
  service_start: string | null
  service_end: string | null
  stated_total: string | null
  lines_total: string
  checks: string[]
  posted_id: number | null
  reject_reason: string | null
  header_from: Record<string, { page: number | null; text: string | null }>
  document: { file_name: string | null; media_type: string; recognised: string }
  lines: Line[]
}

type Head = Record<'vendor_id' | 'bill_number' | 'bill_date' | 'due_date' | 'currency' | 'memo' | 'meter_id' | 'service_start' | 'service_end', string>
type Row = Record<'line_id' | 'description' | 'amount' | 'quantity' | 'unit' | 'charge_type' | 'account_id' | 'cost_center_id' | 'job_id', string> & {
  source_text: string | null
  suggested_from: number | null
}

const CHARGE_TYPES = ['energy', 'demand', 'fixed', 'fee', 'tax', 'credit', 'other']
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const headOf = (d: Draft): Head => ({
  vendor_id: str(d.vendor_id),
  bill_number: str(d.bill_number),
  bill_date: str(d.bill_date),
  due_date: str(d.due_date),
  currency: str(d.currency),
  memo: str(d.memo),
  meter_id: str(d.meter_id),
  service_start: str(d.service_start),
  service_end: str(d.service_end),
})
const rowOf = (l: Line): Row => ({
  line_id: str(l.line_id),
  description: str(l.description),
  amount: str(l.amount),
  quantity: str(l.quantity),
  unit: str(l.unit),
  charge_type: str(l.charge_type),
  account_id: str(l.account_id),
  cost_center_id: str(l.cost_center_id),
  job_id: str(l.job_id),
  source_text: l.source_text,
  suggested_from: l.suggested_from,
})
const blankRow = (): Row => ({ line_id: '', description: '', amount: '', quantity: '', unit: '', charge_type: '', account_id: '', cost_center_id: '', job_id: '', source_text: null, suggested_from: null })
const idOrNull = (v: string) => (v.trim() === '' ? null : Number(v))
const isAmount = (v: string) => /^-?\d+(\.\d+)?$/.test(v.trim())

/** The body PATCH takes, or the first thing wrong with what is filled in. */
function editBody(head: Head, rows: Row[], utility: boolean): { body: Record<string, unknown> } | { error: string } {
  const lines: Record<string, unknown>[] = []
  for (const [i, r] of rows.entries()) {
    if (!isAmount(r.amount)) return { error: `Line ${i + 1}: an amount such as 120.40.` }
    if (r.quantity.trim() !== '' && !Number.isFinite(Number(r.quantity))) return { error: `Line ${i + 1}: the quantity is a number.` }
    lines.push({
      ...(r.line_id ? { line_id: Number(r.line_id) } : {}),
      description: r.description.trim() || null,
      amount: r.amount.trim(),
      quantity: r.quantity.trim() === '' ? null : Number(r.quantity),
      unit: r.quantity.trim() === '' ? null : r.unit.trim() || null,
      ...(utility ? { charge_type: r.charge_type || null } : {}),
      account_id: idOrNull(r.account_id),
      cost_center_id: idOrNull(r.cost_center_id),
      job_id: idOrNull(r.job_id),
    })
  }
  if (!lines.length) return { error: 'A draft keeps at least one line.' }
  if (!head.bill_number.trim()) return { error: 'Number: needed.' }
  if (!head.bill_date) return { error: 'Date: needed.' }
  return {
    body: {
      vendor_id: idOrNull(head.vendor_id),
      bill_number: head.bill_number.trim(),
      bill_date: head.bill_date,
      due_date: head.due_date || null,
      ...(head.currency ? { currency: head.currency.trim().toUpperCase() } : {}),
      memo: head.memo.trim() || null,
      ...(utility ? { meter_id: idOrNull(head.meter_id), service_start: head.service_start || null, service_end: head.service_end || null } : {}),
      lines,
    },
  }
}

/** The file as it arrived: XML and text shown as they are, a PDF downloaded. */
function Original({ documentId, mediaType, name }: { documentId: number; mediaType: string; name: string }) {
  const [text, setText] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const isText = /xml|text|csv|ofx|json/.test(mediaType)
  useEffect(() => {
    if (!isText) return
    let live = true
    void apiRequest(`/api/books/documents/${documentId}/file`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`The original did not load (${r.status}).`)
        const t = await r.text()
        if (live) setText(t)
      })
      .catch((e) => live && setProblem(String(e?.message ?? 'The original did not load.')))
    return () => {
      live = false
    }
  }, [documentId, isText])
  return (
    <section aria-label="The original" className="ds-card ds-card-pad" style={{ minWidth: 0 }}>
      <SectionLabel as="h3">The original</SectionLabel>
      <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--ds-text-2)' }}>
        {name} · {mediaType}
      </p>
      {isText ? (
        problem ? (
          <p role="alert">{problem}</p>
        ) : (
          <pre
            tabIndex={0}
            aria-label={`The text of ${name}`}
            style={{ margin: 0, maxHeight: 560, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 12, background: 'var(--ds-grey-bg)', padding: 8 }}
          >
            {text ?? 'Loading…'}
          </pre>
        )
      ) : (
        <Button onClick={() => void downloadFromBooks(`/api/books/documents/${documentId}/file`, name).catch((e) => setProblem(String(e?.message)))}>Download the original</Button>
      )}
    </section>
  )
}

export function DraftReview({ draftId, onClose, onDecided }: { draftId: number; onClose: () => void; onDecided: (said: string) => void }) {
  const draft = useBooksApi<{ draft: Draft }>(`/api/books/drafts/${draftId}`)
  const vendors = useOptions<{ id: number; name: string }>('/api/books/vendors', 'vendors', (v) => ({ value: String(v.id), label: v.name }))
  const accounts = useOptions<{ account_id: number; account_number: string; account_name: string }>('/api/books/accounts', 'accounts', (a) => ({
    value: String(a.account_id),
    label: `${a.account_number} ${a.account_name}`,
  }))
  const centres = useOptions<{ cost_center_id: number; code: string; center_name: string }>('/api/books/cost-centers', 'cost_centers', (c) => ({
    value: String(c.cost_center_id),
    label: `${c.code} ${c.center_name}`,
  }))
  const jobs = useOptions<{ job_id: number; job_number: string; description: string | null }>('/api/books/jobs', 'jobs', (j) => ({
    value: String(j.job_id),
    label: `${j.job_number}${j.description ? ` ${j.description}` : ''}`,
  }))
  const meters = useOptions<{ meter_id: number; service_kind: string; meter_number: string | null; unit: string }>('/api/books/meters', 'meters', (m) => ({
    value: String(m.meter_id),
    label: `${m.service_kind}${m.meter_number ? ` ${m.meter_number}` : ''} (${m.unit})`,
  }))
  const action = useBooksAction()
  const [head, setHead] = useState<Head | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [dirty, setDirty] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  // A vendor the reading did not name (a scanned invoice), typed here: a company that keeps its books elsewhere has no
  // Bills and payments place to add one first.
  const [newVendor, setNewVendor] = useState('')

  const d = draft.data?.draft
  useEffect(() => {
    if (!d) return
    setHead(headOf(d))
    setRows(d.lines.map(rowOf))
    setDirty(false)
  }, [d])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const utility = d?.becomes === 'utility_bill'
  const total = useMemo(() => (rows.every((r) => isAmount(r.amount)) ? toDb(sum(rows.map((r) => r.amount.trim())) ?? money(0)!, 2) : null), [rows])

  if (draft.error) return <Callout>{draft.error}</Callout>
  if (!d || !head) return <p>Loading the draft…</p>

  const held = d.status === 'held'
  const offered = d.vendor_id == null && !head.vendor_id && d.header_from.supplier?.text ? d.header_from.supplier.text : null
  const taxId = d.header_from.supplier_tax_id?.text ?? null
  const setH = (k: keyof Head) => (v: string) => {
    setHead((cur) => (cur ? { ...cur, [k]: v } : cur))
    setDirty(true)
    setSaved(null)
  }
  const setR = (i: number, k: keyof Row) => (v: string) => {
    setRows((cur) => cur.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
    setDirty(true)
    setSaved(null)
  }
  const kind = d.becomes === 'credit_memo' ? 'credit memo' : d.becomes === 'utility_bill' ? 'utility bill' : 'bill'

  const save = async () => {
    setProblem(null)
    const built = editBody(head, rows, utility)
    if ('error' in built) return setProblem(built.error)
    const r = await action.run(`/api/books/drafts/${draftId}`, 'PATCH', built.body)
    if (!r.ok) return
    setHead(headOf(r.body.draft))
    setRows(r.body.draft.lines.map(rowOf))
    setDirty(false)
    setSaved(r.body.draft.checks.length ? 'Saved. A check still holds it back.' : 'Saved.')
    await draft.reload()
  }
  const approve = async () => {
    setProblem(null)
    const r = await action.run(`/api/books/drafts/${draftId}/approve`, 'POST')
    if (!r.ok) return
    // ACT-1: in a company that keeps its books elsewhere the bill is confirmed as activity, with no journal entry.
    onDecided((r.body?.ledger === false ? `Confirmed: ${kind} ${d.bill_number ?? ''} is in the numbers (no journal entry: the books are kept elsewhere).` : `Approved: ${kind} ${d.bill_number ?? ''} posted.`).replace('  ', ' '))
  }
  const reject = async () => {
    setProblem(null)
    if (!reason.trim()) return setProblem('A rejection needs a reason.')
    const r = await action.run(`/api/books/drafts/${draftId}/reject`, 'POST', { reason: reason.trim() })
    if (!r.ok) return
    onDecided(`Rejected: ${d.document.file_name ?? `document ${d.document_id}`}. Nothing was posted.`)
  }
  const addVendor = async (name: string | null = offered) => {
    if (!name?.trim()) return
    const r = await action.run('/api/books/vendors', 'POST', { name: name.trim(), ...(name === offered && taxId ? { tax_id: taxId } : {}) })
    if (!r.ok) return
    await vendors.reload()
    setH('vendor_id')(String(r.body.vendor.id))
    setNewVendor('')
  }
  const close = () => {
    if (dirty && !window.confirm('The changes to this draft are not saved. Close it anyway?')) return
    onClose()
  }

  const headFields: Array<[keyof Head, FieldDef]> = [
    ['vendor_id', { name: 'vendor_id', label: 'Vendor', kind: 'id', options: vendors.options, required: true }],
    ['bill_number', { name: 'bill_number', label: 'Number', required: true, width: 160 }],
    ['bill_date', { name: 'bill_date', label: 'Date', kind: 'date', required: true }],
    ['due_date', { name: 'due_date', label: 'Due', kind: 'date' }],
    ...(utility
      ? ([
          ['meter_id', { name: 'meter_id', label: 'Meter', kind: 'id', options: meters.options, required: true }],
          ['service_start', { name: 'service_start', label: 'Service from', kind: 'date' }],
          ['service_end', { name: 'service_end', label: 'Service to', kind: 'date' }],
        ] as Array<[keyof Head, FieldDef]>)
      : ([['currency', { name: 'currency', label: 'Currency', width: 90 }]] as Array<[keyof Head, FieldDef]>)),
    ['memo', { name: 'memo', label: 'Memo', width: 260 }],
  ]
  const lineFields: Array<[keyof Row, FieldDef]> = [
    ['description', { name: 'description', label: 'Description', width: 200 }],
    ['amount', { name: 'amount', label: 'Amount', kind: 'money', required: true, width: 110 }],
    ...(utility
      ? ([['charge_type', { name: 'charge_type', label: 'Charge type', kind: 'select', options: CHARGE_TYPES.map((c) => ({ value: c, label: c })), required: true, width: 130 }]] as Array<[keyof Row, FieldDef]>)
      : []),
    ['account_id', { name: 'account_id', label: 'Account', kind: 'id', options: accounts.options, required: !utility, width: 220 }],
    ['cost_center_id', { name: 'cost_center_id', label: 'Cost centre', kind: 'id', options: centres.options, width: 180 }],
    ...(utility ? [] : ([['job_id', { name: 'job_id', label: 'Job', kind: 'id', options: jobs.options, width: 160 }]] as Array<[keyof Row, FieldDef]>)),
    ['quantity', { name: 'quantity', label: 'Quantity', kind: 'number', width: 100 }],
    ['unit', { name: 'unit', label: 'Unit', width: 80 }],
  ]
  const ties = d.stated_total === null || (total !== null && money(total)!.equals(money(d.stated_total)!))
  // What the books need before posting (lib/books/drafts.ts approveDraft), said before the button is pressed.
  const missing = head ? (['vendor_id', 'bill_number', 'bill_date'] as const).filter((k) => !head[k]).map((k) => ({ vendor_id: 'the vendor', bill_number: 'the number', bill_date: 'the date' })[k]) : []
  const canApprove = held && !dirty && d.checks.length === 0 && missing.length === 0

  return (
    <section aria-label={`Review ${d.document.file_name ?? `document ${d.document_id}`}`} style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>
          {d.document.file_name ?? `Document ${d.document_id}`}: a {kind}, read by {d.reader}
        </h2>
        <Button onClick={close}>Close</Button>
      </div>
      {d.status !== 'held' && (
        <Callout tone="info">
          {d.status === 'approved' ? `Approved and posted (${kind} ${d.bill_number}).` : `Rejected: ${d.reject_reason ?? 'no reason kept'}. Nothing was posted.`}
        </Callout>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.4fr)', gap: 12, marginTop: 8 }}>
        <Original documentId={d.document_id} mediaType={d.document.media_type} name={d.document.file_name ?? `document-${d.document_id}`} />
        <div className="ds-card ds-card-pad" style={{ minWidth: 0 }}>
          <SectionLabel as="h3">What was read</SectionLabel>
          {offered && held && (
            <p style={{ margin: '0 0 8px' }}>
              The file names <strong>{offered}</strong>
              {taxId ? ` (tax id ${taxId})` : ''}, who is not a vendor in these books yet.{' '}
              <Button size="small" onClick={() => void addVendor()} busy={action.busy}>
                Add them as a vendor
              </Button>
            </p>
          )}
          {!offered && held && !head.vendor_id && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8, margin: '0 0 8px' }}>
              <FieldInput f={{ name: 'new_vendor', label: 'Or a new vendor, named', width: 260 }} value={newVendor} onChange={setNewVendor} />
              <Button size="small" onClick={() => void addVendor(newVendor)} busy={action.busy} disabled={!newVendor.trim()}>
                Add the vendor
              </Button>
            </div>
          )}
          <fieldset disabled={!held} style={{ border: 0, padding: 0, margin: 0 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
              {headFields.map(([k, f]) => (
                <FieldInput key={k} f={f} value={head[k]} onChange={setH(k)} />
              ))}
            </div>
            <SectionLabel as="h3">Lines</SectionLabel>
            {rows.map((r, i) => (
              <div key={r.line_id || `new-${i}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10, padding: '8px 0', borderTop: '1px solid var(--ds-line-soft)' }}>
                {lineFields.map(([k, f]) => (
                  <FieldInput key={k} f={{ ...f, label: f.label }} prefix={`Line ${i + 1}, `} value={String(r[k] ?? '')} onChange={setR(i, k)} />
                ))}
                {rows.length > 1 && (
                  <Button size="small" onClick={() => { setRows((cur) => cur.filter((_, j) => j !== i)); setDirty(true) }} aria-label={`Remove line ${i + 1}`}>
                    Remove
                  </Button>
                )}
                <span style={{ flexBasis: '100%', fontSize: 12, color: 'var(--ds-text-3)' }}>
                  {r.source_text ? `Read from the file: ${r.source_text}` : 'Added by hand'}
                  {r.suggested_from ? ' · account and cost centre from this vendor’s last bill' : ''}
                </span>
              </div>
            ))}
            <Button size="small" onClick={() => { setRows((cur) => [...cur, blankRow()]); setDirty(true) }}>
              Add a line
            </Button>
          </fieldset>
          <p style={{ margin: '12px 0 0' }} aria-live="polite">
            Lines come to <strong>{total === null ? 'not yet a sum' : booksMoney(total, head.currency || d.currency || 'USD')}</strong>
            {d.stated_total !== null && (
              <>
                {' '}
                · the document says <strong>{booksMoney(d.stated_total, d.currency || 'USD')}</strong>
                {!ties && <span style={{ color: 'var(--ds-error)' }}> · they differ</span>}
              </>
            )}
          </p>
          {d.checks.length > 0 && (
            <div role="alert" style={{ marginTop: 8 }}>
              <strong>Held back until cleared:</strong>
              <ul style={{ margin: '4px 0 0 18px' }}>
                {d.checks.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          {(problem || action.error) && (
            <p role="alert" style={{ color: 'var(--ds-error)', margin: '12px 0 0' }}>
              {problem ?? action.error}
            </p>
          )}
          {saved && <SavedLine>{saved}</SavedLine>}
          {held && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              <Button onClick={() => void save()} busy={action.busy} disabled={!dirty}>
                Save
              </Button>
              <Button variant="primary" onClick={() => void approve()} busy={action.busy} disabled={!canApprove} aria-describedby={`approve-why-${draftId}`}>
                Approve and post
              </Button>
              <Button onClick={() => setRejecting((v) => !v)}>Reject…</Button>
              <span id={`approve-why-${draftId}`} style={{ fontSize: 12, color: 'var(--ds-text-3)', alignSelf: 'center' }}>
                {dirty ? 'Save the changes first.' : d.checks.length ? 'A check holds it back.' : missing.length ? `Needs ${missing.join(', ')}${missing.includes('the vendor') ? ' (no vendor yet? name one above)' : ''}.` : 'Posts it to the books.'}
              </span>
            </div>
          )}
          {held && rejecting && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8, marginTop: 8 }}>
              <FieldInput f={{ name: 'reason', label: 'Why it is rejected', required: true, width: 320 }} value={reason} onChange={setReason} />
              <Button onClick={() => void reject()} busy={action.busy}>
                Reject the draft
              </Button>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
