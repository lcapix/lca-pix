'use client'

// Library: Suppliers (R10). Ask a supplier for a footprint by a link the person sends themselves; read what comes back;
// use one figure of it, or decline it. An answer is a proposal (drawn dashed) until it is used.

import { useEffect, useMemo, useState } from 'react'
import { Button, Callout, ConfirmDialog, EmptyState, ErrorCard, KeyValue, SavedLine } from '@/components/lcapix/ds'
import { Beside, ChooseBox, CopyLine, dayWords, figure, per, SideCard, TextBox, UNIT_WORDS, useHold } from './side-form'
import { Pad, Panel, Problem, Question, Table, useWs, Why, ws } from './ws'

const STATE: Record<string, string> = { made: 'Link made', opened: 'Opened', answered: 'Answered, waiting for you', accepted: 'Accepted', withdrawn: 'Withdrawn', ended: 'Link ended' }
const KIND: Record<string, string> = { pact: 'PACT footprint', epd: 'Product declaration', spreadsheet: 'Spreadsheet', calculator: 'Short calculator', other: 'File' }
const BOUNDARY: Record<string, string> = { 'cradle-to-gate': 'Up to the supplier\'s gate', 'cradle-to-grave': 'The whole life, use and disposal too', partial: 'Only part: the supplier did not list everything' }
const DAYS = [['14', '14 days'], ['30', '30 days'], ['60', '60 days'], ['90', '90 days']] as const
const linkOf = (token: string) => `${window.location.origin}/supplier#${token}`

export function SuppliersPage() {
  const { data, error, reload } = useWs('/suppliers')
  const [open, setOpen] = useState<'ask' | number | null>(null)
  const [item, setItem] = useState('')
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    if (q.get('item')) { setItem(q.get('item')!); setOpen('ask') } else if (/^\d+$/.test(q.get('request') ?? '')) setOpen(Number(q.get('request')))
  }, [])
  const requests: any[] = data?.requests ?? []
  const waiting = requests.filter((r) => r.state === 'answered').length
  return (
    <>
      <Question q="Which suppliers have answered?" actions={<Button variant="primary" onClick={() => { setItem(''); setOpen('ask') }}>Ask a supplier</Button>}>
        {!data ? null : !requests.length ? null : waiting ? `${waiting} ${waiting === 1 ? 'answer waits' : 'answers wait'} for you.` : 'No answer is waiting for you.'}
      </Question>
      <Pad>
        {error ? <ErrorCard title="The suppliers could not be opened" cause={error} onRetry={reload} /> : null}
        {!data && !error ? <p role="status">Loading…</p> : null}
        {data ? (
          <Beside side={open === 'ask' ? <Ask key={item} items={data.items} item={item} onClose={() => setOpen(null)} onAsked={reload} /> : open ? <Detail key={open} id={open} systems={data.systems} onClose={() => setOpen(null)} onChanged={reload} /> : null}>
            {requests.length ? (
              <Panel>
                <Table
                  head={['Supplier', 'Item', 'Period', 'Where it stands', 'Link works until']}
                  rows={requests.map((r) => [
                    <button key="s" type="button" className="ds-link" style={{ textAlign: 'left' }} onClick={() => setOpen(r.id)}>{r.supplier}</button>, r.item, `${dayWords(r.from)} to ${dayWords(r.to)}`,
                    r.state === 'answered' ? <strong key="w">{STATE[r.state]}</strong> : STATE[r.state], r.linkWorks ? dayWords(r.ends) : 'It no longer works',
                  ])}
                />
              </Panel>
            ) : <EmptyState line="You have not asked a supplier yet. Their own figure replaces an industry average in your products." action={open === 'ask' ? undefined : <Button onClick={() => setOpen('ask')}>Ask a supplier</Button>} />}
          </Beside>
        ) : null}
      </Pad>
    </>
  )
}

function Ask({ items, item, onClose, onAsked }: { items: any[]; item: string; onClose: () => void; onAsked: () => void }) {
  const last = new Date().getUTCFullYear() - 1
  const first = items.find((i) => i.id === item)
  const [f, setF] = useState({ itemId: first ? item : '', supplier: '', unit: first?.unit ?? '', from: `${last}-01-01`, to: `${last}-12-31`, note: '', days: '30' })
  const [link, setLink] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v, ...(k === 'itemId' ? { unit: items.find((i) => i.id === v)?.unit ?? '' } : {}) }))
  useHold(!link && !!(f.supplier || f.note))
  const chosen = items.find((i) => i.id === f.itemId)
  const units = useMemo(() => { const u = Object.entries(UNIT_WORDS); return f.unit && !UNIT_WORDS[f.unit] ? [[f.unit, f.unit] as [string, string], ...u] : u }, [f.unit])
  const make = async () => {
    setBusy(true); setError(null)
    try { setLink(linkOf((await ws.post('/suppliers/requests', { ...f, days: Number(f.days) })).token)); onAsked() } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  if (link) return (
    <SideCard title="Send this link to the supplier" onClose={onClose}>
      <CopyLine label={`Link for ${f.supplier}`} value={link} verb="Copy the link" />
      <Callout tone="info">LCAPIX emails nobody: send the link yourself. It is shown only now. If you lose it, open the request and make a new one.</Callout>
    </SideCard>
  )
  return (
    <SideCard title="Ask a supplier" onClose={onClose}>
      <Problem error={error} />
      {items.length ? <ChooseBox label="Item you buy" none="Choose an item" value={f.itemId} onChange={set('itemId')} options={items.map((i) => [i.id, i.name])} hint={chosen ? (chosen.now ? `Now ${figure(chosen.now.value)} kg CO2e per ${chosen.now.per}, from ${chosen.now.from}` : 'It has no figure now, so it is not counted.') : undefined} />
        : <Callout>There is no bought item yet. Add one in the Library, or build a product with its parts.</Callout>}
      <TextBox label="Supplier's name" value={f.supplier} onChange={set('supplier')} max={200} />
      <ChooseBox label="Figure per" none="Choose a unit" value={f.unit} onChange={set('unit')} options={units} />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <TextBox label="Period from" type="date" value={f.from} onChange={set('from')} />
        <TextBox label="Period to" type="date" value={f.to} onChange={set('to')} />
      </div>
      <TextBox label="Note for the supplier (optional)" value={f.note} onChange={set('note')} max={1000} />
      <ChooseBox label="The link works for" value={f.days} onChange={set('days')} options={DAYS} />
      <div><Button variant="primary" busy={busy} disabled={!f.itemId || !f.supplier.trim() || !f.unit} disabledReason="Choose the item and unit, and name the supplier" onClick={make}>Make the link</Button></div>
    </SideCard>
  )
}

function Detail({ id, systems, onClose, onChanged }: { id: number; systems: Array<{ id: number; name: string }>; onClose: () => void; onChanged: () => void }) {
  const { data, error, reload } = useWs(`/suppliers/requests/${id}`)
  const [link, setLink] = useState<string | null>(null)
  const [asking, setAsking] = useState<'withdraw' | 'link' | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const done = (words: string) => { setSaved(words); reload(); onChanged() }
  if (!data) return <SideCard title="Request" onClose={onClose}>{error ? <ErrorCard title="The request could not be opened" cause={error} onRetry={reload} /> : <p role="status">Loading…</p>}</SideCard>
  const r = data.request, live = r.state !== 'accepted' && r.state !== 'withdrawn'
  const act = async () => {
    setBusy(true); setProblem(null)
    try {
      if (asking === 'withdraw') { await ws.post(`/suppliers/requests/${id}/withdraw`); setLink(null); done('Withdrawn. The link no longer works.') }
      else { setLink(linkOf((await ws.post(`/suppliers/requests/${id}/link`, { days: 30 })).token)); done('New link made. The old one no longer works.') }
      setAsking(null)
    } catch (e: any) { setProblem(e.message); setAsking(null) } finally { setBusy(false) }
  }
  return (
    <SideCard key="open" title={`${r.supplier}: ${r.item}`} onClose={onClose}>
      <KeyValue rows={[['Where it stands', STATE[r.state]], ['Period', `${dayWords(r.from)} to ${dayWords(r.to)}`], ['Figure per', per('1', r.unit).slice(4)], ['Link works until', r.linkWorks ? dayWords(r.ends) : 'It no longer works'], ...(r.note ? [['Your note', r.note] as [string, string]] : [])]} />
      <Problem error={problem} />
      {saved ? <SavedLine>{saved}</SavedLine> : null}
      {link ? <><CopyLine label={`New link for ${r.supplier}`} value={link} verb="Copy the link" /><p style={{ fontSize: 12, margin: 0 }}>Send it yourself. It is shown only now, and works for 30 days.</p></> : null}
      {data.replies.length ? data.replies.map((x: any) => <Reply key={x.id} reply={x} request={r} live={live} onDone={done} />) : <p style={{ margin: 0 }}>The supplier has not answered yet.</p>}
      {live && systems.length ? <Fetch id={id} systems={systems} onDone={done} /> : null}
      {live ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button size="small" onClick={() => setAsking('link')}>Make a new link</Button>
          <Button size="small" variant="danger-quiet" onClick={() => setAsking('withdraw')}>Withdraw the request</Button>
        </div>
      ) : null}
      <ConfirmDialog open={asking != null} busy={busy} danger={asking === 'withdraw'} title={asking === 'withdraw' ? 'Withdraw this request?' : 'Make a new link?'} confirmLabel={asking === 'withdraw' ? 'Withdraw the request' : 'Make a new link'}
        consequence={asking === 'withdraw' ? `${r.supplier} can no longer open the link or answer. Answers already here stay, but cannot be used.` : 'The link you sent before stops working at once.'} onConfirm={act} onCancel={() => setAsking(null)} />
    </SideCard>
  )
}

function Fetch({ id, systems, onDone }: { id: number; systems: Array<{ id: number; name: string }>; onDone: (words: string) => void }) {
  const [clientId, setClientId] = useState(String(systems[0].id))
  const [productId, setProductId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const get = async () => {
    setBusy(true); setError(null)
    try {
      const n = (await ws.post(`/suppliers/requests/${id}/fetch`, { clientId: Number(clientId), productId })).found
      if (n) { setProductId(''); onDone('The footprint is here. Look at it before you use it.') } else setError('That system shares no footprint for this product with you.')
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Why label="Get it from a connected system" id="supplier-fetch">
      <div style={{ display: 'grid', gap: 12 }}>
        <Problem error={error} />
        <ChooseBox label="Connected system" value={clientId} onChange={setClientId} options={systems.map((s) => [String(s.id), s.name])} />
        <TextBox label="Product id the supplier uses" value={productId} onChange={setProductId} />
        <div><Button size="small" busy={busy} disabled={!productId.trim()} disabledReason="Give the product id first" onClick={get}>Get the footprint</Button></div>
      </div>
    </Why>
  )
}

function Reply({ reply: x, request: r, live, onDone }: { reply: any; request: any; live: boolean; onDone: (words: string) => void }) {
  const open = live && !x.decision
  const [pick, setPick] = useState(x.figures.length === 1 ? '0' : x.figures.length ? '' : 'typed')
  const [f, setF] = useState({ value: '', amount: '1', unit: r.unit as string, boundary: '', year: String(x.to ?? x.issued ?? r.to).slice(0, 4), geography: x.geography ?? '' })
  const [busy, setBusy] = useState<'use' | 'decline' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF((o) => ({ ...o, [k]: v }))
  useHold(open && !!f.value)
  const name = KIND[x.kind] ?? 'File'
  const go = async (what: 'use' | 'decline') => {
    setBusy(what); setError(null)
    try {
      if (what === 'use') {
        const { value, amount, unit, ...rest } = f
        await ws.post(`/suppliers/answers/${x.id}/accept`, { ...rest, ...(pick === 'typed' ? { value, amount, unit } : { figure: Number(pick) }) })
        onDone(`${r.item} now uses this figure in every product that has it.`)
      } else { await ws.post(`/suppliers/answers/${x.id}/decline`, {}); onDone('Declined. The supplier can send another answer while the link works.') }
    } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }
  return (
    <section aria-label={`Answer of ${dayWords(x.at)}`} style={{ border: `1px ${x.decision === 'accepted' ? 'solid' : 'dashed'} var(--ds-line-strong)`, borderRadius: 12, padding: 14, display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <strong>{name}</strong><span>{x.decision === 'accepted' ? 'Accepted' : x.decision === 'declined' ? 'Declined' : 'Waiting for you'}, {dayWords(x.at)}</span>
      </div>
      {x.file ? <div><button type="button" className="ds-link" style={{ overflowWrap: 'anywhere', textAlign: 'left' }} onClick={() => ws.download(`/suppliers/answers/${x.id}/file`, x.file).catch((e) => setError(e.message))}>Save {x.file}</button></div> : null}
      {x.validTo && x.validTo < new Date().toISOString().slice(0, 10) ? <Callout>This stopped being valid on {dayWords(x.validTo)}. Ask the supplier if there is a newer one.</Callout> : null}
      {x.questions.map((q: string) => <Callout key={q}>{q}</Callout>)}
      {x.decided ? <div><strong>{figure(x.decided.value)} kg CO2e</strong> {per(x.decided.amount, x.decided.unit)}</div> : null}
      {!x.decision && (x.figures.length || open) ? (
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 8 }}>
          <legend style={{ padding: 0, fontSize: 13, color: 'var(--ds-text-2)' }}>Figure</legend>
          {x.figures.map((g: any, i: number) => (
            <label key={i} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
              {open ? <input type="radio" name={`figure-${x.id}`} checked={pick === String(i)} onChange={() => setPick(String(i))} /> : null}
              <span><strong>{figure(g.value)} kg CO2e</strong> {per(g.amount, g.unit)} <span style={{ color: 'var(--ds-text-3)', fontSize: 12 }}>({g.name}, {g.ref})</span></span>
            </label>
          ))}
          {open && x.kind !== 'calculator' ? (
            <label style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}><input type="radio" name={`figure-${x.id}`} checked={pick === 'typed'} onChange={() => setPick('typed')} /><span>Type the figure from the file</span></label>
          ) : null}
        </fieldset>
      ) : null}
      <KeyValue rows={[
        ['Covers', BOUNDARY[x.boundary] ?? 'not known until you read the file'], ...(x.product ? [['Product', x.product] as [string, string]] : []), ...(x.from || x.to ? [['Period', `${dayWords(x.from)} to ${dayWords(x.to)}`] as [string, string]] : []),
        ...(x.validTo ? [['Valid until', dayWords(x.validTo)] as [string, string]] : []), ...(x.kind === 'pact' || x.primaryShare ? [['Primary data', x.primaryShare ? `${figure(x.primaryShare)}%` : 'not known'] as [string, string]] : []),
      ]} />
      {x.calc ? (
        <Why label="What the supplier entered">
          <KeyValue rows={[
            ['Made in the period', `${figure(x.calc.units)}`], ['Electricity', `${figure(x.calc.kwh)} kWh`], ...(x.calc.gridFactor ? [['Per kWh', `${figure(x.calc.gridFactor)} kg CO2e, ${x.calc.gridSource}`] as [string, string]] : []),
            ['Fuel', x.calc.fuel ? `${figure(x.calc.fuelAmount)} ${x.calc.fuelUnit}, at ${figure(x.calc.fuelFactor)} kg CO2e each` : 'none'],
            ...x.calc.materials.map((m: any) => [m.label, `${figure(m.kg)} kg, at ${figure(m.factor)} kg CO2e each`] as [string, string]),
          ]} />
        </Why>
      ) : null}
      {open ? (
        <>
          <Problem error={error} />
          {pick === 'typed' ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 12 }}>
              <TextBox label="Kilograms of CO2e" value={f.value} onChange={set('value')} max={30} />
              <TextBox label="For this many" value={f.amount} onChange={set('amount')} max={30} />
              <ChooseBox label="Unit" value={f.unit} onChange={set('unit')} options={UNIT_WORDS[f.unit] ? Object.entries(UNIT_WORDS) : [[f.unit, f.unit], ...Object.entries(UNIT_WORDS)]} />
            </div>
          ) : null}
          {!x.boundary || pick === 'typed' ? <ChooseBox label="Which stages does the figure cover?" none="Read the file, then choose" value={f.boundary} onChange={set('boundary')} options={[['cradle-to-gate', BOUNDARY['cradle-to-gate']], ['cradle-to-grave', BOUNDARY['cradle-to-grave']]]} /> : null}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12 }}>
            <TextBox label="Year of the data" value={f.year} onChange={set('year')} max={4} />
            <TextBox label="Where it was made" value={f.geography} onChange={set('geography')} max={60} />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="primary" size="small" busy={busy === 'use'} disabled={!!busy || !pick || !f.geography.trim() || (pick === 'typed' && !f.value.trim()) || ((!x.boundary || pick === 'typed') && !f.boundary)} disabledReason={busy ? undefined : !pick ? 'Choose a figure first' : pick === 'typed' && !f.value.trim() ? 'Type the figure first' : (!x.boundary || pick === 'typed') && !f.boundary ? 'Say which stages it covers' : 'Say where it was made'} onClick={() => go('use')}>Use this figure</Button>
            <Button size="small" busy={busy === 'decline'} disabled={!!busy} onClick={() => go('decline')}>Decline it</Button>
          </div>
        </>
      ) : null}
    </section>
  )
}
