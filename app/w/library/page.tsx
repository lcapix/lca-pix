'use client'

// Library: the items products draw on, each price and factor with its source. A confirmed EPD's or supplier
// footprint's (PACT) figure becomes an item's supplier factor here, a rate the person states (a work centre's hour,
// with where it comes from) becomes its price, and every product that uses the item gets a new version with it.
// R1 (doc 14): a bought item with no factor gets a USLCI dataset suggested from its spec sheet's material or its name,
// held until a person uses it or says "not this"; any catalogue dataset can be chosen instead. Never from price (D2).

import type React from 'react'
import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Pad, Panel, Problem, Question, Table, usd, useWs, ws, Why } from '@/components/lcapix/workspace/ws'
import { ShapeCard } from '@/components/lcapix/records/part-shape'
import { IMPACTS } from '@/lib/model/impacts'
import { SOURCE_KINDS } from '@/lib/ui/format'

const readFrom = (on: string, text: string) => `${on === 'spec_sheet' ? 'its stated material' : 'its name'}: "${text}"`

/** S5: how much of the weight bought has a factor, and what that share leaves out. */
function Covered({ c }: { c: { percent: string | null; coveredKg: string; kg: string; noWeight: string[]; basis: 'year' | 'one' } }) {
  const n = c.noWeight.length
  return (
    <div style={{ fontSize: 13 }}>
      <strong>{c.percent != null ? `Factors cover ${c.percent}% of the weight you buy.` : 'No bought part has a weight yet, so how much of it factors cover is not known.'}</strong>{' '}
      <span style={{ color: 'var(--ds-text-2)' }}>
        {c.percent != null ? `${sig(c.coveredKg)} of ${sig(c.kg)} kg, ${c.basis === 'year' ? "by each product's units a year" : 'for one of each product'}. ` : ''}
        {n ? `${n} bought ${n === 1 ? 'part has' : 'parts have'} no weight on record and ${n === 1 ? 'is' : 'are'} not in this share.` : ''}
      </span>
      {n > 0 && <Why id="library-no-weight" label="Which have no weight"><span>{c.noWeight.join(', ')}</span></Why>}
    </div>
  )
}

export default function LibraryPage() {
  const { data, reload, error, setError } = useWs<any>('/library')
  const files = useWs<any>('/files')
  const [pick, setPick] = useState({ fileId: '', figure: '', itemId: '', geography: '' })
  const [done, setDone] = useState<string | null>(null)
  const [rate, setRate] = useState({ itemId: '', value: '', perUnit: 'h', source: '' })
  const [newItem, setNewItem] = useState({ name: '', category: 'material' })
  // S5: one of the datasets offered used, or none of them; and (R1) a dataset chosen from the catalogue.
  const decide = async (itemId: string, use: boolean, name: string, dataset?: { id: string; name: string }) => {
    try {
      const r = await ws.post('/library/suggestion', { itemId, use, ...(dataset ? { datasetId: dataset.id } : {}) })
      setDone(use ? `${name}: ${dataset?.name ?? 'the suggested dataset'} used; new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses the item yet)'}.` : `${name}: none of these. Choose its dataset from the catalogue below, or state a factor.`)
      setError(null); reload()
    } catch (e: any) { setError(e.message) }
  }
  // Every suggestion still open, used at once: each product takes them all in one new version.
  const useAll = async (itemIds: string[]) => {
    try {
      const r = await ws.post('/library/suggestion', { itemIds, use: true })
      setDone(`${itemIds.length} suggested datasets used; new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses them yet)'}.`)
      setError(null); reload()
    } catch (e: any) { setError(e.message) }
  }
  // A published study's figure used for an item USLCI has nothing for (her yes of 2026-12-30): an estimate, with its range.
  const estimate = async (s: any) => {
    try {
      const r = await ws.post('/library/fill', { items: [{ itemId: s.itemId, study: s.study.id }] })
      setDone(`${s.name}: ${s.study.name}, a published estimate, used; new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses the item yet)'}.`); setError(null); reload()
    } catch (e: any) { setError(e.message) }
  }
  const [find, setFind] = useState({ itemId: '', words: '' })
  const [found, setFound] = useState<any[] | null>(null)
  const search = async () => {
    try { const r = await ws.get(`/library/catalogue?q=${encodeURIComponent(find.words)}`); setFound(r.datasets); setError(null) } catch (e: any) { setError(e.message) }
  }
  const choose = async (datasetId: string) => {
    try {
      const r = await ws.post('/library/dataset', { itemId: find.itemId, datasetId })
      setDone(`${r.factor.source.label} set; new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses the item yet)'}.`)
      setError(null); setFound(null); reload()
    } catch (e: any) { setError(e.message) }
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
  const [weight, setWeightForm] = useState({ itemId: '', value: '', unit: 'kg', source: '', sourceKind: 'typed', year: '' })
  const saveWeight = async () => {
    try {
      const r = await ws.post('/library/weight', weight)
      setDone(`Weight ${r.weightKg} kg a piece set; new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses the item yet)'}.`)
      setError(null); setWeightForm({ ...weight, value: '', source: '', year: '' }); reload()
    } catch (e: any) { setError(e.message) }
  }
  // A cited factor typed for any item (EXP-4): its value, unit, source, year, geography, and primary or secondary.
  const [cited, setCited] = useState({ itemId: '', value: '', perUnit: 'kg', kind: '', geography: '', year: '', source: '', url: '' })
  const saveCited = async () => {
    try {
      const r = await ws.post('/library/cited-factor', cited)
      setDone(`Factor ${r.factor.value} kg CO2e per ${r.factor.perUnit} set (${quality(r.factor)}); new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses the item yet)'}.${r.outrankedBy ? ` It is kept, not used: ${r.outrankedBy}.` : ''}`)
      setError(null); setCited({ ...cited, value: '', source: '', url: '' }); reload()
    } catch (e: any) { setError(e.message) }
  }
  // T8: the item a 3D file is dropped for, when the person came from its row.
  const [shapeItem, setShapeItem] = useState('')
  const epdFile = useEpd(pick.fileId)
  if (!data) return <Pad><Problem error={error} /></Pad>
  const bought: any[] = data.bought ?? []
  const suggestions: any[] = data.suggestions ?? []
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
  const weighIt = (i: any) => mass(i) || (i.category !== 'part' && i.category !== 'packaging' ? '' : <button type="button" className="ds-link" aria-label={`Weigh ${i.name} from a 3D file`} onClick={() => { setShapeItem(i.id); document.getElementById('weight-from-3d')?.scrollIntoView({ block: 'start' }) }}>Weigh it from a 3D file</button>)
  const epds = (files.data?.files ?? []).filter((f: any) => f.kind === 'epd' || f.kind === 'supplier_pcf')
  const figures = Object.keys(epdFile?.result?.read?.values ?? {}).filter((k) => k.startsWith('gwp_'))
  // R1: where the figure holds, as the document says it (an EPD's labelled region, a PACT footprint's geography).
  const readGeography: string = typeof epdFile?.result?.read?.values?.geography === 'string' ? epdFile.result.read.values.geography : ''
  const attach = async () => {
    try { const r = await ws.post('/library/factor', pick); setDone(`Factor ${r.factor.value} kg CO2e per ${r.factor.perUnit}, ${r.factor.region}, set; new versions of ${r.products.length ? r.products.join(', ') : 'no product (none uses the item yet)'}.`); setError(null); reload() } catch (e: any) { setError(e.message) }
  }
  return (
    <>
      <Question q="What do our products draw on, and where does each number come from?"><span style={{ fontSize: 18, fontWeight: 600 }}>{data.items.length} items</span></Question>
      <Pad>
        <Problem error={error} onClose={() => setError(null)} />
        {data.weightCovered && (data.weightCovered.percent != null || data.weightCovered.noWeight.length > 0) && <Covered c={data.weightCovered} />}
        {suggestions.length > 0 && (
          <Panel>
            <strong style={{ fontSize: 13 }}>Datasets suggested for bought items with no factor</strong>
            <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '4px 0 8px' }}>Up to three matches each, read from what the item is said to be made of or its name, never its price; where USLCI has none, a published study&apos;s figure with its range. Nothing is counted until you use one. Results are a screening LCA, not a verified one.</p>
            {(() => {
              const open = suggestions.filter((s: any) => s.dataset && s.status === 'held').map((s: any) => s.itemId)
              return open.length > 1 ? <div className="ds-btn-long" style={{ marginBottom: 8 }}><Button onClick={() => useAll(open)}>Use the first match for all {open.length} items whose material is stated</Button></div> : null
            })()}
            <Table
              head={['Item', 'Used by', 'Read from', 'Match', 'kg CO2e per unit', 'Why it is offered', '']}
              rows={suggestions.flatMap((s: any): React.ReactNode[][] => {
                const used = s.products.join(', ') || 'Library'
                const find = <Button key="c" onClick={() => setFind({ itemId: s.itemId, words: '' })}>Choose from the catalogue</Button>
                const study = s.study ? [
                  s.offers.length ? '' : s.name, s.offers.length ? '' : used, s.offers.length ? '' : s.on ? readFrom(s.on, s.text) : 'the sort of part it is',
                  <span key="s">{s.study.name}, a published estimate (<a className="ds-link" href={s.study.url} target="_blank" rel="noreferrer">{s.study.cite}</a>)</span>,
                  `${s.study.carbon} (${s.study.low} to ${s.study.high}) / ${s.study.unit}`, s.study.why,
                  <span key="u" style={{ display: 'flex', gap: 6 }}><Button variant={s.offers.length ? undefined : 'primary'} onClick={() => estimate(s)}>Use this estimate</Button>{s.offers.length ? null : find}</span>,
                ] : null
                if (!s.offers.length && study) return [study]
                if (!s.offers.length) return [[s.name, used, s.partsListed ? 'the lines that go into it' : s.on ? readFrom(s.on, s.text) : 'nothing names a material', s.answer, '', '', find]]
                const none = s.offers.every((o: any) => o.status === 'declined')
                return [...s.offers.map((o: any, i: number) => [
                  i ? '' : s.name, i ? '' : used,
                  i ? '' : o.basis === 'kind' ? 'the sort of part it is' : readFrom(s.on, s.text),
                  `${o.dataset.name} (${o.dataset.location || 'no region stated in USLCI'}, ${o.dataset.year ?? 'no year stated in USLCI'})`,
                  `${sig(o.dataset.carbon)} / ${o.dataset.unit}`,
                  `${o.why}${o.standIn ? ' (a stand-in)' : ''}`,
                  none
                    ? (i ? '' : <span key="d" style={{ display: 'flex', gap: 6, alignItems: 'center', color: 'var(--ds-text-3)' }}>you said none of these {find}</span>)
                    : <span key="b" style={{ display: 'flex', gap: 6 }}><Button variant={i ? undefined : 'primary'} onClick={() => decide(s.itemId, true, s.name, o.dataset)}>Use this</Button>{i ? null : <Button onClick={() => decide(s.itemId, false, s.name)}>None of these</Button>}</span>,
                ]), ...(study ? [study] : [])]
              })}
            />
          </Panel>
        )}
        {epds.length > 0 && (
          <div className="ds-card ds-card-pad ds-formcard" style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <strong style={{ width: '100%', fontSize: 13 }}>Put an EPD's or a supplier footprint's figure on an item</strong>
            <select className="ds-input" value={pick.fileId} onChange={(e) => setPick({ ...pick, fileId: e.target.value, figure: '', geography: '' })}><option value="">EPD</option>{epds.map((f: any) => <option key={f.id} value={f.id}>{f.name}{f.status === 'held' ? ' (confirm it first)' : ''}</option>)}</select>
            <select className="ds-input" value={pick.figure} onChange={(e) => setPick({ ...pick, figure: e.target.value })}><option value="">Figure</option>{figures.map((k) => <option key={k} value={k}>{k} = {String(epdFile.result.read.values[k])}</option>)}</select>
            <select className="ds-input" value={pick.itemId} onChange={(e) => setPick({ ...pick, itemId: e.target.value })}><option value="">Item</option>{itemOptions}</select>
            <input className="ds-input" aria-label="Where the EPD's figure holds" size={24} value={pick.geography} onKeyDown={noEnter} onChange={(e) => setPick({ ...pick, geography: e.target.value })}
              placeholder={readGeography ? `${readGeography} (the EPD says)` : 'Where it holds (US, Europe, global)'} />
            <Button variant="primary" disabled={!pick.fileId || !pick.figure || !pick.itemId || !(pick.geography.trim() || readGeography)} onClick={attach}>Set the factor</Button>
            {done && <span style={{ fontSize: 13, width: '100%' }} role="status">{done}</span>}
          </div>
        )}
        <form className="ds-card ds-card-pad ds-formcard" onSubmit={(e) => e.preventDefault()} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>Set an item's price or rate</strong>
          <select className="ds-input" aria-label="Item for the price" value={rate.itemId} onChange={(e) => setRate({ ...rate, itemId: e.target.value })}><option value="">Item</option>{itemOptions}</select>
          <input className="ds-input" aria-label="Price ($)" placeholder="Price or rate ($)" inputMode="decimal" size={8} value={rate.value} onKeyDown={noEnter} onChange={(e) => setRate({ ...rate, value: e.target.value })} />
          <label style={{ fontSize: 12 }}>per <input className="ds-input" aria-label="Price per unit" size={5} value={rate.perUnit} onKeyDown={noEnter} onChange={(e) => setRate({ ...rate, perUnit: e.target.value })} /></label>
          <input className="ds-input" aria-label="Where the price comes from" placeholder="Where it comes from (rate card, contract, price list), with its year" size={34} value={rate.source} onKeyDown={noEnter} onChange={(e) => setRate({ ...rate, source: e.target.value })} />
          <Button variant="primary" disabled={!rate.itemId || !rate.value || !rate.source} onClick={saveRate}>Save the rate</Button>
        </form>
        <form className="ds-card ds-card-pad ds-formcard" onSubmit={(e) => e.preventDefault()} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>Type a cited factor for an item</strong>
          <div style={{ width: '100%' }}><Why id="library-form-why-1"><span>A figure from an EPD, a supplier&apos;s footprint, your own records or a database, with its year and where it holds. Primary: your own records or your supplier&apos;s own figure. Secondary: an industry or global average, a database.</span></Why></div>
          <select className="ds-input" aria-label="Item for the factor" value={cited.itemId} onChange={(e) => setCited({ ...cited, itemId: e.target.value })}><option value="">Item</option>{itemOptions}</select>
          <input className="ds-input" aria-label="Factor (kg CO2e)" placeholder="kg CO2e" inputMode="decimal" size={8} value={cited.value} onKeyDown={noEnter} onChange={(e) => setCited({ ...cited, value: e.target.value })} />
          <label style={{ fontSize: 12 }}>per <input className="ds-input" aria-label="Factor per unit" size={5} value={cited.perUnit} onKeyDown={noEnter} onChange={(e) => setCited({ ...cited, perUnit: e.target.value })} /></label>
          <select className="ds-input" aria-label="Primary or secondary" value={cited.kind} onChange={(e) => setCited({ ...cited, kind: e.target.value })}><option value="">Primary or secondary</option><option value="primary">Primary (own records, supplier&apos;s figure)</option><option value="secondary">Secondary (average, database)</option></select>
          <input className="ds-input" aria-label="Where the factor holds" placeholder="Where it holds (US, Europe, global)" size={20} value={cited.geography} onKeyDown={noEnter} onChange={(e) => setCited({ ...cited, geography: e.target.value })} />
          <input className="ds-input" aria-label="Year of the factor's source" placeholder="Year" inputMode="numeric" size={5} value={cited.year} onKeyDown={noEnter} onChange={(e) => setCited({ ...cited, year: e.target.value })} />
          <input className="ds-input" aria-label="Where the factor comes from" placeholder="Where it comes from (EPD number, database and version)" size={34} value={cited.source} onKeyDown={noEnter} onChange={(e) => setCited({ ...cited, source: e.target.value })} />
          <input className="ds-input" aria-label="Link to the source (if any)" placeholder="Link (if any)" size={20} value={cited.url} onKeyDown={noEnter} onChange={(e) => setCited({ ...cited, url: e.target.value })} />
          <Button variant="primary" disabled={!cited.itemId || !cited.value || !cited.perUnit.trim() || !cited.kind || !cited.geography.trim() || !cited.year || !cited.source.trim()} onClick={saveCited}>Save the factor</Button>
        </form>
        <ShapeCard files={files.data?.files ?? []} room={files.data?.room} item={shapeItem} onSaved={() => { reload(); files.reload() }} />
        <Why id="library-more-forms" label="Density, what one piece weighs, a catalogue dataset">
        <form className="ds-card ds-card-pad ds-formcard" onSubmit={(e) => e.preventDefault()} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>State an item&apos;s density</strong>
          <div style={{ width: '100%' }}><Why id="library-form-why-2"><span>Needed when an item is bought or used by the litre and priced or counted by the kg. One value, as the company uses it: a safety data sheet often gives a range, so pick the value you use.</span></Why></div>
          <select className="ds-input" aria-label="Item for the density" value={density.itemId} onChange={(e) => setDensityForm({ ...density, itemId: e.target.value })}><option value="">Item</option>{massOptions}</select>
          <input className="ds-input" aria-label="Density" placeholder="Density" inputMode="decimal" size={8} value={density.value} onKeyDown={noEnter} onChange={(e) => setDensityForm({ ...density, value: e.target.value })} />
          <select className="ds-input" aria-label="Density unit" value={density.unit} onChange={(e) => setDensityForm({ ...density, unit: e.target.value })}><option value="kg/L">kg/L (same as g/mL)</option><option value="lb/gal">lb/gal (US)</option></select>
          <input className="ds-input" aria-label="Where the density comes from" placeholder="Where it comes from (SDS section 9, datasheet)" size={34} value={density.source} onKeyDown={noEnter} onChange={(e) => setDensityForm({ ...density, source: e.target.value })} />
          <input className="ds-input" aria-label="Year of the source" placeholder="Year" inputMode="numeric" size={5} value={density.year} onKeyDown={noEnter} onChange={(e) => setDensityForm({ ...density, year: e.target.value })} />
          <Button variant="primary" disabled={!density.itemId || !density.value || !density.source.trim()} onClick={saveDensity}>Save the density</Button>
        </form>
        <form className="ds-card ds-card-pad ds-formcard" onSubmit={(e) => e.preventDefault()} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>State what one piece weighs</strong>
          <div style={{ width: '100%' }}><Why id="library-form-why-3"><span>The mass check weighs a product&apos;s parts against what one of it weighs. When a record gives a wrong weight (a placeholder, a pack weighed as a piece), state the right one here.</span></Why></div>
          <select className="ds-input" aria-label="Item for the weight" value={weight.itemId} onChange={(e) => setWeightForm({ ...weight, itemId: e.target.value })}><option value="">Item</option>{massOptions}</select>
          <input className="ds-input" aria-label="Weight" placeholder="Weight" inputMode="decimal" size={8} value={weight.value} onKeyDown={noEnter} onChange={(e) => setWeightForm({ ...weight, value: e.target.value })} />
          <select className="ds-input" aria-label="Weight unit" value={weight.unit} onChange={(e) => setWeightForm({ ...weight, unit: e.target.value })}><option value="kg">kg a piece</option><option value="g">g a piece</option><option value="lb">lb a piece</option></select>
          <input className="ds-input" aria-label="Where the weight comes from" placeholder="Where it comes from (weighed, drawing, datasheet)" size={34} value={weight.source} onKeyDown={noEnter} onChange={(e) => setWeightForm({ ...weight, source: e.target.value })} />
          <select className="ds-input" aria-label="Kind of the weight's source" value={weight.sourceKind} onChange={(e) => setWeightForm({ ...weight, sourceKind: e.target.value })}>
            {SOURCE_KINDS.map(([k, w]) => <option key={k} value={k}>{w}</option>)}
          </select>
          <input className="ds-input" aria-label="Year of the weight's source" placeholder="Year" inputMode="numeric" size={5} value={weight.year} onKeyDown={noEnter} onChange={(e) => setWeightForm({ ...weight, year: e.target.value })} />
          <Button variant="primary" disabled={!weight.itemId || !weight.value || !weight.source.trim()} onClick={saveWeight}>Save the weight</Button>
        </form>
        <form className="ds-card ds-card-pad ds-formcard" onSubmit={(e) => e.preventDefault()} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>Choose an item&apos;s dataset from the catalogue</strong>
          <div style={{ width: '100%' }}><Why id="library-form-why-4"><span>USLCI (Federal LCA Commons, 1,489 datasets), carbon at IPCC AR6 and every TRACI 2.1 category. Search by the words of its name: steel cold rolled, corrugated, polypropylene.</span></Why></div>
          <select className="ds-input" aria-label="Item for the dataset" value={find.itemId} onChange={(e) => setFind({ ...find, itemId: e.target.value })}><option value="">Item</option>{itemOptions}</select>
          <input className="ds-input" aria-label="Words of the dataset's name" placeholder="Words of its name" size={28} value={find.words} onKeyDown={noEnter} onChange={(e) => setFind({ ...find, words: e.target.value })} />
          <Button disabled={find.words.trim().length < 2} onClick={search}>Search</Button>
          {found ? (found.length ? (
            <div style={{ width: '100%' }}>
              <Table
                head={['Dataset', 'Where, year', 'kg CO2e per unit', '']}
                rows={found.map((d: any) => [d.name, `${d.location || 'no region stated in USLCI'}, ${d.year ?? 'no year stated in USLCI'}`, `${sig(d.carbon)} / ${d.unit}`,
                  <Button key="u" disabled={!find.itemId} onClick={() => choose(d.id)}>Use for the item</Button>])}
              />
            </div>
          ) : <span style={{ width: '100%', fontSize: 13 }}>No dataset has every one of those words in its name.</span>) : null}
        </form>
        </Why>
        <form className="ds-card ds-card-pad ds-formcard" onSubmit={(e) => e.preventDefault()} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <strong style={{ width: '100%', fontSize: 13 }}>Add an item the company buys</strong>
          <input className="ds-input" placeholder="Name" size={34} value={newItem.name} onKeyDown={noEnter} onChange={(e) => setNewItem({ ...newItem, name: e.target.value })} />
          <select className="ds-input" value={newItem.category} onChange={(e) => setNewItem({ ...newItem, category: e.target.value })}>{['material', 'part', 'consumable', 'packaging', 'energy', 'labour', 'charge'].map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <Button disabled={!newItem.name.trim()} onClick={addItem}>Add it</Button>
        </form>
        {done && !epds.length ? <p style={{ fontSize: 13 }} role="status">{done}</p> : null}
        <Panel>
        {/* 2026-12-11 writing cut: each figure in view with its source on hover; every source in full behind "Why?". */}
        <Table
          head={['Item', 'Kind', 'Price', 'Factor kg CO2e', 'What one weighs', 'Check', 'Supplier']}
          rows={data.items.map((i: any) => [
            i.name, i.category, i.prices[0] ? <span key="p" title={i.prices[0].source.label}>{usd(i.prices[0].value)} / {i.prices[0].perUnit}</span> : 'none',
            i.factors[0] ? <span key="f" title={i.factors[0].source.label}>{sig6(i.factors[0].value)} / {i.factors[0].perUnit}</span> : i.category === 'labour' || i.category === 'charge' ? 'none needed' : 'none',
            weighIt(i), <ItemCheck key="v" check={data.checks?.[i.id]} />, i.category === 'labour' || i.category === 'charge' ? '' : <AskSupplier key="s" item={i} />,
          ])}
        />
        <Why id="library-sources-why" label="Where each figure comes from">
          <Table
            head={['Item', 'Price source', 'Primary or secondary, year, where', 'Factor source', 'Other categories']}
            rows={data.items.map((i: any) => [i.name, i.prices[0]?.source.label ?? '', i.factors[0] ? quality(i.factors[0]) : '', i.factors[0]?.source.label ?? '', i.factors[0] ? <Categories key="c" f={i.factors[0]} /> : ''])}
          />
        </Why>
        </Panel>
        {bought.length ? (
          <Panel>
            <Table
              head={['Code', 'Bought item (in products)', 'Kind', 'Used by', 'Price', 'Factor kg CO2e', 'What one weighs', 'Check', 'Supplier']}
              // The record's own code beside its name: SAP can give two materials one name (NMP and FURFURAL are both "Furfural").
              rows={bought.map((i: any) => [i.id, i.name, i.category, i.products.length > 1 ? <span key="u" title={i.products.join('; ')}>{i.products.length} products</span> : i.products.join(', '), i.price ? <span key="p" title={i.price.source?.label}>{usd(i.price.value)} / {i.price.perUnit}</span> : 'none', i.factor ? <span key="f" title={i.factor.source.label}>{sig6(i.factor.value)} / {i.factor.perUnit}</span> : 'none: not counted', weighIt(i), <ItemCheck key="v" check={data.checks?.[i.id]} />, <AskSupplier key="s" item={i} />])}
            />
            <Why id="library-bought-sources-why" label="Where each figure comes from">
              <Table
                head={['Code', 'Used by', 'Primary or secondary, year, where', 'Factor source', 'Other categories']}
                rows={bought.map((i: any) => [i.id, i.products.join(', '), i.factor ? quality(i.factor) : '', i.factor?.source.label ?? '', i.factor ? <Categories key="c" f={i.factor} /> : ''])}
              />
            </Why>
          </Panel>
        ) : null}
        {made.length ? (
          <Panel>
            <Table
              head={['Code', 'Product or made part', 'In', 'What one weighs']}
              rows={made.map((i: any) => [i.id, i.name, i.isProduct ? 'a product' : i.products.join(', '), mass(i) || 'not stated: the mass check cannot weigh it'])}
            />
          </Panel>
        ) : null}
      </Pad>
    </>
  )
}

/** T5: a request for the supplier's own figure of this item, opened in Library: Suppliers with the item chosen. */
function AskSupplier({ item }: { item: { id: string; name: string } }) {
  return <Link className="ds-link" aria-label={`Ask the supplier of ${item.name}`} href={`/w/library/suppliers?item=${encodeURIComponent(item.id)}`}>Ask the supplier</Link>
}

/** EXP-4 in plain words: primary (the supplier rule) or secondary (which kind), the source's year and where it holds. */
// Fault 15: a proxy is a stand-in material (a mix read at its first-named one), never spend (D2).
const SECONDARY: Record<string, string> = { industry: 'industry average', global: 'global average', proxy: 'stand-in' }
function quality(f: { rule: string; region?: string | null; source: { year?: number } }) {
  return `${f.rule === 'supplier' ? 'primary' : `secondary (${SECONDARY[f.rule] ?? f.rule})`}, ${f.source.year ?? 'year not stated'}, ${f.region ?? 'geography not stated'}`
}

/** A figure to four significant digits, as the catalogue's are read (1.551, 4.623e-10 is 4.623e-10). */
// R5: a factor in the item tables at 6 significant figures: what a person typed (53.1143) shows as typed, a stored
// dataset or grid figure (0.35163523784851) without its float tail. The calculation keeps the stored value.
const sig6 = (v: string | number) => { const n = Number(v); return n === 0 ? '0' : Math.abs(n) >= 0.001 && Math.abs(n) < 1e6 ? String(Number(n.toPrecision(6))) : n.toExponential(5) }
const sig = (v: string | number) => { const n = Number(v); return n === 0 ? '0' : Math.abs(n) >= 0.001 && Math.abs(n) < 1e6 ? n.toLocaleString('en-US', { maximumSignificantDigits: 4 }) : n.toExponential(3) }

/**
 * R1: a factor's other TRACI 2.1 categories per its unit, each with its own source where it is not the factor's (an EPD
 * that gives no particulate figure keeps the catalogue's), the toxicity three marked indicative.
 */
function Categories({ f }: { f: { perUnit: string; impacts?: Record<string, string>; impactSources?: Record<string, string> } }) {
  if (!f.impacts || !Object.keys(f.impacts).length) return <span style={{ color: 'var(--ds-text-2)' }}>carbon only</span>
  const given = IMPACTS.filter((i) => f.impacts![i.code] != null)
  return (
    <details>
      <summary style={{ cursor: 'pointer' }}>{given.length} of {IMPACTS.length} (TRACI 2.1)</summary>
      <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontSize: 12 }}>
        {given.map((i) => <li key={i.code}>{i.label}{i.indicative ? ' (indicative)' : ''}: {sig(f.impacts![i.code])} {i.unit} / {f.perUnit}{f.impactSources?.[i.code] ? `, from ${f.impactSources[i.code]}` : ''}</li>)}
      </ul>
    </details>
  )
}

function useEpd(fileId: string) {
  return useWs<any>(fileId ? `/files/${fileId}` : null).data
}

/** CHK-1 on a Library row: the item's verdict across the products that use it, each finding in a few words (in full on hover). */
function ItemCheck({ check }: { check?: { verdict: string; said: string; findings: Array<{ short: string; said: string }> } }) {
  if (!check) return <span style={{ color: 'var(--ds-text-3)' }}>not in a product</span>
  return <span title={check.findings.map((f) => f.said).join('\n') || check.said} style={{ color: check.verdict === 'passes' ? undefined : 'var(--ds-text-2)' }}>{check.verdict}{check.findings.length ? `: ${check.findings.map((f) => f.short).join('; ')}` : ''}</span>
}
