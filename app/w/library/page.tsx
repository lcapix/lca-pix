'use client'

// Library: the items products draw on, each price and factor with its source. A confirmed EPD's figure becomes an
// item's supplier factor here, and every product that uses the item gets a new version with it.

import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Pad, Problem, Question, Table, ws, useWs } from '@/components/lcapix/workspace/ws'

export default function LibraryPage() {
  const { data, reload, error, setError } = useWs<any>('/library')
  const files = useWs<any>('/files')
  const [pick, setPick] = useState({ fileId: '', figure: '', itemId: '' })
  const [done, setDone] = useState<string | null>(null)
  const epdFile = useEpd(pick.fileId)
  if (!data) return <Pad><Problem error={error} /></Pad>
  const epds = (files.data?.files ?? []).filter((f: any) => f.kind === 'epd')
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
            <strong style={{ width: '100%', fontSize: 13 }}>Put an EPD's figure on an item</strong>
            <select className="ds-input" value={pick.fileId} onChange={(e) => setPick({ ...pick, fileId: e.target.value, figure: '' })}><option value="">EPD</option>{epds.map((f: any) => <option key={f.id} value={f.id}>{f.name}{f.status === 'held' ? ' (confirm it first)' : ''}</option>)}</select>
            <select className="ds-input" value={pick.figure} onChange={(e) => setPick({ ...pick, figure: e.target.value })}><option value="">Figure</option>{figures.map((k) => <option key={k} value={k}>{k} = {String(epdFile.result.read.values[k])}</option>)}</select>
            <select className="ds-input" value={pick.itemId} onChange={(e) => setPick({ ...pick, itemId: e.target.value })}><option value="">Item</option>{data.items.map((i: any) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
            <Button variant="primary" disabled={!pick.fileId || !pick.figure || !pick.itemId} onClick={attach}>Set the factor</Button>
            {done && <span style={{ fontSize: 13, width: '100%' }} role="status">{done}</span>}
          </div>
        )}
        <Table
          head={['Item', 'Kind', 'Price', 'Price source', 'Factor kg CO2e', 'Rule', 'Factor source']}
          rows={data.items.map((i: any) => [
            i.name, i.category, i.prices[0] ? `$${i.prices[0].value} / ${i.prices[0].perUnit}` : 'none', i.prices[0]?.source.label ?? '',
            i.factors[0] ? `${i.factors[0].value} / ${i.factors[0].perUnit}` : i.category === 'labour' || i.category === 'charge' ? 'none needed' : 'none', i.factors[0]?.rule ?? '', i.factors[0]?.source.label ?? '',
          ])}
        />
      </Pad>
    </>
  )
}

function useEpd(fileId: string) {
  return useWs<any>(fileId ? `/files/${fileId}` : null).data
}
