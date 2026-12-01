'use client'

// Records (stage E's drop zone): drop files, see what each was read as, answer what each asks. A document of a new
// layout shows its reading to confirm (or correct value by value); nothing from it is used until then.

import { useEffect, useState } from 'react'
import { apiRequest } from '@/lib/api-client'
import { Button } from '@/components/lcapix/ds'
import { Field, Num, Pad, Problem, Question, Table, ws, useWs } from '@/components/lcapix/workspace/ws'

/** What each kind of record is, in words (UI-3). */
const KIND: Record<string, string> = {
  bom: 'bill of materials', distributor_order: 'distributor order', routing: 'operations (routing)', work_centers: 'work centres', item_master: 'item list',
  production_orders: 'production orders', work_center_time: 'work-centre time log', energy_assessment: 'DOE ITAC energy assessment', utility_bill: 'utility bill',
  invoice: 'supplier invoice', credit_note: 'credit note', bank_statement: 'bank statement', waste_manifest: 'waste manifest', epd: 'EPD',
  supplier_pcf: 'supplier footprint (PACT)', sds: 'safety data sheet', spec_sheet: 'spec sheet', workbook: 'workbook', unknown: 'not known yet',
}
const kindWords = (k: string | null | undefined) => (k ? KIND[k] ?? k.replace(/_/g, ' ') : 'not known yet')

export default function RecordsPage() {
  const { data, reload, error, setError } = useWs<any>('/files')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  // A source's link (LANG-1) opens the file it names, and says which record in it: /w/records?file=...&record=...
  const [record, setRecord] = useState<string | null>(null)
  const linked = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('file')
  useEffect(() => {
    if (!linked || !data?.files) return
    const f = [...data.files].reverse().find((x: any) => x.name === linked)
    if (f) { setOpen(f.id); setRecord(new URLSearchParams(window.location.search).get('record')) }
  }, [linked, data?.files])
  const drop = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    try {
      for (const f of Array.from(files)) { const r = await ws.upload(f); setOpen(r.file.id) }
      setError(null)
    } catch (e: any) { setError(e.message) } finally { setBusy(false); reload() }
  }
  // SAP by its OData APIs (plan 08 P3): read-only, with the company's communication user from its secrets; each entity
  // arrives as a file, read as a dropped extract would be.
  // Orders grow without end: they come from a date (12 months back unless the person picks another); master data whole.
  const [pulled, setPulled] = useState<string | null>(null)
  const [ordersFrom, setOrdersFrom] = useState(() => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.toISOString().slice(0, 10) })
  const pullSap = async () => {
    setBusy(true); setPulled(null)
    try {
      const r = await apiRequest('/api/w/connect/sap', { method: 'POST', body: JSON.stringify(ordersFrom ? { from: ordersFrom } : {}) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? `SAP did not answer (${r.status})`)
      // Fields SAP sent with no value at all (not JSON) were read as no value: said, never hidden.
      const empties = j.pulled.flatMap((p: any) => Object.entries(p.empties ?? {}).map(([k, n]) => `${p.entity}.${k} ${n}`))
      setPulled(`${j.said}${empties.length ? `; SAP sent fields with no value, read as no value: ${empties.join(', ')}` : ''}`)
      setError(null)
    } catch (e: any) { setError(e.message) } finally { setBusy(false); reload() }
  }
  const files: any[] = data?.files ?? []
  const waiting = files.filter((f) => f.state === 'needs you').length
  return (
    <>
      <Question q="What records do we have, and what do they need from you?" actions={<span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <label style={{ fontSize: 13 }}>SAP orders planned from <input className="ds-input" type="date" value={ordersFrom} onChange={(e) => setOrdersFrom(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} /></label>
        <Button busy={busy} onClick={pullSap}>Pull from SAP</Button>
      </span>}>
        <span style={{ fontSize: 18, fontWeight: 600 }}>{files.length} file{files.length === 1 ? '' : 's'}; {waiting ? `${waiting} need${waiting === 1 ? 's' : ''} you` : 'nothing waiting on you'}</span>
      </Question>
      <Pad>
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); drop(e.dataTransfer.files) }}
          style={{ display: 'block', border: '1.5px dashed var(--ds-border)', borderRadius: 10, padding: 28, textAlign: 'center', cursor: 'pointer', marginBottom: 16 }}
        >
          <input type="file" multiple hidden onChange={(e) => drop(e.target.files)} data-testid="drop-input" />
          {busy ? 'Reading...' : 'Drop files here, or click to choose: parts lists, spec records, EPDs, supplier footprints (PACT), bills, Odoo exports, SAP extracts, the DOE ITAC workbook'}
        </label>
        <Problem error={error} onClose={() => setError(null)} />
        {pulled ? <p role="status" style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>{pulled}</p> : null}
        <Table
          head={['File', 'Read as', 'State', 'Read', 'Used by', '']}
          rows={files.map((f) => [
            f.name, kindWords(f.kind), <span key="s" className={`ds-status ${f.state === 'needs you' ? 'ds-status--needs' : 'ds-status--counted'}`}>{f.state}{f.status === 'held' ? ' (confirm the reading)' : ''}</span>,
            f.lines ? `${Number(f.lines).toLocaleString('en-US')} line${f.lines === 1 ? '' : 's'}` : f.kind === 'workbook' ? 'read as its tabs, below' : 'nothing read', f.usedBy.join(', ') || 'nothing yet',
            <Button key="o" size="small" onClick={() => setOpen(open === f.id ? null : f.id)}>{open === f.id ? 'Close' : f.state === 'needs you' ? 'Answer' : 'Open'}</Button>,
          ])}
          empty="No files yet. Drop the first one above."
        />
        {open && record && <p role="note" style={{ fontSize: 13, margin: '16px 0 0' }}>The record the source names: <span className="ds-mono">{record}</span></p>}
        {open && <FilePanel id={open} onDone={reload} key={open} />}
        <Coverage key={`c${files.length}${waiting}`} />
        <Ties key={`t${files.length}${waiting}`} />
      </Pad>
    </>
  )
}

function FilePanel({ id, onDone }: { id: string; onDone: () => void }) {
  const { data, setData, error, setError } = useWs<any>(`/files/${id}`)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  if (!data) return <Problem error={error} />
  const r = data.result
  const send = async (a: Record<string, string>) => {
    setSaving(true)
    try { const out = await ws.post(`/files/${id}/answers`, { answers: a }); setData({ ...data, ...out }); setAnswers({}); setError(null); onDone() } catch (e: any) { setError(e.message) } finally { setSaving(false) }
  }
  return (
    <div className="ds-card ds-card-pad" style={{ marginTop: 16 }} data-testid="file-panel">
      <h2 style={{ fontSize: 16, margin: '0 0 4px' }}>{data.file.name}</h2>
      <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '0 0 12px' }}>Read as {kindWords(r.kind.value)} ({r.kind.reason}). {r.message}</p>
      <Problem error={error} onClose={() => setError(null)} />
      {r.asked.map((q: any) => (
        <div key={q.code} style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }}>
          <p style={{ margin: '0 0 6px', fontWeight: 600 }}>{q.text}</p>
          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--ds-text-2)' }}>{q.reason}</p>
          {q.code !== 'confirm_reading' && q.proposed && <p style={{ margin: '0 0 8px', fontSize: 12 }}>Proposed: <span className="ds-mono">{q.proposed}</span></p>}
          {q.code !== 'confirm_reading' && q.covers?.length > 0 && <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--ds-text-2)' }}>About: {q.covers.slice(0, 8).join('; ')}{q.covers.length > 8 ? `; and ${q.covers.length - 8} more` : ''}</p>}
          {q.code === 'confirm_reading' ? (
            <>
              <ReadingTable r={r} />
              {(r.read.flags ?? []).length > 0 && <p style={{ fontSize: 12, margin: '6px 0' }}>Flags: {r.read.flags.map((f: any) => f.text).join('; ')}</p>}
              {(r.read.notes ?? []).length > 0 && <p style={{ fontSize: 12, margin: '6px 0' }}>Notes: {r.read.notes.join('; ')}</p>}
              <ConfirmReading q={q} busy={saving} onAnswer={(v) => send({ confirm_reading: v })} />
            </>
          ) : (
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              {q.code === 'moved_page' ? (
                <textarea className="ds-input" style={{ width: 520, height: 120, fontFamily: 'var(--ds-mono)' }} placeholder={q.proposed} value={answers[q.code] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.code]: e.target.value })} />
              ) : (
                <Field value={answers[q.code] ?? ''} onChange={(v) => setAnswers({ ...answers, [q.code]: v })} width={360} placeholder={q.proposed} />
              )}
              <Button size="small" onClick={() => setAnswers({ ...answers, [q.code]: q.proposed })}>Use the proposal</Button>
            </div>
          )}
        </div>
      ))}
      {r.asked.some((q: any) => q.code !== 'confirm_reading') && (
        <Button variant="primary" busy={saving} disabled={!Object.keys(answers).length} onClick={() => send(answers)}>Save answers</Button>
      )}
      {!r.asked.length && r.read.values?.bill_log && <PostBills id={id} r={r} posted={data.file.books} onDone={(out) => { setData({ ...data, ...out }); onDone() }} />}
      {!r.asked.length && <ReadingTable r={r} />}
    </div>
  )
}

/** A log of bills (one a row): posted as one V2 utility bill a row once the person names the meter (and the utility, when the log does not). */
function PostBills({ id, r, posted, onDone }: { id: string; r: any; posted: any; onDone: (out: any) => void }) {
  const unit = r.read.values.unit && r.read.values.unit !== 'per row' ? String(r.read.values.unit) : ''
  const named = (r.read.lines ?? []).every((l: any) => l.fields.vendor)
  const [form, setForm] = useState({ service_kind: unit === 'kWh' ? 'electricity' : '', unit, vendor: '' })
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Once posted, what the post said stays (the rows V2 refused, if any); a later visit shows the log as posted.
  if (posted) return <p style={{ fontSize: 13, margin: '0 0 12px' }} role="status">{said ?? `Posted to the books: the bills from this log (${r.read.values.bills} rows).`}</p>
  const post = async () => {
    setBusy(true)
    try {
      const out = await ws.post(`/files/${id}/post`, { meter: { service_kind: form.service_kind, unit: form.unit }, ...(named ? {} : { vendor: form.vendor }) })
      setSaid(`Posted ${out.posted.posted} bills.${out.posted.refused?.length ? ` Not posted: ${out.posted.refused.join('; ')}` : ''}`)
      setError(null)
      onDone(out)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  const SERVICES = ['electricity', 'naturalGas', 'propane', 'fuelOil2', 'lpg', 'water', 'sewerage', 'refuse', 'steam', 'heat', 'air', 'other']
  return (
    <div style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0', display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
      <p style={{ width: '100%', margin: '0 0 4px', fontWeight: 600 }}>A log of {r.read.values.bills} bills: post them to the books, one bill a row.</p>
      <Problem error={error} onClose={() => setError(null)} />
      <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>
        Meter service
        <select className="ds-input" value={form.service_kind} onChange={(e) => setForm({ ...form, service_kind: e.target.value })}>
          <option value="">Choose</option>
          {SERVICES.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>
      <Field label="Unit the bills read in" value={form.unit} onChange={(v) => setForm({ ...form, unit: v })} width={140} />
      {!named && <Field label="Utility (the log names none)" value={form.vendor} onChange={(v) => setForm({ ...form, vendor: v })} width={260} />}
      <Button variant="primary" busy={busy} disabled={!form.service_kind || !form.unit || (!named && !form.vendor.trim())} onClick={post}>Post {r.read.values.bills} bills</Button>
      {said && <p role="status" style={{ width: '100%', fontSize: 13, margin: '4px 0 0' }}>{said}</p>}
    </div>
  )
}

function ConfirmReading({ q, busy, onAnswer }: { q: any; busy: boolean; onAnswer: (v: string) => void }) {
  const [fix, setFix] = useState('')
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 8 }}>
        <Button variant="primary" busy={busy} onClick={() => onAnswer('confirm')}>Confirm as read</Button>
        <Field label='Or correct: {"field": "value", ...}' value={fix} onChange={setFix} width={360} />
        <Button busy={busy} disabled={!fix.trim()} onClick={() => onAnswer(fix)}>Save corrections</Button>
      </div>
    </div>
  )
}

function ReadingTable({ r }: { r: any }) {
  const vals = Object.entries(r.read.values ?? {})
  return (
    <>
      {vals.length > 0 && <Table head={['Value', 'Read', 'Where']} rows={vals.map(([k, v]) => [k, String(v), r.read.refs?.[k] ?? ''])} />}
      {r.read.lines.length > 0 && (
        <Table head={['Line', ...Object.keys(r.read.lines[0].fields).slice(0, 6)]} rows={r.read.lines.slice(0, 50).map((l: any) => [l.ref, ...Object.keys(r.read.lines[0].fields).slice(0, 6).map((k) => String(l.fields[k] ?? ''))])} />
      )}
      {r.read.lines.length > 50 && <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{r.read.lines.length - 50} more lines.</p>}
    </>
  )
}

/** S6: which records cover each centre and month, and each gap with what it blocks and what fills it. */
function Coverage() {
  const { data } = useWs<any>('/coverage')
  if (!data) return null
  return (
    <section style={{ marginTop: 28 }} data-testid="coverage">
      <h2 className="ds-section-label">{data.question}</h2>
      {data.months.length ? (
        <Table head={['Centre', ...data.months]} rows={data.rows.map((r: any) => [r.centre, ...data.months.map((m: string) => r.cells[m].length ? <span key={m} style={{ fontSize: 12 }}>{r.cells[m].join('; ')}</span> : <span key={m} style={{ color: 'var(--ds-rust, #a0522d)', fontSize: 12 }}>nothing</span>)])} />
      ) : <p style={{ fontSize: 13 }}>No dated records yet.</p>}
      <Table head={['Missing', 'Where', 'Blocks', 'What fills it']} rows={data.gaps.map((g: any) => [g.what, `${g.centre}${g.month ? `, ${g.month}` : ''}`, g.blocks, g.fix])} empty="Nothing missing for the records dropped." />
    </section>
  )
}

/** R2: the model against what was paid and metered, by item, by centre and for the plant, with what is not explained. */
function Ties() {
  const { data } = useWs<any>('/ties')
  if (!data) return null
  return (
    <section style={{ marginTop: 28 }} data-testid="ties">
      <h2 className="ds-section-label">{data.question}</h2>
      <h3 style={{ fontSize: 14, margin: '12px 0 6px' }}>Whole plant</h3>
      <Table head={['', 'Records $', 'Model $', 'Not explained $', 'How']} rows={data.plant.map((p: any) => [p.what, <Num key="r" v={p.records} dp={2} />, <Num key="m" v={p.model} dp={2} />, <Num key="n" v={p.notExplained} dp={2} />, p.basis])} empty="No plant-wide records to tie yet." />
      <h3 style={{ fontSize: 14, margin: '12px 0 6px' }}>By centre</h3>
      <Table head={['Centre', '$/h', 'Model min', 'Logged min', 'Lost min', 'Model $', 'Logged $', 'Not explained']} rows={data.centres.map((c: any) => [c.centre, c.ratePerHour ?? 'no rate', c.modelMinutes, c.loggedMinutes ?? 'no log', c.lostMinutes, <Num key="m" v={c.model} dp={2} />, <Num key="l" v={c.logged} dp={2} />, c.notExplained == null ? 'no log' : <span key="n"><Num v={c.notExplained} unit="$" dp={2} /> ({c.notExplainedMinutes} min)</span>])} empty="No centre time to tie: drop the work centres, the done manufacturing orders and the centres' time logs." />
      <h3 style={{ fontSize: 14, margin: '12px 0 6px' }}>By item</h3>
      <Table head={['Item', 'Model $ each', 'Recorded $ each', 'Not explained $', 'How']} rows={data.items.map((i: any) => [i.item, <Num key="m" v={i.model} dp={4} />, i.recorded == null ? 'no record' : <Num key="r" v={i.recorded} dp={4} />, i.notExplained == null ? '' : <Num key="n" v={i.notExplained} dp={4} />, i.basis])} empty="No products yet." />
      {data.notes.map((n: string) => <p key={n} style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{n}</p>)}
    </section>
  )
}
