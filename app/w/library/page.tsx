'use client'

// Library: the items products draw on, each price and factor with its source. A confirmed EPD's or supplier
// footprint's (PACT) figure becomes an item's supplier factor here, a rate the person states (a work centre's hour,
// with where it comes from) becomes its price, and every product that uses the item gets a new version with it.

import type React from 'react'
import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Pad, Problem, Question, Table, ws, useWs, usd } from '@/components/lcapix/workspace/ws'

export default function LibraryPage() {
  const { data, reload, error, setError } = useWs<any>('/library')
  const files = useWs<any>('/files')
  const [pick, setPick] = useState({ fileId: '', figure: '', itemId: '' })
  const [done, setDone] = useState<string | null>(null)
  const [rate, setRate] = useState({ itemId: '', value: '', perUnit: 'h', source: '' })
  const [newItem, setNewItem] = useState({ name: '', category: 'material' })
  const [spend, setSpend] = useState({ itemId: '', naics: '' })
  const saveSpend = async () => {
    try { const r = await ws.post('/library/spend', spend); setDone(`Spend-based factor ${r.factor.value} kg CO2e per ${r.factor.perUnit} (${r.factor.source.label}); new versions of ${r.products.length ? r.products.join(', ') : 'no product'}.`); setError(null); setSpend({ itemId: spend.itemId, naics: '' }); reload() } catch (e: any) { setError(e.message) }
  }
  const noEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault() }
  const saveRate = async () => {
    try { const r = await ws.post('/library/price', rate); setDone(`Rate ${r.price.value} per ${r.price.perUnit} set (${r.price.source.label}); new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses the item yet)'}.`); setError(null); setRate({ ...rate, value: '', source: '' }); reload() } catch (e: any) { setError(e.message) }
  }
  const addItem = async () => {
    try { const r = await ws.post('/library/items', newItem); setDone(`${r.item.name} added to the Library.`); setError(null); setNewItem({ name: '', category: newItem.category }); reload() } catch (e: any) { setError(e.message) }
  }
  // A density (MOD-2): one value with where it comes from; litres and kilograms of the item convert through it.
  const [density, setDensityForm] = useState({ itemId: '', value: '', unit: 'kg/L', source: '', year: '' })
  const saveDensity = async () => {
    try {
      const r = await ws.post('/library/density', density)
      setDone(`Density ${r.densityKgPerL} kg/L set; new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses the item yet)'}.`)
      setError(null); setDensityForm({ ...density, value: '', source: '', year: '' }); reload()
    } catch (e: any) { setError(e.message) }
  }
  // A weight a piece (MOD-7): what one piece weighs, with where it comes from; the mass check weighs pieces by it.
  const [weight, setWeightForm] = useState({ itemId: '', value: '', unit: 'kg', source: '', year: '' })
  const saveWeight = async () => {
    try {
      const r = await ws.post('/library/weight', weight)
      setDone(`Weight ${r.weightKg} kg a piece set; new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses the item yet)'}.`)
      setError(null); setWeightForm({ ...weight, value: '', source: '', year: '' }); reload()
    } catch (e: any) { setError(e.message) }
  }
  const epdFile = useEpd(pick.fileId)
  if (!data) return <Pad><Problem error={error} /></Pad>
  const bought: any[] = data.bought ?? []
  // Every item a figure or a rate can go on: the Library's, and the bought items the products hold (from SAP, say).
  const itemOptions = (<>
    <optgroup label="Library">{data.items.map((i: any) => <option key={i.id} value={i.id}>{i.name}</option>)}</optgroup>
    {bought.length ? <optgroup label="Bought items in products">{bought.map((i: any) => <option key={i.id} value={i.id}>{i.name}</option>)}</optgroup> : null}
  </>)
  // What an item weighs can go on the products and their made parts too: the mass check weighs a product against it.
  const made: any[] = data.made ?? []
  const massOptions = (<>
    {itemOptions}
    {made.length ? <optgroup label="Products and made parts">{made.map((i: any) => <option key={i.id} value={i.id}>{i.name}</option>)}</optgroup> : null}
  </>)
  const mass = (i: any) => [i.densityKgPerL ? `${i.densityKgPerL} kg/L (${i.densitySource?.label ?? i.densitySource ?? 'source not stated'})` : '', i.weightKg ? `${i.weightKg} kg a piece (${i.weightSource?.label ?? i.weightSource ?? 'source not stated'})` : ''].filter(Boolean).join('; ')
  const epds = (files.data?.files ?? []).filter((f: any) => f.kind === 'epd' || f.kind === 'supplier_pcf')
  const figures = Object.keys(epdFile?.result?.read?.values ?? {}).filter((k) => k.startsWith('gwp_'))
  const attach = async () => {
    try { const r = await ws.post('/library/factor', pick); setDone(`Factor ${r.factor.value} kg CO2e per ${r.factor.perUnit} set; new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses the item yet)'}.`); setError(null); reload() } catch (e: any) { setError(e.message) }
  }
  return (
    <>
      <Question q="What do our products draw on, and where does each number come from?"><span style={{ fontSize: 18, fontWeight: 600 }}>{data.items.length} items</span></Question>
      <Pad>
        <Problem error={error} onClose={() => setError(null)} />
        {epds.length > 0 && (
          <div className="ds-card ds-card-pad" style={{ marginBottom: 16, display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <strong style={{ width: '100%', fontSize: 13 }}>Put an EPD's or a supplier footprint's figure on an item</strong>
            <select className="ds-input" value={pick.fileId} onChange={(e) => setPick({ ...pick, fileId: e.target.value, figure: '' })}><option value="">EPD</option>{epds.map((f: any) => <option key={f.id} value={f.id}>{f.name}{f.status === 'held' ? ' (confirm it first)' : ''}</option>)}</select>
            <select className="ds-input" value={pick.figure} onChange={(e) => setPick({ ...pick, figure: e.target.value })}><option value="">Figure</option>{figures.map((k) => <option key={k} value={k}>{k} = {String(epdFile.result.read.values[k])}</option>)}</select>
            <select className="ds-input" value={pick.itemId} onChange={(e) => setPick({ ...pick, itemId: e.target.value })}><option value="">Item</option>{itemOptions}</select>
            <Button variant="primary" disabled={!pick.fileId || !pick.figure || !pick.itemId} onClick={attach}>Set the factor</Button>
            {done && <span style={{ fontSize: 13, width: '100%' }} role="status">{done}</span>}
          </div>
        )}
        <form className="ds-card ds-card-pad" onSubmit={(e) => e.preventDefault()} style={{ marginBottom: 16, display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>Set an item's rate</strong>
          <select className="ds-input" value={rate.itemId} onChange={(e) => setRate({ ...rate, itemId: e.target.value })}><option value="">Item</option>{data.items.map((i: any) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
          <input className="ds-input" placeholder="Rate ($)" inputMode="decimal" size={8} value={rate.value} onKeyDown={noEnter} onChange={(e) => setRate({ ...rate, value: e.target.value })} />
          <label style={{ fontSize: 12 }}>per <input className="ds-input" size={5} value={rate.perUnit} onKeyDown={noEnter} onChange={(e) => setRate({ ...rate, perUnit: e.target.value })} /></label>
          <input className="ds-input" placeholder="Where it comes from (rate card, contract)" size={34} value={rate.source} onKeyDown={noEnter} onChange={(e) => setRate({ ...rate, source: e.target.value })} />
          <Button variant="primary" disabled={!rate.itemId || !rate.value || !rate.source} onClick={saveRate}>Save the rate</Button>
        </form>
        <form className="ds-card ds-card-pad" onSubmit={(e) => e.preventDefault()} style={{ marginBottom: 16, display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>State an item&apos;s density</strong>
          <span style={{ width: '100%', fontSize: 12, color: 'var(--ds-text-2)' }}>Needed when an item is bought or used by the litre and priced or counted by the kg. One value, as the company uses it: a safety data sheet often gives a range, so pick the value you use.</span>
          <select className="ds-input" aria-label="Item for the density" value={density.itemId} onChange={(e) => setDensityForm({ ...density, itemId: e.target.value })}><option value="">Item</option>{massOptions}</select>
          <input className="ds-input" aria-label="Density" placeholder="Density" inputMode="decimal" size={8} value={density.value} onKeyDown={noEnter} onChange={(e) => setDensityForm({ ...density, value: e.target.value })} />
          <select className="ds-input" aria-label="Density unit" value={density.unit} onChange={(e) => setDensityForm({ ...density, unit: e.target.value })}><option value="kg/L">kg/L (same as g/mL)</option><option value="lb/gal">lb/gal (US)</option></select>
          <input className="ds-input" aria-label="Where the density comes from" placeholder="Where it comes from (SDS section 9, datasheet)" size={34} value={density.source} onKeyDown={noEnter} onChange={(e) => setDensityForm({ ...density, source: e.target.value })} />
          <input className="ds-input" aria-label="Year of the source" placeholder="Year" inputMode="numeric" size={5} value={density.year} onKeyDown={noEnter} onChange={(e) => setDensityForm({ ...density, year: e.target.value })} />
          <Button variant="primary" disabled={!density.itemId || !density.value || !density.source.trim()} onClick={saveDensity}>Save the density</Button>
        </form>
        <form className="ds-card ds-card-pad" onSubmit={(e) => e.preventDefault()} style={{ marginBottom: 16, display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>State what one piece weighs</strong>
          <span style={{ width: '100%', fontSize: 12, color: 'var(--ds-text-2)' }}>The mass check weighs a product&apos;s parts against what one of it weighs. When a record gives a wrong weight (a placeholder, a pack weighed as a piece), state the right one here.</span>
          <select className="ds-input" aria-label="Item for the weight" value={weight.itemId} onChange={(e) => setWeightForm({ ...weight, itemId: e.target.value })}><option value="">Item</option>{massOptions}</select>
          <input className="ds-input" aria-label="Weight" placeholder="Weight" inputMode="decimal" size={8} value={weight.value} onKeyDown={noEnter} onChange={(e) => setWeightForm({ ...weight, value: e.target.value })} />
          <select className="ds-input" aria-label="Weight unit" value={weight.unit} onChange={(e) => setWeightForm({ ...weight, unit: e.target.value })}><option value="kg">kg a piece</option><option value="g">g a piece</option><option value="lb">lb a piece</option></select>
          <input className="ds-input" aria-label="Where the weight comes from" placeholder="Where it comes from (weighed, drawing, datasheet)" size={34} value={weight.source} onKeyDown={noEnter} onChange={(e) => setWeightForm({ ...weight, source: e.target.value })} />
          <input className="ds-input" aria-label="Year of the weight's source" placeholder="Year" inputMode="numeric" size={5} value={weight.year} onKeyDown={noEnter} onChange={(e) => setWeightForm({ ...weight, year: e.target.value })} />
          <Button variant="primary" disabled={!weight.itemId || !weight.value || !weight.source.trim()} onClick={saveWeight}>Save the weight</Button>
        </form>
        <form className="ds-card ds-card-pad" onSubmit={(e) => e.preventDefault()} style={{ marginBottom: 16, display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>No supplier figure? Count an item by its spend</strong>
          <span style={{ width: '100%', fontSize: 12, color: 'var(--ds-text-2)' }}>Its price times EPA&apos;s Supply Chain GHG Emission Factor for the NAICS code you name (v1.3, per 2022 USD). It is a proxy: a supplier&apos;s or an industry figure is always taken before it.</span>
          <select className="ds-input" value={spend.itemId} onChange={(e) => setSpend({ ...spend, itemId: e.target.value })}><option value="">Item</option>{itemOptions}</select>
          <input className="ds-input" placeholder="NAICS (6 digits)" size={14} value={spend.naics} onKeyDown={noEnter} onChange={(e) => setSpend({ ...spend, naics: e.target.value })} />
          <Button disabled={!spend.itemId || !/^\d{6}$/.test(spend.naics)} onClick={saveSpend}>Count it by spend</Button>
        </form>
        <form className="ds-card ds-card-pad" onSubmit={(e) => e.preventDefault()} style={{ marginBottom: 16, display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>Add an item the company buys</strong>
          <input className="ds-input" placeholder="Name" size={34} value={newItem.name} onKeyDown={noEnter} onChange={(e) => setNewItem({ ...newItem, name: e.target.value })} />
          <select className="ds-input" value={newItem.category} onChange={(e) => setNewItem({ ...newItem, category: e.target.value })}>{['material', 'part', 'consumable', 'packaging', 'energy', 'labour', 'charge'].map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <Button disabled={!newItem.name.trim()} onClick={addItem}>Add it</Button>
        </form>
        {done && !epds.length ? <p style={{ fontSize: 13 }} role="status">{done}</p> : null}
        <Table
          head={['Item', 'Kind', 'Price', 'Price source', 'Factor kg CO2e', 'Rule', 'Factor source', 'What one weighs']}
          rows={data.items.map((i: any) => [
            i.name, i.category, i.prices[0] ? `${usd(i.prices[0].value)} / ${i.prices[0].perUnit}` : 'none', i.prices[0]?.source.label ?? '',
            i.factors[0] ? `${i.factors[0].value} / ${i.factors[0].perUnit}` : i.category === 'labour' || i.category === 'charge' ? 'none needed' : 'none', i.factors[0]?.rule ?? '', i.factors[0]?.source.label ?? '',
            mass(i),
          ])}
        />
        {bought.length ? (
          <div style={{ marginTop: 16 }}>
            <Table
              head={['Code', 'Bought item (in products)', 'Kind', 'Used by', 'Price', 'Factor kg CO2e', 'Rule', 'Factor source', 'What one weighs']}
              // The record's own code beside its name: SAP can give two materials one name (NMP and FURFURAL are both "Furfural").
              rows={bought.map((i: any) => [i.id, i.name, i.category, i.products.join(', '), i.price ? `${usd(i.price.value)} / ${i.price.perUnit}` : 'none', i.factor ? `${i.factor.value} / ${i.factor.perUnit}` : 'none: not counted', i.factor?.rule ?? '', i.factor?.source.label ?? '', mass(i)])}
            />
          </div>
        ) : null}
        {made.length ? (
          <div style={{ marginTop: 16 }}>
            <Table
              head={['Code', 'Product or made part', 'In', 'What one weighs']}
              rows={made.map((i: any) => [i.id, i.name, i.isProduct ? 'a product' : i.products.join(', '), mass(i) || 'not stated: the mass check cannot weigh it'])}
            />
          </div>
        ) : null}
      </Pad>
    </>
  )
}

function useEpd(fileId: string) {
  return useWs<any>(fileId ? `/files/${fileId}` : null).data
}
