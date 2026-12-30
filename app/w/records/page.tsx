'use client'

// Records (stage E's drop zone): drop files, see what each was read as, answer what each asks. A document of a new
// layout shows its reading to confirm (or correct value by value); nothing from it is used until then.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { apiRequest } from '@/lib/api-client'
import { PostActivity } from '@/components/lcapix/site/post-activity'
import { Button } from '@/components/lcapix/ds'
import { Field, Problem, Question, Table, Why, useWs, ws } from '@/components/lcapix/workspace/ws'
import { OddRows } from '@/components/lcapix/records/odd-rows'
import { PartShape } from '@/components/lcapix/records/part-shape'
import { LedgerAccounts, LedgerCheck } from '@/components/lcapix/records/ledger-check'
import { roleWords, stillNeeds } from '@/lib/intake/words'
import { planDrop, roomWords, type Room } from '@/lib/uploads/limits'

/** What each kind of record is, in words (UI-3). */
const KIND: Record<string, string> = {
  bom: 'bill of materials', distributor_order: 'distributor order', routing: 'operations (routing)', work_centers: 'work centres', item_master: 'item list',
  production_orders: 'production orders', work_center_time: 'work-centre time log', energy_assessment: 'DOE ITAC energy assessment', utility_bill: 'utility bill',
  invoice: 'supplier invoice', credit_note: 'credit note', bank_statement: 'bank statement', waste_manifest: 'waste manifest', epd: 'EPD',
  supplier_pcf: 'supplier footprint (PACT)', sds: 'safety data sheet', spec_sheet: 'spec sheet', workbook: 'workbook', unknown: 'not known yet',
  spend_by_account: 'spend by account', payroll_summary: 'payroll by department', asset_list: 'fixed-asset list', purchases: 'purchases ledger',
  activity_log: 'refrigerant, freight or travel log', part_3d: '3D part (STEP)',
}
const kindWords = (k: string | null | undefined) => (k ? KIND[k] ?? k.replace(/_/g, ' ') : 'not known yet')

/** What a reader's own key for a value is, in words (UI-3): never the reader's name for it (bill_log, productive_minutes). */
const VALUE_WORDS: Record<string, string> = {
  bill_log: 'a log of bills', production_log: 'a log of production', activity_log: 'a log of', bills: 'bills', services: 'what the bills are for', unit: 'the unit',
  products: 'products', assessment: 'the assessment', recommendations: 'recommended cuts', boms: 'BOMs', items: 'items', groups: 'groups',
  levels: 'levels', done: 'done', issue_date: 'the issue date', sap_entity: "SAP's name for the records", tabs: 'tabs',
  productive_minutes: 'productive minutes', lost_minutes: 'minutes lost', weight_g: 'the weight, in g', material: 'the material',
  spend: 'spend by account', accounts: 'accounts', payroll: 'payroll by department', departments: 'departments', assets: 'assets',
  purchases: 'a purchases ledger', vendors: 'suppliers', simulated: 'simulated (doc 14 D1), not a record', year: 'the year',
  tracking_number: 'the manifest tracking number', shipped_date: 'the date it shipped', received_date: 'the date it was received',
  account_number: 'the account number', period_start: 'the first day of the service period', period_end: 'the end of the service period',
}
const keyWords = (k: string, kind?: string | null): string => {
  const of = /^([a-z0-9_]+):(.+)$/i.exec(k)
  if (of) return `${keyWords(of[1], kind)}, ${of[2]}`
  const line = /^line(\d+)_(.+)$/.exec(k)
  if (line) return `line ${line[1]}, ${keyWords(line[2], kind)}`
  return VALUE_WORDS[k] ?? roleWords(k, kind)
}
/** Keys whose values name something (codes, numbers, years, dates, references): shown as the file prints them. */
const NAMES = /(^|_)(code|name|description|designator|number|year|date|id|ref|arc|sku|meter|account|invoice|zip|phone|order|period|start|end)s?($|_)/i
/** A value as the screen shows it: a quantity grouped with commas (LANG-4), a name as printed, yes or no for a flag. */
const shown = (k: string, v: unknown): string => {
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  const s = String(v ?? '')
  if (NAMES.test(k.split(':')[0]) || !/^-?\d+(\.\d+)?$/.test(s.trim())) return s
  return Number(s).toLocaleString('en-US', { maximumFractionDigits: 10 })
}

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
  // INT-1: a drop the app refuses (the same file twice, one it cannot read) is not kept; it is listed here, with why,
  // from the drop's own answer, and every other file in the drop still goes in.
  const [refused, setRefused] = useState<Array<{ name: string; why: string }>>([])
  // R6.7: the drop is checked here first (50 files a drop, 40 MB a file, the company's room); what would be refused is
  // listed with why and not sent. The server checks again: these figures come from it (room) and may be a moment old.
  const drop = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    const all = Array.from(files)
    const { send, refused: early } = data?.room ? planDrop(all, data.room as Room) : { send: all, refused: [] }
    const no: Array<{ name: string; why: string }> = [...early]
    try {
      for (const f of send) {
        try { const r = await ws.upload(f); setOpen(r.file.id) } catch (e: any) { no.push({ name: f.name, why: String(e.message).replace(`${f.name}: `, '') }) }
      }
      setRefused((was) => [...no, ...was.filter((x) => !no.some((y) => y.name === x.name))])
      setError(null)
    } finally { setBusy(false); reload() }
  }
  // SAP by its OData APIs (plan 08 P3): read-only, with the company's communication user from its secrets; each entity
  // arrives as a file, read as a dropped extract would be.
  // Orders grow without end: they come from a date (12 months back unless the person picks another); master data whole.
  const [pulled, setPulled] = useState<string | null>(null)
  // The pull shows only when SAP is connected; a company with no SAP never sees it (it drops SAP extracts like any file).
  // It is the company's setup, so only its owner or an admin sees it (R6.8); the accountant drops extracts like any file.
  const [sap, setSap] = useState(false)
  useEffect(() => { apiRequest('/api/w/connect/sap').then((r) => r.json()).then((j) => setSap(j.connected === true && j.may_pull === true)).catch(() => setSap(false)) }, [])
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
      reload()
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
    // A refused pull keeps its reason on screen: a reload clears the error when the list loads, so it follows success only.
  }
  const files: any[] = data?.files ?? []
  const waiting = files.filter((f) => (f.stage ?? f.state) === 'needs you').length
  const count = `${files.length} file${files.length === 1 ? '' : 's'}; ${waiting ? `${waiting} need${waiting === 1 ? 's' : ''} you` : 'none waiting'}`
  return (
    <>
      <Question q="What do the records need from you?" actions={sap ? <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <label style={{ fontSize: 13 }}>SAP orders planned from <input className="ds-input" type="date" value={ordersFrom} onChange={(e) => setOrdersFrom(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} /></label>
        <Button busy={busy} onClick={pullSap}>Pull from SAP</Button>
      </span> : undefined} />
      <div className="v2-body v2-body--xl">
      <div className="v2-col">
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); drop(e.dataTransfer.files) }}
          className="ds-drop"
          title="Parts lists, spec records, EPDs, supplier footprints (PACT), bills, 3D parts (STEP), Odoo exports, SAP extracts, the DOE ITAC workbook"
        >
          <input type="file" multiple hidden onChange={(e) => drop(e.target.files)} data-testid="drop-input" />
          {busy ? 'Reading...' : 'Drop files here, or click.'}
        </label>
        {data?.room ? <Why id="records-room-why" label="Limits"><p data-testid="records-room" style={{ margin: 0 }}>Parts lists, spec records, EPDs, supplier footprints (PACT), bills, 3D parts (STEP, not zipped), Odoo exports, SAP extracts, the DOE ITAC workbook. {roomWords(data.room as Room)}</p></Why> : null}
        <Problem error={error} onClose={() => setError(null)} />
        {pulled ? <p role="status" style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>{pulled}</p> : null}
        <section className="ds-card ds-sec rec-files" data-testid="records-files">
        <div className="ds-sec-head"><h2 className="ds-sec-title">{count}</h2></div>
        <div className="ds-sec-body ds-sec-body--flush">
        <Table
          head={['File', 'State', '']}
          rows={[
            ...refused.map((x) => [<FileName key="n" name={x.name} under="not kept" />, <Stage key="s" stage="refused" said={x.why} />, <Button key="o" size="small" onClick={() => setRefused(refused.filter((y) => y !== x))}>Dismiss</Button>]),
            // The designs' list: the file's name, and under it what it was read as, how much was read and what uses it
            // (the columns the list had, in one line); its state beside it; its one button at the end.
            ...files.map((f) => [
              <FileName key="n" name={f.name} under={[
                kindWords(f.kind),
                // A workbook is read as its tabs (their rows below): its own count of values says nothing.
                f.kind === 'workbook' || f.kind === 'part_3d' ? null : f.lines ? `${Number(f.lines).toLocaleString('en-US')} line${f.lines === 1 ? '' : 's'}` : f.values ? `${Number(f.values).toLocaleString('en-US')} value${f.values === 1 ? '' : 's'}` : f.kind === 'workbook' ? 'read as its tabs, below' : 'nothing read',
                f.kind === 'part_3d' ? `weighs ${f.usedBy.join(', ') || 'nothing yet'}` : `used by ${usedWords(f.usedBy) || (f.stage === 'in the numbers' && f.books ? 'Site' : 'nothing yet')}`,
              ].filter(Boolean).join(' · ')} />,
              <Stage key="s" stage={f.stage ?? f.state} said={f.stageSaid} />,
              <Button key="o" size="small" onClick={() => setOpen(open === f.id ? null : f.id)}>{open === f.id ? 'Close' : (f.stage ?? f.state) === 'needs you' ? 'Answer' : f.stage === 'ready' ? 'Go on' : 'Open'}</Button>,
            ]),
          ]}
          empty="No files yet. Drop the first one above."
        />
        </div>
        </section>
      </div>
      <div className="v2-col">
        {open ? (<>
          {record && <p role="note" className="rec-record">The record the source names: <span className="ds-mono">{record}</span></p>}
          <FilePanel id={open} onDone={reload} key={open} />
        </>) : (
          <div className="insp rec-pane-empty">
            <div className="insp-empty">
              <FileIcon />
            </div>
          </div>
        )}
      </div>
      </div>
    </>
  )
}

/** A file in the list: its name as dropped (a workbook's tab under the workbook), and the line under it. */
function FileName({ name, under }: { name: string; under: string }) {
  const at = name.lastIndexOf(' › ')
  return (
    <span className={at > 0 ? 'rec-name rec-name--tab' : 'rec-name'}>
      {at > 0 ? <><span className="rec-name-of">{name.slice(0, at)} ›</span><span className="rec-name-main">{name.slice(at + 3)}</span></> : <span className="rec-name-main">{name}</span>}
      <span className="rec-name-under">{under}</span>
    </span>
  )
}

/** The empty pane's mark: a page with its corner turned (the designs' file icon). */
function FileIcon({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" />
    </svg>
  )
}

/** INT-1: a file's one state in words, and the sentence beside it (what it waits on, or where it went). */
function Stage({ stage, said }: { stage: string; said?: string }) {
  const tone = stage === 'needs you' || stage === 'refused' ? 'ds-status--needs' : 'ds-status--counted'
  // 2026-12-11 writing cut: a file in the numbers says where on hover; one that needs something says it in view.
  if (stage === 'in the numbers') return <span title={said}><span className={`ds-status ${tone}`}>{stage}</span></span>
  return <span><span className={`ds-status ${tone}`}>{stage}</span>{said ? <span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }}>{said}</span> : null}</span>
}

/** What uses a file, short: the screens by name, the products as a count ("used by Site and 2 products"). */
const SCREENS = new Set(['Site', 'Plant map', 'Plan', 'Forecast', 'Reports', 'Home', 'Carbon', 'Machines', 'Library'])
function usedWords(used: string[]): string {
  const screens = used.filter((u) => SCREENS.has(u))
  const products = used.filter((u) => !SCREENS.has(u))
  const parts = [...screens, ...(products.length > 1 ? [`${products.length} products`] : products)]
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join('')
}

/** UI-9: a bill log's path, named on the screen: where it stands among the three steps. */
const STEPS = ['check how we read your file', 'say what the bills are for', 'post']
function Steps({ at }: { at: number }) {
  return (
    <ol aria-label="Steps" style={{ display: 'flex', gap: 16, listStyle: 'none', padding: 0, margin: '0 0 12px', fontSize: 13, flexWrap: 'wrap' }}>
      {STEPS.map((w, i) => (
        <li key={w} aria-current={at === i + 1 ? 'step' : undefined} style={{ fontWeight: at === i + 1 ? 700 : 400, color: at > i + 1 ? 'var(--ds-text-2)' : undefined }}>
          {i + 1} of 3: {w}{at > i + 1 ? ' (done)' : ''}
        </li>
      ))}
    </ol>
  )
}

function FilePanel({ id, onDone }: { id: string; onDone: () => void }) {
  const { data, setData, error, setError, reload } = useWs<any>(`/files/${id}`)
  const shell = useWs<any>('')
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  if (!data) return <Problem error={error} />
  const r = data.result
  const send = async (a: Record<string, string>) => {
    setSaving(true)
    // The file is read again with the answers; loading it again brings its next step (a fresh reading, or the post).
    try { await ws.post(`/files/${id}/answers`, { answers: a }); setAnswers({}); setError(null); reload(); onDone() } catch (e: any) { setError(e.message) } finally { setSaving(false) }
  }
  const columnsQ = r.asked.find((q: any) => q.code === 'confirm_columns')
  const log = data.reading?.kind === 'utility_bill' || !!r.read.values?.bill_log
  const step = columnsQ ? 1 : data.file.books ? 4 : 2
  // T8: a 3D part asks what it needs in its own panel.
  const part = r.kind?.value === 'part_3d'
  // Which rows are parts is asked once the columns are settled: until then the rows may be read another way.
  const odd = columnsQ ? undefined : r.asked.find((q: any) => q.code.startsWith('odd_rows'))
  const others = part ? [] : r.asked.filter((q: any) => (q.code !== 'confirm_columns' || !data.reading) && !q.code.startsWith('odd_rows'))
  // A tab of a workbook is named "workbook › tab": the workbook over the tab's name, as the designs' pane heads it.
  const at = String(data.file.name).lastIndexOf(' › ')
  return (
    <div className="insp" data-testid="file-panel">
      <div className="insp-head">
        <span className="insp-dot"><FileIcon size={18} /></span>
        <div style={{ minWidth: 0 }}>
          {at > 0 ? <div className="insp-kind">{String(data.file.name).slice(0, at)} ›</div> : null}
          <h2 className="insp-title">{at > 0 ? String(data.file.name).slice(at + 3) : data.file.name}</h2>
        </div>
      </div>
      <div className="insp-body">
      <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: 0 }}>
        <Stage stage={data.file.stage ?? data.file.state} /> Read as {log ? (/\.pdf$/i.test(String(data.file.name)) ? 'a utility bill' : 'a log of bills') : r.read.ledger || data.reading?.ledger ? 'a general ledger, by account' : kindWords(r.kind.value)}{data.file.stageSaid ? `: ${data.file.stageSaid}` : ''}. {r.message}
      </p>
      {log && <Steps at={step} />}
      <Problem error={error} onClose={() => setError(null)} />
      {columnsQ && data.reading && <ReadingStep reading={data.reading} kinds={data.kinds} log={log} busy={saving} onConfirm={(kind, roles) => send({ confirm_columns: JSON.stringify({ kind, roles }) })} />}
      {odd && <OddRows key={odd.covers.join()} q={odd} busy={saving} onSave={(v) => send({ [odd.code]: v })} />}
      {others.map((q: any) => (
        <div key={q.code} style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }}>
          <p style={{ margin: '0 0 6px', fontWeight: 600 }}>{q.text}</p>
          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--ds-text-2)' }}>{q.reason}</p>
          {q.code !== 'confirm_reading' && q.code !== 'confirm_columns' && q.proposed && <p style={{ margin: '0 0 8px', fontSize: 12 }}>Proposed: <span className="ds-mono">{q.proposed}</span></p>}
          {q.code !== 'confirm_reading' && q.covers?.length > 0 && <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--ds-text-2)' }}>About: {q.covers.slice(0, 8).join('; ')}{q.covers.length > 8 ? `; and ${q.covers.length - 8} more` : ''}</p>}
          {q.code === 'confirm_reading' ? (
            <>
              <ReadingTable r={r} />
              <ConfirmReading q={q} busy={saving} onAnswer={(v) => send({ confirm_reading: v })} />
            </>
          ) : (
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              {q.code === 'moved_page' ? (
                <textarea className="ds-input" style={{ width: 520, height: 120, fontFamily: 'var(--ds-mono)' }} placeholder={q.proposed} value={answers[q.code] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.code]: e.target.value })} />
              ) : (
                <Field value={answers[q.code] ?? ''} onChange={(v) => setAnswers({ ...answers, [q.code]: v })} width={360} placeholder={q.proposed} />
              )}
              {q.code === 'inside_amounts' ? ['for one of it', 'for all of them'].map((v) => <Button key={v} size="small" onClick={() => setAnswers({ ...answers, [q.code]: v })}>{v[0].toUpperCase() + v.slice(1)}</Button>)
                : q.proposed ? <Button size="small" onClick={() => setAnswers({ ...answers, [q.code]: q.proposed })}>Use the proposal</Button> : null}
            </div>
          )}
        </div>
      ))}
      {others.some((q: any) => q.code !== 'confirm_reading') && (
        <Button variant="primary" busy={saving} disabled={!Object.keys(answers).length} onClick={() => send(answers)}>Save answers</Button>
      )}
      {!r.asked.length && r.read.values?.bill_log && <PostBills id={id} r={r} posted={data.file.books} site={shell.data?.facility?.name ?? null} sites={shell.data?.sites ?? []} onDone={(out) => { setData({ ...data, ...out }); onDone(); shell.reload?.() }} />}
      {!r.asked.length && r.kind?.value === 'waste_manifest' && <PostManifest id={id} sites={shell.data?.sites ?? []} posted={!!data.file.books && (data.file.books.status === 'approved' || data.file.books.postedId != null)} onDone={(out) => { setData({ ...data, ...out }); onDone(); shell.reload?.() }} />}
      {!r.asked.length && r.kind?.value === 'activity_log' && <PostActivity id={id} r={r} posted={!!data.file.books && data.file.books.postedId != null} sites={shell.data?.sites ?? []} onDone={(out) => { setData({ ...data, ...out }); onDone(); shell.reload?.() }} />}
      {data.file.books?.waiting ? <WhichItem documentId={Number(String(id).replace(/^d/, ''))} onDone={() => { reload(); onDone() }} /> : null}
      {part && (r.asked.length > 0 || r.read.values?.part_3d) && <div style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }}><PartShape headed id={id} onSaved={() => { reload(); onDone() }} /></div>}
      {!r.asked.length && !log && !part && <ReadingTable r={r} />}
      {!r.asked.length && log && <details style={{ marginTop: 8 }}><summary style={{ fontSize: 13, cursor: 'pointer' }}>The bills as read, row by row</summary><ReadingTable r={r} /></details>}
      </div>
    </div>
  )
}

const CATEGORIES: Array<[string, string]> = [['part', 'a part'], ['material', 'a material'], ['consumable', 'a consumable'], ['packaging', 'packaging'], ['charge', 'a charge or service'], ['energy', 'energy']]
const dollars = (v: string | null) => (v == null ? '' : `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

/**
 * S7, LNK-6: a purchase line no rule could match to an item (not the same item number, supplier code or name as any
 * item the company has) waits for a person: it is one of the candidates (each with why), or a new item. Kept with who
 * said so and when; every line with the same text from the same supplier takes the item.
 */
function WhichItem({ documentId, onDone }: { documentId: number; onDone: () => void }) {
  const { data, reload, error, setError } = useWs<any>('/names')
  const [busy, setBusy] = useState<number | null>(null)
  const [named, setNamed] = useState<Record<number, string>>({})
  const [kind, setKind] = useState<Record<number, string>>({})
  const mine: any[] = (data?.waiting ?? []).filter((w: any) => (w.documents ?? []).includes(documentId))
  if (!data) return <Problem error={error} />
  if (!mine.length) return null
  const say = async (id: number, body: unknown) => {
    setBusy(id)
    try { await ws.post(`/names/${id}`, body); setError(null); reload(); onDone() } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }
  return (
    <div style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }} data-testid="which-item">
      <p style={{ margin: '0 0 4px', fontWeight: 600 }}>Which item is {mine.length === 1 ? 'this line' : 'each line'}?</p>
      <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--ds-text-2)' }}>
        No rule matched {mine.length === 1 ? 'it' : 'them'} to an item: no item has the same item number, supplier code or name. Until you say, a line counts only by its spend, where its account has an industry code (secondary data).
      </p>
      <Problem error={error} onClose={() => setError(null)} />
      {mine.map((w) => (
        <div key={w.id} style={{ padding: '8px 0', borderTop: '1px dashed var(--ds-border-subtle)' }} data-testid="waiting-name">
          <p style={{ margin: '0 0 6px', fontSize: 13 }}>
            <span className="ds-mono">{w.name}</span> ({w.kindWords}{w.supplier ? ` from ${w.supplier}` : ''}{w.foundAt ? `, ${w.foundAt}` : ''}{w.code ? `; ${w.supplier ?? 'the supplier'}'s code ${w.code}` : ''}): {w.lines} line{w.lines === 1 ? '' : 's'}, {dollars(w.amount)}
          </p>
          {w.candidates.length ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              {w.candidates.map((c: any) => (
                <Button key={c.key} size="small" busy={busy === w.id} onClick={() => say(w.id, { item: c.key })}>It is {c.name} ({c.why})</Button>
              ))}
            </div>
          ) : (
            <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--ds-text-2)' }}>No item the company has shares a word with it.</p>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Field label="Or a new item, named" value={named[w.id] ?? ''} placeholder={w.name} width={320} onChange={(v) => setNamed({ ...named, [w.id]: v })} />
            <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>
              It is
              <select className="ds-input" value={kind[w.id] ?? 'part'} onChange={(e) => setKind({ ...kind, [w.id]: e.target.value })}>
                {CATEGORIES.map(([v, words]) => <option key={v} value={v}>{words}</option>)}
              </select>
            </label>
            <Button size="small" busy={busy === w.id} disabled={!(named[w.id] ?? '').trim()} onClick={() => say(w.id, { newItem: { name: named[w.id].trim(), category: kind[w.id] ?? 'part' } })}>Make it a new item</Button>
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * UI-6, and a bill log's step 1: the reading in plain words. What kind of file it is, each column, what it is read as and
 * its value on the first row; the columns not used, by name; how sure, in one sentence. Confirmed with its button (Enter
 * never saves). T3: the kind can be changed, and is asked when no rule knew the file; a column read wrongly is changed by
 * picking what it holds, from everything a file of that kind can hold, with its first value beside it.
 */
function ReadingStep({ reading, kinds, log, busy, onConfirm }: { reading: any; kinds: any[]; log: boolean; busy: boolean; onConfirm: (kind: string, roles: Record<string, string>) => void }) {
  const [kind, setKind] = useState<string>(reading.kind ?? '')
  const [changing, setChanging] = useState(false)
  const [roles, setRoles] = useState<Record<string, string>>(reading.roles)
  const [allUnused, setAllUnused] = useState(false)
  const [find, setFind] = useState('')
  const as = kinds.find((k: any) => k.kind === kind)
  const nothing = kind === 'unknown'
  const all: string[] = as ? [...as.columns.map((c: any) => c.column), ...as.unused] : []
  // In the file's own order, so the list to change reads like the sheet.
  const inOrder = Object.keys(reading.cells).filter((h) => all.includes(h))
  // A sheet of hundreds of columns shows the ones read, and any other by a word of its heading.
  const wide = inOrder.length > 40, word = find.trim().toLowerCase()
  const shown = !wide ? inOrder : inOrder.filter((h) => (word ? h.toLowerCase().includes(word) : !!roles[h] || !!as?.roles[h]))
  const changed = !!as && all.some((h) => (roles[h] ?? '') !== (as.roles[h] ?? ''))
  // As the app proposed it, a reading stands; one a person changed must say what its kind cannot be read without.
  const needs = as && !nothing && (changed || kind !== reading.kind) ? stillNeeds(kind, roles) : null
  const pick = (k: string) => {
    const next = kinds.find((x: any) => x.kind === k)
    setKind(k)
    setRoles(next?.roles ?? {})
    setChanging(!!next && k !== 'unknown' && !!stillNeeds(k, next.roles))
  }
  const value = reading.row ? `Row ${reading.row}'s value` : 'First value'
  return (
    <div style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }} data-testid="reading-step">
      <p style={{ margin: '0 0 8px', fontWeight: 600 }}>{log && kind === 'utility_bill' ? '1 of 3: check how we read your file' : 'Check how we read your file'}</p>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)', margin: '0 0 10px' }}>
        This file is
        <select className="ds-input" style={{ maxWidth: '100%' }} value={kind} onChange={(e) => pick(e.target.value)}>
          {!reading.kind && <option value="">Choose what it is</option>}
          {kinds.map((k: any) => <option key={k.kind} value={k.kind}>{k.words}</option>)}
        </select>
      </label>
      {as && !nothing && !changing && as.columns.length > 0 && <Table head={['Column in your file', 'What we read it as', value]} rows={as.columns.map((c: any) => [c.column, c.as, c.row1])} />}
      {as && !nothing && !changing && as.unused.length > 0 && (as.unused.length <= 30
        ? <p style={{ fontSize: 13, margin: '6px 0' }}>Not used: {as.unused.join(', ')}.</p>
        : (
          <div style={{ margin: '6px 0' }} data-testid="unused-columns">
            <p style={{ fontSize: 13, margin: '0 0 6px' }}>{as.unused.length} other columns are not used{allUnused ? `: ${as.unused.join(', ')}.` : '.'}</p>
            <Button size="small" onClick={() => setAllUnused(!allUnused)}>{allUnused ? 'Hide their names' : 'Show their names'}</Button>
          </div>
        ))}
      {as && !nothing && changing && wide && (
        <div style={{ margin: '0 0 8px' }}>
          <Field label="Find a column by its heading" value={find} width={320} onChange={setFind} />
          <p role="status" style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '4px 0 0' }}>{word ? `${shown.length} of ${inOrder.length} columns have "${find.trim()}" in the heading.` : `These ${shown.length} are read. The other ${inOrder.length - shown.length} are not used.`}</p>
        </div>
      )}
      {as && !nothing && changing && (
        <ul data-testid="columns-to-change" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {shown.map((h) => (
            <li key={h} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 3fr)', gap: 10, alignItems: 'center', borderTop: '1px solid var(--ds-border-subtle)', padding: '8px 0' }}>
              <span style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{h}
                <span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }}>{reading.cells[h] ? `${reading.row ? `row ${reading.row}` : 'first row'}: ${String(reading.cells[h]).slice(0, 60)}` : 'empty on the first row'}</span>
              </span>
              <select aria-label={`What ${h} holds`} className="ds-input" style={{ width: '100%', minWidth: 0 }} value={roles[h] ?? ''} onChange={(e) => setRoles({ ...roles, [h]: e.target.value })}>
                <option value="">not used</option>
                {as.choices.map((c: any) => <option key={c.role} value={c.role}>{c.words}</option>)}
              </select>
            </li>
          ))}
        </ul>
      )}
      {!changed && !needs && !nothing && <p role="note" style={{ fontSize: 13, margin: '6px 0' }}>{as ? as.sure : reading.sure}</p>}
      {nothing && <p role="note" style={{ fontSize: 13, margin: '6px 0' }}>The file is kept as it is. Nothing from it reaches your numbers.</p>}
      {needs && <p role="alert" style={{ fontSize: 13, margin: '6px 0' }}>{needs}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <Button variant="primary" busy={busy} disabled={!as || !!needs} onClick={() => onConfirm(kind, roles)}>{nothing ? 'Keep the file' : changed ? 'Confirm with my changes' : 'Confirm the reading'}</Button>
        {as && !nothing && <Button onClick={() => { setChanging(!changing); setRoles(as.roles) }}>{changing ? 'Keep the reading as proposed' : 'Change a column'}</Button>}
      </div>
    </div>
  )
}

/** What a meter measures, in words (V2's service kinds); the units its bills read in, in words. */
const SERVICES: Array<[string, string]> = [['electricity', 'Electricity'], ['naturalGas', 'Natural gas'], ['propane', 'Propane'], ['fuelOil2', 'Fuel oil No. 2 or diesel'], ['lpg', 'LPG'], ['steam', 'Steam'], ['heat', 'Heat'], ['water', 'Water'], ['sewerage', 'Sewerage'], ['refuse', 'Refuse'], ['air', 'Compressed air'], ['other', 'Something else']]
const UNITS: Record<string, Array<[string, string]>> = {
  electricity: [['kWh', 'kilowatt-hours (kWh)'], ['MWh', 'megawatt-hours (MWh)']],
  naturalGas: [['therm', 'therms'], ['ccf', 'hundred cubic feet (ccf)'], ['Mcf', 'thousand cubic feet (Mcf)'], ['MMBtu', 'million Btu (MMBtu)'], ['Dth', 'dekatherms (Dth)']],
  propane: [['gal', 'gallons'], ['MMBtu', 'million Btu (MMBtu)']], lpg: [['gal', 'gallons'], ['MMBtu', 'million Btu (MMBtu)']], fuelOil2: [['gal', 'gallons'], ['MMBtu', 'million Btu (MMBtu)']],
  steam: [['MMBtu', 'million Btu (MMBtu)'], ['therm', 'therms'], ['kBtu', 'thousand Btu (kBtu)']], heat: [['MMBtu', 'million Btu (MMBtu)'], ['therm', 'therms'], ['kBtu', 'thousand Btu (kBtu)']],
  water: [['gal', 'gallons'], ['ccf', 'hundred cubic feet (ccf)']], sewerage: [['gal', 'gallons'], ['ccf', 'hundred cubic feet (ccf)']],
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "2024-01-23" (or a timestamp) as "23 Jan 2024". */
const dayWords = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : iso)
const serviceOf = (unit: string) => (['kWh', 'MWh'].includes(unit) ? 'electricity' : ['therm', 'ccf', 'Mcf', 'Dth'].includes(unit) ? 'naturalGas' : '')

/**
 * A waste manifest, its questions answered (its density, when it reads in volume), recorded in the books by its own
 * button: Home and the Plant map count the books' manifests (P4, 2026-12-11: before, nothing let a person post one).
 */
type SiteOption = { id: number; name: string }
/** T4, C3: with two sites or more, which one the file is for; nothing with one. */
function SiteChoice({ sites, value, onChange }: { sites: SiteOption[]; value: string; onChange: (v: string) => void }) {
  if (sites.length < 2) return null
  return (
    <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>Site
      <select className="ds-input" value={value} onChange={(e) => onChange(e.target.value)}><option value="">Choose</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
    </label>
  )
}

function PostManifest({ id, posted, sites, onDone }: { id: string; posted: boolean; sites: SiteOption[]; onDone: (out: any) => void }) {
  const [at, setAt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (posted) return <p style={{ fontSize: 13, margin: '8px 0' }} role="status" data-testid="effect">In the books: its waste counts on Home and the Plant map. <Link className="ds-link" href="/w/site/plant">See the Plant map</Link></p>
  const post = async () => {
    setBusy(true)
    try { onDone(await ws.post(`/files/${id}/post`, at ? { facilityId: Number(at) } : {})); setError(null) } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <div data-testid="post-manifest" style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }}>
      <Problem error={error} onClose={() => setError(null)} />
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <SiteChoice sites={sites} value={at} onChange={setAt} />
        <Button variant="primary" busy={busy} disabled={sites.length > 1 && !at} disabledReason={sites.length > 1 && !at ? 'Choose the site first' : undefined} onClick={post}>Record the manifest</Button>
      </div>
    </div>
  )
}

/**
 * A log of bills, steps 2 and 3 (UI-9): say what the bills are for (the site's meter: what it measures and the unit,
 * in words; the utility when the log names none), then post one bill a row. After the post, what changed (Effect): the
 * bills, their energy, their period, the site and its scope now, every figure from the books and the emission run.
 */
function PostBills({ id, r, posted, site: first, sites, onDone }: { id: string; r: any; posted: any; site: string | null; sites: SiteOption[]; onDone: (out: any) => void }) {
  const [at, setAt] = useState('')
  const site = sites.length > 1 ? sites.find((s) => String(s.id) === at)?.name ?? null : first
  const read = r.read.values.unit && r.read.values.unit !== 'per row' ? String(r.read.values.unit) : ''
  const named = (r.read.lines ?? []).every((l: any) => l.fields.vendor)
  // SITE-1: a log whose rows each say what they are for (a year's statement) needs no meter: each service gets its own.
  const perRow = !!r.read.values.services
  const [form, setForm] = useState({ service_kind: serviceOf(read), unit: read, vendor: '' })
  // Fault 3 (doc 14, R0): the person may say the record does not name the utility, instead of typing a guess.
  const [unsaid, setUnsaid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Once posted, what the post said stays (with the rows the books refused, if any); a later visit shows the log as posted.
  if (posted) return <p style={{ fontSize: 13, margin: '0 0 12px' }} role="status" data-testid="effect">{said ?? `Posted: the bills from this log (${r.read.values.bills} rows) are on Site.`} <Link className="ds-link" href="/w/site">See Site</Link></p>
  const post = async () => {
    setBusy(true)
    try {
      const out = await ws.post(`/files/${id}/post`, { ...(at ? { facilityId: Number(at) } : {}), ...(perRow ? {} : { meter: { service_kind: form.service_kind, unit: form.unit } }), ...(named ? {} : unsaid ? { vendorUnnamed: true } : { vendor: form.vendor }) })
      setSaid(`Posted. ${out.posted.effect?.said ?? `${out.posted.posted} bills.`}${out.posted.refused?.length ? ` Not posted: ${out.posted.refused.join('; ')}` : ''}`)
      setError(null)
      onDone(out)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  const units = [...(UNITS[form.service_kind] ?? []), ...(read && !(UNITS[form.service_kind] ?? []).some(([u]) => u === read) ? [[read, `${read} (as the log says)`] as [string, string]] : [])]
  const lines = r.read.lines ?? []
  const starts = lines.map((l: any) => l.fields.period_start ?? l.fields.bill_date).filter(Boolean).sort(), ends = lines.map((l: any) => l.fields.period_end ?? l.fields.bill_date).filter(Boolean).sort()
  const label = (k: string) => SERVICES.find(([v]) => v === k)?.[1].toLowerCase() ?? k
  return (
    <div data-testid="post-bills">
      <div style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }}>
        <p style={{ margin: '0 0 6px', fontWeight: 600 }}>2 of 3: say what the bills are for</p>
        <p style={{ margin: '0 0 8px', fontSize: 13 }}>
          {perRow
            ? <>Each row says what it is for ({r.read.values.services}): one bill per service, each on its own meter at {site ? <strong>{site}</strong> : 'the site'}.</>
            : <>The bills go to {site ? <strong>{site}</strong> : 'the site'}, on one meter.{read ? ` The log says its quantities are in ${read}.` : ''}</>}
        </p>
        <Problem error={error} onClose={() => setError(null)} />
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <SiteChoice sites={sites} value={at} onChange={setAt} />
          {!perRow && <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>
            What the meter measures
            <select className="ds-input" value={form.service_kind} onChange={(e) => setForm({ ...form, service_kind: e.target.value, unit: UNITS[e.target.value]?.some(([u]) => u === form.unit) ? form.unit : read && serviceOf(read) === e.target.value ? read : '' })}>
              <option value="">Choose</option>
              {SERVICES.map(([k, w]) => <option key={k} value={k}>{w}</option>)}
            </select>
          </label>}
          {perRow ? null : units.length ? (
            <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>
              The unit the bills read in
              <select className="ds-input" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                <option value="">Choose</option>
                {units.map(([u, w]) => <option key={u} value={u}>{w}</option>)}
              </select>
            </label>
          ) : <Field label="The unit the bills read in" value={form.unit} onChange={(v) => setForm({ ...form, unit: v })} width={160} />}
          {!named && !unsaid && <Field label="The utility (the log names none)" value={form.vendor} onChange={(v) => setForm({ ...form, vendor: v })} width={260} />}
          {!named && <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={unsaid} onChange={(e) => setUnsaid(e.target.checked)} data-testid="vendor-unsaid" />The record doesn't say</label>}
        </div>
      </div>
      <div style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }}>
        <p style={{ margin: '0 0 6px', fontWeight: 600 }}>3 of 3: post</p>
        <p style={{ margin: '0 0 8px', fontSize: 13 }}>
          {perRow
            ? `${r.read.values.bills} rows${starts.length ? `, ${dayWords(starts[0])} to ${dayWords(ends[ends.length - 1])}` : ''}, as one bill per service, to ${site ?? 'the site'}.`
            : <>{r.read.values.bills} bills{starts.length ? `, ${dayWords(starts[0])} to ${dayWords(ends[ends.length - 1])}` : ''}, one bill a row{form.service_kind ? `, as ${label(form.service_kind)}` : ''}{form.unit ? ` in ${form.unit}` : ''}, to {site ?? 'the site'}.</>}
        </p>
        <Button variant="primary" busy={busy} disabled={(sites.length > 1 && !at) || (!perRow && (!form.service_kind || !form.unit)) || (!named && !unsaid && !form.vendor.trim())} onClick={post}>{perRow ? `Post ${r.read.values.bills} rows` : `Post ${r.read.values.bills} bills`}</Button>
      </div>
      {said && <p role="status" data-testid="effect" style={{ fontSize: 13, margin: '4px 0 0' }}>{said}</p>}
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

/** A reader's own key for a total, in words: "account:5000" is the account 5000's total, "kg:Corrugated box" its kg. */
const TOTAL_WORDS: Record<string, string> = {
  amount: 'the total', payable: 'the amount due', subtotal: 'the subtotal', charges: "the bill's charges", kg: 'kg', gallons: 'gallons', litres: 'litres',
  cubic_yards: 'cubic yards', cubic_metres: 'cubic metres', quantity: 'the quantity', gal: 'gallons', account: 'account',
}
const totalWords = (k: string): string => {
  const of = /^([a-z0-9_]+):(.+)$/i.exec(k)
  return of ? `${TOTAL_WORDS[of[1]] ?? keyWords(of[1])}, ${of[2]}` : TOTAL_WORDS[k] ?? keyWords(k)
}

/**
 * A parts list's columns, for a person to hold against the sheet: what each part is called, its number and how many come
 * first, and how many is always there, though it is 1 on every line (T6-closed-file-5.md). Web links come last.
 */
/** Their headings, short enough that the columns stay side by side. */
const PARTS_HEADS: Record<string, string> = { name: 'Name', description: 'Description', part_number: 'Part number', quantity: 'How many', quantity_unit: 'Unit', unit_price: 'Price of one', group: 'Goes into', material: 'Made of', weighs_kg: 'One weighs (kg)', details: 'Also says', url: 'Web link' }
const PARTS_FIRST = ['name', 'description', 'part_number', 'quantity', 'quantity_unit', 'unit_price', 'material', 'weighs_kg', 'group', 'reference_designators', 'manufacturer_part_number', 'supplier_part_number']
function partsColumns(lines: any[], keys: string[], varies: string[]): string[] {
  const twice = lines.every((l) => l.fields.purchase_units === l.fields.quantity)
  const said = keys.filter((k) => (varies.includes(k) || ['name', 'part_number', 'quantity'].includes(k)) && !(k === 'purchase_units' && twice) && k !== 'into')
  const at = (k: string) => { const i = PARTS_FIRST.indexOf(k); return k === 'url' ? 99 : i < 0 ? 50 : i }
  return said.sort((a, b) => at(a) - at(b)).slice(0, 7)
}

function ReadingTable({ r }: { r: any }) {
  const [all, setAll] = useState(false)
  // Every line stands in this file, named at the top of the panel: its row says where.
  const short = (ref: string) => (typeof r.file === 'string' && ref.startsWith(`${r.file} row `) ? ref.slice(r.file.length + 1) : ref)
  const vals = Object.entries(r.read.values ?? {}).filter(([k]) => !(r.read.ledger && k === 'spend'))
  // T9: a ledger's debits, credits and difference are said by its own section, not again as a total and a flag.
  const totals = r.read.ledger ? [] : Object.entries(r.read.totals ?? {})
  const flags: any[] = (r.read.flags ?? []).filter((f: any) => f.code !== 'does_not_balance')
  // The lines' columns in words, as the reading step names them (a production log's quantity is how much was made).
  const kind = r.read.values?.production_log ? 'production_log' : r.kind?.value
  // Doc 14 item 3: every column any line has (a bill's fee lines have no quantity, its usage lines do), less those the
  // same on every line (the bill's date and number: they are values above), and always the amount.
  const lines: any[] = r.read.lines ?? []
  const keys = [...new Set(lines.flatMap((l) => Object.keys(l.fields)))]
  const varies = lines.length > 1 ? keys.filter((k) => new Set(lines.map((l) => String(l.fields[k] ?? ''))).size > 1) : keys
  const list = r.kind?.value === 'bom' || r.kind?.value === 'distributor_order'
  const cols = list ? partsColumns(lines, keys, varies) : varies.slice(0, 6)
  // A column with words in it anywhere holds names, so a name that is all digits (1868076) is shown as printed, without commas.
  const worded = new Set(cols.filter((k) => lines.some((l) => /\p{L}/u.test(String(l.fields[k] ?? '')))))
  if (keys.includes('amount') && !cols.includes('amount')) cols.splice(Math.min(cols.length, 5), 1, 'amount')
  return (
    <>
      {vals.length > 0 && <Table head={['Value', 'Read', 'Where']} rows={vals.map(([k, v]) => [keyWords(k, kind), shown(k, v), r.read.refs?.[k] ?? ''])} />}
      {totals.length > 0 && <Table head={['Total', 'Read', 'Where']} rows={totals.map(([k, v]) => [totalWords(k), shown('total', v), r.read.refs?.[`total:${k}`] ?? 'the lines added up'])} />}
      {r.read.ledger && <LedgerCheck check={r.read.ledger} />}
      {flags.length > 0 && <div style={{ fontSize: 12, margin: '6px 0' }} data-testid="reading-flags">Flags: {flags.length === 1 ? flags[0].text : <ul style={{ margin: '2px 0 0', paddingLeft: 18, listStyle: 'disc' }}>{flags.map((f: any, i: number) => <li key={i}>{f.text}</li>)}</ul>}</div>}
      {(r.read.notes ?? []).length > 0 && <div style={{ fontSize: 12, margin: '6px 0' }} data-testid="reading-notes">Notes: {r.read.notes.length === 1 ? r.read.notes[0] : <ul style={{ margin: '2px 0 0', paddingLeft: 18, listStyle: 'disc' }}>{r.read.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul>}</div>}
      {r.read.ledger && lines.length > 0 && <LedgerAccounts lines={lines} />}
      {!r.read.ledger && lines.length > 0 && (
        <Table head={['Line', ...cols.map((k) => (list && PARTS_HEADS[k]) || roleWords(k, kind))]} rows={(all ? lines : lines.slice(0, 50)).map((l: any) => [short(l.ref), ...cols.map((k) => (list && k === 'quantity' && l.fields[k] === undefined ? 'not known' : worded.has(k) ? String(l.fields[k] ?? '') : shown(k, l.fields[k] ?? '')))])} />
      )}
      {!r.read.ledger && !all && lines.length > 50 && <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{lines.length - 50} more lines. <Button size="small" onClick={() => setAll(true)}>Show all {lines.length}</Button></p>}
    </>
  )
}
