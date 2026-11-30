'use client'

// Products: "What do our products cost and emit?" The list with each product's answer, and the ways to start one:
// from a confirmed parts list (with its spec records), from Odoo's four exports, from SAP's entities (dropped or pulled:
// every stated SAP file is read together), from the site's ITAC record, or blank.

import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Field, Num, Pad, Problem, Question, Table, ws, useWs } from '@/components/lcapix/workspace/ws'

export default function ProductsPage() {
  const { data, reload, error, setError } = useWs<any>('')
  const [mode, setMode] = useState<null | 'parts-list' | 'odoo' | 'blank'>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const products: any[] = data?.products ?? []
  // Any reading a product can be built from: stated, or answered but still asking (Odoo's BOMs always ask which of a
  // product's BOMs is in force); never one held for its columns to be confirmed, or one with nothing read.
  const files: any[] = (data?.files ?? []).filter((f: any) => f.status !== 'held' && f.state !== 'nothing read')
  const sapFiles = files.filter((f) => String(f.layout ?? '').startsWith('sap-odata:'))
  const make = async (body: Record<string, unknown>) => {
    setBusy(true)
    try { await ws.post('/products', body); setMode(null); setForm({}); setError(null); reload() } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  // A file of the kind each place takes (a confirmed BOM, operations, work centres, item prices); any file when none is.
  const pick = (key: string, label: string, kind?: string) => {
    const fit = kind ? files.filter((f) => f.kind === kind) : files
    return (
      <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>
        {label}
        <select className="ds-input" value={form[key] ?? ''} onChange={(e) => setForm({ ...form, [key]: e.target.value })}>
          <option value="">{kind && !fit.length ? `No ${kind.replace(/_/g, ' ')} file yet` : 'Choose a file'}</option>
          {(fit.length ? fit : files).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>
    )
  }
  return (
    <>
      <Question q="What do our products cost and emit?" actions={<>
        <Button onClick={() => setMode('parts-list')}>From a parts list</Button>
        <Button onClick={() => setMode('odoo')}>From BOMs and routings</Button>
        {sapFiles.length ? <Button busy={busy} onClick={() => make({ from: 'sap', files: sapFiles.map((f) => f.id) })}>From SAP ({sapFiles.length} files)</Button> : null}
        {data?.site && <Button busy={busy} onClick={() => make({ from: 'site' })}>From the site record</Button>}
        <Button variant="primary" onClick={() => setMode('blank')}>New product</Button>
      </>}>
        <span style={{ fontSize: 18, fontWeight: 600 }}>{products.length ? `${products.length} product${products.length === 1 ? '' : 's'}` : 'No products yet'}</span>
      </Question>
      <Pad>
        <Problem error={error} onClose={() => setError(null)} />
        {mode && (
          <div className="ds-card ds-card-pad" style={{ marginBottom: 16, display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Field label="Name" value={form.name ?? ''} onChange={(v) => setForm({ ...form, name: v })} width={240} />
            {mode === 'parts-list' && <>{pick('listFileId', 'Parts list (confirmed)')}{pick('specsFileId', 'Spec records (optional)')}</>}
            {mode === 'odoo' && <>{pick('boms', 'BOMs (with a product column)', 'bom')}{pick('operations', 'Operations (optional)', 'routing')}{pick('workCentres', 'Work centre rates (optional)', 'work_centers')}{pick('items', 'Item prices (optional)', 'item_master')}
              <p style={{ fontSize: 12, color: 'var(--ds-text-2)', width: '100%', margin: 0 }}>An ERP's exports (Odoo's four) or the plant's own sheets, once their columns are confirmed on Records. Without operations the time is not counted; without rates or prices it is not priced, and each product says so.</p></>}
            <Button variant="primary" busy={busy} onClick={() => make({ from: mode, ...form })}>Make the product</Button>
            <Button onClick={() => { setMode(null); setForm({}) }}>Cancel</Button>
            {mode !== 'blank' && !files.length && <p style={{ fontSize: 12, color: 'var(--ds-text-2)', width: '100%' }}>Drop and confirm the files on Records first.</p>}
          </div>
        )}
        <Table
          head={['Product', 'Version', 'Cost per piece', 'kg CO2e per piece', 'Mass', 'Not counted', '']}
          rows={products.map((p) => [
            <Link key="n" className="ds-link" href={`/w/products/${p.id}`}>{p.name}</Link>, `v${p.version}${p.draft ? ' (draft open)' : ''}`,
            <Num key="c" v={p.cost} unit="$" dp={4} />, <Num key="k" v={p.kg} dp={3} />, <Num key="m" v={p.massKg} unit="kg" dp={3} />,
            p.notCounted ? `${p.notCounted} input${p.notCounted === 1 ? '' : 's'}` : 'nothing', p.error ?? '',
          ])}
          empty="Drop a parts list on Records, or start a new product and build it from the Library."
        />
      </Pad>
    </>
  )
}
