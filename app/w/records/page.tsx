'use client'

// Records (stage E's drop zone): drop files, see what each was read as, answer what each asks. A document of a new
// layout shows its reading to confirm (or correct value by value); nothing from it is used until then.

import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Field, Pad, Problem, Question, Table, ws, useWs } from '@/components/lcapix/workspace/ws'

export default function RecordsPage() {
  const { data, reload, error, setError } = useWs<any>('/files')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const drop = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    try {
      for (const f of Array.from(files)) { const r = await ws.upload(f); setOpen(r.file.id) }
      setError(null)
    } catch (e: any) { setError(e.message) } finally { setBusy(false); reload() }
  }
  const files: any[] = data?.files ?? []
  const waiting = files.filter((f) => f.state === 'needs you').length
  return (
    <>
      <Question q="What records do we have, and what do they need from you?">
        <span style={{ fontSize: 18, fontWeight: 600 }}>{files.length} file{files.length === 1 ? '' : 's'}; {waiting ? `${waiting} need${waiting === 1 ? 's' : ''} you` : 'nothing waiting on you'}</span>
      </Question>
      <Pad>
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); drop(e.dataTransfer.files) }}
          style={{ display: 'block', border: '1.5px dashed var(--ds-border)', borderRadius: 10, padding: 28, textAlign: 'center', cursor: 'pointer', marginBottom: 16 }}
        >
          <input type="file" multiple hidden onChange={(e) => drop(e.target.files)} data-testid="drop-input" />
          {busy ? 'Reading...' : 'Drop files here, or click to choose: parts lists, spec records, EPDs, bills, Odoo exports, the DOE ITAC workbook'}
        </label>
        <Problem error={error} onClose={() => setError(null)} />
        <Table
          head={['File', 'Read as', 'State', 'Read', 'Used by', '']}
          rows={files.map((f) => [
            f.name, f.kind ?? 'not known', <span key="s" className={`ds-status ${f.state === 'needs you' ? 'ds-status--needs' : 'ds-status--counted'}`}>{f.state}{f.status === 'held' ? ' (confirm the reading)' : ''}</span>,
            `${f.lines} lines, ${f.values} values`, f.usedBy.join(', ') || 'nothing yet',
            <Button key="o" size="small" onClick={() => setOpen(open === f.id ? null : f.id)}>{open === f.id ? 'Close' : f.state === 'needs you' ? 'Answer' : 'Open'}</Button>,
          ])}
          empty="No files yet. Drop the first one above."
        />
        {open && <FilePanel id={open} onDone={reload} key={open} />}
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
      <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '0 0 12px' }}>Read as {r.kind.value ?? 'not known'} ({r.kind.reason}). {r.message}</p>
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
      {!r.asked.length && <ReadingTable r={r} />}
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
