'use client'

// Products: "What do our products cost and emit?" The list with each product's answer, and the ways to start one:
// from a confirmed parts list (with its spec records), from Odoo's four exports, from SAP's entities (dropped or pulled:
// every stated SAP file is read together), from the site's ITAC record, or blank.

import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Field, Num, Pad, Problem, Question, Table, ws, useWs } from '@/components/lcapix/workspace/ws'

const NO_CODE = 'no code in the records'
type SortKey = 'name' | 'code' | 'cost' | 'kg'

/** The list as a person sees it, as a CSV file (ID-4): one row a product, the numbers as stored. */
function downloadCsv(rows: any[]) {
  const q = (v: unknown) => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
  const head = ['code', 'product', 'per', 'version', 'cost_usd', 'kg_co2e', 'primary_share_pct', 'mass_check', 'warnings', 'inputs_not_counted']
  const csv = [head.join(','), ...rows.map((p) => [p.code ?? '', p.name, p.unit ?? '', p.version, p.cost ?? '', p.notCounted && Number(p.kg ?? 0) === 0 ? '' : p.kg ?? '', p.primaryShare ?? '', p.check?.status ?? '', p.check?.warnings ?? '', p.notCounted].map(q).join(','))].join('\n') + '\n'
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  a.download = 'products.csv'
  a.click()
  URL.revokeObjectURL(a.href)
}

export default function ProductsPage() {
  const { data, reload, error, setError } = useWs<any>('')
  const [mode, setMode] = useState<null | 'parts-list' | 'odoo' | 'blank'>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [find, setFind] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; up: boolean }>({ key: 'name', up: true })
  const all: any[] = data?.products ?? []
  // Search by name or code, sort by any column the header offers (ID-4).
  const needle = find.trim().toLowerCase()
  const products = all
    .filter((p) => !needle || p.name.toLowerCase().includes(needle) || String(p.code ?? '').toLowerCase().includes(needle))
    .sort((a, b) => {
      const k = sort.key
      const x = k === 'cost' || k === 'kg' ? Number(a[k] ?? Infinity) - Number(b[k] ?? Infinity) : String(a[k] ?? '\uffff').localeCompare(String(b[k] ?? '\uffff'), 'en', { numeric: true })
      return sort.up ? x : -x
    })
  const by = (key: SortKey, label: string) => (
    <button type="button" className="ds-link" style={{ font: 'inherit', textTransform: 'inherit', letterSpacing: 'inherit' }} onClick={() => setSort((s) => ({ key, up: s.key === key ? !s.up : true }))} aria-label={`Sort by ${label}`}>
      {label}{sort.key === key ? (sort.up ? ' ▲' : ' ▼') : ''}
    </button>
  )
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
        {all.length > 0 && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', margin: '0 0 10px' }}>
            <Field label="Find a product by name or code" value={find} onChange={setFind} width={260} />
            <span style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>{products.length === all.length ? `${all.length} products` : `${products.length} of ${all.length} products`}</span>
            <Button size="small" onClick={() => downloadCsv(products)}>Download the list (CSV)</Button>
          </div>
        )}
        <Table
          head={[by('code', 'Code'), by('name', 'Product'), 'Per', 'Version', by('cost', 'Cost'), by('kg', 'kg CO2e'), 'Primary', 'Checks', 'Not counted', '']}
          rows={products.map((p) => [
            p.code ?? <span key="x" style={{ color: 'var(--ds-text-3)' }}>{NO_CODE}</span>,
            // MOD-2: each product's own unit (per L, per kg, per piece); every figure on the row is per one of it.
            <Link key="n" className="ds-link" href={`/w/products/${p.id}`}>{p.name}</Link>, p.unit ?? '', `v${p.version}${p.draft ? ' (draft open)' : ''}`,
            // Money in cents, four places only for a per-piece amount under a dollar (LANG-4).
            // MOD-7: a product whose mass check fails shows no number until its rows are fixed.
            p.check?.status === 'fails' ? <span key="c" style={{ color: 'var(--ds-text-2)' }}>no number</span> : <Num key="c" v={p.cost} unit="$" dp={p.cost != null && Math.abs(Number(p.cost)) < 1 ? 4 : 2} />,
            // Never a silent zero (TR-2): carbon with inputs left out says so instead of a 0.000 that reads as none.
            p.check?.status === 'fails' ? <span key="k" style={{ color: 'var(--ds-text-2)' }}>no number</span>
              : p.notCounted && (p.kg == null || Number(p.kg) === 0) ? <span key="k" style={{ color: 'var(--ds-text-2)' }}>not counted</span> : <Num key="k" v={p.kg} dp={3} />,
            // EXP-4: the share of the counted carbon on primary figures (the company's own, its suppliers' EPDs or footprints).
            p.primaryShare != null ? <span key="p" title="Share of the counted carbon on primary figures: the company's own records, its suppliers' EPDs or footprints">{p.primaryShare}%</span> : '',
            p.check ? <Checks key="m" check={p.check} /> : '',
            p.notCounted ? `${p.notCounted} input${p.notCounted === 1 ? '' : 's'}` : 'nothing', p.error ?? '',
          ])}
          empty={all.length ? 'No product matches that name or code.' : 'Drop a parts list on Records, or start a new product and build it from the Library.'}
        />
      </Pad>
    </>
  )
}

/** MOD-7 on a list row: the mass check in a word (its sentence on hover), and how many other warnings (routing, tie). */
function Checks({ check }: { check: { status: string; said: string; warnings: number } }) {
  const others = check.warnings - (check.status === 'warning' ? 1 : 0)
  const colour = check.status === 'fails' ? 'var(--ds-danger, #b42318)' : check.status === 'passes' ? undefined : 'var(--ds-text-2)'
  return <span title={check.said} style={{ color: colour }}>mass {check.status}{others > 0 ? `; ${others} more warning${others === 1 ? '' : 's'}` : ''}</span>
}
