'use client'

// A supplier's page (R10): opened by the link a company sent, with no account. It says who asks, about which item and
// period, and what happens to the answer. The supplier sends a file they have, or answers a short calculator, one
// question at a time. It shows this one request and nothing else of the company's.
//
// The link's token sits after the hash sign, which a browser never sends to a server or to another site. It is taken
// out of the address at once; this tab keeps it, so a reload still works.

import { useCallback, useEffect, useRef, useState } from 'react'
import { EduAuthShell } from '@/components/lcapix/auth/edu-auth-shell'
import { Button, Callout, ErrorCard, KeyValue, SavedLine, Segmented } from '@/components/lcapix/ds'
import { ChooseBox, dayWords, figure, per, TextBox, unitWords, useHold } from '@/components/lcapix/workspace/side-form'
import { EGRID_2023 } from '@/lib/carbon/factors'
import { FUELS, MATERIALS } from '@/lib/suppliers/calculator'

const KEPT = 'lcapix-supplier'
type Asked = { company: string; supplier: string; item: string; unit: string; from: string; to: string; note: string | null; ends: string; left: number; last: { kind: string; file: string | null; at: string; declined: boolean } | null }
type Read = { figures: Array<{ name: string; value: string; amount: string; unit: string }>; questions: string[]; lines?: Array<{ label: string; kg: string }>; total?: string; units?: string }

const keep = (t: string | null) => { try { if (t) sessionStorage.setItem(KEPT, t); else sessionStorage.removeItem(KEPT) } catch { /* no storage: a reload asks for the link again */ } }

export default function SupplierPage() {
  const [token, setToken] = useState<string | null>(null)
  const [asked, setAsked] = useState<Asked | null>(null)
  const [dead, setDead] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [way, setWay] = useState<'file' | 'calculator'>('file')
  const [read, setRead] = useState<Read | null>(null)

  const post = useCallback(async (url: string, init: RequestInit) => {
    const r = await fetch(url, { method: 'POST', referrerPolicy: 'no-referrer', ...init }).catch(() => { throw new Error('We could not reach LCAPIX. Check your connection and try again.') })
    const j = await r.json().catch(() => ({}))
    if (j.code === 'link_dead') { keep(null); setDead(j.error); return null }
    if (!r.ok) throw new Error(j.error || 'That did not go through. Try again.')
    return j
  }, [])
  const load = useCallback(async (t: string) => {
    setError(null)
    try { const j = await post('/api/supplier/open', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t }) }); if (j) setAsked(j.request) } catch (e: any) { setError(e.message) }
  }, [post])
  useEffect(() => {
    const take = () => {
      let t: string | null = window.location.hash.slice(1)
      if (t) window.history.replaceState(null, '', window.location.pathname)
      else { try { t = sessionStorage.getItem(KEPT) } catch { t = null } }
      keep(t || null); setToken(t || ''); setDead(null); setAsked(null); setRead(null)
      void load(t || '')
    }
    take()
    // A second link opened in the same tab changes only the hash.
    const again = () => { if (window.location.hash.length > 1) take() }
    window.addEventListener('hashchange', again)
    return () => window.removeEventListener('hashchange', again)
  }, [load])

  const sent = (r: Read) => { setRead(r); window.scrollTo(0, 0); void load(token ?? '') }
  if (dead) return (
    <EduAuthShell pane="account">
      <h1 className="edu-h1">This link does not work</h1>
      <p className="edu-sub">{dead}</p>
    </EduAuthShell>
  )
  return (
    <EduAuthShell pane="account">
      <div className="edu-eyebrow">A request from {asked?.company ?? 'a customer'}</div>
      <h1 className="edu-h1">{asked ? `What is the carbon footprint of ${asked.item}?` : 'Opening the request'}</h1>
      {error && !asked ? <ErrorCard title="The request could not be opened" cause={error} onRetry={() => load(token ?? '')} /> : null}
      {asked ? (
        <div style={{ display: 'grid', gap: 18 }}>
          <p className="edu-sub" style={{ margin: 0 }}>{asked.company} buys this from {asked.supplier} and asks for its footprint per {unitWords(asked.unit)}, for {dayWords(asked.from)} to {dayWords(asked.to)}.</p>
          {asked.note ? <Callout tone="info" lead={`${asked.company} says:`}>{asked.note}</Callout> : null}
          <KeyValue rows={[['What happens to it', `People at ${asked.company} see your answer and any file you send. They decide whether to use the figure in their products.`], ['This link works until', dayWords(asked.ends)]]} />
          {read ? <Receipt read={read} company={asked.company} /> : asked.last ? (
            <Callout tone="info">{asked.last.declined ? `${asked.company} did not use your answer of ${dayWords(asked.last.at)}. You can send another.` : `You answered on ${dayWords(asked.last.at)}${asked.last.file ? ` with ${asked.last.file}` : ''}. You can send another if something was wrong.`}</Callout>
          ) : null}
          {asked.left > 0 ? (
            <>
              <div><Segmented label="How to answer" value={way} onChange={(v) => { setWay(v); setRead(null) }} options={[{ value: 'file', label: 'Send a file' }, { value: 'calculator', label: 'Answer a few questions' }]} /></div>
              {way === 'file' ? <SendFile token={token ?? ''} post={post} onSent={sent} /> : <Calculator token={token ?? ''} asked={asked} post={post} onSent={sent} />}
            </>
          ) : <p style={{ margin: 0 }}>This link has taken all the answers it can. Ask {asked.company} for a new one if you need to change something.</p>}
        </div>
      ) : null}
    </EduAuthShell>
  )
}

type Post = (url: string, init: RequestInit) => Promise<any>

function Receipt({ read, company }: { read: Read; company: string }) {
  return (
    <section aria-label="What we read" style={{ border: '1px solid var(--ds-line-strong)', borderRadius: 12, padding: 14, display: 'grid', gap: 10 }}>
      <SavedLine>Sent to {company}</SavedLine>
      {read.figures.map((f, i) => <div key={i}><strong>{figure(f.value)} kg CO2e</strong> {per(f.amount, f.unit)}{read.lines ? null : <span style={{ color: 'var(--ds-text-3)', fontSize: 12 }}> ({f.name})</span>}</div>)}
      {read.lines ? <KeyValue rows={[...read.lines.map((l) => [l.label, `${figure(l.kg)} kg CO2e`] as [string, string]), ['Total', `${figure(read.total!)} kg CO2e, for ${figure(read.units!)} made`]]} /> : null}
      {read.questions.map((q) => <Callout key={q}>{q}</Callout>)}
      {!read.figures.length ? <p style={{ margin: 0 }}>We could not read a figure from the file. {company} has it and will read it.</p> : null}
    </section>
  )
}

function SendFile({ token, post, onSent }: { token: string; post: Post; onSent: (r: Read) => void }) {
  const box = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async () => {
    if (!file) return
    setBusy(true); setError(null)
    try {
      const form = new FormData()
      form.append('token', token); form.append('file', file)
      const r = await post('/api/supplier/answer', { body: form })
      if (r) onSent(r.read)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p style={{ margin: 0 }}>An environmental product declaration, a PACT footprint file, or a spreadsheet with your figure. Up to 10 MB.</p>
      <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
        <span style={{ color: 'var(--ds-text-2)' }}>Your file</span>
        <input ref={box} type="file" accept=".pdf,.json,.xlsx,.xls,.csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} style={{ maxWidth: '100%' }} />
      </label>
      {error ? <ErrorCard title="The file was not sent" cause={error} /> : null}
      <div><Button variant="primary" busy={busy} disabled={!file} disabledReason="Choose a file first" onClick={send}>Send the file</Button></div>
    </div>
  )
}

const EMPTY = { units: '', kwh: '', grid: '', gridFactor: '', gridSource: '', fuel: '', fuelAmount: '', fuelUnit: '', complete: '' }

function Calculator({ token, asked, post, onSent }: { token: string; asked: Asked; post: Post; onSent: (r: Read) => void }) {
  const [step, setStep] = useState(0)
  const [f, setF] = useState(EMPTY)
  const [materials, setMaterials] = useState<Array<{ id: string; kg: string }>>([{ id: '', kg: '' }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof EMPTY) => (v: string) => setF((x) => ({ ...x, [k]: v, ...(k === 'fuel' ? { fuelUnit: FUELS.find((y) => y.id === v)?.units[0] ?? '', fuelAmount: '' } : {}) }))
  useHold(!!f.units)
  const fuel = FUELS.find((x) => x.id === f.fuel), period = `${dayWords(asked.from)} to ${dayWords(asked.to)}`
  const none = Number(f.kwh.replace(/,/g, '')) === 0
  const steps: Array<{ q: string; ready: boolean; body: React.ReactNode }> = [
    { q: `How many ${asked.unit === 'piece' ? 'pieces' : `${unitWords(asked.unit)}s`} of ${asked.item} did you make?`, ready: !!f.units.trim(), body: <TextBox label={`Made from ${period}`} value={f.units} onChange={set('units')} max={30} /> },
    { q: 'How much electricity did making them take?', ready: !!f.kwh.trim(), body: <TextBox label="Kilowatt hours" hint="Only the share that went into this item. Your electricity bill shows kilowatt hours. Put 0 if none." value={f.kwh} onChange={set('kwh')} max={30} /> },
    ...(f.kwh.trim() && !none ? [{ q: 'Where does your electricity come from?', ready: f.grid === 'other' ? !!f.gridFactor.trim() && f.gridSource.trim().length > 4 : !!f.grid, body: (
      <div style={{ display: 'grid', gap: 12 }}>
        <ChooseBox label="Grid region" none="Choose a region" value={f.grid} onChange={set('grid')} options={[...EGRID_2023.map((r) => [r.region, `${r.name} (${r.region})`] as const), ['other', 'Outside the United States, or I have my own figure'] as const]} hint="These are the United States grid regions, as the EPA names them." />
        {f.grid === 'other' ? <><TextBox label="Kilograms of CO2e per kilowatt hour" value={f.gridFactor} onChange={set('gridFactor')} max={30} /><TextBox label="Where that figure is printed" value={f.gridSource} onChange={set('gridSource')} max={300} /></> : null}
      </div>
    ) }] : []),
    { q: 'Which fuel did you burn to make them?', ready: f.fuel === 'none' || (!!fuel && !!f.fuelUnit && !!f.fuelAmount.trim()), body: (
      <div style={{ display: 'grid', gap: 12 }}>
        <ChooseBox label="Fuel" none="Choose one" value={f.fuel} onChange={set('fuel')} options={[...FUELS.map((x) => [x.id, x.label] as const), ['none', 'None'] as const]} />
        {fuel ? <><TextBox label="How much, for this item" value={f.fuelAmount} onChange={set('fuelAmount')} max={30} /><ChooseBox label="Unit on the bill" value={f.fuelUnit} onChange={set('fuelUnit')} options={fuel.units.map((u) => [u, u === 'gal' ? 'gallon' : u] as const)} /></> : null}
      </div>
    ) },
    { q: 'What materials went into them?', ready: materials.every((m) => (!m.id && !m.kg.trim()) || (!!m.id && !!m.kg.trim())), body: (
      <div style={{ display: 'grid', gap: 12 }}>
        {materials.map((m, i) => (
          <div key={i} role="group" aria-label={`Material ${i + 1}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gap: 12 }}>
            <ChooseBox label={`Material ${i + 1}`} none="Choose a material" value={m.id} onChange={(v) => setMaterials((x) => x.map((y, j) => (j === i ? { ...y, id: v } : y)))} options={MATERIALS.map((x) => [x.id, x.label] as const)} />
            <TextBox label={`Kilograms of material ${i + 1}`} value={m.kg} onChange={(v) => setMaterials((x) => x.map((y, j) => (j === i ? { ...y, kg: v } : y)))} max={30} />
          </div>
        ))}
        <div><Button size="small" disabled={materials.length >= 20} onClick={() => setMaterials((x) => [...x, { id: '', kg: '' }])}>Add a material</Button></div>
        <p style={{ margin: 0, fontSize: 13 }}>Count what you bought, scrap included. Leave this empty if none of them fits.</p>
      </div>
    ) },
    { q: 'Is that everything?', ready: !!f.complete, body: (
      <ChooseBox label="Every fuel and every material is listed" none="Choose one" value={f.complete} onChange={set('complete')} options={[['yes', 'Yes, all of them'], ['no', 'No, something is missing']]} hint={`If something is missing, ${asked.company} is told that the figure is only part of the footprint.`} />
    ) },
  ]
  const at = Math.min(step, steps.length - 1), s = steps[at], last = at === steps.length - 1
  const send = async () => {
    setBusy(true); setError(null)
    try {
      const calculator = { ...f, ...(none ? { grid: '' } : {}), materials: materials.filter((m) => m.id), complete: f.complete === 'yes' }
      const r = await post('/api/supplier/answer', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, calculator }) })
      if (r) { setF(EMPTY); setMaterials([{ id: '', kg: '' }]); setStep(0); onSent(r.read) }
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <section aria-label="A few questions" style={{ display: 'grid', gap: 14 }}>
      <div style={{ fontSize: 12, color: 'var(--ds-text-3)' }} aria-live="polite">Question {at + 1} of {steps.length}</div>
      <h2 style={{ fontSize: 18, margin: 0 }}>{s.q}</h2>
      {s.body}
      {error ? <ErrorCard title="Your answer was not sent" cause={error} /> : null}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {at > 0 ? <Button onClick={() => { setError(null); setStep(at - 1) }}>Back</Button> : null}
        {last ? <Button variant="primary" busy={busy} disabled={!s.ready} disabledReason="Answer this first" onClick={send}>Send my answers</Button> : <Button variant="primary" disabled={!s.ready} disabledReason="Answer this first" onClick={() => setStep(at + 1)}>Next question</Button>}
      </div>
    </section>
  )
}
