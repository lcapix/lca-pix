'use client'

// Library: Public prices (plan 08 P4). V2's public-data lookups (EIA energy prices, metal prices, BLS wages), each
// answer shown with its source and date, and usable as the rate of a Library item (a new version of every product
// that uses it, with that source). With no live key the routes answer EIA's or the rate book's published reference,
// and say so in the source.

import { useEffect, useState } from 'react'
import { Button, ErrorCard, SavedLine } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { Question, ws } from './ws'
import PURCHASES from '@/lib/integrations/purchase-prices-2023.json'

interface Rate { rateValue: number; unit: string; source: string; effectiveDate: string; published?: { year: number; url: string } }
interface LibItem { id: string; name: string; category: string }

const METALS: Array<[string, string]> = [['ALU', 'Aluminium'], ['XCU', 'Copper'], ['ZNC', 'Zinc'], ['NIK', 'Nickel'], ['LEA', 'Lead'], ['TIN', 'Tin'], ['STL', 'Steel']]
const noEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault() }

async function lookup(url: string, body: unknown): Promise<Rate> {
  const r = await apiRequest(url, { method: 'POST', body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error ?? `no answer (${r.status})`)
  return j.rate as Rate
}

function Answer({ rate, items }: { rate: Rate; items: LibItem[] }) {
  const [itemId, setItemId] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const per = rate.unit.includes('/') ? rate.unit.split('/').pop()!.trim() : rate.unit
  const use = async () => {
    setError(null); setSaved(null)
    try {
      const r = await ws.post('/library/price', { itemId, value: String(rate.rateValue), perUnit: per, source: rate.source, validFrom: /^\d{4}-\d{2}-\d{2}$/.test(rate.effectiveDate) ? rate.effectiveDate : undefined, ...(rate.published ? { sourceKind: 'published', year: rate.published.year, url: rate.published.url } : {}) })
      setSaved(`${items.find((i) => i.id === itemId)?.name}: ${rate.rateValue} per ${per}; ${r.products.length} ${r.products.length === 1 ? 'product' : 'products'} took it in a new version`)
    } catch (e: any) { setError(e.message) }
  }
  return (
    <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
      {/* Shown to 4 places (no float noise); the rate kept, if used, is the one answered. */}
      <div><strong>{rate.rateValue.toLocaleString('en-US', Math.abs(rate.rateValue) >= 1 ? { maximumFractionDigits: 4 } : { maximumSignificantDigits: 4 })} {rate.unit}</strong> <span style={{ color: 'var(--ds-text-3)' }}>({rate.source}, from {rate.effectiveDate})</span></div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <label>Use as the rate of{' '}
          <select className="ds-input" value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="">a Library item or a bought part…</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </label>
        <Button size="small" disabledReason={itemId ? undefined : 'Choose the Library item first'} onClick={use}>Save as its rate</Button>
        {saved ? <SavedLine>{saved}</SavedLine> : null}
        {error ? <span role="alert" style={{ color: 'var(--ds-red, #b42318)' }}>{error}</span> : null}
      </div>
    </div>
  )
}

function Lookup({ title, children, run, items }: { title: string; children: React.ReactNode; run: () => Promise<Rate>; items: LibItem[] }) {
  const [rate, setRate] = useState<Rate | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const go = async () => { setBusy(true); setError(null); setRate(null); try { setRate(await run()) } catch (e: any) { setError(e.message) } finally { setBusy(false) } }
  return (
    <form className="ds-card ds-card-pad" onSubmit={(e) => e.preventDefault()} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8 }}>
      <strong>{title}</strong>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>{children}<Button busy={busy} onClick={go}>Look up</Button></div>
      {error ? <span role="alert" style={{ color: 'var(--ds-red, #b42318)' }}>{error}</span> : null}
      {rate ? <Answer rate={rate} items={items} /> : null}
    </form>
  )
}

export function PublicPricesPage() {
  const [purchase, setPurchase] = useState('')
  const [items, setItems] = useState<LibItem[]>([])
  const [error, setError] = useState<string | null>(null)
  const [fuel, setFuel] = useState('electricity'), [state, setState] = useState('US'), [sector, setSector] = useState('IND')
  const [metal, setMetal] = useState('ALU')
  const [occupation, setOccupation] = useState(''), [wageState, setWageState] = useState('US')
  // F7: the parts the products buy (bought items) take a price here too, not only the Library's own items.
  useEffect(() => { ws.get('/library').then((d) => setItems([...(d.items ?? []), ...(d.bought ?? []).map((b: any) => ({ id: b.id, name: `${b.name} (bought: ${(b.products ?? []).join(', ')})`, category: b.category }))])).catch((e) => setError(e.message)) }, [])
  return (
    <>
      <Question q="What do public sources say energy, metals and labour cost, and which Library rates should take it?">
        <h1 className="ds-h1" style={{ margin: 0 }}>Public prices</h1>
      </Question>
      <div className="ds-content" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
        {error ? <ErrorCard title="The Library did not load" cause={error} /> : null}
        <Lookup title="Energy (US EIA)" items={items} run={() => lookup('/api/integrations/eia/fetch-energy-price', { fuel, state: state.trim().toUpperCase(), sector: fuel === 'electricity' ? sector : undefined })}>
          <select className="ds-input" value={fuel} onChange={(e) => setFuel(e.target.value)}><option value="electricity">Electricity</option><option value="natural_gas">Natural gas</option></select>
          <label>State <input className="ds-input" value={state} maxLength={2} size={3} onChange={(e) => setState(e.target.value)} onKeyDown={noEnter} /></label>
          {fuel === 'electricity' ? <select className="ds-input" value={sector} onChange={(e) => setSector(e.target.value)}><option value="IND">Industrial</option><option value="COM">Commercial</option><option value="RES">Residential</option><option value="ALL">All sectors</option></select> : null}
        </Lookup>
        <Lookup title="Metals" items={items} run={() => lookup('/api/integrations/metals/fetch-price', { symbol: metal })}>
          <select className="ds-input" value={metal} onChange={(e) => setMetal(e.target.value)}>{METALS.map(([s, n]) => <option key={s} value={s}>{n}</option>)}</select>
        </Lookup>
        <Lookup title="Purchased materials and freight (published US figures, 2023)" items={items} run={async () => {
          const p = PURCHASES.prices.find((x) => x.id === purchase)
          if (!p) throw new Error('Choose what was bought first')
          return { rateValue: Number(p.value), unit: `$/${p.perUnit}`, source: p.source, effectiveDate: `the year ${p.year}`, published: { year: p.year, url: p.url } }
        }}>
          <select className="ds-input" aria-label="What was bought" value={purchase} onChange={(e) => setPurchase(e.target.value)}>
            <option value="">what was bought…</option>
            {PURCHASES.prices.map((p) => <option key={p.id} value={p.id}>{p.name}, per {p.perUnit === 'tkm' ? 't*km' : p.perUnit} ({p.year})</option>)}
          </select>
        </Lookup>
        <Lookup title="Wages (US BLS, by occupation)" items={items} run={() => lookup('/api/integrations/bls/fetch-wage', { occupation: occupation.trim(), state: wageState.trim().toUpperCase() })}>
          <label>SOC code <input className="ds-input" value={occupation} placeholder="51-4041" size={9} onChange={(e) => setOccupation(e.target.value)} onKeyDown={noEnter} /></label>
          <label>State <input className="ds-input" value={wageState} maxLength={2} size={3} onChange={(e) => setWageState(e.target.value)} onKeyDown={noEnter} /></label>
        </Lookup>
      </div>
    </>
  )
}
