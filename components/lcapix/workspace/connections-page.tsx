'use client'

// Settings: Connections (R10). Partner systems that exchange footprints with this company by the PACT standard, the
// footprints shared with them, and what they asked for. Owner and admin only. A new connection's secret is shown once.

import { useState } from 'react'
import { Button, Callout, ConfirmDialog, EmptyState, ErrorCard, SavedLine } from '@/components/lcapix/ds'
import { Beside, ChooseBox, CopyLine, dayWords, figure, per, SideCard, TextBox, useHold } from './side-form'
import { Pad, Problem, Question, Section, Table, useWs, ws } from './ws'

const PACT_UNITS: Record<string, string> = { kilogram: 'kg', liter: 'L', 'cubic meter': 'm3', 'kilowatt hour': 'kWh', piece: 'piece' }

export function ConnectionsPage() {
  const { data, error, reload } = useWs('/connections')
  const [side, setSide] = useState<{ kind: 'connect' | 'share' } | { kind: 'catena'; id: number; product: string } | null>(null)
  const [ask, setAsk] = useState<{ path: string; title: string; verb: string; what: string; done: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const end = async () => {
    if (!ask) return
    setBusy(true); setProblem(null)
    try { await ws.post(ask.path); setSaved(ask.done); reload() } catch (e: any) { setProblem(e.message) } finally { setBusy(false); setAsk(null) }
  }
  const live = (data?.clients ?? []).filter((c: any) => !c.ended), shared = (data?.shared ?? []).filter((s: any) => !s.ended)
  return (
    <>
      <Question q="Which partners exchange footprints with you?" actions={data ? <Button variant="primary" onClick={() => setSide({ kind: 'connect' })}>Connect a partner</Button> : undefined} />
      <Pad>
        {error ? <ErrorCard title="The connections could not be opened" cause={error} onRetry={reload} /> : null}
        {!data && !error ? <p role="status">Loading…</p> : null}
        <Problem error={problem} onClose={() => setProblem(null)} />
        {saved ? <SavedLine>{saved}</SavedLine> : null}
        {data ? (
          <Beside side={side?.kind === 'connect' ? <Connect address={data.address} onClose={() => setSide(null)} onDone={reload} /> : side?.kind === 'share' ? <Share products={data.products} clients={live} onClose={() => setSide(null)} onDone={(w) => { setSaved(w); reload(); setSide(null) }} />
            : side?.kind === 'catena' ? <Catena key={side.id} id={side.id} product={side.product} onClose={() => setSide(null)} /> : null}>
            <Section title="Connected systems" flush>
              {live.length ? (
                <Table head={['Partner', 'Client id we gave them', 'Their address', 'Last signed in', '']} rows={live.map((c: any) => [
                  c.name, <span key="k" style={{ overflowWrap: 'anywhere' }}>{c.key}</span>, c.address ?? 'not given', c.lastUsed ? dayWords(c.lastUsed) : 'never',
                  <Button key="e" size="small" variant="danger-quiet" aria-label={`End the connection with ${c.name}`} onClick={() => setAsk({ path: `/connections/clients/${c.id}/end`, title: `End the connection with ${c.name}?`, verb: 'End the connection', what: 'Their system can no longer read anything here, starting now. This cannot be undone: a new connection has a new client id and secret.', done: `The connection with ${c.name} has ended.` })}>End it</Button>,
                ])} />
              ) : <EmptyState line="No partner system is connected. A connection lets a customer's or supplier's system exchange footprints with yours." />}
            </Section>
            <Section title="Footprints you share" aside={<Button size="small" disabled={!data.products.length} disabledReason="Build a product first" onClick={() => setSide({ kind: 'share' })}>Share a footprint</Button>} flush>
              {shared.length ? (
                <Table head={['Product', 'Footprint', 'Shared with', 'Since', '']} rows={shared.map((s: any) => [
                  s.product, `${figure(s.value)} kg CO2e ${per(s.amount, PACT_UNITS[s.unit] ?? s.unit)}`, s.to ?? 'Every connected partner', dayWords(s.at),
                  <span key="v" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <Button size="small" aria-label={`Save the PACT file of ${s.product}`} onClick={() => ws.get(`/connections/shared/${s.id}`).then((d) => ws.saveJson(d, `footprint-${s.footprintId}.json`)).catch((e) => setProblem(e.message))}>Save the PACT file</Button>
                    <Button size="small" aria-label={`Make the Catena-X file of ${s.product}`} onClick={() => setSide({ kind: 'catena', id: s.id, product: s.product })}>Make a Catena-X file</Button>
                    <Button size="small" variant="danger-quiet" aria-label={`Stop sharing ${s.product}`} onClick={() => setAsk({ path: `/connections/shared/${s.id}/end`, title: `Stop sharing ${s.product}?`, verb: 'Stop sharing', what: 'Partners can no longer read it here. A copy they already took stays with them.', done: `${s.product} is no longer shared.` })}>Stop sharing</Button>
                  </span>,
                ])} />
              ) : <EmptyState line="Nothing is shared. A partner reads only the footprints you share with it, as they were on the day you shared them." />}
            </Section>
            {data.received.length ? (
              <Section title="What partners asked for" flush>
                <Table head={['Partner', 'Products', 'Asked on', 'Answer']} rows={data.received.map((r: any) => [
                  r.from, <span key="p" style={{ overflowWrap: 'anywhere' }}>{r.products.join(', ') || 'any'}</span>, dayWords(r.at),
                  r.refusal ?? (r.outcome === 'fulfilled' ? 'Sent the footprint' : r.outcome === 'rejected' ? 'Said you share none for it' : 'Not sent yet'),
                ])} />
              </Section>
            ) : null}
          </Beside>
        ) : null}
        <ConfirmDialog open={ask != null} busy={busy} title={ask?.title ?? ''} consequence={ask?.what ?? ''} confirmLabel={ask?.verb ?? ''} onConfirm={end} onCancel={() => setAsk(null)} />
      </Pad>
    </>
  )
}

function Connect({ address, onClose, onDone }: { address: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', address: '', signIn: '', theirId: '', theirSecret: '' })
  const [made, setMade] = useState<{ key: string; secret: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }))
  useHold(!made && Object.values(f).some(Boolean))
  const make = async () => {
    setBusy(true); setError(null)
    try { setMade(await ws.post('/connections/clients', f)); onDone() } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  if (made) return (
    <SideCard title={`Give these to ${f.name}`} onClose={onClose}>
      <CopyLine label="Your address" value={address} verb="Copy the address" />
      <CopyLine label="Client id" value={made.key} verb="Copy the client id" />
      <CopyLine label="Secret" value={made.secret} verb="Copy the secret" />
      <Callout>The secret is shown only now. Send it to the partner in a safe way. If it is lost, end this connection and make a new one.</Callout>
    </SideCard>
  )
  return (
    <SideCard title="Connect a partner" onClose={onClose}>
      <Problem error={error} />
      <TextBox label="Partner's name" value={f.name} onChange={set('name')} max={120} />
      <p style={{ margin: 0, fontSize: 13 }}>To read footprints from them, or answer their requests, fill in what they gave you. Leave it empty if they only read yours.</p>
      <TextBox label="Their address" value={f.address} onChange={set('address')} placeholder="https://" />
      <TextBox label="Their sign-in address, if it is another" value={f.signIn} onChange={set('signIn')} placeholder="https://" />
      <TextBox label="Client id they gave you" value={f.theirId} onChange={set('theirId')} max={255} />
      <TextBox label="Secret they gave you" type="password" auto="new-password" value={f.theirSecret} onChange={set('theirSecret')} />
      <div><Button variant="primary" busy={busy} disabled={!f.name.trim()} disabledReason="Name the partner first" onClick={make}>Make the connection</Button></div>
    </SideCard>
  )
}

const STATE_BOXES: Record<string, { label: string; hint?: string; options?: Array<[string, string]> }> = {
  fossilCarbonContent: { label: 'Fossil carbon in one product, in kilograms', hint: 'The carbon in plastics and other oil-based parts. Metal has none.' },
  ipccCharacterizationFactors: { label: 'Climate report the figures follow', options: [['AR6', 'IPCC AR6, the latest'], ['AR5', 'IPCC AR5']] },
  crossSectoralStandards: { label: 'Standard you followed', options: [['ISO14067', 'ISO 14067'], ['GHGP-Product', 'GHG Protocol product standard'], ['PACT-3.0', 'PACT methodology 3.0'], ['ISO14040-44', 'ISO 14040 and 14044']] },
  exemptedWhy: { label: 'Why some inputs are left out' },
  productCode: { label: 'Code your customer knows the product by' },
}

function Share({ products, clients, onClose, onDone }: { products: Array<{ id: string; name: string }>; clients: any[]; onClose: () => void; onDone: (words: string) => void }) {
  const [productId, setProductId] = useState(products.length === 1 ? products[0].id : '')
  const [clientId, setClientId] = useState('')
  const [f, setF] = useState<Record<string, string>>({})
  const [needs, setNeeds] = useState<Array<{ field: string; why: string }>>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useHold(Object.values(f).some(Boolean))
  const boxes = Object.keys(STATE_BOXES).filter((k) => needs.some((n) => n.field === k) || f[k])
  const stops = needs.filter((n) => !STATE_BOXES[n.field])
  const share = async () => {
    setBusy(true); setError(null)
    const list = (k: string) => (f[k] ? { [k]: [f[k]] } : {}), one = (k: string) => (f[k]?.trim() ? { [k]: f[k].trim() } : {})
    try {
      const r = await ws.post('/connections/shared', { productId, clientId: clientId || null, stated: { ...one('fossilCarbonContent'), ...list('ipccCharacterizationFactors'), ...list('crossSectoralStandards'), ...one('exemptedWhy'), ...one('productCode') } })
      if (r.shared) onDone(`${products.find((p) => p.id === productId)?.name} is shared.`)
      else setNeeds(r.needs)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <SideCard title="Share a footprint" onClose={onClose}>
      <Problem error={error} />
      <ChooseBox label="Product" none="Choose a product" value={productId} onChange={(v) => { setProductId(v); setNeeds([]) }} options={products.map((p) => [p.id, p.name])} />
      <ChooseBox label="Share with" none="Every connected partner" value={clientId} onChange={setClientId} options={clients.map((c) => [String(c.id), c.name])} />
      {stops.length ? <Callout lead="This product is not ready to share."><span>{stops.map((n) => <span key={n.field} style={{ display: 'block' }}>{n.why.charAt(0).toUpperCase() + n.why.slice(1)}.</span>)}</span></Callout> : null}
      {boxes.length ? <p style={{ margin: 0, fontSize: 13 }}>Only you can say these. They are written into the footprint.</p> : null}
      {boxes.map((k) => {
        const b = STATE_BOXES[k], set = (v: string) => setF((x) => ({ ...x, [k]: v }))
        return b.options ? <ChooseBox key={k} label={b.label} none="Choose one" value={f[k] ?? ''} onChange={set} options={b.options} /> : <TextBox key={k} label={b.label} hint={b.hint} value={f[k] ?? ''} onChange={set} />
      })}
      <div><Button variant="primary" busy={busy} disabled={!productId || (needs.length > 0 && boxes.some((k) => !f[k]?.trim()))} disabledReason={productId ? 'Answer each question first' : 'Choose a product first'} onClick={share}>{needs.length ? 'Share this footprint' : 'Check and share'}</Button></div>
    </SideCard>
  )
}

const CATENA_BOXES: Record<string, string> = {
  bpnl: 'Your Catena-X business partner number', sectorRule: 'Product or sector rules you followed', wasteIncineration: 'Burning waste is counted by', massBalancing: 'Mass balancing credits are used', validUntil: 'Footprint is valid until',
  region: 'Part of the world it is made in', carbonCapture: 'Captured and stored carbon is counted',
}

function Catena({ id, product, onClose }: { id: number; product: string; onClose: () => void }) {
  const [f, setF] = useState<Record<string, string>>({})
  const [out, setOut] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async () => {
    setBusy(true); setError(null)
    try {
      const yesNo = (k: string) => (f[k] ? { [k]: f[k] === 'yes' } : {})
      const r = await ws.post(`/connections/shared/${id}/catena-x`, { bpnl: f.bpnl, sectorRule: f.sectorRule, wasteIncineration: f.wasteIncineration, validUntil: f.validUntil, region: f.region, ...yesNo('massBalancing'), ...yesNo('carbonCapture') })
      setOut({ ...r, asked: [...(out?.asked ?? []), ...r.needs].filter((n: any, i: number, all: any[]) => all.findIndex((m) => m.field === n.field) === i) })
      if (r.file) {
        const url = URL.createObjectURL(new Blob([r.file], { type: 'application/json' }))
        const a = document.createElement('a'); a.href = url; a.download = `catena-x-footprint-${id}.json`; a.click()
        setTimeout(() => URL.revokeObjectURL(url), 60000)
      }
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  const asked: any[] = out?.asked ?? []
  return (
    <SideCard title={`Catena-X file of ${product}`} onClose={onClose}>
      <Problem error={error} />
      <p style={{ margin: 0, fontSize: 13 }}>A file in the Catena-X format, version 10. You hand it over yourself: this does not join the Catena-X network.</p>
      {asked.map((n) => {
        const set = (v: string) => setF((x) => ({ ...x, [n.field]: v }))
        return n.choices ? <ChooseBox key={n.field} label={CATENA_BOXES[n.field]} hint={n.why} none="Choose one" value={f[n.field] ?? ''} onChange={set} options={n.choices.map((c: string) => [c, c.charAt(0).toUpperCase() + c.slice(1)])} />
          : <TextBox key={n.field} label={CATENA_BOXES[n.field]} hint={out.needs.find((m: any) => m.field === n.field)?.why ?? n.why} type={n.field === 'validUntil' ? 'date' : 'text'} value={f[n.field] ?? ''} onChange={set} max={300} />
      })}
      {(out?.errors ?? []).map((e: string) => <Callout key={e}>{e}</Callout>)}
      {(out?.notes ?? []).map((e: string) => <Callout key={e} tone="info">{e}</Callout>)}
      {out?.file ? <SavedLine>The file is saved, and it follows the published format.</SavedLine> : null}
      <div><Button variant="primary" busy={busy} disabled={asked.some((n) => !f[n.field]?.trim())} disabledReason="Answer each question first" onClick={send}>{asked.length ? 'Save the file' : 'Start'}</Button></div>
    </SideCard>
  )
}
